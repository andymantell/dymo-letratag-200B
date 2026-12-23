# Label studio for the LetraTag 200B

A replacement for the official LetraTag app. It runs in the browser and prints over Web Bluetooth, and it can be installed to your home screen as an app.

**Open it:** https://andymantell.github.io/dymo-letratag-200B/

## Features

- Build a label from any number of **text and picture parts**. Tap a part in the preview to edit it, drag it sideways to reorder, or use the part buttons.
- Each text part has its own font (ten to choose from), bold, italic, size, letter spacing and white-on-black option, and is sized to fill the tape height.
- Picture parts take uploads or drawings from links, with optional dithering for photos. Links can also hold **pixel art**, which prints dot for dot.
- A dot-for-dot preview of exactly what goes to the print head, fitted to the screen. Tick **Scroll long labels** to see long ones at full size and swipe along them
- Whole-label options: spacing, end margins, fixed length, darkness, white on black, border
- Saved labels, **Copy link** to share an exact label, and multiple copies
- Offers an **Install** banner in Chrome ("Not now" is remembered). Installs to the home screen, works offline, and shows an **Update** button when a new version is deployed. Your label is kept across the update.
- **Queues of different labels:** one link can hold a whole set, each with its own pictures. **Print all** prints them over one connection and carries on where it stopped if something goes wrong.
- Leaves a gap of blank tape between labels printed in one go (5 mm, set under Printer), and keeps the phone's screen on while printing.
- Opens labels from a link, so a Claude chat can design one and hand it over. See [LINK-FORMAT.md](LINK-FORMAT.md) and the Claude skill in [skills/letratag-label](skills/letratag-label/SKILL.md).
- Tells AI agents how to build those links: [llms.txt](llms.txt) is served next to the app, linked from the page head with `rel="alternate"`, and summarised in a "For AI assistants" panel on the page.

## Requirements

Chrome or Edge on Android, Windows, macOS, Linux or ChromeOS. Safari and every iPhone or iPad browser lack Web Bluetooth, so they can't print.

## Protocol

The printer's Bluetooth LE protocol is reverse engineered. This app follows the public notes from
[thermal-label](https://thermal-label.github.io/letratag/protocol/letratag-bt) and
[ysfchn/dymo-bluetooth](https://github.com/ysfchn/dymo-bluetooth). The encoder is in `protocol.js`.

Where the two sources disagree, the app follows thermal-label (`ESC D 0x81`, ending with `ESC p`), which prints correctly on a real 200B. Packets are 240 bytes. The spec allows 500, but Android Chrome silently drops writes that large and the print hangs.

The printer steps the tape in half-dot increments. Normal mode prints each column twice, which gives correct proportions. **Fine detail** (experimental, under Printer) renders twice as many columns instead, at the same label size. The head has 32 dots, but the top and bottom rows never print, so labels use the middle 30 rows, about 3.75 mm.

The Bluetooth log under Printer shows every byte that is sent and received.

## Development

The deploy workflow stamps `sw.js` with the commit id, so every deploy offers the Update button to installed copies. There's nothing to bump by hand.


It has no build step. Serve the folder over HTTP, for example with `python3 -m http.server`, and open `http://localhost:8000` in Chrome. Web Bluetooth works on localhost and HTTPS only.

### Tests

The tests use Playwright and run on every pull request and push to main (`.github/workflows/tests.yml`).

```sh
npm ci
npx playwright install chromium
npm test
```

They start a local server on port 4173 themselves. To use a Chrome you already have, set `CHROME_PATH=/path/to/chrome`.

- `protocol.spec.js`: byte layout of the print job (header, columns, chunks).
- `print.spec.js`: printing through a fake LetraTag that records every Bluetooth packet. It checks 240-byte chunks, the 30 printable rows, column doubling and fine detail, copies, and error replies.
- `render.spec.js`: decodes the printed bitmap to check text height, every effect, vertical position, invert layers and emoji.
- `pixels.spec.js`: pixel-art parts print dot for dot, including the example in the skill.
- `queue.spec.js`: queues of different labels, from loading a link to carrying on after a printer error.
- `editor.spec.js`, `drag.spec.js`, `links.spec.js`, `ui.spec.js`: the editor, dragging (mouse and touch), every link format with a Copy link round trip, and the page UI. The editor, drag and UI tests also run at phone size with touch.

New features come with tests.
