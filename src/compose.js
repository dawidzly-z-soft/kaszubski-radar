'use strict';
/**
 * Składanie treści posta. Fakty (data, godzina, miejsce, bilety, link) wstawia KOD z bazy – nie model.
 * Grok pisze tylko tytuł i 1–3 zdania opisu własnymi słowami (prompt w docs/prompts.md), które są walidowane.
 */
const { plain } = require('./normalize');
const { TICKETS_DEFAULT } = require('./verify');

const DAYS = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];
const MONTHS = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
const CAT_TAG = { muzyka: 'koncert', literatura: 'literatura', sztuka: 'kultura', warsztaty: 'warsztaty', nauka: 'wykład', festyny: 'festyn', sport: 'sport', rodzina: 'dladzieci', kaszuby: 'kaszuby', kulinaria: 'kgw', inne: 'pomorskie' };

function datePl(iso) { const d = new Date(iso + 'T12:00:00Z'); return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }
function tag(s) { return '#' + plain(s).replace(/\s+/g, ''); }

function hashtags(e) {
  const t = ['#kaszubskiradar', '#' + CAT_TAG[e.category || 'inne']];
  if (e.town) t.push(tag(e.town));
  if (e.subregion && !/województwo/i.test(e.subregion)) t.push(tag(e.subregion.split('/')[0]));
  t.push('#pomorskie');
  return [...new Set(t)].slice(0, 6);
}

/** Walidacja tekstu od Groka: bez cyfr godzin/cen, bez clickbaitu, długość. */
function validateCopy(copy, e) {
  const problems = [];
  if (!copy || !copy.title || !copy.description) problems.push('brak tytułu/opisu');
  const txt = `${copy.title} ${copy.description}`;
  if (/\d{1,2}[:.]\d{2}|\bzł\b|pln/i.test(txt)) problems.push('opis zawiera godzinę lub cenę – fakty wstawia kod');
  if (/\b\d{1,2}(\s*[-–]\s*\d{1,2})?\s+(stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)/i.test(txt)) problems.push('opis zawiera datę – fakty wstawia kod');
  if (/!!|szok|musisz|nie uwierzysz|ostatnia szansa|hit roku/i.test(txt)) problems.push('clickbait');
  // engagement bait (zasady monetyzacji Meta): wezwania do reakcji/udostępnień/oznaczeń/komentarzy
  if (/\b(udost[eę]pnij|oznacz|polub|zalajkuj|skomentuj|napisz w komentarzu|wpisz (tak|nie)|daj (lajka|serduszko|znać w komentarzu)|kliknij)/i.test(txt)) problems.push('engagement bait');
  // „X zaprasza” tylko, gdy X jest organizatorem
  if (/zaprasza/i.test(txt)) {
    const m = txt.match(/([A-ZŁŚŻŹĆŃÓĘĄ][^\s.,]*(?:\s+[^\s.,]+){0,4})\s+zaprasz/);
    const who = m ? plain(m[1]).split(' ').filter(w => w.length > 3) : [];
    if (!e.organizer || !who.some(w => plain(e.organizer).includes(w))) problems.push('„zaprasza” w imieniu kogoś, kto nie jest podany jako organizator');
  }
  if ((copy.description || '').length > 420) problems.push('opis za długi');
  { const kw = kashubianWordsOutsideFacts(txt, e); if (kw.length) problems.push('tekst po kaszubsku spoza tytułu/nazw ze źródła: ' + kw.join(', ')); }
  // anty-halucynacja: przymiotnik „kaszubski” tylko wtedy, gdy wynika z danych wydarzenia lub tekstu źródła
  const facts = [e.title, e.event_type, e.category, e.venue, e.town, e.organizer, e.context].filter(Boolean).join(' ');
  if (/kaszub|kaszëb/i.test(txt) && !/kaszub|kaszëb/i.test(facts)) problems.push('tekst dodaje motyw kaszubski, którego nie ma w danych');
  if ((copy.title || '').length > 90) problems.push('tytuł za długi');
  return problems;
}

// Stała linia wsparcia (tekst w kodzie, nie z Groka) – zawsze ostatnia linijka przed hashtagami, w postach i przypomnieniach.
const SUPPORT_LINE = 'Wspieraj działanie Kaszubskiego Radaru https://cuplink.to/dawidzly';
// Bot NIE pisze po kaszubsku (decyzja właściciela 01.12.2026): żadnych kaszubskich zwrotów od kodu ani od Groka.
// Kaszubskie nazwy własne i tytuły mogą pojawić się tylko dosłownie tak, jak w danych wydarzenia ze źródła.
const KASHUBIAN_LETTERS = /[ëòôùãéÉËÒÔÙÃ]/;
function kashubianWordsOutsideFacts(text, e) {
  const facts = [e.title, e.venue, e.town, e.organizer, e.event_type].filter(Boolean).join(' ').toLowerCase();
  return (text.match(/[\p{L}-]+/gu) || []).filter(w => KASHUBIAN_LETTERS.test(w) && !facts.includes(w.toLowerCase()));
}

function composePost(e, copy, kind = 'main') {
  const problems = validateCopy(copy, e);
  if (problems.length) { const err = new Error('COPY_INVALID: ' + problems.join('; ')); err.code = 'COPY_INVALID'; throw err; }
  const lines = [];
  lines.push((kind === 'reminder' ? '⏰ Przypomnienie: ' : kind === 'reminder_early' ? '📌 Za tydzień: ' : '') + copy.title.trim());
  lines.push('');
  lines.push(copy.description.trim());
  lines.push('');
  lines.push(`📅 ${datePl(e.start_date)}${e.end_date && e.end_date !== e.start_date ? ' – ' + datePl(e.end_date) : ''}`);
  if (e.start_time) lines.push(`🕒 godz. ${e.start_time}`);                         // brak godziny = brak linii (nie zgadujemy)
  lines.push(`📍 ${[e.venue, e.town].filter(Boolean).join(', ')}`);
  const tickets = e.tickets_info || TICKETS_DEFAULT;
  const priceShown = e.price_text && !plain(tickets).includes(plain(e.price_text)); // bez powtórzeń typu „wolny – wolny, zapisy”
  lines.push(`🎟️ ${priceShown ? e.price_text + ' – ' : ''}${tickets}`);
  if (e.organizer) lines.push(`ℹ️ Organizator: ${e.organizer}`);
  lines.push(`🔗 ${e.official_url}`);
  lines.push('');
  lines.push(SUPPORT_LINE);
  lines.push('');
  lines.push(hashtags(e).join(' '));
  return lines.join('\n');
}

module.exports = { composePost, hashtags, datePl, validateCopy, SUPPORT_LINE, kashubianWordsOutsideFacts };
