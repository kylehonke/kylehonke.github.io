// The daily refresh publishes Xbox One activity from the player achievement feed.
// A native 360 title may be playable on One, but its legacy activity is a separate feed.
const FEED_SIZE = 1000;
const DISPLAY_LIMIT = 5;
function number(value) {
    if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function imageUrl(value) {
    if (typeof value !== 'string') return null;
    try {
        const url = new URL(value.startsWith('//') ? 'https:' + value : value);
        return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch { return null; }
}

function timestamp(value) {
    // Xbox uses year 0001 for achievements that have never been earned.
    return typeof value === 'string' && Date.parse(value) > 0 ? new Date(value).toISOString() : null;
}

async function read(path) {
    const response = await fetch('https://api.xbl.io' + path, {
        headers: { 'X-Authorization': process.env.XBOX_API_KEY, Accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    const envelope = response.ok ? await response.json() : null;
    const status = Number(envelope?.code ?? response.status);
    if (!response.ok || status !== 200) throw Object.assign(new Error('Xbox request unavailable'), { status });
    const body = envelope?.content ?? envelope;
    return typeof body === 'string' ? JSON.parse(body) : body;
}

// Only these public fields survive migration from older snapshots with account identifiers.
function cachedSnapshot(previous) {
    if (!previous) return null;
    const { gamertag, gamerscore, gamerPictureUrl, lastFetchedAt, fromCache, mostPlayed, recentGames, recentUnlocks } = previous;
    const snapshot = { gamertag, gamerscore: number(gamerscore),
        gamerPictureUrl: imageUrl(gamerPictureUrl ?? previous.profilePicture ?? previous.avatar), lastFetchedAt, fromCache };
    if (Array.isArray(mostPlayed)) snapshot.mostPlayed = mostPlayed;
    else if (Array.isArray(recentGames)) {
        snapshot.recentGames = recentGames.filter(Boolean).map(game => {
            if (typeof game === 'string') return { title: game };
            return { title: game.title ?? game.name ?? game.titleName, titleId: game.titleId ?? game.id,
                lastPlayed: timestamp(game.lastPlayed ?? game.lastTimePlayed), imageUrl: imageUrl(game.imageUrl ?? game.displayImage),
                playtimeHours: game.playtimeHours, playtimeMinutes: number(game.playtimeMinutes ?? game.minutesPlayed) };
        }).filter(game => game.title).slice(0, DISPLAY_LIMIT);
    }
    if (Array.isArray(recentUnlocks)) snapshot.recentUnlocks = recentUnlocks;
    return snapshot;
}

async function readAchievements(id, request) {
    const games = new Map();
    const unlocks = new Map();
    const tokens = new Set();
    let token;
    do {
        const params = new URLSearchParams({ maxItems: String(FEED_SIZE) });
        if (token) params.set('continuationToken', token);
        const page = await request('/v3/achievements/player/' + id + '?' + params);
        if (!Array.isArray(page?.achievements)) throw Error('Incomplete achievement feed');
        for (const achievement of page.achievements) {
            if (!Array.isArray(achievement?.platforms) || !Array.isArray(achievement.titleAssociations)) throw Error('Invalid achievement');
            if (!achievement.platforms.includes('XboxOne')) continue;
            if (achievement.id == null || !achievement.titleAssociations.length || !achievement.progressState) {
                throw Error('Incomplete Xbox One achievement');
            }
            for (const title of achievement.titleAssociations) {
                const titleId = String(title.id);
                if (!/^\d+$/.test(titleId) || !title.name) throw Error('Invalid title association');
                if (!games.has(titleId)) games.set(titleId, { titleId, title: title.name, earned: new Set(), known: new Set() });
                const game = games.get(titleId);
                const key = [titleId, achievement.serviceConfigId ?? '', achievement.id].join(':');
                game.known.add(key);
                if (achievement.progressState !== 'Achieved') continue;
                game.earned.add(key);
                const unlockedAt = timestamp(achievement.progression?.timeUnlocked);
                if (!unlockedAt || !achievement.name) continue;
                const badge = achievement.mediaAssets?.find(asset => asset.type === 'Icon');
                const reward = achievement.rewards?.find(item => item.type === 'Gamerscore');
                if (!unlocks.has(key) || unlockedAt > unlocks.get(key).unlockedAt) {
                    unlocks.set(key, { key, title: achievement.name, game: game.title, points: number(reward?.value),
                        unlockedAt, badgeUrl: imageUrl(badge?.url) });
                }
            }
        }
        token = page.pagingInfo?.continuationToken;
        if (token && (tokens.has(token) || tokens.size >= 99)) throw Error('Incomplete achievement pagination');
        tokens.add(token);
    } while (token);
    const recentUnlocks = [...unlocks.values()].sort((a, b) => b.unlockedAt.localeCompare(a.unlockedAt) || a.key.localeCompare(b.key)).slice(0, DISPLAY_LIMIT);
    return { games, recentUnlocks };
}

async function minutesPlayed(id, request) {
    let data;
    try { data = await request('/v2/achievements/stats/' + id); }
    catch (error) {
        if (error.status === 404) return null;
        throw error;
    }
    if (!Array.isArray(data?.statlistscollection)) throw Error('Invalid playtime response');
    for (const group of data.statlistscollection) {
        if (!Array.isArray(group?.stats)) throw Error('Invalid playtime group');
        const stat = group.stats.find(stat => stat.name === 'MinutesPlayed');
        if (stat?.value == null || stat.value === '') continue;
        const minutes = number(stat.value);
        if (minutes === null) throw Error('Invalid playtime value');
        return minutes;
    }
    return null;
}

function storeArt(data, titleId) {
    const products = data?.Products ?? [];
    // The lookup accepts a native title ID. Disambiguate editions when it returns several products.
    const product = products.find(item => item.AlternateIds?.some(id =>
        /XboxTitleId/i.test(id.IdType) && String(id.Value) === titleId))
        ?? (products.length === 1 && !products[0].AlternateIds?.some(id => /XboxTitleId/i.test(id.IdType)) ? products[0] : null);
    const images = product?.LocalizedProperties?.flatMap(locale => locale.Images ?? []) ?? [];
    const portrait = images.find(img => ['BoxArt', 'Poster'].includes(img.ImagePurpose) && img.Height > img.Width && imageUrl(img.Uri));
    const tile = images.find(img => ['Tile', 'BoxArt'].includes(img.ImagePurpose) && img.Height === img.Width && imageUrl(img.Uri));
    return { coverUrl: imageUrl(portrait?.Uri), imageUrl: imageUrl(tile?.Uri) };
}

async function rankGames(games, previous, history, request) {
    const ranked = [];
    for (const game of games.values()) {
        const title = history.get(game.titleId);
        const minutes = number(title?.stats?.minutesPlayed) ?? await minutesPlayed(game.titleId, request);
        if (minutes === null) continue;
        const cached = previous?.find(entry => entry.titleId === game.titleId);
        ranked.push({ titleId: game.titleId, title: game.title, playtimeMinutes: minutes,
            lastPlayed: timestamp(title?.titleHistory?.lastTimePlayed) ?? cached?.lastPlayed ?? null,
            unlocked: game.earned.size, total: game.known.size,
            imageUrl: imageUrl(title?.displayImage) ?? cached?.imageUrl ?? null, coverUrl: cached?.coverUrl ?? null });
    }
    ranked.sort((a, b) => b.playtimeMinutes - a.playtimeMinutes ||
        (b.lastPlayed ?? '').localeCompare(a.lastPlayed ?? '') || a.titleId.localeCompare(b.titleId));
    const top = ranked.slice(0, DISPLAY_LIMIT);
    for (const game of top) {
        if (game.coverUrl && game.imageUrl) continue;
        try {
            const art = storeArt(await request('/v2/marketplace/title/' + game.titleId), game.titleId);
            game.coverUrl ??= art.coverUrl;
            game.imageUrl ??= art.imageUrl;
        } catch { /* Catalog art is optional. The card can render either image or its placeholder. */ }
    }
    return top;
}

// Public People search still returns the score and gamerpic when /account is
// unavailable. Match the configured account ID before accepting a search result.
async function readProfile(expectedId, gamertag, request) {
    if (expectedId && gamertag) {
        const search = await request('/v2/search/' + encodeURIComponent(gamertag)).catch(() => null);
        const user = Array.isArray(search?.people) && search.people.find(person => String(person?.xuid) === String(expectedId));
        if (user) return { user };
    }
    const account = await request('/v2/account').catch(() => null);
    return { user: account?.profileUsers?.[0] ?? account?.people?.[0], account };
}

export async function fetchXboxStats(previous = null, request = read) {
    const cached = cachedSnapshot(previous);
    if (!process.env.XBOX_API_KEY) return cached;
    const result = { ...cached };
    const tag = process.env.XBOX_GAMERTAG || cached?.gamertag || 'grooovyKyle';
    const { user, account } = await readProfile(process.env.XBOX_XUID, tag, request);
    const settings = Array.isArray(user?.settings) ? user.settings : [];
    const setting = (...ids) => ids.map(id => settings.find(s => s?.id === id)?.value).find(Boolean);
    const gamertag = setting('Gamertag', 'ModernGamertag') ?? user?.gamertag ?? account?.gamertag;
    const score = number(setting('Gamerscore', 'GamerScore') ?? user?.gamerScore ?? account?.gamerscore);
    const avatar = imageUrl(setting('GameDisplayPicRaw', 'PublicGamerpic', 'GameDisplayPic') ?? user?.displayPicRaw ?? account?.profilePicture);
    if (gamertag) result.gamertag = gamertag;
    if (score !== null) result.gamerscore = score;
    if (avatar) result.gamerPictureUrl = avatar;
    const id = process.env.XBOX_XUID || user?.id || user?.xuid || account?.xuid || previous?.xuid;
    let fresh = Boolean(gamertag || score !== null || avatar);
    let activityCached = true;
    try {
        if (!/^\d+$/.test(id)) throw Error('Missing account');
        const { games, recentUnlocks } = await readAchievements(id, request);
        result.recentUnlocks = recentUnlocks;
        fresh = true;
        // Some accounts have no title-history access. Its dates and artwork are optional.
        const titles = games.size ? await request('/v2/titles/' + id).catch(() => null) : null;
        const history = new Map((Array.isArray(titles?.titles) ? titles.titles : []).map(t => [String(t.titleId), t]));
        result.mostPlayed = await rankGames(games, cached?.mostPlayed, history, request);
        delete result.recentGames;
        activityCached = false;
    } catch {
        console.warn('Xbox activity refresh incomplete. Keeping the previous data for unfinished sections.');
    }
    if (!fresh && !cached) return null;
    result.gamertag ??= process.env.XBOX_GAMERTAG || 'grooovyKyle';
    if (fresh) result.lastFetchedAt = new Date().toISOString();
    result.fromCache = activityCached;
    return cachedSnapshot(result);
}
