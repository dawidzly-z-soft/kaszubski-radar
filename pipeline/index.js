#!/usr/bin/env node
'use strict';
/**
 * KASZUBSKI RADAR – dzienny przebieg (GitHub Actions lub lokalnie).
 *
 *   node pipeline/index.js                     # produkcja: Supabase + Grok; publikacja tylko gdy PUBLISH_ENABLED=true
 *   node pipeline/index.js --dry-run           # nic nie publikuje (zapis do bazy, jeśli są dane Supabase)
 *   node pipeline/index.js --dry-run --no-db --limit 5 --max-grok 5 --discover-max 1   # lokalny test bez bazy
 *
 * Opcje: --limit N (źródła), --ids SRC-001,SRC-002, --max-grok N, --discover/--no-discover, --discover-max N,
 *        --sources-file plik.json (dla --no-db), --out katalog (domyślnie output/)
 */
const fs = require('fs');
const { loadConfig } = require('./lib/config');
const { log, setSecrets } = require('./lib/log');
const { openDb } = require('./lib/db');
const { Grok } = require('./lib/xai');
const { collectFromSources, discover, recordError } = require('./lib/collect');
const { runPublishing, warsawTime } = require('./lib/publish');
const { todayWarsaw } = require('./lib/db');
const { finalize } = require('./lib/report');

function newStats() {
  return {
    sources_checked: 0, sources_unchanged: 0, sources_failed: 0, sources_skipped_budget: 0,
    events_found: 0, events_verified: 0, events_review: 0, events_rejected: 0, duplicates: 0, merged: 0,
    discovery_unverifiable: 0, queue_size: 0, deferred: 0, posts_prepared: 0, posts_published: 0, search_errors: 0, publish_errors: 0,
    found: [], review: [], rejected: [], errors: [], sourceLog: [], discoveryLog: [], reminderLog: [], wouldPublish: [], published: [], compose_rejected: [], publish_duplicates: [],
  };
}

async function main() {
  const cfg = loadConfig();
  setSecrets(cfg.secrets);
  if (cfg.args.help) { console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]); return; }
  if (!cfg.xaiKey) throw new Error('Brak XAI_API_KEY (sekret GitHub lub .secrets/xai_api_key przy --dry-run).');
  if (cfg.publishEnabled && !cfg.canPublish) log.warn('PUBLISH_ENABLED=true, ale publikacja zablokowana (dry-run, --no-db albo brak META_PAGE_ID / META_PAGE_TOKEN).');
  log.info(`Start. Tryb: ${cfg.canPublish ? 'PUBLIKACJA' : 'TESTOWY (would publish)'} · baza: ${cfg.noDb ? 'brak (--no-db)' : 'Supabase REST'} · model: ${cfg.xaiModel} · limit Groka: ${cfg.maxGrokCalls}`);

  const db = openDb(cfg);
  const run = await db.startRun({ trigger: cfg.trigger, dry_run: !cfg.canPublish });
  const ctx = { cfg, db, run, stats: newStats(), snippets: new Map(), reserve: 1 };
  ctx.grok = new Grok(cfg, db, run);
  let status = 'ok';
  try {
    const past = await db.markPast();
    if (past) log.info(`Oznaczono jako przeszłe: ${past}`);

    // budżet: koszt z api_usage w bieżącym miesiącu (Europe/Warsaw) → twardy limit MONTHLY_BUDGET_USD + przydział na przebieg
    await ctx.grok.loadPrices();
    const monthStart = warsawTime(todayWarsaw().slice(0, 8) + '01', '00:00').toISOString();
    const spent = await db.monthSpent(monthStart);
    const b = ctx.grok.setBudget(spent);
    ctx.stats.budget = { monthly: cfg.monthlyBudgetUsd, spentBefore: spent, left: b.left, daysLeft: b.daysLeft, runAllowance: b.runAllowance, stopped: ctx.grok.stopReason };
    log.info(`Budżet: wydano w tym miesiącu ${spent.toFixed(4)} / ${cfg.monthlyBudgetUsd} USD; przydział na ten przebieg ${b.runAllowance.toFixed(3)} USD`);
    if (ctx.grok.stopReason) log.warn('STOP: ' + ctx.grok.stopReason + ' – przebieg bez wywołań Groka.');

    const isoDow = ((new Date(todayWarsaw() + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1;
    const discoverToday = cfg.discover && (cfg.discoverForced || cfg.discoveryDays.includes(isoDow));
    const discoverN = discoverToday && !ctx.grok.stopReason ? Math.min(cfg.discoveryMax, cfg.discoveryTopics.length) : 0;
    const extractBudget = Math.max(0, cfg.maxGrokCalls - 1 - discoverN); // 1 wywołanie zostaje na teksty postów
    const sources = cfg.publishOnly ? [] : await db.listSources({ limit: cfg.maxSources, ids: cfg.args.ids, kashubianShare: cfg.kashubianSourceShare, kashubianRecheckHours: cfg.kashubianRecheckHours });
    log.info(`Źródła do sprawdzenia: ${sources.length}; budżet Groka: ekstrakcja ${extractBudget}, odkrywanie ${discoverN}, teksty 1`);

    ctx.reserve = 1 + discoverN;
    if (cfg.publishOnly) log.info('Tryb --publish-only: bez zbierania, tylko kolejka publikacji.');
    else await collectFromSources(ctx, sources, extractBudget);
    ctx.reserve = 1;
    if (discoverN && !cfg.publishOnly) {
      // rotacja kaszubskich tematów co tydzień: przy DISCOVERY_MAX=1 i 4 tematach każdy temat raz na 4 tygodnie (web_search ≈ 0,11 USD/zapytanie)
      const subs = cfg.discoveryTopics, day = Math.floor(Date.now() / (7 * 864e5));
      const start = (day * discoverN) % subs.length;
      const todays = Array.from({ length: discoverN }, (_, i) => subs[(start + i) % subs.length]);
      await discover(ctx, cfg.args.discoverMax !== undefined || process.env.DISCOVERY_ROTATE === 'false' ? subs.slice(0, discoverN) : todays);
      ctx.stats.discovered_today = true;
    }
    ctx.reserve = 0;
    if (cfg.maxPostsPerRun === 0) log.info('MAX_POSTS_PER_RUN=0 – przebieg tylko zbiera (publikacja w osobnych uruchomieniach).');
    else if (ctx.grok.stopReason && /miesięczny/.test(ctx.grok.stopReason)) { log.warn('Budżet miesięczny wyczerpany – nowe zapowiedzi stoją, ale przypomnienia wychodzą (tekst awaryjny, bez Groka).'); await runPublishing(ctx, { remindersOnly: true }); }
    else await runPublishing(ctx);
    if (ctx.stats.errors.length) status = 'partial';
  } catch (e) {
    status = 'failed';
    log.error(e);
    await recordError(ctx, 'report', 'Przebieg przerwany: ' + e.message).catch(() => {});
  }
  const file = await finalize(ctx, status);
  log.info(`Koniec (${status}). Wywołania Groka: ${ctx.grok.calls}, koszt: ${ctx.grok.usage.cost.toFixed(4)} USD. Raport: ${file}`);
  if (status === 'failed') process.exitCode = 1;
}

main().catch(e => { log.error(e); process.exit(1); });
