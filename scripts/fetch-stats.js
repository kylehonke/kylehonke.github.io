import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { publishNintendo } from './publish-nintendo.js';
import { fetchXboxStats } from './xbox-stats.js';

const STEAM_KEY = process.env.STEAM_API_KEY;
const STEAM_ID = process.env.STEAM_ID;
const RETRO_KEY = process.env.RETRO_API_KEY;
const RETRO_USER = process.env.RETRO_USER;

const OUTPUT_FILE = join(import.meta.dirname, '../public/stats.json');
async function getJson(url, options) {
    const res = await fetch(url, options);
    if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
    }
    return res.json();
}

async function readExistingStats() {
    try {
        return JSON.parse(await readFile(OUTPUT_FILE, 'utf8'));
    } catch (err) {
        if (err.code !== 'ENOENT') {
            console.warn('Could not read existing stats.json, continuing with fresh data.');
        }
        return null;
    }
}

const STEAM_PROFILE_IMAGE_BASE = 'https://shared.fastly.steamstatic.com/community_assets/images/';

function normalizeSteamProfileItem(item) {
    const imageUrl = value => typeof value === 'string' && value
        ? new URL(value, STEAM_PROFILE_IMAGE_BASE).href
        : null;
    const animatedUrl = imageUrl(item?.image_small);
    const staticUrl = imageUrl(item?.image_large);
    return animatedUrl || staticUrl ? { animatedUrl, staticUrl } : null;
}

async function fetchSteamProfileItems(previousSteam) {
    try {
        const params = new URLSearchParams({ steamid: STEAM_ID });
        const data = await getJson(`https://api.steampowered.com/IPlayerService/GetProfileItemsEquipped/v1/?${params}`);
        if (!data?.response || typeof data.response !== 'object' || Array.isArray(data.response)) {
            throw new Error('Invalid equipped-profile-items response.');
        }
        return {
            animatedAvatar: normalizeSteamProfileItem(data.response.animated_avatar),
            avatarFrame: normalizeSteamProfileItem(data.response.avatar_frame),
        };
    } catch {
        console.warn('Steam profile items unavailable; retaining cached cosmetics.');
        return {
            animatedAvatar: previousSteam?.animatedAvatar ?? null,
            avatarFrame: previousSteam?.avatarFrame ?? null,
        };
    }
}

async function fetchSteamStats(previousSteam = null) {
    if (!STEAM_KEY || !STEAM_ID) {
        console.warn('Steam env vars missing');
        return null;
    }

    const steamUrl = (method, params) =>
        `https://api.steampowered.com/${method}/?${new URLSearchParams({ key: STEAM_KEY, ...params })}`;

    try {
        const [ownedData, profileData, recentData, profileItems] = await Promise.all([
            getJson(steamUrl('IPlayerService/GetOwnedGames/v0001', { steamid: STEAM_ID, format: 'json', include_appinfo: 1, include_played_free_games: 1 })),
            getJson(steamUrl('ISteamUser/GetPlayerSummaries/v0002', { steamids: STEAM_ID })),
            getJson(steamUrl('IPlayerService/GetRecentlyPlayedGames/v0001', { steamid: STEAM_ID, format: 'json' })),
            fetchSteamProfileItems(previousSteam),
        ]);

        const games = (ownedData.response.games || []).toSorted((a, b) => b.playtime_forever - a.playtime_forever);
        const profile = profileData.response.players[0];

        return {
            profileUrl: profile?.profileurl,
            avatar: profile?.avatarfull,
            ...profileItems,
            games: games.slice(0, 10).map(game => ({
                name: game.name,
                playtime_forever: game.playtime_forever,
                icon: `https://media.steampowered.com/steamcommunity/public/images/apps/${game.appid}/${game.img_icon_url}.jpg`,
            })),
            lastPlayed: recentData.response.games?.[0]?.name || games[0]?.name,
        };
    } catch {
        console.error('Steam Fetch Error occurred (details hidden for security).');
        return null;
    }
}

async function fetchRetroStats() {
    if (!RETRO_KEY || !RETRO_USER) {
        console.warn('Retro env vars missing');
        return null;
    }

    try {
        const params = new URLSearchParams({ z: RETRO_USER, y: RETRO_KEY, u: RETRO_USER, g: 3, a: 10 });
        const data = await getJson(`https://retroachievements.org/API/API_GetUserSummary.php?${params}`);

        return {
            user: RETRO_USER,
            avatar: data.UserPic ? new URL(data.UserPic, 'https://media.retroachievements.org').href : null,
            hardcorePoints: data.TotalPoints,
            softcorePoints: data.TotalSoftcorePoints,
            lastGame: data.LastGame ? {
                title: data.LastGame.Title,
                consoleName: data.LastGame.ConsoleName,
                icon: data.LastGame.ImageIcon?.startsWith('http')
                    ? data.LastGame.ImageIcon
                    : `https://media.retroachievements.org${data.LastGame.ImageIcon}`,
            } : null,
            recentAchievements: data.RecentAchievements
                ? Object.values(data.RecentAchievements)
                    .flatMap(game => Object.values(game))
                    .sort((a, b) => new Date(b.DateAwarded) - new Date(a.DateAwarded))
                    .slice(0, 5)
                    .map(achievement => ({
                        title: achievement.Title,
                        game: achievement.GameTitle,
                        points: achievement.Points,
                        dateAwarded: achievement.DateAwarded,
                        badgeUrl: `https://media.retroachievements.org/Badge/${achievement.BadgeName}.png`,
                        hardcore: achievement.HardcoreAchieved === 1,
                    }))
                : [],
        };
    } catch {
        console.error('Retro Fetch Error occurred (details hidden for security).');
        return null;
    }
}

// Timestamps change on every run; leaving them out lets an unchanged run skip the write (and the workflow's commit/deploy).
const withoutTimestamps = (stats) => JSON.stringify({
    ...stats,
    lastUpdated: undefined,
    xbox: stats?.xbox && { ...stats.xbox, lastFetchedAt: undefined },
});

async function main() {
    console.log('Fetching stats...');
    const existingStats = await readExistingStats();

    const [steam, xbox, retro, nintendo] = await Promise.all([
        fetchSteamStats(existingStats?.steam),
        fetchXboxStats(existingStats?.xbox),
        fetchRetroStats(),
        // Archive and artwork changes must persist even when the two top-five lists stay the same.
        publishNintendo(dirname(OUTPUT_FILE), process.env.NINTENDO_IMPORT, existingStats?.nintendo),
    ]);

    const data = {
        steam: steam ?? existingStats?.steam ?? null,
        xbox,
        retro: retro ?? existingStats?.retro ?? null,
        nintendo,
        lastUpdated: new Date().toISOString(),
    };

    if (existingStats && withoutTimestamps(data) === withoutTimestamps(existingStats)) {
        console.log('No stat changes; leaving stats.json untouched.');
        return;
    }

    await mkdir(dirname(OUTPUT_FILE), { recursive: true });
    await writeFile(OUTPUT_FILE, JSON.stringify(data, null, 2));
    console.log(`Stats updated successfully to ${OUTPUT_FILE}`);
}

await main();
