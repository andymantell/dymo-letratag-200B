// LetraTag 200B Bluetooth LE print protocol.
//
// Reverse engineered by others; this file follows:
//   https://thermal-label.github.io/letratag/protocol/letratag-bt
//   https://github.com/ysfchn/dymo-bluetooth
// The two sources disagree in places, so those choices are exposed as "variants".

export const SERVICE = 'be3dd650-2b3d-42f1-99c1-f0f749dd0678';
export const PRINT_REQUEST = 'be3dd651-2b3d-42f1-99c1-f0f749dd0678'; // write without response
export const PRINT_REPLY = 'be3dd652-2b3d-42f1-99c1-f0f749dd0678';   // notify

export const HEAD_ROWS = 32;
export const MAX_CHUNK = 500;
const MAGIC = [0x12, 0x34];

export const VARIANTS = {
  // thermal-label: ESC D bpp byte 0x81, ends with ESC p (cut) before status.
  a: { name: 'A (thermal-label)', bpp: 0x81, feed: [0x1b, 0x70, 0x30] },
  // ysfchn/dymo-bluetooth: ESC D bpp byte 0x01, ends with ESC E (form feed).
  b: { name: 'B (dymo-bluetooth)', bpp: 0x01, feed: [0x1b, 0x45] },
};

export const STATUS_TEXT = {
  0: 'Printed',
  1: 'Printed (or still printing)',
  2: 'Printer reported a failure',
  3: 'Printed, but the battery is low',
  4: 'Print was cancelled',
  5: 'Printer reported a failure',
  6: 'Battery too low to print',
  7: 'No label cassette inserted',
};

const le32 = (n) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

/**
 * Pack a 1-bit bitmap into the printer's column format.
 * bits: Uint8Array of width*32, row-major, 1 = black. Row 0 is the top row.
 * Each column is 4 bytes; pixel (x, y) lives in byte 3 - floor(y/8), bit 7 - (y % 8).
 */
export function packColumns(bits, width) {
  const out = new Uint8Array(width * 4);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < HEAD_ROWS; y++) {
      if (bits[y * width + x]) out[x * 4 + 3 - (y >> 3)] |= 0x80 >> (y & 7);
    }
  }
  return out;
}

export function buildBody(bits, width, { copies = 1, variant = 'a' } = {}) {
  const v = VARIANTS[variant] || VARIANTS.a;
  const parts = [
    [0x1b, 0x73, 0x9a, 0x02, 0x00, 0x00],               // ESC s: start job
  ];
  if (copies > 1) parts.push([0x1b, 0x23, copies & 0xff]); // ESC #: copies
  parts.push([0x1b, 0x44, v.bpp, 0x02, ...le32(width), ...le32(HEAD_ROWS)]); // ESC D
  parts.push(packColumns(bits, width));
  parts.push(v.feed);
  parts.push([0x1b, 0x41]);                             // ESC A: request status
  parts.push([0x1b, 0x51]);                             // ESC Q: end job
  const len = parts.reduce((n, p) => n + p.length, 0);
  const body = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { body.set(p, o); o += p.length; }
  return body;
}

export function buildHeader(bodyLength) {
  const h = [0xff, 0xf0, ...MAGIC, ...le32(bodyLength)];
  h.push(h.reduce((a, b) => a + b, 0) & 0xff);
  return new Uint8Array(h);
}

/** Split the body into indexed chunks; the last gets the 12 34 trailer. */
export function chunkBody(body, size = MAX_CHUNK) {
  const chunks = [];
  const count = Math.max(1, Math.ceil(body.length / size));
  for (let i = 0; i < count; i++) {
    const data = body.subarray(i * size, (i + 1) * size);
    const last = i === count - 1;
    const c = new Uint8Array(1 + data.length + (last ? 2 : 0));
    c[0] = (i >= 27 ? i + 1 : i) & 0xff; // index skip observed by thermal-label
    c.set(data, 1);
    if (last) c.set(MAGIC, 1 + data.length);
    chunks.push(c);
  }
  return chunks;
}

export const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join(' ');
