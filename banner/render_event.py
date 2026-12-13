#!/usr/bin/env python3
"""KASZUBSKI RADAR – grafika wydarzenia (feed 1080x1350, opcjonalnie relacja 1080x1920).
Styl karty „Słowo kaszubskie”: beżowe tło, granatowa ramka, logo radaru, pomarańczowe akcenty, DejaVu Serif.
Tylko fakty z bazy: tytuł zawsze; brakujące pola (godzina, miejsce, bilety, organizator) są pomijane;
„Informacja o biletach u organizatora” = brak bloku BILETY.

Użycie (wywoływane z pipeline/lib/publish.js):
  python3 banner/render_event.py --event ev.json --out plik.png --kind main|reminder|reminder_early [--days-left N] [--format 1080x1350]
  (--event -  czyta JSON ze stdin)
Wypisuje JSON z wynikiem na stdout; kod wyjścia != 0 przy błędzie.
"""
from __future__ import annotations
import argparse, datetime, json, os, random, re, sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont  # noqa: E402

# ---------- styl Radaru (te same kolory, fonty, logo i ramka co w podglądach przeglądu/kalendarza) ----------
HERE = os.path.dirname(os.path.abspath(__file__))
LOGO_PATH = os.path.join(HERE, '..', 'assets', 'logo-radar.png')
CREAM = (228, 215, 197)
NAVY = (1, 24, 94)
ORANGE = (253, 150, 11)
SLATE = (33, 50, 63)
SERIF = os.environ.get('KR_FONT_SERIF', '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf')
SANS_B = os.environ.get('KR_FONT_SANS_BOLD', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')
SANS = os.environ.get('KR_FONT_SANS', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')


def serif(sz): return ImageFont.truetype(SERIF, sz)
def sansb(sz): return ImageFont.truetype(SANS_B, sz)
def sans(sz): return ImageFont.truetype(SANS, sz)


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
    l = (logo.width - s) // 2
    t = (logo.height - s) // 2
    logo = logo.crop((l, t, l + s, t + s)).resize((d_px, d_px), Image.LANCZOS)
    m = Image.new('L', (d_px, d_px), 0)
    ImageDraw.Draw(m).ellipse((1, 1, d_px - 2, d_px - 2), fill=255)
    out = Image.new('RGBA', (d_px + ring * 2, d_px + ring * 2), (0, 0, 0, 0))
    ImageDraw.Draw(out).ellipse((0, 0, d_px + ring * 2 - 1, d_px + ring * 2 - 1), fill=NAVY + (255,))
    inner = Image.new('RGBA', (d_px, d_px), (0, 0, 0, 0))
    inner.paste(logo, (0, 0), m)
    out.paste(inner, (ring, ring), inner)
    return out


def frame(img, inset=36, width=4, accent=ORANGE):
    d = ImageDraw.Draw(img)
    W, H = img.size
    x0, y0, x1, y1 = inset, inset, W - inset, H - inset
    d.rectangle((x0, y0, x1, y1), outline=NAVY, width=width)
    r = 6
    for x, y in ((x0, y0), (x1, y0), (x0, y1), (x1, y1)):
        d.ellipse((x - r, y - r, x + r, y + r), fill=accent)
    return img


def contest_icon(d, cx, cy, r, colour):
    """Mała ikona konkursu: rozeta (gwiazdka z kółkiem) – bez motywu pucharu/nagrody."""
    import math
    pts = []
    for i in range(16):
        ang = -math.pi / 2 + i * math.pi / 8
        rr = r if i % 2 == 0 else r * 0.55
        pts.append((cx + rr * math.cos(ang), cy + rr * math.sin(ang)))
    d.polygon(pts, fill=colour)
    d.ellipse((cx - r * 0.30, cy - r * 0.30, cx + r * 0.30, cy + r * 0.30), fill=CREAM)


def footer(d, W, H, page=None, pages=None, label='#kaszubskiradar'):
    f = sansb(28)
    w = d.textlength(label, font=f)
    bb = d.textbbox((0, 0), label, font=f)
    d.text(((W - w) / 2 - bb[0], H - 88), label, font=f, fill=ORANGE)


DAYS = ['poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota', 'niedziela']
MONTHS = ['', 'stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia',
          'września', 'października', 'listopada', 'grudnia']
CAT_PL = {'muzyka': 'MUZYKA', 'literatura': 'LITERATURA', 'sztuka': 'SZTUKA', 'warsztaty': 'WARSZTATY',
          'nauka': 'NAUKA', 'festyny': 'FESTYN', 'sport': 'SPORT', 'rodzina': 'DLA RODZIN',
          'kulinaria': 'KULINARIA', 'inne': 'WYDARZENIE'}
NO_TICKET_INFO = 'informacja o biletach u organizatora'


def date_pl(iso):
    y, m, d = map(int, iso.split('-'))
    wd = DAYS[datetime.date(y, m, d).weekday()]
    return f'{wd}, {d} {MONTHS[m]} {y}'


def time_label(t):
    if not t:
        return None
    s = str(t).strip()[:5]
    return s if re.match(r'^\d\d:\d\d$', s) else None


def reminder_when(days_left):
    # jak urgencyPhrase w src/compose.js
    if days_left is None:
        return None
    if days_left <= 0:
        return 'DZIŚ'
    if days_left == 1:
        return 'JUTRO'
    if days_left >= 7:
        return 'ZA TYDZIEŃ'
    return f'ZA {days_left} DNI'


CONTEST_ACCENT = (15, 118, 110)   # KONKURSY (13.12.2026): własny kolor akcentu – ciemny morski turkus, odróżnia się od pomarańczu pozostałych kategorii


CONTEST_TITLE_RE = re.compile(r'\bkonkurs\w*|\bdyktand\w*|recytator\w*|recytatorsk\w*|\bturniej\w*|\bplebiscyt\w*|\bolimpiad\w*', re.I)
RESULTS_TITLE_RE = re.compile(r'wynik\w*|laureat\w*|rozstrzygni\w*|werdykt\w*|zwyci[eę]zc\w*|wr[eę]czeni\w*|podzi[eę]kowanie dla uczestnik', re.I)


def is_contest(ev):
    if str(ev.get('category') or '').strip().lower() == 'konkursy':
        return True
    # konkursy opublikowane przed wprowadzeniem kategorii (np. 74f097b6, 0bd02082) mają starą kategorię – przypomnienie i tak w stylu konkursu
    if str(ev.get('category') or '').strip().lower() == 'sport':
        return False
    t = str(ev.get('title') or '') + ' ' + str(ev.get('event_type') or '')
    return bool(CONTEST_TITLE_RE.search(t)) and not RESULTS_TITLE_RE.search(t)


def label_for(ev, kind, days_left):
    if kind != 'main':
        w = reminder_when(days_left)
        return 'PRZYPOMNIENIE' + (f'  ·  {w}' if w else '') + ('  ·  KONKURS' if is_contest(ev) else '')
    if is_contest(ev):
        return 'KONKURS' + ('  ·  KASZUBSKI' if (ev.get('kashubian_score') or 0) >= 2 else '')
    if (ev.get('kashubian_score') or 0) >= 2:
        return 'WYDARZENIE KASZUBSKIE'
    cat = (ev.get('category') or '').strip().lower()
    if cat and cat != 'kaszuby' and cat in CAT_PL:
        return f'{CAT_PL[cat]}  ·  NA POMORZU'
    return 'NA POMORZU'


def place_lines(ev):
    venue, town = (ev.get('venue') or '').strip(), (ev.get('town') or '').strip()
    out = []
    if venue:
        out.append(venue)
    if town:
        stem = town.lower()[:max(4, len(town) - 2)] if len(town) > 4 else town.lower()
        if not venue or stem not in venue.lower():
            out.append(town)
    return out


def tickets_line(ev):
    t = (ev.get('tickets_info') or '').strip()
    p = (ev.get('price_text') or '').strip()
    parts = []
    if t and t.lower() != NO_TICKET_INFO:
        parts.append(t)
    if p and p not in ('0',) and p.lower() not in (t.lower(), 'wolny') and p.lower() not in t.lower():
        parts.append(p)
    return ', '.join(parts) or None


def contest_deadline(ev):
    c = ev.get('contest') or ((ev.get('verification') or {}).get('contest') if isinstance(ev.get('verification'), dict) else None) or {}
    dl = str((c or {}).get('deadline') or '').strip()
    m = re.match(r'^(\d{4})-(\d{2})-(\d{2})$', dl)
    if m:
        y, mo, d = map(int, m.groups())
        return f'{d} {MONTHS[mo]} {y}'
    return dl or None


def organizer_line(ev):
    o = (ev.get('organizer') or '').strip()
    if not o:
        return None
    venue = (ev.get('venue') or '').lower()
    if o.lower() in venue or (venue and venue in o.lower()):
        return None   # nie powtarzamy tego samego miejsca
    return o


# ---------- pomiar i łamanie ----------
def width(d, text, f):
    return d.textlength(text, font=f)


def cap_h(d, f):
    return -d.textbbox((0, 0), 'HŁ', font=f, anchor='ls')[1]


def wrap(d, text, f, max_w):
    words = text.split()
    lines, cur = [], ''
    for w in words:
        t = (cur + ' ' + w).strip()
        if width(d, t, f) <= max_w or not cur:
            cur = t
        else:
            lines.append(cur); cur = w
    if cur:
        lines.append(cur)
    return lines


def fit_title(d, title, max_w, max_h, sizes, max_lines):
    for sz in sizes:
        f = serif(sz)
        lines = wrap(d, title, f, max_w)
        lh = int(sz * 1.18)
        if len(lines) <= max_lines and all(width(d, l, f) <= max_w for l in lines) and len(lines) * lh <= max_h:
            return f, lines, lh, sz
    f = serif(sizes[-1])
    return f, wrap(d, title, f, max_w), int(sizes[-1] * 1.18), sizes[-1]


def center(d, text, cx, y_top, f, fill):
    """Wyśrodkowany tekst; y_top = góra wersalików. Zwraca dół."""
    base = y_top + cap_h(d, f)
    d.text((cx, base), text, font=f, fill=fill, anchor='ms')
    return d.textbbox((cx, base), text, font=f, anchor='ms')[3]


def tracked(d, text, cx, y_top, f, fill, spacing):
    ws = [d.textlength(ch, font=f) for ch in text]
    x = cx - (sum(ws) + spacing * (len(text) - 1)) / 2
    base = y_top + cap_h(d, f)
    for ch, w in zip(text, ws):
        d.text((x, base), ch, font=f, fill=fill, anchor='ls')
        x += w + spacing
    return y_top + cap_h(d, f)


# ---------- render ----------
def render(ev, path, W, H, kind='main', days_left=None, story=False):
    try:
        seed = int(str(ev.get('id') or '0')[:4], 16) % 1000
    except ValueError:
        seed = 7
    im = paper(W, H, seed=seed)
    d = ImageDraw.Draw(im)
    accent = CONTEST_ACCENT if is_contest(ev) else ORANGE
    frame(im, inset=36, width=4, accent=accent)
    cx = W // 2
    max_w = W - 2 * 96

    if story:
        logo_d, ring = 150, 8
        top, bottom = 250, 1640          # bezpieczna strefa relacji
        name_sz, lab_sz = 32, 30
        title_sizes = list(range(124, 43, -2))   # krótkie tytuły mogą być większe – mniej pustki
        lab_v, val_v, small_v = 26, 40, 30
        gap_block = 34
        title_max_h = 760
    else:
        logo_d, ring = 132, 7
        top, bottom = 64, H - 130
        name_sz, lab_sz = 30, 28
        title_sizes = list(range(112, 35, -2))   # krótkie tytuły mogą być większe – mniej pustki
        lab_v, val_v, small_v = 24, 36, 28
        gap_block = 26
        title_max_h = 600

    # ---- nagłówek
    logo = circular_logo(logo_d, ring=ring)
    f_name = serif(name_sz)
    f_lab = sansb(lab_sz)
    head_h = logo.height + 18 + cap_h(d, f_name) + 22 + 5 + (40 if story else 30) + cap_h(d, f_lab)

    # ---- dane
    blocks = []   # (etykieta, [(tekst, font, kolor)])
    f_lv, f_val, f_small = sansb(lab_v), sansb(val_v), sans(small_v)
    when = [(date_pl(ev['start_date']), f_val, NAVY)]
    if ev.get('end_date') and ev['end_date'] != ev['start_date']:
        when.append(('– ' + date_pl(ev['end_date']), f_val, NAVY))
    tm = time_label(ev.get('start_time'))
    if tm:
        when.append((f'godz. {tm}', f_val, NAVY))
    blocks.append(('KIEDY', when))
    pl = place_lines(ev)
    if pl:
        items = [(pl[0], f_val, NAVY)] + [(x, f_small, SLATE) for x in pl[1:]]
        blocks.append(('GDZIE', items))
    tk = tickets_line(ev)
    if is_contest(ev):
        # konkurs: zamiast biletów – termin zgłoszeń (jeśli źródło go podaje); nigdy informacji o nagrodach
        dl = contest_deadline(ev)
        if dl:
            blocks.append(('ZGŁOSZENIA DO', [(dl, f_val, NAVY)]))
    elif tk:
        blocks.append(('BILETY', [(tk, f_val if len(tk) <= 40 else sansb(int(val_v * 0.85)), NAVY)]))
    org = organizer_line(ev)
    if org:
        blocks.append(('ORGANIZATOR', [(org, f_small, SLATE)]))

    # łamanie wartości w blokach
    laid = []
    for lab, items in blocks:
        rows = []
        for text, f, col in items:
            for ln in wrap(d, text, f, max_w):
                rows.append((ln, f, col))
        laid.append((lab, rows))

    def block_h(rows):
        h = cap_h(d, f_lv) + 12
        for ln, f, _ in rows:
            h += cap_h(d, f) + int(f.size * 0.42)
        return h

    info_h = sum(block_h(r) + gap_block for _, r in laid) - gap_block
    sep_h = (46 if story else 34) + 4 + (46 if story else 34)

    avail = bottom - top
    title_room = avail - head_h - (56 if story else 40) - sep_h - info_h
    title_room = min(title_room, title_max_h)
    title = ' '.join(str(ev.get('title') or '').split())
    if not title:
        raise ValueError('brak tytułu wydarzenia')
    f_t, t_lines, t_lh, t_sz = fit_title(d, title, max_w, title_room, title_sizes, 6 if story else 5)
    if any(width(d, l, f_t) > max_w for l in t_lines) or len(t_lines) * t_lh > title_room + t_lh:
        raise ValueError('tytuł nie mieści się na grafice')
    title_h = (len(t_lines) - 1) * t_lh + cap_h(d, f_t) + int(t_sz * 0.25)
    gap_lab_title = 56 if story else 40

    total = head_h + gap_lab_title + title_h + sep_h + info_h
    y = top + max(0, (avail - total) // 2)

    # ---- rysowanie nagłówka
    im.paste(logo, ((W - logo.width) // 2, int(y)), logo)
    y += logo.height + 18
    y = center(d, 'KASZUBSKI RADAR', cx, y, f_name, NAVY) + 22
    d.rectangle((cx - 70, y, cx + 70, y + 5), fill=accent)
    y += 5 + (40 if story else 30)
    y = tracked(d, label_for(ev, kind, days_left), cx, y, f_lab, accent, 5)
    y += gap_lab_title

    # ---- tytuł
    base = y + cap_h(d, f_t)
    for i, ln in enumerate(t_lines):
        d.text((cx, base + i * t_lh), ln, font=f_t, fill=NAVY, anchor='ms')
    y += title_h

    # ---- separator
    y += (46 if story else 34)
    if is_contest(ev):
        contest_icon(d, cx, y + 2, 17 if story else 14, accent)
    else:
        d.rectangle((cx - 40, y, cx + 40, y + 4), fill=accent)
    y += 4 + (46 if story else 34)

    # ---- bloki informacyjne
    for bi, (lab, rows) in enumerate(laid):
        y = tracked(d, lab, cx, y, f_lv, accent, 4) + 12
        for ln, f, col in rows:
            b = center(d, ln, cx, y, f, col)
            y += cap_h(d, f) + int(f.size * 0.42)
        if bi < len(laid) - 1:
            y += gap_block

    if not story:
        footer(d, W, H, None, None)
    else:
        f = sansb(28)
        center(d, '#kaszubskiradar', cx, H - 200, f, ORANGE)

    limit = 1660 if story else H - 100
    if y > limit:
        raise SystemExit(f'Treść za nisko: {y:.0f} > {limit} ({path})')
    im.save(path, 'PNG', optimize=True)
    return path, (W, H), round(y), t_sz, len(t_lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--event', required=True, help='plik JSON z wydarzeniem albo "-" (stdin)')
    ap.add_argument('--out', required=True)
    ap.add_argument('--kind', default='main', choices=['main', 'reminder', 'reminder_early'])
    ap.add_argument('--days-left', type=int, default=None)
    ap.add_argument('--format', default='1080x1350', choices=['1080x1350', '1080x1920'])
    a = ap.parse_args()
    try:
        raw = sys.stdin.read() if a.event == '-' else open(a.event, encoding='utf-8').read()
        ev = json.loads(raw)
        W, H = (int(x) for x in a.format.split('x'))
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        tmp = a.out + '.tmp.png'
        path, size, bottom, t_sz, n_lines = render(ev, tmp, W, H, kind=a.kind, days_left=a.days_left, story=(H == 1920))
        os.replace(tmp, a.out)
        print(json.dumps({'ok': True, 'file': a.out, 'size': list(size), 'title_size': t_sz, 'title_lines': n_lines}, ensure_ascii=False))
    except BaseException as e:  # noqa: BLE001 – każdy błąd ma dać kod != 0, żeby Node użył starego banera
        try:
            if os.path.exists(a.out + '.tmp.png'):
                os.remove(a.out + '.tmp.png')
        except OSError:
            pass
        print(json.dumps({'ok': False, 'error': f'{type(e).__name__}: {e}'}, ensure_ascii=False))
        sys.exit(2)


if __name__ == '__main__':
    main()
