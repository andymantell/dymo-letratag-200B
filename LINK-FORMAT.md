# Opening a label from a link

The app can load a label from its URL, so another tool (or a Claude chat) can design a label and hand it over with one tap.
The payload goes in the `#` fragment, so it is never sent to a server.

A label is a row of **parts**, text or pictures, in any number and order, plus some whole-label options. A link carries the label as JSON in one of three forms:

| Key | Value |
|---|---|
| `labelz` | The JSON gzipped, then base64url. This gives the shortest links and is what **Copy link** makes. |
| `label64` | The JSON as UTF-8, then base64url. |
| `label` | The JSON, URL-encoded. |

```
https://andymantell.github.io/dymo-letratag-200B/#labelz=H4sI…
```

Opening a link replaces the current label. To load several different labels from one link, see [Printing a set of different labels](#printing-a-set-of-different-labels). Nothing prints until you press **Print**.

### Label JSON

```json
{
  "parts": [
    { "text": "Merry", "font": "Oswald" },
    { "svg": "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 60 30'>…</svg>" },
    { "text": "Surf\nclub", "italic": true }
  ],
  "border": true,
  "copies": 2
}
```

**Text part.** It must contain `text`. A `\n` starts a new line, up to 3 lines. Each text part is sized independently to fill the height.

| Key | Value | Default |
|---|---|---|
| `font` | `Inter`, `Hanken Grotesk`, `Roboto Condensed`, `Oswald`, `Archivo Black`, `Silkscreen`, `Space Mono`, `Libre Baskerville`, `Pacifico` or `Caveat`. The button labels also work (`pixel`, `mono`, `heavy`, `script` and so on). | `Inter` |
| `bold` | true or false | true |
| `italic` | true or false | false |
| `size` | Size as a percentage of the full height, 40 to 100 | 100 |
| `spacing` | Letter spacing in dots, -2 to 8 | 0 |
| `invert` | true for this part only in white on black | false |
| `effect` | One of none, dotted, grey, stripes, diagonal, outline, shadow, block (3D), thinner, underline, frame, and the gradient fills fade, halftone, lines and speckle (set their direction with `dir`), mirror, flip (upside down) | none |
| `valign` | Vertical position when `size` is under 100: top, middle or bottom | middle |
| `rotate` | Text only: 90 turns the text to read top to bottom across the tape, 270 bottom to top | 0 |
| `dir` | Gradient fade direction: a compass point (n, ne, e, se, s, sw, w, nw) or degrees (0 = up, 90 = right). The fill is darkest at the opposite end | e (90) |

**Picture part.** Give exactly one of `pixels` (pixel art, see [below](#pixel-art)), `svgz` (gzipped then base64url), `svg64` (base64url), `svg` (the SVG text) or `png` (base64url).

| Key | Value | Default |
|---|---|---|
| `size` | Height as a percentage of the full height, 40 to 100 | 100 |
| `dither` | true for photos. Ignored for `pixels` | false |
| `invert` | true for this part only in white on black | false |
| `effect` | One of none, dotted, grey, stripes, diagonal, outline, shadow, block (3D), thinner, underline, frame, and the gradient fills fade, halftone, lines and speckle (set their direction with `dir`), mirror, flip (upside down) | none |
| `valign` | Vertical position when `size` is under 100: top, middle or bottom | middle |
| `dir` | Gradient fade direction: a compass point (n, ne, e, se, s, sw, w, nw) or degrees (0 = up, 90 = right). The fill is darkest at the opposite end | e (90) |

**Whole label**

| Key | Value | Default |
|---|---|---|
| `gap` | Space between parts in mm | 2 |
| `pad` | Blank margin at each end in mm | 4 |
| `fixed` | Fixed length in mm, where 0 means fit the content | 0 |
| `align` | `left`, `center` or `right`, for where the content sits on a fixed-length label | `center` |
| `darkness` | Ink threshold from 20 to 80 | 50 |
| `invert` | true for white on black | false |
| `border` | true for a border | false |
| `copies` | 1 to 20 | 1 |

### Older flat links

Links from earlier versions still work. They use `#svgz=…&before=…&text=…`, plus the option keys above as flat `key=value` pairs. They give a label of text before the picture, then the picture, then text.

## Drawing rules

The print head has 32 dots, but only about 30 actually print. One dot is about 0.125 mm, so the printed height is about 4 mm.

- Use `viewBox="0 0 W 30"`, so that one unit is one dot. Each unit across is also one dot (about 0.125 mm), so `W = 240` gives a label about 30 mm long.
- Draw in black on a white or transparent background. Anything lighter than mid-grey is treated as white. Avoid gradients, thin hairlines under 2 units and grey fills.
- Keep everything inside the viewBox. Anything outside is cut off.
- `<text>` works with system fonts (`sans-serif`, `serif`, `monospace`). Web fonts and external images don't load, because the SVG is drawn as an image. Text about 18 to 22 units tall reads well on one line, and about 12 to 13 units on two lines.
- Scripts in the SVG never run.
- Draw faces, figures and anything with features under about 3 dots as [pixel art](#pixel-art) instead. An SVG is drawn smoothly and then cut to black or white at mid-grey, so small features can vanish or merge.

## Pixel art

```json
{ "parts": [{ "pixels": [".##.##.", "#######", "#######", ".#####.", "..###..", "...#..."] }, { "text": "Fragile" }] }
```

`pixels` has one string per row, top to bottom. `#` is a black dot and `.` (or a space) is a blank one.

- It takes up to 30 rows and 2,400 dots across. Short rows are filled out with blanks on the right.
- Each character prints as exactly one dot, whatever `darkness` is set to. Fewer than 30 rows are not stretched: they sit in the middle of the tape, or where `valign` puts them.
- `size` is a percentage of the picture's own height. Under 100 the picture is scaled down, which loses dots. So do the shadow, block, underline and frame effects if the picture is too tall to leave them room (3, 3, 5 and 8 rows).
- Other characters, or too many rows, stop the link loading, with a message saying what's wrong.

Drawing tips, a way to check the result and a worked example are in the [skill](skills/letratag-label/SKILL.md).

## Example

```js
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 30">
  <path d="M3 15 L15 4 L27 15 V27 H3 Z" fill="none" stroke="#000" stroke-width="2.5"/>
  <text x="36" y="23" font-family="sans-serif" font-weight="700" font-size="20">Front door</text>
</svg>`;
const link = 'https://andymantell.github.io/dymo-letratag-200B/#svg=' + encodeURIComponent(svg);
```

The same label as a gzipped link, in Python:

```python
import base64, gzip
link = "https://andymantell.github.io/dymo-letratag-200B/#svgz=" + base64.urlsafe_b64encode(gzip.compress(svg.encode())).decode().rstrip("=")
```

## Dates and numbers in text

Text parts can hold tokens that are filled in when the label is drawn and again when you press Print:

| Token | Meaning |
|---|---|
| `{date}` | Today |
| `{date+10d}`, `{date+2w}`, `{date+3m}`, `{date+1y}` | Days, weeks, months or years from today (a month after 31 Jan is the end of Feb) |
| `{n}` | A number. With copies above 1 each copy is printed with the next number |
| `{line}` | The current line of the batch list when printing a list |

Whole-label options: `dates` sets the style (`d mon y` = 21 Dec 2026, `d mon`, `dow d mon`, `dd/mm/yy`, `mon y`, `y-mm-dd`) and `number` sets the next number (default 1).

## QR codes and barcodes

A code part is `{"qr": "text or link"}` or `{"barcode": "text"}`, with optional `invert`.

- QR codes use one printer dot per module. The tape fits up to version 3 (29 × 29), which is about 50 characters with low error correction. Short links scan best.
- Barcodes are Code 128 (set B, or set C for an even number of digits) with 2 dots per module, at full height. They hold printable ASCII only.

## Printing a list

`batch` is a list of lines, as an array (`["Cumin", "Paprika"]`) or newline-separated text. **Print the list** prints one label per line. Each line goes where `{line}` is, or replaces the first text part's text if no part uses `{line}`. `{n}` counts on across the list.

## Printing a set of different labels

`labels` is an array of whole labels, each with the same keys as a single label (`parts`, `border`, `copies` and so on). Use it when each label needs its own pictures or options. When only the text changes, `batch` is shorter.

```json
{
  "border": true,
  "font": "Oswald",
  "labels": [
    { "parts": [{ "svg": "<svg …/>" }, { "text": "DANGER: GRUMPY ELF INSIDE" }, { "svg": "<svg …/>" }] },
    { "parts": [{ "svg": "<svg …/>" }, { "text": "ELF PARKING ONLY" }], "border": false },
    { "parts": [{ "text": "Elf no. {n}" }], "copies": 2 }
  ]
}
```

- It works in all three link forms. The labels load as a queue, with a preview of each. **Print all** prints them in order over one Bluetooth connection, and a run that stops carries on from the first label not printed yet. The printer doesn't report running out of tape, so in that case tap the first missing label and use **Print from label … on**.
- **Shared options.** Any whole-label option next to `labels` applies to every label that doesn't set its own. So do the text options `font`, `bold`, `italic`, `size`, `spacing`, `effect`, `dir`, `rotate` and `valign`, which apply to every text part that doesn't set its own. `invert` next to `labels` means the whole label, not each text part.
- **`{n}`** goes up by one for each label in the queue, whether or not that label shows it. It starts at the shared `number` (default 1). A label with its own `number` restarts the count from there. Copies of one label share its number.
- **Print all** ignores `batch`.
- **Keep the link short.** Inside `labelz`, give pictures as plain `svg`. The whole link is compressed, so repeated shapes cost almost nothing, but `svgz` pictures are already compressed and can't shrink again.
- If one label can't be read, nothing loads and the message says which one.
