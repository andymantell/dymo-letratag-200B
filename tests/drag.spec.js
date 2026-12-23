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

const long = { parts: [{ text: 'Go' }, { text: 'A long label that keeps going and going and going' }, { text: 'End' }] };
const scrollLeft = (page) => page.$eval('.tape-wrap', (w) => w.scrollLeft);

const metrics = (page) => page.$eval('.tape-wrap', (w) => {
  const c = document.getElementById('preview'), b = c.getBoundingClientRect(), r = w.getBoundingClientRect();
  return { sw: w.scrollWidth, cw: w.clientWidth, h: b.height, w: b.width, ratio: b.width / b.height / (c.width / c.height), x: r.x, y: r.y, ww: r.width, wh: r.height };
});
const swipeLeft = async (page) => {
  const m = await metrics(page);
  await drag(page, { x: m.x + m.ww * 0.9, y: m.y + m.wh / 2 }, { x: m.x + m.ww * 0.2, y: m.y + m.wh / 2 });
};

test('a long label is fitted to the screen, in proportion', async ({ page }) => {
  await openLabel(page, long);
  await expect(page.locator('#scrollLabel')).not.toBeChecked();
  const m = await metrics(page);
  expect(m.sw).toBeLessThanOrEqual(m.cw);
  expect(m.w).toBeGreaterThan(m.cw * 0.95);
  expect(m.ratio).toBeCloseTo(1, 1);
});

test('ticking Scroll long labels shows them full size, and is remembered', async ({ page }) => {
  await openLabel(page, long);
  const fitted = await metrics(page);
  await page.check('#scrollLabel');
  const m = await metrics(page);
  expect(m.sw).toBeGreaterThan(m.cw);
  expect(m.h).toBeGreaterThanOrEqual(96);
  expect(m.ratio).toBeCloseTo(1, 1);
  await page.reload();
  await expect(page.locator('#scrollLabel')).toBeChecked();
  expect((await metrics(page)).h).toBe(m.h);
  await page.uncheck('#scrollLabel');
  expect((await metrics(page)).h).toBe(fitted.h);
});

test('swiping scrolls a long label even when it is one selected part', async ({ page }) => {
  await openLabel(page, { parts: [long.parts[1]] });
  await page.check('#scrollLabel');
  expect(await selectedChip(page)).toBe(long.parts[1].text);
  await swipeLeft(page);
  await expect.poll(() => scrollLeft(page)).toBeGreaterThan(50);
});

test('swiping from any part scrolls, without moving or selecting parts', async ({ page }) => {
  await openLabel(page, long);
  await page.check('#scrollLabel');
  await swipeLeft(page);
  await expect.poll(() => scrollLeft(page)).toBeGreaterThan(50);
  expect(await chipNames(page)).toEqual(['Go', long.parts[1].text, 'End']);
  expect(await selectedChip(page)).toBe('Go');
});

test('choosing a part off screen scrolls it into view, and a tap on the label selects', async ({ page }) => {
  await openLabel(page, long);
  await page.check('#scrollLabel');
  expect(await scrollLeft(page)).toBe(0);
  await page.locator('#chips .chip').nth(2).click();
  await expect.poll(() => scrollLeft(page)).toBeGreaterThan(50);
  const end = await page.$eval('.tape-wrap', (w) => { const b = w.getBoundingClientRect(); return { x: b.right - 40, y: b.y + b.height / 2 }; });
  expect(await selectedChip(page)).toBe('End');
  await page.locator('#chips .chip').nth(0).click();
  await expect.poll(() => scrollLeft(page)).toBeLessThan(200);
  // tap the far right of the visible label: the middle part
  await page.mouse.click(end.x, end.y);
  await expect.poll(() => selectedChip(page)).toBe(long.parts[1].text);
});
