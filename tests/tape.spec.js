import { test, expect } from '@playwright/test';
import { openLabel, printAndCapture, fakePrinter, inkCount } from './helpers.js';

const tapeBg = (page) => page.$eval('#tape', (t) => getComputedStyle(t).backgroundColor + ' ' + getComputedStyle(t).backgroundImage);

test('white tape by default, with a swatch for every tape Dymo sells', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Hi' }] });
  await expect(page.locator('#tapes [data-tape]')).toHaveCount(7);
  await expect(page.locator('[data-tape="white"]')).toHaveAttribute('aria-checked', 'true');
  expect(await tapeBg(page)).toContain('rgb(251, 251, 247)');
});

test('the chosen tape colours the preview and is remembered', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Hi' }] });
  await page.click('[data-tape="yellow"]');
  await expect(page.locator('[data-tape="yellow"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-tape="white"]')).toHaveAttribute('aria-checked', 'false');
  expect(await tapeBg(page)).toContain('rgb(246, 211, 48)');
  await page.reload();
  await expect(page.locator('[data-tape="yellow"]')).toHaveAttribute('aria-checked', 'true');
  expect(await tapeBg(page)).toContain('rgb(246, 211, 48)');
  // clear and metallic tapes show a pattern rather than a flat colour
  await page.click('[data-tape="clear"]');
  expect(await tapeBg(page)).toContain('conic-gradient');
  await page.click('[data-tape="metal"]');
  expect(await tapeBg(page)).toContain('linear-gradient');
});

test('the tape colour does not change what is printed', async ({ page }) => {
  await fakePrinter(page);
  await openLabel(page, { parts: [{ text: 'Hi' }] });
  const white = await printAndCapture(page);
  await page.click('[data-tape="red"]');
  const red = await printAndCapture(page);
  expect(inkCount(red)).toBe(inkCount(white));
  expect(red.packets).toEqual(white.packets);
});
