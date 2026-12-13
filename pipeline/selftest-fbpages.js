'use strict';
/** Testy offline modułu publicznych Stron Facebooka (Graph API + PPCA): flaga, token, filtrowanie, brak wycieku tokenu, błąd PPCA. Bez sieci. */
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { fetchSource } = require('./lib/fetch');
const { loadFbPages, fbPageToSource, FIELDS } = require('./lib/fb-pages');
const { loadConfig } = require('./lib/config');

const TOKEN = 'TEST_TOKEN_abc123';
const iso = d => new Date(Date.now() + d * 864e5).toISOString();
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const src = { id: 'FB-001', name: 'ZKP Przykład', url: 'https://www.facebook.com/1234567890', rss_url: '1234567890', fetch_method: 'fb_page' };
const cfgOn = { ...loadConfig(['--no-db'], {}), fbPagesEnabled: true, fbPagesToken: TOKEN };
const cfgOff = loadConfig(['--no-db'], {});

(async () => {
  const orig = global.fetch; let n = 0; const ok = async (name, fn) => { await fn(); n++; console.log('✔', name); };
  const calls = [];
  let reply = () => json({ data: [] });
  global.fetch = async (u) => { calls.push(String(u)); return reply(String(u)); };
  try {
    await ok('domyślnie wyłączone: brak flagi = zero zapytań i brak błędu (źródło „bez zmian”)', async () => {
      assert.strictEqual(cfgOff.fbPagesEnabled, false);
      const r = await fetchSource(src, cfgOff);
      assert.ok(r.ok && r.unchanged && r.status === 304); assert.strictEqual(calls.length, 0);
    });
    await ok('flaga włączona, ale brak tokenu = czytelny błąd, bez zapytań', async () => {
      const r = await fetchSource(src, { ...cfgOn, fbPagesToken: undefined });
      assert.ok(!r.ok && /FB_PAGES_ACCESS_TOKEN/.test(r.error)); assert.strictEqual(calls.length, 0);
    });
    await ok('nieprawidłowe ID Strony jest odrzucane', async () => {
      const r = await fetchSource({ ...src, rss_url: 'abc/../me' }, cfgOn);
      assert.ok(!r.ok && /ID Strony/.test(r.error)); assert.strictEqual(calls.length, 0);
    });
    await ok('posty: tylko opublikowane, tekstowe i świeże; link do posta; pola bez danych osób; bez komentarzy', async () => {
      reply = () => json({ data: [
        { id: '1_1', message: 'Zapraszamy 19 grudnia o 16:00 na Wieczór Kaszubski w Pucku.', created_time: iso(-2), permalink_url: 'https://www.facebook.com/1234567890/posts/1', is_published: true },
        { id: '1_2', message: 'Stary post', created_time: iso(-200), permalink_url: 'https://www.facebook.com/1234567890/posts/2', is_published: true },
        { id: '1_3', message: 'Nieopublikowany szkic', created_time: iso(-1), is_published: false },
        { id: '1_4', created_time: iso(-1), permalink_url: 'https://www.facebook.com/1234567890/posts/4' },
      ] });
      calls.length = 0;
      const r = await fetchSource(src, cfgOn);
      assert.ok(r.ok && r.status === 200 && r.hash);
      assert.ok(r.text.includes('Wieczór Kaszubski') && r.text.includes('Link: https://www.facebook.com/1234567890/posts/1'));
      assert.ok(!r.text.includes('Stary post') && !r.text.includes('szkic'));
      assert.strictEqual(calls.length, 1);
      assert.ok(calls[0].startsWith('https://graph.facebook.com/v27.0/1234567890/feed?'), calls[0]);
      assert.ok(!/from|comments|reactions|attachments/.test(FIELDS) && calls[0].includes('limit=25'));
    });
    await ok('brak świeżych postów = „bez zmian” (Grok pominięty)', async () => {
      reply = () => json({ data: [{ id: 'x', message: 'dawno', created_time: iso(-300), is_published: true }] });
      const r = await fetchSource(src, cfgOn); assert.ok(r.ok && r.unchanged);
    });
    await ok('błąd PPCA (kod 10/200): komunikat z podpowiedzią, token NIE trafia do błędu', async () => {
      reply = () => json({ error: { code: 10, message: `(#10) To use 'Page Public Content Access', your use of this endpoint must be reviewed. access_token=${TOKEN}` } }, 400);
      const r = await fetchSource(src, cfgOn);
      assert.ok(!r.ok && /Page Public Content Access/.test(r.error) && /brak zatwierdzonej funkcji/.test(r.error));
      assert.ok(!r.error.includes(TOKEN) && !JSON.stringify(r).includes(TOKEN));
    });
    await ok('błąd sieci: token nie wycieka do komunikatu', async () => {
      reply = () => { throw new Error('connect fail https://graph.facebook.com/x?access_token=' + TOKEN); };
      const r = await fetchSource(src, cfgOn); assert.ok(!r.ok && !r.error.includes(TOKEN));
    });
    await ok('katalog: pusty plik = zero źródeł; wpis → wiersz sources (fb_page, nieoficjalne, ID Strony w rss_url)', async () => {
      assert.deepStrictEqual(loadFbPages(path.join(__dirname, '..', 'sources', 'fb_pages.json')), []);
      const f = path.join(os.tmpdir(), 'fbp-' + process.pid + '.json');
      fs.writeFileSync(f, JSON.stringify({ pages: [{ id: 'FB-001', name: 'ZKP Przykład', page_id: '1234567890', kashubian: true }, { id: 'FB-002', page_id: 'zły' }, { id: 'FB-003', page_id: '9999999', active: false }] }));
      const l = loadFbPages(f); fs.unlinkSync(f);
      assert.strictEqual(l.length, 1);
      const s = fbPageToSource(l[0]);
      assert.strictEqual(s.fetch_method, 'fb_page'); assert.strictEqual(s.rss_url, '1234567890'); assert.strictEqual(s.is_official, false); assert.strictEqual(s.kashubian, true);
    });
    await ok('token systemowy jest w cfg.secrets (maskowanie logów)', async () => {
      const c = loadConfig(['--no-db'], { FB_PAGES_ACCESS_TOKEN: TOKEN, FB_PAGES_ENABLED: 'true' });
      assert.ok(c.secrets.includes(TOKEN) && c.fbPagesEnabled === true);
    });
  } finally { global.fetch = orig; }
  console.log(`fb-pages selftest OK – ${n} testów`);
})().catch(e => { console.error('✘', e.message); process.exit(1); });
