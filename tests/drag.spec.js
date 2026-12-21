import { test, expect } from '@playwright/test';
import { openLabel, chipNames, selectedChip } from './helpers.js';

const three = { parts: [{ text: 'AAA' }, { text: 'BBB' }, { text: 'CCC' }] };

/** Drag with real touch events where the device has touch, otherwise the mouse. */
async function drag(page, from, to) {
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    for (let i = 1; i <= 15; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (to.x - from.x) * i / 15, y: from.y + (to.y - from.y) * i / 15 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    for (let i = 1; i <= 15; i++) await page.mouse.move(from.x + (to.x - from.x) * i / 15, from.y + (to.y - from.y) * i / 15);
    await page.mouse.up();
  }
  await page.waitForTimeout(200);
}
const centre = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });

test('dragging on the preview reorders parts', async ({ page }) => {
  await openLabel(page, three);
  const r = await page.$eval('#preview', (c) => { const b = c.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
  await drag(page, { x: r.x + r.w * 0.2, y: r.y + r.h / 2 }, { x: r.x + r.w * 0.95, y: r.y + r.h / 2 });
  await expect.poll(() => chipNames(page)).toEqual(['BBB', 'CCC', 'AAA']);
  expect(await selectedChip(page)).toBe('AAA');
});

test('dragging a chip reorders parts and a tap still selects', async ({ page }) => {
  await openLabel(page, three);
  await drag(page, await centre(page, '#chips .chip:nth-child(1)'), await centre(page, '#chips .chip:nth-child(3)'));
  await expect.poll(() => chipNames(page)).toEqual(['BBB', 'CCC', 'AAA']);
  await drag(page, await centre(page, '#chips .chip:nth-child(3)'), await centre(page, '#chips .chip:nth-child(1)'));
  await expect.poll(() => chipNames(page)).toEqual(['AAA', 'BBB', 'CCC']);
  await page.locator('#chips .chip').nth(1).click();
  await expect.poll(() => selectedChip(page)).toBe('BBB');
  expect(await page.evaluate(() => String(getSelection()))).toBe('');
});
