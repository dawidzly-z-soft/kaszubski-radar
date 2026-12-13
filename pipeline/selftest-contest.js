'use strict';
/** Testy offline kategorii „Konkursy” (bez sieci i bazy). */
const assert = require('assert');
const c = require('../src/contest');
const { composePost, hashtags, validateCopy, fallbackCopy } = require('../src/compose');
const { normalizeExtracted } = require('./lib/events');
const D = require('../src/digest');
const { CATEGORIES } = require('./lib/prompts');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('✔ ' + name); };

const ev = { title: 'Konkurs recytatorski literatury kaszubskiej „Rodnô Mòwa” – finał', category: 'konkursy', start_date: '2027-06-05', start_time: '10:00', town: 'Chmielno', venue: 'Dom Kultury', organizer: 'GOKSiR Chmielno', official_url: 'https://example.org/rm', subregion: 'Kaszuby', kashubian_score: 3,
  verification: { contest: { deadline: '2027-05-10', audience: 'dzieci, młodzież i dorośli', apply: 'zgłoszenia przez szkołę' } } };
const copy = { title: 'Finał konkursu recytatorskiego literatury kaszubskiej w Chmielnie', description: 'Konkurs dla recytatorów literatury kaszubskiej.', cta: '👉 Sprawdź regulamin konkursu' };

t('kategoria konkursy jest w schemacie', () => assert(CATEGORIES.includes('konkursy')));
t('rozpoznanie konkursu i ogłoszenia wyników', () => {
  assert(c.isContest({ title: 'Dyktando kaszubskie' }));
  assert(c.isResultsAnnouncement({ title: 'Wyniki konkursu recytatorskiego' }));
  assert(c.isResultsAnnouncement({ title: 'Wręczenie nagród w konkursie na ozdoby świąteczne' }));
  assert(c.isResultsAnnouncement({ title: 'Laureaci konkursu piosenki kaszubskiej' }));
  assert(!c.isResultsAnnouncement({ title: 'Finał konkursu Rodnô Mòwa' }));
  assert(!c.isResultsAnnouncement({ title: 'Konkurs plastyczny – zaproszenie do udziału' }));
});
t('usuwanie zdań o nagrodach', () => {
  const r = c.stripPrizeSentences('Konkurs dla uczniów. Nagrody dla laureatów. Pula nagród to bony. Zgłoszenia do 10 stycznia.');
  assert.strictEqual(r.text, 'Konkurs dla uczniów. Zgłoszenia do 10 stycznia.');
  assert.strictEqual(r.removed.length, 2);
  assert(!c.hasPrizeWords('Konkurs piosenki kaszubskiej w Brusach'));
  assert(c.hasPrizeWords('Do wygrania voucher'));
});
t('normalizacja: konkurs → kategoria konkursy, turniej sportowy zostaje sportem', () => {
  const ctx = { sourceUrl: 'https://example.org', sourceText: '', subregion: 'Kaszuby', source: {} };
  assert.strictEqual(normalizeExtracted({ title: 'Konkurs recytatorski Rodnô Mòwa', category: 'kaszuby', start_date: '2027-06-05' }, ctx).category, 'konkursy');
  assert.strictEqual(normalizeExtracted({ title: 'Dyktando kaszubskie', category: 'inne', start_date: '2027-03-05' }, ctx).category, 'konkursy');
  assert.strictEqual(normalizeExtracted({ title: 'Turniej piłki ręcznej', category: 'sport', start_date: '2027-03-05' }, ctx).category, 'sport');
  assert.strictEqual(normalizeExtracted({ title: 'Koncert kolęd', category: 'muzyka', start_date: '2027-03-05' }, ctx).category, 'muzyka');
});
t('post o konkursie: układ, termin zgłoszeń, bez nagród, stała ostatnia linia', () => {
  const p = composePost(ev, { ...copy, description: 'Konkurs dla recytatorów literatury kaszubskiej. Nagrody czekają na laureatów.' }, 'main');
  for (const s of ['📅 sobota, 5 czerwca 2027, godz. 10:00', '📝 Zgłoszenia do: 10 maja 2027', '📍 Dom Kultury, Chmielno', '🏛️ Organizator: GOKSiR Chmielno', '👥 Dla kogo: dzieci, młodzież i dorośli', '✍️ Jak zgłosić: zgłoszenia przez szkołę', '🔗 https://example.org/rm', '#kaszubskiradar #konkurs']) assert(p.includes(s), s);
  assert(!/nagrod|laureat|🎟️/i.test(p), p);
  assert(p.trim().endsWith('Wspieraj działanie Kaszubskiego Radaru https://cuplink.to/dawidzly'));
  assert(!p.includes('undefined'));
});
t('przypomnienie o konkursie ma pilność', () => {
  const p = composePost(ev, { ...copy, cta: '' }, 'reminder', 2);
  assert(p.startsWith('To już pojutrze!'), p);
  assert(p.includes('👉 Sprawdź regulamin konkursu — to już pojutrze'), p);
});
t('walidacja odrzuca słowa o nagrodach w konkursie; tekst awaryjny konkursu bez nagród', () => {
  assert(validateCopy({ ...copy, cta: '👉 Weź udział i wygraj' }, ev).some(x => /nagrod/.test(x)));
  assert.deepStrictEqual(validateCopy(copy, ev), []);
  const fb = fallbackCopy(ev);
  assert(!c.hasPrizeWords(fb.description));
  assert(composePost(ev, fb, 'main').includes('👉 Sprawdź regulamin konkursu'));
});
t('zwykłe wydarzenie bez zmian (linia biletów zostaje)', () => {
  const p = composePost({ ...ev, category: 'muzyka', title: 'Koncert kolęd kaszubskich' }, { title: 'Koncert kolęd kaszubskich', description: 'Wieczór kolęd.', cta: '' }, 'main');
  assert(p.includes('🎟️'));
});
t('hashtagi konkursu', () => assert(hashtags(ev).includes('#konkurs')));
t('przeglądy nie wywracają się na konkursie (moduł się ładuje, funkcje pomocnicze działają)', () => {
  assert.strictEqual(typeof D.composeWeekendText, 'function');
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'digest.js'), 'utf8');
  assert(src.includes('Konkurs: ') && src.includes('Zgłoszenia do:'));
});
console.log(`contest selftest OK – ${n} testów`);
