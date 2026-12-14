'use strict';
// Przełącznik języka postów: domyślnie polski (POST_LANG nieustawione) → polska wersja testów sprzed 284120c; POST_LANG=csb → testy kaszubskie poniżej.
if (!require('../src/lang').isCsb()) { require('./selftest.pl.js'); return; }
/** Test offline potoku (bez sieci, bez Groka, bez bazy): przetwarzanie → kolejka → posty „would publish” + banery. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadConfig } = require('./lib/config');
const { MemoryDb, todayWarsaw, shiftDate } = require('./lib/db');
const { processObservation } = require('./lib/events');
const { runPublishing, warsawTime } = require('./lib/publish');
const { redact, setSecrets } = require('./lib/log');

(async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kr-selftest-'));
  const cfg = loadConfig(['--dry-run', '--no-db', '--out', out], { PUBLISH_ENABLED: 'true', META_PAGE_ID: '1', META_PAGE_TOKEN: 'x'.repeat(20), NOW_MINUTES: '480' });
  assert.strictEqual(cfg.canPublish, false, '--dry-run musi blokować publikację nawet przy PUBLISH_ENABLED=true');
  assert.strictEqual(loadConfig([], { PUBLISH_ENABLED: 'false', META_PAGE_ID: '1', META_PAGE_TOKEN: 'y', SUPABASE_URL: 'u', SUPABASE_SERVICE_KEY: 'k' }).canPublish, false, 'domyślnie bez publikacji');
  assert.strictEqual(loadConfig([], { META_PAGE_ID: '1', META_PAGE_TOKEN: 'y' }).publishEnabled, false, 'PUBLISH_ENABLED domyślnie false');

  const db = new MemoryDb(cfg);
  const stats = { events_found: 0, events_verified: 0, events_review: 0, events_rejected: 0, duplicates: 0, merged: 0, posts_prepared: 0, posts_published: 0, publish_errors: 0, search_errors: 0, queue_size: 0,
    found: [], review: [], rejected: [], errors: [], reminderLog: [], wouldPublish: [], published: [], compose_rejected: [], publish_duplicates: [] };
  const run = await db.startRun({ trigger: 'manual', dry_run: true });
  let graphCalls = 0; const origFetch = global.fetch; global.fetch = async (u) => { if (String(u).includes('graph.facebook.com')) graphCalls++; throw new Error('sieć wyłączona w teście'); };
  const grok = { calls: 0, remaining: () => 9, call: async ({ user }) => { grok.calls++; const items = JSON.parse(user); return { data: { posts: items.map(i => ({ id: i.id, title: 'Kòncert kòlãdów w Kartuzach', description: 'Wieczór kòlãdów w kòlegiacie – wspólné spiéwanié dlô całëch rodzënów.' })) } }; } };
  const ctx = { cfg, db, run, stats, grok, snippets: new Map(), reserve: 0 };
  const d = shiftDate(todayWarsaw(), 10);
  const text = `Koncert kolęd kaszubskich – ${d} godz. 19:00, Kolegiata w Kartuzach, wstęp wolny`;
  const ev = { title: 'Koncert kolęd kaszubskich', event_type: 'koncert', category: 'muzyka', start_date: d, start_time: '19:00', end_date: null, town: 'Kartuzy', venue: 'Kolegiata', organizer: null, tickets_info: null, price_text: null,
    official_url: 'https://example.org/koncert', event_status_src: 'scheduled', voivodeship: 'pomorskie', powiat: 'kartuski', evidence: { date: d, time: '19:00', price: null } };
  const src = { id: 'SRC-T', is_official: true };
  const r1 = await processObservation(ev, { ...ctx, source: src, sourceUrl: 'https://example.org/koncert', sourceText: text });
  assert.strictEqual(r1.status, 'verified');
  assert.strictEqual(db.events[0].tickets_info, 'Informacja o biletach u organizatora', 'brak biletów → domyślny tekst');
  const r2 = await processObservation({ ...ev, title: 'Koncert kolęd kaszubskich 2026' }, { ...ctx, source: { id: 'SRC-U', is_official: false }, sourceUrl: 'https://portal.example/k', sourceText: text });
  assert.ok(['merge', 'duplicate'].includes(r2.action), 'duplikat z innego źródła scalony');
  assert.strictEqual(db.events.length, 1);
  const r3 = await processObservation({ ...ev, title: 'Stary koncert', start_date: shiftDate(todayWarsaw(), -3) }, { ...ctx, source: src, sourceUrl: 'https://example.org/x', sourceText: text });
  assert.strictEqual(r3.status, 'rejected');
  const r4 = await processObservation({ ...ev, title: 'Wymyślony festyn', evidence: { date: '31 lutego', time: null, price: null } }, { ...ctx, source: src, sourceUrl: 'https://example.org/y', sourceText: 'inny tekst bez daty' });
  assert.strictEqual(r4.status, 'needs_review', 'data bez cytatu w źródle → wstrzymane');

  if (process.env.DEBUG) console.log(db.events.map(e => [e.title, e.status, JSON.stringify(e.verification)]));
  await runPublishing(ctx);
  global.fetch = origFetch;
  assert.strictEqual(graphCalls, 0, 'w trybie testowym brak wywołań Graph API');
  assert.strictEqual(stats.wouldPublish.length, 1);
  assert.strictEqual(db.pubs[0].status, 'draft');
  assert.ok(fs.existsSync(stats.wouldPublish[0].banner));
  assert.ok(/#kaszubskiradar/.test(stats.wouldPublish[0].message) && /📅 .*, gòdz\. 19:00/.test(stats.wouldPublish[0].message) && /👉 /.test(stats.wouldPublish[0].message));
  assert.ok(stats.wouldPublish[0].message.trim().endsWith('Wspòmòżë dzejanié Kaszëbsczégò Radaru https://cuplink.to/dawidzly'));
  assert.strictEqual(warsawTime('2026-01-15', '06:00').toISOString(), '2026-01-15T05:00:00.000Z');
  assert.strictEqual(warsawTime('2026-07-15', '06:00').toISOString(), '2026-07-15T04:00:00.000Z');
  // budżet miesięczny: po przekroczeniu żadnego wywołania Groka
  const { Grok } = require('./lib/xai');
  const g = new Grok({ ...cfg, monthlyBudgetUsd: 5, xaiKey: 'k'.repeat(20) }, db, run);
  g.setBudget(5.01);
  await assert.rejects(() => g.call({ purpose: 'extract', system: 's', user: 'u' }), e => e.code === 'GROK_BUDGET');
  assert.strictEqual(g.calls, 0);
  const g2 = new Grok({ ...cfg, monthlyBudgetUsd: 5, xaiKey: 'k'.repeat(20) }, db, run); const bb = g2.setBudget(1);
  assert.ok(bb.runAllowance > 0 && bb.runAllowance <= 8, 'przydział dzienny');
  const { slimText } = require('./lib/fetch');
  assert.ok(slimText('Menu\n2021-05-12\n2021-05-13\nKoncert 12 grudnia o 19:00 [https://x.pl/k]\nKoncert 12 grudnia o 19:00 [https://x.pl/k]', 1000).split('\n').length === 2);
  setSecrets(['tajny-klucz-123456']); assert.ok(!redact('x tajny-klucz-123456 y Bearer abc.def').includes('tajny') && !redact('Bearer abc.def').includes('abc'));
  // horyzont + 2 przypomnienia (score 3): osobna baza w pamięci
  {
    const db2 = new MemoryDb(cfg); const t = todayWarsaw();
    const base = { category: 'kaszuby', town: 'Kartuzy', venue: 'Muzeum Kaszubskie', importance: 2, event_status_src: 'scheduled', official_url: 'https://example.org/e', tickets_info: 'Wstęp wolny', start_time: '18:00' };
    db2.events.push({ ...base, id: '11111111-0000-0000-0000-000000000001', title: 'Kolędy po kaszubsku', status: 'verified', start_date: shiftDate(t, 60), kashubian_score: 3 });
    db2.events.push({ ...base, id: '11111111-0000-0000-0000-000000000002', title: 'Jarmark świąteczny', category: 'festyny', town: 'Lębork', venue: 'Rynek', status: 'verified', start_date: shiftDate(t, 60), kashubian_score: 1 });
    db2.events.push({ ...base, id: '11111111-0000-0000-0000-000000000003', title: 'Warsztaty haftu kaszubskiego', town: 'Wdzydze', status: 'published', start_date: shiftDate(t, 7), kashubian_score: 3 });
    db2.pubs.push({ event_id: '11111111-0000-0000-0000-000000000003', kind: 'main', status: 'published', published_at: shiftDate(t, -20) + 'T10:00:00Z' });
    const stats2 = { ...JSON.parse(JSON.stringify({ found: [], review: [], rejected: [], errors: [], reminderLog: [], wouldPublish: [], published: [], compose_rejected: [], publish_duplicates: [] })), posts_prepared: 0, posts_published: 0, publish_errors: 0 };
    const grok2 = { calls: 0, remaining: () => 9, call: async ({ user }) => ({ data: { posts: JSON.parse(user).map(i => ({ id: i.id, title: 'Spòtkanié w mùzeum', description: 'Wieczór z tradicją regionù.' })) } }) };
    const run2 = await db2.startRun({ trigger: 'manual', dry_run: true });
    // strona źródła (ponowna weryfikacja przed przypomnieniem) – atrapa; Graph API nie może być wywołane
    global.fetch = async (u) => { if (String(u).includes('graph.facebook.com')) throw new Error('Graph w teście!'); return new Response('<html><body><h1>Warsztaty haftu kaszubskiego</h1></body></html>', { status: 200, headers: { 'content-type': 'text/html' } }); };
    await runPublishing({ cfg, db: db2, run: run2, stats: stats2, grok: grok2, snippets: new Map(), reserve: 0 });
    global.fetch = origFetch;
    const kinds = stats2.wouldPublish.map(w => `${w.kind}:${w.title}`);
    assert.ok(kinds.includes('main:Kolędy po kaszubsku'), 'score 3 publikowane 60 dni przed: ' + kinds);
    assert.ok(!kinds.some(k => k.includes('Jarmark')), 'ocena 1 (sama miejscowość na Kaszubach, bez kaszubskiego elementu) NIE jest publikowana (decyzja 11.12.2026): ' + kinds);
    assert.ok(!stats2.horizon_waived, 'brak poluzowania horyzontu – niekaszubskich nie dopełniamy');
    assert.strictEqual(stats2.queue_kashubian, 1); assert.strictEqual(stats2.blocked_non_kashubian, 1);
    const early = stats2.wouldPublish.find(w => w.kind === 'reminder_early');
    assert.ok(early && early.message.startsWith('Za tidzéń!') && early.message.includes('cuplink.to/dawidzly') && early.message.trim().endsWith('Wspòmòżë dzejanié Kaszëbsczégò Radaru https://cuplink.to/dawidzly'), 'wczesne przypomnienie 7 dni przed');
  }
  // Kolejka kaszubska (08:00, slot 1/14): ocena ≥ 2 – WSZYSTKIE od razu (3 → 2, w ramach oceny najbliższa data), ocena 1 – równomiernie (1 z 2 w tym slocie), ocena 0 tylko do tempa minimum
  {
    const db3 = new MemoryDb(cfg); const t = todayWarsaw();
    const mk = (n, sc, days, town = 'Kartuzy') => db3.events.push({ id: `22222222-0000-0000-0000-00000000000${n}`, title: `Wydarzenie ${n}`, category: sc === 3 ? 'kaszuby' : 'inne', town: town + n, venue: 'Dom Kultury', importance: 2, status: 'verified',
      event_status_src: 'scheduled', official_url: 'https://example.org/e' + n, tickets_info: 'Wstęp wolny', start_time: '18:00', start_date: shiftDate(t, days), kashubian_score: sc });
    mk(1, 1, 3); mk(2, 3, 40); mk(3, 2, 5); mk(4, 3, 9); mk(5, 1, 70); mk(6, 0, 4); mk(7, 2, 6);
    const stats3 = { found: [], review: [], rejected: [], errors: [], reminderLog: [], wouldPublish: [], published: [], compose_rejected: [], publish_duplicates: [], posts_prepared: 0, posts_published: 0, publish_errors: 0 };
    const grok3 = { calls: 0, remaining: () => 9, call: async ({ user }) => ({ data: { posts: JSON.parse(user).map(i => ({ id: i.id, title: 'Spòtkanié ' + i.title, description: 'Je to wëdarzenié dlô lëdzy z regionù.', cta: '👉 Zapiszë datã' })) } }) };
    const run3 = await db3.startRun({ trigger: 'manual', dry_run: true });
    global.fetch = async (u) => { if (String(u).includes('graph.facebook.com')) throw new Error('Graph w teście!'); return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }); };
    await runPublishing({ cfg, db: db3, run: run3, stats: stats3, grok: grok3, snippets: new Map(), reserve: 0 });
    global.fetch = origFetch;
    const order = stats3.wouldPublish.filter(w => w.kind === 'main').map(w => w.title.replace(/^.*Wydarzenie /, ''));
    assert.deepStrictEqual(order, ['4', '2'], 'bez limitu 3 na przebieg: automatycznie tylko ocena 3 (bliższa data pierwsza); ocena 2 czeka na zgodę właściciela (13.12.2026); oceny 0–1 zablokowane: ' + order);
    assert.deepStrictEqual((stats3.awaiting_approval || []).map(x => x.title.replace(/^.*Wydarzenie /, '')).sort(), ['3', '7'], 'ocena 2 trafia do „czeka na zgodę”');
    assert.ok(db3.events.filter(e => ['3', '7'].includes(e.id.slice(-1)) && e.title.startsWith('Wydarzenie')).every(e => e.verification && e.verification.approval && e.verification.approval.state === 'awaiting'), 'flaga awaiting zapisana');
    assert.ok(!order.includes('1') && !order.includes('5') && !order.includes('6'), 'oceny 0 i 1 nigdy nie wychodzą, także „do tempa minimum”'); assert.strictEqual(stats3.blocked_non_kashubian, 3); assert.strictEqual(stats3.shortfall, 0, 'tempo slotu 1/14 dotrzymane samymi kaszubskimi');
    assert.ok(stats3.wouldPublish.every(w => w.message.trim().endsWith('Wspòmòżë dzejanié Kaszëbsczégò Radaru https://cuplink.to/dawidzly')));
  }
  // Dry-run: jarmark z innego źródła (to samo miasto, data, godzina, podobny tytuł) nie idzie drugi raz
  {
    const db4 = new MemoryDb(cfg); const t = todayWarsaw();
    const day = shiftDate(t, 2);
    db4.events.push({ id: 'aaaaaaaa-0000-0000-0000-000000000001', title: 'Jarmark Bożonarodzeniowy w Sierakowicach 2026', category: 'festyny', town: 'Sierakowice', venue: null, importance: 2, status: 'published', event_status_src: 'scheduled', official_url: 'https://na-kaszubach.com/eventy/jarmark', tickets_info: 'Wstęp wolny', start_time: '09:00:00', start_date: day, kashubian_score: 2 });
    db4.pubs.push({ event_id: 'aaaaaaaa-0000-0000-0000-000000000001', kind: 'main', status: 'published', published_at: shiftDate(t, -1) + 'T13:00:00Z', fb_post_id: 'page_kept' });
    db4.events.push({ id: 'bbbbbbbb-0000-0000-0000-000000000002', title: 'Jarmark Bożonarodzeniowy', category: 'festyny', town: 'Sierakowice', venue: 'rynek w Sierakowicach', importance: 2, status: 'verified', event_status_src: 'scheduled', official_url: 'https://ck.sierakowice.pl/jarmark', tickets_info: 'Wstęp wolny', start_time: '09:00', start_date: day, kashubian_score: 3 });
    db4.events.push({ id: 'cccccccc-0000-0000-0000-000000000003', title: 'Koncert kolęd w kościele', category: 'muzyka', town: 'Sierakowice', venue: 'kościół', importance: 2, status: 'verified', event_status_src: 'scheduled', official_url: 'https://example.org/koledy', tickets_info: 'Wstęp wolny', start_time: '09:00', start_date: day, kashubian_score: 3 });
    const stats4 = { found: [], review: [], rejected: [], errors: [], reminderLog: [], wouldPublish: [], published: [], compose_rejected: [], publish_duplicates: [], posts_prepared: 0, posts_published: 0, publish_errors: 0 };
    const grok4 = { calls: 0, remaining: () => 9, call: async ({ user }) => ({ data: { posts: JSON.parse(user).map(i => ({ id: i.id, title: i.title, description: 'Je to wëdarzenié dlô lëdzy z regionù.', cta: '👉 Zapiszë datã' })) } }) };
    const run4 = await db4.startRun({ trigger: 'manual', dry_run: true });
    global.fetch = async (u) => { if (String(u).includes('graph.facebook.com')) throw new Error('Graph w teście!'); return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }); };
    await runPublishing({ cfg, db: db4, run: run4, stats: stats4, grok: grok4, snippets: new Map(), reserve: 0 });
    global.fetch = origFetch;
    const titles = stats4.wouldPublish.filter(w => w.kind === 'main').map(w => w.title);
    assert.ok(!titles.some(t => /Jarmark/i.test(t)), 'duplikat jarmarku nie jest publikowany drugi raz: ' + titles);
    assert.ok(titles.some(t => /Koncert kolęd/i.test(t)), 'inne wydarzenie o tej samej godzinie przechodzi: ' + titles);
    assert.ok(stats4.publish_duplicates.some(d => /Jarmark Bożonarodzeniowy$/.test(d.title)), 'duplikat odnotowany w statystykach');
    assert.strictEqual(db4.events.find(e => e.id === 'bbbbbbbb-0000-0000-0000-000000000002').status, 'verified', 'w dry-run nie zmieniamy statusu na rejected');
  }
  // Przypomnienia BEZ limitów: dobowy limit postów wyczerpany, Grok niedostępny, zgubiony slot (nadrabianie), tryb remindersOnly
  {
    const cfgL = loadConfig(['--dry-run', '--no-db', '--out', out], { NOW_MINUTES: '480' });
    const t = todayWarsaw();
    const mkDb = () => {
      const dbR = new MemoryDb(cfgL);
      const base = { category: 'kaszuby', town: 'Kartuzy', venue: 'Muzeum Kaszubskie', importance: 2, event_status_src: 'scheduled', official_url: 'https://example.org/e', tickets_info: 'Wstęp wolny', start_time: '18:00' };
      const ids = ['33333333-0000-0000-0000-000000000001', '33333333-0000-0000-0000-000000000002', '33333333-0000-0000-0000-000000000003', '33333333-0000-0000-0000-000000000004'];
      dbR.events.push({ ...base, id: ids[0], title: 'Wieczór kaszubski', status: 'published', start_date: shiftDate(t, 2), kashubian_score: 2 });      // 2 dni przed → końcowe
      dbR.events.push({ ...base, id: ids[1], title: 'Zgubiony slot jutro', status: 'published', start_date: shiftDate(t, 1), kashubian_score: 2, town: 'Puck' }); // nadrabianie: jutro
      dbR.events.push({ ...base, id: ids[2], title: 'Dzisiejszy koncert', status: 'published', start_date: t, kashubian_score: 2, town: 'Wejherowo' });         // nadrabianie: dziś
      dbR.events.push({ ...base, id: ids[3], title: 'Nowa zapowiedź', status: 'verified', start_date: shiftDate(t, 20), kashubian_score: 3, town: 'Bytów' });
      for (const id of ids.slice(0, 3)) dbR.pubs.push({ event_id: id, kind: 'main', status: 'published', published_at: shiftDate(t, -10) + 'T10:00:00Z' });
      // jeden post główny już wyszedł dziś
      dbR.events.push({ ...base, id: '33333333-0000-0000-0000-000000000009', title: 'Już dziś opublikowane', status: 'published', start_date: shiftDate(t, 30), kashubian_score: 3, town: 'Chojnice' });
      dbR.pubs.push({ event_id: '33333333-0000-0000-0000-000000000009', kind: 'main', status: 'published', published_at: new Date().toISOString() });
      return dbR;
    };
    const mkStats = () => ({ found: [], review: [], rejected: [], errors: [], reminderLog: [], wouldPublish: [], published: [], compose_rejected: [], publish_duplicates: [], posts_prepared: 0, posts_published: 0, publish_errors: 0 });
    const okPage = async (u) => { if (String(u).includes('graph.facebook.com')) throw new Error('Graph w teście!'); return new Response('<html><body>Wieczór kaszubski Zgubiony slot jutro Dzisiejszy koncert</body></html>', { status: 200, headers: { 'content-type': 'text/html' } }); };
    const brokenGrok = { calls: 0, remaining: () => 9, call: async () => { throw new Error('Grok niedostępny (test)'); } };
    // a) Grok pada – przypomnienia i tak wychodzą (tekst awaryjny), nowa zapowiedź nie
    for (const mode of [{}, { remindersOnly: true }]) {
      const dbR = mkDb(), st = mkStats(), runR = await dbR.startRun({ trigger: 'manual', dry_run: true });
      global.fetch = okPage;
      await runPublishing({ cfg: cfgL, db: dbR, run: runR, stats: st, grok: brokenGrok, snippets: new Map(), reserve: 0, errors: [] }, mode);
      global.fetch = origFetch;
      const rem = st.wouldPublish.filter(w => w.kind === 'reminder').map(w => w.title).sort();
      assert.deepStrictEqual(rem, ['Dzisiejszy koncert', 'Wieczór kaszubski', 'Zgubiony slot jutro'], `3 przypomnienia mimo awarii Groka (${JSON.stringify(mode)}): ` + JSON.stringify(st.reminderLog));
      assert.ok(!st.wouldPublish.some(w => w.kind === 'main'), 'nowe zapowiedzi stoją (brak Groka)');
      const byTitle = Object.fromEntries(st.wouldPublish.map(w => [w.title, w.message]));
      assert.ok(byTitle['Wieczór kaszubski'].startsWith('Za dwa dni!'));
      assert.ok(byTitle['Zgubiony slot jutro'].startsWith('To je ju witro!'));
      assert.ok(byTitle['Dzisiejszy koncert'].startsWith('To je ju dzysô!'));
      assert.ok(Object.values(byTitle).every(m => m.includes('Wiadła ò biletach') || m.includes('Wstãp wòlny')) && Object.values(byTitle).every(m => m.trim().endsWith('https://cuplink.to/dawidzly')));
    }
    // b) źródło chwilowo niedostępne: wcześniejszy termin wstrzymany (ponowienie), ostatni termin (≤ 1 dzień) wysyłany
    {
      const dbR = mkDb(), st = mkStats(), runR = await dbR.startRun({ trigger: 'manual', dry_run: true });
      global.fetch = async () => new Response('Service Unavailable', { status: 503 });
      await runPublishing({ cfg: cfgL, db: dbR, run: runR, stats: st, grok: brokenGrok, snippets: new Map(), reserve: 0 }, { remindersOnly: true });
      global.fetch = origFetch;
      const rem = st.wouldPublish.filter(w => w.kind === 'reminder').map(w => w.title).sort();
      assert.deepStrictEqual(rem, ['Dzisiejszy koncert', 'Zgubiony slot jutro'], 'przy awarii źródła: 2 dni przed czeka, ≤ 1 dzień przed wychodzi: ' + JSON.stringify(st.reminderLog));
    }
    // c) odwołanie na stronie źródła blokuje przypomnienie zawsze
    {
      const dbR = mkDb(), st = mkStats(), runR = await dbR.startRun({ trigger: 'manual', dry_run: true });
      global.fetch = async () => new Response('<html><body>Dzisiejszy koncert – WYDARZENIE ODWOŁANE</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
      await runPublishing({ cfg: cfgL, db: dbR, run: runR, stats: st, grok: brokenGrok, snippets: new Map(), reserve: 0 }, { remindersOnly: true });
      global.fetch = origFetch;
      assert.ok(!st.wouldPublish.some(w => w.title === 'Dzisiejszy koncert'), 'odwołane wydarzenie bez przypomnienia');
    }
  }
  // MINIMUM 12 POSTÓW NA DOBĘ, BRAK GÓRNEGO LIMITU (decyzja 11.12.2026)
  {
    const t = todayWarsaw();
    const mkEv = (db, n, sc, days) => db.events.push({ id: `44444444-0000-0000-0000-${String(n).padStart(12, '0')}`, title: `Zdarzenie ${n}`, category: sc >= 2 ? 'kaszuby' : 'inne', town: 'Miasto' + n, venue: 'Dom Kultury ' + n, organizer: 'Org ' + n, importance: 2, status: 'verified',
      event_status_src: 'scheduled', official_url: 'https://example.org/z' + n, tickets_info: 'Wstęp wolny', start_time: '18:00', start_date: shiftDate(t, days), kashubian_score: sc });
    const mkStats = () => ({ found: [], review: [], rejected: [], errors: [], reminderLog: [], wouldPublish: [], published: [], compose_rejected: [], publish_duplicates: [], posts_prepared: 0, posts_published: 0, publish_errors: 0 });
    const grokOk = { calls: 0, remaining: () => 9, call: async ({ user }) => ({ data: { posts: JSON.parse(user).map(i => ({ id: i.id, title: 'Spòtkanié ' + i.title, description: 'Je to wëdarzenié dlô lëdzy z regionù.', cta: '👉 Zapiszë datã' })) } }) };
    const page = async (u) => { if (String(u).includes('graph.facebook.com')) throw new Error('Graph w teście!'); return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }); };
    const run = async (cfgX, db) => { const st = mkStats(); const r = await db.startRun({ trigger: 'manual', dry_run: true }); global.fetch = page; await runPublishing({ cfg: cfgX, db, run: r, stats: st, grok: grokOk, snippets: new Map(), reserve: 0 }); global.fetch = origFetch; return st; };
    // a) 8 wydarzeń mocno kaszubskich naraz – wszystkie wychodzą (bez limitu 3 na przebieg)
    {
      const cfgA = loadConfig(['--dry-run', '--no-db', '--out', out], { NOW_MINUTES: '480' });
      const db = new MemoryDb(cfgA); for (let i = 1; i <= 8; i++) mkEv(db, i, 3, 3 + i);   // 13.12.2026: automatycznie tylko ocena 3
      const st = await run(cfgA, db);
      assert.strictEqual(st.wouldPublish.filter(w => w.kind === 'main').length, 8, 'wszystkie mocno kaszubskie od razu, bez górnego limitu');
    }
    // b) ostatni slot (21:00), 3 posty dziś, w kolejce tylko niekaszubskie (ocena 0–1): NIC nie wychodzi, minimum nie jest dopełniane; niedobór zgłoszony
    {
      const cfgB = loadConfig(['--dry-run', '--no-db', '--out', out], { NOW_MINUTES: String(21 * 60) });
      const db = new MemoryDb(cfgB);
      for (let i = 1; i <= 20; i++) mkEv(db, i, i % 2, i);
      for (const k of [1, 2, 3]) { const id = `55555555-0000-0000-0000-00000000000${k}`; db.events.push({ id, title: 'Wczesniejszy ' + k, category: 'inne', town: 'Inne' + k, venue: 'X', importance: 2, status: 'published', event_status_src: 'scheduled', official_url: 'https://example.org/w' + k, start_date: shiftDate(t, 10 + k), start_time: '10:00', kashubian_score: 2 });
        db.pubs.push({ event_id: id, kind: 'main', status: 'published', published_at: new Date().toISOString() }); }
      const st = await run(cfgB, db);
      assert.strictEqual(st.wouldPublish.length, 0, 'minimum 12 nie jest dopełniane niekaszubskimi: ' + st.wouldPublish.length);
      assert.strictEqual(st.published_today_before, 3); assert.strictEqual(st.blocked_non_kashubian, 20); assert.strictEqual(st.shortfall, 9);
    }
    // b2) ostatni slot, 4 kaszubskie (ocena 2–3) + niekaszubskie: wychodzą tylko 4 kaszubskie (mniej niż brakuje do 12), reszta zablokowana
    {
      const cfgB2 = loadConfig(['--dry-run', '--no-db', '--out', out], { NOW_MINUTES: String(21 * 60) });
      const db = new MemoryDb(cfgB2);
      for (let i = 1; i <= 10; i++) mkEv(db, i, 0, i);
      for (let i = 11; i <= 14; i++) mkEv(db, i, 3, i);
      const st = await run(cfgB2, db);
      const mains = st.wouldPublish.filter(w => w.kind === 'main');
      assert.strictEqual(mains.length, 4); assert.ok(mains.every(w => /Zdarzenie 1[1-4]$/.test(w.title.replace(/^Spotkanie /, ''))), mains.map(w => w.title).join(','));
      assert.strictEqual(st.blocked_non_kashubian, 10); assert.strictEqual(st.shortfall, 8);
    }
    // c) środek dnia (12:00, 0 postów): kolejka z samymi ocenami 0–1 → nic nie wychodzi mimo tempa minimum
    {
      const cfgC = loadConfig(['--dry-run', '--no-db', '--out', out], { NOW_MINUTES: '720' });
      const db = new MemoryDb(cfgC); for (let i = 1; i <= 20; i++) mkEv(db, i, i % 2, i);
      const st = await run(cfgC, db);
      assert.strictEqual(st.wouldPublish.filter(w => w.kind === 'main').length, 0, 'brak kaszubskich = brak postów (żadnego dopełniania)');
    }
    // d) pusta kolejka: nic nie jest wymyślane, niedobór do minimum zgłoszony w statystykach (raport dzienny)
    {
      const cfgD = loadConfig(['--dry-run', '--no-db', '--out', out], { NOW_MINUTES: String(21 * 60) });
      const db = new MemoryDb(cfgD); const st = await run(cfgD, db);
      assert.strictEqual(st.wouldPublish.length, 0); assert.ok(st.shortfall >= 12, 'niedobór zgłoszony: ' + st.shortfall);
    }
    // d2) przypomnienia: tylko dla wydarzeń kaszubskich – opublikowane wcześniej niekaszubskie (ocena 0–1) nie dostają przypomnienia
    {
      const cfgR = loadConfig(['--dry-run', '--no-db', '--out', out], { NOW_MINUTES: '480' });
      const db = new MemoryDb(cfgR);
      const idk = '66666666-0000-0000-0000-000000000001', id1 = '66666666-0000-0000-0000-000000000002', id0 = '66666666-0000-0000-0000-000000000003';
      for (const [id, title, sc] of [[idk, 'Wieczór kaszubski', 2], [id1, 'Kabaret w Kościerzynie', 1], [id0, 'Stand-up w Gdyni', 0]]) {
        db.events.push({ id, title, category: 'kaszuby', town: 'Kartuzy', venue: 'Muzeum Kaszubskie', importance: 2, status: 'published', event_status_src: 'scheduled', official_url: 'https://example.org/r', tickets_info: 'Wstęp wolny', start_time: '18:00', start_date: shiftDate(t, 2), kashubian_score: sc });
        db.pubs.push({ event_id: id, kind: 'main', status: 'published', published_at: shiftDate(t, -10) + 'T10:00:00Z' });
      }
      const stR = mkStats(); const rr = await db.startRun({ trigger: 'manual', dry_run: true });
      global.fetch = async (u) => { if (String(u).includes('graph.facebook.com')) throw new Error('Graph w teście!'); return new Response('<html><body>Wieczór kaszubski Kabaret w Kościerzynie Stand-up w Gdyni</body></html>', { status: 200, headers: { 'content-type': 'text/html' } }); };
      await runPublishing({ cfg: cfgR, db, run: rr, stats: stR, grok: { calls: 0, remaining: () => 9, call: async () => { throw new Error('bez Groka'); } }, snippets: new Map(), reserve: 0 }, { remindersOnly: true });
      global.fetch = origFetch;
      assert.deepStrictEqual(stR.wouldPublish.filter(w => w.kind === 'reminder').map(w => w.title), ['Wieczór kaszubski']);
      assert.strictEqual(stR.reminders_blocked_non_kashubian, 2);
    }
    // e) noc: poza oknem publikacji nic nie wychodzi (poza trybem testowym)
    {
      const cfgE = loadConfig(['--no-db', '--out', out], { NOW_MINUTES: '120' });
      const db = new MemoryDb(cfgE); for (let i = 1; i <= 3; i++) mkEv(db, i, 3, 3 + i);
      const st = await run(cfgE, db);
      assert.ok(st.outside_window && st.wouldPublish.length === 0, 'w nocy brak postów');
    }
  }
  // BRAMKA ZATWIERDZANIA (13.12.2026): ocena 3 automatycznie; ocena 2 i niejednoznaczne uzasadnienie czekają na zgodę; zgoda przepuszcza; odmowa blokuje; przypomnienia już opublikowanych bez zmian
  {
    const K = require('../src/kashubian');
    assert.ok(K.canAutoPublish({ kashubian_score: 3, kashubian_reason: 'kultura/język kaszubski w tytule lub organizatorze' }), 'ocena 3 przechodzi');
    assert.ok(!K.canAutoPublish({ kashubian_score: 2, kashubian_reason: 'kaszubska instytucja' }), 'ocena 2 czeka na zgodę');
    assert.ok(!K.canAutoPublish({ kashubian_score: 3, kashubian_reason: 'tytuł lub organizator zapisany po kaszubsku; model: 1' }), 'ocena 3 z niejednoznacznym uzasadnieniem czeka');
    assert.ok(K.canAutoPublish({ kashubian_score: 3, kashubian_reason: 'x; model: 2' }), 'model 2 nie jest niejednoznaczny');
    assert.ok(!K.canAutoPublish({ kashubian_score: 1 }), 'ocena 1 zablokowana');
    assert.ok(K.canAutoPublish({ kashubian_score: 2, verification: { approval: { state: 'approved' } } }), 'zgoda właściciela przepuszcza ocenę 2');
    assert.ok(!K.canAutoPublish({ kashubian_score: 3, verification: { approval: { state: 'rejected' } } }), 'odmowa blokuje nawet ocenę 3');
    assert.ok(!K.canAutoPublish({ kashubian_score: 1, verification: { approval: { state: 'approved' } } }), 'zgoda nie odblokowuje niekaszubskich');

    const cfgA = loadConfig(['--dry-run', '--no-db', '--out', out], { NOW_MINUTES: '600' });
    const db = new MemoryDb(cfgA); const t = todayWarsaw();
    const mk = (n, sc, extra = {}) => db.events.push({ id: `66666666-0000-0000-0000-${String(n).padStart(12, '0')}`, title: `Aprobata ${n}`, category: 'kaszuby', town: 'Miasto' + n, venue: 'Dom ' + n, organizer: 'Org ' + n, importance: 2, status: 'verified',
      event_status_src: 'scheduled', official_url: 'https://example.org/a' + n, tickets_info: 'Wstęp wolny', start_time: '18:00', start_date: shiftDate(t, 4 + n), kashubian_score: sc, ...extra });
    mk(1, 3, { kashubian_reason: 'kultura/język kaszubski w tytule lub organizatorze' });
    mk(2, 2, { kashubian_reason: 'kaszubska instytucja' });
    mk(3, 2, { kashubian_reason: 'kaszubska instytucja', verification: { approval: { state: 'approved' } } });
    mk(4, 3, { kashubian_reason: 'tytuł lub organizator zapisany po kaszubsku; model: 1' });
    mk(5, 3, { kashubian_reason: 'x', verification: { approval: { state: 'rejected' } } });
    mk(6, 1);
    // przypomnienie wydarzenia już opublikowanego z oceną 2 – bez zmian
    db.events.push({ id: '66666666-0000-0000-0000-000000000007', title: 'Aprobata 7 przypomnienie', category: 'kaszuby', town: 'Miasto7', venue: 'Dom 7', importance: 2, status: 'published', event_status_src: 'scheduled', official_url: 'https://example.org/a7', tickets_info: 'Wstęp wolny', start_time: '18:00', start_date: shiftDate(t, 2), kashubian_score: 2, kashubian_reason: 'kaszubska instytucja', main_published_at: shiftDate(t, -10) + 'T10:00:00Z' });
    db.pubs.push({ event_id: '66666666-0000-0000-0000-000000000007', kind: 'main', status: 'published', published_at: shiftDate(t, -10) + 'T10:00:00Z' });
    const st = { found: [], review: [], rejected: [], errors: [], reminderLog: [], wouldPublish: [], published: [], compose_rejected: [], publish_duplicates: [], posts_prepared: 0, posts_published: 0, publish_errors: 0 };
    const grok = { calls: 0, remaining: () => 9, call: async ({ user }) => ({ data: { posts: JSON.parse(user).map(i => ({ id: i.id, title: 'Spòtkanié ' + i.title, description: 'Je to wëdarzenié dlô lëdzy z regionù.', cta: '👉 Zapiszë datã' })) } }) };
    const run = await db.startRun({ trigger: 'manual', dry_run: true });
    global.fetch = async (u) => { if (String(u).includes('graph.facebook.com')) throw new Error('Graph w teście!'); return new Response('<html><body><h1>Aprobata 7 przypomnienie</h1></body></html>', { status: 200, headers: { 'content-type': 'text/html' } }); };
    await runPublishing({ cfg: cfgA, db, run, stats: st, grok, snippets: new Map(), reserve: 0 });
    global.fetch = origFetch;
    const mains = st.wouldPublish.filter(w => w.kind === 'main').map(w => w.title.replace(/^.*Aprobata /, '')).sort();
    assert.deepStrictEqual(mains, ['1', '3'], 'publikowane tylko ocena 3 i ocena 2 ze zgodą: ' + mains);
    assert.deepStrictEqual((st.awaiting_approval || []).map(x => x.title.replace('Aprobata ', '')).sort(), ['2', '4'], 'wstrzymane: ocena 2 i niejednoznaczna ocena 3');
    assert.ok(st.wouldPublish.some(w => w.kind !== 'main' && /Aprobata 7/.test(w.title)), 'przypomnienie już opublikowanego wydarzenia z oceną 2 wychodzi bez zmian: ' + JSON.stringify(st.reminderLog));
  }
  {
    // 13.12.2026: teksty po kaszubsku – odrzucony polski tekst wraca do Groka z listą problemów (jedna poprawka), a „oraz/się” są poprawiane kodem
    const { writeCopies } = require('./lib/publish');
    const ev1 = { id: 'aaaaaaaa-0000-0000-0000-000000000001', title: 'Koncert kolęd', category: 'muzyka', town: 'Kartuzy', venue: 'KCK', tickets_info: 'Zapisy do 10 maja', price_text: null };
    let calls = 0; const seen = [];
    const gk = { remaining: () => 9, call: async ({ user, system }) => { calls++; seen.push(system.includes('odrzucone')); const it = JSON.parse(user)[0];
      return { data: { posts: [calls === 1 ? { id: it.id, title: 'Zapraszamy was na koncert.', description: 'Będzie to wieczór dla wszystkich, który się zapamięta.', cta: '👉 Zapisz datę', tickets: 'Zapisy do 10 maja', price: null, audience: null, apply: null }
        : { id: it.id, title: 'Rôczimë waji na kòncert.', description: 'Je to wieczór dlô wszëtczich, oraz sã dobrze bawic.', cta: '👉 Zapiszë datã', tickets: 'Zapisë do 10 môja', price: null, audience: null, apply: null }] } }; } };
    const m = await writeCopies({ cfg: {}, grok: gk, snippets: new Map() }, [{ ev: ev1, kind: 'main' }]);
    const c = m.get(ev1.id + ':main');
    assert.strictEqual(calls, 2, 'jedna poprawka');
    assert.ok(seen[1] === true && /Rôczimë waji/.test(c.title) && /i sã dobrze/.test(c.description) && !/òraz/.test(c.description) && c.tr.tickets === 'Zapisë do 10 môja', JSON.stringify(c));
    const { composePost } = require('../src/compose');
    assert.ok(composePost({ ...ev1, start_date: '2026-12-20' }, c).includes('🎟️ Zapisë do 10 môja'));
  }
  console.log('pipeline selftest OK – baner:', stats.wouldPublish[0].banner);
})().catch(e => { console.error(e); process.exit(1); });
