'use strict';
/**
 * Konfiguracja przebiegu. Źródło: zmienne środowiskowe (GitHub Actions: secrets + vars) i flagi CLI.
 * Sekrety NIGDY nie są logowane – patrz lib/log.js (redakcja).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

/** Lokalnie (tylko --dry-run) sekrety można czytać z .secrets/ – plik nigdy nie trafia do gita. */
function localSecret(name) {
  const p = path.join(ROOT, '.secrets', name);
  try { return fs.readFileSync(p, 'utf8').trim(); } catch { return undefined; }
}

function parseArgs(argv) {
  const a = { dryRun: false, noDb: false, limit: undefined, maxGrok: undefined, discover: undefined, sourcesFile: undefined, out: undefined, ids: undefined, kind: undefined, asOf: undefined };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]; const v = () => argv[++i];
    if (k === '--dry-run') a.dryRun = true;
    else if (k === '--no-db') a.noDb = true;
    else if (k === '--publish-only') a.publishOnly = true;
    else if (k === '--limit') a.limit = Number(v());
    else if (k === '--max-grok') a.maxGrok = Number(v());
    else if (k === '--discover') a.discover = true;
    else if (k === '--no-discover') a.discover = false;
    else if (k === '--discover-max') a.discoverMax = Number(v());
    else if (k === '--sources-file') a.sourcesFile = v();
    else if (k === '--ids') a.ids = v().split(',').map(s => s.trim()).filter(Boolean);
    else if (k === '--out') a.out = v();
    else if (k === '--kind') a.kind = v();           // przeglądy: auto | weekend | month
    else if (k === '--as-of') a.asOf = v();          // przeglądy, TYLKO dry-run: udawana chwila (YYYY-MM-DDTHH:MM, czas warszawski)
    else if (k === '--help' || k === '-h') a.help = true;
    else throw new Error('Nieznana opcja: ' + k);
  }
  return a;
}

const bool = (v, d = false) => v === undefined || v === '' ? d : /^(1|true|yes|tak|on)$/i.test(String(v));
/** 'HH:MM' → minuty od północy */
const hm = (v, d) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v === undefined || v === '' ? d : v).trim()) || /^(\d{1,2}):(\d{2})$/.exec(d); return Number(m[1]) * 60 + Number(m[2]); };
const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

function loadConfig(argv = process.argv.slice(2), env = process.env) {
  const args = parseArgs(argv);
  const local = args.dryRun || args.noDb; // lokalne sekrety tylko w trybach testowych
  const pick = (envName, file) => (env[envName] && env[envName].trim()) || (local && file ? localSecret(file) : undefined);
  const cfg = {
    ROOT,
    args,
    dryRun: args.dryRun || bool(env.DRY_RUN, false),
    noDb: args.noDb,
    trigger: env.GITHUB_EVENT_NAME === 'schedule' ? 'cron' : 'manual',

    // --- publikacja: DOMYŚLNIE WYŁĄCZONA ---
    publishEnabled: bool(env.PUBLISH_ENABLED, false),
    // Rozkład w czasie: przez sloty crona co godzinę (SLOT_*), bez scheduled_publish_time.
    // SCHEDULE_POSTS=true = eksperymentalnie planowanie przez Graph (scheduled_publish_time) – nieprzetestowane na żywo.
    schedulePosts: bool(env.SCHEDULE_POSTS, false),
    publishOnly: args.publishOnly || bool(env.PUBLISH_ONLY, false),   // bez zbierania – tylko kolejka publikacji
    graphVersion: env.GRAPH_VERSION || 'v27.0',
    metaPageId: pick('META_PAGE_ID'),
    metaPageToken: pick('META_PAGE_TOKEN'), // tylko ze zmiennej środowiskowej (GitHub secret) – nigdy z pliku lokalnego

    // --- publiczne Strony Facebooka jako źródła (Graph API + Page Public Content Access) – DOMYŚLNIE WYŁĄCZONE ---
    fbPagesEnabled: bool(env.FB_PAGES_ENABLED, false),
    fbPagesToken: (env.FB_PAGES_ACCESS_TOKEN || '').trim() || undefined,   // token użytkownika systemowego; tylko ze zmiennej środowiskowej
    fbPagesFile: env.FB_PAGES_FILE || path.join(ROOT, 'sources', 'fb_pages.json'),
    fbPagesLimit: num(env.FB_PAGES_LIMIT, 25),                // ile ostatnich postów Strony (max 100 wg Graph API)
    fbPagesMaxAgeDays: num(env.FB_PAGES_MAX_AGE_DAYS, 45),    // starsze posty pomijamy

    // --- xAI ---
    xaiKey: pick('XAI_API_KEY', 'xai_api_key'),
    xaiBase: env.XAI_BASE_URL || 'https://api.x.ai/v1',
    xaiModel: env.XAI_MODEL || 'grok-4.20-0309-non-reasoning',            // teksty postów (+ web_search)
    // ekstrakcja: najtańszy działający model ze structured output. 01.12.2026 GET /v1/language-models zwraca
    // jako najtańsze grok-4.20-0309-non-reasoning i grok-4.3 (oba 1,25 / 2,50 USD za 1 mln tokenów) – brak tańszych (fast/mini).
    xaiExtractModel: env.XAI_EXTRACT_MODEL || env.XAI_MODEL || 'grok-4.20-0309-non-reasoning',
    monthlyBudgetUsd: num(env.MONTHLY_BUDGET_USD, 15),                     // twardy limit miesięczny liczony z api_usage

    maxGrokCalls: num(args.maxGrok ?? env.MAX_GROK_CALLS, 55),   // twardy limit wywołań na przebieg (kontrola kosztów)
    discover: args.discover ?? bool(env.DISCOVERY_ENABLED, true), // web_search (drogie: ~0,11 USD/zapytanie)
    // dni tygodnia z odkrywaniem (1=pon … 7=niedz). Domyślnie tylko poniedziałek. --discover wymusza niezależnie od dnia.
    discoverForced: args.discover === true,
    discoveryDays: (env.DISCOVERY_DAYS || '1').split(',').map(Number).filter(n => n >= 1 && n <= 7),
    discoveryMax: num(args.discoverMax ?? env.DISCOVERY_MAX, 1),
    // tematy cotygodniowego wyszukiwania (rotacja co tydzień; rozdzielone „|”) – kultura kaszubska
    discoveryTopics: (env.DISCOVERY_TOPICS || [
      'język kaszubski: konkursy, dyktanda (Kaszëbsczé Diktando), msze po kaszubsku, spotkania autorskie, kaszëbskô lëteratura',
      'Zrzeszenie Kaszubsko-Pomorskie i oddziały ZKP: spotkania, promocje książek, opłatki, Zjazd Kaszubów, Gryf Pomorski',
      'kaszubskie muzea i skanseny: Muzeum Kaszubskie Kartuzy, Kaszubski Park Etnograficzny Wdzydze, Muzeum Piśmiennictwa Wejherowo – warsztaty haftu, tabaki, rękodzieła',
      'folklor kaszubski: zespoły regionalne, kolędy i kolędnicy kaszubscy, gawędy, festiwale folkloru, wëdarzenia w gminach kaszubskich',
      'konkursy szkolne i recytatorskie po kaszubsku: Rodnô Mòwa, Méster Bëlnégò Czëtaniô, Tatczëzna, Kaszëbsczé Diktando – eliminacje powiatowe, finały i gale (daty i miejsca)',
    ].join('|')).split('|').map(s => s.trim()).filter(Boolean),
    kashubianSourceShare: num(env.KASHUBIAN_SOURCE_SHARE, 0.9),   // część dziennej rotacji dla źródeł kaszubskich (reszta – cykl tygodniowy pozostałych)
    kashubianRecheckHours: num(env.KASHUBIAN_RECHECK_HOURS, 36),  // źródła kaszubskie co ~1,5 dnia (częściej niż reszta, nie wszystkie codziennie)
    publishMinScore: Math.max(2, num(env.PUBLISH_MIN_KASHUBIAN_SCORE, 2)),   // decyzja 11.12.2026: publikujemy WYŁĄCZNIE wydarzenia kaszubskie (ocena ≥ 2); nie da się obniżyć poniżej 2
    kashubianMinScore: Math.max(2, num(env.KASHUBIAN_MIN_SCORE, 2)),            // od tej oceny: publikacja od razu (bez horyzontu 30 dni, bez limitów miejscowości/kategorii)
    maxLeadDays: num(env.MAX_LEAD_DAYS, 270),                      // wydarzenia dalej niż tyle dni czekają (zabezpieczenie przed błędnie odczytanym rokiem); dotyczy też ocen ≥ 1
    // Harmonogram i minimum dzienne (decyzja właściciela 11.12.2026: BRAK górnego limitu postów, MINIMUM 12 na dobę, „ma się dziać na profilu”)
    minPostsPerDay: num(env.MIN_POSTS_PER_DAY, 12),                // minimum WSZYSTKICH postów dziennie (główne + przypomnienia + przeglądy); górnego limitu nie ma
    slotFrom: hm(env.SLOT_FROM, '08:00'), slotTo: hm(env.SLOT_TO, '21:00'), slotStepMin: num(env.SLOT_STEP_MIN, 60),   // sloty crona: co godzinę 08:00–21:00 (14 przebiegów publikujących)
    postWindowFrom: hm(env.POST_WINDOW_FROM, '07:30'), postWindowTo: hm(env.POST_WINDOW_TO, '22:30'),                    // poza oknem (noc) nic nie wychodzi; dry-run nie jest ograniczony
    postGapSeconds: num(env.POST_GAP_SECONDS, 120),                // odstęp między kolejnymi postami wewnątrz jednego przebiegu (tylko przy prawdziwej publikacji)
    runMaxMinutes: num(env.RUN_MAX_MINUTES, 0),                    // budżet czasu publikacji w jednym przebiegu; 0 = bez limitu (13.12.2026: brak ograniczeń publikowania); >0 = reszta czeka na następny slot
    kashubianStrongScore: num(env.KASHUBIAN_STRONG_SCORE, 2),      // od tej oceny: wszystko wychodzi od razu w najbliższym slocie (co godzinę); ocena niższa (1) – równomiernie do końca dnia
    ignorePostWindow: bool(env.IGNORE_POST_WINDOW, false),         // tylko testy
    nowMinutes: env.NOW_MINUTES ? Number(env.NOW_MINUTES) : undefined, // tylko testy: udawana godzina (minuty od północy)
    collectOnly: bool(env.COLLECT_ONLY, false),                    // przebieg tylko zbiera (cron 06:00)
    earlyReminderMinScore: num(env.EARLY_REMINDER_MIN_SCORE, 3),   // od tej oceny: publikacja bez limitu wyprzedzenia + 2 przypomnienia
    earlyReminderDays: num(env.EARLY_REMINDER_DAYS, 7),            // wczesne przypomnienie: tyle dni przed (okno do 5 dni przed)
    publishHorizonDays: num(env.PUBLISH_HORIZON_DAYS, 30),         // pozostałe: post główny najwcześniej tyle dni przed (pomijane, gdy brakuje do minimum)
    // ceny (USD) – docs.x.ai, 29.11.2026; aktualizuj, gdy xAI zmieni cennik
    price: { in: num(env.PRICE_IN, 1.25), cached: num(env.PRICE_CACHED, 0.20), out: num(env.PRICE_OUT, 2.50), webSearchCall: num(env.PRICE_WEB_SEARCH_CALL, 0.005) },

    // --- Supabase (REST / PostgREST, klucz service_role) ---
    supabaseUrl: env.SUPABASE_URL || (local ? 'https://vsiqmzguqyzbedoopbnu.supabase.co' : undefined),
    supabaseKey: pick('SUPABASE_SERVICE_KEY', 'supabase_service_key'),

    // --- przeglądy (karuzele: Weekend na Kaszubach, Kalendarz miesiąca) ---
    digestKind: args.kind || env.DIGEST_KIND || 'auto',
    digestAsOf: args.asOf || (env.DIGEST_AS_OF && env.DIGEST_AS_OF.trim()) || undefined,
    digestWeekendMax: num(env.DIGEST_WEEKEND_MAX, 8),
    digestWeekendMinKashubian: num(env.DIGEST_WEEKEND_MIN_KASHUBIAN, 1),   // weekend bez choćby 1 wydarzenia kaszubskiego nie wychodzi
    digestMonthMax: num(env.DIGEST_MONTH_MAX, 14),
    digestMonthMinItems: num(env.DIGEST_MONTH_MIN_ITEMS, 3),
    digestPin: bool(env.DIGEST_PIN, true),                                 // próba przypięcia kalendarza (Graph może odmówić)

    // --- limity ---
    maxSources: num(args.limit ?? env.MAX_SOURCES, 70),            // rotacja: ~45 kaszubskich + ~15 pozostałych (SS-21: kaszubskie mają pierwszeństwo); pozostałe ≈ raz na tydzień, kaszubskie częściej
    maxPerCategory: num(env.MAX_PER_CATEGORY, 2),
    maxPerTown: num(env.MAX_PER_TOWN, 2),
    pageTextLimit: num(env.PAGE_TEXT_LIMIT, 8000),              // tekst strony po odchudzeniu (lib/fetch.js → slimText)
    fetchTimeoutMs: num(env.FETCH_TIMEOUT_MS, 20000),
    userAgent: env.USER_AGENT || 'KaszubskiRadarBot/0.2 (+https://www.facebook.com/profile.php?id=61597095029750)',
    bannerTheme: env.BANNER_THEME || 'cream',
    outDir: path.resolve(args.out || env.OUTPUT_DIR || path.join(ROOT, 'output')),
    sourcesFile: args.sourcesFile ? path.resolve(args.sourcesFile) : path.join(ROOT, 'sources', 'zrodla_pomorskie.json'),
  };
  // Publikacja wymaga jednocześnie: flagi, braku dry-run, bazy i obu danych Meta.
  cfg.canPublish = cfg.publishEnabled && !cfg.dryRun && !cfg.noDb && !!cfg.metaPageId && !!cfg.metaPageToken;
  cfg.secrets = [cfg.xaiKey, cfg.metaPageToken, cfg.fbPagesToken, cfg.supabaseKey].filter(Boolean);
  return cfg;
}

module.exports = { loadConfig, ROOT };
