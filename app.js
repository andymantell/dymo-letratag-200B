import { SERVICE, PRINT_REQUEST, PRINT_REPLY, HEAD_ROWS, buildBody, buildHeader, chunkBody, STATUS_TEXT, hex } from './protocol.js';

{
  const $ = (id) => document.getElementById(id);
  const DOTS_PER_MM = 8;   // ~203 dpi head; length shown is an estimate
  const SS = 4;            // supersampling for text
  const SCALE = 4;         // preview zoom

  const FONTS = [
    ['Inter', 'Inter'], ['Hanken Grotesk', 'Grotesk'], ['Roboto Condensed', 'Condensed'],
    ['Oswald', 'Oswald'], ['Archivo Black', 'Heavy'], ['Silkscreen', 'Pixel'],
    ['Space Mono', 'Mono'], ['Libre Baskerville', 'Serif'], ['Pacifico', 'Script'], ['Caveat', 'Hand'],
  ];

  const defaults = { text: 'Spare keys', font: 'Inter', align: 'center', bold: true, italic: false, size: 100, spacing: 0, pad: 4, fixed: 0, threshold: 50, invert: false, frame: false, dither: false, img: null };
  const settingsDefaults = { variant: 'a', stretch: '2', chunk: 'auto', rotate: false, skipTop: true };

  const load = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch { return { ...d }; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

  let state = load('lt.current', defaults);
  let settings = load('lt.settings', settingsDefaults);
  let saved = (() => { try { return JSON.parse(localStorage.getItem('lt.saved') || '[]'); } catch { return []; } })();
  let image = null; // HTMLImageElement
  let lastBitmap = null; // { bits, width }

  // ---------- rendering ----------
  function fontString(px) {
    return `${state.italic ? 'italic ' : ''}${state.bold ? '700' : '400'} ${px}px "${state.font}", sans-serif`;
  }

  function renderBitmap() {
    const top = settings.skipTop ? 1 : 0;
    const H = settings.skipTop ? HEAD_ROWS - 2 : HEAD_ROWS;
    const lines = state.text.replace(/\s+$/, '').split('\n').slice(0, 3);
    const n = Math.max(1, lines.length);
    const anyText = lines.some((l) => l.trim());

    // measure text at supersampled resolution
    const meas = document.createElement('canvas').getContext('2d');
    meas.font = fontString(100);
    const m = meas.measureText('ÁHgjy|');
    const ratio = (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) / 100 || 1.2;
    const lineBox = (H * SS) / n;
    const fontPx = Math.max(4, (lineBox / ratio) * (state.size / 100));
    meas.font = fontString(fontPx);
    try { meas.letterSpacing = `${state.spacing * SS}px`; } catch {}
    const widths = lines.map((l) => (l ? meas.measureText(l).width : 0));
    const textW = anyText ? Math.ceil(Math.max(...widths) / SS) : 0;

    // picture
    let imgW = 0;
    if (image) imgW = Math.max(1, Math.round((image.naturalWidth / image.naturalHeight) * H));
    const gap = image && anyText ? 2 * DOTS_PER_MM : 0;

    const pad = Math.round(state.pad * DOTS_PER_MM);
    const content = imgW + gap + textW;
    let W = Math.max(pad * 2 + content, Math.round(state.fixed * DOTS_PER_MM), 40);
    let x0 = pad;
    const free = W - pad * 2 - content;
    if (state.align === 'center') x0 = pad + Math.floor(free / 2);
    if (state.align === 'right') x0 = pad + free;

    // text layer
    const big = document.createElement('canvas');
    big.width = W * SS; big.height = H * SS;
    const g = big.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, big.width, big.height);
    g.fillStyle = '#000'; g.font = fontString(fontPx); g.textBaseline = 'alphabetic';
    try { g.letterSpacing = `${state.spacing * SS}px`; } catch {}
    const textX = (x0 + imgW + gap) * SS;
    lines.forEach((l, i) => {
      const boxTop = i * lineBox;
      // centre each line on its own box using the font's overall ascent/descent
      const full = ratio * fontPx;
      const baseline = boxTop + (lineBox - full) / 2 + (m.actualBoundingBoxAscent / 100) * fontPx;
      let x = textX;
      if (state.align === 'center') x = textX + (textW * SS - widths[i]) / 2;
      if (state.align === 'right') x = textX + (textW * SS - widths[i]);
      g.fillText(l, x, baseline);
    });
    const small = document.createElement('canvas');
    small.width = W; small.height = H;
    const s = small.getContext('2d', { willReadFrequently: true });
    s.imageSmoothingEnabled = true; s.imageSmoothingQuality = 'high';
    s.drawImage(big, 0, 0, W, H);
    const tdata = s.getImageData(0, 0, W, H).data;

    // image layer
    let idata = null;
    if (image) {
      const ic = document.createElement('canvas'); ic.width = W; ic.height = H;
      const ig = ic.getContext('2d', { willReadFrequently: true });
      ig.fillStyle = '#fff'; ig.fillRect(0, 0, W, H);
      ig.imageSmoothingQuality = 'high';
      ig.drawImage(image, x0, 0, imgW, H);
      idata = ig.getImageData(0, 0, W, H).data;
    }

    const cut = 255 * (1 - state.threshold / 100);
    const bits = new Uint8Array(W * HEAD_ROWS);
    const lum = (d, i) => (d[i + 3] < 128 ? 255 : 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);

    // image pixels, optionally dithered
    if (idata) {
      const gray = new Float32Array(W * H);
      for (let i = 0; i < W * H; i++) gray[i] = lum(idata, i * 4);
      for (let y = 0; y < H; y++) for (let x = x0; x < x0 + imgW && x < W; x++) {
        const i = y * W + x, old = gray[i], v = old < cut ? 0 : 255;
        if (v === 0) bits[(y + top) * W + x] = 1;
        if (state.dither) {
          const e = old - v;
          if (x + 1 < W) gray[i + 1] += e * 7 / 16;
          if (y + 1 < H) {
            if (x > 0) gray[i + W - 1] += e * 3 / 16;
            gray[i + W] += e * 5 / 16;
            if (x + 1 < W) gray[i + W + 1] += e / 16;
          }
        }
      }
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (lum(tdata, (y * W + x) * 4) < cut) bits[(y + top) * W + x] = 1;
    }
    if (state.frame) {
      for (let x = 0; x < W; x++) { bits[top * W + x] = 1; bits[(top + H - 1) * W + x] = 1; }
      for (let y = top; y < top + H; y++) { bits[y * W] = 1; bits[y * W + W - 1] = 1; }
    }
    if (state.invert) for (let y = top; y < top + H; y++) for (let x = 0; x < W; x++) bits[y * W + x] ^= 1;
    return { bits, width: W };
  }

  function forPrinter({ bits, width }) {
    const k = Number(settings.stretch) || 1;
    const W = width * k;
    const out = new Uint8Array(W * HEAD_ROWS);
    for (let y = 0; y < HEAD_ROWS; y++) for (let x = 0; x < W; x++) {
      let sx = Math.floor(x / k), sy = y;
      if (settings.rotate) { sx = width - 1 - sx; sy = HEAD_ROWS - 1 - y; }
      out[y * W + x] = bits[sy * width + sx];
    }
    return { bits: out, width: W };
  }

  function draw() {
    const bm = renderBitmap();
    lastBitmap = bm;
    const c = $('preview');
    c.width = bm.width * SCALE; c.height = HEAD_ROWS * SCALE;
    c.style.width = `${bm.width * SCALE}px`;
    const g = c.getContext('2d');
    g.fillStyle = '#fbfbf7'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#111';
    for (let y = 0; y < HEAD_ROWS; y++) for (let x = 0; x < bm.width; x++) {
      if (bm.bits[y * bm.width + x]) g.fillRect(x * SCALE, y * SCALE, SCALE, SCALE);
    }
    $('len').textContent = Math.round(bm.width / DOTS_PER_MM);
    $('dots').textContent = bm.width * (Number(settings.stretch) || 1);
  }

  let raf = 0;
  const redraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
  const commit = () => { store('lt.current', state); redraw(); };

  // ---------- controls ----------
  $('fonts').innerHTML = FONTS.map(([f, label]) =>
    `<button data-font="${f}" style="font-family:'${f}'" aria-pressed="false">${label}</button>`).join('');

  function syncUI() {
    $('text').value = state.text;
    document.querySelectorAll('[data-align]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.align === state.align)));
    document.querySelectorAll('[data-font]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.font === state.font)));
    $('bold').setAttribute('aria-pressed', String(state.bold));
    $('italic').setAttribute('aria-pressed', String(state.italic));
    for (const k of ['size', 'spacing', 'pad', 'fixed', 'threshold']) $(k).value = state[k];
    for (const k of ['invert', 'frame', 'dither']) $(k).checked = state[k];
    $('sizeV').textContent = `${state.size}%`;
    $('spacingV').textContent = `${state.spacing}`;
    $('thresholdV').textContent = `${state.threshold}%`;
    $('variant').value = settings.variant; $('stretch').value = settings.stretch; $('chunk').value = settings.chunk;
    $('rotate').checked = settings.rotate; $('skipTop').checked = settings.skipTop;
  }

  $('text').addEventListener('input', (e) => { state.text = e.target.value; commit(); });
  document.querySelectorAll('[data-align]').forEach((b) => b.addEventListener('click', () => { state.align = b.dataset.align; syncUI(); commit(); }));
  $('fonts').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-font]'); if (!b) return;
    state.font = b.dataset.font; syncUI();
    try { await document.fonts.load(fontString(40)); } catch {}
    commit();
  });
  $('bold').addEventListener('click', () => { state.bold = !state.bold; syncUI(); commit(); });
  $('italic').addEventListener('click', () => { state.italic = !state.italic; syncUI(); commit(); });
  for (const k of ['size', 'spacing', 'pad', 'fixed', 'threshold']) $(k).addEventListener('input', (e) => {
    const v = parseFloat(e.target.value); state[k] = Number.isFinite(v) ? v : defaults[k]; syncUI(); commit();
  });
  for (const k of ['invert', 'frame', 'dither']) $(k).addEventListener('change', (e) => { state[k] = e.target.checked; commit(); });
  for (const k of ['variant', 'stretch', 'chunk']) $(k).addEventListener('change', (e) => { settings[k] = e.target.value; store('lt.settings', settings); redraw(); });
  for (const k of ['rotate', 'skipTop']) $(k).addEventListener('change', (e) => { settings[k] = e.target.checked; store('lt.settings', settings); redraw(); });

  function setImage(src) {
    if (!src) { image = null; state.img = null; commit(); return; }
    const im = new Image();
    im.onload = () => { image = im; state.img = src; commit(); };
    im.onerror = () => status('That picture could not be read.', true);
    im.src = src;
  }
  // Rasterise any image source to a small PNG (keeps saved labels small and SVGs consistent).
  function rasterise(src) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => {
        const h = 120, w = Math.max(1, Math.round(im.naturalWidth / im.naturalHeight * h));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(im, 0, 0, w, h);
        resolve(c.toDataURL('image/png'));
      };
      im.onerror = () => reject(new Error('unreadable image'));
      im.src = src;
    });
  }
  $('img').addEventListener('change', (e) => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => rasterise(r.result).then(setImage, () => status('That picture could not be read.', true));
    r.readAsDataURL(f);
  });

  // ---------- labels from a link ----------
  // #svg=<encodeURIComponent(svg)>, #svg64=<base64url(svg)> or #svgz=<base64url(gzip(svg))>, plus optional &text= &copies=
  // See LINK-FORMAT.md. The SVG is drawn as an <img>, so scripts inside it never run.
  function svgToDataUrl(svgText) {
    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    const root = doc.documentElement;
    if (root.nodeName !== 'svg' || doc.querySelector('parsererror')) throw new Error('not a valid SVG');
    if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    let w = vb.length === 4 ? vb[2] : parseFloat(root.getAttribute('width'));
    let h = vb.length === 4 ? vb[3] : parseFloat(root.getAttribute('height'));
    if (!(w > 0 && h > 0)) throw new Error('the SVG needs a viewBox');
    if (vb.length !== 4) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
    root.setAttribute('width', String(w * 8));
    root.setAttribute('height', String(h * 8));
    const xml = new XMLSerializer().serializeToString(root);
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
  }

  function base64UrlBytes(s) {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, ''));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
  }
  const fromBase64Url = (s) => new TextDecoder().decode(base64UrlBytes(s));
  async function fromGzipBase64Url(s) {
    const stream = new Blob([base64UrlBytes(s)]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).text();
  }

  async function importFromHash() {
    const raw = location.hash.slice(1);
    if (!raw) return;
    const params = {};
    for (const part of raw.split('&')) {
      const i = part.indexOf('=');
      if (i < 1) continue;
      try { params[part.slice(0, i)] = decodeURIComponent(part.slice(i + 1)); } catch { params[part.slice(0, i)] = part.slice(i + 1); }
    }
    if (!('svg' in params || 'svg64' in params || 'svgz' in params || 'text' in params)) return;
    history.replaceState(null, '', location.pathname + location.search);
    try {
      const svg = 'svgz' in params ? await fromGzipBase64Url(params.svgz)
        : 'svg64' in params ? fromBase64Url(params.svg64) : params.svg;
      state = { ...defaults, text: params.text ?? '', pad: 'pad' in params ? Number(params.pad) || 0 : defaults.pad };
      if (svg) {
        const png = await rasterise(svgToDataUrl(svg));
        image = null; state.img = null;
        await new Promise((r) => { const im = new Image(); im.onload = () => { image = im; state.img = png; r(); }; im.src = png; });
      } else { image = null; }
      if (params.copies) $('copies').value = Math.min(20, Math.max(1, parseInt(params.copies, 10) || 1));
      syncUI(); commit();
      status('Label loaded from link. Check the preview, then press Print.');
    } catch (err) {
      status(`Couldn’t load the label from the link: ${err.message}`, true);
    }
  }
  addEventListener('hashchange', importFromHash);
  $('clearImg').addEventListener('click', () => { $('img').value = ''; setImage(null); });

  // ---------- saved labels ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function renderSaved() {
    $('saved').innerHTML = saved.length
      ? saved.map((s, i) => `<div class="item"><span style="font-family:'${esc(s.font)}'">${esc(s.text.replace(/\n/g, ' / ') || '(picture)')}</span><button data-use="${i}">Use</button><button data-del="${i}" aria-label="Delete">Delete</button></div>`).join('')
      : '<p class="empty">Labels you save appear here, ready to reprint.</p>';
  }
  $('save').addEventListener('click', () => {
    saved.unshift({ ...state }); saved = saved.slice(0, 50);
    store('lt.saved', saved); renderSaved(); status('Saved.');
  });
  $('saved').addEventListener('click', (e) => {
    const u = e.target.closest('[data-use]'), d = e.target.closest('[data-del]');
    if (u) { state = { ...defaults, ...saved[+u.dataset.use] }; syncUI(); setImage(state.img); document.fonts.load(fontString(40)).then(commit, commit); }
    if (d) { saved.splice(+d.dataset.del, 1); store('lt.saved', saved); renderSaved(); }
  });

  // ---------- bluetooth ----------
  let device = null, tx = null, rx = null, waiter = null;
  const logEl = $('log');
  function log(msg) { logEl.textContent += `${new Date().toLocaleTimeString()}  ${msg}\n`; logEl.scrollTop = logEl.scrollHeight; }
  function status(msg, bad) { $('status').textContent = msg; $('status').style.color = bad ? '#ffb4ab' : ''; }
  function setConnected(on) {
    $('dot').classList.toggle('on', on);
    $('connectText').textContent = on ? (device?.name || 'Connected') : 'Connect printer';
  }

  function checkSupport() {
    const w = $('btwarn');
    let msg = '';
    if (!navigator.bluetooth) msg = 'This browser can’t talk to Bluetooth printers. Open this page in Chrome or Edge on Android, Windows, Mac or Linux. iPhone and iPad browsers don’t support it.';
    else if (document.featurePolicy && !document.featurePolicy.allowsFeature('bluetooth')) msg = 'Bluetooth is blocked in this embedded view. Open the page on its own (from its GitHub Pages address) to print.';
    if (msg) { w.textContent = msg; w.style.display = 'block'; }
    return !msg;
  }

  function onReply(e) {
    const v = new Uint8Array(e.target.value.buffer);
    log(`← ${hex(v)}`);
    if (v[0] === 0x1b && v[1] === 0x52 && waiter) { const w = waiter; waiter = null; w(v[2]); }
  }

  async function connect() {
    if (!checkSupport()) return false;
    try {
      status('Choose your LetraTag in the Bluetooth list…');
      device = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: 'Letratag' }, { namePrefix: 'LetraTag' }, { namePrefix: 'DYMO' }, { services: [SERVICE] }],
        optionalServices: [SERVICE],
      });
      device.addEventListener('gattserverdisconnected', () => { tx = rx = null; setConnected(false); log('Disconnected'); });
      log(`Connecting to ${device.name}`);
      const server = await device.gatt.connect();
      const svc = await server.getPrimaryService(SERVICE);
      tx = await svc.getCharacteristic(PRINT_REQUEST);
      rx = await svc.getCharacteristic(PRINT_REPLY);
      await rx.startNotifications();
      rx.addEventListener('characteristicvaluechanged', onReply);
      setConnected(true); status('Connected. Ready to print.'); log('Ready');
      return true;
    } catch (err) {
      setConnected(false);
      if (err.name === 'NotFoundError') status('No printer chosen. Make sure the LetraTag is switched on, then try again.', true);
      else status(`Couldn’t connect: ${err.message}`, true);
      log(`Error: ${err.message}`);
      return false;
    }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function write(data) {
    if (tx.writeValueWithoutResponse) await tx.writeValueWithoutResponse(data);
    else await tx.writeValue(data);
  }

  let goodChunk = null;
  async function sendJob(body) {
    const header = buildHeader(body.length);
    // Oversized writes can be dropped silently on Android, so Auto starts at 240 (confirmed on a real 200B).
    const sizes = settings.chunk === 'auto' ? [goodChunk || 240, 180, 100, 19].filter((v, i, a) => a.indexOf(v) === i) : [Number(settings.chunk)];
    log(`→ header ${hex(header)} (body ${body.length} bytes)`);
    await write(header);
    await sleep(30);
    for (const size of sizes) {
      const chunks = chunkBody(body, size);
      try {
        await write(chunks[0]);
      } catch (err) {
        log(`Packet size ${size} refused (${err.message})`);
        continue;
      }
      goodChunk = size;
      log(`→ chunk 0/${chunks.length} (${chunks[0].length} bytes)`);
      for (let i = 1; i < chunks.length; i++) {
        await sleep(25);
        await write(chunks[i]);
        log(`→ chunk ${i}/${chunks.length} (${chunks[i].length} bytes)`);
      }
      return;
    }
    throw new Error('the printer refused every packet size');
  }

  async function print() {
    if (!lastBitmap) draw();
    if (!tx && !(await connect())) return;
    const copies = Math.min(20, Math.max(1, parseInt($('copies').value, 10) || 1));
    const job = forPrinter(lastBitmap);
    const body = buildBody(job.bits, job.width, { copies, variant: settings.variant });
    $('print').disabled = true;
    status('Printing…');
    try {
      const reply = new Promise((r) => { waiter = r; setTimeout(() => { if (waiter === r) { waiter = null; r(null); } }, 20000); });
      await sendJob(body);
      const code = await reply;
      if (code === null) status('Sent. The printer didn’t confirm; check the label. If nothing printed, try protocol variant B in Printer settings.');
      else status(`${STATUS_TEXT[code] || `Printer replied with code ${code}`}.`, ![0, 1, 3].includes(code));
    } catch (err) {
      status(`Print failed: ${err.message}`, true); log(`Error: ${err.message}`);
    } finally { $('print').disabled = false; }
  }

  $('connect').addEventListener('click', () => { if (device?.gatt?.connected) { device.gatt.disconnect(); } else connect(); });
  $('print').addEventListener('click', print);

  // ---------- boot ----------
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  syncUI(); renderSaved(); checkSupport();
  if (state.img) setImage(state.img);
  draw();
  importFromHash();
  document.fonts.ready.then(() => document.fonts.load(fontString(40))).then(redraw, redraw);
}
