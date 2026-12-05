'use strict';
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
  const cfg = loadConfig(['--dry-run', '--no-db', '--out', out], { PUBLISH_ENABLED: 'true', META_PAGE_ID: '1', META_PAGE_TOKEN: 'x'.repeat(20) });
  assert.strictEqual(cfg.canPublish, false, '--dry-run musi blokować publikację nawet przy PUBLISH_ENABLED=true');
  assert.strictEqual(loadConfig([], { PUBLISH_ENABLED: 'false', META_PAGE_ID: '1', META_PAGE_TOKEN: 'y', SUPABASE_URL: 'u', SUPABASE_SERVICE_KEY: 'k' }).canPublish, false, 'domyślnie bez publikacji');
  assert.strictEqual(loadConfig([], { META_PAGE_ID: '1', META_PAGE_TOKEN: 'y' }).publishEnabled, false, 'PUBLISH_ENABLED domyślnie false');

  const db = new MemoryDb(cfg);
  const stats = { events_found: 0, events_verified: 0, events_review: 0, events_rejected: 0, duplicates: 0, merged: 0, posts_prepared: 0, posts_published: 0, publish_errors: 0, search_errors: 0, queue_size: 0,
    found: [], review: [], rejected: [], errors: [], reminderLog: [], wouldPublish: [], published: [], compose_rejected: [], publish_duplicates: [] };
  const run = await db.startRun({ trigger: 'manual', dry_run: true });
  let graphCalls = 0; const origFetch = global.fetch; global.fetch = async (u) => { if (String(u).includes('graph.facebook.com')) graphCalls++; throw new Error('sieć wyłączona w teście'); };
  const grok = { calls: 0, remaining: () => 9, call: async ({ user }) => { grok.calls++; const items = JSON.parse(user); return { data: { posts: items.map(i => ({ id: i.id, title: 'Koncert kolęd w Kartuzach', description: 'Wieczór kolęd w kolegiacie – wspólne śpiewanie dla całych rodzin.' })) } }; } };
  const ctx = { cfg, db, run, stats, grok, snippets: new Map(), reserve: 0 };
  const d = shiftDate(todayWarsaw(), 10);
  const text = `Koncert kolęd – ${d} godz. 19:00, Kolegiata w Kartuzach, wstęp wolny`;
  const ev = { title: 'Koncert kolęd', event_type: 'koncert', category: 'muzyka', start_date: d, start_time: '19:00', end_date: null, town: 'Kartuzy', venue: 'Kolegiata', organizer: null, tickets_info: null, price_text: null,
    official_url: 'https://example.org/koncert', event_status_src: 'scheduled', voivodeship: 'pomorskie', powiat: 'kartuski', evidence: { date: d, time: '19:00', price: null } };
  const src = { id: 'SRC-T', is_official: true };
  const r1 = await processObservation(ev, { ...ctx, source: src, sourceUrl: 'https://example.org/koncert', sourceText: text });
  assert.strictEqual(r1.status, 'verified');
  assert.strictEqual(db.events[0].tickets_info, 'Informacja o biletach u organizatora', 'brak biletów → domyślny tekst');
  const r2 = await processObservation({ ...ev, title: 'Koncert kolęd 2026' }, { ...ctx, source: { id: 'SRC-U', is_official: false }, sourceUrl: 'https://portal.example/k', sourceText: text });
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
  assert.ok(/#kaszubskiradar/.test(stats.wouldPublish[0].message) && /📅 .*, godz\. 19:00/.test(stats.wouldPublish[0].message) && /👉 /.test(stats.wouldPublish[0].message));
  assert.ok(stats.wouldPublish[0].message.trim().endsWith('Wspieraj działanie Kaszubskiego Radaru https://cuplink.to/dawidzly'));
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
    const grok2 = { calls: 0, remaining: () => 9, call: async ({ user }) => ({ data: { posts: JSON.parse(user).map(i => ({ id: i.id, title: 'Spotkanie w muzeum', description: 'Wieczór z tradycją regionu.' })) } }) };
    const run2 = await db2.startRun({ trigger: 'manual', dry_run: true });
    // strona źródła (ponowna weryfikacja przed przypomnieniem) – atrapa; Graph API nie może być wywołane
    global.fetch = async (u) => { if (String(u).includes('graph.facebook.com')) throw new Error('Graph w teście!'); return new Response('<html><body><h1>Warsztaty haftu kaszubskiego</h1></body></html>', { status: 200, headers: { 'content-type': 'text/html' } }); };
    await runPublishing({ cfg, db: db2, run: run2, stats: stats2, grok: grok2, snippets: new Map(), reserve: 0 });
    global.fetch = origFetch;
    const kinds = stats2.wouldPublish.map(w => `${w.kind}:${w.title}`);
    assert.ok(kinds.includes('main:Kolędy po kaszubsku'), 'score 3 publikowane 60 dni przed: ' + kinds);
    assert.ok(kinds.some(k => k.includes('Jarmark')), 'score 1 publikowane od razu, także 60 dni przed (bez horyzontu 30 dni): ' + kinds);
    assert.ok(!stats2.horizon_waived, 'score ≥ 1 nie korzysta z poluzowania horyzontu – nie ma horyzontu');
    assert.strictEqual(stats2.queue_kashubian, 2);
    const early = stats2.wouldPublish.find(w => w.kind === 'reminder_early');
    assert.ok(early && early.message.startsWith('Za tydzień!') && early.message.includes('cuplink.to/dawidzly') && early.message.trim().endsWith('Wspieraj działanie Kaszubskiego Radaru https://cuplink.to/dawidzly'), 'wczesne przypomnienie 7 dni przed');
  }
  // Kolejka kaszubska: 3 → 2 → 1, w ramach oceny najbliższa data; maks. 3 na przebieg; score 0 tylko do minimum dziennego
  {
    const db3 = new MemoryDb(cfg); const t = todayWarsaw();
    const mk = (n, sc, days, town = 'Kartuzy') => db3.events.push({ id: `22222222-0000-0000-0000-00000000000${n}`, title: `Wydarzenie ${n}`, category: sc === 3 ? 'kaszuby' : 'inne', town: town + n, venue: 'Dom Kultury', importance: 2, status: 'verified',
      event_status_src: 'scheduled', official_url: 'https://example.org/e' + n, tickets_info: 'Wstęp wolny', start_time: '18:00', start_date: shiftDate(t, days), kashubian_score: sc });
    mk(1, 1, 3); mk(2, 3, 40); mk(3, 2, 5); mk(4, 3, 9); mk(5, 1, 70); mk(6, 0, 4); mk(7, 2, 6);
    const stats3 = { found: [], review: [], rejected: [], errors: [], reminderLog: [], wouldPublish: [], published: [], compose_rejected: [], publish_duplicates: [], posts_prepared: 0, posts_published: 0, publish_errors: 0 };
    const grok3 = { calls: 0, remaining: () => 9, call: async ({ user }) => ({ data: { posts: JSON.parse(user).map(i => ({ id: i.id, title: 'Spotkanie ' + i.title, description: 'Wydarzenie dla mieszkańców regionu.', cta: '👉 Zapisz datę' })) } }) };
    const run3 = await db3.startRun({ trigger: 'manual', dry_run: true });
    global.fetch = async (u) => { if (String(u).includes('graph.facebook.com')) throw new Error('Graph w teście!'); return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }); };
    await runPublishing({ cfg, db: db3, run: run3, stats: stats3, grok: grok3, snippets: new Map(), reserve: 0 });
    global.fetch = origFetch;
    const order = stats3.wouldPublish.filter(w => w.kind === 'main').map(w => w.title.replace(/^.*Wydarzenie /, ''));
    assert.ok(order.length <= 3 && order.length >= 3, 'maks. 3 na przebieg (kolejka kaszubska 6 wydarzeń): ' + order);
    assert.deepStrictEqual(order, ['4', '2', '3'], 'kolejność: ocena 3 (bliższa data pierwsza), potem 2: ' + order);
    assert.ok(!order.includes('6'), 'ocena 0 nie wchodzi, gdy kaszubskie wypełniają przebieg');
    assert.ok(stats3.wouldPublish.every(w => w.message.trim().endsWith('Wspieraj działanie Kaszubskiego Radaru https://cuplink.to/dawidzly')));
  }
  // Dry-run: jarmark z innego źródła (to samo miasto, data, godzina, podobny tytuł) nie idzie drugi raz
  {
    const db4 = new MemoryDb(cfg); const t = todayWarsaw();
    const day = shiftDate(t, 2);
    db4.events.push({ id: 'aaaaaaaa-0000-0000-0000-000000000001', title: 'Jarmark Bożonarodzeniowy w Sierakowicach 2026', category: 'festyny', town: 'Sierakowice', venue: null, importance: 2, status: 'published', event_status_src: 'scheduled', official_url: 'https://na-kaszubach.com/eventy/jarmark', tickets_info: 'Wstęp wolny', start_time: '09:00:00', start_date: day, kashubian_score: 1 });
    db4.pubs.push({ event_id: 'aaaaaaaa-0000-0000-0000-000000000001', kind: 'main', status: 'published', published_at: shiftDate(t, -1) + 'T13:00:00Z', fb_post_id: 'page_kept' });
    db4.events.push({ id: 'bbbbbbbb-0000-0000-0000-000000000002', title: 'Jarmark Bożonarodzeniowy', category: 'festyny', town: 'Sierakowice', venue: 'rynek w Sierakowicach', importance: 2, status: 'verified', event_status_src: 'scheduled', official_url: 'https://ck.sierakowice.pl/jarmark', tickets_info: 'Wstęp wolny', start_time: '09:00', start_date: day, kashubian_score: 1 });
    db4.events.push({ id: 'cccccccc-0000-0000-0000-000000000003', title: 'Koncert kolęd w kościele', category: 'muzyka', town: 'Sierakowice', venue: 'kościół', importance: 2, status: 'verified', event_status_src: 'scheduled', official_url: 'https://example.org/koledy', tickets_info: 'Wstęp wolny', start_time: '09:00', start_date: day, kashubian_score: 1 });
    const stats4 = { found: [], review: [], rejected: [], errors: [], reminderLog: [], wouldPublish: [], published: [], compose_rejected: [], publish_duplicates: [], posts_prepared: 0, posts_published: 0, publish_errors: 0 };
    const grok4 = { calls: 0, remaining: () => 9, call: async ({ user }) => ({ data: { posts: JSON.parse(user).map(i => ({ id: i.id, title: i.title, description: 'Wydarzenie dla mieszkańców regionu.', cta: '👉 Zapisz datę' })) } }) };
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
  console.log('pipeline selftest OK – baner:', stats.wouldPublish[0].banner);
})().catch(e => { console.error(e); process.exit(1); });
