'use strict';
/**
 * Składanie treści posta. Fakty (data, godzina, miejsce, bilety, link) wstawia KOD z bazy – nie model.
 * Grok pisze haczyk (title), jedno zdanie „dlaczego / dla kogo” (description) i CTA (cta) – walidowane.
 */
const { plain } = require('./normalize');
const { TICKETS_DEFAULT } = require('./verify');
const contest = require('./contest');
const K = require('./lang');
// Przełącznik języka postów (Dawid 13.12.2026 22:36): POST_LANG=csb → kaszubski; domyślnie (brak zmiennej) → polski, dokładnie jak przed 284120c.
const CSB = K.isCsb();
const L = CSB ? K.L : K.L_PL;

// Polskie nazwy dni/miesięcy zostają TYLKO dla grafik (karty) i walidatora; w tekście posta używamy kaszubskich (src/lang.js).
const DAYS_PL = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];
const MONTHS_PL = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
const DAYS = CSB ? K.DAYS : DAYS_PL, MONTHS = CSB ? K.MONTHS_GEN : MONTHS_PL;
// hashtagi kategorii: kaszubskie nazwy (csb) albo polskie jak przed 284120c (pl)
const CAT_TAG = CSB
  ? { muzyka: 'muzyka', literatura: 'leteratura', sztuka: 'kunszt', warsztaty: 'warkownie', nauka: 'nauka', festyny: 'festine', sport: 'sport', rodzina: 'rodzena', kaszuby: 'kaszebe', kulinaria: 'kuchnio', konkursy: 'konkurse', inne: 'pomorskie' }
  : { muzyka: 'koncert', literatura: 'literatura', sztuka: 'kultura', warsztaty: 'warsztaty', nauka: 'wykład', festyny: 'festyn', sport: 'sport', rodzina: 'dladzieci', kaszuby: 'kaszuby', kulinaria: 'kgw', konkursy: 'konkurs', inne: 'pomorskie' };

/** Data w języku posta (POST_LANG): po kaszubsku („sobòta, 5 czerwińca 2027”) albo po polsku („sobota, 5 czerwca 2027”). */
function datePl(iso) { const d = new Date(iso + 'T12:00:00Z'); return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }
/** Data po polsku – tylko dla grafik (karty wydarzeń/przeglądów), których w tej wersji nie zmieniamy. */
function datePolish(iso) { const d = new Date(iso + 'T12:00:00Z'); return `${DAYS_PL[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS_PL[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }
function tag(s) { return '#' + plain(s).replace(/\s+/g, ''); }

function hashtags(e) {
  const t = ['#kaszubskiradar', '#' + CAT_TAG[e.category || 'inne']];
  if (e.town) t.push(tag(e.town));
  if (e.subregion && !/województwo/i.test(e.subregion)) t.push(tag(e.subregion.split('/')[0]));
  t.push('#pomorskie');
  return [...new Set(t)].slice(0, 6);
}

/** Źródło potwierdza ograniczoną liczbę biletów / miejsc – jedyny przypadek, gdy wolno napisać o kończących się biletach. */
function ticketsLimited(e) {
  const t = [e.tickets_info, e.price_text, e.context].filter(Boolean).join(' ');
  return /limit|ograniczon|ostatnie miejsc|mało bilet|niewielka liczba|pula bilet|kończ[ąa] się bilet|wyczerp/i.test(t);
}

/** Fraza pilności po kaszubsku (przypomnienia: 7 → „za tidzéń”, 2 → „za dwa dni”, 1 → „witro”, 0 → „dzysô”). */
function urgencyPhrase(kind, daysLeft) {
  if (!CSB) {
    if (kind === 'reminder_early') return daysLeft == null || daysLeft >= 7 ? 'za tydzień' : `za ${daysLeft} dni`;
    if (kind === 'reminder') return daysLeft === 0 ? 'to już dziś' : daysLeft === 1 ? 'to już jutro' : 'to już pojutrze';
    return '';
  }
  if (kind === 'reminder_early') return daysLeft == null || daysLeft >= 7 ? 'za tidzéń' : `za ${daysLeft} dni`;
  if (kind === 'reminder') return daysLeft === 0 ? 'to je ju dzysô' : daysLeft === 1 ? 'to je ju witro' : 'za dwa dni';
  return '';
}
// pilność dopisana przez model – zdejmujemy ją, system stawia właściwą dla liczby dni
const URGENCY_RE = CSB
  ? '(?:to (?:je )?(?:już|ju)\\s+)?(?:pojutrze|jutro|dzi[śs]|dzysô|witro|za tydzień|za tidzéń|za dwa dni|za \\d+ dni)'
  : null;

/** Domyślne CTA (gdy Grok nie zwróci albo tekst nie przejdzie). Bez engagement baitu. */
function defaultCta(kind, e, daysLeft) {
  if (!CSB) {
    if (ticketsLimited(e)) {
      if (kind !== 'main') return `👉 Zabezpiecz bilety, zanim się skończą — ${urgencyPhrase(kind, daysLeft)}`;
      return '👉 Zabezpiecz bilety, zanim się skończą';
    }
    if (kind === 'reminder') return `👉 Weź bliskich — ${urgencyPhrase(kind, daysLeft)}`;
    if (kind === 'reminder_early') return `👉 Zapisz datę — ${urgencyPhrase(kind, daysLeft)}`;
    return '👉 Zapisz datę';
  }
  if (ticketsLimited(e)) {
    if (kind !== 'main') return `👉 ${L.ctaTickets} — ${urgencyPhrase(kind, daysLeft)}`;
    return `👉 ${L.ctaTickets}`;
  }
  if (kind === 'reminder') return `👉 ${L.ctaBringFamily} — ${urgencyPhrase(kind, daysLeft)}`;
  if (kind === 'reminder_early') return `👉 ${L.ctaSaveDate} — ${urgencyPhrase(kind, daysLeft)}`;
  return `👉 ${L.ctaSaveDate}`;
}

/** Bezpieczny tekst awaryjny (bez Groka), tylko z faktów wydarzenia – gdy Grok dwa razy nie przejdzie walidacji. */
function fallbackCopy(e) {
  if (!CSB) {
    if (contest.isContest(e)) {
      const org = e.organizer ? ` Organizator: ${e.organizer}.` : '';
      return { title: String(e.title || '').trim(), description: `Konkurs${e.town ? ' w miejscowości ' + e.town : ''}.${org} Szczegóły i regulamin na stronie organizatora.`, cta: 'Sprawdź regulamin konkursu' };
    }
    const where = e.town ? `Wydarzenie w miejscowości ${e.town}` : 'Wydarzenie w regionie';
    const org = e.organizer ? `, organizator: ${e.organizer}` : '';
    return { title: String(e.title || '').trim(), description: `${where}${org}. Szczegóły na stronie organizatora.`, cta: '' };
  }
  if (contest.isContest(e)) {
    const org = e.organizer ? ` ${L.fbOrganizer} ${e.organizer}.` : '';
    return { title: String(e.title || '').trim(), description: `${L.fbContest}${e.town ? ' – ' + e.town : ''}.${org} ${L.fbContestMore}`, cta: L.ctaContest };
  }
  const org = e.organizer ? ` ${L.fbOrganizer} ${e.organizer}.` : '';
  return { title: String(e.title || '').trim(), description: `${L.fbEvent}${e.town ? ' – ' + e.town : ''}.${org} ${L.fbMore}`, cta: '' };
}

function hasEngagementBait(txt) {
  // Zakazane: lajkuj, udostępnij, skomentuj, wpisz TAK, kliknij, oznacz żeby wygrać.
  // Dozwolone przykłady CTA: „Oznacz osobę, z którą idziesz”, „Zapisz datę”, „Weź bliskich”.
  if (!CSB) {
    if (/\b(udost[eę]pnij|polub|zalajkuj|skomentuj|napisz w komentarzu|wpisz (tak|nie)|daj (lajka|serduszko|znać w komentarzu)|kliknij|żeby wygra[cć])/i.test(txt)) return true;
    if (/\boznacz\b/i.test(txt) && !/\boznacz (osobę|kogoś|blisk)/i.test(txt)) return true;
    return false;
  }
  // (polskie i kaszubskie formy – Grok bywa, że przechodzi na polski)
  if (/\b(udost[eę]pnij|udostëpni|polub|pòlub|zalajkuj|skomentuj|kòmentuj|napisz w komentarzu|napiszë w kòmentarzu|wpisz (tak|nie)|wpiszë (tak|nie)|daj (lajka|serduszko|znać w komentarzu)|dôj (lajka|serdëszko)|kliknij|klëkni|żeby wygra[cć]|żebës wygrôł)/i.test(txt)) return true;
  if (/\b(oznacz|òznaczë)\b/i.test(txt) && !/\b(oznacz|òznaczë) (osobę|kogoś|blisk|òsobã|kògòs|blëskich)/i.test(txt)) return true;
  return false;
}

/** Walidacja tekstu od Groka: bez cyfr godzin/cen, bez clickbaitu, długość. */
function validateCopy(copy, e) {
  const problems = [];
  if (!copy || !copy.title || !copy.description) problems.push('brak tytułu/opisu');
  const txt = `${copy.title || ''} ${copy.description || ''} ${copy.cta || ''}`;
  if (/\d{1,2}[:.]\d{2}|\bzł\b|pln/i.test(txt)) problems.push('opis zawiera godzinę lub cenę – fakty wstawia kod');
  if (new RegExp('\\b\\d{1,2}(\\s*[-–]\\s*\\d{1,2})?\\s+(' + [...(CSB ? K.MONTHS_GEN : []), 'stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'].join('|') + ')', 'i').test(txt)) problems.push('opis zawiera datę – fakty wstawia kod');
  if ((CSB ? /!!|szok|musisz|mùszisz|nie uwierzysz|nie ùwierzësz|ostatnia szansa|òstatnô szansa|hit roku/i : /!!|szok|musisz|nie uwierzysz|ostatnia szansa|hit roku/i).test(txt)) problems.push('clickbait');
  if (hasEngagementBait(txt)) problems.push('engagement bait');
  if ((CSB ? /zanim się skończ|zanim sã skùńcz|ostatnie bilety|òstatné biletë|òstatné bilietë|zostało tylko|òstało le/i : /zanim się skończ|ostatnie bilety|zostało tylko/i).test(txt) && !ticketsLimited(e || {}))
    problems.push('sformułowanie o kończących się biletach bez potwierdzenia w źródle');
  // „X zaprasza (/ rôczy)” tylko, gdy X jest organizatorem („Rôczimë waji na…” – bez podmiotu, w imieniu Radaru – wolno)
  if ((CSB ? /zaprasza|zaprószô|zapraszô|rôczy\b|rôczą/i : /zaprasza/i).test(txt)) {
    const m = CSB ? txt.match(/([A-ZŁŚŻŹĆŃÓĘĄ][^\s.,]*(?:\s+[^\s.,]+){0,4})\s+(?:zaprasz|zaprósz|rôcz)/i) : txt.match(/([A-ZŁŚŻŹĆŃÓĘĄ][^\s.,]*(?:\s+[^\s.,]+){0,4})\s+zaprasz/);
    const who = m ? plain(m[1]).split(' ').filter(w => w.length > 3) : [];
    if (!e || !e.organizer || !who.some(w => plain(e.organizer).includes(w))) problems.push('„zaprasza” w imieniu kogoś, kto nie jest podany jako organizator');
  }
  if ((copy.description || '').length > 280) problems.push('opis za długi');
  if (CSB) {
    // tekst posta ma być PO KASZUBSKU (13.12.2026): odrzucamy polskie słowa/litery spoza tytułu i nazw ze źródła
    { const pw = polishWordsOutsideFacts(txt, e || {}); if (pw.length) problems.push('tekst po polsku zamiast po kaszubsku: ' + pw.join(', ')); }
    if ((copy.description || '').length >= 40 && !K.looksKashubian(copy.description)) problems.push('opis bez kaszubskich liter – wygląda na polski');
    // „zdrzódła” (dopełniacz lp. / mianownik lm.) – odmiana niepotwierdzona (docs/glossary-csb.md): tylko zdrój / zdroje / zdrojów
    { const zd = (txt.match(/[\p{L}]*zdrzód[\p{L}]*/giu) || []).filter(w => !plain([e && e.title, e && e.organizer, e && e.venue].filter(Boolean).join(' ')).includes(plain(w))); if (zd.length) problems.push('niepotwierdzona forma „zdrzódła” – użyj: zdrój / zdroje / zdrojów (' + [...new Set(zd)].join(', ') + ')'); }
  } else {
    // tryb polski (domyślny): bot NIE pisze po kaszubsku – kaszubskie nazwy/tytuły tylko dosłownie ze źródła
    const kw = kashubianWordsOutsideFacts(txt, e || {}); if (kw.length) problems.push('tekst po kaszubsku spoza tytułu/nazw ze źródła: ' + kw.join(', '));
  }
  // anty-halucynacja: przymiotnik „kaszubski” tylko wtedy, gdy wynika z danych wydarzenia lub tekstu źródła
  const facts = [e && e.title, e && e.event_type, e && e.category, e && e.venue, e && e.town, e && e.organizer, e && e.context].filter(Boolean).join(' ');
  if (/kaszub|kaszëb/i.test(txt) && !/kaszub|kaszëb/i.test(facts)) problems.push('tekst dodaje motyw kaszubski, którego nie ma w danych');
  if (contest.isContest(e || {}) && contest.hasPrizeWords(txt)) problems.push('tekst konkursu wspomina o nagrodach/wygranej – o nagrodach nie piszemy');
  if ((copy.title || '').length > 180) problems.push('haczyk za długi');
  if ((copy.cta || '').length > 140) problems.push('CTA za długie');
  return problems;
}

// Stała linia wsparcia (tekst w kodzie, nie z Groka) – zawsze OSTATNIA linijka, po hashtagach, w postach i przypomnieniach.
const SUPPORT_LINE = L.support;
// Kaszubski (POST_LANG=csb) od 13.12.2026 – ale tego samego dnia (22:36) właściciel wstrzymał kaszubski do zatwierdzenia: domyślnie polski jak 01.12.2026.
const KASHUBIAN_LETTERS = /[ëòôùãéÉËÒÔÙÃ]/;
function kashubianWordsOutsideFacts(text, e) {
  const facts = [e.title, e.venue, e.town, e.organizer, e.event_type].filter(Boolean).join(' ').toLowerCase();
  return (text.match(/[\p{L}-]+/gu) || []).filter(w => KASHUBIAN_LETTERS.test(w) && !facts.includes(w.toLowerCase()));
}
// Nazwy własne i tytuły wydarzeń/instytucji zostają dosłownie takie, jak w źródle (nie tłumaczymy ich, chyba że źródło ma wersję kaszubską).
function polishWordsOutsideFacts(text, e) {
  const facts = [e.title, e.venue, e.town, e.organizer, e.event_type].filter(Boolean).join(' ');
  return K.polishWordsOutsideFacts(text, facts);
}

function hookLine(copy, kind, daysLeft) {
  // Zdejmij pilność dopisaną przez model (np. „To już jutro!”) – system stawia właściwą dla rodzaju posta.
  let hook = (copy.title || '').trim().replace(CSB ? new RegExp('^' + URGENCY_RE + '[!.,:]?\\s*', 'i') : /^(to już\s+)?(pojutrze|jutro|dzi[śs]|za tydzień|za dwa dni|za 2 dni|za [2-7] dni|za siedem dni)[!.,:]?\s*/i, '');
  if (kind !== 'main') { const u = urgencyPhrase(kind, daysLeft); hook = u.charAt(0).toUpperCase() + u.slice(1) + '! ' + hook; }
  return hook;
}

function ctaLine(copy, kind, e, daysLeft) {
  let cta = (copy.cta || '').trim().replace(/^👉\s*/, '');
  if (!cta) return defaultCta(kind, e, daysLeft);
  if (kind !== 'main') {
    // CTA od modelu może mieć inną (błędną) pilność – zdejmujemy ją i stawiamy właściwą dla liczby dni
    cta = cta.replace(CSB ? new RegExp('\\s*[—–-]\\s*' + URGENCY_RE + '\\s*[.!]?$', 'i') : /\s*[—–-]\s*(to już\s+)?(pojutrze|jutro|dzi[śs]|za tydzień|za dwa dni|za \d+ dni)\s*[.!]?$/i, '').replace(/[.!]?$/, '');
    cta += ' — ' + urgencyPhrase(kind, daysLeft);
  }
  return '👉 ' + cta;
}

function dateTimeLine(e) {
  let s = `📅 ${datePl(e.start_date)}`;
  if (e.end_date && e.end_date !== e.start_date) s += ' – ' + datePl(e.end_date);
  if (e.start_time) s += `, ${L.time} ${e.start_time}`;
  return s;
}

/** Data po kaszubsku bez dnia tygodnia (termin zapisów). */
function dateShortPl(iso) { const d = new Date(iso + 'T12:00:00Z'); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }

/**
 * Post o KONKURSIE (kategoria „konkursy”): czym jest konkurs, data konkursu/finału, termin zgłoszeń (jeśli źródło podaje),
 * miejsce, organizator, kto może wziąć udział, jak zgłosić / regulamin, link. Nigdy o nagrodach.
 */
function composeContestPost(e, copy, kind, daysLeft) {
  const c = contest.contestDetails(e);
  const tr = copy.tr || {};
  const audience = c.audience ? (CSB ? K.safeTranslation(c.audience, tr.audience) : c.audience) : null;
  const apply = c.apply ? (CSB ? K.safeTranslation(c.apply, tr.apply) : c.apply) : null;
  const desc = contest.stripPrizeSentences(copy.description).text.trim();
  const lines = [];
  lines.push(hookLine(copy, kind, daysLeft));
  lines.push('');
  lines.push(dateTimeLine(e));
  if (c.deadline) lines.push(`📝 ${L.contestDeadline} ${/^\d{4}-\d{2}-\d{2}$/.test(c.deadline) ? dateShortPl(c.deadline) : c.deadline}`);
  const place = [e.venue, e.town].filter(Boolean).join(', ');
  if (place) lines.push(`📍 ${place}`);
  if (e.organizer) lines.push(`🏛️ ${L.organizer} ${e.organizer}`);
  if (audience) lines.push(`👥 ${L.forWhom} ${audience}`);
  if (apply) lines.push(`✍️ ${L.howToApply} ${apply}`);
  const link = c.apply_url || e.official_url;
  if (link) lines.push(CSB ? `🔗 ${L.moreInfo} ${link}` : `🔗 ${link}`);
  if (desc) { lines.push(''); lines.push(desc); }
  lines.push('');
  let cta = (copy.cta || '').trim().replace(/^👉\s*/, '');
  if (!cta || ticketsLimited(e) === false && (CSB ? /weź bliskich|wezmë blëskich|zabezpiecz bilety|zabezpieczë biletë|zabezpieczë bilietë/i : /weź bliskich|zabezpiecz bilety/i).test(cta)) cta = L.ctaContest;
  if (kind !== 'main') {
    cta = cta.replace(CSB ? new RegExp('\\s*[—–-]\\s*' + URGENCY_RE + '\\s*[.!]?$', 'i') : /\s*[—–-]\s*(to już\s+)?(pojutrze|jutro|dzi[śs]|za tydzień|za dwa dni|za \d+ dni)\s*[.!]?$/i, '').replace(/[.!]?$/, '');
    cta += ' — ' + urgencyPhrase(kind, daysLeft);
  }
  cta = '👉 ' + cta;
  lines.push(cta);
  lines.push('');
  lines.push(hashtags(e).join(' '));
  lines.push(SUPPORT_LINE);
  // ostatnia ochrona: żadna linia (poza tytułem wydarzenia ze źródła, linkami i hashtagami) nie może mówić o nagrodach
  return lines.filter(l => !l || /^🔗|^#|^https?:/.test(l) || l === lines[0] || !contest.hasPrizeWords(l) || l.includes(String(e.title || '\u0000'))).join('\n');
}

/** Konkurs: zdania o nagrodach wypadają z tekstu Groka ZANIM trafi do walidacji (walidacja i tak odrzuca resztki słów o nagrodach). */
function stripPrizesFromCopy(copy, e) {
  if (!copy || !contest.isContest(e)) return copy;
  const out = { ...copy };
  for (const k of ['title', 'description', 'cta']) if (typeof out[k] === 'string') out[k] = contest.stripPrizeSentences(out[k]).text;
  if (!out.description) out.description = fallbackCopy(e).description;
  if (!out.title) out.title = String(e.title || '').trim();
  return out;
}

function composePost(e, copy, kind = 'main', daysLeft = null) {
  copy = stripPrizesFromCopy(copy, e);
  const problems = validateCopy(copy, e);
  if (problems.length) { const err = new Error('COPY_INVALID: ' + problems.join('; ')); err.code = 'COPY_INVALID'; throw err; }
  if (contest.isContest(e)) return composeContestPost(e, copy, kind, daysLeft);
  // przyciski typu „kup bilet” (listy w serwisach biletowych) nie są informacją o biletach: przy linku do biletyny – „Bilety online: biletyna.pl”, w innym razie tekst domyślny
  let tickets = e.tickets_info || TICKETS_DEFAULT;
  let priceShown;
  if (!CSB) {
    if (/^\s*(kup bilety?|bilety|kup teraz)\s*[.!]?\s*$/i.test(tickets)) tickets = /^https?:\/\/(www\.)?biletyna\.pl\//i.test(e.official_url || '') ? 'Bilety online: biletyna.pl' : TICKETS_DEFAULT;
    priceShown = e.price_text && !plain(tickets).includes(plain(e.price_text));
  } else {
    if (/^\s*(kup bilety?|bilety|kup teraz)\s*[.!]?\s*$/i.test(tickets)) tickets = /^https?:\/\/(www\.)?biletyna\.pl\//i.test(e.official_url || '') ? L.ticketsOnline : TICKETS_DEFAULT;
    // domyślna informacja z bazy („Informacja o biletach u organizatora”) → kaszubska wersja; inne napisy ze źródła zostają dosłownie
    tickets = tickets === TICKETS_DEFAULT ? L.ticketsDefault : (K.ticketsKsz(tickets) !== tickets ? K.ticketsKsz(tickets) : K.safeTranslation(tickets, copy.tr && copy.tr.tickets));
  }
  const priceTxt = CSB ? (e.price_text ? (K.priceNumeric(e.price_text) || K.safeTranslation(e.price_text, copy.tr && copy.tr.price)) : null) : e.price_text;
  if (CSB) priceShown = priceTxt && !plain(tickets).includes(plain(priceTxt)); // bez powtórzeń typu „wolny – wolny, zapisy” // bez powtórzeń typu „wolny – wolny, zapisy”
  const lines = [];
  lines.push(hookLine(copy, kind, daysLeft));
  lines.push('');
  lines.push(dateTimeLine(e));
  lines.push(`📍 ${[e.venue, e.town].filter(Boolean).join(', ')}`);
  lines.push(`🎟️ ${priceShown ? priceTxt + ' – ' : ''}${tickets}`);
  if (e.official_url) lines.push(CSB ? `🔗 ${L.moreInfo} ${e.official_url}` : `🔗 ${e.official_url}`);
  lines.push('');
  lines.push(copy.description.trim());
  lines.push('');
  lines.push(ctaLine(copy, kind, e, daysLeft));
  lines.push('');
  lines.push(hashtags(e).join(' '));
  lines.push(SUPPORT_LINE);
  return lines.join('\n');
}

module.exports = { composePost, composeContestPost, hashtags, datePl, validateCopy, SUPPORT_LINE, polishWordsOutsideFacts, kashubianWordsOutsideFacts, datePolish, ticketsLimited, defaultCta, fallbackCopy, urgencyPhrase };
