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

A label is a row of parts, text or pictures, in any number and order. Put real words in **text parts** rather than `<text>` inside the SVG. The app sets them in proper fonts and sizes them to fill the height. Draw only the pictures as SVG.

Always build the link by running this code. It gives the shortest link and avoids encoding mistakes:

```python
import base64, gzip, json
def b64(b): return base64.urlsafe_b64encode(b).decode().rstrip("=")
def svgz(svg): return b64(gzip.compress(svg.encode()))

elf = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 30">…</svg>'''
label = {
    "parts": [
        {"text": "Merry", "font": "Oswald"},
        {"svgz": svgz(elf)},
        {"text": "Surf\nclub"},
    ],
    # optional: "border": True, "invert": True, "fixed": 60, "pad": 4, "gap": 2, "copies": 2
}
link = "https://andymantell.github.io/dymo-letratag-200B/#labelz=" + b64(gzip.compress(json.dumps(label).encode()))
print(link)
```

Text part options are `font` (Inter, Hanken Grotesk, Roboto Condensed, Oswald, Archivo Black, Silkscreen, Space Mono, Libre Baskerville, Pacifico or Caveat), `bold`, `italic`, `size` (40 to 100, percent of the height), `spacing`, `invert` (white on black for that part only) and `effect` (none, dotted, grey, stripes, diagonal, outline, shadow, block (3D), thinner, underline, frame, and the gradient fills fade, halftone, lines and speckle (set their direction with `dir`), mirror, flip (upside down)), `valign` (top, middle or bottom, for size under 100) and `rotate` (90 or 270: text turned to run across the tape, for small vertical words). Picture parts take `size`, `dither`, `invert`, `effect` and `valign`. Text can include `{date}`, `{date+3m}` (also d, w, y) `{n}` and `{line}`, which are filled in when the label prints; the whole-label `dates` option sets the date style. For a QR code or barcode use a code part, `{"qr": "https://…"}` (keep it under about 50 characters) or `{"barcode": "ABC-123"}`, instead of drawing one. The full reference is LINK-FORMAT.md in the repo.

## Several labels

Put them all in one link. Don't give one link per label.

- **Only the text changes:** one label with `"batch": ["line 1", "line 2"]`, and `{line}` in a text part.
- **Each label needs its own pictures or options:** `labels`, an array of whole labels. Options next to `labels`, such as `border` or `font`, apply to every label or text part that doesn't set its own.

```python
labels = {
    "border": True, "font": "Oswald",
    "labels": [
        {"parts": [{"svg": warning}, {"text": "DANGER: GRUMPY ELF INSIDE"}, {"svg": grumpy}]},
        {"parts": [{"svg": parking}, {"text": "ELF PARKING ONLY"}, {"svg": car}]},
    ],
}
link = "https://andymantell.github.io/dymo-letratag-200B/#labelz=" + b64(gzip.compress(json.dumps(labels).encode()))
```

Inside `labels`, use plain `svg` for pictures, not `svgz`: the whole link is compressed, so it comes out much shorter. Define each icon once in the code and reuse it.

A link for a big set can run to thousands of characters, and one wrong character breaks it. If it's longer than about 1,000 characters, don't type it into the reply. Have the code write a small HTML file containing `<a href="…">Open in Label studio</a>`, and give the user that file or page.

The user presses **Print all**. The app can't tell when the tape runs out. If it does, the user taps the first missing label and presses **Print from label … on**.

## If you can't run code

Only if code execution is unavailable, write `#label=` followed by the JSON percent-encoded by hand. Use `"svg": "<svg…>"` for pictures, with single quotes inside the SVG.

## Reply

1. Show the SVG so the user can see the design, as an SVG artifact or image if your interface renders one.
2. Give the link as a markdown link titled **Open in Label studio**, or as a small HTML page if it's long (see Several labels).
3. Keep the reply short. If the user asks for changes, redraw and give a fresh link.

The app shows a dot-for-dot preview before anything prints, so the user can check it.
