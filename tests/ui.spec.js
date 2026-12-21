import { test, expect } from '@playwright/test';
import { openLabel } from './helpers.js';

test('horizontal align is only active with a fixed length', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Align' }] });
  await expect(page.locator('[data-align=left]')).toBeDisabled();
  await expect(page.locator('#alignNote')).toBeVisible();
  await page.fill('#fixed', '60');
  await expect(page.locator('[data-align=left]')).toBeEnabled();
  await expect(page.locator('#alignNote')).toBeHidden();
});

test('vertical position is only active below 100%', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Small' }] });
  await expect(page.locator('[data-valign=top]')).toBeDisabled();
  await page.locator('#partSize').fill('60');
  await expect(page.locator('[data-valign=top]')).toBeEnabled();
});

test('the info button shows the intro', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#about')).toBeHidden();
  await page.click('#infoBtn');
  await expect(page.locator('#about')).toBeVisible();
  await expect(page.locator('#infoBtn')).toHaveAttribute('aria-expanded', 'true');
});

test('the header and preview stay at the top while scrolling', async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => scrollTo(0, 2000));
  await page.waitForTimeout(200);
  const top = await page.$eval('header', (h) => h.getBoundingClientRect().top);
  const preview = await page.$eval('#preview', (c) => c.getBoundingClientRect().top);
  expect(top).toBe(0);
  expect(preview).toBeLessThan(200);
});

test('the install banner appears and remembers Not now', async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => localStorage.removeItem('lt.installDismissed'));
  await page.reload();
  const fire = () => page.evaluate(() => {
    const e = new Event('beforeinstallprompt');
    e.prompt = async () => {}; e.userChoice = Promise.resolve({ outcome: 'dismissed' });
    dispatchEvent(e);
  });
  await fire();
  await expect(page.locator('#install')).toBeVisible();
  await page.click('#installNo');
  await expect(page.locator('#install')).toBeHidden();
  await page.reload();
  await fire();
  await expect(page.locator('#install')).toBeHidden();
});

test('tells AI agents where the instructions are', async ({ page, request }) => {
  await page.goto('./');
  await expect(page.locator('link[rel=alternate][href="llms.txt"]')).toHaveCount(1);
  const llms = await request.get('llms.txt');
  expect(llms.ok()).toBe(true);
  expect(await llms.text()).toContain('#labelz=');
});

test('big screens get three columns', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop only');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  const xs = await page.$$eval('#editor, main section', (s) => [...new Set(s.map((e) => Math.round(e.getBoundingClientRect().x)))]);
  expect(xs.length).toBeGreaterThanOrEqual(3);
});

test('the fade compass appears for gradient fills and sets the direction', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Fade' }] });
  await expect(page.locator('.compass-wrap')).toBeHidden();
  await page.click('[data-effect="fade"]');
  await expect(page.locator('.compass-wrap')).toBeVisible();
  await expect(page.locator('[data-dir="90"]')).toHaveAttribute('aria-pressed', 'true');
  await page.click('[data-dir="225"]');
  await expect(page.locator('[data-dir="225"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lt.current')).parts[0])).toMatchObject({ effect: 'fade', dir: 225 });
  await page.click('[data-effect="outline"]');
  await expect(page.locator('.compass-wrap')).toBeHidden();
});

test('the direction buttons turn text', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Turn' }] });
  const before = Number(await page.textContent('#dots'));
  await page.click('[data-rotate="90"]');
  await expect(page.locator('[data-rotate="90"]')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => Number(await page.textContent('#dots'))).toBeLessThan(before);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lt.current')).parts[0].rotate)).toBe(90);
});
