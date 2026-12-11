'use strict';
/** Testy offline źródła ZKP (kaszubi.pl): komunikaty oddziałów, adresy postów, tekst strony do ponownej weryfikacji (SS-21). */
const assert = require('assert');
const { fetchSource, fetchPage } = require('./lib/fetch');
const { loadConfig } = require('./lib/config');

const cfg = loadConfig(['--no-db'], {});
const iso = d => new Date(Date.now() + d * 864e5).toISOString();
const json = o => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
const messages = [
  { id: 1117, title: 'Zaproszenie na opłatek ZKP Sulęczyno', key: 'zaproszenie-na-oplatek', shortDescription: 'Zapraszamy 19 grudnia o 16:00.', content: '<p>Spotkanie opłatkowe odbędzie się <b>19 grudnia</b> w GOK Sulęczyno.</p>', part: { name: 'Sulęczyno' }, publicationDate: iso(-3), date: iso(-3), isActive: true },
  { id: 900, title: 'Stary komunikat', key: 'stary', shortDescription: 'Sprzed pół roku.', content: '<p>Dawno.</p>', part: { name: 'Gdynia' }, publicationDate: iso(-120), date: iso(-120), isActive: true },
  { id: 901, title: 'Ukryty', key: 'ukryty', shortDescription: 'x', content: '<p>x</p>', publicationDate: iso(-1), date: iso(-1), isActive: false },
];
const events = [
  { id: 267, title: 'Premiera filmu', key: 'premiera-filmu', shortDescription: 'Film 14 grudnia.', content: '<p>Pokaz o 18:00</p>', place: 'Gdańsk', date: iso(3), isActive: true },
  { id: 100, title: 'Dawne wydarzenie', key: 'dawne', shortDescription: 'x', content: '<p>x</p>', date: iso(-30), isActive: true },
];
(async () => {
  const orig = global.fetch; let n = 0; const ok = async (name, fn) => { await fn(); n++; console.log('✔', name); };
  const calls = [];
  global.fetch = async (u) => {
    u = String(u); calls.push(u);
    if (u.endsWith('/message/list/1')) return json(messages);
    if (u.endsWith('/event/list')) return json(events);
    if (u.endsWith('/event/view/premiera-filmu')) return json(events[0]);
    if (u.endsWith('/message/view/zaproszenie-na-oplatek')) return json(messages[0]);
    return new Response('nie ma', { status: 404 });
  };
  try {
    await ok('komunikaty oddziałów: tylko świeże i aktywne, z nazwą oddziału i linkiem po kluczu (bez numeru)', async () => {
      const r = await fetchSource({ fetch_method: 'zkp_api', rss_url: 'https://api.kaszubi.osadmin.pl/api/portal/message/list/1', url: 'https://kaszubi.pl/messages/list' }, cfg);
      assert.ok(r.ok && r.status === 200);
      assert.ok(r.text.includes('Zaproszenie na opłatek ZKP Sulęczyno') && r.text.includes('Oddział ZKP: Sulęczyno'));
      assert.ok(r.text.includes('Link: https://kaszubi.pl/messages/view/zaproszenie-na-oplatek\n'), 'link bez numeru');
      assert.ok(!r.text.includes('Stary komunikat') && !r.text.includes('Ukryty'));
      assert.ok(r.text.includes('19 grudnia'));
    });
    await ok('kalendarz wydarzeń ZKP: tylko przyszłe, link /events/view/<klucz>', async () => {
      const r = await fetchSource({ fetch_method: 'zkp_api', url: 'https://kaszubi.pl/events/list' }, cfg);
      assert.ok(r.ok && r.text.includes('Premiera filmu') && !r.text.includes('Dawne wydarzenie'));
      assert.ok(r.text.includes('https://kaszubi.pl/events/view/premiera-filmu') && !/events\/view\/267/.test(r.text));
    });
    await ok('strona posta ZKP (także stary adres z numerem) → tekst z API do ponownej weryfikacji; zwykłe strony bez zmian', async () => {
      const a = await fetchPage('https://kaszubi.pl/events/view/267/premiera-filmu', cfg);
      assert.strictEqual(a.status, 200); assert.ok(a.body.includes('Film 14 grudnia') && a.body.includes('Miejsce: Gdańsk') && a.finalUrl === 'https://kaszubi.pl/events/view/premiera-filmu');
      const b = await fetchPage('https://www.kaszubi.pl/messages/view/zaproszenie-na-oplatek', cfg);
      assert.strictEqual(b.status, 200); assert.ok(b.body.includes('19 grudnia'));
      const c = await fetchPage('https://kaszubi.pl/events/view/nie-ma', cfg);
      assert.ok(c.status >= 400, 'brak posta → błąd (przypomnienie wstrzymane, nie wymyślamy)');
      calls.length = 0; await fetchPage('https://example.org/koncert', cfg);
      assert.ok(calls.every(u => !u.includes('osadmin')), 'zwykła strona nie idzie przez API ZKP');
    });
  } finally { global.fetch = orig; }
  console.log('zkp selftest OK –', n, 'testy');
})().catch(e => { console.error(e); process.exit(1); });
