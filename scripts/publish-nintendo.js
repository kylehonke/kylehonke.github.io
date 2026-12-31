import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isTitleArt, mergeHistory, rankGames, totalPlaytimeMinutes, validateHistory, validateImport } from './nintendo-stats.js';

const artDirectory = 'assets/gaming/nintendo/titles';
const maxBytes = 2 * 1024 * 1024;

async function replaceFile(path, bytes) {
    const temporary = path + '.tmp';
    try {
        await writeFile(temporary, bytes, { flag: 'wx' });
        await rename(temporary, path);
    } finally {
        await rm(temporary, { force: true });
    }
}

function imageType(bytes) {
    if (bytes.length > maxBytes || bytes.length < 32) return null;
    if (bytes.toString('hex', 0, 8) === '89504e470d0a1a0a' && bytes.toString('latin1', 12, 16) === 'IHDR') return 'png';
    if (bytes.toString('hex', 0, 3) === 'ffd8ff' && bytes.toString('hex', bytes.length - 2) === 'ffd9') return 'jpg';
    if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 15) === 'WEBPVP8') return 'webp';
    return null;
}

async function thumbnail(root, titleId, url) {
    const base = artDirectory + '/' + titleId;
    for (const extension of ['jpg', 'png', 'webp']) {
        const file = base + '.' + extension;
        try {
            if (imageType(await readFile(join(root, file))) === extension) return '/' + file;
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    }
    if (!isTitleArt(url)) return null;
    const response = await fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(8000) });
    if (!response.ok || Number(response.headers.get('content-length')) > maxBytes) throw new Error('Art unavailable');
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
        length += chunk.length;
        if (length > maxBytes) throw new Error('Oversized image');
        chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const extension = imageType(bytes);
    if (!extension) throw new Error('Invalid image');
    const file = base + '.' + extension;
    await mkdir(join(root, artDirectory), { recursive: true });
    await replaceFile(join(root, file), bytes);
    return '/' + file;
}

async function loadImport(path) {
    if (!path) return [];
    try {
        return validateImport(JSON.parse(await readFile(path, 'utf8')));
    } catch {
        console.warn('::warning::Invalid Nintendo import. Using saved history.');
        return [];
    }
}

export async function publishNintendo(root, input, cached) {
    const path = join(root, 'nintendo-full-history.json');
    try {
        const previous = validateHistory(JSON.parse(await readFile(path, 'utf8')));
        const rows = await loadImport(input);
        const history = mergeHistory(previous, rows);
        const minutes = totalPlaytimeMinutes(history, cached?.totalPlaytimeMinutes);
        if (JSON.stringify(previous) !== JSON.stringify(history)) {
            await replaceFile(path, JSON.stringify(history, null, 2) + '\n');
            console.log('Updated Nintendo history.');
        }
        if (history.games.some(game => Object.keys(game.minutesByPlatform).length > 1)) {
            console.warn('Multiple platforms for one Nintendo ID. Using the largest confirmed total.');
        }
        const card = rankGames(history);
        const displayed = [...card.mostPlayed, ...card.recents];
        if (!displayed.length) return cached;
        const urls = new Map();
        for (const row of rows) {
            if (row.imageUrl && !urls.has(row.titleId)) urls.set(row.titleId, row.imageUrl);
        }
        const icons = new Map();
        await Promise.all([...new Set(displayed.map(game => game.titleId))].map(async id => {
            try {
                icons.set(id, await thumbnail(root, id, urls.get(id)));
            } catch {
                console.warn('Could not cache Nintendo thumbnail.');
            }
        }));
        for (const game of displayed) game.icon = icons.get(game.titleId) ?? null;
        return { ...card, totalPlaytimeMinutes: minutes };
    } catch {
        console.warn('::warning::Cannot update Nintendo history. Check the committed archive and restore it from Git if damaged.');
        return cached;
    }
}
