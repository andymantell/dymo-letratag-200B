import { test, expect } from '@playwright/test';
import { openLabel, chipNames } from './helpers.js';

test('Share sends the label link to the share sheet', async ({ page }) => {
  await page.addInitScript(() => { navigator.share = async (d) => { window.__shared = d; }; });
  await openLabel(page, { parts: [{ text: 'Spare keys' }] });
  await page.click('#shareLink');
  await expect.poll(() => page.evaluate(() => window.__shared?.url || '')).toContain('#labelz=');
  expect(await page.evaluate(() => window.__shared.title)).toBe('Spare keys');
});

test('Share is hidden where the browser has no share sheet', async ({ page }) => {
  await page.addInitScript(() => { delete Navigator.prototype.share; });
  await openLabel(page, { parts: [{ text: 'Hi' }] });
  await expect(page.locator('#shareLink')).toBeHidden();
});

/** Put something in the share inbox the way sw.js does, then open ./?shared. */
async function receive(page, { text = {}, image = false } = {}) {
  await openLabel(page, { parts: [{ text: 'Before' }] });
  await page.evaluate(async ({ text, image }) => {
    const c = await caches.open('shared');
    await c.put('./shared-text', new Response(JSON.stringify({ title: '', text: '', url: '', ...text })));
    if (image) {
      const cv = new OffscreenCanvas(40, 40); const g = cv.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 40, 40); g.fillStyle = '#000'; g.fillRect(10, 10, 20, 20);
      await c.put('./shared-image', new Response(await cv.convertToBlob(), { headers: { 'content-type': 'image/png' } }));
    }
  }, { text, image });
  await page.goto('./?shared');
  await expect(page.locator('#status')).toContainText('Made a label from what you shared');
  expect(await page.evaluate(() => location.search)).toBe('');
}

test('a shared web address becomes a QR code', async ({ page }) => {
  await receive(page, { text: { title: 'Example', url: 'https://example.com/a' } });
  expect(await chipNames(page)).toEqual(['QR: https://example.com/a']);
});

test('a web address inside shared text is found, and too-long ones stay text', async ({ page }) => {
  const long = 'https://example.com/' + 'x'.repeat(80);
  await receive(page, { text: { text: `Have a look ${long}` } });
  expect(await chipNames(page)).toEqual([long]);
});

test('shared text becomes a text label', async ({ page }) => {
  await receive(page, { text: { text: 'Garage shelf 3' } });
  expect(await chipNames(page)).toEqual(['Garage shelf 3']);
});

test('a shared picture becomes a picture label, and undo brings back the old label', async ({ page }) => {
  await receive(page, { image: true });
  expect(await chipNames(page)).toEqual(['Picture']);
  await page.click('#undo');
  await expect.poll(() => chipNames(page)).toEqual(['Before']);
  // the inbox is emptied, so a reload does nothing more
  expect(await page.evaluate(async () => (await caches.open('shared')).keys().then((k) => k.length))).toBe(0);
});

test('the service worker turns a share into the inbox and redirects', async ({ page }) => {
  await page.goto('./');
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
  });
  const res = await page.evaluate(async () => {
    const fd = new FormData();
    fd.append('title', 'T'); fd.append('text', 'hello'); fd.append('url', 'https://example.com');
    fd.append('image', new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' }));
    const r = await fetch('./share', { method: 'POST', body: fd, redirect: 'manual' });
    const c = await caches.open('shared');
    return { type: r.type, text: await (await c.match('./shared-text')).json(), image: (await c.match('./shared-image'))?.headers.get('content-type') };
  });
  expect(res.type).toBe('opaqueredirect');
  expect(res.text).toEqual({ title: 'T', text: 'hello', url: 'https://example.com' });
  expect(res.image).toBe('image/png');
});

test('the manifest offers the app as a share target', async ({ request }) => {
  const m = await (await request.get('./manifest.webmanifest')).json();
  expect(m.share_target).toMatchObject({ action: './share', method: 'POST', enctype: 'multipart/form-data' });
  expect(m.share_target.params.files[0].accept).toContain('image/*');
});
