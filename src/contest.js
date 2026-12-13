'use strict';
/**
 * Kategoria „Konkursy” (decyzja właściciela 13.12.2026): piszemy o konkursie jako wydarzeniu, NIGDY o nagrodach.
 * - rozpoznanie konkursu (tytuł / rodzaj / kategoria),
 * - rozpoznanie ogłoszenia wyników zakończonego konkursu (to nie jest nadchodzące wydarzenie),
 * - usuwanie zdań o nagrodach z tekstów (ochrona po Groku),
 * - szczegóły konkursu (termin zgłoszeń, dla kogo, jak zgłosić) trzymane w events.verification.contest – tylko fakty ze źródła.
 */

const CONTEST_RE = /\bkonkurs\w*|\bdyktand\w*|recytator\w*|recytatorsk\w*|\bturniej\w*|\bplebiscyt\w*|\bolimpiad\w*/i;
// wyniki / rozstrzygnięcia / wręczenia – ogłoszenia po zakończonym konkursie
const RESULTS_RE = /wynik\w*|laureat\w*|rozstrzygni\w*|rozstrzygni[eę]t\w*|werdykt\w*|zwyci[eę]zc\w*|wr[eę]czeni\w*|wr[eę]czono|podsumowanie konkursu|nagrodzon\w*|wyr[oó][zż]nion\w*|podzi[eę]kowanie dla uczestnik/i;
// słowa o nagrodach (zdania z nimi wypadają z tekstu konkursu)
const PRIZE_RE_CSB = /n[aô]grod\w*|nagrodz\w*|w[ëy]gr[aôóo]\w*|zw[ëy]c[ãąeę]z\w*|pien[ëi][ãąeę]dz\w*|p[ùu]char\w*|d[ëy]plom\w*|k[ùu]p[òo]n\w*|[ùu]p[òo]minek\w*|f[ùu]ndator\w*|[ùu]f[ùu]ndow\w*|w[ëy]r[óo][zż]ni\w*|nagrodz\w*|nagrodz\w*|nagr[oó]d\b|wygra[cćj]\w*|wygran\w*|zwyci[eę]zc\w*|laureat\w*|\bpul[aęiy]\b|pieni[eę][zż]\w*|bon(?:y|[oó]w|em|ami)?\b|voucher\w*|kupon\w*|upomink\w*|upominek|statuetk\w*|puchar\w*|dyplom\w*|\bmedal\w*|wyr[oó][zż]nieni\w*|\b(?:z[łl])\b.*\bdo wygrania\b|do wygrania|fundator\w*|ufundowa\w*/i;
const PRIZE_RE_PL = /nagrod\w*|nagrodz\w*|nagr[oó]d\b|wygra[cćj]\w*|wygran\w*|zwyci[eę]zc\w*|laureat\w*|\bpul[aęiy]\b|pieni[eę][zż]\w*|bon(?:y|[oó]w|em|ami)?\b|voucher\w*|kupon\w*|upomink\w*|upominek|statuetk\w*|puchar\w*|dyplom\w*|\bmedal\w*|wyr[oó][zż]nieni\w*|\b(?:z[łl])\b.*\bdo wygrania\b|do wygrania|fundator\w*|ufundowa\w*/i;
// tryb polski (domyślny) używa wyrażenia sprzed 284120c; kaszubskie formy nagród tylko przy POST_LANG=csb
const PRIZE_RE = require('./lang').isCsb() ? PRIZE_RE_CSB : PRIZE_RE_PL;

function isContest(e) {
  if (!e) return false;
  if (e.category === 'konkursy') return true;
  return CONTEST_RE.test(String(e.title || '')) || CONTEST_RE.test(String(e.event_type || ''));
}
function isContestLike(text) { return CONTEST_RE.test(String(text || '')); }
/** Ogłoszenie wyników zakończonego konkursu (tytuł mówi o wynikach/laureatach/wręczeniu). */
function isResultsAnnouncement(e) {
  const t = `${e && e.title || ''} ${e && e.event_type || ''}`;
  return CONTEST_RE.test(t) && RESULTS_RE.test(t) || /^\s*(wyniki|laureaci|zwyci[eę]zcy)\b/i.test(t) || /wr[eę]czenie nagr[oó]d/i.test(t);
}

/** Usuwa zdania zawierające słowa o nagrodach. Zwraca { text, removed: [zdania] }. */
function stripPrizeSentences(text) {
  const s = String(text || '');
  if (!s.trim()) return { text: s, removed: [] };
  const parts = s.split(/(?<=[.!?…])\s+|\n+/);
  const keep = [], removed = [];
  for (const p of parts) { if (!p.trim()) continue; (PRIZE_RE.test(p) ? removed : keep).push(p.trim()); }
  return { text: keep.join(' '), removed };
}
function hasPrizeWords(text) { return PRIZE_RE.test(String(text || '')); }

/** Szczegóły konkursu zapisane w verification.contest (albo przekazane wprost). */
function contestDetails(e) {
  const c = (e && ((e.verification && e.verification.contest) || e.contest)) || {};
  const str = v => (typeof v === 'string' && v.trim() && !/^(null|brak)$/i.test(v.trim()) ? v.trim() : null);
  return { deadline: str(c.deadline), audience: str(c.audience), apply: str(c.apply), apply_url: str(c.apply_url) };
}

/** Z pól ekstrakcji Groka robi obiekt szczegółów (tylko niepuste, bez zdań o nagrodach). */
function contestFromExtracted(f) {
  const clean = v => { if (!v || typeof v !== 'string') return null; const r = stripPrizeSentences(v).text.trim(); return r ? r.slice(0, 220) : null; };
  const dl = f.application_deadline && /^\d{4}-\d{2}-\d{2}$/.test(f.application_deadline) ? f.application_deadline : null;
  const url = f.apply_url && /^https?:\/\//i.test(f.apply_url) ? f.apply_url : null;
  const out = { deadline: dl, audience: clean(f.audience), apply: clean(f.apply_info), apply_url: url };
  return Object.values(out).some(Boolean) ? out : null;
}

/** Okno zapowiedzi konkursu (decyzja właściciela 13.12.2026): post o konkursie wychodzi najwcześniej 60 dni przed dniem konkursu/finału. */
const CONTEST_WINDOW_DAYS = 60;
function addDaysIso(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
/** Pierwszy dzień, w którym wolno opublikować zapowiedź konkursu. */
function contestWindowOpens(startDate) { return addDaysIso(startDate, -CONTEST_WINDOW_DAYS); }
/** Czy konkurs jest już w oknie zapowiedzi (≤ 60 dni do start_date). Inne kategorie: zawsze true. */
function contestWindowOpen(e, today) {
  if (!e || e.category !== 'konkursy') return true;
  return !!e.start_date && e.start_date <= addDaysIso(today, CONTEST_WINDOW_DAYS);
}

module.exports = { CONTEST_WINDOW_DAYS, contestWindowOpens, contestWindowOpen, CONTEST_RE, RESULTS_RE, PRIZE_RE, isContest, isContestLike, isResultsAnnouncement, stripPrizeSentences, hasPrizeWords, contestDetails, contestFromExtracted };
