'use strict';
// Przełącznik języka postów: domyślnie polski (POST_LANG nieustawione) → polska wersja testów sprzed 284120c; POST_LANG=csb → testy kaszubskie poniżej.
if (!require('../src/lang').isCsb()) { require('./selftest-contest.pl.js'); return; }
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
const copy = { title: 'Rôczimë waji na fínałowé spòtkanié kònkùrsu recytatorsczégò w Chmielnie', description: 'Kònkùrs dlô recytatorów, chtërny lubią kaszëbską lëteraturã.', cta: '👉 Przeczëtôj regùlamin kònkùrsu', tr: { audience: 'dzecë, młodzëzna i dorosłi', apply: 'zgłoszenia przez szkołę' } };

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
  const p = composePost(ev, { ...copy, description: 'Kònkùrs dlô recytatorów kaszëbsczi lëteraturë. Nôgrodë czekają na laureatów.' }, 'main');
  for (const s of ['📅 sobòta, 5 czerwińca 2027, gòdz. 10:00', '📝 Zapisë do: 10 môja 2027', '📍 Dom Kultury, Chmielno', '🏛️ Òrganizator: GOKSiR Chmielno', '👥 Dlô kògò: dzecë, młodzëzna i dorosłi', '✍️ Jak sã zgłosec: zgłoszenia przez szkołę', '🔗 Wicy wiadłów: https://example.org/rm', '#kaszubskiradar #konkurse']) assert(p.includes(s), s);
  assert(!/nagrod|nôgrod|laureat|🎟️/i.test(p), p);
  assert(p.trim().endsWith('Wspòmòżë dzejanié Kaszëbsczégò Radaru https://cuplink.to/dawidzly'));
  assert(!p.includes('undefined'));
});
t('przypomnienie o konkursie ma pilność', () => {
  const p = composePost(ev, { ...copy, cta: '' }, 'reminder', 2);
  assert(p.startsWith('Za dwa dni!'), p);
  assert(p.includes('👉 Przeczëtôj regùlamin kònkùrsu — za dwa dni'), p);
});
t('walidacja odrzuca słowa o nagrodach w konkursie; tekst awaryjny konkursu bez nagród', () => {
  assert(validateCopy({ ...copy, cta: '👉 Weź udział i wygraj' }, ev).some(x => /nagrod/.test(x)));
  assert(validateCopy({ ...copy, cta: '👉 Wezmë ùdzél i wëgrôj' }, ev).some(x => /nagrod/.test(x)), 'kaszubskie słowa o wygranej też odrzucane');
  assert(c.hasPrizeWords('Nôgrodë dlô laureatów') && c.hasPrizeWords('Pienãdze do wëgraniô') && !c.hasPrizeWords('Przeczëtôj regùlamin kònkùrsu'));
  assert.deepStrictEqual(validateCopy(copy, ev), []);
  const fb = fallbackCopy(ev);
  assert(!c.hasPrizeWords(fb.description));
  assert(composePost(ev, fb, 'main').includes('👉 Przeczëtôj regùlamin kònkùrsu'));
  assert.deepStrictEqual(validateCopy(fb, ev), [], 'tekst awaryjny jest po kaszubsku i przechodzi walidację');
  const noTr = composePost(ev, fb, 'main');
  assert(noTr.includes('👥 Dlô kògò: dzieci, młodzież i dorośli'), 'bez tłumaczenia od Groka pole ze źródła zostaje dosłownie');
});
t('zwykłe wydarzenie bez zmian (linia biletów zostaje)', () => {
  const p = composePost({ ...ev, category: 'muzyka', title: 'Koncert kolęd kaszubskich' }, { title: 'Kòncert kaszëbsczich kòlãdów', description: 'Wieczór kòlãdów.', cta: '' }, 'main');
  assert(p.includes('🎟️'));
});
t('hashtagi konkursu', () => assert(hashtags(ev).includes('#konkurse')));
t('przeglądy nie wywracają się na konkursie (moduł się ładuje, funkcje pomocnicze działają)', () => {
  assert.strictEqual(typeof D.composeWeekendText, 'function');
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'digest.js'), 'utf8');
  assert(src.includes('Konkurs: ') && src.includes('Zgłoszenia do:'));
});
// ---------------------------------------------------------------- okno zapowiedzi konkursu: 60 dni (13.12.2026)
const fs2 = require('fs'), path2 = require('path');
t('okno 60 dni: konkurs dalej niż 60 dni przed finałem czeka, dokładnie 60 dni przed – już można', () => {
  assert.strictEqual(c.CONTEST_WINDOW_DAYS, 60);
  assert.strictEqual(c.contestWindowOpens('2027-05-15'), '2027-03-16');
  const k = { category: 'konkursy', start_date: '2027-05-15' };
  assert(!c.contestWindowOpen(k, '2027-03-15'));
  assert(c.contestWindowOpen(k, '2027-03-16'));
  assert(c.contestWindowOpen(k, '2027-05-10'));
  assert(c.contestWindowOpen({ category: 'muzyka', start_date: '2027-09-01' }, '2026-12-13'));   // inne kategorie bez zmian
});
t('publikacja: konkursy przed oknem wypadają z kolejki postów głównych przed wyborem i minimum, przypomnienia bez zmian', () => {
  const src = fs2.readFileSync(path2.join(__dirname, 'lib', 'publish.js'), 'utf8');
  const iFilter = src.indexOf('queue = queue.filter(e => contest.contestWindowOpen(e, today));');
  const iKas = src.indexOf('const kasQueue = await dropPublishedDuplicates(');
  assert(iFilter > 0 && iFilter < iKas, 'filtr okna musi być przed budową kolejki kaszubskiej');
  assert(src.includes("if (kind === 'main' && !contest.contestWindowOpen(ev, today))"), 'ostatnia bramka tylko dla posta głównego');
  const rem = src.slice(src.indexOf('for (const ev of await db.remindersDue())'), src.indexOf('reminderItems.sort('));
  assert(rem.length > 0 && !rem.includes('contestWindowOpen'), 'przypomnienia nie zależą od okna');
  const one = fs2.readFileSync(path2.join(__dirname, 'publish-one.js'), 'utf8');
  assert(one.includes("pub.kind === 'main' && !contest.contestWindowOpen(ev, todayWarsaw())"));
});
const mk = (id, o) => ({ id, status: 'verified', event_status_src: 'scheduled', town: 'Puck', kashubian_score: 3, ...o });
t('przeglądy: konkurs spoza okna 60 dni nie trafia do kalendarza miesiąca ani przeglądu weekendu; inne wydarzenia bez zmian', () => {
  const list = [
    mk('a', { title: 'Konkurs kaszubski bliski', category: 'konkursy', start_date: '2027-02-10' }),
    mk('b', { title: 'Konkurs kaszubski daleki', category: 'konkursy', start_date: '2027-05-15' }),
    mk('c', { title: 'Koncert kolęd kaszubskich', category: 'muzyka', start_date: '2027-02-12' }),
  ];
  const m = D.selectMonth(list.concat([mk('d', { title: 'Konkurs w maju 2', category: 'konkursy', start_date: '2027-05-20' })]), { from: '2027-02-01', to: '2027-05-31', today: '2027-02-01', max: 20 });
  assert.deepStrictEqual(m.items.map(e => e.id).sort(), ['a', 'c']);
  const w = D.selectWeekend([
    mk('a', { title: 'Konkurs kaszubski bliski', category: 'konkursy', start_date: '2027-02-06' }),
    mk('c', { title: 'Koncert kolęd kaszubskich', category: 'muzyka', start_date: '2027-02-06' }),
  ], { from: '2027-02-05', to: '2027-02-07', today: '2027-02-04' });
  assert.deepStrictEqual(w.kas.map(e => e.id).sort(), ['a', 'c']);
  const w2 = D.selectWeekend([mk('b', { title: 'Konkurs kaszubski daleki', category: 'konkursy', start_date: '2027-02-06' })], { from: '2027-02-05', to: '2027-02-07', today: '2026-11-01' });
  assert.strictEqual(w2.kas.length, 0);
});
t('karta przypomnienia konkursu opublikowanego przed kategorią (stara kategoria, „konkurs” w tytule)', () => {
  const py = fs2.readFileSync(path2.join(__dirname, '..', 'banner', 'render_event.py'), 'utf8');
  assert(py.includes('CONTEST_TITLE_RE'));
  const { execFileSync } = require('child_process');
  const out = execFileSync('python3', ['-c', `import sys; sys.path.insert(0, ${JSON.stringify(path2.join(__dirname, '..', 'banner'))}); import render_event as r
print(r.is_contest({'category':'kaszuby','title':'KONKURS MÉSTER BËLNÉGÒ CZËTANIÔ'}), r.is_contest({'category':'sztuka','title':'„Muzealny Bohater. Stwórz maskotkę Muzeum”. Ogólnopolski konkurs plastyczno-kreatywny'}), r.is_contest({'category':'sztuka','title':'Wręczenie nagród w konkursie plastycznym'}), r.is_contest({'category':'sport','title':'Turniej piłki ręcznej'}), r.is_contest({'category':'muzyka','title':'Koncert kolęd'}))`], { encoding: 'utf8' }).trim();
  assert.strictEqual(out, 'True True False False False', out);
});
console.log(`contest selftest OK – ${n} testów`);
