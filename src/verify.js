'use strict';
/**
 * Weryfikacja wydarzenia przed publikacją (zasady z sekcji 5 i 15 instrukcji).
 * Wejście: event (pola po ekstrakcji Groka), observations[] (to samo wydarzenie w różnych źródłach),
 *          sourceTexts{url: tekst strony} – do sprawdzenia, czy liczby/daty faktycznie występują w źródle.
 * Wynik: { status: 'verified'|'needs_review'|'rejected', reasons[], fields, confidence }
 */
const { plain } = require('./normalize');

const TICKETS_DEFAULT = 'Informacja o biletach u organizatora';
const CANCEL_RE = /odwołan|odwolan|przełożon|przelozon|anulowan|nie odbędzie|nie odbedzie|cancelled|postponed/i;
const POMORSKIE_POWIATY = ['bytowski','chojnicki','człuchowski','gdański','kartuski','kościerski','kwidzyński','lęborski','malborski','nowodworski','pucki','słupski','starogardzki','sztumski','tczewski','wejherowski','gdańsk','gdynia','sopot','słupsk'];

function todayWarsaw() { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date()); }
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const isTime = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s || '');

/** Czy wartość (np. "19:00", "45 zł", "12 grudnia") rzeczywiście występuje w tekście źródła? */
function evidenceFound(snippet, text) {
  if (!snippet) return false;
  const a = plain(snippet), b = plain(text);
  return a.length >= 2 && b.includes(a);
}

function verifyEvent(event, observations = [], sourceTexts = {}, opts = {}) {
  const reasons = []; let status = 'verified';
  const hold = r => { reasons.push('WSTRZYMANE: ' + r); if (status === 'verified') status = 'needs_review'; };
  const reject = r => { reasons.push('ODRZUCONE: ' + r); status = 'rejected'; };
  const today = opts.today || todayWarsaw();
  const f = { ...event };

  // 1. pola obowiązkowe
  if (!f.title || f.title.trim().length < 4) reject('brak nazwy wydarzenia');
  if (!isDate(f.start_date)) reject('brak lub niepoprawna data');
  if (!f.town) hold('brak miejscowości');
  if (!f.venue) hold('brak dokładnego miejsca');
  if (!f.official_url && !(observations[0] && observations[0].source_url)) reject('brak adresu strony źródłowej');
  if (!f.organizer) reasons.push('INFO: brak organizatora w źródle – pole puste (nie zgadujemy)');

  // 2. data/czas – nie wymyślamy
  if (isDate(f.start_date) && f.start_date < today) reject(`wydarzenie już się odbyło (${f.start_date})`);
  if (f.start_time && !isTime(f.start_time)) { reasons.push('INFO: niepoprawny format godziny – usunięto'); f.start_time = null; }

  // 3. status u organizatora
  const allText = Object.values(sourceTexts).join('\n');
  if (f.event_status_src === 'cancelled' || (f.status_evidence && CANCEL_RE.test(f.status_evidence))) reject('wydarzenie odwołane / przełożone');

  // 4. dowody w tekście źródła (anty-halucynacja): data, godzina, cena muszą mieć cytat obecny w źródle
  const ev = f.evidence || {};
  if (Object.keys(sourceTexts).length) {
    if (!evidenceFound(ev.date, allText)) hold('data nie została potwierdzona cytatem ze źródła');
    if (f.start_time && !evidenceFound(ev.time, allText)) { reasons.push('INFO: godzina bez dowodu w źródle – usunięta'); f.start_time = null; }
    if (f.price_text && !evidenceFound(ev.price || f.price_text, allText)) { reasons.push('INFO: cena bez dowodu w źródle – usunięta'); f.price_text = null; }
  }

  // 5. bilety
  if (!f.tickets_info || !String(f.tickets_info).trim()) f.tickets_info = TICKETS_DEFAULT;

  // 6. obszar – województwo pomorskie
  if (f.voivodeship && !/pomorsk/i.test(f.voivodeship) || /zachodniopomorsk|kujawsko/i.test(f.voivodeship || '')) reject('wydarzenie poza województwem pomorskim');
  else if (!f.voivodeship && f.powiat && !POMORSKIE_POWIATY.some(p => plain(f.powiat).includes(plain(p)))) hold('nie potwierdzono, że miejscowość leży w woj. pomorskim');

  // 7. zgodność źródeł
  const obs = observations.filter(o => o && o.extracted);
  const official = obs.filter(o => o.is_official);
  for (const key of ['start_date', 'start_time', 'town']) {
    const vals = [...new Set(obs.map(o => o.extracted[key]).filter(Boolean).map(v => key === 'town' ? plain(v) : v))];
    if (vals.length > 1) hold(`sprzeczne źródła w polu ${key}: ${vals.join(' / ')}`);
  }
  if (!official.length && obs.length < 2) hold('brak źródła oficjalnego i brak drugiego, niezależnego potwierdzenia');

  // 8. pewność
  let confidence = 0.5 + (official.length ? 0.3 : 0) + Math.min(obs.length - 1, 2) * 0.05 + (f.start_time ? 0.05 : 0) + (f.venue ? 0.05 : 0);
  if (status !== 'verified') confidence = Math.min(confidence, 0.5);
  return { status, reasons, fields: f, confidence: Number(Math.min(confidence, 1).toFixed(2)) };
}

/** Logika przypomnień: dokładnie 2 dni przed wydarzeniem, tylko raz, tylko gdy nadal aktualne. */
function reminderDecision(event, publications, opts = {}) {
  const today = opts.today || todayWarsaw();
  const due = new Date(event.start_date + 'T12:00:00Z'); due.setUTCDate(due.getUTCDate() - 2);
  const dueStr = due.toISOString().slice(0, 10);
  const main = publications.find(p => p.kind === 'main' && p.status === 'published');
  const rem = publications.find(p => p.kind === 'reminder' && ['published', 'queued', 'publishing'].includes(p.status));
  if (!main) return { remind: false, reason: 'brak opublikowanego posta głównego' };
  if (rem) return { remind: false, reason: 'przypomnienie już wysłane' };
  if (today !== dueStr) return { remind: false, reason: `termin przypomnienia: ${dueStr}` };
  const daysSinceMain = (new Date(today) - new Date(String(main.published_at).slice(0, 10))) / 864e5;
  if (daysSinceMain < 3) return { remind: false, reason: 'post główny zbyt świeży (< 3 dni) – pomijamy przypomnienie' };
  if (event.event_status_src && event.event_status_src !== 'scheduled') return { remind: false, reason: 'status u organizatora: ' + event.event_status_src };
  return { remind: true, reason: 'termin przypomnienia (2 dni przed); wymagana ponowna weryfikacja źródła przed publikacją' };
}

/** Dobór dzienny – różnorodność i brak zalewania strony. */
function pickForToday(verified, opts = {}) {
  const maxTotal = opts.maxTotal ?? 8, maxPerCategory = opts.maxPerCategory ?? 2, maxPerTown = opts.maxPerTown ?? 2;
  const uncapped = new Set(opts.uncappedCategories || []); // np. 'kaszuby' – bez limitu kategorii (profil strony)
  const sorted = [...verified].sort((a, b) => ((b.kashubian_score || 0) - (a.kashubian_score || 0)) || (a.importance - b.importance) || a.start_date.localeCompare(b.start_date));
  const byCat = new Map(); for (const e of sorted) { if (!byCat.has(e.category)) byCat.set(e.category, []); byCat.get(e.category).push(e); }
  const picked = [], catCount = { ...(opts.catCount || {}) }, townCount = { ...(opts.townCount || {}) }; // opts.*Count = już opublikowane dziś
  // round-robin po kategoriach
  let progress = true;
  while (picked.length < maxTotal && progress) {
    progress = false;
    for (const [cat, list] of byCat) {
      if (picked.length >= maxTotal) break;
      while (list.length) {
        const e = list.shift(); const t = plain(e.town);
        if ((!uncapped.has(cat) && (catCount[cat] || 0) >= maxPerCategory) || (townCount[t] || 0) >= maxPerTown) continue;
        picked.push(e); catCount[cat] = (catCount[cat] || 0) + 1; townCount[t] = (townCount[t] || 0) + 1; progress = true; break;
      }
    }
  }
  // rozłożenie publikacji w ciągu dnia: 08:00–20:00 co ~90 min (scheduled_publish_time w Graph API)
  const slots = picked.map((e, i) => ({ ...e, publish_at_local: `${String(8 + Math.floor(i * 1.5)).padStart(2, '0')}:${i % 2 ? '30' : '00'}` }));
  return { picked: slots, deferred: verified.length - picked.length };
}

module.exports = { verifyEvent, reminderDecision, pickForToday, evidenceFound, TICKETS_DEFAULT };
