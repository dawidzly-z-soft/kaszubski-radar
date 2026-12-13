'use strict';
// Przełącznik języka postów: domyślnie polski (POST_LANG nieustawione) → polska wersja testów sprzed 284120c; POST_LANG=csb → testy kaszubskie poniżej.
if (!require('../src/lang').isCsb()) { require('./selftest-digest.pl.js'); return; }
/** Testy offline przeglądów (bez sieci i bez Groka): okna, wybór, tekst, idempotencja, karuzela (Graph zamockowany), przypięcie. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const D = require('../src/digest');
const { SUPPORT_LINE } = require('../src/compose');
const { loadConfig } = require('./lib/config');
const { MemoryDb } = require('./lib/db');
const { runDigests, graphPublishCarousel } = require('./lib/digest');
const { setSecrets } = require('./lib/log');

let n = 0; const ok = async (name, fn) => { await fn(); n++; console.log('✔', name); };
const hasPil = spawnSync('python3', ['-c', 'import PIL'], { encoding: 'utf8' }).status === 0;
const TOKEN = 'TESTTOKEN_' + 'x'.repeat(30);

const ev = (id, o) => ({ id, status: 'verified', event_status_src: 'scheduled', kashubian_score: 1, town: 'Kartuzy', venue: null, start_time: null, tickets_info: null, price_text: null, category: 'kaszuby', ...o });

(async () => {
  // ---------- okna czasowe
  await ok('okno weekendu: tylko czwartek od 17:30; okres = piątek–niedziela', () => {
    const p = (iso) => D.digestPlan('weekend', D.warsawNow(iso));
    assert.strictEqual(p('2026-12-10T17:29').inWindow, false);
    const w = p('2026-12-10T17:30');
    assert.ok(w.inWindow); assert.deepStrictEqual(w.period, { key: '2026-12-11', from: '2026-12-11', to: '2026-12-13' });
    assert.ok(p('2026-12-10T23:59').inWindow);
    for (const d of ['2026-12-09', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']) assert.strictEqual(p(d + 'T18:00').inWindow, false, d);
  });
  await ok('okno kalendarza: tylko 1. dnia miesiąca od 08:30; okres = cały miesiąc (też luty i przełom roku)', () => {
    const p = (iso) => D.digestPlan('month', D.warsawNow(iso));
    assert.strictEqual(p('2027-01-01T08:29').inWindow, false);
    assert.ok(p('2027-01-01T08:30').inWindow);
    assert.deepStrictEqual(p('2027-01-01T09:00').period, { key: '2027-01', from: '2027-01-01', to: '2027-01-31' });
    assert.strictEqual(p('2027-01-02T09:00').inWindow, false);
    assert.strictEqual(p('2027-02-01T09:00').period.to, '2027-02-28');
    assert.strictEqual(D.digestPlan('weekend', D.warsawNow('2026-12-31T18:00')).period.to, '2027-01-03');
  });

  // ---------- wybór
  const base = '2026-12-11';
  const pool = [
    ev('k3', { title: 'Finał konkursu Méster', start_date: '2026-12-11', kashubian_score: 3 }),
    ev('k1a', { title: 'Jarmark w Kartuzach', start_date: '2026-12-13', start_time: '12:00', kashubian_score: 1 }),
    ev('k1dup', { title: 'Jarmark Kartuzy 2026', start_date: '2026-12-13', start_time: '12:00', kashubian_score: 1 }),
    ev('k2', { title: 'Wigilia kaszubska', start_date: '2026-12-12', kashubian_score: 2 }),
    ev('z1', { title: 'Koncert w Gdyni', town: 'Gdynia', venue: 'Filharmonia', start_date: '2026-12-12', start_time: '19:00', kashubian_score: 0, category: 'muzyka' }),
    ev('z2', { title: 'Mecz', town: 'Gdynia', start_date: '2026-12-12', kashubian_score: 0, category: 'sport' }),
    ev('rej', { title: 'Odrzucone', start_date: '2026-12-12', kashubian_score: 3, status: 'rejected' }),
    ev('rev', { title: 'Do przeglądu', start_date: '2026-12-12', kashubian_score: 3, status: 'needs_review' }),
    ev('cancel', { title: 'Odwołane', start_date: '2026-12-12', kashubian_score: 3, event_status_src: 'cancelled' }),
    ev('out', { title: 'Poza weekendem', start_date: '2026-12-14', kashubian_score: 3 }),
  ];
  await ok('selectWeekend (11.12.2026): tylko ocena ≥ 2, zakres dat, kolejność 3→2, ocena 0–1 NIGDY nie trafia do przeglądu (brak wypełniania)', () => {
    const s = D.selectWeekend(pool, { from: base, to: '2026-12-13' });
    assert.deepStrictEqual(s.kas.map(e => e.id), ['k3']);   // 13.12.2026: ocena 2 (k2) czeka na zgodę właściciela                                                    // chronologicznie: 11.12, 12.12
    assert.deepStrictEqual(s.extra, []);                                                                           // żadnych „Poza kaszubskim kręgiem”
    assert.ok(!s.kas.some(e => ['k1a', 'k1dup', 'z1', 'z2', 'rej', 'rev', 'cancel', 'out'].includes(e.id)));
  });
  await ok('selectWeekend: limit max, tylko ocena ≥ 2', () => {
    const many = Array.from({ length: 12 }, (_, i) => ev('m' + i, { title: 'Wydarzenie numer ' + i + ' ' + 'abcdefghijkl'.slice(i), town: 'Miejscowość' + i, start_date: '2026-12-12', kashubian_score: 1 + (i % 3) }));
    const s = D.selectWeekend(many.concat(pool.filter(e => e.kashubian_score === 0)), { from: base, to: '2026-12-13', max: 8 });
    assert.strictEqual(s.kas.length, 4); assert.strictEqual(s.extra.length, 0);   // z 12 wydarzeń ocen 1/2/3 zostają 4 z oceną 3 (ocena 2 czeka na zgodę)
    assert.ok(s.kas.every(e => e.kashubian_score === 3));
  });
  await ok('selectMonth: tylko ocena ≥ 2, dni z kropkami z całej puli kaszubskiej, max', () => {
    const s = D.selectMonth(pool, { from: '2026-12-01', to: '2026-12-31', max: 2 });
    assert.strictEqual(s.items.length, 2); assert.deepStrictEqual(s.items.map(e => e.id), ['k3', 'out']);   // tylko ocena 3
    assert.deepStrictEqual(s.dot_days, [11, 14]);                                                         // 12.12 miał tylko ocenę 2 (czeka na zgodę), 13.12 tylko ocenę 1                                                         // 13.12 miał tylko ocenę 1
  });

  // ---------- tytuły
  await ok('tytuły: czyszczenie prefiksu miasta i roku; skrót Groka tylko bez nowych słów i liczb', () => {
    assert.strictEqual(D.cleanTitle('Reda. MOSiR ma 50 lat. Jubileusz', 'Reda'), 'MOSiR ma 50 lat. Jubileusz');
    assert.strictEqual(D.cleanTitle('Kiermasz Świąteczny 2026', 'Miastko'), 'Kiermasz Świąteczny');
    const o = 'MOSiR ma 50 lat. Jubileusz 11 grudnia w Fabryce Kultury, koncert zespołu FARBA';
    assert.ok(D.validShortTitle(o, 'MOSiR ma 50 lat. Jubileusz 11 grudnia'));
    assert.ok(!D.validShortTitle(o, 'MOSiR ma 51 lat. Jubileusz'));
    assert.ok(!D.validShortTitle(o, 'Wielka gala MOSiR'));
    assert.ok(D.truncateTitle('a'.repeat(200)).length <= D.MAX_TITLE);
  });

  // ---------- tekst
  await ok('tekst: ostatnia linia = linia wsparcia (raz), #kaszubskiradar, CTA, bez bajtu; kalendarz bez zmiennych informacji o biletach', () => {
    const s = D.selectWeekend(pool, { from: base, to: '2026-12-13' });
    const per = D.digestPlan('weekend', D.warsawNow('2026-12-10T18:00')).period;
    const t = D.composeWeekendText({ kas: s.kas, extra: s.extra, period: per });
    assert.deepStrictEqual(D.validateDigestText(t), []);
    assert.strictEqual(t.split('\n').pop(), SUPPORT_LINE);
    assert.ok(!/Poza kaszubskim kręgiem/.test(t));   // 11.12.2026: wyłącznie wydarzenia kaszubskie
    const m = D.composeMonthText({ items: [ev('x', { title: 'Koncert', start_date: '2026-12-20', tickets_info: 'BRAK BILETÓW' })], period: { from: '2026-12-01', to: '2026-12-31' } });
    assert.ok(!/BRAK BILET/i.test(m)); assert.deepStrictEqual(D.validateDigestText(m), []);
    // 13.12.2026: tekst przeglądów po kaszubsku (nagłówek, CTA, stopka, kalendarz miesiąca z kaszubską nazwą miesiąca)
    assert.ok(t.startsWith('Co sã dzeje na Kaszëbach w weekend '), t.split('\n')[0]);
    assert.ok(t.includes('👉 Zapiszë daty i bądzë na biéżąco z tim, co sã dzeje na Kaszëbach'));
    assert.ok(t.includes('Wiadła zebralë jesmë') && SUPPORT_LINE.startsWith('Wspòmòżë dzejanié Kaszëbsczégò Radaru'));
    assert.ok(!/Co na Kaszubach|Wybraliśmy|Zapisz |godz\.|Wspieraj|udostępnij/.test(t + m), 'żadnych polskich szablonów w tekście posta');
    assert.ok(m.startsWith('Co sã dzeje na Kaszëbach w gòdnikù? '), m.split('\n')[0]);
    assert.ok(m.includes('📅 niedzela, 20 gòdnika 2026'));
    assert.ok(D.validateDigestText('coś\n' + SUPPORT_LINE + '\nstopka').length > 0);
    assert.ok(D.validateDigestText('👉 #kaszubskiradar Oznacz znajomego\n' + SUPPORT_LINE).some(p => /bait/.test(p)));
  });

  // ---------- potok z zamockowanym Graph API
  if (!hasPil) { console.log('(pominięto testy z renderem – brak Pillow; w GitHub Actions Pillow jest instalowany)'); console.log('digest selftest OK –', n, 'testów'); return; }
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kr-digest-'));
  const mkCfg = (extra = {}, as = '2026-12-10T18:00', kind = 'weekend') => {
    const c = loadConfig(['--out', out, '--no-db'], { PUBLISH_ENABLED: 'true', META_PAGE_ID: '777', META_PAGE_TOKEN: TOKEN });
    return Object.assign(c, { noDb: false, canPublish: true, digestAsOf: as, digestKind: kind, xaiKey: undefined }, extra);   // noDb=false: MemoryDb udaje bazę
  };
  setSecrets([TOKEN]);
  const mkDb = (events) => { const db = new MemoryDb(loadConfig(['--no-db', '--out', out], {})); db.events = events.map(e => ({ ...e })); return db; };
  const mkFetch = (opts = {}) => {
    const calls = [];
    const f = async (url, init = {}) => {
      const u = String(url); const body = init.body;
      const text = body instanceof URLSearchParams ? body.toString() : '';
      calls.push({ url: u, method: init.method || 'GET', body, text, headers: init.headers });
      const json = (o, status = 200) => ({ ok: status < 400, status, json: async () => o });
      if (u.endsWith('/photos')) return opts.photoFail ? json({ error: { message: 'boom', code: 190 } }, 400) : json({ id: 'photo' + calls.length });
      if (u.endsWith('/feed')) return opts.feedFail ? json({ error: { message: 'feed boom', code: 200 } }, 403) : json({ id: '777_999' });
      if (/\/777_999$/.test(u) && (init.method === 'POST')) return opts.pinFail ? json({ error: { message: '(#200) Requires pages_manage_posts', code: 200 } }, 403) : json({ success: true });
      if (u.includes('/777_999?')) return json({ permalink_url: '/777/posts/999', is_published: true });
      return json({ error: { message: 'nieoczekiwane ' + u } }, 404);
    };
    f.calls = calls; return f;
  };

  await ok('weekend: karuzela = N× photos(published=false) + 1× feed z attached_media; tekst z linią wsparcia; wpis published', async () => {
    const db = mkDb(pool), f = mkFetch();
    const r = await runDigests({ cfg: mkCfg(), db }, f);
    assert.strictEqual(r.length, 1); assert.strictEqual(r[0].status, 'published', JSON.stringify(r[0]));
    const photos = f.calls.filter(c => c.url.endsWith('/photos')), feed = f.calls.filter(c => c.url.endsWith('/feed'));
    assert.strictEqual(photos.length, r[0].files.length); assert.strictEqual(feed.length, 1);
    assert.ok(photos.every(c => c.body.get('published') === 'false'));
    assert.ok(feed[0].text.includes('attached_media%5B0%5D') && feed[0].text.includes('attached_media%5B' + (photos.length - 1) + '%5D'));
    assert.ok(decodeURIComponent(feed[0].body.get('message')).endsWith(SUPPORT_LINE));
    assert.ok(!f.calls.some(c => /pin/i.test(c.text)) && !f.calls.some(c => c.method === 'POST' && /777_999$/.test(c.url)), 'weekend nie jest przypinany');
    const d = db.digests[0]; assert.strictEqual(d.status, 'published'); assert.strictEqual(d.fb_post_id, '777_999'); assert.strictEqual(d.period_key, '2026-12-11'); assert.strictEqual(d.item_count, 1);   // tylko k3 (k2 = ocena 2 czeka na zgodę) (bez ocen 0–1, bez wypełniania)
    // token nigdy w URL
    assert.ok(f.calls.every(c => !c.url.includes(TOKEN)));
  });
  await ok('idempotencja: ten sam weekend drugi raz (i kolejne dispatche) → bez żadnego wywołania Graph', async () => {
    const db = mkDb(pool), f = mkFetch();
    await runDigests({ cfg: mkCfg(), db }, f);
    const before = f.calls.length;
    for (let i = 0; i < 3; i++) { const r = await runDigests({ cfg: mkCfg({}, '2026-12-10T21:00'), db }, f); assert.strictEqual(r[0].status, 'skipped'); assert.ok(/już ma wpis/.test(r[0].reason), r[0].reason); }
    assert.strictEqual(f.calls.length, before); assert.strictEqual(db.digests.length, 1);
  });
  await ok('współbieżność: dwa równoległe przebiegi → jeden post', async () => {
    const db = mkDb(pool), f = mkFetch();
    const [a, b] = await Promise.all([runDigests({ cfg: mkCfg(), db }, f), runDigests({ cfg: mkCfg(), db }, f)]);
    assert.strictEqual([a[0], b[0]].filter(r => r.status === 'published').length, 1);
    assert.strictEqual(f.calls.filter(c => c.url.endsWith('/feed')).length, 1);
  });
  await ok('poza oknem (środa, czwartek 17:00): nic nie publikuje i nie zakłada wpisu', async () => {
    for (const as of ['2026-12-09T18:00', '2026-12-10T17:00', '2026-12-12T09:00']) {
      const db = mkDb(pool), f = mkFetch();
      const r = await runDigests({ cfg: mkCfg({}, as), db }, f);
      assert.strictEqual(r[0].status, 'skipped'); assert.strictEqual(f.calls.length, 0); assert.strictEqual((db.digests || []).length, 0);
    }
  });
  await ok('weekend bez wydarzeń kaszubskich: pomijany po cichu (bez posta i bez wpisu)', async () => {
    const db = mkDb(pool.filter(e => e.kashubian_score === 0)), f = mkFetch();
    const r = await runDigests({ cfg: mkCfg(), db }, f);
    assert.strictEqual(r[0].status, 'skipped'); assert.strictEqual(f.calls.length, 0); assert.strictEqual((db.digests || []).length, 0);
    const r2 = await runDigests({ cfg: mkCfg(), db: mkDb([]) }, f); assert.strictEqual(r2[0].status, 'skipped');
  });
  await ok('weekend z samymi wydarzeniami o ocenie 0–1 (np. biletowe z kaszubskich miejscowości): nie wychodzi', async () => {
    const db = mkDb(pool.filter(e => (e.kashubian_score || 0) <= 1)), f = mkFetch();
    const r = await runDigests({ cfg: mkCfg(), db }, f);
    assert.strictEqual(r[0].status, 'skipped'); assert.strictEqual(f.calls.length, 0); assert.strictEqual((db.digests || []).length, 0);
  });
  await ok('błąd Graph (jednoznaczny) → status failed, ponowienie w tym samym oknie działa i nie dubluje', async () => {
    const db = mkDb(pool);
    const r1 = await runDigests({ cfg: mkCfg(), db }, mkFetch({ photoFail: true }));
    assert.strictEqual(r1[0].status, 'error'); assert.strictEqual(db.digests[0].status, 'failed');
    const f2 = mkFetch(); const r2 = await runDigests({ cfg: mkCfg({}, '2026-12-10T20:00'), db }, f2);
    assert.strictEqual(r2[0].status, 'published'); assert.strictEqual(db.digests.length, 1); assert.strictEqual(db.digests[0].attempts, 2);
  });
  await ok('niejasny wynik (timeout po wysłaniu feed) → wpis zostaje „publishing”, brak automatycznego ponowienia', async () => {
    const db = mkDb(pool);
    const f0 = mkFetch(); const f = async (u, i) => { if (String(u).endsWith('/feed')) throw new Error('timeout'); return f0(u, i); };
    const r1 = await runDigests({ cfg: mkCfg(), db }, f);
    assert.strictEqual(r1[0].status, 'error'); assert.strictEqual(db.digests[0].status, 'publishing'); assert.ok(/NIEJASNY/.test(db.digests[0].last_error));
    const f2 = mkFetch(); const r2 = await runDigests({ cfg: mkCfg({}, '2026-12-10T20:00'), db }, f2);
    assert.strictEqual(r2[0].status, 'skipped'); assert.strictEqual(f2.calls.length, 0);
  });
  await ok('brak górnego limitu dobowego (11.12.2026): przegląd wychodzi także przy 12+ postach dziś', async () => {
    const db = mkDb(pool); db.countPublishedSince = async () => 15;
    const f = mkFetch(); const r = await runDigests({ cfg: mkCfg(), db }, f);
    assert.strictEqual(r[0].status, 'published'); assert.ok(f.calls.length > 0);
  });
  await ok('dry-run (canPublish=false): renderuje, nie wywołuje Graph, nie zapisuje wpisu', async () => {
    const db = mkDb(pool), f = mkFetch();
    const r = await runDigests({ cfg: mkCfg({ canPublish: false, dryRun: true }), db }, f);
    assert.strictEqual(r[0].status, 'dry-run'); assert.ok(r[0].files.length >= 2 && r[0].files.every(p => fs.existsSync(p)));
    assert.strictEqual(f.calls.length, 0); assert.strictEqual((db.digests || []).length, 0);
  });
  const monthEv = Array.from({ length: 5 }, (_, i) => ev('mo' + i, { title: 'Wydarzenie styczniowe ' + ['alfa', 'beta', 'gamma', 'delta', 'epsilon'][i], town: 'Miasto' + i, start_date: `2027-01-${String(5 + i * 3).padStart(2, '0')}`, kashubian_score: 3 }));
  await ok('kalendarz: 1 slajd+, post z linią wsparcia, próba przypięcia (Graph przyjmuje) → pinned=true', async () => {
    const db = mkDb(monthEv), f = mkFetch();
    const r = await runDigests({ cfg: mkCfg({}, '2027-01-01T09:00', 'month'), db }, f);
    assert.strictEqual(r[0].status, 'published', JSON.stringify(r[0]));
    assert.strictEqual(db.digests[0].period_key, '2027-01'); assert.strictEqual(db.digests[0].pinned, true);
    assert.ok(f.calls.some(c => c.method === 'POST' && /777_999$/.test(c.url) && c.text.includes('is_pinned=true')));
  });
  await ok('kalendarz: Graph odmawia przypięcia → post i tak opublikowany, pinned=false + powód zapisany', async () => {
    const db = mkDb(monthEv), f = mkFetch({ pinFail: true });
    const r = await runDigests({ cfg: mkCfg({}, '2027-01-01T09:00', 'month'), db }, f);
    assert.strictEqual(r[0].status, 'published'); assert.strictEqual(db.digests[0].pinned, false); assert.ok(/code 200/.test(db.digests[0].pin_note));
  });
  await ok('kalendarz: za mało wydarzeń (< DIGEST_MONTH_MIN_ITEMS) → pominięty', async () => {
    const db = mkDb(monthEv.slice(0, 2)), f = mkFetch();
    const r = await runDigests({ cfg: mkCfg({}, '2027-01-01T09:00', 'month'), db }, f);
    assert.strictEqual(r[0].status, 'skipped'); assert.strictEqual(f.calls.length, 0);
  });
  await ok('kind=auto: w czwartek tylko weekend, 1. dnia tylko kalendarz; poza oknem nic', async () => {
    const f = mkFetch();
    const a = await runDigests({ cfg: mkCfg({}, '2026-12-10T18:30', 'auto'), db: mkDb(pool) }, f);
    assert.deepStrictEqual(a.map(r => r.kind + ':' + r.status), ['weekend:published', 'month:skipped']);
    const b = await runDigests({ cfg: mkCfg({}, '2026-12-15T12:00', 'auto'), db: mkDb(pool) }, f);
    assert.deepStrictEqual(b.map(r => r.status), ['skipped', 'skipped']);
  });
  await ok('CLI: --as-of w publikacji jest zablokowane (tylko dry-run)', () => {
    const r = spawnSync(process.execPath, [path.join(__dirname, 'digest.js'), '--as-of', '2026-12-10T18:00', '--no-db'], { encoding: 'utf8', env: { ...process.env, PUBLISH_ENABLED: 'false' } });
    assert.ok(/Brak|Nieznana|dry-run|baz/i.test(r.stderr + r.stdout) || r.status !== 0);
  });
  console.log('digest selftest OK –', n, 'testów');
})().catch(e => { console.error(e); process.exit(1); });
