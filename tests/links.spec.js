import { test, expect } from '@playwright/test';
import { openLabel, chipNames, circle } from './helpers.js';
import { gzipSync } from 'node:zlib';

const b64 = (buf) => Buffer.from(buf).toString('base64url');

test('opens a #label= JSON link with every kind of part', async ({ page }) => {
  await openLabel(page, {
    parts: [{ text: 'A', font: 'oswald' }, { svg: circle() }, { text: 'B\nC', italic: 1 }],
    border: 1, copies: 2,
  });
  expect(await chipNames(page)).toEqual(['A', 'Picture', 'B / C']);
  await expect(page.locator('#copies')).toHaveValue('2');
  await expect(page.locator('#frame')).toBeChecked();
});

test('opens a gzipped #labelz= link built outside the app', async ({ page }) => {
  const label = { parts: [{ text: 'Zipped' }, { svgz: b64(gzipSync(circle())) }], invert: true };
  await page.goto('./#labelz=' + b64(gzipSync(JSON.stringify(label))));
  await expect(page.locator('#status')).toContainText('Label loaded from link');
  expect(await chipNames(page)).toEqual(['Zipped', 'Picture']);
  await expect(page.locator('#invert')).toBeChecked();
});

test('still opens the older flat links', async ({ page }) => {
  await page.goto('./#svgz=' + b64(gzipSync(circle())) + '&before=Merry&text=Surf&invert=1');
  await expect(page.locator('#status')).toContainText('Label loaded from link');
  expect(await chipNames(page)).toEqual(['Merry', 'Picture', 'Surf']);
  // in flat links invert means the whole label, not each text part
  await expect(page.locator('#invert')).toBeChecked();
  const parts = await page.evaluate(() => JSON.parse(localStorage.getItem('lt.current')).parts);
  expect(parts.every((p) => !p.invert)).toBe(true);
});

test('Copy link round-trips every option', async ({ page, context, browserName }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const label = {
    parts: [
      { text: 'One', font: 'Pacifico', bold: false, italic: true, size: 60, spacing: 2, invert: true, effect: 'shadow', valign: 'top', rotate: 270 },
      { svg: circle(), size: 70, dither: true, effect: 'halftone', dir: 315, valign: 'bottom' },
    ],
    align: 'right', gap: 3, pad: 6, fixed: 50, invert: true, border: true, darkness: 40,
  };
  await openLabel(page, label);
  await page.click('#copyLink');
  await expect(page.locator('#status')).toContainText('Link copied');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain('#labelz=');
  const before = await page.evaluate(() => localStorage.getItem('lt.current'));
  await page.evaluate(() => localStorage.clear());
  await page.goto('about:blank');
  await page.goto(link);
  await expect(page.locator('#status')).toContainText('Label loaded from link');
  const strip = (s) => { const l = JSON.parse(s); l.parts.forEach((p) => { delete p.id; delete p.src; }); return l; };
  expect(strip(await page.evaluate(() => localStorage.getItem('lt.current')))).toEqual(strip(before));
});

test('a broken link shows a message instead of crashing', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./#labelz=not-really-gzip');
  await page.waitForTimeout(800);
  expect(errors).toEqual([]);
  await expect(page.locator('#chips .chip')).not.toHaveCount(0);
});
