import { test, expect } from 'playwright/test';

const asset = name => `https://images.example.test/${name}`;
const avatarImage = '<svg xmlns="http://www.w3.org/2000/svg" width="184" height="184"><rect width="184" height="184" fill="#5eead4"/><circle cx="92" cy="76" r="36" fill="#4a5568"/></svg>';
const frameImage = '<svg xmlns="http://www.w3.org/2000/svg" width="224" height="224"><rect x="6" y="6" width="212" height="212" rx="12" fill="none" stroke="#e53e3e" stroke-width="12"/></svg>';

function gamingStats() {
    return {
        steam: {
            profileUrl: 'https://steamcommunity.com/id/example/',
            avatar: asset('steam-avatar.jpg'),
            animatedAvatar: { animatedUrl: asset('steam-animated.gif'), staticUrl: asset('steam-equipped.jpg') },
            avatarFrame: { animatedUrl: asset('steam-frame-animated.png'), staticUrl: asset('steam-frame-static.png') },
            lastPlayed: 'A favorite game',
            games: [
                { name: 'An exceptionally long game title that wraps comfortably inside a narrow gaming card', playtime_forever: 6001, icon: asset('game-1.png') },
                { name: 'LongUnbrokenGameTitleThatStillNeedsToFitInsideEveryGamingCard', playtime_forever: 4500, icon: asset('game-2.png') },
                { name: 'A third favorite', playtime_forever: 1800, icon: asset('game-3.png') },
                { name: 'Not displayed', playtime_forever: 1200, icon: asset('game-4.png') },
            ],
        },
        xbox: {
            gamertag: 'testPlayer',
            gamerscore: 1234567,
            gamerPictureUrl: asset('xbox-avatar.png'),
            recentGames: [
                { titleId: '1', title: 'A long recent Xbox game title that should wrap gracefully', playtimeHours: '123h' },
                { titleId: '2', title: 'Another recent game', playtimeHours: '4h' },
            ],
        },
        retro: {
            user: 'retroPlayer',
            avatar: asset('retro-avatar.png'),
            hardcorePoints: 123456,
            softcorePoints: 456789,
            lastGame: { title: 'The Legend of Zelda: Ocarina of Time', consoleName: 'Nintendo 64' },
            recentAchievements: Array.from({ length: 4 }, (_, index) => ({
                title: index === 0 ? 'An achievement title with enough words to wrap onto several lines' : `Achievement ${index + 1}`,
                game: index === 0 ? 'The Legend of Zelda: A Link to the Past' : 'Another game with a lengthy title',
                points: 10 + index,
                dateAwarded: '2026-11-12T13:58:27Z',
                badgeUrl: asset(`badge-${index + 1}.png`),
                hardcore: true,
            })),
        },
    };
}

async function mockGaming(page, stats = gamingStats(), failedAssets = new Set()) {
    await page.route('**/stats.json', route => route.fulfill({ json: stats }));
    await page.route('https://images.example.test/**', route => {
        const name = new URL(route.request().url()).pathname.slice(1);
        return failedAssets.has(name)
            ? route.fulfill({ status: 404, body: '' })
            : route.fulfill({ contentType: 'image/svg+xml', body: name.includes('frame') ? frameImage : avatarImage });
    });
    await page.route('https://fonts.googleapis.com/**', route => route.abort());
    await page.goto('/extras/gaming');
    await expect(page.locator('.stat-card')).toHaveCount(stats.nintendo?.mostPlayed?.length || stats.nintendo?.recents?.length ? 4 : 3);
}

async function expectLoadedSource(image, src) {
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate(element => element.currentSrc)).toBe(src);
    await expect.poll(() => image.evaluate(element => element.complete && element.naturalWidth > 0)).toBe(true);
}

const midpoint = box => box.x + box.width / 2;

async function expectCentered(element, container) {
    const [elementBox, containerBox] = await Promise.all([element.boundingBox(), container.boundingBox()]);
    expect(elementBox).not.toBeNull();
    expect(containerBox).not.toBeNull();
    expect(Math.abs(midpoint(elementBox) - midpoint(containerBox))).toBeLessThanOrEqual(1);
}

async function expectAlignedAvatars(page) {
    const centers = new Map();
    for (const card of await page.locator('.stat-card').all()) {
        const image = card.locator('.profile-picture-image');
        await expectCentered(image, card);
        const box = await image.boundingBox();
        expect(box.width).toBeCloseTo(88, 1);
        expect(box.height).toBeCloseTo(88, 1);
        const row = (await card.boundingBox()).y;
        const center = box.y + box.height / 2;
        if (!centers.has(row)) centers.set(row, center);
        expect(Math.abs(center - centers.get(row))).toBeLessThanOrEqual(1);
    }
}

async function expectTextCentered(element, container) {
    const [textBox, containerBox] = await Promise.all([
        element.evaluate(node => {
            const range = document.createRange();
            range.selectNodeContents(node);
            const box = range.getBoundingClientRect();
            return { x: box.x, width: box.width };
        }),
        container.boundingBox(),
    ]);
    expect(Math.abs(midpoint(textBox) - midpoint(containerBox))).toBeLessThanOrEqual(1);
}

async function expectWithin(element, container) {
    const [elementBox, containerBox] = await Promise.all([element.boundingBox(), container.boundingBox()]);
    expect(elementBox).not.toBeNull();
    expect(containerBox).not.toBeNull();
    expect(elementBox.x).toBeGreaterThanOrEqual(containerBox.x - 1);
    expect(elementBox.x + elementBox.width).toBeLessThanOrEqual(containerBox.x + containerBox.width + 1);
}

test('platform pictures follow headers, keep their shapes, and show the complete Steam frame', async ({ page }) => {
    const stats = gamingStats();
    await mockGaming(page, stats);
    for (const platform of ['steam', 'xbox', 'retro']) {
        const card = page.getByRole('region', { name: platform, exact: true });
        const image = card.locator('.profile-picture-image');
        await expect(image).toBeVisible();
        const heading = await card.getByRole('heading').boundingBox();
        expect((await image.boundingBox()).y).toBeGreaterThanOrEqual(heading.y + heading.height);
        await expect(image).toHaveAttribute('alt', /\S+/);
        await expectCentered(image, card);
        if (platform === 'xbox') {
            await expect(image).toHaveCSS('border-radius', '50%');
        } else {
            const radius = await image.evaluate(element => Number.parseFloat(getComputedStyle(element).borderRadius));
            expect(radius).toBe(0);
        }
    }

    const steam = page.getByRole('region', { name: 'steam', exact: true });
    const stage = steam.locator('.profile-picture-stage');
    const image = steam.locator('.profile-picture-image');
    const frame = steam.locator('.profile-picture-frame');
    await expectLoadedSource(image, stats.steam.animatedAvatar.animatedUrl);
    await expectLoadedSource(frame, stats.steam.avatarFrame.animatedUrl);
    await expect(frame).toHaveAttribute('alt', '');
    const [imageBox, frameBox, stageBox] = await Promise.all([image.boundingBox(), frame.boundingBox(), stage.boundingBox()]);
    expect(frameBox.width / imageBox.width).toBeCloseTo(224 / 184, 2);
    expect(frameBox.height / imageBox.height).toBeCloseTo(224 / 184, 2);
    expect(Math.abs(midpoint(frameBox) - midpoint(imageBox))).toBeLessThanOrEqual(1);
    expect(frameBox.y).toBeGreaterThanOrEqual(stageBox.y - 1);
    expect(frameBox.y + frameBox.height).toBeLessThanOrEqual(stageBox.y + stageBox.height + 1);
    await expectWithin(frame, stage);
    await expect(steam.getByRole('listitem')).toHaveCount(3);
    await expect(steam.getByRole('listitem')).toContainText(stats.steam.games.slice(0, 3).map(game => game.name));
    const retro = page.getByRole('region', { name: 'retro', exact: true });
    await expect(retro.getByRole('listitem')).toContainText(stats.retro.recentAchievements.slice(0, 3).map(item => item.title));
    await expect(retro.getByRole('listitem')).toHaveCount(3);
});

test('Steam keeps its equipped animations with reduced motion enabled', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const stats = gamingStats();
    await mockGaming(page, stats);
    const steam = page.getByRole('region', { name: 'steam', exact: true });
    await expectLoadedSource(steam.locator('.profile-picture-image'), stats.steam.animatedAvatar.animatedUrl);
    await expectLoadedSource(steam.locator('.profile-picture-frame'), stats.steam.avatarFrame.animatedUrl);
});

test('failed animated layers independently fall back to their static versions', async ({ page }) => {
    const stats = gamingStats();
    await mockGaming(page, stats, new Set(['steam-animated.gif', 'steam-frame-animated.png']));
    const steam = page.getByRole('region', { name: 'steam', exact: true });
    await expectLoadedSource(steam.locator('.profile-picture-image'), stats.steam.animatedAvatar.staticUrl);
    await expectLoadedSource(steam.locator('.profile-picture-frame'), stats.steam.avatarFrame.staticUrl);
});

test('failed equipped avatars use the existing Steam avatar', async ({ page }) => {
    const stats = gamingStats();
    await mockGaming(page, stats, new Set(['steam-animated.gif', 'steam-equipped.jpg']));
    const steam = page.getByRole('region', { name: 'steam', exact: true });
    await expectLoadedSource(steam.locator('.profile-picture-image'), stats.steam.avatar);
    await expectLoadedSource(steam.locator('.profile-picture-frame'), stats.steam.avatarFrame.animatedUrl);
});

test('failed frame layers leave the avatar and reserved layout intact', async ({ page }) => {
    const stats = gamingStats();
    const failures = new Set();
    await mockGaming(page, stats, failures);
    const steam = page.getByRole('region', { name: 'steam', exact: true });
    await expectLoadedSource(steam.locator('.profile-picture-frame'), stats.steam.avatarFrame.animatedUrl);
    const before = await steam.locator('.profile-picture-stage').boundingBox();
    failures.add('steam-frame-animated.png');
    failures.add('steam-frame-static.png');
    await page.reload();
    await expectLoadedSource(steam.locator('.profile-picture-image'), stats.steam.animatedAvatar.animatedUrl);
    await expect(steam.locator('.profile-picture-frame')).toHaveCount(0);
    const after = await steam.locator('.profile-picture-stage').boundingBox();
    expect(after.width).toBeCloseTo(before.width, 1);
    expect(after.height).toBeCloseTo(before.height, 1);
    await expectAlignedAvatars(page);
});

test('missing or broken pictures produce stable placeholders without broken frames', async ({ page }) => {
    const stats = gamingStats();
    stats.retro.avatar = null;
    await mockGaming(page, stats, new Set([
        'steam-animated.gif', 'steam-equipped.jpg', 'steam-avatar.jpg',
        'steam-frame-animated.png', 'steam-frame-static.png', 'xbox-avatar.png',
    ]));
    for (const platform of ['steam', 'xbox', 'retro']) {
        const card = page.getByRole('region', { name: platform, exact: true });
        const placeholder = card.locator('.profile-picture-placeholder');
        await expect(placeholder).toBeVisible();
        await expectCentered(placeholder, card);
        await expect(card.locator('img.profile-picture-image')).toHaveCount(0);
    }
    await expect(page.locator('.profile-picture-frame')).toHaveCount(0);
});

test('older stats snapshots still show existing Steam and Xbox images', async ({ page }) => {
    const stats = gamingStats();
    delete stats.steam.animatedAvatar;
    delete stats.steam.avatarFrame;
    delete stats.retro.avatar;
    await mockGaming(page, stats);
    await expectLoadedSource(page.getByRole('region', { name: 'steam', exact: true }).locator('.profile-picture-image'), stats.steam.avatar);
    await expectLoadedSource(page.getByRole('region', { name: 'xbox', exact: true }).locator('.profile-picture-image'), stats.xbox.gamerPictureUrl);
    await expect(page.getByRole('region', { name: 'retro', exact: true }).locator('.profile-picture-placeholder')).toBeVisible();
    await expect(page.locator('.profile-picture-frame')).toHaveCount(0);
    await expectAlignedAvatars(page);
});

for (const width of [320, 688, 768, 1280]) {
    test(`gaming cards wrap and keep compact centered stats at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 1000 });
        const stats = gamingStats();
        stats.nintendo = { totalPlaytimeMinutes: 3676, mostPlayed: [{ titleId: '1', title: 'Stray', playtimeMinutes: 162 }] };
        await mockGaming(page, stats);
        const cards = page.locator('.stat-card');
        await expectAlignedAvatars(page);
        if (width === 320) {
            await expect(page.getByRole('region', { name: 'nintendo' }).locator('.profile-picture')).toHaveCSS('height', '88px');
        }
        await expect(page.getByRole('region', { name: 'xbox' }).getByRole('tabpanel').getByRole('button')).toHaveCount(stats.xbox.recentGames.length);
        for (const card of await cards.all()) {
            const box = await card.boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(width);
            for (const text of await card.locator('.stat-text-stack > *, .stat-figure > *, .game-compact .game-copy > *').all()) {
                await expectWithin(text, card);
            }
        }

        for (const figure of await page.locator('.stat-figure').all()) {
            const value = figure.locator(':scope > p');
            const label = figure.locator(':scope > span');
            await expectTextCentered(value, figure);
            await expectTextCentered(label, figure);
            const [valueBox, labelBox, fontSize] = await Promise.all([
                value.boundingBox(), label.boundingBox(), label.evaluate(element => Number.parseFloat(getComputedStyle(element).fontSize)),
            ]);
            const gap = labelBox.y - valueBox.y - valueBox.height;
            expect(gap).toBeGreaterThanOrEqual(-1);
            expect(gap).toBeLessThanOrEqual(fontSize / 2);
        }
        await expectCentered(page.locator('.xbox-gamerscore'), page.getByRole('region', { name: 'xbox', exact: true }));
        const retro = page.getByRole('region', { name: 'retro', exact: true });
        const figureBoxes = await retro.locator('.stat-figure').evaluateAll(elements => elements.map(element => {
            const box = element.getBoundingClientRect();
            return { left: box.left, right: box.right };
        }));
        const retroBox = await retro.boundingBox();
        const groupMidpoint = (Math.min(...figureBoxes.map(box => box.left)) + Math.max(...figureBoxes.map(box => box.right))) / 2;
        expect(Math.abs(groupMidpoint - midpoint(retroBox))).toBeLessThanOrEqual(1);

        for (const stack of await page.locator('.stat-text-stack').all()) {
            const spacing = await stack.evaluate(element => {
                const children = [...element.children];
                return children.slice(1).map((child, index) => ({
                    gap: child.getBoundingClientRect().top - children[index].getBoundingClientRect().bottom,
                    fontSize: Number.parseFloat(getComputedStyle(child).fontSize),
                }));
            });
            for (const { gap, fontSize } of spacing) {
                expect(gap).toBeGreaterThanOrEqual(-1);
                expect(gap).toBeLessThanOrEqual(fontSize / 2);
            }
        }
        const lastPlayed = page.locator('.retro-last-game');
        await expect(lastPlayed).toContainText(stats.retro.lastGame.title);
        await expect(lastPlayed).toContainText(stats.retro.lastGame.consoleName);
        await expectWithin(lastPlayed, retro);
    });
}

function xboxActivityStats() {
    const stats = gamingStats();
    stats.xbox.mostPlayed = Array.from({ length: 6 }, (_, i) => ({
        titleId: String(i), title: i === 0 ? 'A game title with enough words to wrap on a narrow screen' : 'Game ' + i,
        playtimeMinutes: 600 - i, unlocked: 4, total: i === 1 ? 0 : 12, lastPlayed: i === 0 ? '2026-11-20T16:00:00Z' : null,
        coverUrl: asset('cover-' + i), imageUrl: asset('tile-' + i),
    }));
    stats.xbox.recentUnlocks = Array.from({ length: 6 }, (_, i) => ({ key: 'u' + i, title: 'Unlock ' + i, game: 'Game ' + i,
        points: 10, unlockedAt: '2026-11-19T16:00:00Z', badgeUrl: asset('unlock-' + i) }));
    return stats;
}

for (const width of [320, 768, 1280]) {
    test(`Xbox rows expand in place and show five static unlocks at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const stats = xboxActivityStats();
        await mockGaming(page, stats, new Set(['cover-0', 'cover-1', 'tile-1']));
        const card = page.getByRole('region', { name: 'xbox', exact: true });
        const rows = card.locator('.expandable-game');
        const games = card.getByRole('tab', { name: 'Most played' });
        const unlocks = card.getByRole('tab', { name: 'Recent unlocks' });
        await expect(games).toHaveAttribute('aria-selected', 'true');
        await expect(rows).toHaveCount(5);
        await expect(rows.locator('button[aria-expanded="true"]')).toHaveCount(0);
        await rows.first().scrollIntoViewIfNeeded();
        const resting = await rows.first().boundingBox();
        await rows.first().hover({ position: { x: 10, y: 12 } });
        await expect(rows.first().locator('button')).toHaveAttribute('aria-expanded', 'true');
        await expect.poll(async () => (await rows.first().boundingBox()).height).toBeGreaterThan(resting.height);
        await expectLoadedSource(rows.first().locator('.game-cover'), asset('tile-0'));
        await expect(rows.first().locator('time')).toHaveAttribute('datetime', stats.xbox.mostPlayed[0].lastPlayed);
        const lastPlayed = new Date(stats.xbox.mostPlayed[0].lastPlayed);
        const label = await page.evaluate(date => date.toLocaleDateString('en-US', { dateStyle: 'medium' }), lastPlayed);
        await expect(rows.first().locator('time')).toHaveText(label);
        await expect(rows.first().locator('progress')).toHaveAttribute('max', '12');
        await expect(rows.first().locator('progress')).toHaveAttribute('value', '4');
        await expectWithin(rows.first().locator('.game-case'), card);
        await rows.nth(1).hover({ position: { x: 12, y: 8 } });
        await expect(rows.nth(1).locator('button')).toHaveAttribute('aria-expanded', 'true');
        await expect(rows.locator('button[aria-expanded="true"]')).toHaveCount(1);
        await expect(rows.nth(1).locator('.game-cover.game-art-placeholder')).toBeVisible();
        await expect(rows.nth(1).locator('progress, time')).toHaveCount(0);
        await unlocks.click();
        await expect(card.getByRole('tabpanel').locator('li')).toHaveCount(5);
        await expect(card.getByRole('tabpanel').getByRole('button')).toHaveCount(0);
        await expect(card.getByRole('tabpanel').getByText('Unlock 4')).toBeVisible();
        const indicator = card.locator('.segmented-indicator');
        await expect(unlocks).toHaveAttribute('aria-selected', 'true');
        await expect(indicator).not.toHaveCSS('transition-duration', '0s');
        await expect(async () => expectCentered(indicator, unlocks)).toPass({ timeout: 3000 });
        await games.click();
        await unlocks.click();
        await games.click();
        await expect(games).toHaveAttribute('aria-selected', 'true');
        await expect(rows).toHaveCount(5);
        await expect(async () => expectCentered(indicator, games)).toPass({ timeout: 3000 });
        await expect(rows.locator('button[aria-expanded="true"]')).toHaveCount(0);
    });
}

test.describe('touch interactions', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    test('tap opens, transfers, toggles and dismisses an Xbox case', async ({ page }) => {
        await mockGaming(page, xboxActivityStats());
        const row = page.locator('.expandable-game button');
        await row.first().tap();
        await expect(row.first()).toHaveAttribute('aria-expanded', 'true');
        await row.nth(1).tap();
        await expect(row.nth(1)).toHaveAttribute('aria-expanded', 'true');
        await expect(row.first()).toHaveAttribute('aria-expanded', 'false');
        await row.nth(1).tap();
        await expect(row.nth(1)).toHaveAttribute('aria-expanded', 'false');
        await row.first().tap();
        await page.locator('.xbox-gamerscore').tap();
        await expect(row.first()).toHaveAttribute('aria-expanded', 'false');
    });
});

test('defaults to unlocks when ranked games are unavailable', async ({ page }) => {
    const stats = xboxActivityStats();
    delete stats.xbox.recentGames;
    delete stats.xbox.mostPlayed;
    await mockGaming(page, stats);
    await expect(page.getByRole('region', { name: 'xbox' }).getByRole('tab', { name: 'Recent unlocks' })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('region', { name: 'xbox' }).getByRole('tab', { name: 'Most played' }).click();
    await expect(page.getByRole('region', { name: 'xbox' }).getByRole('tabpanel')).toContainText(/unavailable/i);
});

for (const width of [320, 1280]) {
    test(`Nintendo has two independent, static top-five lists at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 1000 });
        const stats = xboxActivityStats();
        const titles = Array.from({ length: 6 }, (_, i) => ({
            titleId: String(i), title: i ? 'Title ' + i : 'A very long Nintendo Switch title that needs room to wrap',
            icon: asset('nintendo-' + i), playtimeMinutes: 165 - i, lastPlayed: '2026-12-' + (21 + i),
        }));
        stats.nintendo = { totalPlaytimeMinutes: 3676, mostPlayed: titles, recents: [...titles].reverse() };
        await mockGaming(page, stats, new Set(['nintendo-1']));
        const card = page.getByRole('region', { name: 'nintendo' });
        const xbox = page.getByRole('region', { name: 'xbox' });
        await expect(card.getByText('@groovy')).toBeVisible();
        await expect(card.locator('.stat-card-header + .profile-picture:not(.profile-picture--round) img')).toHaveAttribute(
            'src', '/assets/gaming/nintendo/groovy-nintendo-pfp-1.webp');
        await expect.poll(() => card.locator('.profile-picture-image').evaluate(image => image.naturalWidth)).toBe(512);
        const figure = card.locator('.profile-picture + .stat-figure');
        await expect(figure.locator('p')).toHaveText('62');
        await expect(figure.locator('span')).toHaveText('hours played');
        await expectCentered(figure, card);
        await expect(card.getByRole('tab', { name: 'Most played' })).toHaveAttribute('aria-selected', 'true');
        const panel = card.getByRole('tabpanel');
        const rows = panel.getByRole('listitem');
        await expect(rows).toHaveCount(5);
        await expect(rows.first()).toContainText('2h 45m');
        await expect(rows.first().locator('img')).toHaveCSS('width', '48px');
        await expect(rows.nth(1).locator('.game-art-placeholder')).toHaveCSS('width', '48px');
        await expectWithin(rows.first().locator('.game-name'), card);
        await expect(panel.getByRole('button')).toHaveCount(0);
        await card.getByRole('tab', { name: 'Recents' }).click();
        await expect(figure.locator('p')).toHaveText('62');
        await expect(rows).toHaveCount(5);
        await expect(rows.first()).toContainText('Title 5');
        await expect(rows.first().locator('.stat-meta')).toHaveText('Last Played: 12/26/2026');
        await expect(panel.getByRole('button')).toHaveCount(0);
        await expect(xbox.getByRole('tab', { name: 'Most played' })).toHaveAttribute('aria-selected', 'true');
        await xbox.getByRole('tab', { name: 'Recent unlocks' }).click();
        await expect(card.getByRole('tab', { name: 'Recents' })).toHaveAttribute('aria-selected', 'true');
        await card.getByRole('tab', { name: 'Recents' }).press('ArrowLeft');
        await expect(rows.first()).toContainText('2h 45m');
    });
}

test('a short Nintendo list without dates needs no tabs or filler rows', async ({ page }) => {
    const stats = gamingStats();
    stats.nintendo = { mostPlayed: [{ titleId: '1', title: 'Stray', playtimeMinutes: 150 }], recents: [] };
    await mockGaming(page, stats);
    const card = page.getByRole('region', { name: 'nintendo' });
    await expect(card.locator('.stat-figure p')).toHaveText('---');
    await expect(card.getByRole('tab')).toHaveCount(0);
    await expect(card.getByRole('listitem')).toHaveCount(1);
    await expect(card).toContainText('2h 30m');
});

test('Nintendo rounds the total up only for partial hours', async ({ page }) => {
    const stats = gamingStats();
    stats.nintendo = { recents: [{ titleId: '1', title: 'Stray', lastPlayed: '2026-12-25' }] };
    await mockGaming(page, stats);
    const value = page.getByRole('region', { name: 'nintendo' }).locator('.stat-figure p');
    for (const [minutes, hours] of [[0, '0'], [1, '1'], [60, '1'], [61, '2']]) {
        stats.nintendo.totalPlaytimeMinutes = minutes;
        await page.reload();
        await expect(value).toHaveText(hours);
    }
});
