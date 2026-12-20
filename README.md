# Label studio for the LetraTag 200B

A replacement for the official LetraTag app. It runs in the browser and prints over Web Bluetooth, and it can be installed to your home screen as an app.

**Open it:** https://andymantell.github.io/dymo-letratag-200B/

## Features

- Text before and after a picture, each up to three lines, with ten fonts, bold, italic, alignment, letter spacing and size
- A dot-for-dot preview of exactly what goes to the print head
- Pictures and logos, with optional dithering for photos. The current picture is shown with a Remove button
- A New label button that clears the content
- White-on-black and border options, fixed length and end margins
- Saved labels for quick reprints
- Multiple copies
- Works offline once installed
- **Copy link** shares the exact label, and any link can carry every option. Labels open from a link, so a Claude chat can draw a label and hand it over. See [LINK-FORMAT.md](LINK-FORMAT.md) and the Claude skill in [skills/letratag-label](skills/letratag-label/SKILL.md)

## Requirements

Chrome or Edge on Android, Windows, macOS, Linux or ChromeOS. Safari and every iPhone or iPad browser lack Web Bluetooth, so they can't print.

## Protocol

The printer's Bluetooth LE protocol is reverse engineered. This app follows the public notes from
[thermal-label](https://thermal-label.github.io/letratag/protocol/letratag-bt) and
[ysfchn/dymo-bluetooth](https://github.com/ysfchn/dymo-bluetooth). The encoder is in `protocol.js`.

Where the two sources disagree, the app follows thermal-label (`ESC D 0x81`, ending with `ESC p`), which prints correctly on a real 200B. Packets are 240 bytes. The spec allows 500, but Android Chrome silently drops writes that large and the print hangs.

Each column is printed twice (2× horizontal stretch), which gives correct proportions. The head has 32 dots, but the top and bottom rows never print, so labels use the middle 30 rows, about 3.75 mm.

The Bluetooth log under Printer shows every byte that is sent and received.

## Development

It has no build step. Serve the folder over HTTP, for example with `python3 -m http.server`, and open `http://localhost:8000` in Chrome. Web Bluetooth works on localhost and HTTPS only.
