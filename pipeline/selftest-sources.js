'use strict';
/** Testy offline naprawy źródeł (SS-20): rozpoznawanie stron weryfikacji antybotowej, nagłówki, katalog źródeł. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { isChallengePage, requestHeaders } = require('./lib/fetch');
const { catalogToSources } = require('./lib/db');
const { isFeedUrl } = require('./lib/events');

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✔', name); };

ok('strona Cloudflare „Just a moment…” = blokada', () => assert.ok(isChallengePage('<html><head><title>Just a moment...</title></head><body></body></html>', 403)));
ok('„Proszę czekać…” / „One moment, please…” = blokada', () => {
  assert.ok(isChallengePage('<title>Proszę czekać…</title>', 200));
  assert.ok(isChallengePage('<title>One moment, please...</title>', 429));
});
ok('JDM Shield (HTTP 202) = blokada', () => assert.ok(isChallengePage('<title>Weryfikacja bezpieczeństwa &middot; JDM Shield</title>', 202)));
ok('zwykła strona ze słowem „captcha” w formularzu NIE jest blokadą', () => assert.ok(!isChallengePage('<html><head><title>Kalendarium</title></head><body><div class="captcha">captcha</div><p>Warsztaty 19 grudnia 2026</p></body></html>', 200)));
ok('prawdziwy kanał RSS nie jest blokadą', () => assert.ok(!isChallengePage('<?xml version="1.0"?><rss><channel><title>Opera Leśna</title></channel></rss>', 200)));

ok('nagłówki: domyślnie przeglądarkowe (UA + Accept + Accept-Language), wyłączalne', () => {
  const h = requestHeaders({});
  assert.ok(/Chrome\//.test(h['User-Agent'])); assert.ok(/text\/html/.test(h.Accept)); assert.ok(/^pl/.test(h['Accept-Language']));
  const b = requestHeaders({ browserHeaders: false, userAgent: 'KaszubskiRadarBot/0.2' });
  assert.strictEqual(b['User-Agent'], 'KaszubskiRadarBot/0.2');
});

const cat = catalogToSources(path.join(__dirname, '..', 'sources', 'zrodla_pomorskie.json'));
const by = Object.fromEntries(cat.map(s => [s.id, s]));
ok('katalog: naprawione adresy (pomorskie.travel wydarzenia, Opera Leśna /feed/, CKiS Pruszcz, SOK kalendarium, SPN)', () => {
  assert.strictEqual(by['SRC-002'].url, 'https://pomorskie.travel/pomorskie/wydarzenia/'); assert.strictEqual(by['SRC-002'].fetch_method, 'html');
  assert.strictEqual(by['SRC-059'].rss_url, 'https://operalesna.pl/feed/');
  assert.strictEqual(by['SRC-157'].url, 'https://ckis-pruszcz.pl/'); assert.strictEqual(by['SRC-157'].rss_url, 'https://ckis-pruszcz.pl/feed/');
  assert.strictEqual(by['SRC-187'].url, 'https://www.sok.slupsk.pl/index.php/kalendarium'); assert.ok(!by['SRC-187'].rss_url);
  assert.strictEqual(by['SRC-195'].url, 'https://spn.gov.pl/kalendarium');
});
ok('katalog: źródła zablokowane oznaczone jako nieaktywne, kaszubskie priorytetowe nadal aktywne', () => {
  for (const id of ['SRC-003', 'SRC-005', 'SRC-023', 'SRC-046', 'SRC-063', 'SRC-078', 'SRC-141', 'SRC-158', 'SRC-180', 'SRC-191', 'SRC-203']) assert.strictEqual(by[id].active, false, id);
  for (const id of ['SRC-075', 'SRC-077', 'SRC-089', 'SRC-225']) assert.strictEqual(by[id].active, true, id);
});
ok('katalog: brak zdublowanych adresów url wśród aktywnych', () => {
  const seen = new Map();
  for (const s of cat.filter(x => x.active)) { assert.ok(!seen.has(s.url), `${s.id} i ${seen.get(s.url)}: ${s.url}`); seen.set(s.url, s.id); }
});
ok('SS-21: nowe źródła kaszubskie w katalogu (ZKP API komunikaty/aktualności, oddział Rumia, KFK, muzea, ośrodki kultury) są aktywne i oznaczone jako kaszubskie', () => {
  for (const id of ['SRC-228', 'SRC-229', 'SRC-230', 'SRC-231', 'SRC-232', 'SRC-233', 'SRC-234', 'SRC-235', 'SRC-236', 'SRC-237', 'SRC-238', 'SRC-239']) { assert.ok(by[id], id); assert.strictEqual(by[id].active, true, id); assert.strictEqual(by[id].kashubian, true, id); }
  assert.strictEqual(by['SRC-228'].fetch_method, 'zkp_api'); assert.ok(/\/message\/list\/1$/.test(by['SRC-228'].rss_url));
  assert.strictEqual(by['SRC-229'].fetch_method, 'zkp_api'); assert.ok(/\/news\/list$/.test(by['SRC-229'].rss_url));
  assert.strictEqual(by['SRC-201'].fetch_method, 'html', 'Kaszuby24: kalendarz wydarzeń zamiast wiadomości'); assert.strictEqual(by['SRC-240'].fetch_method, 'rss');
  assert.strictEqual(by['SRC-109'].active, true, 'Studzienice przywrócone');
  assert.ok(cat.filter(x => x.kashubian && x.active).length >= 48, 'co najmniej 48 aktywnych źródeł kaszubskich');
});
ok('SS-21: adres kanału RSS/API nie jest linkiem posta (wraca strona źródła), zwykłe strony tak', () => {
  for (const u of ['https://krokowa.pl/rss/aktualnosci_pl.xml', 'https://zkprumia.pl/feed/', 'https://x.pl/?feed=rss2', 'https://api.kaszubi.osadmin.pl/api/portal/event/list']) assert.ok(isFeedUrl(u), u);
  for (const u of ['https://krokowa.pl/aktualnosci/337-jarmark.html', 'https://kaszubi.pl/events/view/roza', 'https://gok.luzino.eu/koncert-noworoczny/']) assert.ok(!isFeedUrl(u), u);
});
ok('SS-31: KCK Kosakowo – data wyświetlana przy wpisie wygrywa z datą w adresie podstrony (2025-12-19 → 2026-12-19)', () => {
  const { fixLeadingSlugDates, slimText } = require('./lib/fetch');
  const raw = ['grudzień 2026', '2025-12-19 Etiuda Świąteczna [https://kulturakosakowo.pl/wydarzenie/2025-12-19-etiuda/]', 'Spektakl odbędzie się 19 grudnia 2026 roku o godz. 11:00.', '19 gru 2026', 'Pokaż szczegóły',
    '2016-12-16 W głowie się nie mieści [https://kulturakosakowo.pl/wydarzenie/2016-12-16-w-glowie/]', 'Spektakl 16 grudnia 2026 roku.', '16 gru 2026',
    '2026-12-12 Spotkanie Piernikowe [https://kulturakosakowo.pl/wydarzenie/2026-12-12-spotkanie/] Expired', 'Spotkanie 12 grudnia 2026.', '12 gru 2026',
    '2026-05-01 Wpis bez daty wyświetlanej [https://x.pl/2026-05-01-a/]', 'Opis.'].join('\n');
  const out = fixLeadingSlugDates(raw).split('\n');
  assert.ok(out[1].startsWith('2026-12-19 Etiuda Świąteczna'), out[1]);
  assert.ok(out[1].includes('https://kulturakosakowo.pl/wydarzenie/2025-12-19-etiuda/'), 'adres podstrony bez zmian');
  assert.ok(out[5].startsWith('2026-12-16 W głowie'), out[5]);
  assert.strictEqual(out[8], raw.split('\n')[8], 'zgodna data – bez zmian');
  assert.strictEqual(out[11], raw.split('\n')[11], 'brak daty wyświetlanej – bez zmian');
  assert.ok(slimText(raw, 5000).includes('2026-12-19 Etiuda'));
});
ok('Bilety24: lista organizatora/obiektu bez menu i sekcji „Popularne w serwisie” (tytuły zostają), inne strony bez zmian', () => {
  const { trimBilety24Listing, slimText } = require('./lib/fetch');
  const raw = ['menu', 'WIDOK:', 'Moby Dick', 'Adaptacja w wykonaniu Teatru Zymk.', '19.01.2027,', 'Reda', 'SPEKTAKL', 'Popularne w serwisie [https://www.bilety24.pl/popularne]', 'Ledisi', '05.11.2027,', 'Katowice'].join('\n');
  const out = trimBilety24Listing(raw, 'https://www.bilety24.pl/organizator/procsb-adam-hebel-1671.html');
  assert.ok(out.startsWith('Moby Dick'), out); assert.ok(!out.includes('Ledisi'));
  assert.strictEqual(trimBilety24Listing(raw, 'https://www.bilety24.pl/obiekt/zakatek-wyobrazni-1562.html'), out);
  assert.strictEqual(trimBilety24Listing(raw, 'https://kul.org.pl/'), raw);
  assert.strictEqual(trimBilety24Listing('bez znacznika', 'https://www.bilety24.pl/organizator/x-1.html'), 'bez znacznika');
  assert.ok(slimText(out, 8000).includes('Moby Dick'));
});
console.log('sources selftest OK –', n, 'testów');
