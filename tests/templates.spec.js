import { test, expect } from '@playwright/test';
import { openLabel, chipNames } from './helpers.js';

test('every template loads a printable label, and undo goes back', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { window.__today = '2026-12-21T09:00:00'; });
  await openLabel(page, { parts: [{ text: 'Mine' }] });
  const n = await page.locator('[data-template]').count();
  expect(n).toBeGreaterThanOrEqual(7);
  for (let i = 0; i < n; i++) {
    const name = await page.locator('[data-template] b').nth(i).textContent();
    await page.locator('[data-template]').nth(i).click();
    await expect(page.locator('#status')).toContainText(`the ${name} template`);
    expect((await chipNames(page)).length).toBeGreaterThan(0);
    expect(Number(await page.textContent('#dots'))).toBeGreaterThan(50);
  }
  await page.getByRole('button', { name: /Freezer/ }).click();
  await expect.poll(() => chipNames(page)).toEqual(['Chilli', 'Frozen 21 Dec 2026 / Use by 21 Mar 2027']);
  await page.getByRole('button', { name: /Spice jars/ }).click();
  await expect(page.locator('#printBatch')).toHaveText('Print 4 labels');
  await page.getByRole('button', { name: /Folder spine/ }).click();
  await expect(page.locator('#fixed')).toHaveValue('100');
  await expect(page.locator('#frame')).toBeChecked();
  await page.click('#undo');
  await expect.poll(() => chipNames(page)).toEqual(['Cumin']);
  expect(errors).toEqual([]);
});
