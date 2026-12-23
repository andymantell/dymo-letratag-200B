import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openLabel, fakePrinter, printAndCapture, inkCount, inkRows, H } from './helpers.js';

test.beforeEach(async ({ page }) => { await fakePrinter(page); });

const skill = readFileSync(new URL('../skills/letratag-label/SKILL.md', import.meta.url), 'utf8');
const elf = skill.match(/ELF = """\n([\s\S]*?)\n"""/)[1].split('\n');
const print = async (page, part, opts) => { await openLabel(page, { parts: [part], pad: 4 }, opts); return printAndCapture(page); };

// The printed dots as rows of # and . (each dot is two printed columns), cropped to the ink's columns.
function printedRows(job) {
  const rows = [];
  for (let y = 1; y <= H; y++) {
    let row = '';
    for (let x = 0; x < job.width; x += 2) {
      expect(job.pixel(x, y)).toBe(job.pixel(x + 1, y));
      row += job.pixel(x, y) ? '#' : '.';
    }
    rows.push(row);
  }
  const left = Math.min(...rows.map((r) => (r.indexOf('#') < 0 ? Infinity : r.indexOf('#'))));
  const right = Math.max(...rows.map((r) => r.lastIndexOf('#')));
  return rows.map((r) => r.slice(left, right + 1));
}

test('the skill’s pixel-art example prints dot for dot', async ({ page }) => {
  expect(elf).toHaveLength(H);
  expect(new Set(elf.map((r) => r.length)).size).toBe(1);
  expect(printedRows(await print(page, { pixels: elf }))).toEqual(elf);
});

test('fine detail and darkness do not change the dots', async ({ page }) => {
  expect(printedRows(await print(page, { pixels: elf }, { fine: true }))).toEqual(elf);
  await openLabel(page, { parts: [{ pixels: elf }], darkness: 20 });
  expect(printedRows(await printAndCapture(page))).toEqual(elf);
});

test('fewer rows are not stretched, and valign places them', async ({ page }) => {
  const art = ['#.#', ' #', '#.#', '###']; // a space is blank, and short rows are filled out
  const drawn = ['#.#', '.#.', '#.#', '###'];
  for (const [valign, top] of [['top', 0], ['middle', 13], ['bottom', 26]]) {
    const rows = printedRows(await print(page, { pixels: art, valign }));
    expect(rows.slice(top, top + 4), valign).toEqual(drawn);
    expect(rows.join('').replace(/[^#]/g, '')).toHaveLength(8);
  }
});

test('white on black keeps every dot of a full-height picture', async ({ page }) => {
  for (const valign of ['top', 'middle', 'bottom']) {
    const job = await print(page, { pixels: elf, invert: true, valign });
    const block = printedRows(job); // 6 dots of black either side
    expect(block.map((r) => r.slice(6, -6).replace(/[#.]/g, (c) => (c === '#' ? '.' : '#'))), valign).toEqual(elf);
  }
});

test('size and effects that need room scale it down to fit', async ({ page }) => {
  const block = Array(30).fill('#'.repeat(30));
  const half = inkRows(await print(page, { pixels: block, size: 50 }));
  expect(half.bottom - half.top + 1).toBe(15);
  const full = await print(page, { pixels: block });
  const framed = await print(page, { pixels: block, effect: 'frame' });
  expect(inkRows(framed)).toEqual({ top: 1, bottom: 30 });
  expect(inkCount(framed)).toBeLessThan(inkCount(full));
});

test('Copy link keeps the pixels', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openLabel(page, { parts: [{ pixels: elf }] });
  await page.click('#copyLink');
  await expect(page.locator('#status')).toContainText('Link copied');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.evaluate(() => localStorage.clear());
  await page.goto('about:blank');
  await page.goto(link);
  await expect(page.locator('#status')).toContainText('Label loaded from link');
  expect(printedRows(await printAndCapture(page))).toEqual(elf);
});

test('replacing pixel art with an uploaded picture drops the pixels', async ({ page }) => {
  await openLabel(page, { parts: [{ pixels: elf }] });
  await expect(page.locator('#partDither')).toHaveCount(0);
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-act="replace"]');
  await (await chooser).setFiles({ name: 'bar.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 30" width="80" height="240"><rect width="10" height="30"/></svg>') });
  await expect(page.locator('#partDither')).toHaveCount(1);
  expect(printedRows(await printAndCapture(page))).toEqual(Array(30).fill('#'.repeat(10)));
});

test('bad pixels show a clear message', async ({ page }) => {
  for (const [pixels, message] of [
    [Array(31).fill('#'), '31 rows, but only 30 fit'],
    [['#x#'], 'can only contain # and .'],
    ['#.#', 'list of rows'],
    [[], 'list of rows'],
    [[''], 'pixels is empty'],
  ]) {
    await page.goto('about:blank');
    await page.goto('./#label=' + encodeURIComponent(JSON.stringify({ parts: [{ pixels }] })));
    await expect(page.locator('#status')).toContainText(message);
  }
});
