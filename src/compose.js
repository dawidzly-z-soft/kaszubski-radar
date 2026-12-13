'use strict';
/**
 * Składanie treści posta. Fakty (data, godzina, miejsce, bilety, link) wstawia KOD z bazy – nie model.
 * Grok pisze haczyk (title), jedno zdanie „dlaczego / dla kogo” (description) i CTA (cta) – walidowane.
 */
const { plain } = require('./normalize');
const { TICKETS_DEFAULT } = require('./verify');
const contest = require('./contest');

const DAYS = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];
const MONTHS = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
const CAT_TAG = { muzyka: 'koncert', literatura: 'literatura', sztuka: 'kultura', warsztaty: 'warsztaty', nauka: 'wykład', festyny: 'festyn', sport: 'sport', rodzina: 'dladzieci', kaszuby: 'kaszuby', kulinaria: 'kgw', konkursy: 'konkurs', inne: 'pomorskie' };

function datePl(iso) { const d = new Date(iso + 'T12:00:00Z'); return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }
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

/** Fraza pilności zależna od liczby dni do wydarzenia (przypomnienia: 7 → „za tydzień”, 2 → „pojutrze”, 1 → „jutro”, 0 → „dziś”). */
function urgencyPhrase(kind, daysLeft) {
  if (kind === 'reminder_early') return daysLeft == null || daysLeft >= 7 ? 'za tydzień' : `za ${daysLeft} dni`;
  if (kind === 'reminder') return daysLeft === 0 ? 'to już dziś' : daysLeft === 1 ? 'to już jutro' : 'to już pojutrze';
  return '';
}

/** Domyślne CTA (gdy Grok nie zwróci albo tekst nie przejdzie). Bez engagement baitu. */
function defaultCta(kind, e, daysLeft) {
  if (ticketsLimited(e)) {
    if (kind !== 'main') return `👉 Zabezpiecz bilety, zanim się skończą — ${urgencyPhrase(kind, daysLeft)}`;
    return '👉 Zabezpiecz bilety, zanim się skończą';
  }
  if (kind === 'reminder') return `👉 Weź bliskich — ${urgencyPhrase(kind, daysLeft)}`;
  if (kind === 'reminder_early') return `👉 Zapisz datę — ${urgencyPhrase(kind, daysLeft)}`;
  return '👉 Zapisz datę';
}

/** Bezpieczny tekst awaryjny (bez Groka), tylko z faktów wydarzenia – gdy Grok dwa razy nie przejdzie walidacji. */
function fallbackCopy(e) {
  if (contest.isContest(e)) {
    const org = e.organizer ? ` Organizator: ${e.organizer}.` : '';
    return { title: String(e.title || '').trim(), description: `Konkurs${e.town ? ' w miejscowości ' + e.town : ''}.${org} Szczegóły i regulamin na stronie organizatora.`, cta: 'Sprawdź regulamin konkursu' };
  }
  const where = e.town ? `Wydarzenie w miejscowości ${e.town}` : 'Wydarzenie w regionie';
  const org = e.organizer ? `, organizator: ${e.organizer}` : '';
  return { title: String(e.title || '').trim(), description: `${where}${org}. Szczegóły na stronie organizatora.`, cta: '' };
}

function hasEngagementBait(txt) {
  // Zakazane: lajkuj, udostępnij, skomentuj, wpisz TAK, kliknij, oznacz żeby wygrać.
  // Dozwolone przykłady CTA: „Oznacz osobę, z którą idziesz”, „Zapisz datę”, „Weź bliskich”.
  if (/\b(udost[eę]pnij|polub|zalajkuj|skomentuj|napisz w komentarzu|wpisz (tak|nie)|daj (lajka|serduszko|znać w komentarzu)|kliknij|żeby wygra[cć])/i.test(txt)) return true;
  if (/\boznacz\b/i.test(txt) && !/\boznacz (osobę|kogoś|blisk)/i.test(txt)) return true;
  return false;
}

/** Walidacja tekstu od Groka: bez cyfr godzin/cen, bez clickbaitu, długość. */
function validateCopy(copy, e) {
  const problems = [];
  if (!copy || !copy.title || !copy.description) problems.push('brak tytułu/opisu');
  const txt = `${copy.title || ''} ${copy.description || ''} ${copy.cta || ''}`;
  if (/\d{1,2}[:.]\d{2}|\bzł\b|pln/i.test(txt)) problems.push('opis zawiera godzinę lub cenę – fakty wstawia kod');
  if (/\b\d{1,2}(\s*[-–]\s*\d{1,2})?\s+(stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)/i.test(txt)) problems.push('opis zawiera datę – fakty wstawia kod');
  if (/!!|szok|musisz|nie uwierzysz|ostatnia szansa|hit roku/i.test(txt)) problems.push('clickbait');
  if (hasEngagementBait(txt)) problems.push('engagement bait');
  if (/zanim się skończ|ostatnie bilety|zostało tylko/i.test(txt) && !ticketsLimited(e || {}))
    problems.push('sformułowanie o kończących się biletach bez potwierdzenia w źródle');
  // „X zaprasza” tylko, gdy X jest organizatorem
  if (/zaprasza/i.test(txt)) {
    const m = txt.match(/([A-ZŁŚŻŹĆŃÓĘĄ][^\s.,]*(?:\s+[^\s.,]+){0,4})\s+zaprasz/);
    const who = m ? plain(m[1]).split(' ').filter(w => w.length > 3) : [];
    if (!e || !e.organizer || !who.some(w => plain(e.organizer).includes(w))) problems.push('„zaprasza” w imieniu kogoś, kto nie jest podany jako organizator');
  }
  if ((copy.description || '').length > 280) problems.push('opis za długi');
  { const kw = kashubianWordsOutsideFacts(txt, e || {}); if (kw.length) problems.push('tekst po kaszubsku spoza tytułu/nazw ze źródła: ' + kw.join(', ')); }
  // anty-halucynacja: przymiotnik „kaszubski” tylko wtedy, gdy wynika z danych wydarzenia lub tekstu źródła
  const facts = [e && e.title, e && e.event_type, e && e.category, e && e.venue, e && e.town, e && e.organizer, e && e.context].filter(Boolean).join(' ');
  if (/kaszub|kaszëb/i.test(txt) && !/kaszub|kaszëb/i.test(facts)) problems.push('tekst dodaje motyw kaszubski, którego nie ma w danych');
  if (contest.isContest(e || {}) && contest.hasPrizeWords(txt)) problems.push('tekst konkursu wspomina o nagrodach/wygranej – o nagrodach nie piszemy');
  if ((copy.title || '').length > 180) problems.push('haczyk za długi');
  if ((copy.cta || '').length > 140) problems.push('CTA za długie');
  return problems;
}

// Stała linia wsparcia (tekst w kodzie, nie z Groka) – zawsze OSTATNIA linijka, po hashtagach, w postach i przypomnieniach.
const SUPPORT_LINE = 'Wspieraj działanie Kaszubskiego Radaru https://cuplink.to/dawidzly';
// Bot NIE pisze po kaszubsku (decyzja właściciela 01.12.2026): żadnych kaszubskich zwrotów od kodu ani od Groka.
// Kaszubskie nazwy własne i tytuły mogą pojawić się tylko dosłownie tak, jak w danych wydarzenia ze źródła.
const KASHUBIAN_LETTERS = /[ëòôùãéÉËÒÔÙÃ]/;
function kashubianWordsOutsideFacts(text, e) {
  const facts = [e.title, e.venue, e.town, e.organizer, e.event_type].filter(Boolean).join(' ').toLowerCase();
  return (text.match(/[\p{L}-]+/gu) || []).filter(w => KASHUBIAN_LETTERS.test(w) && !facts.includes(w.toLowerCase()));
}

function hookLine(copy, kind, daysLeft) {
  // Zdejmij pilność dopisaną przez model (np. „To już jutro!”) – system stawia właściwą dla rodzaju posta.
  let hook = (copy.title || '').trim().replace(/^(to już\s+)?(pojutrze|jutro|dzi[śs]|za tydzień|za dwa dni|za 2 dni|za [2-7] dni|za siedem dni)[!.,:]?\s*/i, '');
  if (kind !== 'main') { const u = urgencyPhrase(kind, daysLeft); hook = u.charAt(0).toUpperCase() + u.slice(1) + '! ' + hook; }
  return hook;
}

function ctaLine(copy, kind, e, daysLeft) {
  let cta = (copy.cta || '').trim().replace(/^👉\s*/, '');
  if (!cta) return defaultCta(kind, e, daysLeft);
  if (kind !== 'main') {
    // CTA od modelu może mieć inną (błędną) pilność – zdejmujemy ją i stawiamy właściwą dla liczby dni
    cta = cta.replace(/\s*[—–-]\s*(to już\s+)?(pojutrze|jutro|dzi[śs]|za tydzień|za dwa dni|za \d+ dni)\s*[.!]?$/i, '').replace(/[.!]?$/, '');
    cta += ' — ' + urgencyPhrase(kind, daysLeft);
  }
  return '👉 ' + cta;
}

function dateTimeLine(e) {
  let s = `📅 ${datePl(e.start_date)}`;
  if (e.end_date && e.end_date !== e.start_date) s += ' – ' + datePl(e.end_date);
  if (e.start_time) s += `, godz. ${e.start_time}`;
  return s;
}

/** Data po polsku bez dnia tygodnia (termin zgłoszeń). */
function dateShortPl(iso) { const d = new Date(iso + 'T12:00:00Z'); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }

/**
 * Post o KONKURSIE (kategoria „konkursy”): czym jest konkurs, data konkursu/finału, termin zgłoszeń (jeśli źródło podaje),
 * miejsce, organizator, kto może wziąć udział, jak zgłosić / regulamin, link. Nigdy o nagrodach.
 */
function composeContestPost(e, copy, kind, daysLeft) {
  const c = contest.contestDetails(e);
  const desc = contest.stripPrizeSentences(copy.description).text.trim();
  const lines = [];
  lines.push(hookLine(copy, kind, daysLeft));
  lines.push('');
  lines.push(dateTimeLine(e));
  if (c.deadline) lines.push(`📝 Zgłoszenia do: ${/^\d{4}-\d{2}-\d{2}$/.test(c.deadline) ? dateShortPl(c.deadline) : c.deadline}`);
  const place = [e.venue, e.town].filter(Boolean).join(', ');
  if (place) lines.push(`📍 ${place}`);
  if (e.organizer) lines.push(`🏛️ Organizator: ${e.organizer}`);
  if (c.audience) lines.push(`👥 Dla kogo: ${c.audience}`);
  if (c.apply) lines.push(`✍️ Jak zgłosić: ${c.apply}`);
  const link = c.apply_url || e.official_url;
  if (link) lines.push(`🔗 ${link}`);
  if (desc) { lines.push(''); lines.push(desc); }
  lines.push('');
  let cta = (copy.cta || '').trim().replace(/^👉\s*/, '');
  if (!cta || ticketsLimited(e) === false && /weź bliskich|zabezpiecz bilety/i.test(cta)) cta = 'Sprawdź regulamin konkursu';
  if (kind !== 'main') {
    cta = cta.replace(/\s*[—–-]\s*(to już\s+)?(pojutrze|jutro|dzi[śs]|za tydzień|za dwa dni|za \d+ dni)\s*[.!]?$/i, '').replace(/[.!]?$/, '');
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
  if (/^\s*(kup bilety?|bilety|kup teraz)\s*[.!]?\s*$/i.test(tickets)) tickets = /^https?:\/\/(www\.)?biletyna\.pl\//i.test(e.official_url || '') ? 'Bilety online: biletyna.pl' : TICKETS_DEFAULT;
  const priceShown = e.price_text && !plain(tickets).includes(plain(e.price_text)); // bez powtórzeń typu „wolny – wolny, zapisy”
  const lines = [];
  lines.push(hookLine(copy, kind, daysLeft));
  lines.push('');
  lines.push(dateTimeLine(e));
  lines.push(`📍 ${[e.venue, e.town].filter(Boolean).join(', ')}`);
  lines.push(`🎟️ ${priceShown ? e.price_text + ' – ' : ''}${tickets}`);
  if (e.official_url) lines.push(`🔗 ${e.official_url}`);
  lines.push('');
  lines.push(copy.description.trim());
  lines.push('');
  lines.push(ctaLine(copy, kind, e, daysLeft));
  lines.push('');
  lines.push(hashtags(e).join(' '));
  lines.push(SUPPORT_LINE);
  return lines.join('\n');
}

module.exports = { composePost, composeContestPost, hashtags, datePl, validateCopy, SUPPORT_LINE, kashubianWordsOutsideFacts, ticketsLimited, defaultCta, fallbackCopy, urgencyPhrase };
