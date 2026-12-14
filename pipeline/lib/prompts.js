'use strict';
/** Prompty i schematy JSON dla Groka. Teksty systemowe ekstrakcji i posta są czytane z docs/prompts.md (jedno źródło prawdy). */
const fs = require('fs');
const path = require('path');

const md = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'prompts-csb.md'), 'utf8');
const blocks = md.split('System:\n```\n').slice(1).map(b => b.split('```')[0].trim());
const SYS_EXTRACT = blocks[0];
const SYS_COPY_CSB = blocks[1];
// Przełącznik języka postów (Dawid 13.12.2026 22:36): POST_LANG=csb → kaszubski prompt (docs/prompts-csb.md); domyślnie polski prompt (docs/prompts.md, jak przed 284120c).
const CSB = require('../../src/lang').isCsb();
const SYS_COPY_PL = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'prompts.md'), 'utf8').split('System:\n```\n').slice(1).map(b => b.split('```')[0].trim())[1];
const SYS_COPY = CSB ? SYS_COPY_CSB : SYS_COPY_PL;

const CATEGORIES = ['muzyka', 'literatura', 'sztuka', 'warsztaty', 'nauka', 'festyny', 'sport', 'rodzina', 'kaszuby', 'kulinaria', 'konkursy', 'inne'];
const S = t => ({ type: [t, 'null'] });
const EVENT_ITEM = {
  type: 'object', additionalProperties: false,
  required: ['title', 'event_type', 'category', 'start_date', 'start_time', 'end_date', 'town', 'venue', 'organizer', 'tickets_info', 'price_text', 'official_url', 'event_status_src', 'voivodeship', 'powiat', 'evidence', 'kashubian_score', 'application_deadline', 'audience', 'apply_info', 'apply_url'],
  properties: {
    title: { type: 'string' }, event_type: S('string'), category: { type: 'string', enum: CATEGORIES },
    start_date: { type: 'string' }, start_time: S('string'), end_date: S('string'), town: S('string'), venue: S('string'),
    organizer: S('string'), tickets_info: S('string'), price_text: S('string'), official_url: S('string'),
    event_status_src: { type: 'string', enum: ['scheduled', 'cancelled'] }, voivodeship: S('string'), powiat: S('string'),
    kashubian_score: { type: 'integer', enum: [0, 1, 2, 3] },
    evidence: { type: 'object', additionalProperties: false, required: ['date', 'time', 'price'], properties: { date: S('string'), time: S('string'), price: S('string') } },
    // tylko dla konkursów (kategoria "konkursy"); dla innych wydarzeń null. Nigdy nagrody.
    application_deadline: S('string'), audience: S('string'), apply_info: S('string'), apply_url: S('string'),
  },
};
const EXTRACT_SCHEMA = { type: 'object', additionalProperties: false, required: ['events'], properties: { events: { type: 'array', items: EVENT_ITEM } } };

const SYS_DISCOVER = `Jesteś researcherem serwisu „Kaszubski Radar”, który pokazuje wydarzenia KULTURY KASZUBSKIEJ (Kaszubi jako mniejszość etniczna, województwo pomorskie).
Użyj wyszukiwarki (po polsku i po kaszubsku, np. „kaszëbsczi”, „kaszëbskô”, „wëdarzenié”, „zapraszómë”), aby znaleźć NADCHODZĄCE wydarzenia, które odbędą się po {{TODAY}} (także za kilka miesięcy – typowo kaszubskie publikujemy z dużym wyprzedzeniem):
język kaszubski (konkursy recytatorskie i czytelnicze także szkolne – „Rodnô Mòwa”, „Méster Bëlnégò Czëtaniô”, „Tatczëzna” – gale, finały, dyktanda, msze po kaszubsku, spotkania autorskie), folklor i zespoły regionalne, haft kaszubski, tabaka, gawędy, kolędy kaszubskie,
Zrzeszenie Kaszubsko-Pomorskie i jego oddziały, Muzeum Kaszubskie w Kartuzach, Kaszubski Park Etnograficzny we Wdzydzach, Muzeum Piśmiennictwa i Muzyki Kaszubsko-Pomorskiej w Wejherowie,
Instytut Kaszubski, Radio Kaszëbë, Zjazd Kaszubów, wydarzenia gmin kaszubskich.
Zasady bezwzględne:
- Zwracaj wyłącznie wydarzenia, które znalazłeś na konkretnej stronie internetowej; "official_url" = adres tej strony (najlepiej strona organizatora lub instytucji, nie Facebook).
- Nie wymyślaj niczego. Brak informacji = null.
- W "evidence" podaj DOSŁOWNE cytaty (2–80 znaków) ze strony official_url zawierające datę, godzinę i cenę (system sprawdzi je na tej stronie).
- Maksymalnie 8 wydarzeń, tylko województwo pomorskie.
- category: jedna z [${CATEGORIES.join(', ')}]; kultura/język/tradycja kaszubska → "kaszuby"; KGW i kulinaria → "kulinaria".
- KONKURSY (kategoria "konkursy"): konkursy, dyktanda, turnieje i przeglądy konkursowe (recytatorskie, czytelnicze, wokalne/piosenki, literackie, wiedzy, plastyczne, fotograficzne, festiwalowe konkursy) → "konkursy", także gdy dotyczą kultury kaszubskiej (o kaszubskości decyduje kashubian_score).
  Dla konkursu podaj, TYLKO jeśli są w tekście: application_deadline (termin zgłoszeń/nadsyłania prac, YYYY-MM-DD), audience (kto może wziąć udział, krótko), apply_info (jak zgłosić / gdzie regulamin, krótko), apply_url (link do regulaminu lub zgłoszeń). Dla innych wydarzeń te pola = null.
  NIGDY nie podawaj nagród, pieniędzy, bonów, voucherów, puli nagród ani laureatów – w żadnym polu.
  Ogłoszenia wyników, listy laureatów, werdykty i wręczenia nagród zakończonego konkursu NIE są nadchodzącymi wydarzeniami – nie zwracaj ich.
- kashubian_score: 0–3 wg tego, jak bardzo wydarzenie dotyczy kultury kaszubskiej (3 = typowo kaszubskie).
- Pola opisowe wypełniaj po polsku; kaszubskie nazwy i tytuły tylko dosłownie ze strony.
Zwróć JSON zgodny ze schematem.`;

const COPY_SCHEMA_CSB = {
  type: 'object', additionalProperties: false, required: ['posts'],
  properties: { posts: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'title', 'description', 'cta', 'tickets', 'price', 'audience', 'apply'], properties: { id: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' }, cta: { type: 'string' }, tickets: S('string'), price: S('string'), audience: S('string'), apply: S('string') } } } },
};
const COPY_SCHEMA_PL = {
  type: 'object', additionalProperties: false, required: ['posts'],
  properties: { posts: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'title', 'description', 'cta'], properties: { id: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' }, cta: { type: 'string' } } } } },
};
const COPY_SCHEMA = CSB ? COPY_SCHEMA_CSB : COPY_SCHEMA_PL;
const SYS_COPY_BATCH_CSB = SYS_COPY + `
Dostaniesz listę wydarzeń (JSON). Dla KAŻDEGO zwróć obiekt {"id", "title", "description", "cta", "tickets", "price", "audience", "apply"} z tym samym "id". Wszystkie pola PO KASZUBSKU.
Pole wejściowe "translate" (jeśli jest) zawiera polskie teksty ze źródła (bilety, cena, dla kogo, jak się zgłosić). Przetłumacz je WIERNIE na kaszubski i zwróć w polach tickets / price / audience / apply (null, gdy brak w "translate"): niczego nie dodawaj ani nie pomijaj, zachowaj dokładnie liczby, godziny, ceny, nazwy własne, adresy e-mail i linki.
Polsko→kaszubskie wzorce (słownik Gòłąbka + Dawid; pełna lista docs/glossary-csb.md): się→sã, jest→je, dla→dlô, oraz→i, także→téż, już→ju, wszystkich→wszëtczich, będzie→bãdze, będą→bãdą, więcej→wicy, wydarzenie→wëdarzenié, spotkanie→spòtkanié, koncert→kòncert, dzieci→dzecë, bilet→biliet (bilety→bilietë), kalendarz→kalãdôrz, tydzień→tidzéń, jutro→witro, dziś→dzysô, działalność→dzejanié, twórczość→ùtwórstwò, zapraszamy→rôczimë, was→waji, źródło→zdrój, źródeł→zdrojów (nie „zdrzódłów”; używaj tylko form zdrój / zdroje / zdrojów), link→lopk, tego linka→tègò lopkã (nie „lënk”), wolny→wòlny (np. „Wstãp wòlny”).
Opieraj się WYŁĄCZNIE na polach wpisu i fragmencie "context". Nie dopisuj przymiotników ani motywów (np. „kaszëbsczi”, „rodzinny”, „wyjątkowy”), których nie ma w danych.
Dla wpisów z "kind":"reminder" lub "reminder_early" pisz haczyk i CTA w pilniejszym tonie, ale NIE wstawiaj sam prefiksów „Za tidzéń”, „Witro”, „Dzysô”, „Za dwa dni” ani „Przypomnienie” – właściwą pilność doda system.
Użyj „Zanim sã skùńczą” w CTA tylko gdy tickets_limited=true.
KONKURS (category="konkursy"): "title" mówi, czym jest konkurs; "description" – dla kogo jest konkurs albo co obejmuje (tylko z danych); "cta" – wezwanie do sprawdzenia regulaminu lub zgłoszenia udziału, np. „👉 Przeczëtôj regùlamin kònkùrsu”. NIGDY nie pisz o nagrodach, wygranych, pieniądzach, bonach, voucherach, puli nagród ani laureatach.`;
const SYS_COPY_BATCH_PL = SYS_COPY + `
Dostaniesz listę wydarzeń (JSON). Dla KAŻDEGO zwróć obiekt {"id", "title", "description", "cta"} z tym samym "id".
Opieraj się WYŁĄCZNIE na polach wpisu i fragmencie "context". Nie dopisuj przymiotników ani motywów (np. „kaszubski”, „rodzinny”, „wyjątkowy”), których nie ma w danych.
Dla wpisów z "kind":"reminder" lub "reminder_early" pisz haczyk i CTA w pilniejszym tonie, ale NIE wstawiaj sam prefiksów „To już pojutrze”, „To już jutro”, „Za tydzień” ani „Przypomnienie” – właściwą pilność doda system.
Użyj „Zanim się skończą” w CTA tylko gdy tickets_limited=true.
KONKURS (category="konkursy"): "title" mówi, czym jest konkurs; "description" – dla kogo jest konkurs albo co obejmuje (tylko z danych); "cta" – wezwanie do sprawdzenia regulaminu lub zgłoszenia udziału, np. „👉 Sprawdź regulamin konkursu”. NIGDY nie pisz o nagrodach, wygranych, pieniądzach, bonach, voucherach, puli nagród ani laureatach.`;
const SYS_COPY_BATCH = CSB ? SYS_COPY_BATCH_CSB : SYS_COPY_BATCH_PL;

module.exports = { SYS_EXTRACT, SYS_COPY, SYS_COPY_BATCH, SYS_DISCOVER, EXTRACT_SCHEMA, COPY_SCHEMA, CATEGORIES };
