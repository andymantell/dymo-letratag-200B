import { test, expect } from '@playwright/test';
import jsQR from 'jsqr';
import { openLabel, fakePrinter, printAndCapture, chipNames } from './helpers.js';
import { code128 } from '../codes.js';

test.beforeEach(async ({ page }) => { await fakePrinter(page); });

/** Printed job -> one value per dot (normal mode sends every column twice). */
const dots = (job) => {
  const w = job.width / 2, at = (x, y) => job.pixel(x * 2, y);
  return { w, at };
};

test('a printed QR code decodes back to its text', async ({ page }) => {
  const url = 'https://example.com/shed';
  await openLabel(page, { parts: [{ qr: url }], pad: 4 });
  const { w, at } = dots(await printAndCapture(page));
  // scale up 6x with a white border so the decoder sees a normal image
  const S = 6, M = 8, W = (w + 2 * M) * S, Hh = (32 + 2 * M) * S, rgba = new Uint8ClampedArray(W * Hh * 4).fill(255);
  for (let y = 0; y < 32; y++) for (let x = 0; x < w; x++) if (at(x, y))
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const o = (((y + M) * S + j) * W + (x + M) * S + i) * 4; rgba[o] = rgba[o + 1] = rgba[o + 2] = 0; }
  const found = jsQR(rgba, W, Hh);
  expect(found?.data).toBe(url);
});

test('a printed barcode matches the Code 128 pattern, 2 dots per module, full height', async ({ page }) => {
  await openLabel(page, { parts: [{ barcode: 'SHED-01' }], pad: 0 });
  const { w, at } = dots(await printAndCapture(page));
  const row = Array.from({ length: w }, (_, x) => at(x, 15));
  const first = row.indexOf(1), last = row.lastIndexOf(1);
  const modules = [];
  for (let x = first; x <= last; x += 2) modules.push(row[x]);
  const expected = code128('SHED-01');
  while (expected.at(-1) === 0) expected.pop();
  expect(modules).toEqual(expected);
  // bars run the full printable height
  expect(at(first, 1)).toBe(1);
  expect(at(first, 30)).toBe(1);
});

test('the code editor switches kinds and warns when text is too long', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Shed' }] });
  await page.click('#addCode');
  await expect(page.locator('#editor h2')).toHaveText('Code part');
  await page.fill('#codeData', 'hello');
  await expect(page.locator('#codeInfo')).toContainText('QR code version 1');
  await expect.poll(() => chipNames(page)).toEqual(['Shed', 'QR: hello']);
  await page.click('[data-kind="bar"]');
  await expect(page.locator('#codeInfo')).toContainText('Code 128');
  await page.click('[data-kind="qr"]');
  await page.fill('#codeData', 'x'.repeat(80));
  await expect(page.locator('#codeInfo')).toContainText('Too long');
});

test('codes travel in links', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openLabel(page, { parts: [{ qr: 'wifi' }, { barcode: '123456', invert: true }] });
  expect(await chipNames(page)).toEqual(['QR: wifi', 'Barcode: 123456']);
  await page.click('#copyLink');
  await expect(page.locator('#status')).toContainText('Link copied');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.goto('about:blank'); await page.goto(link);
  await expect(page.locator('#status')).toContainText('Label loaded from link');
  const parts = await page.evaluate(() => JSON.parse(localStorage.getItem('lt.current')).parts);
  expect(parts.map((p) => [p.type, p.kind, p.data, p.invert])).toEqual([['code', 'qr', 'wifi', false], ['code', 'bar', '123456', true]]);
});
