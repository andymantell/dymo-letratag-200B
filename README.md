# Label studio for the LetraTag 200B

A replacement for the official LetraTag app. It runs in the browser and prints over Web Bluetooth, and it can be installed to your home screen as an app.

**Open it:** https://andymantell.github.io/dymo-letratag-200B/

## Features

- Up to three lines of text, ten fonts, bold, italic, alignment, letter spacing and size
- A dot-for-dot preview of exactly what goes to the print head
- Pictures and logos, with optional dithering for photos
- White-on-black and border options, fixed length and end margins
- Saved labels for quick reprints
- Multiple copies
- Works offline once installed
- Opens labels from a link, so a Claude chat can draw a label and hand it over. See [LINK-FORMAT.md](LINK-FORMAT.md) and the Claude skill in [skills/letratag-label](skills/letratag-label/SKILL.md)

## Requirements

Chrome or Edge on Android, Windows, macOS, Linux or ChromeOS. Safari and every iPhone or iPad browser lack Web Bluetooth, so they can't print.

## Protocol

The printer's Bluetooth LE protocol is reverse engineered. This app follows the public notes from
[thermal-label](https://thermal-label.github.io/letratag/protocol/letratag-bt) and
[ysfchn/dymo-bluetooth](https://github.com/ysfchn/dymo-bluetooth). The encoder is in `protocol.js`.

The two sources disagree on some details, so **Printer settings** in the app has these controls:

- **Protocol variant.** A sends `ESC D 0x81` and ends with `ESC p`. B sends `ESC D 0x01` and ends with `ESC E`.
- **Horizontal stretch.** Each column is repeated, because a 1× label reportedly prints too narrow.
- **Packet size.** Auto uses 240 bytes, which works on a real 200B from Android Chrome. 500-byte packets are dropped silently and the print hangs.
- **Rotate 180°.** Use it if text comes out upside down.

The Bluetooth log under Printer settings shows every byte that is sent and received.

## Development

It has no build step. Serve the folder over HTTP, for example with `python3 -m http.server`, and open `http://localhost:8000` in Chrome. Web Bluetooth works on localhost and HTTPS only.
