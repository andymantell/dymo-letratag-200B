---
name: letratag-label
description: Draw a label for Andy's LetraTag 200B label maker as an SVG and give a link that opens it in his Label studio app, ready to print.
---

# Draw a LetraTag label

The user wants a label printed on a LetraTag 200B (12 mm tape). You design it from text and small black-and-white pictures. Then you give them a link that opens it in their Label studio web app, where they press Print.

## Canvas

- Set `viewBox="0 0 W 30"`, where 1 unit is 1 printer dot (about 0.125 mm). The printable height is 30 dots, about 4 mm.
- W sets the length: 8 units is about 1 mm. Most labels are 120 to 480 units wide (15 to 60 mm). Size W to fit the content with about 2 units spare at each end, because the app adds its own end margins.
- Use pure black (`#000`) on a transparent background. Don't use greys, gradients, opacity or strokes thinner than 2 units. Anything lighter than mid-grey won't print.
- Keep every shape inside the viewBox.
- Text uses `<text>` with `font-family="sans-serif"` (or `serif` or `monospace`) and usually `font-weight="700"`. Use a font-size of 18 to 22 for one line, with the baseline at y of about 23. For two lines, use 12 to 13 each, with baselines at about 13 and 27. Estimate the text width as about 0.6 × font-size per character, and size W to match.
- Simple icons (an arrow, a heart, a house) look best as bold silhouettes built from paths, rects and circles, at 22 to 28 units tall. Detail smaller than 2 units disappears. For anything more detailed, use pixel art.

## Detailed pictures: pixel art

Draw **faces, figures, animals and anything with small features** as pixel art, not as smooth SVG shapes. The app turns an SVG into 30 rows of black or white dots. A feature only 1 to 3 dots across, like an eye, an ear tip or a mouth, lands on whichever dots it happens to cover, so it can vanish or turn into a blob. Use smooth SVG only for large, simple shapes.

A pixel-art part is `{"pixels": [...]}`: one string per row, top to bottom, with `#` for a black dot and `.` for a blank one. Use up to 30 rows, all the same length. Every dot prints exactly where you put it, and fewer than 30 rows are centred on the tape at the same scale.

- **Start with the silhouette.** Block in the big shapes first and check they read as the subject with no detail inside. Then add the few features that identify it, and leave out the rest.
- **Exaggerate.** Spend the 30 rows on what matters. For a character, a head and hat that fill the height read far better than a tiny full-length figure. Make eyes, ears and props bigger than life.
- **Use white as a colour.** Give a face a white fill and a 1-dot black outline, with solid black features: 2 × 2 eyes, a 1-dot nose, a 1-dot smile. A solid black face loses every feature.
- **Alternate black and white areas.** Solid black parts (ears, hats) only stand out against white. Where two black shapes meet or overlap, put a 1-dot white line between them. Where two white areas meet, use a black one.
- **Leave gaps.** Keep 2 or 3 blank dots between separate objects, such as a wand and its spell, or they read as one shape. Inside one object a 1-dot gap is enough.
- **Keep outlines an even 1 dot.** On curves and diagonals the dots should touch only at their corners. An extra dot that makes an L-shaped step (a "double") looks like a lump. Use one on purpose for a sharp corner, or make the whole line 2 dots thick if it should be bold, like a wand.
- **Step slopes and curves evenly.** A straight slope repeats one run length (2, 2, 2, not 2, 1, 3). A curve's runs change gradually (5, 3, 2, 1, 1, 2, 3, 5). Uneven runs look jagged. There are no greys to smooth them with.
- **Make every dot count.** Remove stray single dots that aren't an eye, a nose or a sparkle, because they look like dirt on a label. Mirror a front-facing face exactly.
- **Go easy on dither.** Checkerboard or evenly spaced dots can suggest grey in an area of about 6 × 6 dots or more. Never use it on faces, outlines or small parts. Stripes or solid black usually read better.
- **Don't scale pixel art.** Redraw it at the size you need. Shrinking drops dots, and so do `size` under 100 and the shadow, block, underline and frame effects on a full-height picture.

### Check it at real size before giving the link

Look at every picture as it will print, scaled up with hard edges:

```python
import io
from PIL import Image

def check(picture, path="check.png"):
    """picture: a list of pixel rows, or SVG text"""
    if isinstance(picture, str):
        import cairosvg
        png = cairosvg.svg2png(bytestring=picture.encode(), output_height=30, background_color="white")
        im = Image.open(io.BytesIO(png)).convert("L").point(lambda p: 255 if p > 128 else 0)
    else:
        assert len(picture) <= 30 and len({len(r) for r in picture}) == 1, "at most 30 rows, all the same length"
        im = Image.new("L", (len(picture[0]), len(picture)), 255)
        for y, row in enumerate(picture):
            for x, c in enumerate(row):
                if c == "#": im.putpixel((x, y), 0)
    im.resize((im.width * 8, im.height * 8), Image.NEAREST).save(path)
```

Open the image and look at it. Can you tell what it is without being told? Do any parts merge, vanish or look like dirt? If so, redraw that part rather than making it bigger or thicker.

### Worked example

An elf wizard casting a spell. The face needs pixel art. The bolt and stars are big, simple shapes, so smooth SVG is fine. They are separate parts, so the app leaves a clear gap between the wand and the spell.

```python
ELF = """
..........######.....................
.......###########...................
.....##############..................
.....###############.................
.####...#############................
#....#..#############................
#....#.###############...............
#....#.###############...............
.####.#################..............
......#################..............
.....###################............#
....#...................#..........##
....#...................#..........##
.....###################..........##.
#######...............#######.....##.
.######...##.....##...######.....##..
..#####...##.....##...#####......##..
...####.......#.......####......##...
....###.......#.......###.......##...
......#...#.......#...#........##....
......#....#.....#....#........##....
.......#....#####....#.......###.....
........#...........#.......#...#....
.........###########........#...#....
.............................###.....
.....#.....#.....#.....#..###........
.....##...###...###...##.#####.......
.....###.#####.#####.#########.......
.....########################........
.....#######################.........
""".split()
SPELL = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 46 30"><path d="M3 18 L13 8 L18 19 L28 8 L33 19 L43 9" fill="none" stroke="#000" stroke-width="3"/><path d="M9 21 l1.5 3 3 1.5 -3 1.5 -1.5 3 -1.5 -3 -3 -1.5 3 -1.5z M37 20 l1.5 3 3 1.5 -3 1.5 -1.5 3 -1.5 -3 -3 -1.5 3 -1.5z M21 0 l1.5 3 3 1.5 -3 1.5 -1.5 3 -1.5 -3 -3 -1.5 3 -1.5z"/></svg>'''
label = {"parts": [{"pixels": ELF}, {"svg": SPELL}, {"text": "EXJELLIARMUS!"}]}
```

## Making the link

A label is a row of parts, text or pictures, in any number and order. Put real words in **text parts** rather than `<text>` inside the SVG. The app sets them in proper fonts and sizes them to fill the height. Draw simple pictures as SVG and detailed ones as `pixels`.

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

Text part options are `font` (Inter, Hanken Grotesk, Roboto Condensed, Oswald, Archivo Black, Silkscreen, Space Mono, Libre Baskerville, Pacifico or Caveat), `bold`, `italic`, `size` (40 to 100, percent of the height), `spacing`, `invert` (white on black for that part only) and `effect` (none, dotted, grey, stripes, diagonal, outline, shadow, block (3D), thinner, underline, frame, and the gradient fills fade, halftone, lines and speckle (set their direction with `dir`), mirror, flip (upside down)), `valign` (top, middle or bottom, for size under 100) and `rotate` (90 or 270: text turned to run across the tape, for small vertical words). Picture parts (`svgz`, `svg` or `pixels`) take `size`, `dither`, `invert`, `effect` and `valign`. Text can include `{date}`, `{date+3m}` (also d, w, y) `{n}` and `{line}`, which are filled in when the label prints; the whole-label `dates` option sets the date style. For a QR code or barcode use a code part, `{"qr": "https://…"}` (keep it under about 50 characters) or `{"barcode": "ABC-123"}`, instead of drawing one. The full reference is LINK-FORMAT.md in the repo.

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

1. Show the picture so the user can see the design, as an image or SVG artifact if your interface renders one.
2. Give the link as a markdown link titled **Open in Label studio**, or as a small HTML page if it's long (see Several labels).
3. Keep the reply short. If the user asks for changes, redraw and give a fresh link.

The app shows a dot-for-dot preview before anything prints, so the user can check it.
