import { qr, code128 } from './codes.js';
import { SERVICE, PRINT_REQUEST, PRINT_REPLY, HEAD_ROWS, CHUNK_SIZE, buildBody, buildHeader, chunkBody, STATUS_TEXT, hex } from './protocol.js';

{
  const $ = (id) => document.getElementById(id);
  const DOTS_PER_MM = 8;   // ~203 dpi head; length shown is an estimate
  const SS = 4;            // supersampling for text
  const SCALE = 4;         // preview zoom
  // The printer steps the tape in half-dot increments: a label sent with one column per dot
  // prints half as long (confirmed on a real 200B). Normal mode sends each column twice;
  // fine detail (XR = 2) renders twice as many columns instead.
  let XR = (() => { try { return localStorage.getItem('lt.fine') === '1' ? 2 : 1; } catch { return 1; } })();
  const stretch = () => 2 / XR;
  const colsPerMm = () => DOTS_PER_MM * XR;
  // Rows 0 and 31 of the 32-dot head never print (confirmed on a real 200B), so draw in rows 1-30.
  const TOP = 1, H = HEAD_ROWS - 2;

  const FONTS = [
    ['Inter', 'Inter'], ['Hanken Grotesk', 'Grotesk'], ['Roboto Condensed', 'Condensed'],
    ['Oswald', 'Oswald'], ['Archivo Black', 'Heavy'], ['Silkscreen', 'Pixel'],
    ['Space Mono', 'Mono'], ['Libre Baskerville', 'Serif'], ['Pacifico', 'Script'], ['Caveat', 'Hand'],
  ];

  // ---------- model ----------
  // A label is a row of parts (text or picture) plus whole-label options.
  let nextId = 1;
  const textPart = (o = {}) => ({ id: nextId++, type: 'text', text: '', font: 'Inter', bold: true, italic: false, size: 100, spacing: 0, invert: false, effect: 'none', dir: 90, valign: 'middle', rotate: 0, ...o });
  const imagePart = (o = {}) => ({ id: nextId++, type: 'image', src: '', size: 100, dither: false, invert: false, effect: 'none', dir: 90, valign: 'middle', ...o });
  const codePart = (o = {}) => ({ id: nextId++, type: 'code', kind: 'qr', data: '', invert: false, ...o });
  const labelDefaults = { gap: 2, pad: 4, fixed: 0, align: 'center', threshold: 50, invert: false, frame: false, dates: 'd mon y', counter: 1, batch: '' };
  const freshLabel = () => ({ ...labelDefaults, parts: [textPart({ text: 'Spare keys' })] });

  // Older versions stored { before, text, img, font, ... }; convert those.
  function normalise(raw) {
    if (!raw || typeof raw !== 'object') return freshLabel();
    const l = { ...labelDefaults };
    for (const k of Object.keys(labelDefaults)) if (k in raw) l[k] = raw[k];
    if (Array.isArray(raw.parts)) {
      l.parts = raw.parts.map((p) => (p.type === 'image' ? imagePart({ ...p, id: undefined }) : p.type === 'code' ? codePart({ ...p, id: undefined }) : textPart({ ...p, id: undefined })))
        .map((p) => ({ ...p, id: nextId++ }));
    } else {
      const style = {};
      for (const k of ['font', 'bold', 'italic', 'size', 'spacing']) if (k in raw) style[k] = raw[k];
      l.parts = [];
      if (raw.before) l.parts.push(textPart({ ...style, text: raw.before }));
      if (raw.img) l.parts.push(imagePart({ src: raw.img, dither: !!raw.dither }));
      if (raw.text || !l.parts.length) l.parts.push(textPart({ ...style, text: raw.text || '' }));
    }
    return l;
  }

  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const loadJSON = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };

  let label = normalise(loadJSON('lt.current', null) || freshLabel());

  // ---------- queue ----------
  // A set of different labels, printed one after another. `label` is always the one being edited;
  // queue[queueIndex].json is kept equal to it on every commit. Entries are never changed in place,
  // so undo steps can share them. Copies and printed marks sit outside the undo history.
  let queue = null;      // [{ uid, json }] or null for a single label
  let queueIndex = 0;
  let nextUid = 1;
  // moved: the queue finished, so this label's number has moved on past the one it printed with
  const queueMeta = new Map(); // uid -> { copies, printed, moved }
  const metaAt = (i) => queueMeta.get(queue[i].uid);
  // items: [{ label, copies, printed, moved }]
  function setQueue(items, index) {
    queue = items.map(({ label: l, copies = 1, printed = false, moved = false }) => {
      const uid = nextUid++;
      queueMeta.set(uid, { copies, printed, moved });
      return { uid, json: JSON.stringify(l) };
    });
    queueIndex = Math.min(queue.length - 1, Math.max(0, index | 0));
    label = JSON.parse(queue[queueIndex].json);
  }
  function syncQueueItem() {
    if (!queue) return;
    const json = JSON.stringify(label);
    if (queue[queueIndex].json !== json) queue = queue.with(queueIndex, { ...queue[queueIndex], json });
  }
  function saveCurrent() {
    store('lt.current', label);
    try {
      if (!queue) localStorage.removeItem('lt.queue');
      else localStorage.setItem('lt.queue', `{"index":${queueIndex},"items":[${queue.map((q, i) => `{"copies":${metaAt(i).copies},"printed":${metaAt(i).printed},"moved":${metaAt(i).moved},"label":${q.json}}`).join(',')}]}`);
    } catch {}
  }
  {
    const kept = loadJSON('lt.queue', null);
    if (Array.isArray(kept?.items) && kept.items.length) setQueue(kept.items.map((q) => ({ ...q, label: normalise(q.label) })), kept.index);
  }

  let selectedId = label.parts[0]?.id ?? null;
  let saved = loadJSON('lt.saved', []);
  let lastBitmap = null; // { bits, width }
  let layout = [];       // [{ id, x, w }] in label dots, for hit testing
  const selected = () => label.parts.find((p) => p.id === selectedId) || null;

  // ---------- rendering ----------
  // Emoji fall back to Noto Emoji, a black-and-white outline emoji font, because colour emoji turn into blobs at 1 bit.
  const fontString = (p, px) => `${p.italic ? 'italic ' : ''}${p.bold ? '700' : '400'} ${px}px "${p.font}", "Noto Emoji", sans-serif`;
  // Ask for the text style of each emoji (VS15) so the browser doesn't pick the colour emoji font instead.
  // Whole emoji (skin tones, families, flags) are kept together so they still join up.
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const monoEmoji = (t) => [...graphemes.segment(t)]
    .map(({ segment: g }) => (/\p{Extended_Pictographic}|\u20E3/u.test(g) ? g.replace(/\uFE0F/g, '') + '\uFE0E' : g)).join('');
  const lum = (d, i) => (d[i + 3] < 128 ? 255 : 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);

  const images = new Map(); // src -> HTMLImageElement (loaded)
  function getImage(src) {
    if (!src) return null;
    const im = images.get(src);
    if (im) return im.complete && im.naturalWidth ? im : null;
    const n = new Image();
    n.onload = assetLoaded;
    n.src = src;
    images.set(src, n);
    return null;
  }

  const pendingFonts = new Set();
  function ensureFont(p) {
    const f = fontString(p, 40), t = p.text || ' ';
    // Google Fonts splits Noto Emoji into many small files, so load the ones this text needs.
    if (document.fonts.check(f, t) || pendingFonts.has(f + t)) return;
    pendingFonts.add(f + t);
    document.fonts.load(f, t).then(assetLoaded, () => {});
  }

  // Returns { w, bits } where bits is a Uint8Array of w * H (1 = black), drawn in rows 0..H-1.
  // ---------- dates and numbers ----------
  // Text can hold {date}, {date+3d}, {date+2w}, {date+6m}, {date+1y} and {n}. They're filled in
  // whenever the label is drawn, so a printed date is always worked out on the day you print.
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const DATE_FORMATS = {
    'd mon y': (d) => `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
    'd mon': (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`,
    'dow d mon': (d) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`,
    'dd/mm/yy': (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear()).slice(2)}`,
    'mon y': (d) => `${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
    'y-mm-dd': (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
  };
  const today = () => (window.__today ? new Date(window.__today) : new Date()); // tests can pin the date
  function addTime(d, n, unit) {
    const r = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (unit === 'd') r.setDate(r.getDate() + n);
    else if (unit === 'w') r.setDate(r.getDate() + 7 * n);
    else {
      // months and years land on the same day, or the last day of a shorter month
      const months = unit === 'm' ? n : 12 * n, day = r.getDate();
      r.setDate(1); r.setMonth(r.getMonth() + months);
      r.setDate(Math.min(day, new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate()));
    }
    return r;
  }
  let printNumber = null; // the number for {n} while printing numbered copies
  let printLine = null;   // the list line for {line} while batch printing
  const batchLines = (l = label) => String(l.batch || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const usesLine = () => label.parts.some((p) => p.type === 'text' && /\{line\}/i.test(p.text || ''));
  const hasTokens = (t) => /\{(date|n|line)\b/i.test(t || '');
  function fillTokens(t) {
    const fmt = DATE_FORMATS[label.dates] || DATE_FORMATS['d mon y'];
    return String(t || '')
      .replace(/\{date(?:\s*([+-])\s*(\d+)\s*([dwmy]))?\}/gi, (_, sign, n, unit) => fmt(n ? addTime(today(), (sign === '-' ? -1 : 1) * +n, unit.toLowerCase()) : today()))
      .replace(/\{n\}/gi, () => String(printNumber ?? label.counter ?? 1))
      .replace(/\{line\}/gi, () => printLine ?? batchLines()[0] ?? '');
  }

  function renderText(p, cut) {
    ensureFont(p);
    const lines = monoEmoji(fillTokens(p.text)).replace(/\s+$/, '').split('\n').slice(0, 3);
    if (!lines.some((l) => l.trim())) return { w: 0, bits: new Uint8Array(0) };
    const n = lines.length;
    const meas = document.createElement('canvas').getContext('2d');
    meas.font = fontString(p, 100);
    // Fit the ink of the letters actually typed, so capitals with no descenders fill the height.
    let asc = 0, desc = 0;
    for (const l of lines) {
      if (!l.trim()) continue;
      const m = meas.measureText(l);
      asc = Math.max(asc, m.actualBoundingBoxAscent);
      desc = Math.max(desc, m.actualBoundingBoxDescent);
    }
    const ratio = (asc + desc) / 100 || 1.2;
    if (p.rotate === 90 || p.rotate === 270) return renderTurned(p, cut, lines, ratio, asc);
    const lineBox = (H * SS) / n;
    const fontPx = Math.max(4, ((H * SS - (n - 1) * SS) / n / ratio) * (p.size / 100)); // one dot between lines
    meas.font = fontString(p, fontPx);
    try { meas.letterSpacing = `${p.spacing * SS}px`; } catch {}
    const widths = lines.map((l) => (l ? meas.measureText(l).width : 0));
    const wDots = Math.max(1, Math.ceil(Math.max(...widths) / SS));
    const w = wDots * XR; // columns

    const big = document.createElement('canvas');
    big.width = wDots * SS; big.height = H * SS;
    const g = big.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, big.width, big.height);
    g.fillStyle = '#000'; g.font = fontString(p, fontPx); g.textBaseline = 'alphabetic';
    try { g.letterSpacing = `${p.spacing * SS}px`; } catch {}
    lines.forEach((l, i) => {
      const baseline = i * lineBox + (lineBox - ratio * fontPx) / 2 + (asc / 100) * fontPx;
      g.fillText(l, (wDots * SS - widths[i]) / 2, baseline);
    });
    const small = document.createElement('canvas');
    small.width = w; small.height = H;
    const s = small.getContext('2d', { willReadFrequently: true });
    s.imageSmoothingEnabled = true; s.imageSmoothingQuality = 'high';
    s.drawImage(big, 0, 0, w, H);
    const d = s.getImageData(0, 0, w, H).data;
    const bits = new Uint8Array(w * H);
    for (let i = 0; i < w * H; i++) if (lum(d, i * 4) < cut) bits[i] = 1;
    return { w, bits };
  }

  // Text turned a quarter: each line runs across the tape (at most 30 dots long), lines side by side.
  // 90 reads top to bottom, 270 bottom to top.
  function renderTurned(p, cut, lines, ratio, asc) {
    const n = lines.length, run = H * SS;
    const meas = document.createElement('canvas').getContext('2d');
    meas.font = fontString(p, 100);
    try { meas.letterSpacing = `${p.spacing * SS}px`; } catch {}
    const longest = Math.max(...lines.map((l) => meas.measureText(l).width)) || 1;
    // as big as fits along the tape, but no taller than normal text would be
    const fontPx = Math.max(4, Math.min((run * 0.98 * 100) / longest, (H * SS) / ratio) * (p.size / 100));
    const lineH = Math.ceil(fontPx * ratio + SS); // one dot between lines
    const flat = document.createElement('canvas');
    flat.width = run; flat.height = lineH * n;
    const g = flat.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, flat.width, flat.height);
    g.fillStyle = '#000'; g.font = fontString(p, fontPx); g.textBaseline = 'alphabetic';
    try { g.letterSpacing = `${p.spacing * SS}px`; } catch {}
    lines.forEach((l, i) => g.fillText(l, (run - g.measureText(l).width) / 2, i * lineH + SS / 2 + (asc / 100) * fontPx));
    const wDots = Math.max(1, Math.ceil(flat.height / SS)), w = wDots * XR;
    const turned = document.createElement('canvas');
    turned.width = wDots * SS; turned.height = run;
    const t = turned.getContext('2d');
    t.fillStyle = '#fff'; t.fillRect(0, 0, turned.width, turned.height);
    if (p.rotate === 90) { t.translate(turned.width, 0); t.rotate(Math.PI / 2); } else { t.translate(0, run); t.rotate(-Math.PI / 2); }
    t.drawImage(flat, 0, 0);
    const small = document.createElement('canvas');
    small.width = w; small.height = H;
    const s = small.getContext('2d', { willReadFrequently: true });
    s.imageSmoothingEnabled = true; s.imageSmoothingQuality = 'high';
    s.drawImage(turned, 0, 0, w, H);
    const d = s.getImageData(0, 0, w, H).data;
    const bits = new Uint8Array(w * H);
    for (let i = 0; i < w * H; i++) if (lum(d, i * 4) < cut) bits[i] = 1;
    return { w, bits };
  }

  // QR code: one dot per module, centred on the tape. Barcode: bars 2 dots per module, full height.
  function codeGrid(p) {
    if (p.kind === 'bar') { const m = code128(p.data); return { w: m.length * 2, h: H, dark: (x) => m[x >> 1] === 1 }; }
    const q = qr(p.data || ' ');
    return { w: q.size, h: q.size, dark: (x, y) => q.dark(y, x) };
  }
  function renderCode(p) {
    let g;
    try { g = codeGrid(p); } catch { return { w: 0, bits: new Uint8Array(0) }; }
    const w = g.w * XR, top = Math.floor((H - g.h) / 2), bits = new Uint8Array(w * H);
    for (let y = 0; y < g.h; y++) for (let x = 0; x < w; x++) if (g.dark(Math.floor(x / XR), y)) bits[(y + top) * w + x] = 1;
    return { w, bits };
  }
  function codeInfo(p) {
    try {
      if (p.kind === 'bar') { const m = code128(p.data); return `Code 128 barcode · ${(m.length * 2 / DOTS_PER_MM).toFixed(0)} mm long`; }
      const q = qr(p.data || ' ');
      return `QR code version ${q.version} · ${q.size} × ${q.size} dots (${(q.size / DOTS_PER_MM).toFixed(1)} mm). Short text scans best.`;
    } catch (e) { return `⚠ ${e.message}`; }
  }

  // Pixel art (p.rows, one string per row): one dot per character, centred on the tape. It is never
  // scaled up, and only scaled down for a size under 100% or an effect that needs the room.
  function renderPixels(p, cut, room) {
    const rows = p.rows, h = Math.min(Math.round(rows.length * (p.size / 100)), H - room);
    if (h !== rows.length) return renderImage(p, cut, Math.max(1, h));
    const w = rows[0].length * XR, top = Math.floor((H - h) / 2), bits = new Uint8Array(w * H);
    rows.forEach((row, y) => { for (let x = 0; x < w; x++) if (row[Math.floor(x / XR)] === '#') bits[(y + top) * w + x] = 1; });
    return { w, bits };
  }

  function renderImage(p, cut, h = Math.max(4, Math.round(H * (p.size / 100)))) {
    const im = getImage(p.src);
    if (!im) return { w: p.src ? 30 * XR : 0, bits: new Uint8Array(p.src ? 30 * XR * H : 0) };
    const w = Math.max(1, Math.round((im.naturalWidth / im.naturalHeight) * h * XR));
    const y0 = Math.floor((H - h) / 2);
    const c = document.createElement('canvas'); c.width = w; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, H);
    g.imageSmoothingQuality = 'high';
    g.drawImage(im, 0, y0, w, h);
    const d = g.getImageData(0, 0, w, H).data;
    const gray = new Float32Array(w * H);
    for (let i = 0; i < w * H; i++) gray[i] = lum(d, i * 4);
    const bits = new Uint8Array(w * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, old = gray[i], v = old < cut ? 0 : 255;
      if (v === 0) bits[i] = 1;
      if (p.dither) {
        const e = old - v;
        if (x + 1 < w) gray[i + 1] += e * 7 / 16;
        if (y + 1 < H) {
          if (x > 0) gray[i + w - 1] += e * 3 / 16;
          gray[i + w] += e * 5 / 16;
          if (x + 1 < w) gray[i + w + 1] += e / 16;
        }
      }
    }
    return { w, bits };
  }

  // ---------- effects ----------
  // Each effect works on the 1-bit part bitmap. x steps are XR columns wide, so an effect
  // looks the same in normal and fine-detail mode. `shrink` is how many rows of headroom the
  // effect needs: the part is drawn that much smaller so the result still fits the 30 rows.
  const ink = (r, x, y) => x >= 0 && y >= 0 && x < r.w && y < H && r.bits[y * r.w + x] === 1;
  const mapBits = (r, f) => { const out = new Uint8Array(r.w * H); for (let y = 0; y < H; y++) for (let x = 0; x < r.w; x++) out[y * r.w + x] = f(x, y) ? 1 : 0; return { w: r.w, bits: out }; };
  const widen = (r, left, right) => { const W = r.w + left + right, out = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < r.w; x++) out[y * W + x + left] = r.bits[y * r.w + x]; return { w: W, bits: out }; };
  const shiftRows = (r, dy) => mapBits(r, (x, y) => ink(r, x, y - dy));
  const near = (r, x, y, d) => { for (let j = -d; j <= d; j++) for (let i = -d; i <= d; i++) if (ink(r, x + i * XR, y + j)) return true; return false; };
  const edge = (r, x, y) => ink(r, x, y) && !(ink(r, x - XR, y) && ink(r, x + XR, y) && ink(r, x, y - 1) && ink(r, x, y + 1));
  const dx = (x) => Math.floor(x / XR);
  // 4x4 ordered-dither matrix (values 0..15) and a fixed pseudo-random value per dot
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const noise = (x, y) => { const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return n - Math.floor(n); };
  const unit = (p) => { const a = ((+p.dir || 0) * Math.PI) / 180; return [Math.sin(a), -Math.cos(a)]; };
  // t(x, y): 0 at the dark end of the part, 1 at the end the compass points to
  function along(r, p) {
    const [ux, uy] = unit(p), W = r.w / XR;
    const proj = [[0, 0], [W, 0], [0, H], [W, H]].map(([a, b]) => a * ux + b * uy);
    const lo = Math.min(...proj), span = Math.max(...proj) - lo || 1;
    return (x, y) => Math.min(1, Math.max(0, ((x / XR) * ux + y * uy - lo) / span));
  }
  const EFFECTS = [
    { id: 'none', name: 'Solid' },
    // gradient fills: dark at one end, fading towards the compass direction (p.dir, degrees, 0 = up)
    { id: 'fade', name: 'Fade', gradient: true, f: (r, p) => { const t = along(r, p); return mapBits(r, (x, y) => ink(r, x, y) && BAYER[(y & 3) * 4 + (dx(x) & 3)] >= t(x, y) * 15); } },
    { id: 'halftone', name: 'Halftone', gradient: true, f: (r, p) => {
      const t = along(r, p);
      return mapBits(r, (x, y) => { const a = dx(x) % 4 - 1.5, b = y % 4 - 1.5; return ink(r, x, y) && Math.hypot(a, b) <= 2.2 - 1.6 * t(x, y); });
    } },
    { id: 'lines', name: 'Fade lines', gradient: true, f: (r, p) => {
      const t = along(r, p), [ux, uy] = unit(p);
      // stripes run across the fade direction and thin out as they go
      return mapBits(r, (x, y) => ink(r, x, y) && (((dx(x) * ux + y * uy) % 4) + 4) % 4 < 4 - 3 * t(x, y));
    } },
    { id: 'speckle', name: 'Speckle', gradient: true, f: (r, p) => { const t = along(r, p); return mapBits(r, (x, y) => ink(r, x, y) && noise(dx(x), y) >= t(x, y) * 0.9); } },
    { id: 'dotted', name: 'Dotted', f: (r) => mapBits(r, (x, y) => ink(r, x, y) && dx(x) % 2 === 0 && y % 2 === 0) },
    { id: 'grey', name: 'Grey', f: (r) => mapBits(r, (x, y) => ink(r, x, y) && (dx(x) + y) % 2 === 0) },
    { id: 'stripes', name: 'Stripes', f: (r) => mapBits(r, (x, y) => ink(r, x, y) && y % 3 !== 2) },
    { id: 'diagonal', name: 'Diagonal', f: (r) => mapBits(r, (x, y) => ink(r, x, y) && (dx(x) + y) % 4 < 2) },
    { id: 'outline', name: 'Outline', f: (r) => mapBits(r, (x, y) => edge(r, x, y)) },
    { id: 'shadow', name: 'Shadow', shrink: 3, f: (r) => {
      r = shiftRows(widen(r, 0, 3 * XR), -1);
      return mapBits(r, (x, y) => ink(r, x, y) || (ink(r, x - 2 * XR, y - 2) && !near(r, x, y, 1)));
    } },
    { id: 'block', name: '3D', shrink: 3, f: (r) => {
      r = shiftRows(widen(r, 0, 3 * XR), -1);
      return mapBits(r, (x, y) => edge(r, x, y) || (!ink(r, x, y) && [1, 2, 3].some((k) => ink(r, x - k * XR, y - k))));
    } },
    { id: 'thinner', name: 'Thinner', f: (r) => mapBits(r, (x, y) => ink(r, x, y) && ink(r, x - XR, y) && ink(r, x + XR, y) && ink(r, x, y - 1) && ink(r, x, y + 1)) },
    { id: 'underline', name: 'Underline', shrink: 5, f: (r) => { r = shiftRows(r, -2); return mapBits(r, (x, y) => ink(r, x, y) || y >= H - 2); } },
    { id: 'frame', name: 'Frame', shrink: 8, f: (r) => { r = widen(r, 4 * XR, 4 * XR); return mapBits(r, (x, y) => ink(r, x, y) || y === 0 || y === H - 1 || x < XR || x >= r.w - XR); } },
    { id: 'mirror', name: 'Mirror', f: (r) => mapBits(r, (x, y) => ink(r, r.w - 1 - x, y)) },
    { id: 'flip', name: 'Upside down', f: (r) => mapBits(r, (x, y) => ink(r, r.w - 1 - x, H - 1 - y)) },
  ];
  // Move a part's ink to the top or bottom of the tape (for parts smaller than 100%).
  function alignRows(r, v, margin) {
    let top = H, bottom = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < r.w; x++) if (r.bits[y * r.w + x]) { top = Math.min(top, y); bottom = y; break; }
    if (bottom < 0) return r;
    margin = Math.min(margin, H - 1 - (bottom - top)); // never push full-height ink off the tape
    return shiftRows(r, v === 'top' ? margin - top : H - 1 - margin - bottom);
  }
  const findEffect = (id) => EFFECTS.find((e) => e.id === String(id || '').toLowerCase());

  // White on black for one part: a solid block with a little margin either side.
  const INVERT_PAD = 6; // dots, about 0.75 mm
  function invertBox({ w, bits }) {
    const P = INVERT_PAD * XR, W = w + P * 2, out = new Uint8Array(W * H).fill(1);
    for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) if (bits[y * w + x]) out[y * W + x + P] = 0;
    return { w: W, bits: out };
  }

  // Cache part renders so dragging and typing stay quick.
  const cache = new Map();
  function renderPart(p, cut) {
    const key = JSON.stringify({ ...p, id: 0, cut, XR, filled: hasTokens(p.text) ? fillTokens(p.text) : '', ready: p.type === 'image' ? !!getImage(p.src) : document.fonts.check(fontString(p, 40), p.text || ' ') });
    const hit = cache.get(p.id);
    if (hit && hit.key === key) return hit.r;
    // inverted parts shrink a little so the block keeps a 2-dot border above and below
    const fx = p.type === 'code' ? null : findEffect(p.effect);
    const room = p.type === 'code' ? 0 : (p.invert ? 4 : 0) + (fx?.shrink || 0);
    const q = room ? { ...p, size: p.size * (H - room) / H } : p;
    let r = q.type === 'code' ? renderCode(p) : p.rows ? renderPixels(p, cut, fx?.shrink || 0) : q.type === 'image' ? renderImage(q, cut) : renderText(q, cut);
    if (fx?.f && r.w) r = fx.f(r, p);
    if (r.w && p.type !== 'code' && p.valign && p.valign !== 'middle') r = alignRows(r, p.valign, p.invert ? 2 : 0);
    if (p.invert && r.w) r = invertBox(r);
    cache.set(p.id, { key, r });
    return r;
  }

  function renderBitmap() {
    const cut = 255 * (1 - label.threshold / 100);
    const rendered = label.parts.map((p) => ({ p, r: renderPart(p, cut) }));
    const shown = rendered.filter((q) => q.r.w > 0);
    const gap = Math.round(label.gap * colsPerMm());
    const content = shown.reduce((a, q) => a + q.r.w, 0) + gap * Math.max(0, shown.length - 1);
    const pad = Math.round(label.pad * colsPerMm());
    const W = Math.max(pad * 2 + content, Math.round(label.fixed * colsPerMm()), 40 * XR);
    const free = W - pad * 2 - content;
    let x = pad + (label.align === 'center' ? Math.floor(free / 2) : label.align === 'right' ? free : 0);

    const bits = new Uint8Array(W * HEAD_ROWS);
    layout = [];
    for (const { p, r } of rendered) {
      if (!r.w) { layout.push({ id: p.id, x, w: 0 }); continue; }
      for (let y = 0; y < H; y++) for (let i = 0; i < r.w; i++) if (r.bits[y * r.w + i]) bits[(y + TOP) * W + x + i] = 1;
      layout.push({ id: p.id, x, w: r.w });
      x += r.w + gap;
    }
    if (label.frame) {
      for (let i = 0; i < W; i++) { bits[TOP * W + i] = 1; bits[(TOP + H - 1) * W + i] = 1; }
      for (let y = TOP; y < TOP + H; y++) for (let k = 0; k < XR; k++) { bits[y * W + k] = 1; bits[y * W + W - 1 - k] = 1; }
    }
    if (label.invert) for (let y = TOP; y < TOP + H; y++) for (let i = 0; i < W; i++) bits[y * W + i] ^= 1;
    return { bits, width: W };
  }

  // Labels sent one after another come out joined up: the printer only feeds blank tape once it has
  // nothing left to print. So anything with another label after it gets this much blank tape (mm)
  // on its end. Remembered on this device, not part of the label.
  const DEFAULT_TAPE_GAP = 5;
  let tapeGap = (() => { const v = loadJSON('lt.tapeGap', DEFAULT_TAPE_GAP); return Number.isFinite(v) ? Math.min(40, Math.max(0, v)) : DEFAULT_TAPE_GAP; })();
  function forPrinter({ bits, width }, gap = 0) {
    const k = stretch(), printed = width * k, W = printed + Math.round(gap * DOTS_PER_MM * 2);
    const out = new Uint8Array(W * HEAD_ROWS);
    for (let y = 0; y < HEAD_ROWS; y++) for (let x = 0; x < printed; x++) out[y * W + x] = bits[y * width + Math.floor(x / k)];
    return { bits: out, width: W };
  }

  let dragging = null; // { id }
  // The LetraTag cassettes Dymo sells (dymo.eu, all black print): the preview shows your
  // tape's colour. Remembered on this device, not part of the label.
  const TAPES = [
    { id: 'white', name: 'White (paper, plastic or iron-on)', c: '#fbfbf7' },
    { id: 'yellow', name: 'Yellow', c: '#f6d330', sel: '#1f5fd1' },
    { id: 'red', name: 'Red', c: '#d6352f' },
    { id: 'green', name: 'Green', c: '#3e9e4d' },
    { id: 'blue', name: 'Blue', c: '#2d6cc0' },
    { id: 'metal', name: 'Metallic grey', c: '#c2c5c8', css: 'metal' },
    { id: 'clear', name: 'Clear', c: null, css: 'clear' },
  ];
  let tape = TAPES.find((t) => t.id === (() => { try { return localStorage.getItem('lt.tape'); } catch { return null; } })()) || TAPES[0];
  function setTape(t) {
    tape = t;
    try { localStorage.setItem('lt.tape', t.id); } catch {}
    const box = $('tape');
    box.classList.toggle('metal', t.css === 'metal'); box.classList.toggle('clear', t.css === 'clear');
    box.style.background = t.css ? '' : t.c;
    for (const b of $('tapes').children) b.setAttribute('aria-checked', String(b.dataset.tape === t.id));
    redraw();
  }
  $('tapes').innerHTML = TAPES.map((t) => `<button type="button" role="radio" data-tape="${t.id}" class="${t.css || ''}" style="--c:${t.c || 'transparent'}" aria-label="${t.name} tape" title="${t.name}"></button>`).join('');
  $('tapes').addEventListener('click', (e) => { const b = e.target.closest('[data-tape]'); if (b) setTape(TAPES.find((t) => t.id === b.dataset.tape)); });

  // Draw a bitmap on a canvas, each dot cw × ch pixels.
  function paint(c, bm, cw, ch) {
    c.width = bm.width * cw; c.height = HEAD_ROWS * ch;
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height); // the tape colour shows through from behind
    g.fillStyle = '#111';
    for (let y = 0; y < HEAD_ROWS; y++) for (let x = 0; x < bm.width; x++) {
      if (bm.bits[y * bm.width + x]) g.fillRect(x * cw, y * ch, cw, ch);
    }
    return g;
  }

  function draw() {
    const bm = renderBitmap();
    lastBitmap = bm;
    const c = $('preview');
    const cw = SCALE / XR; // preview pixels per column
    const g = paint(c, bm, cw, SCALE);
    // outline the selected part
    const sel = layout.find((l) => l.id === selectedId);
    if (sel) {
      const pad = 3 * SCALE;
      g.strokeStyle = dragging ? '#ff8a00' : tape.sel || '#f5c400';
      g.lineWidth = Math.max(3, SCALE);
      g.setLineDash(dragging ? [] : [3 * SCALE, 2 * SCALE]);
      g.strokeRect(sel.x * cw - pad / 2, 2, Math.max(sel.w, 4 * XR) * cw + pad, c.height - 4);
    }
    $('len').textContent = Math.round(bm.width / colsPerMm());
    $('dots').textContent = bm.width * stretch();
    renderChips();
    renderQueue();
  }

  let raf = 0;
  const redraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
  let assets = 0; // goes up when a picture or font arrives, so the queue previews know to redraw
  const assetLoaded = () => { assets++; redraw(); };
  // ---------- undo / redo ----------
  // Snapshots of the label (and the queue it belongs to). Changes less than 700 ms apart
  // (typing, sliders) count as one step.
  const undoLog = { past: [], future: [], now: undefined, at: 0 };
  const snapshot = () => ({ json: JSON.stringify(label), queue, queueIndex });
  function remember() {
    const snap = snapshot();
    if (undoLog.now === undefined) { undoLog.now = snap; return; }
    if (snap.json === undoLog.now.json && snap.queue === undoLog.now.queue) return;
    const t = Date.now();
    if (t - undoLog.at > 700 || !undoLog.past.length) { undoLog.past.push(undoLog.now); if (undoLog.past.length > 100) undoLog.past.shift(); }
    undoLog.at = t; undoLog.now = snap; undoLog.future = [];
    syncUndo();
  }
  function travel(from, to) {
    if (!from.length || running) return;
    to.push(undoLog.now); undoLog.now = from.pop(); undoLog.at = 0;
    ({ queue, queueIndex } = undoLog.now);
    label = JSON.parse(undoLog.now.json);
    if (queue) { $('copies').value = metaAt(queueIndex).copies; forgetMoved(); }
    if (!label.parts.some((p) => p.id === selectedId)) selectedId = label.parts[0]?.id ?? null;
    syncLabelUI(); renderEditor(); saveCurrent(); redraw(); syncUndo();
  }
  const undo = () => travel(undoLog.past, undoLog.future);
  const redo = () => travel(undoLog.future, undoLog.past);
  function syncUndo() { $('undo').disabled = !undoLog.past.length; $('redo').disabled = !undoLog.future.length; }
  const commit = () => { syncQueueItem(); saveCurrent(); remember(); redraw(); syncBatch(); };

  // ---------- parts bar ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const partName = (p) => (p.type === 'code' ? `${p.kind === 'bar' ? 'Barcode' : 'QR'}: ${p.data || '…'}` : p.type === 'image' ? 'Picture' : fillTokens(p.text).replace(/\n/g, ' / ').trim() || 'Empty text');
  function renderChips() {
    const html = label.parts.map((p) => `<button class="chip" data-part="${p.id}" aria-pressed="${p.id === selectedId}">${
      p.type === 'image' && p.src ? `<img src="${esc(p.src)}" alt="">` : ''}<span>${esc(partName(p))}</span></button>`).join('');
    if ($('chips').dataset.html !== html) { $('chips').innerHTML = html; $('chips').dataset.html = html; }
  }
  $('chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-part]'); if (!b) return;
    select(+b.dataset.part);
  });

  // Chips can be dragged to reorder too: the part jumps to the slot of whichever chip the finger is over.
  let chipPress = null;
  $('chips').addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-part]'); if (!b || e.button > 0) return;
    chipPress = { id: +b.dataset.part, x0: e.clientX, y0: e.clientY, moved: false };
    $('chips').setPointerCapture(e.pointerId);
  });
  $('chips').addEventListener('pointermove', (e) => {
    if (!chipPress) return;
    if (!chipPress.moved && Math.hypot(e.clientX - chipPress.x0, e.clientY - chipPress.y0) < 8) return;
    if (!chipPress.moved) { chipPress.moved = true; if (selectedId !== chipPress.id) select(chipPress.id); $('chips').classList.add('dragging'); }
    const over = [...$('chips').querySelectorAll('[data-part]')].find((c) => {
      const r = c.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - 4 && e.clientY <= r.bottom + 4;
    });
    if (!over || +over.dataset.part === chipPress.id) return;
    const from = label.parts.findIndex((p) => p.id === chipPress.id);
    const to = label.parts.findIndex((p) => p.id === +over.dataset.part);
    const [part] = label.parts.splice(from, 1);
    label.parts.splice(to, 0, part);
    commit();
  });
  const endChip = (e) => {
    if (!chipPress) return;
    // a drag shouldn't also count as a tap
    if (chipPress.moved) { const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); }; $('chips').addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => $('chips').removeEventListener('click', stop, { capture: true }), 0); }
    // pointer capture makes the click land on the row, not the chip, so a tap selects here
    else if (e.type === 'pointerup') select(chipPress.id);
    chipPress = null; $('chips').classList.remove('dragging');
  };
  $('chips').addEventListener('pointerup', endChip);
  $('chips').addEventListener('pointercancel', endChip);

  function select(id) {
    selectedId = id;
    renderEditor(); redraw();
    requestAnimationFrame(() => requestAnimationFrame(showSelected));
  }
  // scroll a long label so the selected part is on screen
  function showSelected() {
    const l = layout.find((p) => p.id === selectedId), c = $('preview'), wrap = c.closest('.tape-wrap');
    if (!l || !lastBitmap || wrap.scrollWidth <= wrap.clientWidth) return;
    const r = c.getBoundingClientRect(), k = r.width / lastBitmap.width;
    const left = r.left - wrap.getBoundingClientRect().left + wrap.scrollLeft + l.x * k, right = left + l.w * k;
    if (left < wrap.scrollLeft) wrap.scrollLeft = left - 16;
    else if (right > wrap.scrollLeft + wrap.clientWidth) wrap.scrollLeft = right - wrap.clientWidth + 16;
  }

  function insertAfterSelected(part) {
    const i = label.parts.findIndex((p) => p.id === selectedId);
    label.parts.splice(i < 0 ? label.parts.length : i + 1, 0, part);
    selectedId = part.id;
    renderEditor(); commit();
  }

  $('addText').addEventListener('click', () => {
    const cur = selected();
    const style = cur?.type === 'text' ? { font: cur.font, bold: cur.bold, italic: cur.italic } : {};
    insertAfterSelected(textPart({ ...style, text: 'Text' }));
    const t = $('partText'); if (t) { t.focus(); t.select(); }
  });
  $('undo').addEventListener('click', undo);
  $('redo').addEventListener('click', redo);
  addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.target.closest?.('textarea, input:not([type=checkbox]):not([type=range])')) return; // let fields undo their own typing
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); }
  });
  $('addCode').addEventListener('click', () => {
    insertAfterSelected(codePart({ data: 'https://andymantell.github.io/dymo-letratag-200B/' }));
    const t = $('codeData'); if (t) { t.focus(); t.select(); }
  });
  $('addPicture').addEventListener('click', () => { $('img').dataset.mode = 'add'; $('img').click(); });

  // ---------- dragging on the preview ----------
  function dotAt(e) {
    const r = $('preview').getBoundingClientRect();
    return ((e.clientX - r.left) / r.width) * (lastBitmap?.width || 1);
  }
  function partAt(x) {
    const shown = layout.filter((l) => l.w > 0);
    let best = null, bestD = Infinity;
    for (const l of shown) {
      const d = x < l.x ? l.x - x : x > l.x + l.w ? x - (l.x + l.w) : 0;
      if (d < bestD) { bestD = d; best = l; }
    }
    return best;
  }
  // Long labels shrink to fit the screen, unless "Scroll long labels" is ticked (remembered on
  // this device). Fitted, dragging a part moves it. Scrolling, every swipe scrolls, whichever part
  // it starts on: touch scrolls natively and the mouse drags the label along. Chips still reorder.
  let press = null;
  const wrap = document.querySelector('.tape-wrap');
  const scrolling = () => $('scrollLabel').checked;
  function setScrolling(on) {
    $('scrollLabel').checked = on;
    wrap.classList.toggle('scroll', on);
    $('hint').textContent = on
      ? 'Tap a part to edit it. Swipe the label to scroll it. Drag a part in the row above to move it.'
      : 'Tap a part to edit it. Drag a part, on the label or in the row above, to move it.';
    if (on) showSelected(); else wrap.scrollLeft = 0;
  }
  $('scrollLabel').addEventListener('change', () => {
    const on = scrolling();
    try { localStorage.setItem('lt.scroll', on ? '1' : '0'); } catch {}
    setScrolling(on);
  });
  setScrolling((() => { try { return localStorage.getItem('lt.scroll') === '1'; } catch { return false; } })());
  $('preview').addEventListener('pointerdown', (e) => {
    const hit = partAt(dotAt(e));
    if (!hit && !scrolling()) return;
    press = { id: hit?.id ?? null, x0: e.clientX, scroll0: wrap.scrollLeft, moved: false };
    if (!scrolling() && selectedId !== hit.id) select(hit.id);
    $('preview').setPointerCapture(e.pointerId);
  });
  $('preview').addEventListener('pointermove', (e) => {
    if (!press) return;
    if (!press.moved && Math.abs(e.clientX - press.x0) < 8) return;
    press.moved = true;
    if (scrolling()) {
      if (e.pointerType === 'mouse') wrap.scrollLeft = press.scroll0 - (e.clientX - press.x0);
      return;
    }
    dragging = { id: press.id };
    // live reorder: move the part past any neighbour whose midpoint the pointer crosses
    const x = dotAt(e);
    const i = label.parts.findIndex((p) => p.id === press.id);
    const L = (id) => layout.find((l) => l.id === id);
    const prev = label.parts[i - 1], next = label.parts[i + 1];
    if (prev && L(prev.id) && x < L(prev.id).x + L(prev.id).w / 2) { label.parts.splice(i - 1, 2, label.parts[i], prev); commit(); }
    else if (next && L(next.id) && x > L(next.id).x + L(next.id).w / 2) { label.parts.splice(i, 2, next, label.parts[i]); commit(); }
    else redraw();
  });
  const endPress = (e) => {
    if (!press) return;
    if (!press.moved && e.type === 'pointerup' && press.id !== null && press.id !== selectedId) select(press.id);
    press = null; dragging = null; redraw();
  };
  $('preview').addEventListener('pointerup', endPress);
  $('preview').addEventListener('pointercancel', endPress);

  // ---------- selected-part editor ----------
  const valignButtons = (p) => [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']].map(([v, n]) =>
    `<button data-valign="${v}" aria-pressed="${(p.valign || 'middle') === v}" ${p.size >= 100 ? 'disabled' : ''}>${n}</button>`).join('');
  const COMPASS = [['NW', 315, '↖'], ['N', 0, '↑'], ['NE', 45, '↗'], ['W', 270, '←'], null, ['E', 90, '→'], ['SW', 225, '↙'], ['S', 180, '↓'], ['SE', 135, '↘']];
  const compass = (p) => `<div class="compass-wrap" ${findEffect(p.effect)?.gradient ? '' : 'hidden'}>
      <label>Fade towards</label>
      <div class="compass" role="group" aria-label="Fade direction">${COMPASS.map((c) => (c
        ? `<button data-dir="${c[1]}" aria-label="Fade towards ${c[0]}" aria-pressed="${(+p.dir || 0) === c[1]}">${c[2]}</button>`
        : '<span class="hub" aria-hidden="true"></span>')).join('')}</div></div>`;
  const effectButtons = (p) => EFFECTS.map((e) => `<button data-effect="${e.id}" aria-pressed="${(p.effect || 'none') === e.id}">${e.name}</button>`).join('');
  const fontButtons = (p) => FONTS.map(([f, l]) => `<button data-font="${f}" style="font-family:'${f}'" aria-pressed="${p.font === f}">${l}</button>`).join('');
  function renderEditor() {
    const p = selected();
    const box = $('editor');
    if (!p) { box.innerHTML = '<h2>Part</h2><p class="empty">Add a text or picture part above, or tap one in the preview to edit it.</p>'; return; }
    const i = label.parts.indexOf(p);
    const tools = `<div class="row">
        <button data-act="left" ${i === 0 ? 'disabled' : ''} aria-label="Move part left">← Move</button>
        <button data-act="right" ${i === label.parts.length - 1 ? 'disabled' : ''} aria-label="Move part right">Move →</button>
        <button data-act="delete" class="danger">Delete part</button>
      </div>`;
    if (p.type === 'text') {
      box.innerHTML = `<h2>Text part</h2>
        <label for="partText">Up to three lines</label>
        <textarea id="partText" spellcheck="false">${esc(p.text)}</textarea>
        <div class="row inserts" style="margin-top:8px">
          <button data-insert="{date}">+ Today</button>
          <span class="datein"><button data-act="dateIn">+ Date in</button><input id="dateN" type="number" min="1" max="999" value="3" aria-label="How many"><select id="dateUnit" aria-label="Days, weeks, months or years"><option value="d">days</option><option value="w">weeks</option><option value="m" selected>months</option><option value="y">years</option></select></span>
          <button data-insert="{n}" title="A number that goes up by one for each copy">+ Number</button>
          <button data-insert="{line}" title="Each line of the batch list, when you print the list">+ List line</button>
        </div>
        <p class="note" style="margin:6px 0 0">Dates are worked out when you print. Change the style under Whole label.</p>
        <details class="freezer"><summary>Freezer times</summary>
          <p class="note">Best quality at −18 °C; food stays safe longer. Mince 3–4 mo · steak, chops, joints 4–12 mo · chicken pieces 9 mo, whole 12 mo · cooked meat 2–6 mo · soup, stew 2–3 mo · white fish 6–8 mo · oily fish 2–3 mo · sausages, pizza 1–2 mo · bacon 1 mo. <a href="https://www.foodsafety.gov/food-safety-charts/cold-food-storage-charts" target="_blank" rel="noopener">Source</a></p>
        </details>
        <div class="row">
          <div class="seg" role="group" aria-label="Style">
            <button data-act="bold" aria-pressed="${p.bold}"><b>B</b></button>
            <button data-act="italic" aria-pressed="${p.italic}"><i>I</i></button>
          </div>
          <div class="seg" role="group" aria-label="Text direction">
            <button data-rotate="0" aria-pressed="${!p.rotate}" title="Along the tape">Abc →</button>
            <button data-rotate="90" aria-pressed="${p.rotate === 90}" title="Turned, reads top to bottom">↓</button>
            <button data-rotate="270" aria-pressed="${p.rotate === 270}" title="Turned, reads bottom to top">↑</button>
          </div>
        </div>
        <div class="grid">
          <div><label for="partSize">Size ${p.size}%</label><input id="partSize" type="range" min="40" max="100" value="${p.size}"></div>
          <div><label for="partSpacing">Letter spacing ${p.spacing}</label><input id="partSpacing" type="range" min="-2" max="8" step="0.5" value="${p.spacing}"></div>
          <label class="check"><input type="checkbox" id="partInvert" ${p.invert ? 'checked' : ''}> White on black</label>
        </div>
        <label style="margin-top:14px">Vertical position <span class="note">(when smaller than 100%)</span></label>
        <div class="seg" role="group" aria-label="Vertical position">${valignButtons(p)}</div>
        <label style="margin-top:14px">Font</label>
        <div class="fonts">${fontButtons(p)}</div>
        <label style="margin-top:14px">Effect</label>
        <div class="effects">${effectButtons(p)}</div>
        ${compass(p)}
        ${tools}`;
    } else if (p.type === 'code') {
      box.innerHTML = `<h2>Code part</h2>
        <div class="seg" role="group" aria-label="Kind of code">
          <button data-kind="qr" aria-pressed="${p.kind !== 'bar'}">QR code</button>
          <button data-kind="bar" aria-pressed="${p.kind === 'bar'}">Barcode</button>
        </div>
        <label for="codeData" style="margin-top:14px">${p.kind === 'bar' ? 'Text or number' : 'Link or text'}</label>
        <textarea id="codeData" spellcheck="false" style="min-height:64px">${esc(p.data)}</textarea>
        <p class="note" id="codeInfo" style="margin:6px 0 0">${esc(codeInfo(p))}</p>
        <label class="check"><input type="checkbox" id="partInvert" ${p.invert ? 'checked' : ''}> White on black</label>
        ${tools}`;
    } else {
      box.innerHTML = `<h2>Picture part</h2>
        <div class="pic">${p.src ? `<img src="${esc(p.src)}" alt="Current picture">` : ''}
          <button data-act="replace">Replace picture</button></div>
        <div class="grid">
          <div><label for="partSize">Size ${p.size}%</label><input id="partSize" type="range" min="40" max="100" value="${p.size}"></div>
          ${p.rows ? '' : `<label class="check"><input type="checkbox" id="partDither" ${p.dither ? 'checked' : ''}> Dither (for photos)</label>`}
          <label class="check"><input type="checkbox" id="partInvert" ${p.invert ? 'checked' : ''}> White on black</label>
        </div>
        <label style="margin-top:14px">Vertical position <span class="note">(when smaller than 100%)</span></label>
        <div class="seg" role="group" aria-label="Vertical position">${valignButtons(p)}</div>
        <label style="margin-top:14px">Effect</label>
        <div class="effects">${effectButtons(p)}</div>
        ${compass(p)}
        ${tools}`;
    }
  }

  const editor = $('editor');
  editor.addEventListener('input', (e) => {
    const p = selected(); if (!p) return;
    if (e.target.id === 'partText') { p.text = e.target.value; commit(); }
    if (e.target.id === 'codeData') { p.data = e.target.value; $('codeInfo').textContent = codeInfo(p); commit(); }
    if (e.target.id === 'partSize') { p.size = +e.target.value; e.target.previousElementSibling.textContent = `Size ${p.size}%`; editor.querySelectorAll('[data-valign]').forEach((b) => { b.disabled = p.size >= 100; }); commit(); }
    if (e.target.id === 'partSpacing') { p.spacing = +e.target.value; e.target.previousElementSibling.textContent = `Letter spacing ${p.spacing}`; commit(); }
  });
  editor.addEventListener('change', (e) => {
    const p = selected(); if (!p) return;
    if (e.target.id === 'partDither') { p.dither = e.target.checked; commit(); }
    if (e.target.id === 'partInvert') { p.invert = e.target.checked; commit(); }
  });
  editor.addEventListener('click', (e) => {
    const p = selected(); if (!p) return;
    const f = e.target.closest('[data-font]');
    const ins = e.target.closest('[data-insert]') ? e.target.closest('[data-insert]').dataset.insert
      : e.target.closest('[data-act="dateIn"]') ? `{date+${Math.max(1, parseInt($('dateN').value, 10) || 1)}${$('dateUnit').value}}` : null;
    if (ins) {
      const ta = $('partText'), a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
      ta.value = ta.value.slice(0, a) + ins + ta.value.slice(b);
      p.text = ta.value; ta.focus(); ta.setSelectionRange(a + ins.length, a + ins.length); commit(); return;
    }
    const rb = e.target.closest('[data-rotate]');
    if (rb) { p.rotate = +rb.dataset.rotate; editor.querySelectorAll('[data-rotate]').forEach((b) => b.setAttribute('aria-pressed', String(b === rb))); commit(); return; }
    const kb = e.target.closest('[data-kind]');
    if (kb) { p.kind = kb.dataset.kind; renderEditor(); commit(); return; }
    const vb = e.target.closest('[data-valign]');
    if (vb) { p.valign = vb.dataset.valign; editor.querySelectorAll('[data-valign]').forEach((b) => b.setAttribute('aria-pressed', String(b === vb))); commit(); return; }
    const fxb = e.target.closest('[data-effect]');
    if (fxb) {
      p.effect = fxb.dataset.effect; editor.querySelectorAll('[data-effect]').forEach((b) => b.setAttribute('aria-pressed', String(b === fxb)));
      editor.querySelector('.compass-wrap').hidden = !findEffect(p.effect)?.gradient; commit(); return;
    }
    const db = e.target.closest('[data-dir]');
    if (db) { p.dir = +db.dataset.dir; editor.querySelectorAll('[data-dir]').forEach((b) => b.setAttribute('aria-pressed', String(b === db))); commit(); return; }
    if (f) { p.font = f.dataset.font; editor.querySelectorAll('[data-font]').forEach((b) => b.setAttribute('aria-pressed', String(b === f))); commit(); return; }
    const a = e.target.closest('[data-act]')?.dataset.act; if (!a) return;
    const i = label.parts.indexOf(p);
    if (a === 'bold' || a === 'italic') { p[a] = !p[a]; renderEditor(); commit(); }
    if (a === 'left' && i > 0) { label.parts.splice(i - 1, 2, p, label.parts[i - 1]); renderEditor(); commit(); }
    if (a === 'right' && i < label.parts.length - 1) { label.parts.splice(i, 2, label.parts[i + 1], p); renderEditor(); commit(); }
    if (a === 'delete') {
      label.parts.splice(i, 1);
      selectedId = label.parts[Math.min(i, label.parts.length - 1)]?.id ?? null;
      renderEditor(); commit();
    }
    if (a === 'replace') { $('img').dataset.mode = 'replace'; $('img').click(); }
  });

  // ---------- whole-label options ----------
  function syncLabelUI() {
    const fits = !(label.fixed > 0);
    document.querySelectorAll('[data-align]').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.align === label.align)); b.disabled = fits; });
    $('alignNote').hidden = !fits;
    for (const k of ['gap', 'pad', 'fixed', 'threshold', 'dates', 'counter']) $(k).value = label[k];
    if ($('batch').value !== (label.batch || '')) $('batch').value = label.batch || '';
    syncBatch();
    for (const k of ['invert', 'frame']) $(k).checked = label[k];
    $('thresholdV').textContent = `${label.threshold}%`;
  }
  document.querySelectorAll('[data-align]').forEach((b) => b.addEventListener('click', () => { label.align = b.dataset.align; syncLabelUI(); commit(); }));
  $('dates').addEventListener('change', (e) => { label.dates = e.target.value; renderChips(); commit(); });
  $('counter').addEventListener('input', (e) => { const v = parseInt(e.target.value, 10); setCounter(Number.isFinite(v) ? v : 1); commit(); });
  for (const k of ['gap', 'pad', 'fixed', 'threshold']) $(k).addEventListener('input', (e) => {
    const v = parseFloat(e.target.value); label[k] = Number.isFinite(v) ? v : labelDefaults[k]; $('thresholdV').textContent = `${label.threshold}%`; if (k === 'fixed') syncLabelUI(); commit();
  });
  for (const k of ['invert', 'frame']) $(k).addEventListener('change', (e) => { label[k] = e.target.checked; commit(); });

  // Opens one label. A queue that was open closes; undo brings it back.
  function setLabel(l, msg) {
    if (queue) { queue = null; $('copies').value = 1; msg ||= 'The queue is closed. Undo brings it back.'; }
    label = l; selectedId = label.parts[0]?.id ?? null;
    undoLog.at = 0; // a whole new label is always its own undo step
    syncLabelUI(); renderEditor(); commit();
    undoLog.at = 0;
    if (msg !== undefined) status(msg);
  }

  $('newLabel').addEventListener('click', () => {
    const cur = label.parts.find((p) => p.type === 'text');
    const style = cur ? { font: cur.font, bold: cur.bold, italic: cur.italic } : {};
    setLabel({ ...labelDefaults, parts: [textPart(style)] }, '');
    $('copies').value = 1;
    $('partText')?.focus();
  });

  // ---------- pictures ----------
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
    const mode = e.target.dataset.mode;
    const r = new FileReader();
    r.onload = () => rasterise(r.result).then((png) => {
      const p = selected();
      if (mode === 'replace' && p?.type === 'image') { p.src = png; delete p.rows; renderEditor(); commit(); }
      else insertAfterSelected(imagePart({ src: png }));
    }, () => status('That picture could not be read.', true));
    r.readAsDataURL(f);
    e.target.value = '';
  });

  // ---------- links (see LINK-FORMAT.md) ----------
  // The SVG is drawn as an <img>, so scripts inside it never run.
  function svgToDataUrl(svgText) {
    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    const root = doc.documentElement;
    if (root.nodeName !== 'svg' || doc.querySelector('parsererror')) throw new Error('not a valid SVG');
    if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const w = vb.length === 4 ? vb[2] : parseFloat(root.getAttribute('width'));
    const h = vb.length === 4 ? vb[3] : parseFloat(root.getAttribute('height'));
    if (!(w > 0 && h > 0)) throw new Error('the SVG needs a viewBox');
    if (vb.length !== 4) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
    root.setAttribute('width', String(w * 8));
    root.setAttribute('height', String(h * 8));
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(root));
  }

  const b64urlToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '')), (c) => c.charCodeAt(0));
  const bytesToB64url = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const fromB64url = (s) => new TextDecoder().decode(b64urlToBytes(s));
  const gunzip = async (s) => new Response(new Blob([b64urlToBytes(s)]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const gzip = async (text) => new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());

  const num = (v, lo, hi, d) => { const n = parseFloat(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const flag = (v) => v === true || /^(1|true|yes|on)$/i.test(String(v));
  const findFont = (name) => FONTS.find(([n, l]) => [n, l].some((x) => x.toLowerCase() === String(name).toLowerCase()))?.[0];

  function labelOptions(o) {
    const l = {};
    if ('align' in o) { const a = String(o.align).toLowerCase(); l.align = a === 'centre' ? 'center' : ['left', 'center', 'right'].includes(a) ? a : 'center'; }
    if ('gap' in o) l.gap = num(o.gap, 0, 40, labelDefaults.gap);
    if ('pad' in o) l.pad = num(o.pad, 0, 40, labelDefaults.pad);
    if ('fixed' in o) l.fixed = num(o.fixed, 0, 300, 0);
    if ('darkness' in o) l.threshold = num(o.darkness, 20, 80, 50);
    if ('invert' in o) l.invert = flag(o.invert);
    if ('border' in o) l.frame = flag(o.border);
    if ('dates' in o && DATE_FORMATS[String(o.dates).toLowerCase()]) l.dates = String(o.dates).toLowerCase();
    if (Array.isArray(o.batch)) l.batch = o.batch.map(String).join('\n');
    else if (typeof o.batch === 'string') l.batch = o.batch;
    if ('number' in o) l.counter = num(o.number, 0, 999999, 1) | 0;
    return l;
  }
  const copiesOption = (o) => num(o.copies, 1, 20, 1) | 0;
  // fade direction: degrees (0 = up, 90 = right) or a compass point such as "e" or "nw"
  function parseDir(v) {
    const named = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 }[String(v).toLowerCase()];
    if (named !== undefined) return named;
    const n = Number(v);
    return Number.isFinite(n) ? ((Math.round(n / 45) * 45) % 360 + 360) % 360 : null;
  }
  function textOptions(o) {
    const t = {};
    if ('font' in o && findFont(o.font)) t.font = findFont(o.font);
    if ('bold' in o) t.bold = flag(o.bold);
    if ('italic' in o) t.italic = flag(o.italic);
    if ('size' in o) t.size = num(o.size, 40, 100, 100);
    if ('spacing' in o) t.spacing = num(o.spacing, -2, 8, 0);
    if ('invert' in o) t.invert = flag(o.invert);
    if ('effect' in o && findEffect(o.effect)) t.effect = findEffect(o.effect).id;
    if ('dir' in o) { const d = parseDir(o.dir); if (d !== null) t.dir = d; }
    if ('rotate' in o) { const r = ((Math.round(Number(o.rotate) / 90) * 90) % 360 + 360) % 360; t.rotate = r === 90 || r === 270 ? r : 0; }
    if ('valign' in o && ['top', 'middle', 'bottom'].includes(String(o.valign).toLowerCase())) t.valign = String(o.valign).toLowerCase();
    return t;
  }
  async function pictureFrom(o) {
    if (o.svgz) return rasterise(svgToDataUrl(await gunzip(o.svgz)));
    if (o.svg64) return rasterise(svgToDataUrl(fromB64url(o.svg64)));
    if (o.svg) return rasterise(svgToDataUrl(o.svg));
    if (o.png) return 'data:image/png;base64,' + String(o.png).replace(/-/g, '+').replace(/_/g, '/');
    return null;
  }

  // Pixel art from a link: up to 30 strings, # for a black dot and . (or a space) for a blank one.
  // Short rows are filled out with blanks. The picture in `src` is for the editor and for scaling.
  function pixelArt(v) {
    if (!Array.isArray(v) || !v.length || !v.every((row) => typeof row === 'string')) throw new Error('pixels has to be a list of rows, each a string');
    if (v.length > H) throw new Error(`pixels has ${v.length} rows, but only ${H} fit on the tape`);
    const bad = v.join('').match(/[^#. ]/u);
    if (bad) throw new Error(`pixels can only contain # and . (found “${bad[0]}”)`);
    const w = Math.max(...v.map((row) => row.length));
    if (!w) throw new Error('pixels is empty');
    if (w > MAX_PIXEL_WIDTH) throw new Error(`pixels is ${w} dots wide, and the most is ${MAX_PIXEL_WIDTH}`);
    const rows = v.map((row) => row.replace(/ /g, '.').padEnd(w, '.'));
    const k = 4, c = document.createElement('canvas');
    c.width = w * k; c.height = rows.length * k;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#000';
    rows.forEach((row, y) => { for (let x = 0; x < w; x++) if (row[x] === '#') g.fillRect(x * k, y * k, k, k); });
    return { rows, src: c.toDataURL('image/png') };
  }
  const MAX_PIXEL_WIDTH = 2400; // 300 mm, the longest fixed length

  // label JSON: { parts: [ {text, font, …} | {pixels, size} | {svg|svg64|svgz|png, size, dither} ], align, gap, pad, … }
  // ---------- templates ----------
  // Written in the link JSON format, so they go through the same loader as links.
  const TEMPLATES = [
    { name: 'Cable flag', hint: 'Wraps round a cable; reads from both sides', label: { parts: [{ text: 'Router' }, { text: 'Router' }], gap: 22 } },
    { name: 'Freezer', hint: 'Frozen today, use within 3 months', label: { parts: [{ text: 'Chilli', font: 'Oswald' }, { text: 'Frozen {date}\nUse by {date+3m}', bold: false }], dates: 'd mon y' } },
    { name: 'Folder spine', hint: '100 mm, centred, with a border', label: { parts: [{ text: 'Tax 2026', font: 'Archivo Black' }], fixed: 100, border: true } },
    { name: 'Name badge', hint: 'Hello, my name is', label: { parts: [{ text: 'HELLO\nmy name is', font: 'Archivo Black', invert: true }, { text: 'Andy', font: 'Pacifico' }] } },
    { name: 'Numbered boxes', hint: 'Set copies; each gets the next number', label: { parts: [{ text: 'Box {n}', font: 'Archivo Black' }], border: true, number: 1 } },
    { name: 'Spice jars', hint: 'Print the list: one jar per line', label: { parts: [{ text: '{line}', font: 'Libre Baskerville' }], batch: ['Cumin', 'Paprika', 'Oregano', 'Turmeric'] } },
    { name: 'Wi-Fi', hint: 'Scan to join; edit the QR text', label: { parts: [{ qr: 'WIFI:T:WPA;S:MyNetwork;P:password;;' }, { text: 'Wi-Fi\nMyNetwork', bold: true }] } },
  ];
  $('templates').innerHTML = TEMPLATES.map((t, i) => `<button data-template="${i}"><b>${esc(t.name)}</b><span>${esc(t.hint)}</span></button>`).join('');
  $('templates').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-template]'); if (!b) return;
    const t = TEMPLATES[+b.dataset.template];
    $('copies').value = 1;
    setLabel(await labelFromJSON(t.label), `Started from the ${t.name} template. Change the text, then print. Undo goes back.`);
  });

  async function labelFromJSON(j) {
    const l = { ...labelDefaults, ...labelOptions(j), parts: [] };
    for (const p of Array.isArray(j.parts) ? j.parts : []) {
      if (p && typeof p.text === 'string') l.parts.push(textPart({ ...textOptions(p), text: p.text }));
      else if (p && (typeof p.qr === 'string' || typeof p.barcode === 'string')) l.parts.push(codePart({ kind: typeof p.qr === 'string' ? 'qr' : 'bar', data: p.qr ?? p.barcode, invert: flag(p.invert) }));
      else if (p) {
        const pic = 'pixels' in p ? pixelArt(p.pixels) : { src: await pictureFrom(p) };
        if (pic.src) l.parts.push(imagePart({ ...pic, size: num(p.size, 40, 100, 100), dither: !pic.rows && flag(p.dither), invert: flag(p.invert), effect: findEffect(p.effect)?.id || 'none', dir: textOptions(p).dir ?? 90, valign: textOptions(p).valign || 'middle' }));
      }
    }
    return l;
  }

  // Flat keys (older links): picture via svg/svg64/svgz/png, text via before/text.
  async function labelFromFlat(q) {
    const { invert: _whole, ...style } = textOptions(q); // flat invert= means the whole label
    const l = { ...labelDefaults, ...labelOptions(q), parts: [] };
    if (q.before) l.parts.push(textPart({ ...style, text: q.before }));
    const src = await pictureFrom(q);
    if (src) l.parts.push(imagePart({ src, dither: flag(q.dither) }));
    if (q.text) l.parts.push(textPart({ ...style, text: q.text }));
    return l;
  }

  // A set of labels: { labels: [ {parts, …}, … ], …shared options }. Whole-label options next to
  // `labels` apply to every label, and text options (font and so on) to every text part, unless
  // the label or the part sets its own.
  const TEXT_STYLE = ['font', 'bold', 'italic', 'size', 'spacing', 'effect', 'dir', 'rotate', 'valign'];
  async function queueFromJSON(j) {
    const { labels, parts: _parts, ...shared } = j;
    if (!labels.length) throw new Error('its list of labels is empty');
    const items = [];
    let next = labelOptions(shared).counter ?? labelDefaults.counter;
    for (const [i, own] of labels.entries()) {
      try {
        if (!own || typeof own !== 'object') throw new Error('not a label');
        const o = { ...shared, ...own };
        const style = Object.fromEntries(TEXT_STYLE.filter((k) => k in o).map((k) => [k, o[k]]));
        const parts = (Array.isArray(own.parts) ? own.parts : []).map((p) => (typeof p?.text === 'string' ? { ...style, ...p } : p));
        const l = await labelFromJSON({ ...o, parts });
        if (!l.parts.length) l.parts.push(textPart());
        // {n} counts on through the queue; a label's own number restarts the count from there
        if ('number' in own) next = l.counter;
        l.counter = next++;
        items.push({ label: l, copies: copiesOption(o) });
      } catch (err) { throw new Error(`label ${i + 1}: ${err.message}`); }
    }
    return items;
  }

  function labelToJSON(label, copies) {
    const j = { parts: label.parts.map((p) => (p.type === 'code' ? { [p.kind === 'bar' ? 'barcode' : 'qr']: p.data, ...(p.invert && { invert: true }) } : p.type === 'text'
      ? { text: p.text, font: p.font, bold: p.bold, italic: p.italic, size: p.size, spacing: p.spacing, ...(p.rotate && { rotate: p.rotate }), ...(p.invert && { invert: true }), ...(p.effect && p.effect !== 'none' && { effect: p.effect }), ...(findEffect(p.effect)?.gradient && { dir: p.dir }), ...(p.valign && p.valign !== 'middle' && { valign: p.valign }) }
      : { ...(p.rows ? { pixels: p.rows, size: p.size } : { png: p.src.split(',')[1].replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), size: p.size, dither: p.dither }), ...(p.invert && { invert: true }), ...(p.effect && p.effect !== 'none' && { effect: p.effect }), ...(findEffect(p.effect)?.gradient && { dir: p.dir }), ...(p.valign && p.valign !== 'middle' && { valign: p.valign }) })) };
    for (const k of ['align', 'gap', 'pad', 'fixed', 'invert']) if (label[k] !== labelDefaults[k]) j[k] = label[k];
    if (label.frame) j.border = true;
    if (label.dates !== labelDefaults.dates) j.dates = label.dates;
    if (label.counter !== labelDefaults.counter) j.number = label.counter;
    if (batchLines(label).length) j.batch = batchLines(label);
    if (label.threshold !== labelDefaults.threshold) j.darkness = label.threshold;
    if (copies > 1) j.copies = copies;
    return j;
  }
  function queueToJSON() {
    let next = labelDefaults.counter;
    return { labels: queue.map((q, i) => {
      const l = JSON.parse(q.json), j = labelToJSON(l, metaAt(i).copies);
      delete j.number;
      if (l.counter !== next) j.number = l.counter; // only where the count doesn't just carry on
      next = l.counter + 1;
      return j;
    }) };
  }
  async function linkForLabel() {
    const j = queue ? queueToJSON() : labelToJSON(label, parseInt($('copies').value, 10) || 1);
    return `${location.origin}${location.pathname}#labelz=${bytesToB64url(await gzip(JSON.stringify(j)))}`;
  }

  async function importFromHash() {
    const raw = location.hash.slice(1);
    if (!raw) return;
    const q = {};
    for (const part of raw.split('&')) {
      const i = part.indexOf('=');
      if (i < 1) continue;
      try { q[part.slice(0, i)] = decodeURIComponent(part.slice(i + 1)); } catch { q[part.slice(0, i)] = part.slice(i + 1); }
    }
    const FLAT = ['svg', 'svg64', 'svgz', 'png', 'before', 'text', 'font', 'align', 'bold', 'italic', 'size', 'spacing', 'gap', 'pad', 'fixed', 'darkness', 'invert', 'border', 'dither', 'copies', 'effect', 'valign', 'dir', 'dates', 'number'];
    const isJSON = 'label' in q || 'labelz' in q || 'label64' in q;
    if (!isJSON && !FLAT.some((k) => k in q)) return;
    history.replaceState(null, '', location.pathname + location.search);
    try {
      let l, o = q;
      if (isJSON) {
        o = JSON.parse('labelz' in q ? await gunzip(q.labelz) : 'label64' in q ? fromB64url(q.label64) : q.label);
        if (Array.isArray(o?.labels)) {
          const items = await queueFromJSON(o);
          await running; // don't swap labels under a print run
          openQueue(items);
          status(`${items.length} label${items.length === 1 ? '' : 's'} loaded from link. Check the previews, then press Print all.`);
          return;
        }
        l = await labelFromJSON(o);
      } else l = await labelFromFlat(q);
      if (!l.parts.length) l.parts.push(textPart());
      await running;
      setLabel(l, 'Label loaded from link. Check the preview, then press Print.');
      if ('copies' in o) $('copies').value = copiesOption(o);
    } catch (err) {
      status(`Couldn’t load the label from the link: ${err.message}`, true);
    }
  }
  addEventListener('hashchange', importFromHash);

  $('copyLink').addEventListener('click', async () => {
    let link = '';
    try { link = await linkForLabel(); await navigator.clipboard.writeText(link); status(queue ? `Link copied. Opening it loads all ${queue.length} labels.` : 'Link copied. Opening it loads this exact label.'); }
    catch { status(link ? `Couldn’t copy automatically. Here’s the link: ${link}` : 'Couldn’t make a link for this label.', !link); }
  });

  // Send: the phone's share sheet, with the label's link.
  if (navigator.share) $('shareLink').hidden = false;
  $('shareLink').addEventListener('click', async () => {
    try {
      const link = await linkForLabel();
      await navigator.share({ title: queue ? `${queue.length} labels` : label.parts.map(partName).join(' · ') || 'Label', url: link });
    } catch (err) { if (err.name !== 'AbortError') status(`Couldn’t share: ${err.message}`, true); }
  });

  // Receive: another app shared a picture, text or a web address to this one (see sw.js).
  // A picture becomes a picture label; a web address a QR code (text if too long); text a text label.
  async function importShared() {
    if (!new URLSearchParams(location.search).has('shared') || !('caches' in window)) return;
    history.replaceState(null, '', location.pathname + location.hash);
    const c = await caches.open('shared');
    const [imgRes, textRes] = await Promise.all([c.match('./shared-image'), c.match('./shared-text')]);
    await Promise.all([c.delete('./shared-image'), c.delete('./shared-text')]);
    const t = textRes ? await textRes.json().catch(() => ({})) : {};
    const words = [t.title, t.text].filter(Boolean).join(' ').trim();
    const address = t.url || (words.match(/https?:\/\/\S+/) || [])[0] || '';
    // a link to this app opens that label
    if (address.startsWith(location.origin + location.pathname) && address.includes('#')) { location.hash = address.slice(address.indexOf('#')); return; }
    const parts = [];
    if (imgRes) {
      try {
        const blob = await imgRes.blob();
        const src = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
        parts.push(imagePart({ src: await rasterise(src) }));
      } catch { status('That picture could not be read.', true); }
    }
    if (address) {
      let fits = true;
      try { qr(address); } catch { fits = false; }
      parts.push(fits ? codePart({ kind: 'qr', data: address }) : textPart({ text: address }));
    } else if (words && !imgRes) parts.push(textPart({ text: words.slice(0, 200) }));
    if (!parts.length) return;
    setLabel({ ...labelDefaults, parts }, 'Made a label from what you shared. Check the preview, then press Print.');
  }

  // ---------- queue panel ----------
  const usesNumber = (l) => l.parts.some((p) => p.type === 'text' && /\{n\}/i.test(p.text || ''));
  // Work something out with another label in place of the one being edited.
  function withLabel(l, f) {
    const was = { label, layout, printNumber, printLine };
    label = l; printNumber = printLine = null;
    try { return f(); } finally { ({ label, layout, printNumber, printLine } = was); }
  }
  // what to call a label in messages: its words, or its other parts if it has none
  function labelName(l) {
    return withLabel(l, () => {
      const words = l.parts.filter((p) => p.type === 'text' && fillTokens(p.text).trim());
      return (words.length ? words : l.parts).map(partName).join(' ');
    });
  }
  const unprinted = () => queue.map((_, i) => i).filter((i) => !metaAt(i).printed);

  function openQueue(items) {
    setQueue(items, 0);
    undoLog.at = 0; // like a new label, one undo step
    showQueueItem(); commit();
    undoLog.at = 0;
    $('queueList').scrollTop = 0;
  }
  // put the current queue item in the editor
  function showQueueItem() {
    selectedId = label.parts[0]?.id ?? null;
    $('copies').value = metaAt(queueIndex).copies;
    wrap.scrollLeft = 0;
    syncLabelUI(); renderEditor(); redraw();
  }
  function goTo(i) {
    if (!queue[i]) return;
    queueIndex = i; label = JSON.parse(queue[i].json);
    undoLog.now = snapshot(); undoLog.at = 0; // moving about isn't an undo step
    showQueueItem(); saveCurrent();
    renderQueue();
    // keep it in view in the list, without moving the page
    const list = $('queueList'), row = list.children[i];
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
  }
  // Labels after this one that carry on its count keep doing so when its number changes.
  function setCounter(v) {
    let expected = label.counter + 1;
    const by = v - label.counter;
    label.counter = v;
    if (!queue || !by) return;
    forgetMoved();
    const q = queue.slice();
    for (let i = queueIndex + 1; i < q.length; i++) {
      const l = JSON.parse(q[i].json);
      if (l.counter !== expected) break;
      expected++; l.counter += by; q[i] = { ...q[i], json: JSON.stringify(l) };
    }
    queue = q;
  }
  const forgetMoved = () => queue.forEach((_, i) => { metaAt(i).moved = false; });
  // Move every label's number by the same amount.
  function shiftNumbers(by) {
    queue = queue.map((q) => { const l = JSON.parse(q.json); return { ...q, json: JSON.stringify({ ...l, counter: l.counter + by }) }; });
    label.counter += by;
    syncLabelUI(); commit();
  }
  function markPrinted(uid) {
    queueMeta.get(uid).printed = true;
    // once the whole queue is printed, its numbers move on, ready for the next set
    if (queue?.some((q) => q.uid === uid) && !unprinted().length) {
      if (!metaAt(0).moved && queue.some((q) => usesNumber(JSON.parse(q.json)))) {
        shiftNumbers(queue.length);
        queue.forEach((_, i) => { metaAt(i).moved = true; });
      }
    }
    saveCurrent(); renderQueue();
  }

  const paintedAs = new WeakMap(); // canvas -> what it shows
  function renderQueue() {
    $('queueBox').hidden = !queue;
    $('print').textContent = queue ? 'Print this one' : 'Print';
    if (!queue) return;
    const n = queue.length, left = unprinted().length, list = $('queueList');
    $('queueCount').textContent = `Label ${queueIndex + 1} of ${n}${left < n ? ` · ${n - left} printed` : ''}`;
    $('printAll').textContent = left && left < n ? `Print the other ${left}` : `Print all ${n}`;
    $('queueReset').hidden = !left || left === n;
    $('printFrom').hidden = queueIndex === 0;
    $('printFrom').textContent = `Print from label ${queueIndex + 1} on`;
    $('queuePrev').disabled = queueIndex === 0;
    $('queueNext').disabled = queueIndex === n - 1;
    while (list.children.length > n) list.lastChild.remove();
    while (list.children.length < n) {
      const li = document.createElement('li');
      li.innerHTML = `<button data-item="${list.children.length}"><span class="num">${list.children.length + 1}</span><canvas aria-hidden="true"></canvas><span class="done" aria-hidden="true">✓</span></button>`;
      list.append(li);
    }
    const look = `${assets} ${XR} ${today().toDateString()}`;
    queue.forEach((q, i) => {
      const b = list.children[i].firstChild, c = b.querySelector('canvas'), { printed } = metaAt(i);
      b.setAttribute('aria-current', String(i === queueIndex));
      b.classList.toggle('printed', printed);
      const was = paintedAs.get(c);
      if (was?.json !== q.json || was.look !== look) {
        const l = JSON.parse(q.json), bm = withLabel(l, renderBitmap);
        paint(c, bm, 1, 1);
        c.style.width = `${bm.width / XR}px`;
        c.dataset.name = labelName(l);
        paintedAs.set(c, { json: q.json, look });
      }
      b.setAttribute('aria-label', `Label ${i + 1}: ${c.dataset.name}${printed ? ', printed' : ''}`);
    });
  }
  $('queueList').addEventListener('click', (e) => { const b = e.target.closest('[data-item]'); if (b) goTo(+b.dataset.item); });
  $('queuePrev').addEventListener('click', () => goTo(queueIndex - 1));
  $('queueNext').addEventListener('click', () => goTo(queueIndex + 1));
  $('queueReset').addEventListener('click', () => { queue.forEach((_, i) => { metaAt(i).printed = false; }); goTo(0); status('Starting the queue again from label 1.'); });
  $('queueClose').addEventListener('click', () => { queue = null; undoLog.at = 0; commit(); undoLog.at = 0; status('Kept this label and closed the queue. Undo brings it back.'); });
  $('copies').addEventListener('input', () => { if (queue) { metaAt(queueIndex).copies = copiesNow(); saveCurrent(); } });

  // ---------- saved labels ----------
  function renderSaved() {
    $('saved').innerHTML = saved.length
      ? saved.map((s, i) => {
        const l = normalise(s);
        const name = l.parts.map(partName).join(' · ') || '(empty)';
        return `<div class="item"><span>${esc(name)}</span><button data-use="${i}">Use</button><button data-del="${i}" aria-label="Delete">Delete</button></div>`;
      }).join('')
      : '<p class="empty">Labels you save appear here, ready to reprint.</p>';
  }
  $('save').addEventListener('click', () => {
    saved.unshift(JSON.parse(JSON.stringify(label))); saved = saved.slice(0, 50);
    store('lt.saved', saved); renderSaved(); status('Saved.');
  });
  $('saved').addEventListener('click', (e) => {
    const u = e.target.closest('[data-use]'), d = e.target.closest('[data-del]');
    if (u) setLabel(normalise(saved[+u.dataset.use]), '');
    if (d) { saved.splice(+d.dataset.del, 1); store('lt.saved', saved); renderSaved(); }
  });

  // ---------- bluetooth ----------
  let device = null, tx = null, rx = null, waiter = null;
  const logEl = $('log');
  function log(msg) { logEl.textContent += `${new Date().toLocaleTimeString()}  ${msg}\n`; logEl.scrollTop = logEl.scrollHeight; }
  function status(msg, bad) { $('status').textContent = msg; $('status').style.color = bad ? '#ffb4ab' : ''; }
  function setConnected(on) {
    $('dot').classList.toggle('on', on);
    const label = on ? `Connected to ${device?.name || 'printer'}. Tap to disconnect.` : 'Connect printer';
    $('connect').setAttribute('aria-label', label); $('connect').title = label;
  }

  // What we know about the printer: from its Bluetooth broadcast where the browser exposes
  // it (watchAdvertisements, off by default in Chrome), otherwise from its reply to the last print.
  const printerState = { battery: null, low: false, empty: false, flat: false, cassette: null, charging: false, from: '' };
  const BARS = ['▁', '▃', '▅', '▇'];
  function showPrinterState() {
    const s = printerState, el = $('printerState'), bits = [];
    if (s.from === 'advert') {
      bits.push(s.flat ? 'Battery too low to print' : `Battery ${BARS.slice(0, (s.battery ?? 0) + 1).join('')}${s.low ? ' low' : ''}${s.charging ? ', charging' : ''}`);
      bits.push(s.cassette ? 'cassette in' : 'no cassette');
    } else if (s.from === 'reply') {
      if (s.flat) bits.push('Battery too low to print');
      else if (s.low) bits.push('Battery low');
      if (s.empty) bits.push('No cassette');
      if (!bits.length) bits.push('Printer OK at the last print');
    }
    el.hidden = !bits.length;
    el.textContent = bits.join(' · ');
    el.classList.toggle('bad', s.flat || s.empty || (s.from === 'advert' && !s.cassette));
  }
  function fromReply(code) {
    if (code === null || printerState.from === 'advert') return;
    Object.assign(printerState, { from: 'reply', low: code === 3, flat: code === 6, empty: code === 7 });
    showPrinterState();
  }
  // Broadcast layout (thermal-label notes, not yet checked on a real 200B): byte 1 bits 0-3 cassette
  // id (0 = none), byte 2 bit 2 too low, bit 3 low, bits 4-5 level 0-3, bit 6 charging.
  function fromAdvert(data) {
    if (!data || data.byteLength < 3) return;
    const b1 = data.getUint8(1), b2 = data.getUint8(2);
    Object.assign(printerState, { from: 'advert', cassette: b1 & 15, flat: !!(b2 & 4), low: !!(b2 & 8), battery: (b2 >> 4) & 3, charging: !!(b2 & 64) });
    showPrinterState();
  }
  async function watchPrinter() {
    if (!device?.watchAdvertisements) return;
    try {
      device.addEventListener('advertisementreceived', (e) => {
        for (const data of e.manufacturerData?.values() || []) { fromAdvert(data); break; }
      });
      await device.watchAdvertisements();
    } catch (err) { log(`No broadcast status: ${err.message}`); }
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
      watchPrinter();
      return true;
    } catch (err) {
      setConnected(false);
      if (err.name === 'NotFoundError') status('No printer chosen. Make sure the LetraTag is switched on, then try again.', true);
      else status(`Couldn’t connect: ${err.message}`, true);
      log(`Error: ${err.message}`);
      return false;
    }
  }

  const PRINTED = [0, 1, 3]; // replies that mean the label came out
  const copiesNow = () => Math.min(20, Math.max(1, parseInt($('copies').value, 10) || 1));
  // Keep the screen on while printing: a phone that goes to sleep pauses the run part way. The browser
  // drops the lock whenever the page is hidden, so ask again when it's back.
  let printing = false, awake = null;
  async function keepAwake() {
    if (!navigator.wakeLock) return;
    try {
      if (printing && document.visibilityState === 'visible' && (!awake || awake.released)) awake = await navigator.wakeLock.request('screen');
      if (!printing && awake) { const lock = awake; awake = null; await lock.release(); }
    } catch (err) { log(`Couldn’t keep the screen on: ${err.message}`); }
  }
  document.addEventListener('visibilitychange', keepAwake);

  // While something prints, the print buttons are off; during a run of several labels so is editing.
  function setPrinting(on, wholePage) {
    printing = on; keepAwake();
    for (const id of ['print', 'printBatch', 'printAll', 'printFrom']) $(id).disabled = on;
    if (wholePage) for (const el of [document.querySelector('main'), document.querySelector('.parts'), document.querySelector('.meta'), $('preview'), $('newLabel'), $('queueBox')]) el.inert = on;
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

  // Send one job and wait for the printer's reply code (null if it never answers).
  // `more` is true when another label follows straight on.
  async function printOne(bitmap, copies, more = false) {
    const job = forPrinter(bitmap, more || copies > 1 ? tapeGap : 0);
    const body = buildBody(job.bits, job.width, { copies });
    const reply = new Promise((r) => { waiter = r; setTimeout(() => { if (waiter === r) { waiter = null; r(null); } }, 20000); });
    await sendJob(body);
    const code = await reply;
    fromReply(code);
    return code;
  }

  // Pictures and fonts load in the background; wait for a label's before printing it.
  async function labelReady(l) {
    await Promise.all(l.parts.map((p) => {
      if (p.type === 'text') return Promise.race([document.fonts.load(fontString(p, 40), p.text || ' '), sleep(3000)]).catch(() => {});
      if (p.type !== 'image' || getImage(p.src)) return null;
      const im = images.get(p.src);
      return im && !im.complete ? new Promise((r) => { im.addEventListener('load', r); im.addEventListener('error', r); }) : null;
    }));
  }

  // Print several labels over one connection, stopping at the first problem. Each job is
  // { name, copies, show() to make it the label, done() once it's printed }. `before` is how many
  // of the `total` were already printed, for a queue that carries on part way.
  let running = null; // a promise while a run is going
  function printRun(jobs, { total = jobs.length, before = 0, moveOn = () => {}, restore }) {
    const run = async () => {
      setPrinting(true, true);
      let code = null, done = 0;
      try {
        for (const [i, job] of jobs.entries()) {
          await job.show();
          cache.clear(); draw();
          status(`Printing ${job.at} of ${total}: ${job.name}`);
          code = await printOne(lastBitmap, job.copies, i < jobs.length - 1);
          if (code !== null && !PRINTED.includes(code)) break;
          done++; job.done?.();
        }
        moveOn(done);
        if (code === null) status('Sent, but the printer didn’t confirm. Check the labels, and the Bluetooth log under Printer.');
        else if (done === jobs.length) status(`Printed ${done} label${done === 1 ? '' : 's'}.`);
        else status(`Stopped after ${before + done} of ${total}: ${STATUS_TEXT[code] || `code ${code}`}.`, true);
      } catch (err) {
        status(`Print failed: ${err.message}`, true); log(`Error: ${err.message}`);
      } finally {
        running = null;
        restore(); setPrinting(false, true);
      }
    };
    running = run();
    return running;
  }

  // Batch: one label per list line. {line} in a text part takes each line; without it the
  // first text part's whole text is replaced. {n} counts on across the batch.
  async function printBatch() {
    const lines = batchLines();
    if (!lines.length) { status('Add some lines to the list first.', true); return; }
    if (!tx && !(await connect())) return;
    const copies = copiesNow();
    const swap = !usesLine() && label.parts.find((p) => p.type === 'text');
    const original = swap ? swap.text : null;
    await printRun(lines.map((line, i) => ({
      name: line, copies, at: i + 1,
      show() { printLine = line; printNumber = label.counter + i; if (swap) swap.text = line; },
    })), {
      moveOn(done) { if (usesNumber(label)) setCounter(label.counter + done); },
      restore() {
        if (swap) swap.text = original;
        printLine = printNumber = null; cache.clear(); syncLabelUI(); renderEditor(); commit();
      },
    });
  }

  // Queue: every label not printed yet, or all of them again once they all are. With `from`, that
  // label and all after it, printed or not: the printer says "printed" even with no tape left, so
  // the marks can be wrong.
  async function printQueue(from) {
    if (!tx && !(await connect())) return;
    const total = queue.length;
    if (from !== undefined) {
      if (metaAt(from).moved) { shiftNumbers(-total); forgetMoved(); } // print the numbers they had
      for (let i = from; i < total; i++) metaAt(i).printed = false;
    } else if (!unprinted().length) queue.forEach((_, i) => { Object.assign(metaAt(i), { printed: false, moved: false }); });
    const todo = unprinted().filter((i) => i >= (from ?? 0));
    await printRun(todo.map((i) => ({
      name: labelName(JSON.parse(queue[i].json)), copies: metaAt(i).copies, at: i + 1,
      async show() { goTo(i); await labelReady(label); },
      done() { markPrinted(queue[i].uid); },
    })), {
      total, before: from ?? total - todo.length,
      restore() { cache.clear(); if (!unprinted().length) goTo(0); else { saveCurrent(); redraw(); } },
    });
  }

  async function print() {
    if (!tx && !(await connect())) return;
    const copies = copiesNow();
    // with {n} in the label each copy is its own job, numbered from the Number start. In a queue
    // the numbers belong to the labels, so copies of one share its number.
    const uid = queue?.[queueIndex].uid;
    const numbered = !queue && usesNumber(label);
    setPrinting(true);
    try {
      let code = null;
      if (numbered) {
        for (let i = 0; i < copies; i++) {
          printNumber = label.counter + i; cache.clear(); draw();
          status(`Printing ${i + 1} of ${copies}…`);
          code = await printOne(lastBitmap, 1, i < copies - 1);
          if (code !== null && !PRINTED.includes(code)) break;
        }
        printNumber = null; label.counter += copies; syncLabelUI(); cache.clear(); commit();
      } else {
        draw(); // dates are worked out now, at print time
        status('Printing…');
        code = await printOne(lastBitmap, copies);
        if (uid && (code === null || PRINTED.includes(code))) markPrinted(uid);
      }
      if (code === null) status('Sent, but the printer didn’t confirm. Check the label, and the Bluetooth log under Printer.');
      else status(`${STATUS_TEXT[code] || `Printer replied with code ${code}`}.`, !PRINTED.includes(code));
    } catch (err) {
      status(`Print failed: ${err.message}`, true); log(`Error: ${err.message}`);
    } finally { printNumber = null; setPrinting(false); }
  }

  $('connect').addEventListener('click', () => { if (device?.gatt?.connected) { device.gatt.disconnect(); } else connect(); });
  $('print').addEventListener('click', print);
  $('printBatch').addEventListener('click', printBatch);
  $('printAll').addEventListener('click', () => printQueue());
  $('printFrom').addEventListener('click', () => printQueue(queueIndex));
  $('batch').addEventListener('input', (e) => { label.batch = e.target.value; syncBatch(); renderChips(); commit(); });
  function syncBatch() {
    const n = batchLines().length;
    $('printBatch').textContent = n ? `Print ${n} label${n === 1 ? '' : 's'}` : 'Print the list';
    $('batchNote').textContent = usesLine() ? 'Each line goes where {line} is in your text.'
      : 'Each line replaces the first text part. Put {line} in a text part to use it somewhere else.';
  }

  $('tapeGap').value = tapeGap;
  $('tapeGap').addEventListener('input', (e) => { tapeGap = num(e.target.value, 0, 40, DEFAULT_TAPE_GAP); store('lt.tapeGap', tapeGap); });

  // ---------- fine detail ----------
  $('fine').checked = XR === 2;
  $('fine').addEventListener('change', (e) => {
    XR = e.target.checked ? 2 : 1;
    try { localStorage.setItem('lt.fine', XR === 2 ? '1' : '0'); } catch {}
    cache.clear(); redraw();
  });

  // ---------- updates ----------
  // A newer deploy installs a waiting service worker; offer a button that switches to it.
  // The label is saved on every change, so it comes back after the reload.
  function setupUpdates() {
    if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
    const bar = $('update');
    const offer = (w) => {
      bar.hidden = false;
      $('updateNow').onclick = () => { store('lt.current', label); $('updateNow').disabled = true; w.postMessage('update'); };
    };
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js').then((reg) => {
      if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
      });
      const check = () => reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      setInterval(check, 30 * 60 * 1000);
    }).catch(() => {});
  }

  // ---------- install banner ----------
  // Chrome fires beforeinstallprompt when the app can be installed and isn't yet.
  // "Not now" is remembered in this browser so the banner stays away.
  function setupInstall() {
    let dismissed = false;
    try { dismissed = localStorage.getItem('lt.installDismissed') === '1'; } catch {}
    const standalone = matchMedia('(display-mode: standalone)').matches;
    if (dismissed || standalone) return;
    let prompt = null;
    addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      prompt = e;
      $('install').hidden = false;
    });
    $('installNow').addEventListener('click', async () => {
      if (!prompt) return;
      prompt.prompt();
      const { outcome } = await prompt.userChoice.catch(() => ({}));
      prompt = null;
      $('install').hidden = true;
      if (outcome === 'dismissed') try { localStorage.setItem('lt.installDismissed', '1'); } catch {}
    });
    $('installNo').addEventListener('click', () => {
      $('install').hidden = true;
      try { localStorage.setItem('lt.installDismissed', '1'); } catch {}
    });
    addEventListener('appinstalled', () => { $('install').hidden = true; });
  }

  // ---------- boot ----------
  setupUpdates();
  setupInstall();

  $('infoBtn').addEventListener('click', () => {
    const open = $('about').hidden;
    $('about').hidden = !open;
    $('infoBtn').setAttribute('aria-expanded', String(open));
  });
  if (queue) $('copies').value = metaAt(queueIndex).copies;
  syncLabelUI(); renderEditor(); renderSaved(); checkSupport();
  setTape(tape);
  draw();
  remember(); // the label you had open is the first undo step, so a link or a share can be undone
  importFromHash();
  importShared();
  document.fonts.ready.then(assetLoaded, assetLoaded);
}
