'use strict';
/**
 * Weryfikacja wydarzenia przed publikacją (zasady z sekcji 5 i 15 instrukcji).
 * Wejście: event (pola po ekstrakcji Groka), observations[] (to samo wydarzenie w różnych źródłach),
 *          sourceTexts{url: tekst strony} – do sprawdzenia, czy liczby/daty faktycznie występują w źródle.
 * Wynik: { status: 'verified'|'needs_review'|'rejected', reasons[], fields, confidence }
 */
const { plain } = require('./normalize');

const TICKETS_DEFAULT = 'Informacja o biletach u organizatora';
const CANCEL_RE = /odwołan|odwolan|przełożon|przelozon|anulowan|(?<!\p{L})nie\s+(?:odbędzie|odbedzie)|cancelled|postponed/iu;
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

/** Ogłoszenia administracyjne / nie-wydarzenia (np. program Czyste Powietrze, mammografia, głosowanie w budżecie obywatelskim).
 *  Nie są wydarzeniami kulturalnymi – odrzucamy je (dotyczy ocen kaszubskości 0–1; ocena ≥ 2 zawsze przechodzi dalej). */
const ADMIN_RE = /czyste powietrze|mammograf|budzet obywatelsk|glosowani\w* (w ramach|na projekt)|punkt\w* (informacyjn|konsultacyjn)|dyzur\w* (radnego|urzedu|punktu)|oferta pracy|nabor na stanowisko|przetarg|konsultacje spoleczn|sesj\w* (nadzwyczajn\w* |zwyczajn\w* )?rady|szczepieni|badania (profilaktyczn|bezplatn)/;
function isAdministrative(e) { return ADMIN_RE.test(plain([e.title, e.event_type].filter(Boolean).join(' '))); }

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
  // Ocena kaszubskości ≥ 1: brak dokładnego miejsca nie wstrzymuje (jest miejscowość + adres źródła); w poście zostaje sama miejscowość – niczego nie zgadujemy.
  if (!f.venue) { if ((f.kashubian_score || 0) >= 1 && f.town) reasons.push('INFO: brak dokładnego miejsca w źródle – w poście sama miejscowość (nie zgadujemy)'); else hold('brak dokładnego miejsca'); }
  if ((f.kashubian_score || 0) < 2 && isAdministrative(f)) reject('ogłoszenie administracyjne/urzędowe, nie wydarzenie kulturalne');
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
  if (!official.length && obs.length < 2) {
    // Dla wydarzeń kaszubskich (ocena ≥ 1) jedno publiczne źródło wystarczy, JEŚLI są data (z cytatem w źródle – krok 4) i miejscowość.
    // Inaczej mechanizm wstrzymywał np. koncerty i jarmarki z kalendarzy regionalnych, czekając na drugie potwierdzenie.
    // Nadal wstrzymujemy: sprzeczne źródła, możliwy duplikat, brak cytatu daty, poza woj. pomorskim, odwołane.
    if ((f.kashubian_score || 0) >= 1 && f.town && isDate(f.start_date))
      reasons.push('INFO: jedno źródło nieoficjalne, ale wydarzenie kaszubskie ma datę i miejscowość – dopuszczone do kolejki');
    else hold('brak źródła oficjalnego i brak drugiego, niezależnego potwierdzenia');
  }

  // 8. pewność
  let confidence = 0.5 + (official.length ? 0.3 : 0) + Math.min(obs.length - 1, 2) * 0.05 + (f.start_time ? 0.05 : 0) + (f.venue ? 0.05 : 0);
  if (status !== 'verified') confidence = Math.min(confidence, 0.5);
  return { status, reasons, fields: f, confidence: Number(Math.min(confidence, 1).toFixed(2)) };
}

/**
 * Przypomnienia:
 *   • każde opublikowane wydarzenie (ocena 1–3): przypomnienie końcowe ('reminder') 2 dni przed; zgubiony slot nadrabiamy 1 dzień przed i w dniu wydarzenia (o ile się nie odbyło),
 *   • wydarzenia typowo kaszubskie (kashubian_score ≥ earlyMinScore, domyślnie 3): dodatkowo wczesne ('reminder_early') 7 dni przed
 *     (okno: 7–5 dni przed).
 * Zawsze: najwyżej jedno przypomnienie danego rodzaju, nie w tym samym dniu co poprzedni post o tym wydarzeniu
 * (post główny lub wczesne przypomnienie; PRZYPOMNIENIA NIE PODLEGAJĄ limitom 3/przebieg i 12/dobę), status u organizatora = scheduled; przed publikacją kod ponownie sprawdza źródło.
 * Zwraca { remind, kind, reason }.
 */
const daysDiff = (a, b) => Math.round((new Date(a + 'T12:00:00Z') - new Date(b + 'T12:00:00Z')) / 864e5);
/** Post główny „obowiązuje”, gdy opublikowany albo zaplanowany na termin, który już minął. */
function mainDone(p, nowMs) {
  if (p.kind !== 'main') return false;
  if (p.status === 'published') return true;
  return p.status === 'queued' && p.scheduled_for && new Date(p.scheduled_for).getTime() <= nowMs;
}
const postDay = p => String(p.published_at || p.scheduled_for || '').slice(0, 10);
function reminderDecision(event, publications, opts = {}) {
  const today = opts.today || todayWarsaw();
  const nowMs = opts.nowMs ?? Date.now();
  // Przypomnienia mają wychodzić ZAWSZE (decyzja właściciela 11.12.2026): okno końcowe obejmuje też dzień przed i dzień wydarzenia
  // (nadrabianie zgubionego slotu, o ile wydarzenie się jeszcze nie odbyło); odstęp od poprzedniego posta = tylko „nie tego samego dnia”.
  const earlyMinScore = opts.earlyMinScore ?? 3, earlyDays = opts.earlyDays ?? 7, finalDays = opts.finalDays ?? 2, minGap = opts.minGapDays ?? 1;
  const earlyCatchUp = opts.earlyCatchUpDays ?? 2;                    // wczesne: okno 7..5 dni przed
  const sent = k => publications.find(p => p.kind === k && ['published', 'queued', 'publishing'].includes(p.status));
  const main = publications.find(p => mainDone(p, nowMs));
  if (!main) return { remind: false, kind: null, reason: 'brak opublikowanego posta głównego' };
  if (event.event_status_src && event.event_status_src !== 'scheduled') return { remind: false, kind: null, reason: 'status u organizatora: ' + event.event_status_src };
  if (sent('reminder')) return { remind: false, kind: null, reason: 'przypomnienie już wysłane' };
  const left = daysDiff(event.start_date, today);                     // ile dni do wydarzenia
  if (left < 0) return { remind: false, kind: null, reason: 'wydarzenie już się odbyło' };
  const early = sent('reminder_early');
  const lastPost = [main, early].filter(Boolean).map(postDay).filter(Boolean).sort().pop();
  const gapOk = !lastPost || daysDiff(today, lastPost) >= minGap;
  const isTop = (event.kashubian_score || 0) >= earlyMinScore;
  // przypomnienie końcowe: 2 dni przed; jeśli slot się zgubił – nadrabiamy 1 dzień przed i w dniu wydarzenia
  if (left <= finalDays && left >= 0) {
    if (!gapOk) return { remind: false, kind: 'reminder', daysLeft: left, reason: `poprzedni post o tym wydarzeniu wyszedł dziś – przypomnienie w następnym dniu${left > 0 ? '' : ' (już po terminie)'}` };
    return { remind: true, kind: 'reminder', daysLeft: left, reason: `przypomnienie końcowe (${left === finalDays ? finalDays + ' dni przed' : 'nadrabianie: ' + left + ' dni przed'}); wymagana ponowna weryfikacja źródła` };
  }
  // wczesne przypomnienie: tylko typowo kaszubskie, 7 dni przed (okno 7..5, nadrabianie zgubionego slotu)
  if (isTop && !early && left <= earlyDays && left >= earlyDays - earlyCatchUp) {
    if (!gapOk) return { remind: false, kind: 'reminder_early', daysLeft: left, reason: 'post główny wyszedł dziś – wczesne przypomnienie w następnym dniu' };
    return { remind: true, kind: 'reminder_early', daysLeft: left, reason: `wczesne przypomnienie (${left} dni przed, wydarzenie typowo kaszubskie); wymagana ponowna weryfikacja źródła` };
  }
  const next = isTop && !early && left > earlyDays ? `wczesne za ${left - earlyDays} dni` : `końcowe za ${Math.max(0, left - finalDays)} dni`;
  return { remind: false, kind: null, reason: `jeszcze nie pora (do wydarzenia ${left} dni; ${next})` };
}

/** Dobór dzienny – różnorodność i brak zalewania strony. */
/**
 * Tempo minimum dziennego (decyzja 11.12.2026: minimum 12 postów na dobę, bez górnego limitu).
 * Sloty crona: co slotStep minut od slotFrom do slotTo (domyślnie co godzinę 08:00–21:00 = 14 slotów). Oczekiwana liczba postów „do tej pory” rośnie
 * równomiernie: expected = ceil(minPosts × numer_slotu / liczba_slotów). target = ile postów trzeba dołożyć TERAZ, żeby dotrzymać tempa
 * (przy zaległościach rośnie samo – nadrabianie po pominiętym przez GitHub cronie). W ostatnim slocie (i po nim) target = cały brak do minimum.
 * `already` = wszystkie dzisiejsze posty (główne + przypomnienia + przeglądy). Slot „należy” do przebiegu do `tolerance` minut po czasie startu (opóźnienia crona).
 * @param {{minutes:number, already?:number, minPosts?:number, slotFrom?:number, slotTo?:number, slotStep?:number, tolerance?:number}} o minutes = minuty od północy (czas warszawski)
 */
function dailyQuota({ minutes, already = 0, minPosts = 12, slotFrom = 480, slotTo = 1260, slotStep = 60, tolerance = 20 } = {}) {
  const slots = []; for (let t = slotFrom; t <= slotTo; t += slotStep) slots.push(t);
  const total = slots.length;
  const remainingSlots = Math.max(1, slots.filter(t => t >= minutes - tolerance).length);
  const idx = total - remainingSlots + 1;                       // numer bieżącego slotu (1..total)
  const needed = Math.max(0, minPosts - already);
  const isLast = remainingSlots === 1;
  const expected = isLast ? minPosts : Math.ceil(minPosts * idx / total);
  const target = isLast ? needed : Math.max(0, expected - already);
  return { remainingSlots, slot: idx, totalSlots: total, expected, needed, target, isLast };
}

/** Klucz miejsca/organizatora: najpierw organizator, potem miejsce, potem miejscowość. */
function placeKey(e) { return plain(e.organizer || e.venue || e.town || '') || 'inne'; }

/**
 * Z jednego miejsca/organizatora bierzemy tylko wydarzenia o NAJWYŻSZEJ ocenie kaszubskości,
 * o ile ta ocena jest ≥ minLeadScore (domyślnie 2). Pozostałe (słabsze z tego miejsca oraz niekaszubskie)
 * trafiają do rezerwy – publikowane tylko, gdy brakuje do dziennego minimum.
 * W ramach grupy wiodącej: najpierw najbliższe terminy.
 */
function splitByPlacePreference(events, minLeadScore = 2) {
  const groups = new Map();
  for (const e of events) {
    const k = placeKey(e);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  const lead = [], reserve = [];
  for (const list of groups.values()) {
    const max = Math.max(0, ...list.map(e => e.kashubian_score || 0));
    if (max >= minLeadScore) {
      for (const e of list) ((e.kashubian_score || 0) === max ? lead : reserve).push(e);
    } else reserve.push(...list);
  }
  const byDate = (a, b) => a.start_date.localeCompare(b.start_date) || ((b.kashubian_score || 0) - (a.kashubian_score || 0));
  return { lead: lead.sort(byDate), reserve: reserve.sort(byDate) };
}

function pickForToday(verified, opts = {}) {
  const maxTotal = opts.maxTotal ?? 8, maxPerCategory = opts.maxPerCategory ?? 2, maxPerTown = opts.maxPerTown ?? 2;
  const uncapped = new Set(opts.uncappedCategories || []); // np. 'kaszuby' – bez limitu kategorii (profil strony)
  const sorted = opts.keepOrder ? [...verified] : [...verified].sort((a, b) => ((b.kashubian_score || 0) - (a.kashubian_score || 0)) || a.start_date.localeCompare(b.start_date) || (a.importance - b.importance));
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

module.exports = { isAdministrative, verifyEvent, reminderDecision, pickForToday, dailyQuota, splitByPlacePreference, placeKey, evidenceFound, TICKETS_DEFAULT };
