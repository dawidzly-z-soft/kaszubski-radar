'use strict';
/** Zbieranie: (1) źródła z bazy – pobranie + ekstrakcja Grokiem tylko dla zmienionych treści; (2) odkrywanie Grok web_search. */
const { fetchSource, fetchPage, htmlToText } = require('./fetch');
const { SYS_EXTRACT, SYS_DISCOVER, EXTRACT_SCHEMA } = require('./prompts');
const { processObservation } = require('./events');
const { todayWarsaw } = require('./db');
const { log } = require('./log');

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

async function recordError(ctx, stage, message, extra = {}) {
  ctx.stats.errors.push({ stage, message, ...extra });
  if (stage === 'fetch' || stage === 'extract' || stage === 'discover') ctx.stats.search_errors++;
  await ctx.db.insertError({ run_id: ctx.run.id, stage, message: String(message).slice(0, 2000), source_id: extra.source_id || null, event_id: extra.event_id || null, details: extra.details || null })
    .catch(e => log.warn('errors.insert: ' + e.message));
}

async function extractFromText(ctx, src, text, url) {
  const today = todayWarsaw();
  const r = await ctx.grok.call({
    purpose: 'extract', model: ctx.cfg.xaiExtractModel, reserveUsd: 0.01, schema: EXTRACT_SCHEMA, schemaName: 'events',
    system: SYS_EXTRACT.replace(/\{\{TODAY\}\}/g, today),
    user: `Źródło: ${src.name} (${url})\nDzisiaj: ${today}\n---\n${text}`,
  });
  return (r.data && r.data.events) || [];
}

/** Etap 1: źródła z tabeli sources. extractBudget = ile wywołań Groka wolno zużyć na ekstrakcję. */
async function collectFromSources(ctx, sources, extractBudget) {
  const { db, stats, cfg } = ctx;
  const fetched = await pool(sources, 6, async src => {
    const r = await fetchSource(src, cfg);
    stats.sources_checked++;
    const patch = { last_fetched_at: new Date().toISOString(), last_status: r.status || null };
    if (r.ok) { patch.consecutive_failures = 0; patch.last_error = null; if (r.etag) patch.etag = r.etag; if (r.lastModified) patch.last_modified = r.lastModified; }
    else { patch.consecutive_failures = (src.consecutive_failures || 0) + 1; patch.last_error = r.error; }
    return { src, r, patch };
  });
  let used = 0;
  for (const { src, r, patch } of fetched) {
    const line = { id: src.id, name: src.name, status: r.status, result: '' };
    stats.sourceLog.push(line);
    if (!r.ok) { line.result = 'błąd: ' + r.error; stats.sources_failed++; await recordError(ctx, 'fetch', `${src.id} ${r.url}: ${r.error}`, { source_id: src.id }); await db.updateSource(src.id, patch).catch(e => log.warn(e.message)); continue; }
    if (r.unchanged || (r.hash && r.hash === src.content_hash)) { line.result = 'bez zmian – pominięto Groka'; stats.sources_unchanged++; await db.updateSource(src.id, patch).catch(e => log.warn(e.message)); continue; }
    if (used >= extractBudget || ctx.grok.remaining() <= ctx.reserve) { line.result = 'pominięto – limit wywołań Groka'; stats.sources_skipped_budget++; await db.updateSource(src.id, patch).catch(e => log.warn(e.message)); continue; }
    used++;
    if (ctx.grok.stopReason) { line.result = 'pominięto – ' + ctx.grok.stopReason; stats.sources_skipped_budget++; await db.updateSource(src.id, patch).catch(e => log.warn(e.message)); continue; }
    try {
      const events = await extractFromText(ctx, src, r.text, r.url);
      line.result = `Grok: ${events.length} wydarzeń`;
      patch.content_hash = r.hash; // hash zapisujemy dopiero po udanej ekstrakcji
      for (const e of events) {
        try { await processObservation(e, { ...ctx, source: src, sourceUrl: r.url, sourceText: r.text, subregion: src.subregion }); }
        catch (err) { await recordError(ctx, 'verify', `${src.id} „${e.title}”: ${err.message}`, { source_id: src.id }); }
      }
    } catch (err) {
      if (err.code === 'GROK_BUDGET') { line.result = 'pominięto – ' + err.message; stats.sources_skipped_budget++; ctx.grok.stopReason = ctx.grok.stopReason || err.message; await db.updateSource(src.id, patch).catch(e => log.warn(e.message)); continue; }
      line.result = 'błąd ekstrakcji: ' + err.message;
      await recordError(ctx, 'extract', `${src.id}: ${err.message}`, { source_id: src.id, details: err.raw ? { raw: err.raw } : null });
    }
    await db.updateSource(src.id, patch).catch(e => log.warn(e.message));
  }
}

// --- odkrywanie (web_search) ---
const AGGREGATORS = /(^|\.)(facebook|fb|instagram|eventbrite|biletyna|ebilet|kupbilecik|going|goingapp|bilety24|trojmiasto|naszemiasto|allevents|evensi|kiwiportal|tix|ticketmaster|eventim|google|youtube|x|twitter)\./i;
const OFFICIAL_HOST = /(\.gov\.pl$|gmina|urzad|^(www\.)?u[gm][a-z\-]*\.|starostwo|powiat|gok|mok|cok|dk\.|domkultury|centrumkultury|ck[a-z]*\.|biblioteka|bibl|gbp|mbp|muzeum|parafia|teatr|filharmonia|opera|osir|mosir|kgw|szkola|zsp|sp\d)/i;
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };

async function discover(ctx, subregions) {
  const { stats, cfg } = ctx;
  const official = new Map((await ctx.db.listAllSourcesLite()).map(s => [hostOf(s.url), s]));
  const today = todayWarsaw();
  for (const sub of subregions) {
    if (ctx.grok.remaining() <= ctx.reserve) { stats.discoveryLog.push({ subregion: sub, result: 'pominięto – limit Groka' }); continue; }
    let events = [], citations = [];
    try {
      const r = await ctx.grok.call({
        purpose: 'search', webSearch: true, reserveUsd: 0.01, schema: EXTRACT_SCHEMA, schemaName: 'events',
        system: SYS_DISCOVER.replace(/\{\{TODAY\}\}/g, today),
        user: `Temat: ${sub}\nWojewództwo pomorskie, Kaszuby.\nDzisiaj: ${today}\nZnajdź nadchodzące wydarzenia kultury kaszubskiej i zwróć JSON.`,
      });
      events = (r.data && r.data.events) || []; citations = r.citations;
    } catch (err) { stats.discoveryLog.push({ subregion: sub, result: 'błąd: ' + err.message }); await recordError(ctx, 'discover', `${sub}: ${err.message}`); continue; }
    stats.discoveryLog.push({ subregion: sub, result: `${events.length} kandydatów, ${citations.length} cytowań` });
    // Każdy kandydat: pobieramy stronę official_url (bez Groka) i weryfikujemy cytaty na tej stronie.
    const pages = await pool(events, 4, async e => {
      const url = e.official_url;
      try {
        if (!url) throw new Error('brak official_url');
        const r = await fetchPage(url, cfg);
        if (r.status >= 400 || !r.body) throw new Error('HTTP ' + r.status);
        return { text: htmlToText(r.body, r.finalUrl).slice(0, cfg.pageTextLimit), finalUrl: r.finalUrl };
      } catch (err) { stats.discovery_unverifiable++; return { text: '', finalUrl: url, error: err.message }; }
    });
    // przetwarzanie sekwencyjne (antyduplikacja bez wyścigów)
    for (const [i, e] of events.entries()) {
      const { text, finalUrl } = pages[i];
      const host = hostOf(finalUrl || '');
      const known = official.get(host);
      const isOfficial = known ? !!known.is_official : (!!host && !AGGREGATORS.test(host) && OFFICIAL_HOST.test(host));
      const src = { id: known ? known.id : null, is_official: isOfficial, name: 'web_search' };
      try {
        // strona niepobrana → pusty tekst → verify nie znajdzie cytatu z datą → status needs_review (nic nie publikujemy na wiarę)
        await processObservation(e, { ...ctx, source: src, sourceUrl: finalUrl || e.official_url, sourceText: text || ' ', subregion: known ? known.subregion : 'Kaszuby' });
      } catch (err) { await recordError(ctx, 'verify', `web_search „${e.title}”: ${err.message}`); }
    }
  }
}

module.exports = { collectFromSources, discover, recordError, pool };
