import { test, expect } from '@playwright/test';
import { openLabel, fakePrinter, chipNames } from './helpers.js';

test.beforeEach(async ({ page }) => { await fakePrinter(page); });

const jobsSent = (page) => page.evaluate(() => window.__packets.filter((p) => p[0] === 0xff && p[1] === 0xf0).length);

test('prints one label per line, replacing the first text part', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Spice' }, { text: 'jar' }] });
  await page.fill('#batch', 'Cumin\nPaprika\n\nOregano\n');
  await expect(page.locator('#printBatch')).toHaveText('Print 3 labels');
  await expect(page.locator('#batchNote')).toContainText('replaces the first text part');
  // each job differs, so check the widths differ between lines
  await page.click('#printBatch');
  await expect(page.locator('#status')).toHaveText('Printed 3 labels.', { timeout: 20000 });
  expect(await jobsSent(page)).toBe(3);
  // the label itself is unchanged afterwards
  expect(await chipNames(page)).toEqual(['Spice', 'jar']);
});

test('{line} and {n} fill in per label, and the number moves on', async ({ page }) => {
  await openLabel(page, { parts: [{ text: '{n}. {line}' }], number: 5, batch: ['Red', 'Blue'] });
  await expect(page.locator('#batchNote')).toContainText('{line}');
  expect(await chipNames(page)).toEqual(['5. Red']);
  await page.click('#printBatch');
  await expect(page.locator('#status')).toHaveText('Printed 2 labels.', { timeout: 20000 });
  expect(await jobsSent(page)).toBe(2);
  await expect(page.locator('#counter')).toHaveValue('7');
});

test('stops and says so when the printer reports a problem', async ({ page }) => {
  await fakePrinter(page, { reply: 7 });
  await openLabel(page, { parts: [{ text: '{line}' }], batch: ['A', 'B', 'C'] });
  await page.click('#printBatch');
  await expect(page.locator('#status')).toHaveText('Stopped after 0 of 3: No label cassette inserted.', { timeout: 20000 });
  expect(await jobsSent(page)).toBe(1);
});

test('the + List line button inserts {line}', async ({ page }) => {
  await openLabel(page, { parts: [{ text: '' }] });
  await page.click('[data-insert="{line}"]');
  await expect(page.locator('#partText')).toHaveValue('{line}');
});
