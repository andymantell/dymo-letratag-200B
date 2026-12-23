import { test, expect } from '@playwright/test';
import { fakePrinter, printedJobs, printAndCapture, openLabel, chipNames, solidColumn, circle } from './helpers.js';
import { gzipSync } from 'node:zlib';

const b64 = (buf) => Buffer.from(buf).toString('base64url');
const square = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30"><rect x="4" y="4" width="22" height="22"/></svg>';
const triangle = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30"><path d="M15 2 28 28H2z"/></svg>';
const pictures = { labels: [
  { parts: [{ svg: circle() }, { text: 'One' }] },
  { parts: [{ svg: square }, { text: 'Two' }] },
  { parts: [{ svg: triangle }, { text: 'Three' }] },
] };
const words = (...texts) => ({ labels: texts.map((text) => ({ parts: [{ text }] })) });

const items = (page) => page.locator('#queueList button');
const names = (page) => page.$$eval('#queueList button', (b) => b.map((x) => x.getAttribute('aria-label')));
const status = (page) => page.locator('#status');
const savedQueue = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('lt.queue')));
const bits = (job) => job.body.join();

async function open(page, set, form = 'label') {
  const json = JSON.stringify(set);
  await page.goto('about:blank');
  await page.goto(`./#${form}=` + (form === 'labelz' ? b64(gzipSync(json)) : form === 'label64' ? b64(json) : encodeURIComponent(json)));
  await expect(status(page)).toContainText('loaded from link');
}
async function printAll(page, message) {
  await page.click('#printAll');
  await expect(status(page)).toHaveText(message, { timeout: 20000 });
}

test('a labels link loads a queue, and Print all prints each label with its own picture', async ({ page }) => {
  await fakePrinter(page);
  await open(page, pictures);
  await expect(status(page)).toHaveText('3 labels loaded from link. Check the previews, then press Print all.');
  await expect.poll(() => names(page)).toEqual(['Label 1: One', 'Label 2: Two', 'Label 3: Three']);
  await expect(page.locator('#queueCount')).toHaveText('Label 1 of 3');
  await expect(page.locator('#printAll')).toHaveText('Print all 3');

  await printAll(page, 'Printed 3 labels.');
  const jobs = await printedJobs(page);
  expect(new Set(jobs.map(bits)).size).toBe(3);
  // the pictures alone differ too: each is the first 30 dots after the 4 mm margin, two columns a dot
  const picture = (j) => { let s = ''; for (let x = 64; x < 124; x++) for (let y = 0; y < 32; y++) s += j.pixel(x, y); return s; };
  expect(new Set(jobs.map(picture)).size).toBe(3);
  await expect.poll(() => names(page)).toEqual(['Label 1: One, printed', 'Label 2: Two, printed', 'Label 3: Three, printed']);
});

test('each label prints the same from the queue as it does on its own', async ({ page }) => {
  await fakePrinter(page);
  await open(page, pictures);
  await page.fill('#tapeGap', '0'); // the blank tape between labels is tested in gaps.spec.js
  await printAll(page, 'Printed 3 labels.');
  const queued = (await printedJobs(page)).map(bits);
  for (const [i, label] of pictures.labels.entries()) {
    await openLabel(page, label);
    expect(bits(await printAndCapture(page))).toBe(queued[i]);
  }
});

test('options next to labels apply to all of them unless a label sets its own', async ({ page }) => {
  await fakePrinter(page);
  await open(page, { border: true, font: 'Oswald', copies: 2, pad: 6, labels: [
    { parts: [{ text: 'A' }, { text: 'B', font: 'Pacifico' }] },
    { parts: [{ text: 'C' }], border: false, copies: 1, font: 'Caveat' },
    { parts: [{ text: 'D' }] },
  ] });
  const q = (await savedQueue(page)).items;
  expect(q.map((i) => i.label.frame)).toEqual([true, false, true]);
  expect(q.map((i) => i.label.pad)).toEqual([6, 6, 6]);
  expect(q.map((i) => i.label.parts.map((p) => p.font))).toEqual([['Oswald', 'Pacifico'], ['Caveat'], ['Oswald']]);
  await printAll(page, 'Printed 3 labels.');
  const jobs = await printedJobs(page);
  expect(jobs.map((j) => solidColumn(j, 0))).toEqual([true, false, true]);
  expect(jobs.map((j) => j.copies)).toEqual([2, 1, 2]);
});

test('{n} counts across the queue and moves on by the number printed', async ({ page }) => {
  await fakePrinter(page);
  await open(page, { number: 5, ...words('Box {n}', 'Bag {n}', 'Tin {n}') });
  await expect.poll(() => names(page)).toEqual(['Label 1: Box 5', 'Label 2: Bag 6', 'Label 3: Tin 7']);
  await printAll(page, 'Printed 3 labels.');
  await expect(page.locator('#counter')).toHaveValue('8');
  await expect.poll(() => names(page)).toEqual(['Label 1: Box 8, printed', 'Label 2: Bag 9, printed', 'Label 3: Tin 10, printed']);

  // what came out matches the numbers shown
  const queued = (await printedJobs(page)).map(bits);
  await openLabel(page, { parts: [{ text: 'Tin 7' }] });
  expect(bits(await printAndCapture(page))).toBe(queued[2]);
});

test("a label's own number restarts the count, and changing the number carries on down the queue", async ({ page }) => {
  await open(page, { labels: [{ parts: [{ text: '{n}' }] }, { parts: [{ text: '{n}' }] }, { parts: [{ text: '{n}' }], number: 50 }, { parts: [{ text: '{n}' }] }] });
  await expect.poll(() => names(page)).toEqual(['Label 1: 1', 'Label 2: 2', 'Label 3: 50', 'Label 4: 51']);
  await page.fill('#counter', '20');
  await expect.poll(() => names(page)).toEqual(['Label 1: 20', 'Label 2: 21', 'Label 3: 50', 'Label 4: 51']);
});

test('a printer error stops the run, and it carries on from the label that failed', async ({ page }) => {
  await fakePrinter(page, { replies: [0, 7] });
  await open(page, { number: 5, ...words('A{n}', 'B{n}', 'C{n}') });
  await printAll(page, 'Stopped after 1 of 3: No label cassette inserted.');
  expect((await printedJobs(page)).length).toBe(2);
  await expect.poll(() => names(page)).toEqual(['Label 1: A5, printed', 'Label 2: B6', 'Label 3: C7']);
  await expect(page.locator('#queueCount')).toHaveText('Label 2 of 3 · 1 printed');
  await expect(page.locator('#printAll')).toHaveText('Print the other 2');

  await printAll(page, 'Printed 2 labels.');
  const jobs = (await printedJobs(page)).map(bits);
  expect(jobs.length).toBe(4);
  expect(jobs[2]).toBe(jobs[1]); // label 2 again
  expect(jobs[3]).not.toBe(jobs[0]);
  await expect(page.locator('#printAll')).toHaveText('Print all 3');
  await expect(page.locator('#counter')).toHaveValue('8');
});

test('a stopped run survives a reload, and can start again from the first label', async ({ page }) => {
  await fakePrinter(page, { replies: [0, 7] });
  await open(page, words('A', 'B', 'C'));
  await printAll(page, 'Stopped after 1 of 3: No label cassette inserted.');
  await page.reload();
  await expect.poll(() => names(page)).toEqual(['Label 1: A, printed', 'Label 2: B', 'Label 3: C']);
  await expect(page.locator('#queueCount')).toHaveText('Label 2 of 3 · 1 printed');
  await page.click('#queueReset');
  await expect(page.locator('#printAll')).toHaveText('Print all 3');
  await expect.poll(() => chipNames(page)).toEqual(['A']);
});

test('labelz, label64 and label links load the same queue', async ({ page }) => {
  const set = { border: true, number: 3, labels: [{ parts: [{ svgz: b64(gzipSync(circle())) }, { text: 'Café {n}' }] }, { parts: [{ svg64: b64(square) }], copies: 4 }] };
  const loaded = [];
  for (const form of ['labelz', 'label64', 'label']) {
    await open(page, set, form);
    const q = await savedQueue(page);
    q.items.forEach((i) => i.label.parts.forEach((p) => { delete p.id; }));
    loaded.push(q);
  }
  expect(loaded[0].items.length).toBe(2);
  expect(loaded[1]).toEqual(loaded[0]);
  expect(loaded[2]).toEqual(loaded[0]);
});

test('Copy link gives a link to the whole queue', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, { border: true, number: 5, labels: [
    { parts: [{ svg: circle(), size: 80 }, { text: 'One {n}', effect: 'shadow' }], copies: 3 },
    { parts: [{ qr: 'https://example.com' }], border: false },
    { parts: [{ text: '{n}' }], number: 40, darkness: 60 },
  ] });
  await page.click('#queueNext'); // where you are in the queue makes no difference
  await page.click('#copyLink');
  await expect(status(page)).toHaveText('Link copied. Opening it loads all 3 labels.');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain('#labelz=');
  // base64 padding is dropped in links
  const plain = (q) => { q.items.forEach((i) => i.label.parts.forEach((p) => { delete p.id; p.src &&= p.src.replace(/=+$/, ''); })); return q.items; };
  const before = plain(await savedQueue(page));
  await page.evaluate(() => localStorage.clear());
  await page.goto('about:blank');
  await page.goto(link);
  await expect(status(page)).toContainText('3 labels loaded from link');
  expect(plain(await savedQueue(page))).toEqual(before);
});

test('stepping through edits one label at a time, and undo goes back to the label that changed', async ({ page }) => {
  await open(page, words('A', 'B', 'C'));
  await expect(page.locator('#queuePrev')).toBeDisabled();
  await page.click('#queueNext');
  await expect.poll(() => chipNames(page)).toEqual(['B']);
  await page.fill('#partText', 'Changed');
  await page.check('#frame');
  await items(page).nth(2).click();
  await expect(page.locator('#queueNext')).toBeDisabled();
  await expect(page.locator('#frame')).not.toBeChecked();
  await expect.poll(() => names(page)).toEqual(['Label 1: A', 'Label 2: Changed', 'Label 3: C']);
  await page.click('#undo');
  await expect(page.locator('#queueCount')).toHaveText('Label 2 of 3');
  await page.click('#queuePrev');
  await expect.poll(() => chipNames(page)).toEqual(['A']);
});

test('Print this one prints and marks only the current label, with its own copies', async ({ page }) => {
  await fakePrinter(page);
  await open(page, { number: 5, ...words('A{n}', 'B{n}', 'C{n}') });
  await page.click('#queueNext');
  await page.fill('#copies', '3');
  await expect(page.locator('#print')).toHaveText('Print this one');
  const job = await printAndCapture(page);
  expect(job.copies).toBe(3);
  await expect.poll(() => names(page)).toEqual(['Label 1: A5', 'Label 2: B6, printed', 'Label 3: C7']);
  await page.click('#queueNext');
  await expect(page.locator('#copies')).toHaveValue('1');
  await printAll(page, 'Printed 2 labels.');
});

test('opening a single label closes the queue, and undo brings it back', async ({ page }) => {
  await open(page, words('A', 'B', 'C'));
  await page.click('#queueNext');
  await page.click('#newLabel');
  await expect(page.locator('#queueBox')).toBeHidden();
  await expect(page.locator('#print')).toHaveText('Print');
  await page.click('#undo');
  await expect(page.locator('#queueCount')).toHaveText('Label 2 of 3');

  await page.click('#queueClose');
  await expect(page.locator('#queueBox')).toBeHidden();
  await expect.poll(() => chipNames(page)).toEqual(['B']);
  await page.reload();
  await expect(page.locator('#queueBox')).toBeHidden();
  await expect.poll(() => chipNames(page)).toEqual(['B']);
});

test('the page is locked while the queue prints, then unlocked', async ({ page }) => {
  await fakePrinter(page);
  await open(page, words('A', 'B', 'C'));
  await page.click('#printAll');
  await expect(status(page)).toHaveText('Printing 2 of 3: B');
  expect(await page.$eval('main', (m) => m.inert)).toBe(true);
  await expect(status(page)).toHaveText('Printed 3 labels.');
  expect(await page.$eval('main', (m) => m.inert)).toBe(false);
  await expect(page.locator('#printAll')).toBeEnabled();
});

test('says which label is wrong when a queue link is broken', async ({ page }) => {
  await page.goto('./#label=' + encodeURIComponent(JSON.stringify({ labels: [{ parts: [{ text: 'A' }] }, { parts: [{ svg: 'nope' }] }] })));
  await expect(status(page)).toHaveText('Couldn’t load the label from the link: label 2: not a valid SVG');
  await expect(page.locator('#queueBox')).toBeHidden();
  await page.goto('about:blank');
  await page.goto('./#label=' + encodeURIComponent('{"labels":[]}'));
  await expect(status(page)).toContainText('its list of labels is empty');
});

test('printing can restart from any label, for when the tape ran out without the printer saying so', async ({ page }) => {
  await fakePrinter(page);
  await open(page, { number: 5, ...words('A{n}', 'B{n}', 'C{n}') });
  await expect(page.locator('#printFrom')).toBeHidden();
  await printAll(page, 'Printed 3 labels.');
  await page.reload(); // the numbers they printed with are still known
  await items(page).nth(1).click();
  await expect(page.locator('#printFrom')).toHaveText('Print from label 2 on');
  await page.click('#printFrom');
  await expect(status(page)).toHaveText('Printed 2 labels.', { timeout: 20000 });
  const jobs = await printedJobs(page);
  expect(jobs.length).toBe(2);
  await expect(page.locator('#counter')).toHaveValue('8'); // moved on once, not twice

  // the second label came out as B6 again
  await openLabel(page, { parts: [{ text: 'B6' }] });
  const own = await printAndCapture(page);
  expect(jobs[0].body.slice(-7 - 4 * jobs[0].width).slice(0, 4 * own.width)).toEqual(own.body.slice(-7 - 4 * own.width, -7));
});
