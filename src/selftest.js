'use strict';
// Przełącznik języka postów: domyślnie polski (POST_LANG nieustawione) → polska wersja testów sprzed 284120c; POST_LANG=csb → testy kaszubskie poniżej.
if (!require('./lang').isCsb()) { require('./selftest.pl.js'); return; }
// Testy offline mechanizmów (bez sieci, bez API). Uruchom: npm test
const assert = require('assert');
const { fingerprint, titleSimilarity } = require('./normalize');
const { findDuplicate, findPublishedDuplicate } = require('./dedupe');
const { verifyEvent, reminderDecision, pickForToday, dailyQuota, splitByPlacePreference } = require('./verify');
const { composePost, validateCopy } = require('./compose');
const { resolveCategory } = require('./symbols');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✔', name); };
const today = '2026-11-29';

const a = { id: 'A', title: 'XV Kaszubski Festiwal Kolęd 2026', start_date: '2026-12-13', town: 'Kartuzy', venue: 'Kartuskie Centrum Kultury, sala widowiskowa', status: 'published' };
const b = { title: 'Koncert: Kaszubski festiwal kolęd', start_date: '2026-12-13', town: 'KARTUZY', venue: 'Kartuskie Centrum Kultury' };
const c = { title: 'Bieg Mikołajkowy', start_date: '2026-12-13', town: 'Kartuzy', venue: 'Stadion Miejski' };

ok('odcisk ignoruje numer edycji, rok, wielkość liter i słowo „koncert”', () => assert.strictEqual(fingerprint(a).key.split('|')[0], fingerprint(b).key.split('|')[0]));
ok('podobieństwo tytułów', () => assert(titleSimilarity(a.title, b.title) > 0.9));
ok('duplikat opublikowanego wydarzenia z innego źródła → duplicate', () => assert.strictEqual(findDuplicate(b, [a]).action, 'duplicate'));
ok('inne wydarzenie tego samego dnia → new', () => assert.strictEqual(findDuplicate(c, [a]).action, 'new'));

const sierKept = { id: '6b807f43-keep', title: 'Jarmark Bożonarodzeniowy w Sierakowicach 2026', start_date: '2026-12-06', start_time: '09:00:00', town: 'Sierakowice', official_url: 'https://na-kaszubach.com/eventy/jarmark-bozonarodzeniowy-w-sierakowicach', status: 'published' };
const sierDup = { id: '308170b0-dup', title: 'Jarmark Bożonarodzeniowy', start_date: '2026-12-06', start_time: '09:00', town: 'Sierakowice', venue: 'rynek w Sierakowicach', official_url: 'https://ck.sierakowice.pl/index.php/2026/11/24/wystawcy-na-jarmark-bozonarodzeniowy-2/', status: 'verified' };
ok('przed publikacją: ten sam jarmark (inne źródło, inny tytuł, ta sama miejscowość+data+godzina) → duplikat', () => {
  const hit = findPublishedDuplicate(sierDup, [sierKept]);
  assert.ok(hit && hit.matchId === sierKept.id, hit && hit.reason);
});
ok('przed publikacją: inny typ wydarzenia tego samego dnia i godziny → nie duplikat', () => {
  assert.strictEqual(findPublishedDuplicate({ ...sierDup, title: 'Koncert kolęd w kościele' }, [sierKept]), null);
});
ok('przed publikacją: ten sam tytuł, ale inna godzina → nie duplikat', () => {
  assert.strictEqual(findPublishedDuplicate({ ...sierDup, start_time: '16:00' }, [sierKept]), null);
});
ok('przed publikacją: to samo w innym mieście → nie duplikat', () => {
  assert.strictEqual(findPublishedDuplicate({ ...sierDup, town: 'Kościerzyna' }, [sierKept]), null);
});

const ev = { title: 'Kaszubski Festiwal Kolęd', start_date: '2026-12-13', start_time: '17:00', town: 'Kartuzy', venue: 'KCK', voivodeship: 'pomorskie', official_url: 'https://kck.kartuzy.pl/x', price_text: '20 zł', evidence: { date: '13 grudnia 2026', time: '17:00', price: '20 zł' } };
const obsOff = [{ is_official: true, source_url: 'https://kck.kartuzy.pl/x', extracted: { start_date: '2026-12-13', start_time: '17:00', town: 'Kartuzy' } }];
const txt = { 'https://kck.kartuzy.pl/x': 'Zapraszamy 13 grudnia 2026 o godz. 17:00. Bilety 20 zł.' };
ok('poprawne wydarzenie z oficjalnego źródła → verified', () => assert.strictEqual(verifyEvent(ev, obsOff, txt, { today }).status, 'verified'));
ok('brak biletów → tekst domyślny', () => assert.strictEqual(verifyEvent(ev, obsOff, txt, { today }).fields.tickets_info, 'Informacja o biletach u organizatora'));
ok('przeszłe → rejected', () => assert.strictEqual(verifyEvent({ ...ev, start_date: '2026-11-01' }, obsOff, txt, { today }).status, 'rejected'));
ok('cena nieobecna w źródle → usunięta', () => assert.strictEqual(verifyEvent({ ...ev, price_text: '35 zł', evidence: { ...ev.evidence, price: '35 zł' } }, obsOff, txt, { today }).fields.price_text, null));
ok('sprzeczne godziny w źródłach → needs_review', () => {
  const obs2 = [...obsOff, { is_official: false, source_url: 'https://portal', extracted: { start_date: '2026-12-13', start_time: '18:00', town: 'Kartuzy' } }];
  assert.strictEqual(verifyEvent(ev, obs2, txt, { today }).status, 'needs_review');
});
ok('tylko portal, 1 źródło → needs_review', () => assert.strictEqual(verifyEvent(ev, [{ ...obsOff[0], is_official: false }], txt, { today }).status, 'needs_review'));
ok('poza województwem → rejected', () => assert.strictEqual(verifyEvent({ ...ev, voivodeship: 'zachodniopomorskie' }, obsOff, txt, { today }).status, 'rejected'));

const pubs = [{ kind: 'main', status: 'published', published_at: '2026-12-01T09:00:00Z' }];
ok('przypomnienie dokładnie 2 dni przed', () => assert.strictEqual(reminderDecision(ev, pubs, { today: '2026-12-11' }).remind, true));
ok('brak przypomnienia w inny dzień', () => assert.strictEqual(reminderDecision(ev, pubs, { today: '2026-12-10' }).remind, false));
ok('brak drugiego przypomnienia', () => assert.strictEqual(reminderDecision(ev, [...pubs, { kind: 'reminder', status: 'published' }], { today: '2026-12-11' }).remind, false));

ok('przypomnienia nadrabiane: 1 dzień przed i w dniu wydarzenia; po wydarzeniu nie; zaplanowany główny (queued) też liczy się po terminie', () => {
  const e = { start_date: '2026-12-14', kashubian_score: 1, event_status_src: 'scheduled' };
  const main = { kind: 'main', status: 'published', published_at: '2026-12-01T15:00:00Z' };
  const d1 = reminderDecision(e, [main], { today: '2026-12-13' });
  assert.deepStrictEqual([d1.remind, d1.kind, d1.daysLeft], [true, 'reminder', 1]);
  const d0 = reminderDecision(e, [main], { today: '2026-12-14' });
  assert.deepStrictEqual([d0.remind, d0.kind, d0.daysLeft], [true, 'reminder', 0]);
  assert.strictEqual(reminderDecision(e, [main], { today: '2026-12-15' }).remind, false, 'po wydarzeniu');
  assert.strictEqual(reminderDecision({ ...e, event_status_src: 'cancelled' }, [main], { today: '2026-12-13' }).remind, false, 'odwołane – nigdy');
  const queued = { kind: 'main', status: 'queued', scheduled_for: '2026-12-02T08:00:00Z' };
  assert.strictEqual(reminderDecision(e, [queued], { today: '2026-12-12', nowMs: Date.parse('2026-12-12T08:00:00Z') }).remind, true);
  const future = { kind: 'main', status: 'queued', scheduled_for: '2026-12-20T08:00:00Z' };
  assert.strictEqual(reminderDecision(e, [future], { today: '2026-12-12', nowMs: Date.parse('2026-12-12T08:00:00Z') }).remind, false);
});
ok('różnorodność: max 2 na kategorię', () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ title: 'K' + i, category: 'muzyka', town: 'T' + i, start_date: '2026-12-1' + (i % 9), importance: 2 }))
    .concat([{ title: 'S', category: 'sport', town: 'X', start_date: '2026-12-12', importance: 2 }]);
  const r = pickForToday(many); assert.strictEqual(r.picked.filter(e => e.category === 'muzyka').length, 2); assert(r.picked.some(e => e.category === 'sport'));
});
ok('kategoria ze słów kluczowych (KGW → kulinaria, kaszubski → kaszuby)', () => {
  assert.strictEqual(resolveCategory({ title: 'Kiermasz KGW Babki z Mirachowa' }), 'kulinaria');
  assert.strictEqual(resolveCategory({ title: 'Wieczór z kaszubską muzyką' }), 'kaszuby');
  assert.strictEqual(resolveCategory({ domain: 'Sport, rajdy, biegi i spływy' }), 'sport');
});
ok('post bez godziny nie zawiera godziny; układ CTA i #kaszubskiradar', () => {
  const { SUPPORT_LINE } = require('./compose');
  const p = composePost({ ...ev, start_time: null, category: 'kaszuby', subregion: 'Kaszuby', tickets_info: 'Informacja o biletach u organizatora', price_text: null }, { title: 'Kòlãdë w Kartuzach', description: 'Chùrë i zespòłë z regionù zaspiéwają kòlãdë w kòscelnym kòrze.' });
  assert(!p.includes('🕒')); assert(!/, gòdz\./.test(p));
  assert(p.includes('#kaszubskiradar'));
  assert(p.includes('📅 niedzela, 13 gòdnika 2026'));
  assert(p.includes('📍 KCK, Kartuzy'));
  assert(p.includes('🎟️ Wiadła ò bilietach są ù òrganizatora.'));
  assert(p.includes('👉 Zapiszë datã'));
  const L = p.split('\n');
  assert.strictEqual(L[L.length - 1], SUPPORT_LINE);
  assert.ok(L[L.length - 2].startsWith('#kaszubskiradar'));
  console.log('\n--- przykładowy post ---\n' + p + '\n-----------------------');
});
ok('bramka kaszubska 11.12.2026: sama miejscowość na Kaszubach (kabaret, stand-up, koncert gwiazdy) = ocena < 2 = nie do publikacji', () => {
  const { kashubianScore, isPublishable } = require('./kashubian');
  for (const [title, town, venue] of [['Kabaret Neo-Nówka – nowy program', 'Kościerzyna', 'Kino Remus'], ['Stand-up: Kuba Wu', 'Rumia', 'Disco Shot\'s'], ['Koncert świąteczny z Alicją Węgorzewską', 'Rumia', 'Hala'], ['Spektakl „Seks dla Opornych”', 'Kartuzy', 'Kartuskie Centrum Kultury'], ['Jarmark Bożonarodzeniowy', 'Wejherowo', 'Plac Wejhera']]) {
    const r = kashubianScore({ title, town, venue, context: 'Menu: Kaszuby · Wydarzenia w regionie kaszubskim' }, 0, { source: { kashubian: true, url: 'https://kaszuby24.pl' } });
    assert.ok(!isPublishable({ kashubian_score: r.score }), `${title}: ${r.score} ${r.reason}`);
  }
});
ok('ocena 2 z fragmentu źródła wymaga potwierdzenia modelu (≥ 2); jawny element kaszubski w tytule/miejscu działa bez modelu; ULKA = edukacja kaszubska', () => {
  const { kashubianScore } = require('./kashubian');
  const e = { title: 'Koncert kolęd', town: 'Kartuzy', venue: 'Kolegiata', context: 'W programie kolędy po kaszubsku w wykonaniu chóru.' };
  assert.strictEqual(kashubianScore(e, 1).score, 1);          // model nie potwierdza → tylko wzmianka
  assert.strictEqual(kashubianScore(e, null).score, 1);
  assert.ok(kashubianScore(e, 2).score >= 2);                 // model potwierdza jawny wątek
  assert.ok(kashubianScore({ title: 'Kolędy po kaszubsku w Kartuzach', town: 'Kartuzy' }, 0).score >= 3);
  assert.ok(kashubianScore({ title: 'Stężyca: Podsumowanie kursu ULKA', town: 'Stężyca' }, 1).score >= 3);
  assert.ok(kashubianScore({ title: 'Wystawa', town: 'Wdzydze Kiszewskie', venue: 'Kaszubski Park Etnograficzny' }, 0).score >= 2);
});
ok('„kup bilet” z listy biletowej nie jest informacją o biletach: biletyna → „Bilety online: biletyna.pl”, inaczej tekst domyślny', () => {
  const base = { ...ev, tickets_info: 'kup bilet', price_text: null };
  const a = composePost({ ...base, official_url: 'https://biletyna.pl/koncert/X' }, { title: 'T', description: 'Kòncert w Kartuzach.' });
  assert.ok(a.includes('🎟️ Bilietë online: biletyna.pl'), a);
  const b = composePost({ ...base, official_url: 'https://example.pl/x' }, { title: 'T', description: 'Kòncert w Kartuzach.' });
  assert.ok(b.includes('🎟️ Wiadła ò bilietach są ù òrganizatora.') && !/kup bilet/i.test(b), b);
});
ok('opis z godziną od modelu → odrzucony', () => assert.throws(() => composePost(ev, { title: 'T', description: 'Start o 17:00' }), /COPY_INVALID/));
ok('engagement bait → odrzucony (polskie i kaszubskie formy)', () => {
  assert(validateCopy({ title: 'Koncert', description: 'Udostępnij znajomym, którzy lubią jazz.' }, { title: 'Koncert' }).some(p => /bait/.test(p)));
  assert(validateCopy({ title: 'Kòncert', description: 'Udostëpnij to znajomim, chtërny lubią jazz.' }, { title: 'Kòncert' }).some(p => /bait/.test(p)));
  assert(validateCopy({ title: 'Kòncert', description: 'Pòlub nasz profil.' }, { title: 'Kòncert' }).some(p => /bait/.test(p)));
});
ok('„X zaprasza” bez organizatora → odrzucony', () => assert(validateCopy({ title: 'Gala', description: 'Nadbałtyckie Centrum Kultury rôczy na galã.' }, { title: 'Gala', organizer: null }).length > 0));
ok('„X zaprasza” gdy X organizatorem → OK', () => assert(validateCopy({ title: 'Gala', description: 'Nadbałtyckie Centrum Kultury rôczy na galã.' }, { title: 'Gala', organizer: 'Nadbałtyckie Centrum Kultury' }).length === 0));
ok('„Rôczimë waji na…” (w imieniu Radaru, bez podmiotu) → OK', () => assert.deepStrictEqual(validateCopy({ title: 'Rôczimë waji na galã.', description: 'Je to spòtkanié dlô wszëtczich.' }, { title: 'Gala', organizer: null }), []));
ok('linia wsparcia: dokładnie raz, zawsze ostatnia (post i przypomnienie); nie z Groka', () => {
  const { SUPPORT_LINE } = require('./compose');
  assert.strictEqual(SUPPORT_LINE, 'Wspòmòżë dzejanié Kaszëbsczégò Radaru https://cuplink.to/dawidzly');
  for (const kind of ['main', 'reminder']) {
    const L = composePost({ ...ev, kashubian_score: 0 }, { title: 'Kòncert kòlãdów', description: 'Wieczór kòlãdów w kòlegiacie.' }, kind).split('\n');
    assert.strictEqual(L.filter(l => l === SUPPORT_LINE).length, 1);
    assert.strictEqual(L[L.length - 1], SUPPORT_LINE);
    assert.ok(L[L.length - 2].startsWith('#kaszubskiradar'));
  }
  assert.deepStrictEqual(validateCopy({ title: 'Kòncert', description: 'Wieczór kòlãdów.' }, { title: 'Kòncert' }), [], 'walidator nie dotyczy stałej linii');
});
ok('od 13.12.2026 posty są PO KASZUBSKU: walidator przepuszcza kaszubski, odrzuca polski spoza tytułu/nazw ze źródła', () => {
  const e0 = { title: 'Kolędy', category: 'muzyka' };
  assert.deepStrictEqual(validateCopy({ title: 'Rôczimë waji na kòlãdë.', description: 'Je to spòtkanié dlô wszëtczich, chtërny lubią spiéwac.', cta: '👉 Zapiszë datã' }, e0), []);
  const pl = validateCopy({ title: 'Zapraszamy was na kolędy.', description: 'Wieczór, który się zapamięta, będzie dla wszystkich.' }, e0);
  assert.ok(pl.some(x => /po polsku/.test(x)), pl.join('|'));
  assert.ok(validateCopy({ title: 'Kòlãdë', description: 'Spòtkanié z wiele muzyką i śpiewem w Kartuzach.' }, e0).some(x => /po polsku/.test(x)), 'ś, ć, ź, ę nie istnieją w alfabecie kaszubskim');
  assert.deepStrictEqual(validateCopy({ title: 'Koncert „Nad Kaszëbama gòrô gwiôzda”', description: 'Rôczimë waji na kòncert.' }, { title: 'Nad Kaszëbama gòrô gwiôzda. Koncert kolęd' }), [], 'tytuł ze źródła (z polskimi literami) może zostać');
  const { autocorrect } = require('./lang');
  assert.strictEqual(autocorrect('Òrganizatorzë oraz chùrë się zbierają, jest fajnie także w niedzelã'), 'Òrganizatorzë i chùrë sã zbierają, je fajnie téż w niedzelã');
  // słownik Gòłąbka (14.12.2026): biliet/bilietë, kalãdôrz, zgłosec, pùbliczny, ùtwórstwò; „Bilety24” (nazwa) zostaje; „zdrzódła” NIE jest zamieniane na „zdroja”
  assert.strictEqual(autocorrect('Biletë i bilety. Bilety24. Kalendôrz, zgłosëc, publicznëch twórstwò'), 'Bilietë i bilietë. Bilety24. Kalãdôrz, zgłosec, pùblicznëch ùtwórstwò');
  assert.strictEqual(autocorrect('z tëch zdrzódła i zdrzôdła'), 'z tëch zdrzódła i zdroje');
  assert.ok(validateCopy({ title: 'Kòncert', description: 'Wiadła z tëch zdrzódła są wôrt.', cta: '👉 Zapiszë datã' }, { title: 'Kòncert' }).some(p => /zdrzód/.test(p)), 'niepotwierdzona odmiana zdrój jest odrzucana');
  assert.ok(!/biletë|kalendôrz/.test(JSON.stringify(require('./lang').L)), 'stałe napisy używają bilietë / kalãdôrz');
  // poprawki właściciela: zdrój/zdrojów, lopk, wòlny
  assert.strictEqual(autocorrect('Wiadła z publicznëch zdrzódłów i zdrzódło. Wstãp wolny. Lënk do kôrtë'), 'Wiadła z pùblicznëch zdrojów i zdrój. Wstãp wòlny. Lopk do kôrtë');
  assert.ok(require('./lang').L.digestWhy.includes('z pùblicznëch zdrojów') && !/zdrzód/.test(require('./lang').L.digestWhy));
});
ok('daty i stałe napisy po kaszubsku (dni, miesiące, godzina, „Wicy wiadłów:”)', () => {
  const { datePl } = require('./compose'), K = require('./lang');
  assert.strictEqual(datePl('2026-12-13'), 'niedzela, 13 gòdnika 2026');
  assert.strictEqual(datePl('2027-06-05'), 'sobòta, 5 czerwińca 2027');
  assert.strictEqual(K.DAYS.length, 7); assert.strictEqual(K.MONTHS_GEN.length, 12); assert.strictEqual(K.MONTHS_LOC.length, 12);
  const p = composePost({ ...ev, tickets_info: 'Wstęp wolny', price_text: null }, { title: 'Kòlãdë w Kartuzach', description: 'Chùrë zaspiéwają kòlãdë.' });
  assert.ok(p.includes('gòdz. 17:00') && p.includes('🎟️ Wstãp wòlny') && p.includes('🔗 Wicy wiadłów: https://kck.kartuzy.pl/x'), p);
  assert.ok(!/godz\.|Wstęp|Zapisz /.test(p));
  // tekst wolny ze źródła: tłumaczenie od Groka tylko gdy zachowuje liczby/linki; inaczej dosłownie ze źródła
  assert.strictEqual(K.safeTranslation('Zapisy do 10 maja, tel. 123 456 789', 'Zapisë do 10 môja, tel. 123 456 789'), 'Zapisë do 10 môja, tel. 123 456 789');
  assert.strictEqual(K.safeTranslation('Zapisy, tel. 123 456 789', 'Zapisë'), 'Zapisy, tel. 123 456 789');
  const p2 = composePost({ ...ev, tickets_info: 'Zapisy pod tel. 123 456 789', price_text: null }, { title: 'Kòlãdë', description: 'Chùrë zaspiéwają kòlãdë.', tr: { tickets: 'Zapisë pòd tel. 123 456 789' } });
  assert.ok(p2.includes('🎟️ Zapisë pòd tel. 123 456 789'), p2);
});
ok('ocena kaszubskości: dowód w tekście wymagany dla ≥2', () => {
  const { kashubianScore } = require('./kashubian');
  assert.strictEqual(kashubianScore({ title: 'XXV Kaszëbsczé Diktando', town: 'Brusy' }).score, 3);
  // BOOST ze źródła: kaszubska instytucja jako źródło ⇒ ≥ 2 (3 gdy model też ≥ 2); zwykłe źródło bez dowodu nie podnosi oceny
  const { isCoreSource } = require('./kashubian');
  const zkp = { name: 'ZKP – komunikaty oddziałów', url: 'https://kaszubi.pl/messages/list' };
  assert.strictEqual(kashubianScore({ title: 'Walne zebranie sprawozdawcze', town: 'Gdynia' }, 0, { source: zkp }).score, 2);
  assert.strictEqual(kashubianScore({ title: 'Walne zebranie sprawozdawcze', town: 'Gdynia' }, 2, { source: zkp }).score, 3);
  assert.strictEqual(kashubianScore({ title: 'Koncert', town: 'Gdańsk' }, 3, { source: { name: 'Opera Leśna', url: 'https://operalesna.pl' } }).score, 1, 'model bez dowodu: maks. 1');
  assert.strictEqual(kashubianScore({ title: 'Koncert', town: 'Luzino' }, 0, { source: { name: 'Gmina Cewice', url: 'https://cewice.pl', kashubian: true } }).score, 1);
  assert.strictEqual(kashubianScore({ title: 'Zimowiska Level Up', town: 'Biały Dunajec' }, 0, { source: { name: 'Gmina Studzienice', url: 'https://studzienice.pl', kashubian: true } }).score, 0, 'źródło kaszubskie, ale miejsce daleko od Kaszub → bez premii');
  assert.strictEqual(kashubianScore({ title: 'Jarmark', town: '' }, 0, { source: { name: 'Gmina Cewice', url: 'https://cewice.pl', kashubian: true } }).score, 1, 'brak miejsca → premia ze źródła');
  assert.ok(isCoreSource({ url: 'https://www.muzeum-kaszubskie.pl/x' }) && isCoreSource({ name: 'Instytut Kaszubski' }) && !isCoreSource({ name: 'Filharmonia Kaszubska', url: 'https://wck.org.pl' }));
  assert.strictEqual(kashubianScore({ title: 'Warsztaty', venue: 'Muzeum Kaszubskie', town: 'Kartuzy' }).score, 2);
  assert.strictEqual(kashubianScore({ title: 'Koncert noworoczny', venue: 'Filharmonia Kaszubska', town: 'Wejherowo' }, 3).score, 1);
  assert.strictEqual(kashubianScore({ title: 'Gala', town: 'Gdańsk' }, 3).score, 1);
});
ok('kolejka: najpierw kaszubskie (score), kategoria „kaszuby” bez limitu 2/dzień', () => {
  const mk = (i, sc, cat, town) => ({ id: 'E' + i, title: 'W' + i, start_date: '2026-12-1' + i, importance: 2, category: cat, town, kashubian_score: sc });
  const q = [mk(1, 0, 'muzyka', 'Gdańsk'), mk(2, 3, 'kaszuby', 'Kartuzy'), mk(3, 3, 'kaszuby', 'Wejherowo'), mk(4, 2, 'kaszuby', 'Puck'), mk(5, 1, 'sport', 'Kartuzy')];
  const { picked } = pickForToday(q.filter(e => e.kashubian_score >= 2), { maxTotal: 3, uncappedCategories: ['kaszuby'] });
  assert.deepStrictEqual(picked.map(e => e.id), ['E2', 'E3', 'E4']);
});
ok('2 przypomnienia dla score 3: wczesne 7 dni przed, końcowe 2 dni przed, bez duplikatów', () => {
  const top = { start_date: '2026-12-14', kashubian_score: 3, event_status_src: 'scheduled' };
  const main = { kind: 'main', status: 'published', published_at: '2026-12-01T15:00:00Z' };
  const d1 = reminderDecision(top, [main], { today: '2026-12-07' });
  assert.deepStrictEqual([d1.remind, d1.kind], [true, 'reminder_early']);
  assert.strictEqual(reminderDecision(top, [main], { today: '2026-12-06' }).remind, false, '8 dni przed – jeszcze nie');
  assert.strictEqual(reminderDecision(top, [main], { today: '2026-12-09' }).kind, 'reminder_early', 'okno do 5 dni przed (cron opuścił dzień)');
  assert.strictEqual(reminderDecision(top, [main], { today: '2026-12-10' }).remind, false, '4 dni przed – za blisko końcowego');
  const early = { kind: 'reminder_early', status: 'published', published_at: '2026-12-07T08:00:00Z' };
  assert.strictEqual(reminderDecision(top, [main, early], { today: '2026-12-08' }).remind, false, 'wczesne tylko raz');
  const d2 = reminderDecision(top, [main, early], { today: '2026-12-12' });
  assert.deepStrictEqual([d2.remind, d2.kind], [true, 'reminder']);
  const fin = { kind: 'reminder', status: 'published', published_at: '2026-12-12T08:00:00Z' };
  assert.strictEqual(reminderDecision(top, [main, early, fin], { today: '2026-12-13' }).remind, false, 'końcowe tylko raz');
  const lateEarly = { kind: 'reminder_early', status: 'published', published_at: '2026-12-10T08:00:00Z' };
  assert.strictEqual(reminderDecision(top, [main, lateEarly], { today: '2026-12-12' }).remind, true, 'przypomnienie końcowe wychodzi mimo świeżego wczesnego (nie tego samego dnia)');
  const sameDay = { kind: 'reminder_early', status: 'published', published_at: '2026-12-12T07:00:00Z' };
  assert.strictEqual(reminderDecision(top, [main, sameDay], { today: '2026-12-12' }).remind, false, 'nie dwa posty tego samego dnia');
  assert.strictEqual(reminderDecision(top, [main, sameDay], { today: '2026-12-13' }).daysLeft, 1, '…ale następnego dnia nadrabiamy (jutro)');
});
ok('score < 3: tylko jedno przypomnienie (2 dni przed); świeży post główny blokuje wczesne', () => {
  const ev2 = { start_date: '2026-12-14', kashubian_score: 2, event_status_src: 'scheduled' };
  const main = { kind: 'main', status: 'published', published_at: '2026-12-01T15:00:00Z' };
  assert.strictEqual(reminderDecision(ev2, [main], { today: '2026-12-07' }).remind, false);
  assert.strictEqual(reminderDecision(ev2, [main], { today: '2026-12-12' }).kind, 'reminder');
  const top = { ...ev2, kashubian_score: 3 };
  const fresh = { kind: 'main', status: 'published', published_at: '2026-12-06T10:00:00Z' };
  assert.strictEqual(reminderDecision(top, [fresh], { today: '2026-12-07' }).remind, true, 'główny 1 dzień temu – przypomnienie i tak wychodzi');
  const today0 = { kind: 'main', status: 'published', published_at: '2026-12-07T10:00:00Z' };
  assert.strictEqual(reminderDecision(top, [today0], { today: '2026-12-07' }).remind, false, 'główny dziś – wczesne dopiero jutro');
  assert.strictEqual(reminderDecision(top, [fresh], { today: '2026-12-09' }).kind, 'reminder_early', '3 dni po głównym, nadal w oknie');
  assert.strictEqual(reminderDecision(top, [fresh], { today: '2026-12-10' }).remind, false, '4 dni przed – po oknie wczesnego, przed końcowym');
});
ok('nagłówek wczesnego przypomnienia + stopka cuplink jako ostatnia linia', () => {
  const { SUPPORT_LINE } = require('./compose');
  const p = composePost({ ...ev, kashubian_score: 3 }, { title: 'Kòlãdë w Kartuzach', description: 'Wieczór kòlãdów w kòlegiacie.' }, 'reminder_early');
  assert.ok(p.startsWith('Za tidzéń! Kòlãdë w Kartuzach'));
  assert.ok(p.includes('👉 Zapiszë datã — za tidzéń'));
  const L = p.split('\n');
  assert.strictEqual(L[L.length - 1], SUPPORT_LINE);
});
ok('tekst awaryjny: bez dat/godzin, przechodzi walidację i kończy się linią wsparcia', () => {
  const { fallbackCopy, SUPPORT_LINE } = require('./compose');
  const ev = { title: 'Gala konkursu', town: 'Wejherowo', organizer: 'Muzeum', start_date: '2026-12-16', start_time: '12:00', venue: 'Muzeum', official_url: 'https://x.pl/a' };
  const fb = fallbackCopy(ev);
  assert.deepStrictEqual(validateCopy(fb, ev), []);
  assert.ok(composePost(ev, fb, 'main').endsWith(SUPPORT_LINE));
});
ok('CTA: dozwolone „Oznacz osobę…”, zakazane udostępnij / zanim się skończą bez źródła, data+godzina w jednej linii', () => {
  assert.deepStrictEqual(validateCopy({ title: 'Wieczór kolęd', description: 'Dlô wszëtczich, chtërny chcą zaspiéwac.', cta: '👉 Òznaczë òsobã, z chtërną jidzesz' }, ev), []);
  assert.ok(validateCopy({ title: 'Koncert', description: 'Udostępnij znajomym, którzy lubią jazz.' }, ev).some(p => /bait/.test(p)));
  assert.ok(validateCopy({ title: 'Kòncert', description: 'Je wôrt przińc.', cta: '👉 Weznij bilietë, zanim sã skùńczą' }, ev).some(p => /kończ/.test(p)));
  assert.deepStrictEqual(validateCopy({ title: 'Kòncert', description: 'Je wôrt przińc.', cta: '👉 Zabezpieczë bilietë, zanim sã skùńczą' }, { ...ev, tickets_info: 'Ograniczona liczba miejsc' }), []);
  const p = composePost(ev, { title: 'Kòlãdë w Kartuzach', description: 'Wieczór dlô wszëtczich, chtërny lubią kòlãdë.' }, 'reminder');
  assert.ok(p.startsWith('Za dwa dni! Kòlãdë w Kartuzach'));
  assert.ok(p.includes('📅 niedzela, 13 gòdnika 2026, gòdz. 17:00'));
  assert(!p.includes('🕒'));
  assert.ok(p.includes('👉 Wezmë blëskich — za dwa dni') || p.includes('👉 Zapiszë datã — za dwa dni') || /👉 .* — za dwa dni/.test(p), p);
  const clash = composePost(ev, { title: 'To je już witro! Promocjô knéżczi', description: 'Dlô lëdzy, chtërny lubią historiã regionù.', cta: '👉 Zapiszë datã' }, 'reminder');
  assert.ok(clash.startsWith('Za dwa dni! Promocjô knéżczi'), clash);
  assert.ok(!/Za dwa dni! To je (już|ju)/.test(clash));
  assert.ok(clash.includes('👉 Zapiszë datã — za dwa dni'));
  const earlyCta = composePost(ev, { title: 'Za tidzéń! Promocjô knéżczi', description: 'Dlô lëdzy, chtërny lubią historiã regionù.', cta: '👉 Zapiszë datã' }, 'reminder_early');
  assert.ok(earlyCta.startsWith('Za tidzéń! Promocjô knéżczi'));
  assert.ok(earlyCta.includes('👉 Zapiszë datã — za tidzéń'));
});
ok('quota: rozkład 3 postów na 4 sloty, ostatni dobija brak', () => {
  const Q = (hm, already) => dailyQuota({ minutes: Math.floor(hm / 100) * 60 + hm % 100, already, minPosts: 12 });
  assert.strictEqual(dailyQuota({ minutes: 480, already: 0 }).totalSlots, 14, 'sloty co godzinę 08:00–21:00');
  assert.deepStrictEqual([Q(800, 0).slot, Q(800, 0).remainingSlots, Q(800, 0).target], [1, 14, 1]);
  assert.strictEqual(Q(815, 1).target, 0, 'tempo dotrzymane (opóźniony cron do 20 min) → nic ponad kaszubskie');
  assert.strictEqual(Q(1200, 3).target, 2);                 // 12:00: slot 5/14, do tej pory powinno być 5
  assert.strictEqual(Q(1500, 5).target, 2);                 // 15:00: slot 8/14, do tej pory powinno być 7
  assert.strictEqual(Q(1640, 2).target, 7, 'zaległości nadrabiane (pominięte sloty crona)');
  assert.deepStrictEqual([Q(2100, 7).isLast, Q(2100, 7).target], [true, 5], 'ostatni slot dobija cały brak');
  assert.strictEqual(Q(2200, 12).target, 0);
  assert.strictEqual(Q(2200, 9).target, 3, 'spóźniony cron po 21:00 też dobija');
  assert.strictEqual(Q(600, 20).target, 0, 'brak górnego limitu: nadwyżka nie szkodzi');
});
ok('portal, 1 źródło, wydarzenie kaszubskie z datą/miejscem → verified', () => {
  const r = verifyEvent({ ...ev, kashubian_score: 3 }, [{ ...obsOff[0], is_official: false }], txt, { today });
  assert.strictEqual(r.status, 'verified');
});
ok('ocena ≥ 1: brak miejsca i jedno źródło nieoficjalne NIE wstrzymuje (sama miejscowość); ocena 0 nadal wstrzymana', () => {
  const portal = [{ ...obsOff[0], is_official: false }];
  for (const sc of [1, 2, 3]) assert.strictEqual(verifyEvent({ ...ev, venue: null, kashubian_score: sc }, portal, txt, { today }).status, 'verified', 'ocena ' + sc);
  assert.strictEqual(verifyEvent({ ...ev, venue: null, kashubian_score: 0 }, portal, txt, { today }).status, 'needs_review');
  // twarde blokady zostają także dla ocen ≥ 1: brak cytatu daty, sprzeczne źródła
  assert.strictEqual(verifyEvent({ ...ev, kashubian_score: 3, evidence: { ...ev.evidence, date: '31 lutego' } }, obsOff, txt, { today }).status, 'needs_review');
  const obs2 = [...obsOff, { is_official: false, source_url: 'https://portal', extracted: { start_date: '2026-12-13', start_time: '18:00', town: 'Kartuzy' } }];
  assert.strictEqual(verifyEvent({ ...ev, kashubian_score: 3 }, obs2, txt, { today }).status, 'needs_review');
});
ok('ogłoszenia administracyjne (Czyste Powietrze, mammografia) odrzucane przy ocenie 0–1', () => {
  assert.strictEqual(verifyEvent({ ...ev, title: 'Spotkanie informacyjne dot. programu Czyste Powietrze', kashubian_score: 1 }, obsOff, txt, { today }).status, 'rejected');
  assert.strictEqual(verifyEvent({ ...ev, title: 'Bezpłatna mammografia dla kobiet 45-74 lata', kashubian_score: 1 }, obsOff, txt, { today }).status, 'rejected');
  assert.strictEqual(verifyEvent({ ...ev, title: 'Sesja Nadzwyczajna Rady Gminy Somonino', kashubian_score: 1 }, obsOff, txt, { today }).status, 'rejected');
  assert.strictEqual(verifyEvent({ ...ev, title: 'Kiermasz bożonarodzeniowy', kashubian_score: 1 }, obsOff, txt, { today }).status, 'verified');
});
ok('konkursy szkolne/recytatorskie: tytuł po kaszubsku = 3, „Rodnô Mòwa” = 3, szkolny konkurs na Kaszubach = 1', () => {
  const { kashubianScore } = require('./kashubian');
  assert.strictEqual(kashubianScore({ title: 'Serdeczno rôczimë do ùdzélu w kònkùrsu Méster Bëlnégò Czëtaniô', town: 'Wejherowo' }).score, 3);
  assert.strictEqual(kashubianScore({ title: 'Finał Konkursu Recytatorskiego Literatury Kaszubskiej „Rodnô Mòwa”', town: 'Chmielno' }).score, 3);
  assert.strictEqual(kashubianScore({ title: 'Szkolny konkurs recytatorski', town: 'Kartuzy' }).score, 1);
  assert.strictEqual(kashubianScore({ title: 'Szkolny konkurs recytatorski', town: 'Gdynia' }).score, 0);
});
ok('z jednego miejsca tylko najwyższa ocena kaszubskości; niekaszubskie z NCK idą do rezerwy', () => {
  const nck = (i, sc, title, date) => ({ id: 'N'+i, title, organizer: 'Nadbałtyckie Centrum Kultury', venue: 'NCK – Ratusz', town: 'Gdańsk', start_date: date, kashubian_score: sc, category: 'inne', importance: 2 });
  const kart = { id: 'K1', title: 'Tatczëzna', organizer: 'Muzeum Kaszubskie', venue: 'Muzeum Kaszubskie', town: 'Kartuzy', start_date: '2026-12-08', kashubian_score: 3, category: 'kaszuby', importance: 2 };
  const { lead, reserve } = splitByPlacePreference([
    nck(1, 0, 'Gala wolontariatu', '2026-12-04'),
    nck(2, 0, 'EUROSHORTS', '2026-12-05'),
    nck(3, 3, 'Wieczór kaszubski w NCK', '2026-12-20'),
    kart,
  ]);
  assert.deepStrictEqual(lead.map(e => e.id).sort(), ['K1', 'N3']);
  assert.deepStrictEqual(reserve.map(e => e.id).sort(), ['N1', 'N2']);
  assert.ok(lead[0].start_date <= lead[1].start_date, 'w grupie wiodącej bliższe terminy pierwsze');
});
ok('motyw kaszubski tylko w kontekście źródła: walidacja i composePost dają ten sam wynik', () => {
  const e = { id: 'C1', title: 'Koncert kolęd', town: 'Wejherowo', start_date: '2026-12-20', category: 'muzyka', tickets_info: 'Informacja o biletach u organizatora' };
  const c = { title: 'Kòncert kòlãdów w Wejherowie', description: 'Kòlãdë pò pòlskù i pò kaszëbskù w wëkònanim chùrù.' };
  assert.ok(validateCopy(c, e).length, 'bez kontekstu tekst ma być odrzucony');
  assert.throws(() => composePost(e, c), /COPY_INVALID/);
  const withCtx = { ...e, context: 'W programie kolędy kaszubskie.' };
  assert.deepStrictEqual(validateCopy(c, withCtx), []);
  assert.ok(composePost(withCtx, c).includes('kaszëbskù'));
});
console.log(`\n${n} testów OK`);
