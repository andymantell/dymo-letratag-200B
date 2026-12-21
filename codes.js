// QR codes and Code 128 barcodes, as 1-bit module grids for the label.
//
// QR encoding: qrcode-generator by Kazuhiko Arase (MIT), vendor/qrcode.mjs.
// Code 128 bar patterns: from JsBarcode by Johan Lindell (MIT),
//   https://github.com/lindell/JsBarcode/blob/master/src/barcodes/CODE128/constants.js
import qrcode from './vendor/qrcode.mjs';

// The tape has 30 printable rows, so a QR code can be at most version 3 (29 modules).
export const QR_MAX_MODULES = 29;

/** Encode text as the smallest QR code (low error correction). Returns { size, dark(r, c) } or throws. */
export function qr(text) {
  for (let version = 1; version <= 3; version++) {
    const q = qrcode(version, 'L');
    try { q.addData(unescape(encodeURIComponent(text)), 'Byte'); q.make(); } catch { continue; } // UTF-8 bytes
    const size = q.getModuleCount();
    return { size, version, dark: (r, c) => q.isDark(r, c) };
  }
  throw new Error('Too long for a QR code on 12 mm tape');
}

// 107 symbols: 103 data, start A/B/C (103-105) and stop (106). 1 = bar, 0 = space, one module each.
const BARS = [11011001100, 11001101100, 11001100110, 10010011000, 10010001100, 10001001100, 10011001000, 10011000100, 10001100100, 11001001000, 11001000100, 11000100100, 10110011100, 10011011100, 10011001110, 10111001100, 10011101100, 10011100110, 11001110010, 11001011100, 11001001110, 11011100100, 11001110100, 11101101110, 11101001100, 11100101100, 11100100110, 11101100100, 11100110100, 11100110010, 11011011000, 11011000110, 11000110110, 10100011000, 10001011000, 10001000110, 10110001000, 10001101000, 10001100010, 11010001000, 11000101000, 11000100010, 10110111000, 10110001110, 10001101110, 10111011000, 10111000110, 10001110110, 11101110110, 11010001110, 11000101110, 11011101000, 11011100010, 11011101110, 11101011000, 11101000110, 11100010110, 11101101000, 11101100010, 11100011010, 11101111010, 11001000010, 11110001010, 10100110000, 10100001100, 10010110000, 10010000110, 10000101100, 10000100110, 10110010000, 10110000100, 10011010000, 10011000010, 10000110100, 10000110010, 11000010010, 11001010000, 11110111010, 11000010100, 10001111010, 10100111100, 10010111100, 10010011110, 10111100100, 10011110100, 10011110010, 11110100100, 11110010100, 11110010010, 11011011110, 11011110110, 11110110110, 10101111000, 10100011110, 10001011110, 10111101000, 10111100010, 11110101000, 11110100010, 10111011110, 10111101110, 11101011110, 11110101110, 11010000100, 11010010000, 11010011100, 1100011101011].map(String);

/** Encode printable ASCII as Code 128 (set B, or set C for even-length digits). Returns an array of 0/1 modules. */
export function code128(text) {
  if (!text) throw new Error('Type something to encode');
  if (!/^[\x20-\x7e]+$/.test(text)) throw new Error('Barcodes can only hold plain letters, digits and symbols');
  const digits = /^(\d\d)+$/.test(text);
  const codes = digits ? [105, ...text.match(/\d\d/g).map(Number)] : [104, ...[...text].map((ch) => ch.charCodeAt(0) - 32)];
  const check = codes.reduce((sum, c, i) => sum + c * (i || 1), 0) % 103;
  return [...codes, check, 106].map((c) => BARS[c]).join('').split('').map(Number);
}
