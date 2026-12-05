#!/usr/bin/env python3
"""
Kaszubski Radar – grafiki przeglądów (karuzela weekendowa, kalendarz miesiąca).

  python3 digest/render.py spec.json      # spec z pipeline/lib/digest.js; wypisuje JSON z listą PNG

Wygląd = zatwierdzony podgląd (paleta jak w rolkach: krem / granat / pomarańcz, logo radaru, DejaVu Serif + Sans).
Czcionki: DejaVu (w GitHub Actions: apt fonts-dejavu-core). Katalog można wskazać zmienną KR_FONT_DIR.
Skrypt niczego nie wymyśla – rysuje wyłącznie to, co dostanie w specyfikacji.
"""
from __future__ import annotations
import calendar, json, os, random, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageChops

HERE = os.path.dirname(os.path.abspath(__file__))
LOGO_PATH = os.path.join(HERE, '..', 'assets', 'logo-radar.png')

CREAM = (228, 215, 197)
NAVY = (1, 24, 94)
ORANGE = (253, 150, 11)
SLATE = (33, 50, 63)
WHITE = (250, 246, 236)

FONT_DIRS = [os.environ.get('KR_FONT_DIR', ''), '/usr/share/fonts/truetype/dejavu', '/usr/share/fonts/dejavu', '/usr/share/fonts/TTF']

def _find(name):
    for d in FONT_DIRS:
        if d and os.path.exists(os.path.join(d, name)):
            return os.path.join(d, name)
    raise SystemExit(f'Brak czcionki {name} (zainstaluj fonts-dejavu-core albo ustaw KR_FONT_DIR). Szukano w: {FONT_DIRS}')

_cache = {}
def font(name, size):
    k = (name, size)
    if k not in _cache:
        _cache[k] = ImageFont.truetype(_find(name), size)
    return _cache[k]

def serif(sz): return font('DejaVuSerif-Bold.ttf', sz)
def sansb(sz): return font('DejaVuSans-Bold.ttf', sz)
def sans(sz): return font('DejaVuSans.ttf', sz)

_dummy = ImageDraw.Draw(Image.new('RGB', (1, 1)))

def text_size(text, f):
    bb = _dummy.textbbox((0, 0), text, font=f)
    return bb[2] - bb[0], bb[3] - bb[1], bb

def wrap(text, f, max_w):
    if not text:
        return ['']
    lines, cur = [], ''
    for w in text.split():
        trial = (cur + ' ' + w).strip()
        if text_size(trial, f)[0] <= max_w or not cur:
            if text_size(trial, f)[0] > max_w and not cur:
                buf = ''
                for ch in w:
                    if text_size(buf + ch, f)[0] <= max_w or not buf:
                        buf += ch
                    else:
                        lines.append(buf); buf = ch
                cur = buf
            else:
                cur = trial
        else:
            lines.append(cur); cur = w
    if cur:
        lines.append(cur)
    return lines

def clamp_lines(lines, max_lines, f, max_w):
    """Bezpiecznik: więcej niż max_lines → ostatnia linia z wielokropkiem (nigdy nie wychodzi poza kartę)."""
    if len(lines) <= max_lines:
        return lines
    out = lines[:max_lines]
    last = out[-1]
    while last and text_size(last + '…', f)[0] > max_w:
        last = last[:-1]
    out[-1] = last.rstrip(' ,.;:–-') + '…'
    return out

def centered(d, text, y, f, fill, cx, max_w=None):
    lines = wrap(text, f, max_w) if max_w else [text]
    ytot = 0
    for line in lines:
        w, h, bb = text_size(line, f)
        d.text((cx - w / 2 - bb[0], y + ytot), line, font=f, fill=fill)
        ytot += h + 8
    return ytot

def paper(w, h, seed=1):
    img = Image.new('RGB', (w, h), CREAM)
    rng = random.Random(seed)
    noise = Image.new('RGB', (w, h))
    px = noise.load()
    for y in range(h):
        for x in range(w):
            v = 228 + rng.randint(-18, 12)
            px[x, y] = (v, v - 10, v - 24)
    noise = noise.filter(ImageFilter.GaussianBlur(0.6))
    return ImageChops.blend(img, noise, 0.18)

def circular_logo(d_px, ring=8):
    logo = Image.open(LOGO_PATH).convert('RGB')
    s = min(logo.size)
    l, t = (logo.width - s) // 2, (logo.height - s) // 2
    logo = logo.crop((l, t, l + s, t + s)).resize((d_px, d_px), Image.LANCZOS)
    m = Image.new('L', (d_px, d_px), 0)
    ImageDraw.Draw(m).ellipse((1, 1, d_px - 2, d_px - 2), fill=255)
    out = Image.new('RGBA', (d_px + ring * 2, d_px + ring * 2), (0, 0, 0, 0))
    ImageDraw.Draw(out).ellipse((0, 0, d_px + ring * 2 - 1, d_px + ring * 2 - 1), fill=NAVY + (255,))
    inner = Image.new('RGBA', (d_px, d_px), (0, 0, 0, 0))
    inner.paste(logo, (0, 0), m)
    out.paste(inner, (ring, ring), inner)
    return out

def frame(img, inset=36, width=4):
    d = ImageDraw.Draw(img)
    W, H = img.size
    x0, y0, x1, y1 = inset, inset, W - inset, H - inset
    d.rectangle((x0, y0, x1, y1), outline=NAVY, width=width)
    for x, y in ((x0, y0), (x1, y0), (x0, y1), (x1, y1)):
        d.ellipse((x - 6, y - 6, x + 6, y + 6), fill=ORANGE)

def footer(d, W, H, page=None, pages=None):
    f = sansb(28)
    w, h, bb = text_size('#kaszubskiradar', f)
    d.text(((W - w) / 2 - bb[0], H - 88), '#kaszubskiradar', font=f, fill=ORANGE)
    if page and pages and pages > 1:
        p = f'{page} / {pages}'
        fp = sans(24)
        pw, ph, pbb = text_size(p, fp)
        d.text((W - 80 - pw - pbb[0], H - 86), p, font=fp, fill=SLATE)

def header_bar(im, d, W, right_text):
    logo = circular_logo(88, ring=5)
    im.paste(logo, (72, 70), logo)
    d.text((72 + logo.width + 18, 92), 'KASZUBSKI RADAR', font=serif(28), fill=NAVY)
    fr = sans(24)
    w, h, bb = text_size(right_text, fr)
    d.text((W - 80 - w - bb[0], 98), right_text, font=fr, fill=SLATE)
    d.rectangle((72, 175, W - 72, 179), fill=ORANGE)

# ----------------------------------------------------------------- weekend
def weekend_cover(spec, pages, out_dir):
    c = spec['cover']
    W, H = 1080, 1350
    im = paper(W, H, seed=11)
    d = ImageDraw.Draw(im)
    frame(im)
    logo = circular_logo(300, ring=12)
    im.paste(logo, ((W - logo.width) // 2, 150), logo)
    y = 150 + logo.height + 48
    centered(d, 'KASZUBSKI RADAR', y, serif(36), NAVY, W // 2)
    y += 58
    d.rectangle((W // 2 - 70, y, W // 2 + 70, y + 5), fill=ORANGE)
    y += 36
    centered(d, c['line1'], y, serif(86), NAVY, W // 2)
    y += 102
    centered(d, c['line2'], y, serif(86), NAVY, W // 2)
    y += 118
    centered(d, c['date_label'], y, sansb(40), SLATE, W // 2)
    y += 70
    d.rectangle((W // 2 - 40, y, W // 2 + 40, y + 4), fill=ORANGE)
    y += 36
    for t in (c.get('teasers') or [])[:3]:
        lines = clamp_lines(wrap(t, sans(30), 860), 2, sans(30), 860)
        for line in lines:
            centered(d, line, y, sans(30), SLATE, W // 2)
            y += 42
        y += 6
    footer(d, W, H, 1, pages)
    p = os.path.join(out_dir, '01-okladka.png')
    im.save(p, 'PNG', optimize=True)
    return p

def layout_weekend(groups, W=1080, H=1350):
    """Dzieli grupy na strony. Strona = lista ('h', {heading, extra}) / ('i', item, col_w, title_lines, place_lines)."""
    y0, ymax = 200, H - 130
    title_f, meta_f, time_f = sansb(32), sans(24), sansb(28)
    pages, cur, y = [], [], y0
    for g in groups:
        whens = [it.get('when') for it in g['items'] if it.get('when')]
        col_w = max(max(text_size(w, time_f)[0] for w in whens) + 32, 130) if whens else 0
        started, need_heading = False, True
        for it in g['items']:
            tw = W - 88 - 80 - col_w
            tl = clamp_lines(wrap(it['title'], title_f, tw), 3, title_f, tw)
            pl = clamp_lines(wrap(it['place'], meta_f, tw), 2, meta_f, tw) if it.get('place') else []
            h = sum(text_size(l, title_f)[1] + 6 for l in tl) + sum(text_size(l, meta_f)[1] + 4 for l in pl)
            if it.get('note'):
                h += text_size(it['note'], meta_f)[1] + 4
            head_h = 50 if need_heading else 0
            if y + head_h + h + 20 > ymax and cur:
                pages.append(cur); cur, y = [], y0
                need_heading, head_h = True, 50
            if need_heading:
                cur.append(('h', {'heading': g['heading'] + (' (cd.)' if started else ''), 'extra': g.get('extra')}))
                started, need_heading = True, False
                y += 50
            cur.append(('i', it, col_w, tl, pl))
            y += h + 20
        y += 6
    if cur:
        pages.append(cur)
    return pages

def draw_weekend_page(spec, page, num, total, out_dir):
    W, H = 1080, 1350
    im = paper(W, H, seed=12 + num)
    d = ImageDraw.Draw(im)
    frame(im)
    header_bar(im, d, W, spec['header_right'])
    y = 200
    title_f, meta_f, time_f, day_f = sansb(32), sans(24), sansb(28), sansb(26)
    for row in page:
        if row[0] == 'h':
            g = row[1]
            d.rectangle((72, y, 84, y + 34), fill=NAVY if g.get('extra') else ORANGE)
            d.text((100, y + 2), g['heading'], font=day_f, fill=NAVY)
            y += 50
        else:
            _, it, col_w, tl, pl = row
            x, ty = 88, y
            if it.get('when'):
                tw_, th_, tbb = text_size(it['when'], time_f)
                d.text((x - tbb[0], ty + 3), it['when'], font=time_f, fill=ORANGE)
            tx = x + col_w
            for l in tl:
                d.text((tx, ty), l, font=title_f, fill=NAVY)
                ty += text_size(l, title_f)[1] + 6
            for l in pl:
                d.text((tx, ty), l, font=meta_f, fill=SLATE)
                ty += text_size(l, meta_f)[1] + 4
            if it.get('note'):
                d.text((tx, ty), it['note'], font=meta_f, fill=ORANGE)
                ty += text_size(it['note'], meta_f)[1] + 4
            y = ty + 16
    footer(d, W, H, num + 1, total)
    p = os.path.join(out_dir, f'{num + 1:02d}-lista.png')
    im.save(p, 'PNG', optimize=True)
    return p

def render_weekend(spec, out_dir):
    pages = layout_weekend([dict(g) for g in spec['groups']])
    total = 1 + len(pages)
    paths = [weekend_cover(spec, total, out_dir)]
    for i, pg in enumerate(pages):
        paths.append(draw_weekend_page(spec, pg, i + 1, total, out_dir))
    return paths

# ----------------------------------------------------------------- month
def month_header(im, d, W, spec):
    logo = circular_logo(120, ring=6)
    im.paste(logo, (72, 64), logo)
    d.text((72 + logo.width + 20, 88), 'KASZUBSKI RADAR', font=serif(28), fill=NAVY)
    d.rectangle((72, 200, W - 72, 204), fill=ORANGE)
    y = 226
    centered(d, spec['title1'], y, serif(74), NAVY, W // 2)
    y += 88
    centered(d, spec['title2'], y, serif(74), NAVY, W // 2)
    y += 92
    centered(d, str(spec['year']), y, sansb(34), SLATE, W // 2)
    y += 48
    if spec.get('subtitle'):
        centered(d, spec['subtitle'], y, sans(24), SLATE, W // 2)
    y += 64
    return y

def month_grid(d, W, y, spec):
    calendar.setfirstweekday(calendar.MONDAY)
    weeks = calendar.monthcalendar(spec['year'], spec['month'])
    grid_x, grid_w = 80, W - 160
    cell_w, cell_h = grid_w / 7, 62
    wf = sansb(20)
    for i, name in enumerate(['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd']):
        cx = grid_x + i * cell_w + cell_w / 2
        w, h, bb = text_size(name, wf)
        d.text((cx - w / 2 - bb[0], y), name, font=wf, fill=ORANGE if i >= 5 else SLATE)
    y += 36
    nf = sansb(26)
    hi, dots = set(spec.get('highlight_days') or []), set(spec.get('dot_days') or [])
    for wi, week in enumerate(weeks):
        for i, day in enumerate(week):
            if not day:
                continue
            cx, cy = grid_x + i * cell_w + cell_w / 2, y + wi * cell_h + cell_h / 2
            fill = SLATE
            if day in hi:
                d.ellipse((cx - 24, cy - 24, cx + 24, cy + 24), fill=NAVY); fill = WHITE
            elif day in dots:
                d.ellipse((cx - 24, cy - 24, cx + 24, cy + 24), outline=ORANGE, width=3); fill = NAVY
            w, h, bb = text_size(str(day), nf)
            d.text((cx - w / 2 - bb[0], cy - h / 2 - bb[1]), str(day), font=nf, fill=fill)
    y += len(weeks) * cell_h + 16
    lf = sans(20)
    d.ellipse((88, y, 110, y + 22), fill=NAVY)
    d.text((118, y + 1), 'na liście poniżej', font=lf, fill=SLATE)
    if dots - hi:
        d.ellipse((360, y, 382, y + 22), outline=ORANGE, width=3)
        d.text((392, y + 1), 'inne wydarzenia kaszubskie w bazie', font=lf, fill=SLATE)
    y += 48
    d.rectangle((72, y, W - 72, y + 3), fill=ORANGE)
    return y + 24

def month_rows_layout(items, y_start, ymax, W=1080, next_start=230):
    title_f, meta_f = sansb(27), sans(22)
    block_x = 230
    pages, cur, y = [], [], y_start
    for it in items:
        tl = clamp_lines(wrap(it['title'], title_f, W - block_x - 80), 3, title_f, W - block_x - 80)
        pl = clamp_lines(wrap(it['place'], meta_f, W - block_x - 80), 2, meta_f, W - block_x - 80) if it.get('place') else []
        h = 35 * len(tl) + (6 + 28 * len(pl) if pl else 0)
        h = max(h, 35) + 18
        if y + h > ymax and cur:
            pages.append(cur); cur, y = [], next_start
        cur.append((it, tl, pl, h))
        y += h
    if cur:
        pages.append(cur)
    return pages

def draw_rows(d, rows, y):
    title_f, meta_f, time_f, date_f = sansb(27), sans(22), sansb(22), sansb(24)
    for it, tl, pl, h in rows:
        d.text((80, y), f"{it['day']}.", font=date_f, fill=ORANGE)
        if it.get('time'):
            d.text((130, y + 2), it['time'], font=time_f, fill=NAVY)
        ty = y
        for l in tl:
            d.text((230, ty), l, font=title_f, fill=NAVY)
            ty += 35
        ty += 6 if pl else 0
        for l in pl:
            d.text((230, ty), l, font=meta_f, fill=SLATE)
            ty += 28
        y += h

def render_month(spec, out_dir):
    W, H = 1080, 1920
    # pierwszy slajd: nagłówek + siatka + wiersze; kolejne: nagłówek paska + wiersze
    y_after_grid = 226 + 88 + 92 + 48 + 64          # tytuł
    weeks = len(calendar.monthcalendar(spec['year'], spec['month']))
    y_after_grid += 36 + weeks * 62 + 16 + 48 + 24  # siatka + legenda + linia
    ymax = H - 130
    pages = month_rows_layout(spec['items'], y_after_grid, ymax)
    total = len(pages)
    paths = []
    for n, rows in enumerate(pages):
        im = paper(W, H, seed=21 + n)
        d = ImageDraw.Draw(im)
        frame(im)
        if n == 0:
            y = month_header(im, d, W, spec)
            y = month_grid(d, W, y, spec)
        else:
            header_bar(im, d, W, f"{spec['title1']} {spec['year']}")
            y = 230
        draw_rows(d, rows, y)
        footer(d, W, H, n + 1, total)
        p = os.path.join(out_dir, f"{n + 1:02d}-kalendarz.png" if n == 0 else f"{n + 1:02d}-lista.png")
        im.save(p, 'PNG', optimize=True)
        paths.append(p)
    return paths

def main():
    if len(sys.argv) != 2:
        raise SystemExit('Użycie: render.py spec.json')
    spec = json.load(open(sys.argv[1], encoding='utf-8'))
    out_dir = spec['out_dir']
    os.makedirs(out_dir, exist_ok=True)
    paths = render_weekend(spec['weekend'], out_dir) if spec['kind'] == 'weekend' else render_month(spec['month'], out_dir)
    print(json.dumps({'files': paths}, ensure_ascii=False))

if __name__ == '__main__':
    main()
