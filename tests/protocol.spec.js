import { test, expect } from '@playwright/test';
import { packColumns, buildBody, buildHeader, chunkBody, CHUNK_SIZE, HEAD_ROWS } from '../protocol.js';

test.describe('protocol', () => {
  test('packs pixels into the documented column layout', () => {
    const w = 2, bits = new Uint8Array(w * HEAD_ROWS);
    bits[0] = 1;                 // (0,0)  -> byte 3, bit 7
    bits[31 * w + 1] = 1;        // (1,31) -> byte 0, bit 0
    bits[9 * w + 1] = 1;         // (1,9)  -> byte 2, bit 6
    expect(Array.from(packColumns(bits, w))).toEqual([0, 0, 0, 0x80, 0x01, 0, 0x40, 0]);
  });

  test('header carries the body length and a checksum', () => {
    const h = buildHeader(0x1234);
    expect(Array.from(h.slice(0, 8))).toEqual([0xff, 0xf0, 0x12, 0x34, 0x34, 0x12, 0, 0]);
    expect(h[8]).toBe(Array.from(h.slice(0, 8)).reduce((a, b) => a + b, 0) & 0xff);
  });

  test('body has start, size, data, feed, status and end commands', () => {
    const body = Array.from(buildBody(new Uint8Array(3 * 32), 3));
    expect(body.slice(0, 6)).toEqual([0x1b, 0x73, 0x9a, 0x02, 0, 0]);
    expect(body.slice(6, 18)).toEqual([0x1b, 0x44, 0x81, 0x02, 3, 0, 0, 0, 32, 0, 0, 0]);
    expect(body.slice(-7)).toEqual([0x1b, 0x70, 0x30, 0x1b, 0x41, 0x1b, 0x51]);
    expect(body.length).toBe(6 + 12 + 12 + 7);
  });

  test('copies add ESC #', () => {
    const body = Array.from(buildBody(new Uint8Array(32), 1, { copies: 3 }));
    expect(body.slice(6, 9)).toEqual([0x1b, 0x23, 3]);
  });

  test('chunks are indexed, at most 240 data bytes, and the last ends 12 34', () => {
    expect(CHUNK_SIZE).toBe(240);
    const body = new Uint8Array(240 * 30 + 5).map((_, i) => i & 0xff);
    const chunks = chunkBody(body);
    expect(chunks).toHaveLength(31);
    chunks.forEach((c, i) => {
      expect(c[0]).toBe(i >= 27 ? i + 1 : i);
      expect(c.length - 1 - (i === chunks.length - 1 ? 2 : 0)).toBeLessThanOrEqual(240);
    });
    const last = chunks.at(-1);
    expect(Array.from(last.slice(-2))).toEqual([0x12, 0x34]);
    const joined = chunks.flatMap((c, i) => Array.from(c.slice(1, i === chunks.length - 1 ? -2 : undefined)));
    expect(joined).toEqual(Array.from(body));
  });
});
