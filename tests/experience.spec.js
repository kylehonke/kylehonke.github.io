import { test, expect } from 'playwright/test';
import { routes } from '../src/routes.js';
import { readFileSync } from 'node:fs';
import { duration, experienceAt, formatDate } from '../src/experience/timeline.js';

const data = JSON.parse(readFileSync(new URL('../src/data/experience.json', import.meta.url)));
const bas = data.entries.find(entry => entry.id === 'acc-bas');
const snapshot = experienceAt(data, '2026-11-19');
const rows = [...snapshot.now, ...snapshot.previously];
const transition = rows.flatMap(row => row.transitions)[0];

test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: new Date('2026-11-19T18:00:00Z') });
});

test('both sections are ordered and tiles start collapsed', async ({ page }) => {
    await page.goto('/experience/');
    for (const [heading, entries] of Object.entries(snapshot)) {
        const region = page.getByRole('region', { name: heading, exact: true });
        await expect(region).toHaveCount(entries.length ? 1 : 0);
        await expect(region.locator('.experience-name')).toHaveText(entries.map(row => row.title));
    }
    await expect(page.locator('details[open]')).toHaveCount(0);
});

test('Experience shows the confirmed BAS date and ends concurrent work overlaps on that day', async ({ page }) => {
    const conferral = '2026-12-10';
    await page.clock.setSystemTime(new Date(conferral + 'T18:00:00Z'));
    await page.goto('/experience/');
    const degree = page.getByRole('region', { name: 'previously' }).locator('#experience-' + bas.id);
    const dates = degree.locator('summary time');
    await expect(dates).toHaveText([formatDate(bas.start), 'Dec 10, 2026']);
    await expect(dates.last()).toHaveAttribute('datetime', conferral);
    await expect(degree.locator('.experience-duration')).toHaveText(duration(bas.start, conferral));
    await degree.locator('summary').click();
    if (bas.expectedEnd) await expect(degree.locator(`time[datetime="${bas.expectedEnd}"]`)).toHaveCount(0);

    const jobs = experienceAt(data, conferral).now.filter(entry => entry.type === 'work');
    expect(jobs.length).toBeGreaterThan(0);
    for (const job of jobs) {
        const tile = page.locator('#experience-' + job.id);
        await tile.locator('summary').click();
        const overlap = tile.getByRole('listitem').filter({ has: page.getByText(bas.title, { exact: true }) });
        await expect(overlap.locator('time').last()).toHaveAttribute('datetime', conferral);
    }
});

test('the heading and visible sections start their fades in overlapping order', async ({ page }) => {
    await page.goto('/experience/');
    const entrances = page.locator('.experience-page > h1, .experience-page > section');
    await expect(entrances).toHaveCount(1 + Object.values(snapshot).filter(entries => entries.length).length);
    const timings = await entrances.evaluateAll(nodes => nodes.map(node =>
        node.getAnimations().find(animation => animation.animationName === 'fade-in')?.effect.getTiming()));
    expect(timings[0]?.delay).toBe(0);
    for (let i = 1; i < timings.length; i++) {
        expect(timings[i]?.delay).toBeGreaterThan(timings[i - 1].delay);
        expect(timings[i].delay).toBeLessThan(timings[i - 1].delay + timings[i - 1].duration);
    }
});

test('a disclosure grows through intermediate heights and can reverse mid-close', async ({ page }) => {
    await page.goto('/experience/');
    const row = page.locator('details.experience-entry').first();
    await expect(page.getByRole('heading', { name: 'experience', exact: true })).toBeVisible();
    await expect(row).toBeVisible();
    await row.evaluate(async tile => {
        const summary = tile.querySelector('summary');
        const height = () => tile.getBoundingClientRect().height;
        async function waitForHeight(matches) {
            while (!matches(height())) await new Promise(resolve => requestAnimationFrame(resolve));
        }

        // Measure this entry's natural endpoints before exercising its transition.
        tile.style.setProperty('--motion-expand', '0s');
        const closed = height();
        tile.open = true;
        const open = height();
        tile.open = false;
        height();
        // Give a busy runner enough frames to observe both directions.
        tile.style.setProperty('--motion-expand', '600ms');
        const between = value => value > closed && value < open;

        summary.click();
        await waitForHeight(between);
        await waitForHeight(value => value === open);
        summary.click();
        await waitForHeight(between);
        summary.click();
        await waitForHeight(value => value === open);
        tile.style.removeProperty('--motion-expand');
    });
    await expect(row).toHaveAttribute('open', '');
});

test('Drop starts at the click, cancels on collapse and cannot stack on rapid reopening', async ({ page }) => {
    await page.goto('/experience/');
    const header = page.locator('summary.experience-top').first();
    const drop = header.locator('.experience-drop');
    // Hold the JS animation clock so even a slow runner can inspect the first frames.
    await page.clock.pauseAt(new Date('2026-11-19T18:03:00Z'));
    await header.click({ position: { x: 73, y: 19 } });
    await page.clock.runFor(32);
    await expect(drop).toHaveCount(1);
    const alpha = await drop.evaluate(canvas => {
        const ctx = canvas.getContext('2d');
        return ctx.getImageData(73 * devicePixelRatio, 20 * devicePixelRatio, 1, 1).data[3];
    });
    expect(alpha).toBeGreaterThan(0);
    await header.click();
    await expect(drop).toHaveCount(0);
    await page.clock.runFor(32);
    await expect(drop).toHaveCount(0);
    await header.evaluate(el => { el.click(); el.click(); el.click(); });
    await page.clock.runFor(32);
    await expect(drop).toHaveCount(1);
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await expect(drop).toHaveCount(0);
});

test('keyboard activation drops from the icon and the vertical stroke rotates both ways', async ({ page }) => {
    await page.goto('/experience/');
    const header = page.locator('summary.experience-top').first();
    await page.clock.pauseAt(new Date('2026-11-19T18:03:00Z'));
    const vertical = () => header.locator('.experience-toggle').evaluate(icon =>
        Math.round(new DOMMatrixReadOnly(getComputedStyle(icon, '::after').transform).b));
    await expect.poll(vertical).toBe(1);
    await header.press('Space');
    await page.clock.runFor(32);
    const drop = header.locator('.experience-drop');
    await expect(drop).toHaveCount(1);
    expect(await header.evaluate(el => {
        const icon = el.querySelector('.experience-toggle').getBoundingClientRect();
        const rect = el.getBoundingClientRect();
        const ctx = el.querySelector('canvas').getContext('2d');
        const x = icon.left + icon.width / 2 - rect.left;
        const y = icon.top + icon.height / 2 - rect.top;
        return ctx.getImageData(x * devicePixelRatio, y * devicePixelRatio, 1, 1).data[3];
    })).toBeGreaterThan(0);
    await expect.poll(vertical).toBe(0);
    await page.clock.fastForward(1000);
    await expect(drop).toHaveCount(0);
    await header.press('Enter');
    await page.clock.runFor(32);
    await expect(drop).toHaveCount(0);
    await expect.poll(vertical).toBe(1);
});

test.describe('touch disclosure', () => {
    test.use({ hasTouch: true, viewport: { width: 320, height: 780 } });
    test('a tap plays one education drop and a second tap clears it', async ({ page }) => {
        await page.goto('/experience/');
        const degree = page.locator('#experience-acc-bas');
        const header = degree.locator('summary');
        await page.clock.pauseAt(new Date('2026-11-19T18:03:00Z'));
        await header.tap();
        await page.clock.runFor(32);
        await expect(degree).toHaveAttribute('open', '');
        await expect(header.locator('canvas')).toHaveCount(1);
        await header.tap();
        await page.clock.runFor(32);
        await expect(degree).not.toHaveAttribute('open', '');
        await expect(header.locator('canvas')).toHaveCount(0);
    });
});

test('keyboard disclosure and navigation between linked roles', async ({ page }) => {
    test.skip(!transition, 'No published role transition to follow');
    await page.goto('/experience/');
    const current = page.locator('#experience-' + transition.to.id), earlier = page.locator('#experience-' + transition.from.id);
    await current.locator('summary').focus();
    await page.keyboard.press('Enter');
    const previousLink = current.getByRole('button', { name: transition.from.title, exact: true });
    await previousLink.focus();
    await page.keyboard.press('Enter');
    await expect(earlier.locator('summary')).toBeFocused();
    await expect(earlier).toHaveAttribute('open', '');
    await earlier.evaluate(() => new Promise(requestAnimationFrame));
    await expect(earlier.locator('.experience-drop')).toHaveCount(0);
    await earlier.getByRole('button', { name: transition.to.title, exact: true }).click();
    await expect(current.locator('summary')).toBeFocused();
});

test('an open tab refreshes across the Chicago date boundary', async ({ page }) => {
    test.skip(!transition, 'No published handoff to exercise');
    // Chicago midnight falls at 05:00 or 06:00 UTC depending on daylight saving.
    const utcDate = transition.date;
    const five = new Date(utcDate + 'T05:00:00Z');
    const atFive = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(five);
    const midnight = atFive === utcDate ? five : new Date(utcDate + 'T06:00:00Z');
    const start = new Date(midnight.getTime() - 60000);
    await page.clock.setSystemTime(start);
    await page.goto('/experience/');
    const target = page.locator('#experience-' + transition.to.id);
    await expect(target).toHaveCount(0);
    await page.clock.fastForward(61000);
    await expect(target).toBeVisible();
});

test('mobile navigation reaches Experience, fits the viewport and supports history', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 750 });
    await page.goto('/about/');
    const nav = page.getByRole('navigation', { name: 'Main' });
    const paths = await nav.getByRole('link').evaluateAll(links => links.map(link => link.pathname));
    const topLevel = routes.filter(route => !route.hidden && !route.path.slice(1).includes('/'));
    expect(paths.sort()).toEqual(topLevel.map(route => route.path).sort());
    await expect(nav.locator('a[href*="resume" i]')).toHaveCount(0);
    await nav.locator('a[href="/experience"]').click();
    await expect(page).toHaveURL(/\/experience\/?$/);
    const disclosure = page.locator('.experience-entry summary').first();
    await disclosure.click();
    await expect(page.locator('details[open]')).toHaveCount(1);
    const fits = await page.locator('nav a, .experience-top, .experience-name, .experience-dates').evaluateAll(nodes =>
        nodes.every(node => node.getBoundingClientRect().left >= 0 && node.getBoundingClientRect().right <= window.innerWidth));
    expect(fits).toBe(true);
    await page.goBack();
    await expect(page).toHaveURL(/\/about\/?$/);
    await expect(disclosure).toHaveCount(0);
    await page.goForward();
    await expect(disclosure).toBeVisible();

    // Keep this with mobile navigation coverage. A partially covered link can still pass a center click.
    await nav.locator('a[href="/extras"]').click();
    const firstExtra = page.getByRole('navigation', { name: 'Extras' }).getByRole('link').first();
    await expect(firstExtra).toBeVisible();
    const header = await nav.boundingBox();
    expect((await firstExtra.boundingBox()).y).toBeGreaterThanOrEqual(header.y + header.height);
});

test('the resume PDF is available by direct URL', async ({ request }) => {
    const response = await request.get('/resume.pdf');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toMatch(/^application\/pdf\b/i);
    const pdf = readFileSync(new URL('../public/resume.pdf', import.meta.url));
    expect(await response.body()).toEqual(pdf);
});
