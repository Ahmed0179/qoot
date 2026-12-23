"""Rebuilds Qoot's pixel logo files.

    pip install fonttools brotli uharfbuzz
    python3 tools/make_logo.py path/to/Handjet[wght].(ttf|woff2)

The wordmark is «قُوت» set in Handjet (a pixel font with Arabic, SIL OFL), with
its four dots in cat-eye pink. The app icon is a pixel cat drawn below.
Writes icons/logo.svg, icons/logo-light.svg, icons/icon.svg and js/brand.js,
and the PNG app icons and docs/logo-preview.png when rsvg-convert is installed.
"""
import io, json, pathlib, shutil, subprocess, sys, tempfile
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.recordingPen import DecomposingRecordingPen
import uharfbuzz as hb

ROOT = pathlib.Path(__file__).resolve().parents[1]
NIGHT, MOON, PINK, PLUM, CAT, EYE_HI = '#141322', '#eed6a7', '#de76ad', '#774f83', '#151627', '#f6d9e8'

# 16 x 16 cat head: '#' fur, 'o' eye, 'c' eye shine, 'p' nose
CAT_HEAD = """
................
.#............#.
.##..........##.
.###........###.
.####......####.
.##############.
################
################
###co######co###
###oo######oo###
################
#######pp#######
.##############.
..############..
....########....
................
""".strip('\n').split('\n')


def elements(font_path, text, wght=760):
    """Each Handjet glyph is built from square elements: return them as boxes."""
    f = TTFont(font_path)
    if 'fvar' in f:
        f = instancer.instantiateVariableFont(f, {'wght': wght})
    f.flavor = None
    buf = io.BytesIO(); f.save(buf)
    font = hb.Font(hb.Face(buf.getvalue()))
    b = hb.Buffer(); b.add_str(text); b.guess_segment_properties(); hb.shape(font, b)
    gs, order, x, out = f.getGlyphSet(), f.getGlyphOrder(), 0, []
    for info, pos in zip(b.glyph_infos, b.glyph_positions):
        pen = DecomposingRecordingPen(gs); gs[order[info.codepoint]].draw(pen)
        pts = []
        for op, args in pen.value:
            if op == 'moveTo': pts = [args[0]]
            elif op in ('lineTo', 'curveTo', 'qCurveTo'): pts.extend(args)
            elif op in ('closePath', 'endPath') and pts:
                xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
                out.append([min(xs) + x + pos.x_offset, min(ys) + pos.y_offset, max(xs) + x + pos.x_offset, max(ys) + pos.y_offset])
                pts = []
        x += pos.x_advance
    return out


def split_dots(E):
    """Group touching elements; the small groups are the letters' dots."""
    parent = list(range(len(E)))
    def find(i):
        while parent[i] != i: parent[i] = parent[parent[i]]; i = parent[i]
        return i
    for i in range(len(E)):
        for j in range(i + 1, len(E)):
            a, b = E[i], E[j]
            if a[0] <= b[2] + 1 and b[0] <= a[2] + 1 and a[1] <= b[3] + 1 and b[1] <= a[3] + 1:
                parent[find(i)] = find(j)
    groups = {}
    for i in range(len(E)): groups.setdefault(find(i), []).append(i)
    body, dots = [], []
    for idx in groups.values():
        (dots if len(idx) <= 6 else body).extend(E[i] for i in idx)
    return body, dots


def wordmark(font_path):
    E = elements(font_path, 'قوت')
    body, dots = split_dots(E)
    minx = min(e[0] for e in E); maxx = max(e[2] for e in E); miny = min(e[1] for e in E); maxy = max(e[3] for e in E)
    s = 1 / 48  # font units to drawing units
    # Pixel damma above qaf, separate from the two dots.
    rise = 48
    damma = 'M218 0H236V5H241V24H236V30H228V35H216V40H202V31H214V27H222V24H213V5H218ZM222 9V16H232V9Z'
    def path(boxes):
        seen = dict.fromkeys(f'M{(b[0] - minx) * s:.0f} {(maxy - b[3]) * s + rise:.0f}h{(b[2] - b[0]) * s:.0f}v{(b[3] - b[1]) * s:.0f}h-{(b[2] - b[0]) * s:.0f}z' for b in boxes)
        return ''.join(seen)  # glyphs repeat some elements; draw each once
    return {'w': round((maxx - minx) * s), 'h': round((maxy - miny) * s) + rise, 'body': path(body) + damma, 'dots': path(dots), 'ndots': len(dots) // 4}


def wm_svg(m, ink, pad=8):
    W, H = m['w'] + 2 * pad, m['h'] + 2 * pad
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" shape-rendering="crispEdges">'
            f'<g transform="translate({pad} {pad})"><path fill="{ink}" d="{m["body"]}"/><path fill="{PINK}" d="{m["dots"]}"/></g></svg>\n')


def icon_svg(cells=24, notch=True):
    """The cat head on plum, drawn on a pixel grid."""
    off = (cells - 16) // 2
    rects = []
    colors = {'#': CAT, 'o': PINK, 'c': EYE_HI, 'p': PINK}
    for y, row in enumerate(CAT_HEAD):
        x = 0
        while x < len(row):
            ch = row[x]
            if ch in colors:
                x2 = x
                while x2 < len(row) and row[x2] == ch: x2 += 1
                rects.append(f'<rect x="{x + off}" y="{y + off}" width="{x2 - x}" height="1" fill="{colors[ch]}"/>')
                x = x2
            else:
                x += 1
    stars = [(off - 2, off + 1), (cells - off + 1, off + 3)] if off >= 3 else []
    rects += [f'<rect x="{sx}" y="{sy}" width="1" height="1" fill="{MOON}"/>' for sx, sy in stars]
    n = cells
    shape = (f'<path fill="{PLUM}" d="M2 0h{n - 4}v1h1v1h1v{n - 4}h-1v1h-1v1h-{n - 4}v-1h-1v-1h-1v-{n - 4}h1v-1h1z"/>' if notch
             else f'<rect width="{n}" height="{n}" fill="{PLUM}"/>')
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n} {n}" shape-rendering="crispEdges">{shape}{"".join(rects)}</svg>\n'


def notched(x, y, w, h, fill, step=8):
    """A rectangle with stepped pixel corners, like the cards in the app."""
    s = step
    return (f'<path fill="{fill}" d="M{x + 2 * s} {y}h{w - 4 * s}v{s}h{s}v{s}h{s}v{h - 4 * s}h-{s}v{s}h-{s}v{s}'
            f'h-{w - 4 * s}v-{s}h-{s}v-{s}h-{s}v-{h - 4 * s}h{s}v-{s}h{s}z"/>')


def preview_svg(m):
    """docs/logo-preview.png: the wordmark on night and on moon, and the app icon."""
    def mark(x, y, w, ink):
        h = w * m['h'] / m['w']
        return (f'<svg x="{x}" y="{y - h / 2:.1f}" width="{w}" height="{h:.1f}" viewBox="0 0 {m["w"]} {m["h"]}">'
                f'<path fill="{ink}" d="{m["body"]}"/><path fill="{PINK}" d="{m["dots"]}"/></svg>')
    icon = icon_svg(24, notch=True).replace('<svg ', '<svg x="1200" y="170" width="220" height="220" ', 1)
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1500 560" width="1500" height="560" shape-rendering="crispEdges">'
            '<rect width="1500" height="560" fill="#0f0e1b"/>'
            + notched(40, 40, 600, 480, '#1d1f33') + mark(110, 280, 460, MOON)
            + notched(670, 40, 460, 480, MOON) + mark(730, 280, 340, NIGHT)
            + notched(1160, 40, 300, 480, '#282b44') + icon + '</svg>\n')


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    m = wordmark(sys.argv[1])
    icons = ROOT / 'icons'
    (icons / 'logo.svg').write_text(wm_svg(m, NIGHT))
    (icons / 'logo-light.svg').write_text(wm_svg(m, MOON))
    (icons / 'icon.svg').write_text(icon_svg(24, notch=True))
    brand = {"vb": f"0 0 {m['w']} {m['h']}", "body": m["body"], "dots": m["dots"]}
    (ROOT / 'js' / 'brand.js').write_text(
        '/*! Qoot wordmark: «قُوت» in Handjet (pixel font, SIL OFL) with cat-eye pink dots.\n'
        '    Generated by tools/make_logo.py. */\n'
        f'window.QOOT_WORDMARK = {json.dumps(brand)};\n', encoding='utf-8')
    if shutil.which('rsvg-convert'):
        with tempfile.TemporaryDirectory() as tmp:
            sq = pathlib.Path(tmp) / 'sq.svg'; sq.write_text(icon_svg(24, notch=False))
            mask = pathlib.Path(tmp) / 'mask.svg'; mask.write_text(icon_svg(28, notch=False))
            for src, size, name in [(sq, 192, 'icon-192.png'), (sq, 512, 'icon-512.png'), (sq, 180, 'apple-touch-icon.png'), (mask, 512, 'icon-maskable-512.png')]:
                subprocess.run(['rsvg-convert', '-w', str(size), '-h', str(size), str(src), '-o', str(icons / name)], check=True)
            pv = pathlib.Path(tmp) / 'preview.svg'; pv.write_text(preview_svg(m))
            (ROOT / 'docs').mkdir(exist_ok=True)
            subprocess.run(['rsvg-convert', str(pv), '-o', str(ROOT / 'docs' / 'logo-preview.png')], check=True)
        print('PNG icons and docs/logo-preview.png rendered')
    else:
        print('rsvg-convert not found: PNG icons were not updated')
    print(f'{m["ndots"]} pink dots; wordmark {m["w"]}x{m["h"]}')
