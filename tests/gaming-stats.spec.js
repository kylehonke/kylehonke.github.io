import { test, expect } from 'playwright/test';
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

async function runStats({ replies = {}, previous = null, twice = false, xbox = false } = {}) {
    const directory = await mkdtemp(join(tmpdir(), 'portfolio-gaming-stats-'));
    try {
        await mkdir(join(directory, 'scripts'));
        await mkdir(join(directory, 'public'));
        const script = join(directory, 'scripts', 'fetch-stats.mjs');
        const output = join(directory, 'public', 'stats.json');
        const mock = join(directory, 'mock-fetch.mjs');
        await copyFile(new URL('../scripts/fetch-stats.js', import.meta.url), script);
        await copyFile(new URL('../scripts/xbox-stats.js', import.meta.url), join(directory, 'scripts', 'xbox-stats.js'));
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
            globalThis.fetch = async input => {
                const url = new URL(input);
                const reply = replies[url.pathname + url.search] ?? replies[url.pathname];
                if (!reply || reply.reject) throw new Error('Mock request failed');
                return { ok: !reply.status || reply.status === 200, status: reply.status || 200, json: async () => reply.body };
            };
        `);
        const options = {
            cwd: directory,
            timeout: 10000,
            env: {
                ...process.env,
                STEAM_API_KEY: 'test-steam-key', STEAM_ID: '123',
                XBOX_API_KEY: xbox ? 'test-key' : '', XBOX_XUID: xbox ? '123' : '',
                RETRO_API_KEY: 'test-retro-key', RETRO_USER: 'example',
            },
        };
        const first = await runNode(process.execPath, ['--import', pathToFileURL(mock).href, script], options);
        const contents = await readFile(output, 'utf8');
        if (!twice) return { stats: JSON.parse(contents), stdout: first.stdout };

        // An old modification time proves the second run skipped writing, without relying on timing.
        const unchangedTime = new Date('2000-01-01T00:00:00.000Z');
        await utimes(output, unchangedTime, unchangedTime);
        const second = await runNode(process.execPath, ['--import', pathToFileURL(mock).href, script], options);
        return {
            stats: JSON.parse(contents),
            stdout: second.stdout,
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
    expect(result.stdout).toContain('No stat changes; leaving stats.json untouched.');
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
        '/v2/search/grooovyKyle': { body: { people: [
            { xuid: '999', gamertag: 'Similar tag', gamerScore: '900' },
            { xuid: '123', gamertag: 'grooovyKyle', gamerScore: '401', displayPicRaw: 'https://images.example.test/profile.png' },
        ] } }, [xboxFeed]: feedPage([]),
    } });
    expect(stats.xbox).toMatchObject({ gamertag: 'grooovyKyle', gamerscore: 401, gamerPictureUrl: 'https://images.example.test/profile.png' });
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
