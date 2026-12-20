# Opening a label from a link

The app can load a label from its URL, so another tool (or a Claude chat) can design a label and hand it over with one tap.
The payload goes in the `#` fragment, so it is never sent to a server.

```
https://andymantell.github.io/dymo-letratag-200B/#svg=<data>[&before=<text>][&text=<text>][&copies=<n>][&pad=<mm>]
```

| Key | Value |
|---|---|
| `svg` | The SVG, URL-encoded (`encodeURIComponent`). |
| `svg64` | The SVG as UTF-8, then base64url, with or without padding. |
| `svgz` | The SVG gzipped, then base64url. This gives the shortest links. |
| `before` | Optional. URL-encoded text placed before the picture. |
| `text` | Optional. URL-encoded text placed after the picture. |
| `copies` | Optional. A number of copies from 1 to 20. |
| `pad` | Optional. The blank margin at each end in mm. The default is 4. |

Use only one of `svg`, `svg64` or `svgz`. Encode every value, because `&` and `#` inside the SVG would break the link otherwise.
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
