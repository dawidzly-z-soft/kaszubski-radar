'use strict';
/** Raport dzienny: markdown (artefakt GitHub Actions) + wpis w tabeli runs. */
const fs = require('fs');
const path = require('path');

const usd = n => Number(n || 0).toFixed(4) + ' USD';
const esc = s => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

function buildReport(ctx) {
  const { cfg, stats, grok, run } = ctx;
  const u = grok.usage;
  const date = new Intl.DateTimeFormat('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'full', timeStyle: 'short' }).format(new Date(run.started_at || Date.now()));
  const mode = cfg.canPublish ? 'PUBLIKACJA WŁĄCZONA' : `TRYB TESTOWY – bez publikacji${cfg.noDb ? ', bez bazy (--no-db)' : ''}`;
  const L = [];
  L.push(`# Kaszubski Radar – raport dzienny`, '', `**${date}** · ${mode} · baza: ${ctx.db.kind} · model: \`${cfg.xaiModel}\``, '');
  L.push('## Podsumowanie', '', '| Pozycja | Liczba |', '|---|---|');
  const rows = [
    ['Sprawdzone źródła', stats.sources_checked], ['– bez zmian (Grok pominięty)', stats.sources_unchanged], ['– błędy pobierania', stats.sources_failed], ['– pominięte (limit Groka)', stats.sources_skipped_budget],
    ['Znalezione wydarzenia (obserwacje)', stats.events_found], ['Zweryfikowane (nowe)', stats.events_verified], ['Do wyjaśnienia (wstrzymane)', stats.events_review],
    ['Odrzucone', stats.events_rejected], ['Duplikaty (w tym scalone)', `${stats.duplicates} (${stats.merged})`], ['Kolejka publikacji', stats.queue_size],
    ['Przygotowane posty', stats.posts_prepared], ['Opublikowane posty', stats.posts_published], ['Pominięte jako duplikat już opublikowanego', (stats.publish_duplicates || []).length], ['Błędy wyszukiwania', stats.search_errors], ['Błędy publikacji', stats.publish_errors],
  ];
  for (const [k, v] of rows) L.push(`| ${k} | ${v ?? 0} |`);
  if (stats.min_posts_per_day) {
    const q = stats.quota || {};
    L.push('', '## Minimum dzienne', '', `Posty dziś przed przebiegiem: **${stats.published_today_before ?? 0}** (z minimum **${stats.min_posts_per_day}**; bez górnego limitu) · slot ${q.slot ?? '?'}/${q.totalSlots ?? '?'} (tempo: do tej pory powinno być ${q.expected ?? '?'}) · w tym przebiegu zaplanowano ${stats.planned_this_run ?? 0} (przypomnienia ${stats.reminders_due ?? 0}).`);
    if (stats.outside_window) L.push('', '> Poza oknem publikacji (noc) – nic nie wyszło.');
    if (stats.shortfall) L.push('', `> ⚠️ Do tempa minimum brakuje ${stats.shortfall} postów – za mało zweryfikowanych wydarzeń KASZUBSKICH (niekaszubskich nie dopełniamy, niczego nie wymyślamy).`);
    L.push('', `Bramka kaszubska (publikujemy tylko ocenę ≥ 2): kolejka kaszubska ${stats.queue_kashubian ?? 0} · zablokowane niekaszubskie zweryfikowane ${stats.blocked_non_kashubian ?? 0} · przypomnienia pominięte jako niekaszubskie ${stats.reminders_blocked_non_kashubian ?? 0}.`);
    if (stats.postponed_by_time) L.push('', `> ${stats.postponed_by_time} post(ów) czeka na następny slot (budżet czasu przebiegu).`);
  }
  const B = stats.budget;
  if (B) {
    L.push('', '## Budżet', '', `Limit miesięczny: **${B.monthly} USD** · wydano w tym miesiącu przed przebiegiem: ${usd(B.spentBefore)} · ten przebieg: ${usd(u.cost)} · zostało: ${usd(B.monthly - B.spentBefore - u.cost)} · przydział na przebieg: ${usd(B.runAllowance)} (pozostały budżet / ${B.daysLeft} dni × 2)`);
    if (B.spentBefore + u.cost >= 10) L.push('', `> ⚠️ Koszt miesiąca przekroczył 10 USD (limit ${B.monthly} USD) – sprawdź, czy tempo ekstrakcji jest uzasadnione.`);
    if (grok.stopReason) L.push('', `> ⚠️ **STOP BUDŻETOWY:** ${grok.stopReason}. Część pracy (ekstrakcja / teksty) pominięta – wywołania Groka wstrzymane.`);
  }
  L.push('', '## Zużycie API (xAI)', '', `Wywołania: **${grok.calls}** / limit ${cfg.maxGrokCalls} · tokeny wejście ${u.input} (cache ${u.cached}), wyjście ${u.output} · web_search: ${u.webSearch} · **koszt: ${usd(u.cost)}**`, '');
  L.push('| Cel | Wywołania | Wejście | Wyjście | web_search | Koszt |', '|---|---|---|---|---|---|');
  for (const [k, b] of Object.entries(grok.byPurpose)) L.push(`| ${k} | ${b.calls} | ${b.input} | ${b.output} | ${b.webSearch} | ${usd(b.cost)} |`);

  const posts = cfg.canPublish ? stats.published : stats.wouldPublish;
  L.push('', cfg.canPublish ? '## Opublikowane posty' : '## Posty, które ZOSTAŁYBY opublikowane (would publish)', '');
  if (!posts.length) L.push('_brak_');
  for (const p of posts) {
    L.push(`### ${p.kind === 'reminder' ? '⏰ ' : p.kind === 'reminder_early' ? '📌 ' : ''}${p.title}`, '', `Slot: ${p.slot}${p.scheduled_for ? ' (zaplanowane: ' + p.scheduled_for + ')' : ''} · symbol: \`${p.symbol}\` · baner: \`${path.relative(cfg.outDir, p.banner)}\`${p.fb_post_id ? ' · post: https://www.facebook.com/' + p.fb_post_id : ''}`, '', '```', p.message, '```', '');
  }
  if (stats.compose_rejected.length) { L.push('## Teksty odrzucone przez walidator', ''); for (const c of stats.compose_rejected) L.push(`- ${esc(c.title)}: ${esc(c.problems.join('; '))}`); L.push(''); }
  if ((stats.publish_duplicates || []).length) { L.push('## Pominięte jako duplikat już opublikowanego wydarzenia', ''); for (const d of stats.publish_duplicates) L.push(`- ${esc(d.title)} (${d.start_date || '?'}, ${esc(d.town || '')}): ${esc(d.reason)}`); L.push(''); }
  if (stats.found.length) { L.push('## Nowe wydarzenia', '', '| Status | Data | Godz. | Wydarzenie | Miejscowość | Kategoria | Źródło |', '|---|---|---|---|---|---|---|'); for (const e of stats.found) L.push(`| ${e.status} | ${e.start_date} | ${e.start_time || '–'} | [${esc(e.title)}](${e.url}) | ${esc(e.town)} | ${e.category} | ${e.source} |`); L.push(''); }
  if ((stats.awaiting_approval || []).length) { L.push('## Czeka na zgodę właściciela (ocena 2 lub niejednoznaczne uzasadnienie) – nie publikowane automatycznie', ''); for (const r of stats.awaiting_approval) L.push(`- **${esc(r.title)}** (${r.start_date}, ${esc(r.town || '')}, ocena ${r.score}) – ${esc(r.reason)} – id ${r.id}`); L.push('', 'Decyzja: `node pipeline/approvals.js approve <id>` albo `reject <id>`.', ''); }
  if (stats.review.length) { L.push('## Wstrzymane – do wyjaśnienia', ''); for (const r of stats.review) L.push(`- **${esc(r.title)}** (${r.start_date}, ${esc(r.town)}) – ${esc(r.reasons.join('; '))} – ${r.url}`); L.push(''); }
  if (stats.rejected.length) { L.push('## Odrzucone', ''); for (const r of stats.rejected) L.push(`- ${esc(r.title)} (${r.start_date || '?'}) – ${esc(r.reason)} [${r.source}]`); L.push(''); }
  if (stats.reminderLog.length) { L.push('## Przypomnienia', ''); for (const r of stats.reminderLog) L.push(`- ${esc(r.title)}: ${esc(r.result)}`); L.push(''); }
  L.push('## Źródła', '', '| ID | Źródło | HTTP | Wynik |', '|---|---|---|---|'); for (const s of stats.sourceLog) L.push(`| ${s.id} | ${esc(s.name)} | ${s.status || '–'} | ${esc(s.result)} |`);
  if (stats.discoveryLog.length) { L.push('', '## Odkrywanie (Grok web_search)', ''); for (const d of stats.discoveryLog) L.push(`- ${d.subregion}: ${esc(d.result)}`); }
  if (stats.errors.length) { L.push('', '## Błędy', ''); for (const e of stats.errors) L.push(`- [${e.stage}] ${esc(e.message)}`); }
  return L.join('\n') + '\n';
}

async function finalize(ctx, status) {
  const { cfg, stats, grok, run, db } = ctx;
  const md = buildReport(ctx);
  fs.mkdirSync(cfg.outDir, { recursive: true });
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const file = path.join(cfg.outDir, `raport-${day}.md`);
  fs.writeFileSync(file, md);
  fs.writeFileSync(path.join(cfg.outDir, `przebieg-${day}.json`), JSON.stringify({ run_id: run.id, mode: cfg.canPublish ? 'publish' : 'dry', stats, usage: grok.usage, byPurpose: grok.byPurpose }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  await db.finishRun(run.id, {
    finished_at: new Date().toISOString(), sources_checked: stats.sources_checked, events_found: stats.events_found,
    events_verified: stats.events_verified, events_rejected: stats.events_rejected, duplicates: stats.duplicates,
    posts_prepared: stats.posts_prepared, posts_published: stats.posts_published, search_errors: stats.search_errors, publish_errors: stats.publish_errors,
    tokens_input: grok.usage.input, tokens_cached: grok.usage.cached, tokens_output: grok.usage.output,
    tool_calls_web: grok.usage.webSearch, tool_calls_x: grok.usage.xSearch, cost_usd: Number(grok.usage.cost.toFixed(4)),
    report_text: md.slice(0, 100000), status,
  });
  return file;
}

module.exports = { buildReport, finalize };
