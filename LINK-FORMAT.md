# Opening a label from a link

The app can load a label from its URL, so another tool (or a Claude chat) can design a label and hand it over with one tap.
The payload goes in the `#` fragment, so it is never sent to a server.

```
https://andymantell.github.io/dymo-letratag-200B/#key=value&key=value…
```

Every value must be URL-encoded. Any key can be left out. A link resets the label to the defaults first, then applies the keys it carries. **Copy link** in the app builds a link for the current label.

**Picture** (use at most one)

| Key | Value |
|---|---|
| `svgz` | An SVG, gzipped, then base64url. This gives the shortest links and is the best choice for drawings. |
| `svg64` | An SVG as UTF-8, then base64url. |
| `svg` | An SVG, URL-encoded. |
| `png` | A PNG, base64url. **Copy link** uses this for uploaded pictures. |

**Text and options**

| Key | Value | Default |
|---|---|---|
| `before` | Text before the picture. Use `%0A` for a new line, up to 3 lines. | none |
| `text` | Text after the picture, or the only text. Up to 3 lines. | none |
| `font` | `Inter`, `Hanken Grotesk`, `Roboto Condensed`, `Oswald`, `Archivo Black`, `Silkscreen`, `Space Mono`, `Libre Baskerville`, `Pacifico` or `Caveat`. The button labels also work (`pixel`, `mono`, `heavy`, `script` and so on). Case doesn't matter. | `Inter` |
| `align` | `left`, `center` (or `centre`), or `right` | `center` |
| `bold` | `1` or `0` | `1` |
| `italic` | `1` or `0` | `0` |
| `size` | Text size as a percentage of the full height, 40 to 100 | `100` |
| `spacing` | Letter spacing in dots, -2 to 8 | `0` |
| `pad` | Blank margin at each end in mm, 0 to 40 | `4` |
| `fixed` | Fixed label length in mm, where 0 means fit the content | `0` |
| `darkness` | Ink threshold from 20 to 80. Higher makes grey print black. | `50` |
| `invert` | `1` for white on black | `0` |
| `border` | `1` for a border | `0` |
| `dither` | `1` to dither the picture (for photos) | `0` |
| `copies` | 1 to 20 | `1` |

When the app opens the link, it loads the label, clears the fragment and shows the preview. Nothing prints until you press **Print**.

## Drawing rules

The print head has 32 dots, but only about 30 actually print. One dot is about 0.125 mm, so the printed height is about 4 mm.

- Use `viewBox="0 0 W 30"`, so that one unit is one dot. Each unit across is also one dot (about 0.125 mm), so `W = 240` gives a label about 30 mm long.
- Draw in black on a white or transparent background. Anything lighter than mid-grey is treated as white. Avoid gradients, thin hairlines under 2 units and grey fills.
- Keep everything inside the viewBox. Anything outside is cut off.
- `<text>` works with system fonts (`sans-serif`, `serif`, `monospace`). Web fonts and external images don't load, because the SVG is drawn as an image. Text about 18 to 22 units tall reads well on one line, and about 12 to 13 units on two lines.
- Scripts in the SVG never run.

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
