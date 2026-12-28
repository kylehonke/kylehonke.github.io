// Only this collector and the local setup command need Nintendo credentials.
// Protocol reference: https://pkg.go.dev/github.com/robtme/nintendo-go
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { normalizeHistory } from './nintendo-stats.js';

export const clientId = '5c38e31cd085304b';
export const accounts = 'https://accounts.nintendo.com/connect/1.0.0';
const historyUrl = 'https://app-api.znej.nintendo.com/api/v2.0/users/me/play_histories';
export class AuthorizationError extends Error {}

export async function requestJson(url, { method = 'GET', headers, body } = {}) {
    for (let attempt = 0; ; attempt++) {
        const response = await fetch(url, {
            method, body, redirect: 'error', signal: AbortSignal.timeout(15000),
            headers: { Accept: 'application/json', 'User-Agent': 'com.nintendo.znej/3.0.3 (iOS/26.0.1)', ...headers },
        });
        if (response.ok) return response.json();
        await response.body?.cancel();
        if ([400, 401, 403].includes(response.status)) throw new AuthorizationError();
        if (attempt || method !== 'GET' || ![429, 502, 503, 504].includes(response.status)) {
            throw new Error('Nintendo request failed');
        }
        await delay(1500);
    }
}

export async function collectNintendo(session) {
    const token = await requestJson(accounts + '/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            client_id: clientId, session_token: session,
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer-session-token',
        }),
    });
    const access = token.access_token;
    if (typeof access !== 'string' || !access || /\s/.test(access)) throw new AuthorizationError();
    if (process.env.GITHUB_ACTIONS === 'true') console.log('::add-mask::' + access.replaceAll('%', '%25'));
    const source = await requestJson(historyUrl, {
        headers: { Authorization: 'Bearer ' + access, 'Gentry-Locale': 'en-US' },
    });
    const rows = normalizeHistory(source);
    const serialized = JSON.stringify(rows);
    if ([session, access, token.id_token].some(value => value && serialized.includes(value))) {
        throw new Error('Rejected sensitive data');
    }
    return rows;
}

if (import.meta.main) {
    const session = process.env.NINTENDO_SESSION_TOKEN;
    if (!session) {
        console.log('Nintendo collection is disabled. Keeping saved activity.');
    } else {
        try {
            const rows = await collectNintendo(session);
            await writeFile(process.argv[2], JSON.stringify(rows), { flag: 'wx', mode: 0o600 });
            console.log('Nintendo activity collected.');
        } catch (error) {
            console.warn(error instanceof AuthorizationError
                ? '::warning::Nintendo authorization failed. Run the local setup again if the session expired.'
                : '::warning::Nintendo collection failed. Keeping saved activity.');
            process.exitCode = 1;
        }
    }
}
