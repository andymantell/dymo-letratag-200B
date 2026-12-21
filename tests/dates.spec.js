import { test, expect } from '@playwright/test';
import { openLabel, chipNames, fakePrinter } from './helpers.js';

// pin "today" so the expected dates are fixed
const pin = (page, iso) => page.addInitScript((d) => { window.__today = d; }, iso);
const setToday = (page, iso) => page.evaluate((d) => { window.__today = d; }, iso);

test('dates fill in today, days, weeks, months and years ahead', async ({ page }) => {
  await pin(page, '2026-01-31T10:00:00');
  await openLabel(page, { parts: [{ text: '{date}' }, { text: '{date+10d}' }, { text: '{date+2w}' }, { text: '{date+1m}' }, { text: '{date+1y}' }] });
  // a month after 31 Jan is the last day of February
  expect(await chipNames(page)).toEqual(['31 Jan 2026', '10 Feb 2026', '14 Feb 2026', '28 Feb 2026', '31 Jan 2027']);
});

test('the date style can be changed and travels in links', async ({ page }) => {
  await pin(page, '2026-12-21T09:00:00');
  await openLabel(page, { parts: [{ text: 'Use by {date+3m}' }], dates: 'dd/mm/yy' });
  expect(await chipNames(page)).toEqual(['Use by 21/03/27']);
  await page.selectOption('#dates', 'dow d mon');
  await expect.poll(() => chipNames(page)).toEqual(['Use by Sun 21 Mar']);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lt.current')));
  expect(saved.dates).toBe('dow d mon');
});

test('insert buttons add date and number tokens at the cursor', async ({ page }) => {
  await pin(page, '2026-12-21T09:00:00');
  await openLabel(page, { parts: [{ text: 'Frozen ' }] });
  await page.locator('#partText').evaluate((t) => t.setSelectionRange(7, 7));
  await page.click('[data-insert="{date}"]');
  await expect(page.locator('#partText')).toHaveValue('Frozen {date}');
  await page.fill('#dateN', '6');
  await page.selectOption('#dateUnit', 'w');
  await page.click('[data-act="dateIn"]');
  await expect(page.locator('#partText')).toHaveValue('Frozen {date}{date+6w}');
  await page.click('[data-insert="{n}"]');
  await expect(page.locator('#partText')).toHaveValue('Frozen {date}{date+6w}{n}');
  await expect(page.locator('.freezer summary')).toHaveText('Freezer times');
});

test('dates are worked out when you press Print', async ({ page }) => {
  await fakePrinter(page);
  await pin(page, '2026-12-21T09:00:00');
  await openLabel(page, { parts: [{ text: '{date}' }] });
  expect(await chipNames(page)).toEqual(['21 Dec 2026']);
  await setToday(page, '2027-01-05T09:00:00');
  await page.click('#print');
  await expect(page.locator('#status')).toHaveText('Printed.');
  expect(await chipNames(page)).toEqual(['5 Jan 2027']);
});

test('{n} prints each copy as its own numbered job and moves the next number on', async ({ page }) => {
  await fakePrinter(page);
  await openLabel(page, { parts: [{ text: 'Box {n}' }], number: 7, copies: 3 });
  expect(await chipNames(page)).toEqual(['Box 7']);
  await page.click('#print');
  await expect(page.locator('#status')).toHaveText('Printed.', { timeout: 15000 });
  const headers = await page.evaluate(() => window.__packets.filter((p) => p[0] === 0xff && p[1] === 0xf0).length);
  expect(headers).toBe(3);
  await expect(page.locator('#counter')).toHaveValue('10');
  expect(await chipNames(page)).toEqual(['Box 10']);
});
