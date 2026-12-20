import { SERVICE, PRINT_REQUEST, PRINT_REPLY, HEAD_ROWS, CHUNK_SIZE, buildBody, buildHeader, chunkBody, STATUS_TEXT, hex } from './protocol.js';

{
  const $ = (id) => document.getElementById(id);
  const DOTS_PER_MM = 8;   // ~203 dpi head; length shown is an estimate
  const SS = 4;            // supersampling for text
  const SCALE = 4;         // preview zoom
  const STRETCH = 2;       // each column is printed twice; 1x prints too narrow (confirmed on a real 200B)

  const FONTS = [
    ['Inter', 'Inter'], ['Hanken Grotesk', 'Grotesk'], ['Roboto Condensed', 'Condensed'],
    ['Oswald', 'Oswald'], ['Archivo Black', 'Heavy'], ['Silkscreen', 'Pixel'],
    ['Space Mono', 'Mono'], ['Libre Baskerville', 'Serif'], ['Pacifico', 'Script'], ['Caveat', 'Hand'],
  ];

  const defaults = { before: '', text: 'Spare keys', font: 'Inter', align: 'center', bold: true, italic: false, size: 100, spacing: 0, pad: 4, fixed: 0, threshold: 50, invert: false, frame: false, dither: false, img: null };
  
  const load = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch { return { ...d }; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

  let state = load('lt.current', defaults);
  let saved = (() => { try { return JSON.parse(localStorage.getItem('lt.saved') || '[]'); } catch { return []; } })();
  let image = null; // HTMLImageElement
  let lastBitmap = null; // { bits, width }

  // ---------- rendering ----------
  function fontString(px) {
    return `${state.italic ? 'italic ' : ''}${state.bold ? '700' : '400'} ${px}px "${state.font}", sans-serif`;
  }

  function renderBitmap() {
    // Rows 0 and 31 of the 32-dot head never print (confirmed on a real 200B), so draw in rows 1-30.
    const top = 1;
    const H = HEAD_ROWS - 2;
    const split = (t) => (t || '').replace(/\s+$/, '').split('\n').slice(0, 3);
    const blocks = [split(state.before), split(state.text)];
    const n = Math.max(1, ...blocks.map((l) => l.length));

    // measure text at supersampled resolution; both blocks share one size
    const meas = document.createElement('canvas').getContext('2d');
    meas.font = fontString(100);
    try { meas.letterSpacing = '0px'; } catch {}
    // Fit the ink of the text actually typed, so capitals with no descenders fill the height.
    let inkAsc = 0, inkDesc = 0;
    for (const l of blocks.flat()) {
      if (!l.trim()) continue;
      const mm = meas.measureText(l);
      inkAsc = Math.max(inkAsc, mm.actualBoundingBoxAscent);
      inkDesc = Math.max(inkDesc, mm.actualBoundingBoxDescent);
    }
    if (inkAsc + inkDesc <= 0) { const mm = meas.measureText('Hg'); inkAsc = mm.actualBoundingBoxAscent; inkDesc = mm.actualBoundingBoxDescent; }
    const m = { actualBoundingBoxAscent: inkAsc };
    const ratio = (inkAsc + inkDesc) / 100 || 1.2;
    const lineBox = (H * SS) / n;
    // leave one dot between lines
    const fontPx = Math.max(4, ((H * SS - (n - 1) * SS) / n / ratio) * (state.size / 100));
    meas.font = fontString(fontPx);
    try { meas.letterSpacing = `${state.spacing * SS}px`; } catch {}
    const parts = blocks.map((lines) => {
      const widths = lines.map((l) => (l ? meas.measureText(l).width : 0));
      const any = lines.some((l) => l.trim());
      return { lines, widths, w: any ? Math.ceil(Math.max(...widths) / SS) : 0 };
    });

    // picture
    let imgW = 0;
    if (image) imgW = Math.max(1, Math.round((image.naturalWidth / image.naturalHeight) * H));

    // row of pieces: text before, picture, text after, with a gap between neighbours
    const GAP = 2 * DOTS_PER_MM;
    const pieces = [{ kind: 'text', p: parts[0] }, { kind: 'img' }, { kind: 'text', p: parts[1] }]
      .map((q) => ({ ...q, w: q.kind === 'img' ? imgW : q.p.w }))
      .filter((q) => q.w > 0);
    const content = pieces.reduce((a, q) => a + q.w, 0) + GAP * Math.max(0, pieces.length - 1);

    const pad = Math.round(state.pad * DOTS_PER_MM);
    let W = Math.max(pad * 2 + content, Math.round(state.fixed * DOTS_PER_MM), 40);
    let x0 = pad;
    const free = W - pad * 2 - content;
    if (state.align === 'center') x0 = pad + Math.floor(free / 2);
    if (state.align === 'right') x0 = pad + free;
    let imgX = x0;
    { let x = x0; for (const q of pieces) { q.x = x; if (q.kind === 'img') imgX = x; x += q.w + GAP; } }

    // text layer
    const big = document.createElement('canvas');
    big.width = W * SS; big.height = H * SS;
    const g = big.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, big.width, big.height);
    g.fillStyle = '#000'; g.font = fontString(fontPx); g.textBaseline = 'alphabetic';
    try { g.letterSpacing = `${state.spacing * SS}px`; } catch {}
    for (const q of pieces) {
      if (q.kind !== 'text') continue;
      const { lines, widths, w } = q.p;
      const textX = q.x * SS;
      // centre the block's lines vertically, each on its own line box
      const offset = ((n - lines.length) * lineBox) / 2;
      lines.forEach((l, i) => {
        const boxTop = offset + i * lineBox;
        const full = ratio * fontPx;
        const baseline = boxTop + (lineBox - full) / 2 + (m.actualBoundingBoxAscent / 100) * fontPx;
        let x = textX;
        if (state.align === 'center') x = textX + (w * SS - widths[i]) / 2;
        if (state.align === 'right') x = textX + (w * SS - widths[i]);
        g.fillText(l, x, baseline);
      });
    }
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
      ig.drawImage(image, imgX, 0, imgW, H);
      idata = ig.getImageData(0, 0, W, H).data;
    }

    const cut = 255 * (1 - state.threshold / 100);
    const bits = new Uint8Array(W * HEAD_ROWS);
    const lum = (d, i) => (d[i + 3] < 128 ? 255 : 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);

    // image pixels, optionally dithered
    if (idata) {
      const gray = new Float32Array(W * H);
      for (let i = 0; i < W * H; i++) gray[i] = lum(idata, i * 4);
      for (let y = 0; y < H; y++) for (let x = imgX; x < imgX + imgW && x < W; x++) {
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
    const W = width * STRETCH;
    const out = new Uint8Array(W * HEAD_ROWS);
    for (let y = 0; y < HEAD_ROWS; y++) for (let x = 0; x < W; x++) {
      out[y * W + x] = bits[y * width + Math.floor(x / STRETCH)];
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
    $('dots').textContent = bm.width * STRETCH;
  }

  let raf = 0;
  const redraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
  const commit = () => { store('lt.current', state); redraw(); };

  // ---------- controls ----------
  $('fonts').innerHTML = FONTS.map(([f, label]) =>
    `<button data-font="${f}" style="font-family:'${f}'" aria-pressed="false">${label}</button>`).join('');

  function syncUI() {
    $('text').value = state.text;
    $('before').value = state.before || '';
    document.querySelectorAll('[data-align]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.align === state.align)));
    document.querySelectorAll('[data-font]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.font === state.font)));
    $('bold').setAttribute('aria-pressed', String(state.bold));
    $('italic').setAttribute('aria-pressed', String(state.italic));
    for (const k of ['size', 'spacing', 'pad', 'fixed', 'threshold']) $(k).value = state[k];
    for (const k of ['invert', 'frame', 'dither']) $(k).checked = state[k];
    $('sizeV').textContent = `${state.size}%`;
    $('spacingV').textContent = `${state.spacing}`;
    $('thresholdV').textContent = `${state.threshold}%`;
  }

  $('text').addEventListener('input', (e) => { state.text = e.target.value; commit(); });
  $('before').addEventListener('input', (e) => { state.before = e.target.value; commit(); });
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

  function showPicture(source) {
    const has = !!state.img;
    $('pic').hidden = !has;
    if (has) { $('picThumb').src = state.img; if (source) $('picSource').textContent = source; }
    $('imgLabel').textContent = has ? 'Replace with an upload' : 'Upload a picture';
  }
  function setImage(src, source = 'Uploaded picture') {
    if (!src) { image = null; state.img = null; showPicture(); commit(); return; }
    const im = new Image();
    im.onload = () => { image = im; state.img = src; showPicture(source); commit(); };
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

  // ---- link options (see LINK-FORMAT.md) ----
  const num = (v, lo, hi, d) => { const n = parseFloat(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const flag = (v) => /^(1|true|yes|on)$/i.test(String(v));
  function settingsFromParams(p) {
    const o = {};
    if ('before' in p) o.before = p.before;
    if ('text' in p) o.text = p.text;
    if ('font' in p) {
      const f = FONTS.find(([name, label]) => [name, label].some((x) => x.toLowerCase() === p.font.toLowerCase()));
      if (f) o.font = f[0];
    }
    if ('align' in p) { const a = p.align.toLowerCase(); o.align = a === 'centre' ? 'center' : ['left', 'center', 'right'].includes(a) ? a : 'center'; }
    if ('bold' in p) o.bold = flag(p.bold);
    if ('italic' in p) o.italic = flag(p.italic);
    if ('size' in p) o.size = num(p.size, 40, 100, 100);
    if ('spacing' in p) o.spacing = num(p.spacing, -2, 8, 0);
    if ('pad' in p) o.pad = num(p.pad, 0, 40, defaults.pad);
    if ('fixed' in p) o.fixed = num(p.fixed, 0, 300, 0);
    if ('darkness' in p) o.threshold = num(p.darkness, 20, 80, 50);
    if ('invert' in p) o.invert = flag(p.invert);
    if ('border' in p) o.frame = flag(p.border);
    if ('dither' in p) o.dither = flag(p.dither);
    if ('copies' in p) $('copies').value = num(p.copies, 1, 20, 1) | 0;
    return o;
  }
  function linkForState() {
    const d = defaults, q = [];
    const add = (k, v) => q.push(`${k}=${encodeURIComponent(v)}`);
    if (state.img) add('png', state.img.split(',')[1].replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
    if (state.before) add('before', state.before);
    add('text', state.text);
    if (state.font !== d.font) add('font', state.font);
    if (state.align !== d.align) add('align', state.align);
    if (state.bold !== d.bold) add('bold', state.bold ? 1 : 0);
    if (state.italic) add('italic', 1);
    if (state.size !== d.size) add('size', state.size);
    if (state.spacing !== d.spacing) add('spacing', state.spacing);
    if (state.pad !== d.pad) add('pad', state.pad);
    if (state.fixed) add('fixed', state.fixed);
    if (state.threshold !== d.threshold) add('darkness', state.threshold);
    if (state.invert) add('invert', 1);
    if (state.frame) add('border', 1);
    if (state.dither) add('dither', 1);
    const copies = parseInt($('copies').value, 10) || 1;
    if (copies > 1) add('copies', copies);
    return `${location.origin}${location.pathname}#${q.join('&')}`;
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
    const KEYS = ['svg', 'svg64', 'svgz', 'png', 'before', 'text', 'font', 'align', 'bold', 'italic', 'size', 'spacing', 'pad', 'fixed', 'darkness', 'invert', 'border', 'dither', 'copies'];
    if (!KEYS.some((k) => k in params)) return;
    history.replaceState(null, '', location.pathname + location.search);
    try {
      const svg = 'svgz' in params ? await fromGzipBase64Url(params.svgz)
        : 'svg64' in params ? fromBase64Url(params.svg64) : params.svg;
      state = { ...defaults, text: '', ...settingsFromParams(params) };
      try { await document.fonts.load(fontString(40)); } catch {}
      if (params.png && !svg) {
        const png = 'data:image/png;base64,' + params.png.replace(/-/g, '+').replace(/_/g, '/');
        await new Promise((r, j) => { const im = new Image(); im.onload = () => { image = im; state.img = png; r(); }; im.onerror = () => j(new Error('unreadable picture')); im.src = png; });
        showPicture('Picture from a link');
      } else
      if (svg) {
        const png = await rasterise(svgToDataUrl(svg));
        image = null; state.img = null;
        await new Promise((r) => { const im = new Image(); im.onload = () => { image = im; state.img = png; r(); }; im.src = png; });
        showPicture('Drawing from a link');
      } else { image = null; showPicture(); }
      if (params.copies) $('copies').value = Math.min(20, Math.max(1, parseInt(params.copies, 10) || 1));
      syncUI(); commit();
      status('Label loaded from link. Check the preview, then press Print.');
    } catch (err) {
      status(`Couldn’t load the label from the link: ${err.message}`, true);
    }
  }
  addEventListener('hashchange', importFromHash);
  $('clearImg').addEventListener('click', () => { $('img').value = ''; setImage(null); });
  $('copyLink').addEventListener('click', async () => {
    const link = linkForState();
    try { await navigator.clipboard.writeText(link); status('Link copied. Opening it loads this exact label.'); }
    catch { status('Couldn’t copy automatically. Here’s the link: ' + link); }
  });
  $('newLabel').addEventListener('click', () => {
    // keep the font and style choices, clear the content
    state = { ...state, before: '', text: '', img: null, fixed: 0, invert: false, frame: false, dither: false };
    image = null; $('img').value = ''; $('copies').value = 1;
    syncUI(); showPicture(); commit(); status('');
    $('text').focus();
  });

  // ---------- saved labels ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function renderSaved() {
    $('saved').innerHTML = saved.length
      ? saved.map((s, i) => `<div class="item"><span style="font-family:'${esc(s.font)}'">${esc([s.before, s.text].filter(Boolean).join(' · ').replace(/\n/g, ' / ') || '(picture)')}</span><button data-use="${i}">Use</button><button data-del="${i}" aria-label="Delete">Delete</button></div>`).join('')
      : '<p class="empty">Labels you save appear here, ready to reprint.</p>';
  }
  $('save').addEventListener('click', () => {
    saved.unshift({ ...state }); saved = saved.slice(0, 50);
    store('lt.saved', saved); renderSaved(); status('Saved.');
  });
  $('saved').addEventListener('click', (e) => {
    const u = e.target.closest('[data-use]'), d = e.target.closest('[data-del]');
    if (u) { state = { ...defaults, ...saved[+u.dataset.use] }; syncUI(); setImage(state.img, 'Picture from saved label'); document.fonts.load(fontString(40)).then(commit, commit); }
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

  async function sendJob(body) {
    const header = buildHeader(body.length);
    const chunks = chunkBody(body, CHUNK_SIZE);
    log(`→ header ${hex(header)} (body ${body.length} bytes)`);
    await write(header);
    for (let i = 0; i < chunks.length; i++) {
      await sleep(25);
      await write(chunks[i]);
      log(`→ chunk ${i}/${chunks.length} (${chunks[i].length} bytes)`);
    }
  }

  async function print() {
    if (!lastBitmap) draw();
    if (!tx && !(await connect())) return;
    const copies = Math.min(20, Math.max(1, parseInt($('copies').value, 10) || 1));
    const job = forPrinter(lastBitmap);
    const body = buildBody(job.bits, job.width, { copies });
    $('print').disabled = true;
    status('Printing…');
    try {
      const reply = new Promise((r) => { waiter = r; setTimeout(() => { if (waiter === r) { waiter = null; r(null); } }, 20000); });
      await sendJob(body);
      const code = await reply;
      if (code === null) status('Sent, but the printer didn’t confirm. Check the label, and the Bluetooth log under Printer.');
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
  if (state.img) setImage(state.img, 'Picture');
  draw();
  importFromHash();
  document.fonts.ready.then(() => document.fonts.load(fontString(40))).then(redraw, redraw);
}
