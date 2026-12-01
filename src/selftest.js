'use strict';
// Testy offline mechanizmów (bez sieci, bez API). Uruchom: npm test
const assert = require('assert');
const { fingerprint, titleSimilarity } = require('./normalize');
const { findDuplicate } = require('./dedupe');
const { verifyEvent, reminderDecision, pickForToday } = require('./verify');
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
ok('post bez godziny nie zawiera linii z godziną; zawiera #kaszubskiradar', () => {
  const p = composePost({ ...ev, start_time: null, category: 'kaszuby', subregion: 'Kaszuby', tickets_info: 'Informacja o biletach u organizatora', price_text: null }, { title: 'Kolędy po kaszubsku w Kartuzach', description: 'Chóry i zespoły z regionu zaśpiewają kolędy w języku kaszubskim.' });
  assert(!p.includes('🕒')); assert(p.includes('#kaszubskiradar')); console.log('\n--- przykładowy post ---\n' + p + '\n-----------------------');
});
ok('opis z godziną od modelu → odrzucony', () => assert.throws(() => composePost(ev, { title: 'T', description: 'Start o 17:00' }), /COPY_INVALID/));
ok('engagement bait → odrzucony', () => assert(validateCopy({ title: 'Koncert', description: 'Udostępnij znajomym, którzy lubią jazz.' }, { title: 'Koncert' }).some(p => /bait/.test(p))));
ok('„X zaprasza” bez organizatora → odrzucony', () => assert(validateCopy({ title: 'Gala', description: 'Nadbałtyckie Centrum Kultury zaprasza na galę.' }, { title: 'Gala', organizer: null }).length > 0));
ok('„X zaprasza” gdy X organizatorem → OK', () => assert(validateCopy({ title: 'Gala', description: 'Nadbałtyckie Centrum Kultury zaprasza na galę.' }, { title: 'Gala', organizer: 'Nadbałtyckie Centrum Kultury' }).length === 0));
console.log(`\n${n} testów OK`);
