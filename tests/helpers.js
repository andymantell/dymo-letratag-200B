import { expect } from '@playwright/test';

export const H = 30;   // printable rows
export const TOP = 1;  // first printable head row

/** Open the app with a label given as JSON (the #label= link format). */
export async function openLabel(page, label, { fine = false } = {}) {
  await page.goto('./');
  await page.evaluate((f) => { localStorage.clear(); localStorage.setItem('lt.fine', f ? '1' : '0'); }, fine);
  await page.goto('about:blank'); // a full load, so settings such as fine detail apply
  await page.goto('./#label=' + encodeURIComponent(JSON.stringify(label)));
  await expect(page.locator('#status')).toContainText('Label loaded from link');
  await page.waitForTimeout(300); // let fonts settle and the preview redraw
}

export const chipNames = (page) => page.$$eval('#chips .chip span', (s) => s.map((x) => x.textContent));
export const selectedChip = (page) => page.$eval('#chips .chip[aria-pressed=true] span', (s) => s.textContent);

/**
 * Replace Web Bluetooth with a fake LetraTag that records every packet and
 * answers each job with the given status code (or `replies[i]` for job i). Call before page.goto.
 */
export async function fakePrinter(page, { reply = 0, replies = [], advert = null } = {}) {
  await page.addInitScript(({ code, replies, advert }) => {
    let jobs = 0;
    const packets = [];
    window.__packets = packets;
    let listener = null, expected = null, got = 0;
    const rx = {
      startNotifications: async () => rx,
      addEventListener: (_t, f) => { listener = f; },
    };
    const tx = {
      writeValueWithoutResponse: async (data) => {
        const bytes = new Uint8Array(data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data);
        packets.push(Array.from(bytes));
        if (bytes[0] === 0xff && bytes[1] === 0xf0) { expected = bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24); got = 0; return; }
        got += bytes.length - 1;
        const last = bytes[bytes.length - 2] === 0x12 && bytes[bytes.length - 1] === 0x34;
        if (last) got -= 2;
        if (expected !== null && got >= expected) {
          const answer = replies[jobs++] ?? code;
          setTimeout(() => listener?.({ target: { value: new DataView(new Uint8Array([0x1b, 0x52, answer]).buffer) } }), 10);
        }
      },
    };
    const events = {};
    const device = {
      name: 'Letratag TEST',
      addEventListener(t, f) { (events[t] ||= []).push(f); },
      // advert: the 3 manufacturer-data bytes the printer broadcasts, if the browser exposes them
      ...(advert && { watchAdvertisements: async () => {
        setTimeout(() => events.advertisementreceived?.forEach((f) => f({ manufacturerData: new Map([[0x1234, new DataView(new Uint8Array(advert).buffer)]]) })), 10);
      } }),
      gatt: { connected: true, connect: async () => ({ getPrimaryService: async () => ({ getCharacteristic: async (u) => (u.includes('651') ? tx : rx) }) }), disconnect() {} },
    };
    Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => device }, configurable: true });
    // headless Chrome has no Bluetooth, so it also reports the feature as blocked
    if (document.featurePolicy) { const allows = document.featurePolicy.allowsFeature.bind(document.featurePolicy); document.featurePolicy.allowsFeature = (f) => f === 'bluetooth' || allows(f); }
  }, { code: reply, replies, advert });
}

/** Press Print and decode what the fake printer received into a bitmap. */
export async function printAndCapture(page) {
  await page.evaluate(() => { window.__packets.length = 0; });
  await page.click('#print');
  await expect(page.locator('#status')).toHaveText(/Printed|printer/i, { timeout: 15000 });
  const packets = await page.evaluate(() => window.__packets);
  return { packets, ...decodeJob(packets) };
}

export function decodeJob(packets) {
  const [header, ...chunks] = packets;
  const bodyLen = header[4] | (header[5] << 8) | (header[6] << 16) | (header[7] << 24);
  const body = [];
  chunks.forEach((c, i) => body.push(...c.slice(1, i === chunks.length - 1 ? c.length - 2 : c.length)));
  let i = 0;
  while (!(body[i] === 0x1b && body[i + 1] === 0x44)) i++;
  const le = (o) => body[o] | (body[o + 1] << 8) | (body[o + 2] << 16) | (body[o + 3] << 24);
  const width = le(i + 4), height = le(i + 8);
  const data = body.slice(i + 12, i + 12 + width * 4);
  const pixel = (x, y) => (data[x * 4 + 3 - (y >> 3)] >> (7 - (y & 7))) & 1;
  const copiesAt = body.findIndex((b, k) => b === 0x1b && body[k + 1] === 0x23);
  return { header, chunks, body, bodyLen, width, height, pixel, copies: copiesAt >= 0 && copiesAt < i ? body[copiesAt + 2] : 1 };
}

/** Every job the fake printer received, decoded, in order. */
export async function printedJobs(page) {
  const jobs = [];
  for (const p of await page.evaluate(() => window.__packets)) {
    if (p[0] === 0xff && p[1] === 0xf0) jobs.push([p]); else jobs.at(-1).push(p);
  }
  return jobs.map(decodeJob);
}

/** Count black dots, optionally limited to rows. */
export function inkCount(job, rows = [0, 32]) {
  let n = 0;
  for (let x = 0; x < job.width; x++) for (let y = rows[0]; y < rows[1]; y++) n += job.pixel(x, y);
  return n;
}

/** Whether column x is black on every printable row. */
export const solidColumn = (job, x) => { for (let y = 1; y <= 30; y++) if (!job.pixel(x, y)) return false; return true; };

/** First and last head rows that have ink. */
export function inkRows(job) {
  let top = 99, bottom = -1;
  for (let y = 0; y < 32; y++) for (let x = 0; x < job.width; x++) if (job.pixel(x, y)) { top = Math.min(top, y); bottom = y; break; }
  return { top, bottom };
}

export const circle = (r = 13) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30"><circle cx="15" cy="15" r="${r}"/></svg>`;
