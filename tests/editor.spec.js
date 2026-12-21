import { test, expect } from '@playwright/test';
import { openLabel, chipNames, selectedChip, circle } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('starts with a Spare keys label and no errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.reload();
  await expect(page.locator('#chips .chip')).toHaveCount(1);
  expect(await chipNames(page)).toEqual(['Spare keys']);
  await expect(page.locator('#len')).not.toHaveText('0');
  expect(errors).toEqual([]);
});

test('adds, edits, moves and deletes parts', async ({ page }) => {
  await page.click('#addText');
  await page.fill('#partText', 'Hello');
  await expect.poll(() => chipNames(page)).toEqual(['Spare keys', 'Hello']);

  await page.locator('#img').setInputFiles({ name: 'dot.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(circle()) });
  await expect.poll(() => chipNames(page)).toEqual(['Spare keys', 'Hello', 'Picture']);
  await expect(page.locator('#editor h2')).toHaveText('Picture part');

  await page.locator('#chips .chip').first().click();
  await expect.poll(() => selectedChip(page)).toBe('Spare keys');
  await page.click('[data-act="right"]');
  await expect.poll(() => chipNames(page)).toEqual(['Hello', 'Spare keys', 'Picture']);

  await page.click('[data-act="delete"]');
  await expect.poll(() => chipNames(page)).toEqual(['Hello', 'Picture']);
});

test('keeps the label after a reload, and New label resets it', async ({ page }) => {
  await page.fill('#partText', 'Garage');
  await expect.poll(() => chipNames(page)).toEqual(['Garage']);
  await page.reload();
  await expect.poll(() => chipNames(page)).toEqual(['Garage']);
  page.on('dialog', (d) => d.accept());
  await page.click('#newLabel');
  await expect.poll(() => chipNames(page)).not.toEqual(['Garage']);
});

test('text style controls update the part', async ({ page }) => {
  await page.click('[data-font="Oswald"]');
  await expect(page.locator('[data-font="Oswald"]')).toHaveAttribute('aria-pressed', 'true');
  await page.click('[data-act="italic"]');
  await expect(page.locator('[data-act="italic"]')).toHaveAttribute('aria-pressed', 'true');
  await page.click('[data-effect="outline"]');
  await expect(page.locator('[data-effect="outline"]')).toHaveAttribute('aria-pressed', 'true');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lt.current')).parts[0]);
  expect(saved).toMatchObject({ font: 'Oswald', italic: true, effect: 'outline' });
});

test('saves a label and reloads it from the list', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'Shed' }] });
  await page.click('#save');
  await expect(page.locator('#saved')).toContainText('Shed');
  await page.fill('#partText', 'Changed');
  await page.click('#saved [data-use="0"]');
  await expect.poll(() => chipNames(page)).toEqual(['Shed']);
});

test('undo and redo step through changes', async ({ page }) => {
  await openLabel(page, { parts: [{ text: 'One' }] });
  await expect(page.locator('#undo')).toBeDisabled();
  await page.click('#addText');
  await page.fill('#partText', 'Two');
  await page.waitForTimeout(800);
  await page.click('[data-effect="outline"]');
  await expect.poll(() => chipNames(page)).toEqual(['One', 'Two']);

  await page.click('#undo'); // effect
  await expect(page.locator('[data-effect="none"]')).toHaveAttribute('aria-pressed', 'true');
  await page.click('#undo'); // added text
  await expect.poll(() => chipNames(page)).toEqual(['One']);
  await expect(page.locator('#undo')).toBeDisabled();

  await page.click('#redo');
  await expect.poll(() => chipNames(page)).toEqual(['One', 'Two']);
  // keyboard shortcuts outside text fields
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await expect.poll(() => chipNames(page)).toEqual(['One']);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => chipNames(page)).toEqual(['One', 'Two']);
  // a new change clears redo
  await page.click('[data-act="delete"]');
  await expect(page.locator('#redo')).toBeDisabled();
});
