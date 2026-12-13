'use strict';
/**
 * Przeglądy: „Weekend na Kaszubach” (czwartek ~18:00, piątek–niedziela) i „Kalendarz miesiąca” (1. dnia miesiąca ~9:00).
 * Czysta logika bez sieci i bazy (testy offline): okna czasowe, wybór wydarzeń, tytuły, tekst posta, specyfikacja grafik.
 * Zasady: tylko wydarzenia verified/published/reminded z dnia i miejsca w bazie; nic nie jest dopisywane
 * (godzin, miejsc ani biletów nie zgadujemy). Od 13.12.2026 tekst posta (szablony, nagłówki, CTA) jest po kaszubsku (src/lang.js); tytuły dosłownie ze źródła.
 * Grafiki (karty) zostają na razie po polsku – nie zmieniamy ich w tym przebiegu.
 */
const { plain } = require('./normalize');
const { findPublishedDuplicate } = require('./dedupe');
const { datePl, datePolish, SUPPORT_LINE } = require('./compose');
const K = require('./lang');
// Przełącznik języka postów: POST_LANG=csb → kaszubski; domyślnie polski (jak przed 284120c).
const CSB = K.isCsb();
const L = CSB ? K.L : K.L_PL;
const { TICKETS_DEFAULT } = require('./verify');
const { isPublishable, canAutoPublish } = require('./kashubian');
const contest = require('./contest');

const OK_STATUS = new Set(['verified', 'published', 'reminded']);
const MONTH_NOM = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];
const MONTH_GEN = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
const MONTH_LOC = ['styczniu', 'lutym', 'marcu', 'kwietniu', 'maju', 'czerwcu', 'lipcu', 'sierpniu', 'wrześniu', 'październiku', 'listopadzie', 'grudniu'];
const DOW_UP = ['NIEDZIELA', 'PONIEDZIAŁEK', 'WTOREK', 'ŚRODA', 'CZWARTEK', 'PIĄTEK', 'SOBOTA'];   // indeks = getUTCDay()
const DOW_SHORT = ['Nd', 'Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So'];

// okna publikacji (czas warszawski, do 23:59 tego samego dnia)
const WINDOWS = {
  weekend: { isoDow: 4, from: '17:30', label: 'czwartek 17:30–23:59' },
  month: { dayOfMonth: 1, from: '08:30', label: '1. dzień miesiąca 08:30–23:59' },
};

const pad = n => String(n).padStart(2, '0');
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ymd = iso => { const [y, m, d] = iso.split('-').map(Number); return { y, m, d }; };
const utcDow = iso => new Date(iso + 'T12:00:00Z').getUTCDay();
const hhmm = t => (t ? String(t).slice(0, 5) : null);

/** Aktualny czas warszawski jako { date, time, minutes, isoDow, day }. `asOf` = 'YYYY-MM-DDTHH:MM' (tylko testy / dry-run). */
function warsawNow(asOf, nowDate = new Date()) {
  let date, time;
  if (asOf) {
    const m = String(asOf).match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/);
    if (!m) throw new Error(`Zły format --as-of „${asOf}” (oczekiwano YYYY-MM-DDTHH:MM, czas warszawski)`);
    date = m[1]; time = `${m[2]}:${m[3]}`;
  } else {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(nowDate).filter(x => x.type !== 'literal').map(x => [x.type, x.value]));
    date = `${p.year}-${p.month}-${p.day}`; time = `${p.hour}:${p.minute}`;
  }
  const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const dow = utcDow(date);
  return { date, time, minutes, isoDow: dow === 0 ? 7 : dow, day: ymd(date).d };
}

const toMin = hm => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

/** Plan przeglądu dla danej pory: { kind, inWindow, reason, period:{key,from,to} | null }. */
function digestPlan(kind, now) {
  if (kind === 'weekend') {
    const w = WINDOWS.weekend;
    if (now.isoDow !== w.isoDow) return { kind, inWindow: false, reason: `poza oknem (${w.label}); dziś nie czwartek`, period: null };
    const from = addDays(now.date, 1), to = addDays(now.date, 3);
    const period = { key: from, from, to };
    if (now.minutes < toMin(w.from)) return { kind, inWindow: false, reason: `poza oknem (${w.label}); jest ${now.time}`, period };
    return { kind, inWindow: true, reason: 'w oknie', period };
  }
  if (kind === 'month') {
    const w = WINDOWS.month;
    const { y, m } = ymd(now.date);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const period = { key: `${y}-${pad(m)}`, from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}` };
    if (now.day !== w.dayOfMonth) return { kind, inWindow: false, reason: `poza oknem (${w.label}); dziś ${now.date}`, period: null };
    if (now.minutes < toMin(w.from)) return { kind, inWindow: false, reason: `poza oknem (${w.label}); jest ${now.time}`, period };
    return { kind, inWindow: true, reason: 'w oknie', period };
  }
  throw new Error('Nieznany rodzaj przeglądu: ' + kind);
}

// ------------------------------------------------------------------ dane
/** KONKURSY (13.12.2026): w przeglądach tylko konkursy w tym samym oknie co zapowiedzi – do 60 dni od dnia publikacji przeglądu. */
function contestInWindow(e, today) { return e.category !== 'konkursy' || contest.contestWindowOpen(e, today); }
function eligible(e, from, to) {
  return !!e && OK_STATUS.has(e.status) && (e.event_status_src || 'scheduled') === 'scheduled'
    && e.start_date >= from && e.start_date <= to && !!e.title && !!e.town;
}
const timeKey = e => (e.start_time ? hhmm(e.start_time) : '99:99');
const byRank = (a, b) => ((b.kashubian_score || 0) - (a.kashubian_score || 0)) || a.start_date.localeCompare(b.start_date) || timeKey(a).localeCompare(timeKey(b)) || a.title.localeCompare(b.title, 'pl');
const byChrono = (a, b) => a.start_date.localeCompare(b.start_date) || timeKey(a).localeCompare(timeKey(b)) || ((b.kashubian_score || 0) - (a.kashubian_score || 0)) || a.title.localeCompare(b.title, 'pl');

function dedupe(list) {
  const kept = [];
  for (const e of list) if (!findPublishedDuplicate(e, kept)) kept.push(e);
  return kept;
}

/** „Najlepsze” wydarzenia o ocenie 0: pełne dane (godzina, miejsce) i kultura przed resztą. */
const CATS_GOOD = new Set(['muzyka', 'sztuka', 'literatura', 'warsztaty', 'rodzina', 'festyny', 'kulinaria', 'nauka', 'konkursy']);
function zeroQuality(e) { return (e.start_time ? 3 : 0) + (e.venue ? 2 : 0) + (CATS_GOOD.has(e.category) ? 1 : 0); }

function selectWeekend(events, { from, to, today = from, max = 8, minItems = 4 }) {
  // 11.12.2026: w przeglądach TYLKO wydarzenia kaszubskie (ocena ≥ MIN_PUBLISH_SCORE); sekcji „Poza kaszubskim kręgiem” już nie ma, niekaszubskich nie dopełniamy
  const pool = events.filter(e => eligible(e, from, to) && contestInWindow(e, today));
  // 13.12.2026: tylko ocena 3 lub zgoda właściciela; ocena 2 / niejednoznaczne czekają na zgodę
  const kasAll = dedupe(pool.filter(e => canAutoPublish(e)).sort(byRank));
  const kas = kasAll.slice(0, max);
  return { kas: kas.slice().sort(byChrono), extra: [], pool_kas: kasAll.length, pool_all: pool.length };
}

function selectMonth(events, { from, to, today = from, max = 14 }) {
  const pool = events.filter(e => eligible(e, from, to) && canAutoPublish(e) && contestInWindow(e, today));   // kalendarz miesiąca: tylko ocena 3 lub zgoda właściciela (13.12.2026)
  const ranked = dedupe(pool.slice().sort(byRank));
  const items = ranked.slice(0, max).sort(byChrono);
  const dotDays = [...new Set(pool.map(e => ymd(e.start_date).d))].sort((a, b) => a - b);
  return { items, dot_days: dotDays, pool: ranked.length };
}

// ------------------------------------------------------------------ tytuły i miejsca
const MAX_TITLE = 90;
function cleanTitle(title, town) {
  let t = String(title || '').replace(/\s+/g, ' ').trim();
  if (town) { const m = t.match(/^([^.]{2,40})\.\s+(\S.*)$/); if (m && plain(m[1]) === plain(town)) t = m[2]; }   // „Reda. MOSiR ma 50 lat…” → bez prefiksu miasta
  t = t.replace(/[\s,–—-]*\b20\d\d\s*$/, '').trim();                                                              // końcowy rok („… 2026”)
  return t || String(title || '').trim();
}
function truncateTitle(t, max = MAX_TITLE) {
  if (t.length <= max) return t;
  let cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  if (sp > max * 0.6) cut = cut.slice(0, sp);
  return cut.replace(/[\s,.;:–—-]+$/, '') + '…';
}
/** Skrócony tytuł (np. od Groka) wolno przyjąć tylko, gdy nie dodaje żadnych słów ani liczb spoza oryginału. */
function validShortTitle(orig, short) {
  if (!short || typeof short !== 'string') return false;
  const s = short.replace(/\s+/g, ' ').trim();
  if (!s || s.length > MAX_TITLE || s.length >= orig.length) return false;
  const O = plain(orig).split(' ').filter(Boolean);
  const stem = w => w.slice(0, Math.min(5, w.length));
  for (const w of plain(s).split(' ').filter(Boolean)) {
    if (/^\d+$/.test(w)) { if (!O.includes(w)) return false; continue; }
    if (w.length < 3) continue;
    if (!O.some(o => o.startsWith(stem(w)) || w.startsWith(stem(o)))) return false;
  }
  return true;
}

function placeLine(e) {
  const venue = String(e.venue || '').trim(), town = String(e.town || '').trim();
  if (!venue) return town;
  if (!town) return venue;
  const pt = plain(town);
  const stem = pt.length > 4 ? pt.slice(0, Math.max(4, pt.length - 2)) : pt;     // odmiana: Wejherowo / Wejherowie
  return stem && plain(venue).includes(stem) ? venue : `${venue}, ${town}`;
}

/** Krótka informacja o biletach na grafikę – tylko gdy źródło ją podaje i da się ją powiedzieć dosłownie. */
function ticketNote(e) {
  const t = String(e.tickets_info || '').trim();
  if (!t || t === TICKETS_DEFAULT) return null;
  const low = t.toLowerCase();
  if (/bezpłatne wejściówki/.test(low)) return 'Bezpłatne wejściówki';
  if (low.startsWith('wstęp wolny')) return 'Wstęp wolny' + (/rezerwacj/.test(low) ? ' · rezerwacja' : '');
  return null;
}

/** Linia 🎟️ w poście: dosłowna informacja ze źródła (cena i/lub bilety), pomijana, gdy jest tylko domyślny tekst. */
function ticketLine(e) {
  const t = String(e.tickets_info || '').trim();
  const price = CSB ? (K.priceNumeric(e.price_text) || '') : String(e.price_text || '').trim();
  const specific = t && t !== TICKETS_DEFAULT ? (CSB ? (K.ticketsKszStrict(t) || '') : t) : '';   // kaszubski: przeglądy powstają bez Groka, więc tylko pewne kaszubskie sformułowania; polski: dosłownie ze źródła
  if (price && specific && !plain(specific).includes(plain(price))) return `🎟️ ${price} – ${specific}`;
  if (price && !specific) return `🎟️ ${price}`;
  return specific ? `🎟️ ${specific}` : null;
}

// ------------------------------------------------------------------ etykiety i tekst
/** Tytuł na grafice przeglądu: konkurs dostaje dopisek „Konkurs:” (chyba że tytuł już tak się zaczyna). */
function digestTitle(e) {
  const t = e.display_title || e.title;
  return e.category === 'konkursy' && !/^konkurs/i.test(String(t || '').trim()) ? `Konkurs: ${t}` : t;
}
/** Notka konkursu na grafice: termin zgłoszeń, jeśli źródło go podaje (nigdy nagrody). */
function contestNote(e) {
  const dl = contest.contestDetails(e).deadline;
  return dl ? `Zgłoszenia do: ${/^\d{4}-\d{2}-\d{2}$/.test(dl) ? datePolish(dl).replace(/^[^,]+, /, '') : dl}` : null;
}

function plWydarzen(n) {
  if (n === 1) return 'wydarzenie';
  const t = n % 10, h = n % 100;
  return t >= 2 && t <= 4 && !(h >= 12 && h <= 14) ? 'wydarzenia' : 'wydarzeń';
}
function rangeLabel(from, to, withYear = true, MG = MONTH_GEN) {   // MG = nazwy miesięcy: domyślnie polskie (karty), w tekście posta kaszubskie
  const a = ymd(from), b = ymd(to);
  if (a.y === b.y && a.m === b.m) return `${a.d} – ${b.d} ${MG[b.m - 1]}${withYear ? ' ' + b.y : ''}`;
  if (a.y === b.y) return `${a.d} ${MG[a.m - 1]} – ${b.d} ${MG[b.m - 1]}${withYear ? ' ' + b.y : ''}`;
  return `${a.d} ${MG[a.m - 1]} ${a.y} – ${b.d} ${MG[b.m - 1]} ${b.y}`;
}
const dayHeading = iso => { const { m, d } = ymd(iso); return `${DOW_UP[utcDow(iso)]} ${d}.${pad(m)}`; };

function itemBlock(e, { tickets = true } = {}) {
  const isC = e.category === 'konkursy';
  const title = e.display_title || e.title;
  const lines = [`📅 ${datePl(e.start_date)}${e.start_time ? `, ${CSB ? L.time : 'godz.'} ${hhmm(e.start_time)}` : ''}`, `📍 ${placeLine(e)}`, isC && !(CSB ? /^(konkurs|kònkùrs)/i : /^konkurs/i).test(String(title).trim()) ? `${L.contest} ${title}` : title];
  if (isC) {
    // konkurs: termin zgłoszeń zamiast informacji o biletach; nigdy o nagrodach
    const dl = contest.contestDetails(e).deadline;
    if (dl) lines.push(`📝 ${L.contestDeadline} ${/^\d{4}-\d{2}-\d{2}$/.test(dl) ? datePl(dl).replace(/^[^,]+, /, '') : dl}`);
    return lines.join('\n');
  }
  // kalendarz miesiąca powstaje z wyprzedzeniem – informację o biletach podajemy tylko, gdy jest trwała („wstęp wolny”, „bezpłatne wejściówki”)
  const tk = tickets ? ticketLine(e) : (ticketNote(e) ? '🎟️ ' + ticketNote(e) : null);
  if (tk) lines.push(tk);
  return lines.join('\n');
}

const WHY = L.digestWhy;
const TAGS = '#kaszubskiradar #kaszuby #pomorskie';

function composeWeekendText({ kas, extra, period }) {
  const n = kas.length, m = extra.length;
  const lead = CSB
    ? `Co sã dzeje na Kaszëbach w weekend ${rangeLabel(period.from, period.to, false, K.MONTHS_GEN)}? Wëbrelë jesmë dlô waji ${K.pluralWydarzenia(n + m)}` + (m ? ` (w tim ${m} spòza kaszëbsczégò krãgù).` : ':')
    : `Co na Kaszubach w weekend ${rangeLabel(period.from, period.to, false)}? Wybraliśmy ${n + m} ${plWydarzen(n + m)}` + (m ? `, w tym ${m} spoza kaszubskiego kręgu.` : '.');
  const parts = [lead, ''];
  for (const e of kas) parts.push(itemBlock(e), '');
  if (m) { parts.push(CSB ? L.digestOutside : 'Poza kaszubskim kręgiem – warto też w regionie:', ''); for (const e of extra) parts.push(itemBlock(e), ''); }
  parts.push(WHY, '', CSB ? L.digestCtaWeekend : '👉 Zapisz daty albo udostępnij komuś z okolicy', '', TAGS, SUPPORT_LINE);
  return parts.join('\n');
}

function composeMonthText({ items, period }) {
  const { m } = ymd(period.from);
  const parts = [CSB ? `Co sã dzeje na Kaszëbach w ${K.MONTHS_LOC[m - 1]}? Nôwôżniészé wëdarzenia miesąca – wszëtkò w jednym môlu.` : `Co na Kaszubach w ${MONTH_LOC[m - 1]}? Najważniejsze wydarzenia miesiąca w jednym miejscu – ${items.length} ${plWydarzen(items.length)}.`, ''];
  for (const e of items) parts.push(itemBlock(e, { tickets: false }), '');
  parts.push(CSB ? L.digestMonthNote + ' ' + WHY : 'To wybór: najpierw wydarzenia typowo kaszubskie. ' + WHY, '', CSB ? L.digestCtaMonth : '👉 Zapisz ten post – kalendarz na cały miesiąc', '', TAGS, SUPPORT_LINE);
  return parts.join('\n');
}

/** Twarde zasady treści posta – wywoływane tuż przed wysłaniem. Zwraca listę problemów (pusta = OK). */
function validateDigestText(msg) {
  const p = [];
  if (!msg || typeof msg !== 'string') return ['brak treści'];
  if (!msg.endsWith(SUPPORT_LINE)) p.push('ostatnia linia nie jest linią wsparcia');
  if (msg.split('\n').filter(l => l.includes('cuplink.to/dawidzly')).length !== 1) p.push('linia wsparcia musi wystąpić dokładnie raz');
  if (!/#kaszubskiradar/.test(msg)) p.push('brak #kaszubskiradar');
  if (!/👉/.test(msg)) p.push('brak CTA');
  if ((CSB ? /oznacz|òznaczë|polub|pòlub|skomentuj|kòmentuj|wpisz tak|wpiszë tak|lajkuj|udostępnij|udostëpni/i : /oznacz|polub|skomentuj|wpisz tak|lajkuj/i).test(msg)) p.push('engagement bait');
  if (msg.length > 6000) p.push('post za długi');
  return p;
}

// ------------------------------------------------------------------ specyfikacja grafik (dla digest/render.py)
function weekendSpec({ kas, extra, period }, outDir) {
  const groups = [];
  for (const iso of [period.from, addDays(period.from, 1), addDays(period.from, 2)]) {
    const items = kas.filter(e => e.start_date === iso).sort((a, b) => (timeKey(a).localeCompare(timeKey(b))) || ((b.kashubian_score || 0) - (a.kashubian_score || 0)));
    if (items.length) groups.push({ heading: dayHeading(iso), extra: false, items: items.map(e => ({ when: hhmm(e.start_time), title: digestTitle(e), place: placeLine(e), note: e.category === 'konkursy' ? contestNote(e) : ticketNote(e) })) });
  }
  if (extra.length) groups.push({ heading: 'WARTO TEŻ W REGIONIE', extra: true, items: extra.map(e => ({ when: `${DOW_SHORT[utcDow(e.start_date)]}${e.start_time ? ' ' + hhmm(e.start_time) : ''}`, title: digestTitle(e), place: placeLine(e), note: e.category === 'konkursy' ? contestNote(e) : ticketNote(e) })) });
  const top = kas.slice().sort(byRank).slice(0, 3).map(e => truncateTitle(e.display_title || e.title, 60));
  return {
    kind: 'weekend', out_dir: outDir,
    weekend: { cover: { line1: 'Weekend', line2: 'na Kaszubach', date_label: rangeLabel(period.from, period.to), teasers: top }, header_right: rangeLabel(period.from, period.to, false), groups },
  };
}

function monthSpec({ items, dot_days }, period, outDir) {
  const { y, m } = ymd(period.from);
  return {
    kind: 'month', out_dir: outDir,
    month: {
      title1: MONTH_NOM[m - 1], title2: 'na Kaszubach', year: y, month: m, subtitle: 'Najważniejsze wydarzenia miesiąca',
      highlight_days: [...new Set(items.map(e => ymd(e.start_date).d))], dot_days,
      items: items.map(e => ({ day: ymd(e.start_date).d, time: hhmm(e.start_time), title: digestTitle(e), place: placeLine(e) })),
    },
  };
}

module.exports = {
  OK_STATUS, WINDOWS, MAX_TITLE, warsawNow, digestPlan, eligible, selectWeekend, selectMonth, cleanTitle, truncateTitle, validShortTitle,
  placeLine, ticketNote, ticketLine, plWydarzen, rangeLabel, composeWeekendText, composeMonthText, validateDigestText, weekendSpec, monthSpec, addDays,
};
