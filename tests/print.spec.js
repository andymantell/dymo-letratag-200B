import { test, expect } from '@playwright/test';
import { openLabel, fakePrinter, printAndCapture, inkCount, inkRows } from './helpers.js';

test.beforeEach(async ({ page }) => { await fakePrinter(page); });

test('prints over (fake) Bluetooth in 240-byte chunks', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Hello' }] });
  const job = await printAndCapture(page);
  await expect(page.locator('#status')).toHaveText('Printed.');
  expect(job.header.slice(0, 4)).toEqual([0xff, 0xf0, 0x12, 0x34]);
  expect(job.body.length).toBe(job.bodyLen);
  for (const c of job.chunks.slice(0, -1)) expect(c.length).toBe(241);
  expect(job.chunks.at(-1).slice(-2)).toEqual([0x12, 0x34]);
  expect(job.height).toBe(32);
  expect(await page.locator('#connect').getAttribute('aria-label')).toContain('Letratag TEST');
});

test('only prints on the 30 rows the head can reach', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Hello' }], invert: true });
  const job = await printAndCapture(page);
  expect(inkCount(job, [0, 1])).toBe(0);
  expect(inkCount(job, [31, 32])).toBe(0);
  const { top, bottom } = inkRows(job);
  expect([top, bottom]).toEqual([1, 30]);
});

test('normal mode sends each column twice; fine detail sends real columns at the same length', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Wavy' }] });
  const normal = await printAndCapture(page);
  for (let x = 0; x < normal.width; x += 2) for (let y = 0; y < 32; y++) expect(normal.pixel(x, y)).toBe(normal.pixel(x + 1, y));

  await openLabel(page, { parts: [{ text: 'Wavy' }] }, { fine: true });
  const fine = await printAndCapture(page);
  expect(Math.abs(fine.width - normal.width)).toBeLessThanOrEqual(8);
  let differs = false;
  for (let x = 0; x < fine.width - 1 && !differs; x += 2) for (let y = 0; y < 32; y++) if (fine.pixel(x, y) !== fine.pixel(x + 1, y)) { differs = true; break; }
  expect(differs).toBe(true);
});

test('sends the number of copies', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Two' }], copies: 3 });
  const job = await printAndCapture(page);
  expect(job.copies).toBe(3);
});

test('reports printer errors', async ({ page }) => {
  await fakePrinter(page, { reply: 7 });
  await openLabel(page, { parts: [{ text: 'Oops' }] });
  await page.click('#print');
  await expect(page.locator('#status')).toHaveText('No label cassette inserted.', { timeout: 15000 });
});
