// Local only. Neither the browser callback nor the resulting session belongs in a command line.
import { createHash, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { accounts, clientId, collectNintendo, requestJson } from './fetch-nintendo.js';
import { mergeHistory, rankGames } from './nintendo-stats.js';

const redirect = 'npf' + clientId + '://auth';
const repo = 'kylehonke/kylehonke.github.io';
const environment = 'repos/' + repo + '/environments/nintendo';

export function newLogin() {
    const verifier = randomBytes(32).toString('base64url');
    const state = randomBytes(36).toString('base64url');
    const params = new URLSearchParams({
        client_id: clientId, redirect_uri: redirect, state, response_type: 'session_token_code',
        scope: 'openid user user.mii user.email user.links[].id', theme: 'login_form',
        session_token_code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        session_token_code_challenge_method: 'S256',
    });
    return { verifier, state, url: accounts + '/authorize?' + params };
}

export async function exchangeCallback(input, login) {
    const callback = new URL(input.trim());
    const fields = new URLSearchParams(callback.hash.slice(1));
    const code = fields.get('session_token_code');
    if (callback.href.split('#')[0] !== redirect || fields.get('state') !== login.state || !code) {
        throw new Error('Unexpected Nintendo callback');
    }
    const result = await requestJson(accounts + '/api/session_token', {
        method: 'POST',
        body: new URLSearchParams({
            client_id: clientId, session_token_code: code, session_token_code_verifier: login.verifier,
        }),
    });
    if (typeof result.session_token !== 'string' || !result.session_token || /\s/.test(result.session_token)) {
        throw new Error('Missing Nintendo session');
    }
    return result.session_token;
}

function gh(args, input) {
    const result = spawnSync('gh', args, { input, encoding: 'utf8', env: { ...process.env, GH_HOST: 'github.com' } });
    if (result.status !== 0) throw new Error('GitHub CLI failed');
    return result.stdout;
}

function verifyEnvironment() {
    const settings = JSON.parse(gh(['api', environment]));
    const rules = JSON.parse(gh(['api', environment + '/deployment-branch-policies']));
    const rule = rules.branch_policies[0];
    if (!settings.deployment_branch_policy?.custom_branch_policies || rules.total_count !== 1
        || rule.name !== 'main' || rule.type !== 'branch') throw new Error('Unsafe environment');
}

async function setup() {
    const save = process.argv[2] === '--save';
    if (process.env.CI || !process.stdin.isTTY || !process.stdout.isTTY || process.argv.length !== (save ? 3 : 2)) {
        throw new Error('Use an interactive local terminal');
    }
    if (save) verifyEnvironment();
    const login = newLogin();
    console.log('Open the following Nintendo sign-in URL in a private browser window.\n' + login.url);
    console.log('Copy the link address of “Select this person”. Paste it below and press Enter. Input is hidden.');
    const terminal = createInterface({
        input: process.stdin, terminal: true, historySize: 0,
        output: new Writable({ write(chunk, encoding, done) { done(); } }),
    });
    let callback;
    try {
        callback = await terminal.question('');
    } finally {
        terminal.close();
    }
    const session = await exchangeCallback(callback, login);
    const rows = await collectNintendo(session);
    const history = mergeHistory({ version: 1, games: [] }, rows);
    const { mostPlayed, recents } = rankGames(history);
    console.log('Distinct games', history.games.length, '| Rows with approved art', rows.filter(row => row.imageUrl).length);
    console.table(mostPlayed.map(({ title, playtimeMinutes }) => ({ title, playtimeMinutes })));
    console.table(recents.map(({ title, lastPlayed }) => ({ title, lastPlayed })));
    console.table([...new Set(rows.map(row => row.platform))].map(platform => {
        const games = rows.filter(row => row.platform === platform);
        return {
            platform, games: games.length, missingMinutes: games.filter(row => row.playtimeMinutes === null).length,
            missingDates: games.filter(row => !row.lastPlayed).length, missingArt: games.filter(row => !row.imageUrl).length,
        };
    }));
    if (!mostPlayed.length) throw new Error('No ranked games');
    if (!save) return console.log('Dry run complete. No secret saved.');
    const confirm = createInterface({ input: process.stdin, output: process.stdout });
    try {
        const answer = await confirm.question('Save this account for automatic public history updates? [y/N] ');
        if (answer.trim().toLowerCase() !== 'y') return;
    } finally {
        confirm.close();
    }
    verifyEnvironment();
    gh(['secret', 'set', 'NINTENDO_SESSION_TOKEN', '--env', 'nintendo', '--repo', repo], session);
    console.log('Saved the Nintendo environment secret.');
}

if (import.meta.main) {
    setup().catch(() => {
        console.error('Setup failed. Check the sign-in link, GitHub CLI access and main-only environment rule, then retry.');
        process.exitCode = 1;
    });
}
