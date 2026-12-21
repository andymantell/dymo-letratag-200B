import { test, expect } from '@playwright/test';
import { openLabel, fakePrinter } from './helpers.js';

test('a low battery reply shows under the print button', async ({ page }) => {
  await fakePrinter(page, { reply: 3 });
  await openLabel(page, { parts: [{ text: 'Hi' }] });
  await expect(page.locator('#printerState')).toBeHidden();
  await page.click('#print');
  await expect(page.locator('#status')).toHaveText('Printed, but the battery is low.', { timeout: 15000 });
  await expect(page.locator('#printerState')).toHaveText('Battery low');
});

test('a missing cassette reply is flagged', async ({ page }) => {
  await fakePrinter(page, { reply: 7 });
  await openLabel(page, { parts: [{ text: 'Hi' }] });
  await page.click('#print');
  await expect(page.locator('#printerState')).toHaveText('No cassette', { timeout: 15000 });
  await expect(page.locator('#printerState')).toHaveClass(/bad/);
});

test('a good print says the printer was fine', async ({ page }) => {
  await fakePrinter(page);
  await openLabel(page, { parts: [{ text: 'Hi' }] });
  await page.click('#print');
  await expect(page.locator('#printerState')).toHaveText('Printer OK at the last print', { timeout: 15000 });
});

test('the broadcast gives battery level and cassette as soon as it connects', async ({ page }) => {
  // byte 1: cassette 3 (12 mm); byte 2: level 2, charging
  await fakePrinter(page, { advert: [0x10, 0x03, 0x60] });
  await openLabel(page, { parts: [{ text: 'Hi' }] });
  await page.click('#connect');
  await expect(page.locator('#printerState')).toHaveText('Battery ▁▃▅, charging · cassette in');
  await expect(page.locator('#printerState')).not.toHaveClass(/bad/);
});

test('the broadcast flags no cassette and a flat battery', async ({ page }) => {
  await fakePrinter(page, { advert: [0x10, 0x00, 0x04] });
  await openLabel(page, { parts: [{ text: 'Hi' }] });
  await page.click('#connect');
  await expect(page.locator('#printerState')).toHaveText('Battery too low to print · no cassette');
  await expect(page.locator('#printerState')).toHaveClass(/bad/);
});
