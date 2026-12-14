'use strict';
/**
 * Kaszubski tekst postów (decyzja właściciela 13.12.2026: WSZYSTKIE posty Kaszubskiego Radaru piszemy po kaszubsku,
 * standardowa ortografia: ë, ò, ó, ô, ù, ã, ą, é, ł). Tu mieszkają stałe napisy szablonów – jedno miejsce do poprawek.
 * Dane ze źródeł (tytuły, nazwy własne, organizatorzy) zostają dosłownie takie, jak podaje źródło.
 */
const DAYS = ['niedzela', 'pòniedzôłk', 'wtórk', 'strzoda', 'czwiôrtk', 'piątk', 'sobòta'];
const MONTHS_GEN = ['stëcznika', 'gromicznika', 'strumiannika', 'łżëkwiata', 'môja', 'czerwińca', 'lëpińca', 'zélnika', 'séwnika', 'rujana', 'lëstopadnika', 'gòdnika'];
const MONTHS_LOC = ['stëcznikù', 'gromicznikù', 'strumiannikù', 'łżëkwiace', 'môjù', 'czerwińcu', 'lëpińcu', 'zélnikù', 'séwnikù', 'rujanie', 'lëstopadnikù', 'gòdnikù'];
// nazwy kategorii (zatwierdzone przez właściciela) – do hashtagów i tekstów
const CATEGORY = { muzyka: 'Mùzyka', literatura: 'Lëteratura', sztuka: 'Kùńszt', warsztaty: 'Warkòwnie', nauka: 'Nôuka', festyny: 'Festinë', sport: 'Sport', rodzina: 'Rodzëna', kulinaria: 'Kùchniô', konkursy: 'Kònkùrsë', kaszuby: 'Kaszëbë', inne: 'Pòmòrsczé' };

const L = {
  support: 'Wspòmòżë dzejanié Kaszëbsczégò Radaru https://cuplink.to/dawidzly',
  ticketsDefault: 'Wiadła ò bilietach są ù òrganizatora.',
  ticketsOnline: 'Bilietë online: biletyna.pl',
  ticketsFree: 'Wstãp wòlny',
  time: 'gòdz.',
  moreInfo: 'Wicy wiadłów:',
  contestDeadline: 'Zapisë do:',
  organizer: 'Òrganizator:',
  forWhom: 'Dlô kògò:',
  howToApply: 'Jak sã zgłosec:',
  contest: 'Kònkùrs:',
  ctaContest: 'Przeczëtôj regùlamin kònkùrsu',
  ctaSaveDate: 'Zapiszë datã',
  ctaBringFamily: 'Wezmë blëskich',
  ctaTickets: 'Zabezpieczë bilietë, zanim sã skùńczą',
  fbEvent: 'Wëdarzenié',
  fbContest: 'Kònkùrs',
  fbOrganizer: 'Òrganizator:',
  fbMore: 'Wicy wiadłów na stronie òrganizatora.',
  fbContestMore: 'Regùlamin i detale na stronie òrganizatora.',
  digestWhy: 'Wiadła zebralë jesmë z pùblicznëch zdrojów – przed wëjachanim sprawdzë je ù òrganizatora.',
  digestOutside: 'Nie le Kaszëbë – wôrt téż w regionie:',
  digestCtaWeekend: '👉 Zapiszë daty i bądzë na biéżąco z tim, co sã dzeje na Kaszëbach',
  digestCtaMonth: '👉 Zapiszë ten kalãdôrz i bądzë na biéżąco z tim, co sã dzeje na Kaszëbach',
  digestMonthNote: 'To je wëbór: nôprzód wëdarzenia fùl kaszëbsczé.',
};

function pluralWydarzenia(n) {   // „wëdarzenié” – w tekście liczebnika unikamy odmiany: używamy form „wëdarzenié / wëdarzenia”
  return n === 1 ? 'wëdarzenié' : 'wëdarzenia';
}

/** Źródłowe napisy o biletach, które da się pewnie oddać po kaszubsku; reszta zostaje dosłownie ze źródła. */
function ticketsKsz(t) {
  const s = String(t || '').trim();
  if (/^wstęp wolny\.?$/i.test(s)) return L.ticketsFree;
  return s;
}

/**
 * Kaszubskie tłumaczenie (od Groka) wolnego tekstu ze źródła (bilety, „dla kogo”, „jak zgłosić”) wolno przyjąć tylko, gdy zachowuje
 * wszystkie liczby, adresy e-mail i linki z oryginału i nie jest podejrzanie długie; inaczej zostaje oryginał (dosłownie ze źródła).
 */
function safeTranslation(orig, tr) {
  const o = String(orig || '').trim(), t = String(tr || '').trim();
  if (!o || !t) return o;
  const keep = o.match(/\d+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|https?:\/\/\S+|www\.\S+/g) || [];
  if (keep.some(k => !t.includes(k))) return o;
  if (t.length > o.length * 2 + 20) return o;
  return t;
}

/** Do przeglądów (bez Groka): tylko napisy o biletach, które da się pewnie oddać po kaszubsku; reszta jest pomijana. */
/** Cena do przeglądu: tylko czysto liczbowa („20 zł”, „15–25 zł”) – napisy słowne ze źródła pomijamy. */
function priceNumeric(p) { const s = String(p || '').trim(); return s && /\d/.test(s) && !s.replace(/zł|pln|\d|[\s,.–\-\/+]/gi, '') ? s : null; }
function ticketsKszStrict(t) {
  const s = ticketsKsz(t);
  return s !== String(t || '').trim() ? s : null;
}

/**
 * Poprawki właściciela (Dawid, 13.12.2026): źródło = zdrój, źródeł = zdrojów; link = lopk, „tego linka” = „tègò lopkã”; wolny = wòlny („Wstãp wòlny”).
 */
const OWNER_FIX = [
  [/zdrzódłów/giu, 'zdrojów'], [/zdrzódłó/giu, 'zdrojów'],
  [/(?<![\p{L}])zdrzódło(?![\p{L}])/giu, 'zdrój'], [/(?<![\p{L}])zdrzódeł(?![\p{L}])/giu, 'zdrojów'],
  [/(?<![\p{L}])zdrzôdła(?![\p{L}])/giu, 'zdroje'],   // liczba mnoga wg słownika (Gòłąbk, s.428: „zdroje, zdrzôdła pl”)
  // UWAGA: „zdrzódła” (dopełniacz lp. / mianownik lm.) NIE jest już poprawiane na „zdroja” – ta forma nie jest potwierdzona (docs/glossary-csb.md);
  // walidator odrzuca tekst z niepotwierdzoną odmianą, a prompt każe użyć tylko: zdrój / zdroje / zdrojów.
  [/(?<![\p{L}])lënk(ù|a|ã|iem|i|ów)?(?![\p{L}])/giu, 'lopk$1'],
  [/(\b[Ww]stãp\s+)wolny(?![\p{L}])/gu, '$1wòlny'],
];
function ownerFix(s) {
  for (const [re, rep] of OWNER_FIX) s = s.replace(re, (m, ...a) => {
    const r = typeof rep === 'string' ? rep.replace(/\$(\d)/g, (_, i) => a[Number(i) - 1] ?? '') : rep;
    return m[0] === m[0].toUpperCase() && /\p{Lu}/u.test(m[0]) ? r[0].toUpperCase() + r.slice(1) : r;
  });
  return s;
}

/**
 * Pewne, jednoznaczne poprawki drobnych polonizmów i pisowni, które Grok wciąż wstawia (oraz→i, się→sã, jest→je, także→téż)
 * oraz formy, które słownik Gòłąbka (T.1 A–M, docs/glossary-csb.md) pisze inaczej niż nasze wcześniejsze zgadywanki
 * (biletë→bilietë, kalendôrz→kalãdôrz, zgłosëc→zgłosec, publicznëch→pùblicznëch, twórstwò→ùtwórstwò). Cyfry przy słowie blokują zamianę (np. „Bilety24”).
 * „oraz” → „i”: słownik nie zna „òraz” (a „i” / „a téż” zna – s.18, s.547); wcześniejsze „òraz” było niepotwierdzone.
 */
const AUTOFIX = [['oraz', 'i'], ['się', 'sã'], ['jest', 'je'], ['także', 'téż'],
  ['bilety', 'bilietë'], ['biletów', 'bilietów'], ['biletë', 'bilietë'], ['kalendôrz', 'kalãdôrz'], ['zgłosëc', 'zgłosec'], ['publicznëch', 'pùblicznëch'], ['twórstwò', 'ùtwórstwò']];
function autocorrect(text) {
  let s = String(text == null ? '' : text);
  for (const [a, b] of AUTOFIX) s = s.replace(new RegExp('(?<![\\p{L}\\p{N}])' + a + '(?![\\p{L}\\p{N}])', 'giu'), m => m[0] === m[0].toUpperCase() ? b[0].toUpperCase() + b.slice(1) : b);
  return ownerFix(s);
}

// --- wykrywanie polszczyzny w tekście od Groka (post ma być po kaszubsku) ---
// Alfabet kaszubski nie ma liter ę, ś, ć, ź; poniższe słowa są typowo polskie (kaszubskie odpowiedniki: sã, je, dlô, wëdarzenié, rôczimë…).
const POLISH_ONLY_LETTERS = /[ęśćź]/i;
const POLISH_MARKERS = new Set(['się', 'jest', 'oraz', 'który', 'która', 'które', 'którzy', 'zapraszamy', 'zapraszam', 'warto', 'będzie', 'będą', 'można', 'wszystkich', 'dla', 'podczas', 'więcej', 'wydarzenie', 'wydarzenia', 'wspólnie', 'mieszkańców', 'także', 'również', 'jako', 'wszyscy', 'przyjdź', 'zapisz', 'sprawdź', 'bilety', 'koncert', 'spotkanie', 'dzieci', 'rodzinie', 'zabierz', 'zobacz']);
const KSZ_LETTERS = /[ëòôùãé]/i;
function polishWordsOutsideFacts(text, factsText) {
  const facts = String(factsText || '').toLowerCase();
  return [...new Set((String(text).match(/[\p{L}]+/gu) || []).map(w => w.toLowerCase())
    .filter(w => (POLISH_ONLY_LETTERS.test(w) || POLISH_MARKERS.has(w)) && !facts.includes(w)))];
}
function looksKashubian(text) { return KSZ_LETTERS.test(String(text || '')); }

module.exports = { DAYS, MONTHS_GEN, MONTHS_LOC, CATEGORY, L, pluralWydarzenia, ticketsKsz, ticketsKszStrict, priceNumeric, autocorrect, safeTranslation, polishWordsOutsideFacts, looksKashubian };

// ------------------------------------------------------------------ przełącznik języka postów (Dawid, 13.12.2026 22:36)
// POST_LANG=csb → kaszubski (praca z 284120c/c393655); brak zmiennej lub cokolwiek innego → polski, dokładnie jak przed 284120c.
// Domyślnie polski: kaszubski zostaje wyłączony, dopóki właściciel go nie zatwierdzi.
function postLang() { return String(process.env.POST_LANG || 'pl').trim().toLowerCase() === 'csb' ? 'csb' : 'pl'; }
const isCsb = () => postLang() === 'csb';

// Polskie odpowiedniki stałych napisów (stan sprzed 284120c)
const L_PL = {
  support: 'Wspieraj działanie Kaszubskiego Radaru https://cuplink.to/dawidzly',
  ticketsDefault: 'Informacja o biletach u organizatora',
  ticketsOnline: 'Bilety online: biletyna.pl',
  time: 'godz.',
  contestDeadline: 'Zgłoszenia do:',
  organizer: 'Organizator:',
  forWhom: 'Dla kogo:',
  howToApply: 'Jak zgłosić:',
  contest: 'Konkurs:',
  ctaContest: 'Sprawdź regulamin konkursu',
  digestWhy: 'Informacje zebraliśmy z publicznych źródeł – przed wyjściem sprawdź szczegóły u organizatora.',
};
const DAYS_PL = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];
const MONTHS_GEN_PL = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];

module.exports.postLang = postLang;
module.exports.isCsb = isCsb;
module.exports.L_PL = L_PL;
module.exports.DAYS_PL = DAYS_PL;
module.exports.MONTHS_GEN_PL = MONTHS_GEN_PL;
