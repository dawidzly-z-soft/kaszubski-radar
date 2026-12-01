'use strict';
/** Prompty i schematy JSON dla Groka. Teksty systemowe ekstrakcji i posta są czytane z docs/prompts.md (jedno źródło prawdy). */
const fs = require('fs');
const path = require('path');

const md = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'prompts.md'), 'utf8');
const blocks = md.split('System:\n```\n').slice(1).map(b => b.split('```')[0].trim());
const SYS_EXTRACT = blocks[0];
const SYS_COPY = blocks[1];

const CATEGORIES = ['muzyka', 'literatura', 'sztuka', 'warsztaty', 'nauka', 'festyny', 'sport', 'rodzina', 'kaszuby', 'kulinaria', 'inne'];
const S = t => ({ type: [t, 'null'] });
const EVENT_ITEM = {
  type: 'object', additionalProperties: false,
  required: ['title', 'event_type', 'category', 'start_date', 'start_time', 'end_date', 'town', 'venue', 'organizer', 'tickets_info', 'price_text', 'official_url', 'event_status_src', 'voivodeship', 'powiat', 'evidence'],
  properties: {
    title: { type: 'string' }, event_type: S('string'), category: { type: 'string', enum: CATEGORIES },
    start_date: { type: 'string' }, start_time: S('string'), end_date: S('string'), town: S('string'), venue: S('string'),
    organizer: S('string'), tickets_info: S('string'), price_text: S('string'), official_url: S('string'),
    event_status_src: { type: 'string', enum: ['scheduled', 'cancelled'] }, voivodeship: S('string'), powiat: S('string'),
    evidence: { type: 'object', additionalProperties: false, required: ['date', 'time', 'price'], properties: { date: S('string'), time: S('string'), price: S('string') } },
  },
};
const EXTRACT_SCHEMA = { type: 'object', additionalProperties: false, required: ['events'], properties: { events: { type: 'array', items: EVENT_ITEM } } };

const SYS_DISCOVER = `Jesteś researcherem serwisu „Kaszubski Radar” (województwo pomorskie, Polska).
Użyj wyszukiwarki, aby znaleźć NADCHODZĄCE wydarzenia (koncerty, spektakle, festyny, warsztaty, spotkania, wydarzenia sportowe, kaszubskie, KGW itp.)
w podanym subregionie, które odbędą się po {{TODAY}} (najlepiej w ciągu najbliższych 30 dni).
Zasady bezwzględne:
- Zwracaj wyłącznie wydarzenia, które znalazłeś na konkretnej stronie internetowej; "official_url" = adres tej strony (najlepiej strona organizatora lub instytucji, nie Facebook).
- Nie wymyślaj niczego. Brak informacji = null.
- W "evidence" podaj DOSŁOWNE cytaty (2–80 znaków) ze strony official_url zawierające datę, godzinę i cenę (system sprawdzi je na tej stronie).
- Maksymalnie 8 wydarzeń, tylko województwo pomorskie.
- category: jedna z [${CATEGORIES.join(', ')}]; kultura/język/tradycja kaszubska → "kaszuby"; KGW i kulinaria → "kulinaria".
Zwróć JSON zgodny ze schematem.`;

const COPY_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['posts'],
  properties: { posts: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'title', 'description'], properties: { id: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' } } } } },
};
const SYS_COPY_BATCH = SYS_COPY + `
Dostaniesz listę wydarzeń (JSON). Dla KAŻDEGO zwróć obiekt {"id", "title", "description"} z tym samym "id".
Opieraj się WYŁĄCZNIE na polach wpisu i fragmencie "context". Nie dopisuj przymiotników ani motywów (np. „kaszubski”, „rodzinny”, „wyjątkowy”), których nie ma w danych.
Dla wpisów z "kind":"reminder" napisz krótkie przypomnienie (wydarzenie już za 2 dni), bez słowa „Przypomnienie” w tytule (system je doda).`;

module.exports = { SYS_EXTRACT, SYS_COPY, SYS_COPY_BATCH, SYS_DISCOVER, EXTRACT_SCHEMA, COPY_SCHEMA, CATEGORIES };
