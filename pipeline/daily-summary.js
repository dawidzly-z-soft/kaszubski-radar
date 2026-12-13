'use strict';
/**
 * Podsumowanie dnia (do raportu dziennego ok. 21:30): ile postów wyszło dziś (główne / przypomnienia / przeglądy) względem minimum
 * MIN_POSTS_PER_DAY (12, bez górnego limitu), jaka kolejka została, błędy i koszt miesiąca. Tylko odczyt z bazy – niczego nie publikuje.
 *   node pipeline/daily-summary.js            (w Actions: SUPABASE_URL/SUPABASE_SERVICE_KEY z sekretów; lokalnie: .secrets)
 * Wynik: Markdown na stdout (+ JSON z --json).
 */
const { loadConfig } = require('./lib/config');
const { SupabaseDb, todayWarsaw, shiftDate } = require('./lib/db');
const { warsawTime } = require('./lib/publish');
const { isPublishable, canAutoPublish, needsApproval } = require('../src/kashubian');

(async () => {
  const cfg = loadConfig(process.argv.slice(2).includes('--json') ? ['--dry-run', '--json'] : ['--dry-run']);
  const db = new SupabaseDb(cfg);
  const today = todayWarsaw();
  const from = warsawTime(today, '00:00').toISOString();
  const rows = await db.q(db.sb.from('publications').select('kind,status,published_at,scheduled_for,events(title,town,start_date,kashubian_score)').in('status', ['published', 'queued']).or(`published_at.gte.${from},scheduled_for.gte.${from}`), 'publications.today');
  const digests = await db.digestsSince(from).catch(() => 0);
  const by = { main: [], reminder_early: [], reminder: [] };
  for (const r of rows) (by[r.kind] || (by[r.kind] = [])).push(r);
  const total = rows.length + digests;
  const queue = await db.publishQueue(400);
  const kas = queue.filter(e => canAutoPublish(e, cfg.publishMinScore)).length;   // 13.12.2026: do publikacji tylko ocena 3 lub zgoda właściciela
  const held = queue.filter(e => isPublishable(e, cfg.publishMinScore) && !canAutoPublish(e, cfg.publishMinScore)).length;   // ocena 2 / niejednoznaczne – czeka na zgodę
  const errs = await db.q(db.sb.from('errors').select('stage,message').gte('created_at', from).order('created_at', { ascending: false }).limit(200), 'errors.today').catch(() => []);
  const spent = await db.monthSpent(today.slice(0, 8) + '01T00:00:00+01:00').catch(() => null);
  const res = { date: today, total, min: cfg.minPostsPerDay, main: by.main.length, reminders: (by.reminder_early || []).length + (by.reminder || []).length, digests, queue_total: queue.length, queue_kashubian: kas, queue_awaiting_approval: held, queue_other: queue.length - kas, errors: errs.length, month_cost_usd: spent === null ? null : Number(spent.toFixed(3)), ok: total >= cfg.minPostsPerDay };
  if (process.argv.includes('--json')) { console.log(JSON.stringify(res)); return; }
  const L = [`# Kaszubski Radar – podsumowanie dnia ${today}`, '',
    `**Posty dziś: ${total} / minimum ${cfg.minPostsPerDay}** ${res.ok ? '✅ minimum osiągnięte' : '⚠️ poniżej minimum'} (bez górnego limitu)`, '',
    `* główne: ${res.main}, przypomnienia: ${res.reminders}, przeglądy: ${digests}`,
    `* kolejka zweryfikowanych, jeszcze nieopublikowanych: ${queue.length} (do publikacji – kaszubskie: ${kas}; czeka na zgodę właściciela (ocena 2 / niejednoznaczne): ${held}; zablokowane jako niekaszubskie: ${queue.length - kas - held})`,
    `* błędy dziś: ${errs.length}${errs.length ? ' (np. ' + errs.slice(0, 3).map(e => `[${e.stage}] ${String(e.message).slice(0, 80)}`).join('; ') + ')' : ''}`,
    `* koszt xAI w tym miesiącu: ${spent === null ? 'brak danych' : spent.toFixed(2) + ' USD'} z ${cfg.monthlyBudgetUsd || 15} USD${spent !== null && spent >= 10 ? ' ⚠️ powyżej 10 USD' : ''}`, ''];
  if (!res.ok) L.push(`> Minimum ${cfg.minPostsPerDay} nie zostało osiągnięte (brakuje ${cfg.minPostsPerDay - total}) z braku wydarzeń KASZUBSKICH – Radar publikuje wyłącznie wydarzenia kaszubskie i nie dopełnia niekaszubskimi (kolejka kaszubska: ${kas}).`, '');
  const titles = rows.filter(r => r.events).map(r => `${r.kind === 'main' ? '' : '⏰ '}${r.events.title} (${r.events.town || '?'}, ${r.events.start_date})`);
  if (titles.length) L.push('## Dzisiejsze posty', '', ...titles.map(t => '* ' + t), '');
  console.log(L.join('\n'));
})().catch(e => { console.error(e.message); process.exit(1); });
