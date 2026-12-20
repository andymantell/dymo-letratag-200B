---
name: letratag-label
description: Draw a label for Andy's LetraTag 200B label maker as an SVG and give a link that opens it in his Label studio app, ready to print.
---

# Draw a LetraTag label

The user wants a label printed on a LetraTag 200B (12 mm tape). You design it as a small SVG. Then you give them a link that opens it in their Label studio web app, where they press Print.

## Canvas

- Set `viewBox="0 0 W 30"`, where 1 unit is 1 printer dot (about 0.125 mm). The printable height is 30 dots, about 4 mm.
- W sets the length: 8 units is about 1 mm. Most labels are 120 to 480 units wide (15 to 60 mm). Size W to fit the content with about 2 units spare at each end, because the app adds its own end margins.
- Use pure black (`#000`) on a transparent background. Don't use greys, gradients, opacity or strokes thinner than 2 units. Anything lighter than mid-grey won't print.
- Keep every shape inside the viewBox.
- Text uses `<text>` with `font-family="sans-serif"` (or `serif` or `monospace`) and usually `font-weight="700"`. Use a font-size of 18 to 22 for one line, with the baseline at y of about 23. For two lines, use 12 to 13 each, with baselines at about 13 and 27. Estimate the text width as about 0.6 × font-size per character, and size W to match.
- Icons look best as simple bold silhouettes built from paths, rects and circles, at 22 to 28 units tall. Detail smaller than 2 units disappears.

## Making the link

The base URL is `https://andymantell.github.io/dymo-letratag-200B/`.

Always build the link by running this code, because it gives the shortest link and avoids encoding mistakes:

```python
import base64, gzip
svg = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 W 30">…</svg>'''
link = "https://andymantell.github.io/dymo-letratag-200B/#svgz=" + base64.urlsafe_b64encode(gzip.compress(svg.encode())).decode().rstrip("=")
print(link)
```

Only if code execution is unavailable, write the link as `…/#svg=` followed by the SVG percent-encoded by hand. Encode at least these characters: space `%20`, `<` `%3C`, `>` `%3E`, `"` `%22`, `#` `%23`, `&` `%26`, `%` `%25`, `=` `%3D`, `/` `%2F`, `:` `%3A`. Use `#000` for colours (`%23000`), or write `black` to avoid the `#`.

Optional extras can be added to the link: `&copies=N` and `&pad=MM` (the blank margin at each end, default 4 mm).

## Reply

1. Show the SVG so the user can see the design, as an SVG artifact or image if your interface renders one.
2. Give the link as a markdown link titled **Open in Label studio**.
3. Keep the reply short. If the user asks for changes, redraw and give a fresh link.

The app shows a dot-for-dot preview before anything prints, so the user can check it.
