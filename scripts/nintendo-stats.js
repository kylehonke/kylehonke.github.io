// The collector publishes dates and relative order, never exact session times.
const central = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' });
const validId = id => typeof id === 'string' && /^[A-F0-9]{16}$/.test(id);
const validPlatform = key => typeof key === 'string' && /^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(key);
const validMinutes = n => Number.isSafeInteger(n) && n >= 0;
const validTitle = name => typeof name === 'string' && name.length <= 512 && name.trim().length > 0;
const validDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
const systemNames = new Map([
    ['NINTENDOSWITCH', 'HAC'], ['SWITCH', 'HAC'], ['NINTENDOSWITCH2', 'BEE'], ['SWITCH2', 'BEE'],
]);

// Accept unsigned public title art only, including when re-reading a workflow artifact.
export function isTitleArt(url) {
    return typeof url === 'string' && /^https:\/\/atum-img-lp1\.cdn\.nintendo\.net\/i\/c\/[a-f0-9]{32}_(128|256|512|1024)$/i.test(url);
}

function playDate(value) {
    if (validDate(value)) return { date: value, time: 0 };
    if (typeof value !== 'string' || !validDate(value.slice(0, 10))
        || !/^.{10}T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return {};
    const time = Date.parse(value);
    return Number.isFinite(time) ? { date: central.format(time), time } : {};
}

function check(condition) {
    if (!condition) throw new Error('Invalid Nintendo data');
}

function checkTitle(game) {
    check(validId(game.titleId) && validTitle(game.title));
    check(game.playtimeMinutes === null || validMinutes(game.playtimeMinutes));
    check(game.lastPlayed === null || validDate(game.lastPlayed));
}

export function validateImport(rows) {
    check(Array.isArray(rows));
    for (const row of rows) {
        checkTitle(row);
        check(validPlatform(row.platform) && (row.imageUrl === null || isTitleArt(row.imageUrl)));
        check(Object.keys(row).length === 6);
    }
    return rows;
}

export function normalizeHistory({ playHistories, hiddenTitleList = [] }) {
    check(Array.isArray(playHistories) && Array.isArray(hiddenTitleList));
    const hidden = new Set(hiddenTitleList.map(item => {
        const id = typeof item === 'string' ? item : item?.titleId;
        check(typeof id === 'string' && id.length > 0);
        return id.toUpperCase();
    }));

    const rows = [];
    for (const game of playHistories) {
        const titleId = game.titleId.toUpperCase();
        if (hidden.has(titleId) || game.hidden || game.isHidden) continue;
        const platform = (game.platform || game.deviceType || 'UNKNOWN').replaceAll(' ', '').toUpperCase();
        const { date, time } = playDate(game.lastPlayedAt);
        rows.push({
            titleId,
            title: game.titleName.replace(/\s+/g, ' ').trim(),
            platform: systemNames.get(platform) ?? platform,
            playtimeMinutes: validMinutes(game.totalPlayedMinutes) ? game.totalPlayedMinutes : null,
            lastPlayed: date ?? null,
            imageUrl: isTitleArt(game.imageUrl) ? game.imageUrl : null,
            time: time ?? 0,
        });
    }
    rows.sort((a, b) => b.time - a.time || a.titleId.localeCompare(b.titleId));
    for (const row of rows) delete row.time;
    return validateImport(rows);
}

// Nintendo may return overlapping lifetime counters for the same ID on two systems.
function total(counters) {
    const known = Object.values(counters).filter(validMinutes);
    return known.length ? Math.max(...known) : null;
}

export function validateHistory(history) {
    check(history.version === 1 && Array.isArray(history.games) && Object.keys(history).length === 2);
    const ids = new Set();
    for (const game of history.games) {
        checkTitle(game);
        check(!ids.has(game.titleId) && Object.keys(game).length === 5);
        ids.add(game.titleId);
        const counters = game.minutesByPlatform;
        check(counters && typeof counters === 'object' && !Array.isArray(counters) && Object.keys(counters).length);
        for (const [platform, minutes] of Object.entries(counters)) {
            check(validPlatform(platform) && (minutes === null || validMinutes(minutes)));
        }
        check(game.playtimeMinutes === total(counters));
    }
    return history;
}

export function mergeHistory(previous, rows) {
    validateHistory(previous);
    validateImport(rows);
    const games = new Map(previous.games.map(game => [game.titleId, structuredClone(game)]));
    const fresh = new Set();
    const order = new Map();
    for (const row of rows) {
        const { titleId, platform, lastPlayed, playtimeMinutes } = row;
        const game = games.get(titleId) ?? {
            titleId, title: row.title, playtimeMinutes: null, lastPlayed: null, minutesByPlatform: {},
        };
        // Rows arrive newest first. Keep the latest name and never add repeated observations.
        if (!fresh.has(titleId) && (!game.lastPlayed || (lastPlayed && lastPlayed >= game.lastPlayed))) game.title = row.title;
        fresh.add(titleId);
        if (lastPlayed && (!game.lastPlayed || lastPlayed >= game.lastPlayed)) {
            game.lastPlayed = lastPlayed;
            if (!order.has(titleId)) order.set(titleId, order.size);
        }
        const counters = game.minutesByPlatform;
        if (counters[platform] == null || playtimeMinutes > counters[platform]) counters[platform] = playtimeMinutes;
        game.playtimeMinutes = total(counters);
        games.set(titleId, game);
    }
    for (const id of games.keys()) if (!order.has(id)) order.set(id, order.size);
    const sorted = [...games.values()].sort((a, b) => (b.lastPlayed ?? '').localeCompare(a.lastPlayed ?? '')
        || order.get(a.titleId) - order.get(b.titleId));
    check(previous.games.every(game => games.has(game.titleId)));
    return validateHistory({ version: 1, games: sorted });
}

// The merged history has one lifetime counter per title, including older systems.
export function totalPlaytimeMinutes(history, previous) {
    let minutes = null;
    for (const { playtimeMinutes } of history.games) {
        if (playtimeMinutes !== null) minutes = (minutes ?? 0) + playtimeMinutes;
    }
    check(minutes === null || validMinutes(minutes));
    return validMinutes(previous) ? Math.max(previous, minutes ?? 0) : minutes;
}

export function rankGames(history) {
    const games = history.games.filter(({ minutesByPlatform }) => 'HAC' in minutesByPlatform || 'BEE' in minutesByPlatform);
    const mostPlayed = games.filter(game => game.playtimeMinutes !== null)
        .sort((a, b) => b.playtimeMinutes - a.playtimeMinutes || a.title.localeCompare(b.title, 'en')
            || a.titleId.localeCompare(b.titleId)).slice(0, 5)
        .map(({ titleId, title, playtimeMinutes }) => ({ titleId, title, playtimeMinutes }));
    const recents = games.filter(game => game.lastPlayed).slice(0, 5)
        .map(({ titleId, title, lastPlayed }) => ({ titleId, title, lastPlayed }));
    return { mostPlayed, recents };
}
