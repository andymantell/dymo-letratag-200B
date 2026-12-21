import { test, expect } from '@playwright/test';
import { openLabel, fakePrinter, printAndCapture, inkCount, inkRows, solidColumn, circle } from './helpers.js';

test.beforeEach(async ({ page }) => { await fakePrinter(page); });

const render = async (page, label, opts) => { await openLabel(page, label, opts); return printAndCapture(page); };
const text = (o = {}) => ({ parts: [{ text: 'Label', font: 'Archivo Black', ...o }] });

test('text fills the printable height', async ({ page }) => {
  const job = await render(page, text());
  const { top, bottom } = inkRows(job);
  expect(top).toBeLessThanOrEqual(2);
  expect(bottom).toBeGreaterThanOrEqual(29);
});

test('every effect renders, and differs from solid where it should', async ({ page }) => {
  const solid = inkCount(await render(page, text()));
  const ink = {};
  for (const effect of ['dotted', 'grey', 'stripes', 'diagonal', 'outline', 'shadow', 'block', 'thinner', 'underline', 'frame', 'mirror', 'flip']) {
    ink[effect] = inkCount(await render(page, text({ effect })));
    expect(ink[effect], effect).toBeGreaterThan(0);
  }
  for (const lighter of ['dotted', 'grey', 'stripes', 'diagonal', 'outline', 'thinner']) expect(ink[lighter], lighter).toBeLessThan(solid);
  expect(ink.dotted).toBeLessThan(solid * 0.35);
  expect(Math.abs(ink.mirror - solid)).toBeLessThan(solid * 0.02);
});

test('removed effects in old links fall back to solid', async ({ page }) => {
  const solid = inkCount(await render(page, text()));
  expect(inkCount(await render(page, text({ effect: 'strike' })))).toBe(solid);
  expect(inkCount(await render(page, text({ effect: 'bolder' })))).toBe(solid);
});

test('effects also apply to pictures', async ({ page }) => {
  const solid = inkCount(await render(page, { parts: [{ svg: circle() }] }));
  const outline = inkCount(await render(page, { parts: [{ svg: circle(), effect: 'outline' }] }));
  expect(outline).toBeLessThan(solid / 3);
});

test('smaller parts can sit at the top or bottom', async ({ page }) => {
  const top = inkRows(await render(page, text({ size: 50, valign: 'top' })));
  const mid = inkRows(await render(page, text({ size: 50 })));
  const bottom = inkRows(await render(page, text({ size: 50, valign: 'bottom' })));
  expect(top.top).toBe(1);
  expect(bottom.bottom).toBe(30);
  expect(mid.top).toBeGreaterThan(top.top);
  expect(mid.bottom).toBeLessThan(bottom.bottom);
});

test('part invert and whole-label invert combine as two layers', async ({ page }) => {
  const cols = (job) => Array.from({ length: job.width }, (_, x) => solidColumn(job, x));
  // a white-on-black part: a solid black block, blank tape at the ends
  const part = cols(await render(page, text({ invert: true })));
  expect(part[0]).toBe(false);
  expect(part.filter(Boolean).length).toBeGreaterThan(4);
  // inverting the whole label as well flips it back: black ends, and no solid column inside the part
  const both = cols(await render(page, { ...text({ invert: true }), invert: true }));
  expect(both[0]).toBe(true);
  const middle = both.slice(Math.floor(both.length * 0.3), Math.floor(both.length * 0.7));
  expect(middle.some((c) => !c)).toBe(true);
});

test('emoji print as outlines, not blobs', async ({ page }) => {
  const job = await render(page, { parts: [{ text: '🙂' }] });
  const n = inkCount(job);
  expect(n).toBeGreaterThan(40);
  // an outline face leaves most of its box empty
  expect(n).toBeLessThan(job.width * 30 * 0.6);
});
