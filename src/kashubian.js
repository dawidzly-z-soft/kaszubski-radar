'use strict';
/**
 * Ocena „kaszubskości” wydarzenia (0–3). Kaszubski Radar skupia się na kulturze Kaszubów jako mniejszości etnicznej.
 *   3 – typowo kaszubskie: język kaszubski, folklor/zespół kaszubski, haft, tabaka, ZKP, Zjazd Kaszubów, msza po kaszubsku…
 *   2 – wyraźny wątek kaszubski (np. wydarzenie w kaszubskiej instytucji, kaszubski motyw w tytule/opisie)
 *   1 – teren Kaszub, ale bez kaszubskiej treści (NIE jest publikowane – decyzja właściciela 11.12.2026)
 *   0 – brak związku
 * PUBLIKACJA (11.12.2026): wyłącznie wydarzenia z oceną ≥ MIN_PUBLISH_SCORE (2), w każdej kategorii i rodzaju posta (post główny, przypomnienia, przeglądy).
 * Sama miejscowość na Kaszubach (Kościerzyna, Kartuzy, Wejherowo…) bez kaszubskiego elementu NIE wystarcza. Ocena 2 z fragmentu źródła („kontekstu”) wymaga
 * potwierdzenia przez model (ocena modelu ≥ 2) – sama wzmianka o Kaszubach obok tytułu (stopka, menu, nazwa portalu) nie wystarcza.
 * Zasada anty-halucynacyjna: ocena ≥ 2 wymaga dowodu w tekście (słowo-klucz w danych wydarzenia lub fragmencie źródła).
 * Ocena modelu może podnieść wynik tylko w granicach dowodu.
 */
const { plain } = require('./normalize');

// kultura/język/organizacje kaszubskie (dopasowanie po plain(): bez polskich znaków, małe litery)
const CULTURE = [
  /kaszeb/, /jezyk\w* kaszub|kaszubsk\w* jezyk/, /po kaszubsku/, /\bzk-?p\b/, /zrzeszeni\w* kaszubsko/, /tabak/, /zjazd\w* kaszubow/,
  /diktand/, /kaszubszczyzn/, /\bstolem/, /\bremus/, /gryf\w* pomorsk/, /mniejszosc\w* kaszub/,
  /kaszubsk\w* (zespol|piesn|haft|tradycj|obrzed|literatur|poezj|koled|muzyk|tan|stroj|gawed|kultur|ksiazk|pisarz|tozsamosc|instrument|kapel)/,
  /(haft|kultur|tradycj|literatur|muzyk|piesn|koled|stroj|tozsamosc|poezj|ksiazk)\w* (\w+ )?kaszub/,
  // konkursy szkolne/recytatorskie kaszubskie (nazwy własne; po plain() znaki ë ò ô ù ã tracą diakrytyki)
  /\bulka\b/, /rodn\w* mow/, /tatczezn/, /mester belneg/, /czetani/, /kaszubsk\w* (konkurs|dyktand|recytac)/, /konkurs\w* \w*\s*(recytatorsk|czytelnicz|literatur)\w* \w*\s*(literatur\w* )?kaszub/,
];
// litery typowe dla pisowni kaszubskiej – tytuł/organizator napisany po kaszubsku (np. „Méster Bëlnégò Czëtaniô”, „Tatczëzna”)
const KASH_LETTERS = /[ëËòÒôÔùÙãÃ]/;
const REGION = [/kaszub/];
// nazwy, w których „kaszubski” nie oznacza kultury kaszubskiej
const NOISE = /kino remus|filharmoni\w* kaszubsk\w*|kaszubsk\w* park\w* krajobrazow\w*|szwajcari\w* kaszubsk\w*|kaszubsk\w* marszrut\w*/g;
// instytucje typowo kaszubskie (dają co najmniej 2, gdy są miejscem lub organizatorem)
const INSTITUTIONS = [
  /muzeum kaszubskie/, /kaszubski park etnograficzny/, /muzeum[- ]wdzydze|wdzydz/, /muzeum pismiennictwa i muzyki kaszubsko/,
  /instytut kaszubski/, /radio kaszebe/, /kaszubski uniwersytet ludowy/, /muzeum zachodniokaszubskie/, /zrzeszenie kaszubsko/,
  /rada jezyka kaszubskiego/, /muzeum ziemi puckiej/,
];
// motywy ludowe – samodzielnie dają 2 tylko razem z kaszubskim kontekstem miejsca
const FOLK = [/zespol\w* (regionaln|folklorystyczn|ludow|piesni i tanca)/, /folklor/, /haft/, /obrzed/, /gawed/, /ludow/, /kolednik/, /tradycj\w* (regionaln|ludow)/];
// miejscowości/gminy kaszubskie (rdzeń Kaszub; lista niewyczerpująca)
const TOWNS = ['kartuzy', 'koscierzyna', 'wejherowo', 'puck', 'bytow', 'brusy', 'sierakowice', 'zukowo', 'somonino', 'stezyca', 'chmielno',
  'szymbark', 'wdzydze', 'lipusz', 'parchowo', 'suleczyno', 'linia', 'luzino', 'szemud', 'przodkowo', 'wladyslawowo', 'jastarnia', 'hel',
  'reda', 'rumia', 'krokowa', 'gniewino', 'leczyce', 'czarna dabrowka', 'studzienice', 'dziemiany', 'karsin', 'stara kiszewa', 'nowa karczma',
  'liniewo', 'lebork', 'cewice', 'nowa wies leborska', 'kosakowo', 'chwaszczyno', 'banino', 'chojnice', 'czersk', 'koczala', 'lipnica',
  'tuchomie', 'borzytuchom', 'kolczyglowy', 'miastko', 'kalisz', 'golubie', 'wiele', 'kamienica krolewska', 'mirachowo', 'goscicino'];

const has = (res, s) => res.some(r => r.test(s));

// Źródła „rdzeniowe”: organizacje i instytucje kaszubskie (ZKP i oddziały, Instytut Kaszubski, KUL, Radio Kaszëbë, RJK, muzea kaszubskie…).
// Wydarzenie z takiego źródła ma ocenę ≥ 2 nawet bez słowa „kaszubski” w tytule (to ten sam dowód co „kaszubska instytucja”).
const CORE_HOSTS = ['kaszubi.pl', 'kul.org.pl', 'instytutkaszubski.pl', 'radiokaszebe.pl', 'rjk.org.pl', 'muzeum-kaszubskie.pl', 'muzeum-wdzydze.gda.pl',
  'muzeum.wejherowo.pl', 'muzeumpuck.pl', 'muzeumbytow.pl', 'skarbnicakaszubska.pl', 'kaszubskieforumkultury.pl', 'zkprumia.pl', 'zkpwejherowo.pl', 'zkppuck.pl',
  'muzeumziemikoscierskiej.com.pl', 'cepr.pl', 'pomerania.org.pl'];
const CORE_NAME = /zrzeszeni\w* kaszubsko|\bzk-?p\b|instytut kaszubski|kaszubski uniwersytet|radio kasz|rada j[eę]zyka kaszubskiego|muzeum kaszubskie|kaszubski park etnograficzny|muzeum zachodniokaszubskie|muzeum ziemi puckiej|muzeum pi[sś]miennictwa i muzyki kaszubsko|kaszubskie forum kultury|muzeum hymnu|muzeum ziemi kościerskiej/i;
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } }
/** Czy źródło to kaszubska organizacja/instytucja (rdzeń profilu)? */
function isCoreSource(src) {
  if (!src) return false;
  const h = hostOf(src.url);
  return (!!h && CORE_HOSTS.some(c => h === c || h.endsWith('.' + c))) || CORE_NAME.test(String(src.name || ''));
}

/** @returns {{score:number, reason:string}} */
function kashubianScore(e, modelScore = null, opts = {}) {
  const core = plain([e.title, e.event_type, e.organizer].filter(Boolean).join(' | ')).replace(NOISE, ' ');
  const place = plain([e.venue, e.town].filter(Boolean).join(' | ')).replace(NOISE, ' ');
  const ctx = plain(e.context || '').replace(NOISE, ' ');
  const town = plain(e.town || '');
  const inTown = TOWNS.some(t => town === t || town.startsWith(t + ' ') || place.includes(t));
  const inst = has(INSTITUTIONS, core + ' | ' + place);
  const mConfirms = Number.isInteger(modelScore) && modelScore >= 2;   // model potwierdza kaszubski element (prompt: ocena ≥ 2 = jawny wątek w tekście o wydarzeniu)
  let kw = 0; const why = [];
  const rawCore = [e.title, e.organizer].filter(Boolean).join(' | ').replace(/filharmoni\w* kaszubsk\w*/gi, ' ');
  if (has(CULTURE, core)) { kw = 3; why.push('kultura/język kaszubski w tytule lub organizatorze'); }
  else if (KASH_LETTERS.test(rawCore)) { kw = 3; why.push('tytuł lub organizator zapisany po kaszubsku'); }
  else if (inst && has(CULTURE, ctx)) { kw = 3; why.push('kaszubska instytucja + kaszubska treść'); }
  else if (inst) { kw = 2; why.push('kaszubska instytucja'); }
  else if (has(CULTURE, place)) { kw = 2; why.push('kaszubski element w miejscu wydarzenia'); }
  else if (has(CULTURE, ctx) && mConfirms) { kw = 2; why.push('kaszubska treść w opisie źródła (potwierdzona przez model)'); }
  else if (has(REGION, core)) { kw = 2; why.push('„kaszubski” w tytule'); }
  else if (inTown && has(FOLK, core)) { kw = 2; why.push('folklor na Kaszubach'); }
  else if (inTown && has(FOLK, ctx) && mConfirms) { kw = 2; why.push('folklor na Kaszubach (potwierdzony przez model)'); }
  else if (has(CULTURE, ctx)) { kw = 1; why.push('wzmianka o Kaszubach przy wydarzeniu, bez potwierdzenia modelu'); }
  else if (inTown || has(REGION, ctx + ' ' + place)) { kw = 1; why.push('teren Kaszub'); }
  // BOOST ze źródła (tylko z dowodem: kaszubska instytucja jako źródło / źródło oznaczone jako kaszubskie w katalogu)
  const m0 = Number.isInteger(modelScore) ? Math.max(0, Math.min(3, modelScore)) : null;
  if (isCoreSource(opts.source)) {
    if (kw < 2) { kw = 2; why.push('źródło: kaszubska organizacja/instytucja'); }
    if (kw === 2 && m0 !== null && m0 >= 2) { kw = 3; why.push('źródło kaszubskie + ocena modelu'); }
  } else if (opts.source && opts.source.kashubian && kw < 1 && (inTown || !town)) { kw = 1; why.push('źródło z obszaru Kaszub'); }
  let score = kw;
  const m = Number.isInteger(modelScore) ? Math.max(0, Math.min(3, modelScore)) : null;
  if (m !== null) {
    if (kw >= 2) score = Math.max(kw, m);                 // dowód jest – model może doprecyzować w górę
    else score = Math.max(kw, Math.min(m, 1));            // brak dowodu w tekście → maks. 1
    if (m !== score) why.push(`model: ${m}`);
  }
  return { score, reason: why.join('; ') || 'brak związku z Kaszubami' };
}

/** Najniższa ocena, od której wydarzenie wolno publikować (post główny, przypomnienie, przegląd). Decyzja właściciela 11.12.2026. */
const MIN_PUBLISH_SCORE = 2;
/** Czy wydarzenie wolno publikować (ocena kaszubskości ≥ min)? */
function isPublishable(e, min = MIN_PUBLISH_SCORE) { return ((e && e.kashubian_score) || 0) >= min; }

/**
 * BRAMKA ZATWIERDZANIA (decyzja właściciela 13.12.2026): automatycznie publikujemy TYLKO wydarzenia z oceną 3 (wyraźnie kaszubskie).
 * Ocena 2 albo niejednoznaczne uzasadnienie → stan „czeka na zgodę” (flaga verification.approval.state = 'awaiting'); ocena 0–1 → blokada.
 * Zgoda właściciela: verification.approval.state = 'approved' (wtedy ocena ≥ 2 przechodzi); odmowa: 'rejected' (blokada).
 * Stan trzymamy we fladze w verification (jsonb), a nie w nowym statusie – bez migracji typu enum.
 */
const AUTO_PUBLISH_SCORE = 3;
const APPROVAL_AWAITING = 'awaiting', APPROVAL_APPROVED = 'approved', APPROVAL_REJECTED = 'rejected';

function approvalOf(e) { const a = e && e.verification && e.verification.approval; return a && typeof a === 'object' ? a : null; }
function approvalState(e) { const a = approvalOf(e); return a ? a.state || null : null; }
function isApproved(e) { return approvalState(e) === APPROVAL_APPROVED; }
function isApprovalRejected(e) { return approvalState(e) === APPROVAL_REJECTED; }

/** Niejednoznaczne uzasadnienie: ocena ≥ 2 oparta na źródle/kontekście, gdy model ocenił wydarzenie niżej (< 2) albo nie potwierdził wzmianki. */
function isAmbiguousReason(e) {
  const r = String((e && e.kashubian_reason) || '');
  if (/bez potwierdzenia modelu/.test(r)) return true;
  const m = /(?:^|;)\s*model:\s*(\d)/.exec(r);
  return !!m && Number(m[1]) < 2;
}

/** Czy wydarzenie wymaga zgody właściciela przed publikacją (ocena 2 albo niejednoznaczne uzasadnienie), o ile nie ma decyzji? */
function needsApproval(e) {
  const s = (e && e.kashubian_score) || 0;
  if (s < MIN_PUBLISH_SCORE) return false;
  if (isApproved(e) || isApprovalRejected(e)) return false;
  return s < AUTO_PUBLISH_SCORE || isAmbiguousReason(e);
}

/** Czy wydarzenie wolno opublikować automatycznie (post główny, przeglądy, kalendarz, publish-one): ocena ≥ 2, brak odmowy, ocena 3 bez niejednoznaczności albo zgoda właściciela. */
function canAutoPublish(e, min = MIN_PUBLISH_SCORE) {
  if (!isPublishable(e, min) || isApprovalRejected(e)) return false;
  if (isApproved(e)) return true;
  return !needsApproval(e);
}

/** Powód wstrzymania (do listy dla właściciela). */
function holdReason(e) {
  const s = (e && e.kashubian_score) || 0;
  const parts = [];
  if (s < AUTO_PUBLISH_SCORE) parts.push(`ocena kaszubskości ${s} (automatycznie tylko 3)`);
  if (isAmbiguousReason(e)) parts.push('niejednoznaczne uzasadnienie oceny');
  return parts.join('; ') || 'czeka na zgodę';
}

module.exports = { kashubianScore, isCoreSource, TOWNS, MIN_PUBLISH_SCORE, isPublishable, AUTO_PUBLISH_SCORE, APPROVAL_AWAITING, APPROVAL_APPROVED, APPROVAL_REJECTED,
  approvalOf, approvalState, isApproved, isApprovalRejected, isAmbiguousReason, needsApproval, canAutoPublish, holdReason };
