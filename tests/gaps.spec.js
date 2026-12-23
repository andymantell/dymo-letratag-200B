import { test, expect } from '@playwright/test';
import { openLabel, fakePrinter, printedJobs, printAndCapture, solidColumn } from './helpers.js';

const MM = 16; // printer columns per mm
// a border puts ink in a label's first and last column, so blank columns at the end are the gap
const gapAfter = (job) => {
  let n = 0;
  for (let x = job.width - 1; x >= 0; x--, n++) for (let y = 0; y < 32; y++) if (job.pixel(x, y)) return n / MM;
  return n / MM;
};
const list = { parts: [{ text: '{line}' }], border: true, batch: ['A', 'B', 'C'] };
async function printList(page) {
  await page.evaluate(() => { window.__packets.length = 0; });
  await page.click('#printBatch');
  await expect(page.locator('#status')).toHaveText('Printed 3 labels.', { timeout: 20000 });
  return printedJobs(page);
}

test.beforeEach(async ({ page }) => { await fakePrinter(page); });

for (const fine of [false, true]) {
  test(`labels printed in one go have blank tape between them${fine ? ' (fine detail)' : ''}`, async ({ page }) => {
    await openLabel(page, list, { fine });
    const jobs = await printList(page);
    expect(jobs.map(gapAfter)).toEqual([5, 5, 0]); // none after the last: the printer feeds that itself
    expect(jobs.every((j) => solidColumn(j, 0))).toBe(true);
  });
}

test('a queue has the same gaps', async ({ page }) => {
  const labels = ['A', 'B', 'C'].map((text) => ({ parts: [{ text }], invert: true }));
  await page.goto('./#label=' + encodeURIComponent(JSON.stringify({ labels })));
  await page.click('#printAll');
  await expect(page.locator('#status')).toHaveText('Printed 3 labels.', { timeout: 20000 });
  expect((await printedJobs(page)).map(gapAfter)).toEqual([5, 5, 0]);
});

test('copies have gaps too, but a single label does not', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'A' }], border: true });
  expect(gapAfter(await printAndCapture(page))).toBe(0);
  await page.fill('#copies', '3');
  expect(gapAfter(await printAndCapture(page))).toBe(5);
});

test('the gap can be changed and is remembered', async ({ page }) => {
  await openLabel(page, list);
  await page.fill('#tapeGap', '12');
  await page.reload();
  await expect(page.locator('#tapeGap')).toHaveValue('12');
  expect((await printList(page)).map(gapAfter)).toEqual([12, 12, 0]);
});

test('the screen stays on while printing, including after the page was hidden', async ({ page }) => {
  await page.addInitScript(() => {
    window.__locks = [];
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async (type) => {
      const lock = { type, released: false, release: async () => { lock.released = true; } };
      window.__locks.push(lock);
      return lock;
    } } });
  });
  const held = () => page.evaluate(() => window.__locks.map((l) => !l.released));
  await openLabel(page, list);
  expect(await held()).toEqual([]);
  await page.click('#printBatch');
  await expect.poll(held).toEqual([true]);
  // the browser drops the lock when the page is hidden; coming back takes a new one
  await page.evaluate(() => { window.__locks[0].released = true; document.dispatchEvent(new Event('visibilitychange')); });
  expect(await held()).toEqual([false, true]);
  await expect(page.locator('#status')).toHaveText('Printed 3 labels.', { timeout: 20000 });
  await expect.poll(held).toEqual([false, false]);
});
