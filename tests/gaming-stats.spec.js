import { test, expect } from 'playwright/test';
import { mergeHistory, normalizeHistory, rankGames, totalPlaytimeMinutes, validateImport } from '../scripts/nintendo-stats.js';
import { newLogin, exchangeCallback } from '../scripts/setup-nintendo.js';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const runNode = promisify(execFile);
const imageBase = 'https://shared.fastly.steamstatic.com/community_assets/images/';
const equippedPath = '/IPlayerService/GetProfileItemsEquipped/v1/';
const retroPath = '/API/API_GetUserSummary.php';
const equippedItems = {
    animated_avatar: { image_small: 'items/avatar.gif', image_large: 'items/avatar.jpg' },
    avatar_frame: { image_small: 'items/frame.png', image_large: 'items/frame-static.png' },
};
const cachedCosmetics = {
    animatedAvatar: { animatedUrl: 'https://example.com/old-avatar.gif', staticUrl: 'https://example.com/old-avatar.jpg' },
    avatarFrame: { animatedUrl: 'https://example.com/old-frame.png', staticUrl: 'https://example.com/old-frame-static.png' },
};

function removeTemporaryDirectory(directory) {
    const cleanupTarget = resolve(directory);
    if (dirname(cleanupTarget) !== resolve(tmpdir()) || !basename(cleanupTarget).startsWith('portfolio-gaming-stats-')) {
        throw new Error('Refusing to clean up an unexpected temporary directory.');
    }
    return rm(cleanupTarget, { recursive: true, force: true });
}

async function runStats({ history = { version: 1, games: [] }, imported, replies = {}, previous = null, twice = false, xbox = false } = {}) {
    const directory = await mkdtemp(join(tmpdir(), 'portfolio-gaming-stats-'));
    try {
        await mkdir(join(directory, 'scripts'));
        await mkdir(join(directory, 'public'));
        const script = join(directory, 'scripts', 'fetch-stats.mjs');
        const output = join(directory, 'public', 'stats.json');
        const mock = join(directory, 'mock-fetch.mjs');
        await copyFile(new URL('../scripts/fetch-stats.js', import.meta.url), script);
        for (const file of ['xbox-stats.js', 'publish-nintendo.js', 'nintendo-stats.js']) {
            await copyFile(new URL('../scripts/' + file, import.meta.url), join(directory, 'scripts', file));
        }
        const archive = join(directory, 'public', 'nintendo-full-history.json');
        const input = join(directory, 'import.json');
        await writeFile(archive, JSON.stringify(history));
        if (imported) await writeFile(input, JSON.stringify(imported));
        await writeFile(join(directory, 'package.json'), JSON.stringify({ type: 'module' }));
        if (previous) await writeFile(output, JSON.stringify(previous));
        await writeFile(join(directory, 'replies.json'), JSON.stringify({
            '/IPlayerService/GetOwnedGames/v0001/': { body: { response: { games: [
                { appid: 1, name: 'Fresh game', playtime_forever: 120, img_icon_url: 'game-icon' },
            ] } } },
            '/ISteamUser/GetPlayerSummaries/v0002/': { body: { response: { players: [
                { profileurl: 'https://steamcommunity.com/id/example/', avatarfull: 'https://example.com/avatar.jpg' },
            ] } } },
            '/IPlayerService/GetRecentlyPlayedGames/v0001/': { body: { response: { games: [{ name: 'Fresh game' }] } } },
            [equippedPath]: { body: { response: equippedItems } },
            [retroPath]: { body: { TotalPoints: 10, TotalSoftcorePoints: 5, UserPic: '/UserPic/example.png' } },
            ...replies,
        }));
        await writeFile(mock, `
            import { readFile } from 'node:fs/promises';
            const replies = JSON.parse(await readFile(new URL('./replies.json', import.meta.url), 'utf8'));
            globalThis.fetch = async (input, options) => {
                const url = new URL(input);
                const reply = replies[url.pathname + url.search] ?? replies[url.pathname];
                if (!reply || reply.reject) throw new Error('Mock request failed');
                if (reply.image && options.redirect === 'error' && options.credentials === 'omit') {
                    return new Response(Buffer.from(reply.image, 'base64'), { headers: reply.headers });
                }
                return { ok: !reply.status || reply.status === 200, status: reply.status || 200, json: async () => reply.body };
            };
        `);
        const options = {
            cwd: directory,
            timeout: 10000,
            env: {
                ...process.env,
                NINTENDO_IMPORT: imported ? input : '',
                STEAM_API_KEY: 'test-steam-key', STEAM_ID: '123',
                XBOX_GAMERTAG: previous?.xbox?.gamertag ?? 'testPlayer',
                XBOX_API_KEY: xbox ? 'test-key' : '', XBOX_XUID: xbox ? '123' : '',
                RETRO_API_KEY: 'test-retro-key', RETRO_USER: 'example',
            },
        };
        await runNode(process.execPath, ['--import', pathToFileURL(mock).href, script], options);
        const contents = await readFile(output, 'utf8');
        if (!twice) return { stats: JSON.parse(contents), history: JSON.parse(await readFile(archive, 'utf8')) };

        // An old modification time proves the second run skipped writing, without relying on timing.
        const unchangedTime = new Date('2000-01-01T00:00:00.000Z');
        await utimes(output, unchangedTime, unchangedTime);
        await runNode(process.execPath, ['--import', pathToFileURL(mock).href, script], options);
        return {
            stats: JSON.parse(contents),
            contents,
            secondContents: await readFile(output, 'utf8'),
            modifiedAt: (await stat(output)).mtime.toISOString(),
        };
    } finally {
        await removeTemporaryDirectory(directory);
    }
}

test('publishes equipped animated and static image URLs without changing game stats', async () => {
    const { stats } = await runStats();
    expect(stats.steam.animatedAvatar).toEqual({ animatedUrl: `${imageBase}items/avatar.gif`, staticUrl: `${imageBase}items/avatar.jpg` });
    expect(stats.steam.avatarFrame).toEqual({ animatedUrl: `${imageBase}items/frame.png`, staticUrl: `${imageBase}items/frame-static.png` });
    expect(stats.steam.avatar).toBe('https://example.com/avatar.jpg');
    expect(stats.steam.games[0]).toMatchObject({ name: 'Fresh game', playtime_forever: 120 });
    expect(stats.retro.avatar).toBe('https://media.retroachievements.org/UserPic/example.png');
});

for (const [failure, reply] of [
    ['network failure', { reject: true }],
    ['HTTP failure', { status: 503 }],
    ['missing response envelope', { body: {} }],
    ['invalid response envelope', { body: { response: [] } }],
    ['invalid image URL', { body: { response: { animated_avatar: { image_small: 'https://[' } } } }],
]) {
    test(`retains cached cosmetics on ${failure} while publishing fresh games`, async () => {
        const { stats } = await runStats({
            previous: { steam: { ...cachedCosmetics, games: [{ name: 'Old game' }] } },
            replies: { [equippedPath]: reply },
        });
        expect(stats.steam).toMatchObject(cachedCosmetics);
        expect(stats.steam.games[0].name).toBe('Fresh game');
    });
}

test('successful unequipping clears cached cosmetics', async () => {
    const { stats } = await runStats({
        previous: { steam: cachedCosmetics },
        replies: { [equippedPath]: { body: { response: {} } } },
    });
    expect(stats.steam.animatedAvatar).toBeNull();
    expect(stats.steam.avatarFrame).toBeNull();
});

test('older snapshots without cosmetics keep the static avatar when equipped items are unavailable', async () => {
    const { stats } = await runStats({
        previous: { steam: { avatar: 'https://example.com/old-avatar.jpg' } },
        replies: { [equippedPath]: { reject: true } },
    });
    expect(stats.steam.animatedAvatar).toBeNull();
    expect(stats.steam.avatarFrame).toBeNull();
    expect(stats.steam.avatar).toBe('https://example.com/avatar.jpg');
});

test('preserves absolute image URLs and tolerates missing optional assets', async () => {
    const { stats } = await runStats({ replies: {
        [equippedPath]: { body: { response: {
            animated_avatar: { image_small: 'https://example.com/animated.gif' },
        } } },
        [retroPath]: { body: { UserPic: 'https://example.com/retro.png' } },
    } });
    expect(stats.steam.animatedAvatar).toEqual({ animatedUrl: 'https://example.com/animated.gif', staticUrl: null });
    expect(stats.steam.avatarFrame).toBeNull();
    expect(stats.retro.avatar).toBe('https://example.com/retro.png');
});

test('missing Retro picture stays optional', async () => {
    const { stats } = await runStats({ replies: { [retroPath]: { body: { TotalPoints: 10 } } } });
    expect(stats.retro.avatar).toBeNull();
});

test('unchanged cosmetics and stats skip rewriting the public snapshot', async () => {
    const result = await runStats({ twice: true });
    expect(result.secondContents).toBe(result.contents);
    expect(result.modifiedAt).toBe('2000-01-01T00:00:00.000Z');
});

const xboxFeed = '/v3/achievements/player/123?maxItems=1000';
const xboxStat = id => '/v2/achievements/stats/' + id;
function achievement(id, titleId, date, platform = 'XboxOne') {
    return { id, platforms: [platform], titleAssociations: [{ id: titleId, name: 'Edition ' + titleId }],
        name: 'Unlock ' + id, serviceConfigId: 'test', progressState: date ? 'Achieved' : 'NotStarted',
        progression: { timeUnlocked: date }, mediaAssets: [], rewards: [{ type: 'Gamerscore', value: '0' }] };
}
const minuteReply = value => ({ body: { statlistscollection: [{ stats: value == null ? [] : [{ name: 'MinutesPlayed', value }] }] } });
const feedPage = (achievements, continuationToken = null) => ({ body: { achievements, pagingInfo: { continuationToken } } });

test('ranks across Xbox One achievement pages, excludes other platforms, and resolves edition-specific art', async () => {
    const one = achievement('1', 10, '2026-01-01T10:00:00Z');
    const second = achievement('2', 11, '2026-11-30T23:45:00Z');
    const unofficialEdition = { AlternateIds: [{ IdType: 'XboxTitleId', Value: '88' }], LocalizedProperties: [] };
    const images = [{ ImagePurpose: 'Poster', Height: 450, Width: 300, Uri: '//images.example.test/cover' },
        { ImagePurpose: 'Tile', Height: 100, Width: 100, Uri: '//images.example.test/tile' }];
    const { stats } = await runStats({ xbox: true, replies: {
        [xboxFeed]: feedPage([one, achievement('3', 10, null), achievement('1', 12, '2026-12-01', 'Xbox360'),
            achievement('4', 15, '2026-12-01', 'WindowsOneCore'), achievement('5', 13, null)], 'next&more'),
        [xboxFeed + '&continuationToken=next%26more']: feedPage([one, second, achievement('6', 14, null)]),
        [xboxStat(10)]: minuteReply('0'), [xboxStat(11)]: minuteReply('10000'),
        [xboxStat(13)]: minuteReply(null), [xboxStat(14)]: minuteReply(''),
        '/v2/marketplace/title/11': { body: { Products: [unofficialEdition, {
            AlternateIds: [{ IdType: 'XboxTitleId', Value: '11' }], LocalizedProperties: [{ Images: images }],
        }] } },
    } });
    expect(stats.xbox.mostPlayed.map(g => g.titleId)).toEqual(['11', '10']);
    expect(stats.xbox.mostPlayed[0]).toMatchObject({ playtimeMinutes: 10000, total: 1, unlocked: 1, lastPlayed: null,
        coverUrl: 'https://images.example.test/cover', imageUrl: 'https://images.example.test/tile' });
    expect(stats.xbox.mostPlayed[1]).toMatchObject({ playtimeMinutes: 0, unlocked: 1, total: 2 });
    expect(stats.xbox.recentUnlocks.map(u => u.title)).toEqual(['Unlock 2', 'Unlock 1']);
    expect(stats.xbox.recentUnlocks[0].points).toBe(0);
});

test('an incomplete page keeps both lists while a fresh profile is published', async () => {
    const previous = { xbox: { gamertag: 'Cached', xuid: 'private-id', mostPlayed: [{ titleId: '1', title: 'Cached game' }], recentUnlocks: [] } };
    const { stats } = await runStats({ previous, xbox: true, replies: {
        '/v2/account': { body: { gamertag: 'Refreshed', gamerscore: 0 } },
        [xboxFeed]: feedPage([], 'repeat'), [xboxFeed + '&continuationToken=repeat']: feedPage([], 'repeat'),
    } });
    expect(stats.xbox).toMatchObject({ gamertag: 'Refreshed', gamerscore: 0, mostPlayed: previous.xbox.mostPlayed, recentUnlocks: [], fromCache: true });
    expect(stats.xbox).not.toHaveProperty('xuid');
});

test('an unavailable playtime lookup retains the ranking and still refreshes unlocks', async () => {
    const previous = { xbox: { mostPlayed: [{ titleId: '1', title: 'Cached game' }] } };
    const { stats } = await runStats({ previous, xbox: true, replies: {
        [xboxFeed]: feedPage([achievement('a', 19, '2026-06-01')]),
        [xboxStat(19)]: { status: 429 },
    } });
    expect(stats.xbox.mostPlayed).toEqual(previous.xbox.mostPlayed);
    expect(stats.xbox.recentUnlocks[0].title).toBe('Unlock a');
});

test('a confirmed empty feed clears stale lists and retires legacy recent games', async () => {
    const { stats } = await runStats({ previous: { xbox: { recentGames: ['Old game'], recentUnlocks: [{ key: 'old' }] } },
        xbox: true, replies: { [xboxFeed]: feedPage([]) } });
    expect(stats.xbox).toMatchObject({ mostPlayed: [], recentUnlocks: [], fromCache: false });
    expect(stats.xbox).not.toHaveProperty('recentGames');
});

test('refreshes the profile from the exact Xbox account when search returns multiple people', async () => {
    const { stats } = await runStats({ xbox: true, replies: {
        '/v2/search/testPlayer': { body: { people: [
            { xuid: '999', gamertag: 'Similar tag', gamerScore: '900' },
            { xuid: '123', gamertag: 'testPlayer', gamerScore: '401', displayPicRaw: 'https://images.example.test/profile.png' },
        ] } }, [xboxFeed]: feedPage([]),
    } });
    expect(stats.xbox).toMatchObject({ gamertag: 'testPlayer', gamerscore: 401, gamerPictureUrl: 'https://images.example.test/profile.png' });
    expect(stats.xbox).not.toHaveProperty('xuid');
});

test('unrecognized profile and activity payloads preserve a legacy snapshot', async () => {
    const { stats } = await runStats({ xbox: true,
        previous: { xbox: { gamertag: 'Saved', gamerscore: 100, avatar: 'https://images.example.test/old',
            recentGames: [null, { name: 'Older title', id: '11' }, 'Second title'] } }, replies: {
            '/v2/search/Saved': { body: { people: {} } },
            '/v2/account': { body: { profileUsers: [{ settings: {} }] } }, [xboxFeed]: { body: {} },
        } });
    expect(stats.xbox).toMatchObject({ gamertag: 'Saved', gamerscore: 100, gamerPictureUrl: 'https://images.example.test/old',
        recentGames: [{ title: 'Older title', titleId: '11', playtimeMinutes: null }, { title: 'Second title' }], fromCache: true });
    expect(stats.xbox).not.toHaveProperty('mostPlayed');
});

const titleId = n => String(n).padStart(16, '0');
const titleArt = 'https://atum-img-lp1.cdn.nintendo.net/i/c/7940af948bd045588c7fbff208495401_256';
const game = (n, fields = {}) => ({
    titleId: titleId(n), titleName: 'Title ' + n, platform: 'BEE',
    totalPlayedMinutes: n * 60, lastPlayedAt: '2026-12-' + (30 - n), ...fields,
});
const importedGames = (...games) => normalizeHistory({ playHistories: games });
const emptyHistory = { version: 1, games: [] };

test('only visible lifetime totals and date-level recency reach the Nintendo import', () => {
    const rows = normalizeHistory({
        playHistories: [
            game(1, { lastPlayedAt: '2026-12-26T01:50:00Z', imageUrl: titleArt + '?token=private' }),
            game(2, { lastPlayedAt: '2026-12-25T23:00:00-06:00', imageUrl: titleArt, account: 'private' }),
            game(3, { lastPlayedAt: '2026-12-16', lastUpdatedAt: '2026-12-17', totalPlayedMinutes: 165 }),
            game(4), game(5), game(6, { isHidden: true }),
        ],
        recentPlayHistories: [{ dailyPlayHistories: [game(3, { totalPlayedMinutes: 999 })] }],
        hiddenTitleList: [titleId(4), { titleId: titleId(5) }],
    });
    expect(rows.map(row => row.title)).toEqual(['Title 2', 'Title 1', 'Title 3']);
    expect(rows.map(row => row.lastPlayed)).toEqual(['2026-12-25', '2026-12-25', '2026-12-16']);
    expect(rows[2].playtimeMinutes).toBe(165);
    expect(rows[1].imageUrl).toBeNull();
    expect(rows[0].imageUrl).toBe(titleArt);
    expect(JSON.stringify(rows)).not.toMatch(/private|T01:50/);
    const history = mergeHistory(emptyHistory, rows);
    expect(rankGames(mergeHistory(history, [])).recents.map(g => g.title)).toEqual(rows.map(g => g.title));
});

test('merging retains omitted games, zeroes and independent fields without double-counting duplicates', () => {
    const first = mergeHistory(emptyHistory, importedGames(
        game(1, { platform: undefined, deviceType: 'HAC' }), game(2, { platform: 'CTR' }),
        game(3, { lastPlayedAt: null, totalPlayedMinutes: 0 }), game(4, { totalPlayedMinutes: null }),
    ));
    const rows = importedGames(game(1, { titleName: 'Updated', totalPlayedMinutes: 95 }),
        game(1, { titleName: 'Updated', totalPlayedMinutes: 70 }),
        game(1, { platform: 'HAC', totalPlayedMinutes: 12, lastPlayedAt: '2026-11-12' }));
    const merged = mergeHistory(first, rows);
    expect(merged.games).toHaveLength(4);
    expect(merged.games[0]).toMatchObject({ title: 'Updated', minutesByPlatform: { HAC: 60, BEE: 95 },
        playtimeMinutes: 95, lastPlayed: '2026-12-29' });
    expect(mergeHistory(merged, rows)).toEqual(merged);
    expect(mergeHistory(merged, [])).toEqual(merged);
    expect(totalPlaytimeMinutes(merged)).toBe(215); // 95 across both systems, plus 120 on CTR.
    expect(rankGames(merged).mostPlayed.map(g => g.playtimeMinutes)).toEqual([95, 0]);
    expect(rankGames(merged).recents.map(g => g.title)).toEqual(['Updated', 'Title 4']);
});

test('an off-card update raises the Nintendo total without changing either top five', async () => {
    const rows = importedGames(...Array.from({ length: 12 }, (_, i) => game(i + 1)));
    const first = await runStats({ imported: rows });
    expect(first.stats.nintendo.totalPlaytimeMinutes).toBe(4680);
    expect(first.stats.nintendo.mostPlayed.map(g => g.title)).toEqual([12, 11, 10, 9, 8].map(n => 'Title ' + n));
    expect(first.stats.nintendo.recents.map(g => g.title)).toEqual([1, 2, 3, 4, 5].map(n => 'Title ' + n));
    const update = importedGames(game(6, { totalPlayedMinutes: 380 }));
    const next = await runStats({ previous: first.stats, history: first.history, imported: update });
    expect(next.history.games).toHaveLength(12);
    expect(next.history.games.find(g => g.titleId === titleId(6)).playtimeMinutes).toBe(380);
    expect(next.stats.nintendo).toEqual({ ...first.stats.nintendo, totalPlaytimeMinutes: 4700 });
    const recovered = await runStats({ history: next.history, twice: true });
    expect(recovered.stats.nintendo).toEqual(next.stats.nintendo);
    expect(recovered.modifiedAt).toBe('2000-01-01T00:00:00.000Z');
});

test('a shortened archive or unknown minutes cannot lower the published Nintendo total', async () => {
    const first = await runStats({ imported: importedGames(game(1), game(2)) });
    const shortened = await runStats({ previous: first.stats, imported: importedGames(game(1)) });
    expect(shortened.stats.nintendo.mostPlayed).toHaveLength(1);
    expect(shortened.stats.nintendo.totalPlaytimeMinutes).toBe(180);
    const unknown = importedGames(game(1, { totalPlayedMinutes: null }));
    const recent = await runStats({ previous: shortened.stats, imported: unknown });
    expect(recent.stats.nintendo.totalPlaytimeMinutes).toBe(180);
});

test('Nintendo distinguishes unknown minutes from zero and ignores invalid cached totals', () => {
    const unknown = mergeHistory(emptyHistory, importedGames(game(1, { totalPlayedMinutes: null })));
    expect(totalPlaytimeMinutes(unknown)).toBeNull();
    const zero = mergeHistory(unknown, importedGames(game(1, { totalPlayedMinutes: 0 })));
    for (const cached of [undefined, -1, 1.5, '90', Number.MAX_SAFE_INTEGER + 1]) {
        expect(totalPlaytimeMinutes(zero, cached)).toBe(0);
    }
});

test('invalid archives and untrusted artifacts cannot replace saved Nintendo stats', async () => {
    const rows = importedGames(game(1));
    const first = await runStats({ imported: rows });
    const broken = { version: 1, games: [{ titleId: 'missing counters' }] };
    const fallback = await runStats({ history: broken, previous: first.stats, imported: importedGames(game(2)) });
    expect(fallback.history).toEqual(broken);
    expect(fallback.stats.nintendo).toEqual(first.stats.nintendo);
    const overflow = await runStats({ history: first.history, previous: first.stats,
        imported: importedGames(game(2, { totalPlayedMinutes: Number.MAX_SAFE_INTEGER })) });
    expect(overflow.history).toEqual(first.history);
    expect(overflow.stats.nintendo).toEqual(first.stats.nintendo);
    for (const fields of [{ titleId: '../escape' }, { imageUrl: titleArt + '?private' }, { accountId: 'private' },
        { platform: '__proto__' }, { lastPlayed: '2026-02-30' }, { playtimeMinutes: -5 }]) {
        expect(() => validateImport([{ ...rows[0], ...fields }])).toThrow();
    }
    const bad = await runStats({ history: first.history, imported: [{ ...rows[0], titleId: '../escape' }] });
    expect(bad.stats.nintendo).toEqual(first.stats.nintendo);
});

test('local setup rejects wrong login state and untrusted callback destinations before exchange', async () => {
    const login = newLogin();
    const redirect = new URL(login.url).searchParams.get('redirect_uri');
    expect(login.url).not.toContain(login.verifier);
    await expect(exchangeCallback(redirect + '#state=bad&session_token_code=secret', login)).rejects.toThrow();
    await expect(exchangeCallback('https://example.com/#state=' + login.state + '&session_token_code=x', login)).rejects.toThrow();
});

test('the isolated collector handles success and expired sessions without logging credentials', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'portfolio-gaming-stats-'));
    try {
        const script = resolve('scripts/fetch-nintendo.js');
        const mock = join(dir, 'mock.mjs');
        const output = join(dir, 'nintendo.json');
        await writeFile(mock, `
            import assert from 'node:assert/strict';
            globalThis.fetch = async (url, options) => {
                assert.equal(options.redirect, 'error');
                if (url.endsWith('/api/token')) {
                    assert.equal(JSON.parse(options.body).session_token, 'secret-session');
                    if (process.env.EXPIRED) return Response.json({ error: 'secret-session' }, { status: 400 });
                    return Response.json({ access_token: 'secret-access', id_token: 'secret-id' });
                }
                assert.equal(url, 'https://app-api.znej.nintendo.com/api/v2.0/users/me/play_histories');
                assert.equal(options.headers.Authorization, 'Bearer secret-access');
                return Response.json({ playHistories: [${JSON.stringify(game(1))}], accountId: 'secret-account' });
            };
        `);
        const run = expired => runNode(process.execPath, ['--import', pathToFileURL(mock).href, script, output], {
            env: { ...process.env, GITHUB_ACTIONS: 'false', NINTENDO_SESSION_TOKEN: 'secret-session', EXPIRED: expired },
        });
        const failed = await run('true').catch(error => error);
        expect(failed.code).toBe(1);
        expect(failed.stderr).toContain('::warning::Nintendo authorization failed');
        expect(failed.stdout + failed.stderr).not.toContain('secret-');
        await expect(stat(output)).rejects.toMatchObject({ code: 'ENOENT' });
        const { stdout, stderr } = await run('');
        const contents = await readFile(output, 'utf8');
        expect(stdout + stderr + contents).not.toContain('secret-');
        expect(JSON.parse(contents)).toEqual(importedGames(game(1)));
    } finally {
        await removeTemporaryDirectory(dir);
    }
});

test('only bounded raster art is cached and a missing cover never blocks a ranking', async () => {
    const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const art = n => titleArt.replace('7940', String(n).padStart(4, '0'));
    const imported = importedGames(...[1, 2, 3].map(n => game(n, { imageUrl: art(n) })));
    const { stats } = await runStats({ imported, replies: {
        [new URL(art(1)).pathname]: { image },
        [new URL(art(2)).pathname]: { image: Buffer.from('<svg/>').toString('base64') },
        [new URL(art(3)).pathname]: { image, headers: { 'Content-Length': '5000000' } },
    } });
    const icon = '/assets/gaming/nintendo/titles/' + titleId(1) + '.png';
    expect(stats.nintendo.recents.map(g => g.icon)).toEqual([icon, null, null]);
    expect(stats.nintendo.mostPlayed.map(g => g.icon)).toEqual([null, null, icon]);
});
