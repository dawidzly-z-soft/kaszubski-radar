'use strict';
/**
 * Kolejka publikacji: dobór dzienny (różnorodność), przypomnienia 2 dni przed, tekst posta (Grok: tytuł + opis,
 * fakty wstawia kod), baner (banner/generate-banner.js, motyw cream) i publikacja przez Graph API /{PAGE_ID}/photos.
 * PUBLIKACJA TYLKO GDY cfg.canPublish (PUBLISH_ENABLED=true i nie --dry-run). W przeciwnym razie: „would publish”.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pickForToday, reminderDecision, dailyQuota, evidenceFound } = require('../../src/verify');
const { composePost, validateCopy, fallbackCopy, hashtags, ticketsLimited } = require('../../src/compose');
const { generateEventGraphic } = require('../../banner/event-card');
const { SYS_COPY_BATCH, COPY_SCHEMA } = require('./prompts');
const { fetchPage, htmlToText } = require('./fetch');
const { todayWarsaw } = require('./db');
const { recordError } = require('./collect');
const { log } = require('./log');
const { shiftDate } = require('./db');
const { plain } = require('../../src/normalize');
const { snippetAround } = require('./events');
const { findPublishedDuplicate } = require('../../src/dedupe');

const CANCEL_RE = /odwołan|odwolan|przełożon|przelozon|anulowan|nie odbędzie|nie odbedzie/i;

/** Odrzuca z kolejki wydarzenie, które powiela już opublikowany/zaplanowany post (to samo miasto+data+godzina, podobny tytuł). W trybie publikacji oznacza je jako rejected, żeby nie wracało do kolejki. */
async function dropPublishedDuplicates(list, ctx, already = []) {
  const { db, cfg, stats } = ctx;
  stats.publish_duplicates = stats.publish_duplicates || [];
  const kept = [];
  for (const e of list) {
    const hit = findPublishedDuplicate(e, already.concat(kept));
    if (!hit) { kept.push(e); continue; }
    const rec = { title: e.title, start_date: e.start_date, town: e.town, event_id: e.id, matchId: hit.matchId, reason: hit.reason };
    stats.publish_duplicates.push(rec);
    log.info(`Pominięto jako duplikat już opublikowanego: „${e.title}” – ${hit.reason} (zostaje ${hit.matchId})`);
    if (cfg.canPublish && e.id) {
      const reason = `duplikat już opublikowanego/zaplanowanego wydarzenia ${hit.matchId} (${hit.reason})`;
      const prev = (e.verification && e.verification.reasons) || [];
      await db.updateEvent(e.id, {
        status: 'rejected',
        reject_reason: reason,
        verification: { ...(e.verification || {}), reasons: prev.concat('ODRZUCONE: ' + reason), duplicate_of: hit.matchId, checked_at: new Date().toISOString() },
      }).catch(err => log.warn('nie udało się oznaczyć duplikatu w bazie: ' + err.message));
    }
  }
  return kept;
}

/** "HH:MM" czasu warszawskiego w dniu `date` → Date (UTC). */
function warsawTime(date, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const guess = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), h, m));
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(guess).split(':').map(Number);
  const offsetMin = (parts[0] * 60 + parts[1]) - (h * 60 + m);
  return new Date(guess.getTime() - offsetMin * 60000);
}

/** Ponowne sprawdzenie źródła przed przypomnieniem: strona dostępna, data nadal w tekście, brak informacji o odwołaniu. */
async function recheckSource(ev, cfg) {
  try {
    const r = await fetchPage(ev.official_url, cfg);
    if (r.status >= 400) return { ok: false, soft: r.status >= 500 || r.status === 403 || r.status === 429, reason: 'strona źródła: HTTP ' + r.status };
    const text = htmlToText(r.body, r.finalUrl);
    const dateQuote = ev.verification && ev.verification.evidence && ev.verification.evidence.date;
    if (dateQuote && !evidenceFound(dateQuote, text)) return { ok: false, reason: 'data nie występuje już na stronie źródła' };
    const i = text.toLowerCase().indexOf(String(ev.title).toLowerCase().slice(0, 25));
    if (i >= 0 && CANCEL_RE.test(text.slice(Math.max(0, i - 300), i + 600))) return { ok: false, reason: 'na stronie pojawiła się informacja o odwołaniu/przełożeniu' };
    return { ok: true };
  } catch (e) { return { ok: false, soft: true, reason: 'nie udało się pobrać źródła: ' + e.message }; }   // problem sieciowy ≠ dowód odwołania
}

/** Publikacja zdjęcia z opisem na Stronie. Token w treści POST (nie w URL), więc nie trafia do logów. */
async function graphPublishPhoto(cfg, { file, caption, scheduleAt }) {
  const fd = new FormData();
  fd.append('source', new Blob([fs.readFileSync(file)], { type: 'image/png' }), path.basename(file));
  fd.append('caption', caption);
  if (scheduleAt) { fd.append('published', 'false'); fd.append('scheduled_publish_time', String(Math.floor(scheduleAt.getTime() / 1000))); }
  else fd.append('published', 'true');
  fd.append('access_token', cfg.metaPageToken);
  const res = await fetch(`https://graph.facebook.com/${cfg.graphVersion}/${cfg.metaPageId}/photos`, { method: 'POST', body: fd, signal: AbortSignal.timeout(120000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error) throw new Error(`Graph API ${res.status}: ${(j.error && (j.error.message + ' [code ' + j.error.code + ']')) || 'brak odpowiedzi'}`);
  return { photoId: j.id, postId: j.post_id || j.id };
}

/** Jedno wywołanie Groka na wszystkie posty dnia (oszczędność). Zwraca Map(id → {title, description, cta}). */
async function writeCopies(ctx, items) {
  const out = new Map();
  if (!items.length) return out;
  // kontekst z OFICJALNEJ podstrony wydarzenia (nie z listy kalendarza – tam łatwo pomylić wydarzenia)
  await Promise.all(items.map(async ({ ev }) => {
    if (!ev.official_url) return;
    try {
      const r = await fetchPage(ev.official_url, ctx.cfg);
      if (r.status < 400) { const s = snippetAround(htmlToText(r.body, r.finalUrl), ev.title); if (s) ctx.snippets.set(ev.id, s); }
    } catch { /* zostaje kontekst z ekstrakcji */ }
  }));
  const payload = items.map(({ ev, kind, daysLeft }) => ({
    id: `${ev.id}:${kind}`, kind, days_left: kind === 'main' ? undefined : daysLeft, title: ev.title, event_type: ev.event_type, category: ev.category, town: ev.town, venue: ev.venue,
    organizer: ev.organizer, tickets_limited: ticketsLimited(ev), context: (ctx.snippets && ctx.snippets.get(ev.id)) || null,
  }));
  const r = await ctx.grok.call({ purpose: 'compose', schema: COPY_SCHEMA, schemaName: 'posts', system: SYS_COPY_BATCH, user: JSON.stringify(payload, null, 1) });
  for (const p of (r.data && r.data.posts) || []) out.set(p.id, { title: p.title, description: p.description, cta: p.cta });
  return out;
}

async function runPublishing(ctx, opts = {}) {
  const { db, cfg, stats, run } = ctx;
  const remindersOnly = !!opts.remindersOnly;   // np. gdy budżet Groka wyczerpany: nowe zapowiedzi stoją, przypomnienia nadal wychodzą (tekst awaryjny)
  const today = todayWarsaw();
  const bannerDir = path.join(cfg.outDir, 'banners');
  fs.mkdirSync(bannerDir, { recursive: true });

  // 1. kolejka główna z limitem dziennym i różnorodnością
  let queue = remindersOnly ? [] : await db.publishQueue(200);
  stats.queue_size = queue.length;
  const startOfDay = warsawTime(today, '00:00').toISOString();
  const todays = await db.publishedSince(startOfDay); // [{category, town}] postów głównych opublikowanych/zaplanowanych dziś
  const catCount = {}, townCount = {};
  for (const t of todays) { catCount[t.category] = (catCount[t.category] || 0) + 1; const k = plain(t.town); townCount[k] = (townCount[k] || 0) + 1; }
  const already = todays.length;
  const hourWarsaw = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hour: '2-digit', hour12: false }).format(new Date()));
  const quota = dailyQuota({ hour: hourWarsaw, already, minPosts: cfg.minPostsPerDay, maxPerRun: cfg.maxPostsPerRun, lastHour: cfg.minPostHour });
  // Profil: najpierw kaszubskie (score 3, potem 2) bez limitu wyprzedzenia. Niekaszubskie (0–1): tylko gdy brakuje do
  // minimum (MIN_POSTS_PER_DAY, domyślnie 3) plus maks. 1 ponad. Horyzont 30 dni i limity 2/miejscowość, 2/kategoria
  // ustępują, gdy inaczej nie da się dobić do minimum. Przypomnienia nie wliczają się do minimum.
  const horizon = shiftDate(today, cfg.publishHorizonDays);
  const kasMin = cfg.kashubianMinScore || 1;                         // od tej oceny: publikacja od razu (bez horyzontu, bez limitów miejsca/kategorii)
  const isKas = e => (e.kashubian_score || 0) >= kasMin;
  // Kaszubskie (ocena ≥ 1): kolejność = ocena malejąco (3, 2, 1), w ramach oceny najbliższa data. Z jednego miejsca najpierw
  // wydarzenia o wyższej ocenie (wynika z kolejności). Limit: maks. cfg.maxPostsPerRun (domyślnie 3) na przebieg i maxPostsPerDay na dobę.
  const leadLimit = shiftDate(today, cfg.maxLeadDays || 270);
  const publishedEvents = await db.publishedForDedupe();
  const kasQueue = await dropPublishedDuplicates(
    queue.filter(e => isKas(e) && e.start_date <= leadLimit).sort((a, b) => ((b.kashubian_score || 0) - (a.kashubian_score || 0)) || a.start_date.localeCompare(b.start_date)),
    ctx, publishedEvents);
  // Niekaszubskie (ocena 0): tylko do dobicia minimum dziennego (+ maks. MAX_NON_KASHUBIAN_EXTRA ponad), horyzont 30 dni ustępuje, gdy brakuje.
  const nonAll = queue.filter(e => !isKas(e));
  const tooEarlyRaw = nonAll.filter(e => e.start_date > horizon);
  const nonQueue = await dropPublishedDuplicates(
    nonAll.filter(e => !tooEarlyRaw.includes(e)).sort((a, b) => a.start_date.localeCompare(b.start_date)),
    ctx, publishedEvents.concat(kasQueue));
  const tooEarly = await dropPublishedDuplicates(tooEarlyRaw, ctx, publishedEvents.concat(kasQueue, nonQueue));
  const digestsToday = await db.digestsSince(startOfDay).catch(() => 0);   // przeglądy (weekend / kalendarz) liczą się do 12 postów na dobę, ale nie do minimum 3
  const room = Math.max(0, cfg.maxPostsPerDay - already - digestsToday);
  const kasCap = Math.min(room, Math.max(cfg.maxPostsPerRun, quota.target));
  const limits = { maxPerCategory: cfg.maxPerCategory, maxPerTown: cfg.maxPerTown, catCount, townCount, uncappedCategories: ['kaszuby'] };
  let picked = kasQueue.slice(0, kasCap).map((e, i) => ({ ...e, publish_at_local: `${String(8 + Math.floor(i * 1.5)).padStart(2, '0')}:${i % 2 ? '30' : '00'}` }));

  // rezerwa niekaszubska: tylko gdy brakuje do minimum + maks. 1 ponad
  const stillNeed = Math.max(0, cfg.minPostsPerDay - already - picked.length);
  const nonAllowedToday = stillNeed + (cfg.maxNonKashubianExtra || 1);
  const nonRoom = Math.max(0, Math.min(room - picked.length, nonAllowedToday));
  const limits2 = { ...limits, catCount: { ...catCount }, townCount: { ...townCount } };
  for (const p of picked) { limits2.catCount[p.category] = (limits2.catCount[p.category] || 0) + 1; const k = plain(p.town); limits2.townCount[k] = (limits2.townCount[k] || 0) + 1; }
  const want = Math.max(quota.target, stillNeed) - picked.length; // w slocie tyle, by rozłożyć brak; w ostatnim = cały brak
  const nonWant = Math.max(0, Math.min(nonRoom, Math.max(0, want)));
  if (nonWant > 0) {
    let more = pickForToday(nonQueue, { ...limits2, maxTotal: nonWant, keepOrder: true }).picked;
    // jeśli za mało (limity miejscowości/kategorii albo horyzont) – poluzuj, żeby dobić minimum
    if (more.length < nonWant) {
      const left = nonQueue.filter(e => !more.some(p => p.id === e.id));
      const fromHorizon = pickForToday(left, { maxTotal: nonWant - more.length, maxPerCategory: 99, maxPerTown: 99 }).picked;
      more = more.concat(fromHorizon);
    }
    if (more.length < nonWant && tooEarly.length) {
      const pref = tooEarly.filter(e => !more.some(p => p.id === e.id) && !picked.some(p => p.id === e.id));
      const rest = pickForToday(pref, { maxTotal: nonWant - more.length, maxPerCategory: 99, maxPerTown: 99 }).picked;
      if (rest.length) { stats.horizon_waived = rest.length; more = more.concat(rest); }
    }
    picked = picked.concat(more);
  }
  stats.held_for_horizon = tooEarly.length;
  stats.queue_kashubian = kasQueue.length;
  stats.queue_non_kashubian = nonQueue.length + tooEarly.length;
  stats.published_today_before = already;
  stats.quota = quota;
  if (!remindersOnly && !picked.length && already < cfg.minPostsPerDay && !kasQueue.length && !nonQueue.length && !tooEarly.length)
    await recordError(ctx, 'publish', `UWAGA: brak zweryfikowanych wydarzeń w kolejce – dziś ${already} z minimum ${cfg.minPostsPerDay} (nic nie wymyślamy; sprawdź wstrzymane w raporcie).`);
  if (!picked.length)
    log.info(`Brak postów głównych w tym przebiegu (dziś ${already}/${cfg.minPostsPerDay}, kolejka ${queue.length}, horyzont(0)+${tooEarly.length}, slot ${hourWarsaw}:00 target ${quota.target}).`);
  const deferred = queue.length - picked.length;
  stats.deferred = deferred;
  const items = picked.map(ev => ({ ev, kind: 'main', slot: ev.publish_at_local }));

  // 2. przypomnienia: końcowe (2 dni przed; zgubiony slot nadrabiamy 1 dzień przed i w dniu wydarzenia) + wczesne 7 dni przed (typowo kaszubskie).
  //    NIE podlegają limitom 3/przebieg ani 12/dobę (decyzja właściciela 11.12.2026: „przypomnienie musi być”) – limity dotyczą tylko nowych zapowiedzi.
  //    Przed wysyłką: ponowne sprawdzenie źródła (odwołanie / zniknięcie daty blokuje; chwilowa awaria sieci – ponawiamy w kolejnym przebiegu,
  //    a w ostatnim możliwym terminie (≤ 1 dzień przed) wysyłamy na podstawie wcześniej zweryfikowanych faktów).
  for (const ev of await db.remindersDue()) {
    const pubs = await db.getPublications(ev.id);
    const d = reminderDecision(ev, pubs, { today, earlyMinScore: cfg.earlyReminderMinScore, earlyDays: cfg.earlyReminderDays });
    if (!d.remind) { stats.reminderLog.push({ title: ev.title, result: d.reason }); continue; }
    const chk = await recheckSource(ev, cfg);
    if (!chk.ok) {
      const lastChance = d.kind === 'reminder' && d.daysLeft <= 1;
      if (chk.soft && lastChance) stats.reminderLog.push({ title: ev.title, result: `źródło chwilowo niedostępne (${chk.reason}) – ostatni termin, wysyłam na podstawie zweryfikowanych faktów` });
      else {
        stats.reminderLog.push({ title: ev.title, result: 'wstrzymane: ' + chk.reason + (chk.soft ? ' (ponowię w następnym przebiegu)' : '') });
        await db.updateEvent(ev.id, { verification: { ...(ev.verification || {}), reminder_hold: chk.reason } }).catch(() => {});
        continue;
      }
    }
    items.push({ ev, kind: d.kind, slot: '09:15', daysLeft: d.daysLeft });
  }
  stats.reminders_due = items.filter(i => i.kind !== 'main').length;
  if (!items.length) { log.info('Kolejka publikacji pusta.'); return; }

  // 3. teksty (1 wywołanie Groka). Gdy Grok zawiedzie lub budżet wyczerpany: przypomnienia dostają tekst awaryjny z samych faktów
  //    (posty główne czekają do następnego przebiegu).
  let copies = new Map();
  if (remindersOnly) copies = new Map();
  else {
    try { copies = await writeCopies(ctx, items); }
    catch (e) {
      await recordError(ctx, 'compose', 'Grok (tekst postów): ' + e.message);
      if (!items.some(i => i.kind !== 'main')) return;
      log.warn('Grok niedostępny – wysyłam tylko przypomnienia z tekstem awaryjnym.');
      for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'main') items.splice(i, 1);
    }
  }

  // 4. dla każdego: walidacja tekstu → treść posta → baner → publikacja / „would publish”
  for (const { ev, kind, slot, daysLeft } of items) {
    if (kind === 'main') {
      const again = findPublishedDuplicate(ev, await db.publishedForDedupe());
      if (again) {
        stats.publish_duplicates = stats.publish_duplicates || [];
        if (!stats.publish_duplicates.some(d => d.event_id === ev.id))
          stats.publish_duplicates.push({ title: ev.title, start_date: ev.start_date, town: ev.town, event_id: ev.id, matchId: again.matchId, reason: again.reason });
        log.info(`Bezpiecznik przed wysłaniem: „${ev.title}” to duplikat ${again.matchId} – pomijam`);
        if (cfg.canPublish) {
          const reason = `duplikat już opublikowanego/zaplanowanego wydarzenia ${again.matchId} (${again.reason})`;
          await db.updateEvent(ev.id, { status: 'rejected', reject_reason: reason, verification: { ...(ev.verification || {}), duplicate_of: again.matchId, checked_at: new Date().toISOString() } }).catch(() => {});
        }
        continue;
      }
    }
    let copy = copies.get(`${ev.id}:${kind}`);
    const vctx = { ...ev, context: ctx.snippets && ctx.snippets.get(ev.id) };
    let problems = copy ? validateCopy(copy, vctx) : ['Grok nie zwrócił tekstu'];
    if (problems.length) {
      // zamiast gubić wydarzenie: tekst awaryjny z samych faktów (bez Groka)
      const fb = fallbackCopy(ev);
      if (!validateCopy(fb, vctx).length) {
        log.warn(`Tekst Groka odrzucony (${problems.join('; ')}) – użyto tekstu awaryjnego: „${ev.title}”`);
        stats.compose_rejected.push({ title: ev.title, problems: problems.concat('użyto tekstu awaryjnego') });
        copy = fb; problems = [];
      }
    }
    if (problems.length) { stats.compose_rejected.push({ title: ev.title, problems }); await recordError(ctx, 'compose', `„${ev.title}”: ${problems.join('; ')}`, { event_id: ev.id }); continue; }
    // ta sama treść kontekstu co w walidacji wyżej (inaczej composePost odrzucał tekst, który przeszedł walidację, i wywracał cały przebieg)
    let message;
    try { message = composePost({ ...vctx, start_time: ev.start_time ? String(ev.start_time).slice(0, 5) : null }, copy, kind, daysLeft); }
    catch (e) { stats.compose_rejected.push({ title: ev.title, problems: [e.message] }); await recordError(ctx, 'compose', `„${ev.title}”: ${e.message}`, { event_id: ev.id }); continue; }
    let banner;
    try {
      const file = path.join(bannerDir, `${today}-${ev.id.slice(0, 8)}-${kind}.png`);
      banner = await generateEventGraphic(ev, file, { kind, daysLeft, theme: cfg.bannerTheme });
      if (banner.placeholder) throw new Error('użyto symbolu PLACEHOLDER – blokada publikacji');
    } catch (e) { await recordError(ctx, 'banner', `„${ev.title}”: ${e.message}`, { event_id: ev.id }); continue; }
    const sha = crypto.createHash('sha256').update(fs.readFileSync(banner.file)).digest('hex');
    const scheduleAt = cfg.schedulePosts ? warsawTime(today, slot) : null;
    const usableSchedule = scheduleAt && scheduleAt.getTime() > Date.now() + 15 * 60000 ? scheduleAt : null; // Graph wymaga ≥10 min w przód
    const pub = {
      event_id: ev.id, kind, message, hashtags: hashtags(ev).map(h => h.replace(/^#/, '')), symbol_file: banner.symbol.file,
      banner_path: path.relative(cfg.ROOT, banner.file), banner_sha256: sha, fb_page_id: cfg.metaPageId || null,
      scheduled_for: usableSchedule ? usableSchedule.toISOString() : null, run_id: run.id,
    };
    const rec = { title: ev.title, kind, slot, message, banner: banner.file, symbol: banner.symbol.file, scheduled_for: pub.scheduled_for };
    stats.posts_prepared++;

    if (!cfg.canPublish) {
      // TRYB TESTOWY – nic nie wysyłamy do Facebooka
      await db.upsertPublication({ ...pub, status: 'draft', last_error: 'would publish (PUBLISH_ENABLED=false / dry-run)' }).catch(e => recordError(ctx, 'publish', 'zapis szkicu: ' + e.message, { event_id: ev.id }));
      stats.wouldPublish.push(rec);
      log.info(`would publish [${kind}] „${ev.title}” → ${path.relative(cfg.ROOT, banner.file)}`);
      continue;
    }
    // PUBLIKACJA (tylko PUBLISH_ENABLED=true). Bezpiecznik antyduplikatowy: świeży odczyt z bazy tuż przed wysłaniem.
    const existing = (await db.getPublications(ev.id)).find(p => p.kind === kind && ['published', 'queued', 'publishing'].includes(p.status));
    if (existing) { stats.reminderLog.push({ title: ev.title, result: `pominięto – ${kind} już ma status ${existing.status}` }); continue; }
    await db.upsertPublication({ ...pub, status: 'publishing', attempts: 1 });
    try {
      const r = await graphPublishPhoto(cfg, { file: banner.file, caption: message, scheduleAt: usableSchedule });
      const when = usableSchedule ? usableSchedule.toISOString() : new Date().toISOString();
      await db.upsertPublication({ ...pub, status: usableSchedule ? 'queued' : 'published', fb_post_id: r.postId, fb_permalink: `https://www.facebook.com/${r.postId}`, published_at: usableSchedule ? null : when, last_error: null });
      await db.updateEvent(ev.id, kind === 'main' ? { status: 'published', main_published_at: when }
        : kind === 'reminder_early' ? { early_reminder_published_at: when }          // status zostaje 'published' – czeka na końcowe
        : { status: 'reminded', reminder_published_at: when });
      stats.posts_published++; stats.published.push({ ...rec, fb_post_id: r.postId });
    } catch (e) {
      stats.publish_errors++;
      await db.upsertPublication({ ...pub, status: 'failed', last_error: e.message.slice(0, 1000) }).catch(() => {});
      await recordError(ctx, 'publish', `„${ev.title}”: ${e.message}`, { event_id: ev.id });
    }
  }
}

module.exports = { runPublishing, graphPublishPhoto, warsawTime, recheckSource, writeCopies };
