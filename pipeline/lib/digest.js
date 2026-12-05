'use strict';
/**
 * Przeglądy: „Weekend na Kaszubach” (czwartek ~18:00) i „Kalendarz miesiąca” (1. dnia miesiąca ~9:00).
 * Dane z bazy → wybór (src/digest.js) → grafiki (digest/render.py) → tekst z szablonu (bez Groka, koszt 0) →
 * karuzela na Stronie (Graph: zdjęcia published=false + post /feed z attached_media) → zapis w tabeli digests.
 * Idempotencja: UNIQUE (kind, period_key) w digests – ten sam weekend / miesiąc nigdy nie wychodzi dwa razy.
 * Okno: poza oknem (czwartek 17:30–23:59 / 1. dnia miesiąca 08:30–23:59) przebieg nic nie robi.
 * Publikacja TYLKO gdy cfg.canPublish (PUBLISH_ENABLED=true, brak dry-run, są dane Meta).
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const D = require('../../src/digest');
const { log } = require('./log');
const { warsawTime } = require('./publish');

const MAX_SLIDES = 10;
const RENDER = path.join(__dirname, '..', '..', 'digest', 'render.py');

function renderSlides(spec, specFile) {
  fs.mkdirSync(spec.out_dir, { recursive: true });
  for (const f of fs.readdirSync(spec.out_dir)) if (/\.png$/.test(f)) fs.rmSync(path.join(spec.out_dir, f));   // bez starych slajdów z poprzedniego przebiegu
  fs.writeFileSync(specFile, JSON.stringify(spec, null, 2));
  const r = spawnSync(process.env.PYTHON || 'python3', [RENDER, specFile], { encoding: 'utf8', timeout: 180000 });
  if (r.status !== 0) throw new Error('Render grafik nie powiódł się: ' + String(r.stderr || r.error || '').slice(-600));
  const files = JSON.parse(r.stdout.trim().split('\n').pop()).files;
  if (!files.length) throw new Error('Render nie zwrócił żadnej grafiki');
  return files;
}

// ------------------------------------------------------------------ Graph API
function graphErr(res, j, what) {
  const e = new Error(`Graph API ${what} ${res.status}: ${(j.error && (j.error.message + ' [code ' + j.error.code + (j.error.error_subcode ? '/' + j.error.error_subcode : '') + ']')) || 'brak odpowiedzi'}`);
  e.graph = true; e.definite = true; // odpowiedź z błędem = post na pewno nie powstał
  return e;
}

/** Karuzela: każde zdjęcie jako nieopublikowane, potem jeden post z attached_media. Token w treści POST (nie w URL). */
async function graphPublishCarousel(cfg, { files, message }, fetchFn = fetch) {
  const base = `https://graph.facebook.com/${cfg.graphVersion}`;
  const photoIds = [];
  for (const f of files) {
    const fd = new FormData();
    fd.append('source', new Blob([fs.readFileSync(f)], { type: 'image/png' }), path.basename(f));
    fd.append('published', 'false');
    fd.append('temporary', 'true');
    fd.append('access_token', cfg.metaPageToken);
    const res = await fetchFn(`${base}/${cfg.metaPageId}/photos`, { method: 'POST', body: fd, signal: AbortSignal.timeout(120000) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.error || !j.id) throw graphErr(res, j, 'photos');
    photoIds.push(j.id);
  }
  const body = new URLSearchParams();
  body.set('message', message);
  photoIds.forEach((id, i) => body.set(`attached_media[${i}]`, JSON.stringify({ media_fbid: id })));
  body.set('access_token', cfg.metaPageToken);
  let res, j;
  try {
    res = await fetchFn(`${base}/${cfg.metaPageId}/feed`, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(120000) });
    j = await res.json().catch(() => ({}));
  } catch (e) { e.ambiguous = true; throw e; }       // timeout/sieć po wysłaniu: nie wiadomo, czy post powstał
  if (!res.ok || j.error || !j.id) throw graphErr(res, j, 'feed');
  return { photoIds, postId: j.id };
}

/** Odczyt kontrolny po publikacji (token w nagłówku). */
async function graphVerifyPost(cfg, postId, fetchFn = fetch) {
  try {
    const res = await fetchFn(`https://graph.facebook.com/${cfg.graphVersion}/${postId}?fields=permalink_url,is_published`, { headers: { Authorization: `Bearer ${cfg.metaPageToken}` }, signal: AbortSignal.timeout(30000) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.error) return { ok: false, note: (j.error && j.error.message) || ('HTTP ' + res.status) };
    return { ok: true, permalink: j.permalink_url || null, published: j.is_published !== false };
  } catch (e) { return { ok: false, note: e.message }; }
}

/** Próba przypięcia (is_pinned) – best-effort; Meta może odmówić tej aplikacji / tokenowi. Nigdy nie rzuca. */
async function graphPinPost(cfg, postId, fetchFn = fetch) {
  try {
    const body = new URLSearchParams({ is_pinned: 'true', access_token: cfg.metaPageToken });
    const res = await fetchFn(`https://graph.facebook.com/${cfg.graphVersion}/${postId}`, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(30000) });
    const j = await res.json().catch(() => ({}));
    if (res.ok && !j.error && (j.success === true || j.success === undefined)) return { pinned: true, note: 'przypięto przez Graph API' };
    return { pinned: false, note: `Graph odmówił przypięcia: ${(j.error && (j.error.message + ' [code ' + j.error.code + ']')) || 'HTTP ' + res.status}`.slice(0, 500) };
  } catch (e) { return { pinned: false, note: 'błąd przy przypinaniu: ' + e.message }; }
}

// ------------------------------------------------------------------ tytuły (czyszczenie + opcjonalnie 1 tanie wywołanie Groka)
const SHORTEN_OVER = 75;
const SHORTEN_SCHEMA = { type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'title'], properties: { id: { type: 'string' }, title: { type: 'string' } } } } } };
const SHORTEN_SYS = 'Skracasz tytuły wydarzeń do polskiej listy „co w weekend”. Dla każdego tytułu zwróć wersję krótszą (maks. 75 znaków), złożoną WYŁĄCZNIE ze słów i liczb z oryginału: możesz tylko usuwać słowa i zdania. ' +
  'Nie dodawaj, nie zmieniaj, nie tłumacz, nie poprawiaj pisowni, nazwy własne i tytuły w cudzysłowie zostaw dokładnie jak w oryginale. Nie pisz po kaszubsku. Zwróć JSON zgodny ze schematem, z tym samym id.';

/** Ustawia display_title: oczyszczony tytuł; za długie – skrót od Groka (1 wywołanie, walidacja słów), a gdy się nie uda – bezpieczne ucięcie. */
async function applyDisplayTitles(items, ctx) {
  const long = [];
  for (const e of items) {
    e.display_title = D.cleanTitle(e.title, e.town);
    if (e.display_title.length > SHORTEN_OVER) long.push(e);
  }
  if (long.length && ctx.shorten) {
    try {
      const map = await ctx.shorten(long);
      for (const e of long) { const s = map.get(e.id); if (s && D.validShortTitle(e.display_title, s)) e.display_title = s.replace(/\s+/g, ' ').trim(); }
    } catch (err) { log.warn('Skracanie tytułów (Grok) pominięte: ' + err.message); }
  }
  for (const e of items) e.display_title = D.truncateTitle(e.display_title);
}

/** Jedno tanie wywołanie (purpose „compose”, ≈0,002 USD) – tylko gdy są tytuły dłuższe niż SHORTEN_OVER; wymaga klucza xAI i budżetu. */
function makeShortener(ctx) {
  const { cfg, db } = ctx;
  return async (list) => {
    if (!cfg.xaiKey) return new Map();
    const { Grok } = require('./xai');
    if (!ctx.run) ctx.run = await db.startRun({ trigger: cfg.trigger, dry_run: !cfg.canPublish });
    const grok = ctx.grok || (ctx.grok = new Grok({ ...cfg, maxGrokCalls: 1 }, db, ctx.run));
    await grok.loadPrices();
    const start = warsawTime(D.warsawNow(cfg.digestAsOf).date.slice(0, 8) + '01', '00:00').toISOString();
    grok.setBudget(await db.monthSpent(start));
    if (grok.stopReason) throw new Error(grok.stopReason);
    const r = await grok.call({ purpose: 'compose', maxOutputTokens: 1500, schema: SHORTEN_SCHEMA, schemaName: 'titles', system: SHORTEN_SYS,
      user: JSON.stringify(list.map(e => ({ id: e.id, title: e.display_title }))) });
    return new Map(((r.data && r.data.items) || []).map(x => [x.id, x.title]));
  };
}

// ------------------------------------------------------------------ przebieg jednego przeglądu
async function buildDigest(kind, events, period, cfg, outDir, ctx = {}) {
  if (kind === 'weekend') {
    const sel = D.selectWeekend(events, { from: period.from, to: period.to, max: cfg.digestWeekendMax });
    if (sel.kas.length < cfg.digestWeekendMinKashubian) return { skip: `za mało wydarzeń kaszubskich (${sel.kas.length} < ${cfg.digestWeekendMinKashubian}); w bazie w tym zakresie: ${sel.pool_all}`, sel };
    const all = sel.kas.concat(sel.extra);
    await applyDisplayTitles(all, ctx);
    return { sel, items: all, message: D.composeWeekendText({ kas: sel.kas, extra: sel.extra, period }), spec: D.weekendSpec({ kas: sel.kas, extra: sel.extra, period }, outDir) };
  }
  const sel = D.selectMonth(events, { from: period.from, to: period.to, max: cfg.digestMonthMax });
  if (sel.items.length < cfg.digestMonthMinItems) return { skip: `za mało wydarzeń kaszubskich w miesiącu (${sel.items.length} < ${cfg.digestMonthMinItems})`, sel };
  await applyDisplayTitles(sel.items, ctx);
  return { sel, items: sel.items, message: D.composeMonthText({ items: sel.items, period }), spec: D.monthSpec(sel, period, outDir) };
}

async function runOne(kind, ctx, now, fetchFn) {
  const { cfg, db } = ctx;
  const res = { kind, status: 'skipped' };
  const plan = D.digestPlan(kind, now);
  res.window = plan.reason; res.period = plan.period;
  if (!plan.inWindow) { res.reason = plan.reason; return res; }
  const { period } = plan;
  // 1. idempotencja – już zajęte / opublikowane?
  const existing = await db.getDigest(kind, period.key);
  if (existing && existing.status !== 'failed') { res.reason = `okres ${period.key} już ma wpis: ${existing.status}${existing.fb_post_id ? ' (post ' + existing.fb_post_id + ')' : ''}`; return res; }
  if (existing && existing.attempts >= 3) { res.reason = `okres ${period.key}: 3 nieudane próby – wymaga ręcznej kontroli (${(existing.last_error || '').slice(0, 200)})`; return res; }
  // 2. dane i wybór
  const events = await db.eventsBetween(period.from, period.to);
  const outDir = path.join(cfg.outDir, 'digest', `${kind}-${period.key}`);
  const b = await buildDigest(kind, events, period, cfg, outDir, ctx);
  res.pool = b.sel && { kashubian: b.sel.pool_kas ?? b.sel.pool, all: b.sel.pool_all, dot_days: b.sel.dot_days };
  if (b.skip) { res.reason = b.skip; return res; }
  const problems = D.validateDigestText(b.message);
  if (problems.length) throw new Error('Tekst przeglądu nie przeszedł walidacji: ' + problems.join('; '));
  res.items = b.items.map(e => ({ id: e.id, score: e.kashubian_score || 0, date: e.start_date, time: e.start_time ? String(e.start_time).slice(0, 5) : null, title: e.title, town: e.town, status: e.status }));
  res.message = b.message;
  // 3. grafiki
  const files = renderSlides(b.spec, path.join(outDir, 'spec.json'));
  if (files.length > MAX_SLIDES) throw new Error(`Za dużo slajdów (${files.length} > ${MAX_SLIDES}) – zmniejsz DIGEST_*_MAX`);
  res.files = files;
  fs.writeFileSync(path.join(outDir, 'post.txt'), b.message);
  if (!cfg.canPublish) { res.status = 'dry-run'; res.reason = 'tryb testowy – nie publikuję'; return res; }

  // 4. limit dobowy: przegląd liczy się jako 1 z MAX_POSTS_PER_DAY
  const startOfDay = warsawTime(now.date, '00:00').toISOString();
  const used = (await db.countPublishedSince(startOfDay)) + (await db.digestsSince(startOfDay));
  if (used >= cfg.maxPostsPerDay) { res.reason = `limit ${cfg.maxPostsPerDay} postów na dobę wyczerpany (${used}) – spróbuję w kolejnym przebiegu`; return res; }

  // 5. zajęcie okresu (jeden zwycięzca nawet przy równoległych przebiegach)
  const row = { kind, period_key: period.key, period_from: period.from, period_to: period.to, message: b.message, event_ids: b.items.map(e => e.id).filter(Boolean), item_count: b.items.length, slides: files.length, run_id: (ctx.run && ctx.run.id) || null, last_error: null };
  const claimed = existing ? await db.reclaimDigest(existing.id, { ...row, attempts: (existing.attempts || 0) + 1 }) : await db.claimDigest(row);
  if (!claimed) { res.reason = 'okres zajął równoległy przebieg – pomijam'; return res; }
  // 6. publikacja
  let pub;
  try {
    pub = await graphPublishCarousel(cfg, { files, message: b.message }, fetchFn);
  } catch (e) {
    if (e.definite) await db.updateDigest(claimed.id, { status: 'failed', last_error: e.message.slice(0, 1000) });
    else await db.updateDigest(claimed.id, { last_error: ('NIEJASNY WYNIK (sprawdź Stronę, zanim ponowisz): ' + e.message).slice(0, 1000) }); // zostaje „publishing” – brak automatycznego ponowienia
    res.status = 'error'; res.reason = e.message; return res;
  }
  await db.updateDigest(claimed.id, { fb_post_id: pub.postId, fb_photo_ids: pub.photoIds });   // najpierw zapis identyfikatora, potem reszta
  const v = await graphVerifyPost(cfg, pub.postId, fetchFn);
  const permalink = v.permalink ? (v.permalink.startsWith('http') ? v.permalink : 'https://www.facebook.com' + v.permalink) : `https://www.facebook.com/${pub.postId}`;
  const patch = { status: 'published', published_at: new Date().toISOString(), fb_permalink: permalink };
  if (kind === 'month' && cfg.digestPin) { const p = await graphPinPost(cfg, pub.postId, fetchFn); patch.pinned = p.pinned; patch.pin_note = p.note; res.pin = p; }
  await db.updateDigest(claimed.id, patch);
  res.status = 'published'; res.post_id = pub.postId; res.permalink = permalink; res.verify = v;
  return res;
}

/** Wejście: ctx = { cfg, db, runId? }. Zwraca listę wyników (po jednym na rodzaj w oknie lub pominięty). */
async function runDigests(ctx, fetchFn = fetch) {
  const { cfg, db } = ctx;
  const now = D.warsawNow(cfg.digestAsOf);
  const kinds = cfg.digestKind === 'auto' ? ['weekend', 'month'] : [cfg.digestKind];
  for (const k of kinds) if (!['weekend', 'month'].includes(k)) throw new Error(`Nieznany rodzaj przeglądu „${k}” (auto | weekend | month)`);
  log.info(`Przeglądy: kind=${cfg.digestKind}, teraz (Warszawa) ${now.date} ${now.time}${cfg.digestAsOf ? ' [--as-of]' : ''}; tryb ${cfg.canPublish ? 'PUBLIKACJA' : 'TESTOWY'}`);
  if (!cfg.noDb && !(await db.digestsReady())) {
    const msg = 'Brak tabeli digests – uruchom sql/006_digests.sql w Supabase (SQL Editor).';
    if (cfg.canPublish) throw new Error(msg);
    log.warn(msg + ' (tryb testowy: bez sprawdzania idempotencji)');
    db.getDigest = async () => null;
  }
  if (!ctx.shorten && !cfg.noDb) ctx.shorten = makeShortener(ctx);
  const out = [];
  for (const k of kinds) {
    try { out.push(await runOne(k, ctx, now, fetchFn)); }
    catch (e) { log.error(`Przegląd ${k}: ${e.message}`); out.push({ kind: k, status: 'error', reason: e.message }); }
  }
  if (ctx.run) {   // run istnieje tylko wtedy, gdy wywołano Groka (skracanie tytułów) – domykamy go z kosztem
    const g = ctx.grok;
    await db.finishRun(ctx.run.id, { finished_at: new Date().toISOString(), status: out.some(r => r.status === 'error') ? 'partial' : 'ok', posts_published: out.filter(r => r.status === 'published').length,
      tokens_input: g ? g.usage.input : 0, tokens_output: g ? g.usage.output : 0, cost_usd: g ? Number(g.usage.cost.toFixed(4)) : 0, report_text: 'Przeglądy: ' + out.map(r => `${r.kind}=${r.status}`).join(', ') }).catch(() => {});
  }
  return out;
}

module.exports = { applyDisplayTitles, runDigests, runOne, buildDigest, graphPublishCarousel, graphVerifyPost, graphPinPost, renderSlides, MAX_SLIDES };
