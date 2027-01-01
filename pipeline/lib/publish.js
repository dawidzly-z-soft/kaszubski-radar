'use strict';
/**
 * Kolejka publikacji: dobór dzienny (różnorodność), przypomnienia 2 dni przed, tekst posta (Grok: tytuł + opis,
 * fakty wstawia kod), baner (banner/generate-banner.js, motyw cream) i publikacja przez Graph API /{PAGE_ID}/photos.
 * PUBLIKACJA TYLKO GDY cfg.canPublish (PUBLISH_ENABLED=true i nie --dry-run). W przeciwnym razie: „would publish”.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pickForToday, reminderDecision, dailyQuota, evidenceFound, TICKETS_DEFAULT } = require('../../src/verify');
const K = require('../../src/lang');
const CSB = K.isCsb();   // POST_LANG=csb → kaszubski; domyślnie polski (jak przed 284120c)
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
const { isPublishable, canAutoPublish, needsApproval, holdReason, isApprovalRejected } = require('../../src/kashubian');
const contest = require('../../src/contest');

const CANCEL_RE = /odwołan|odwolan|przełożon|przelozon|anulowan|(?<!\p{L})nie\s+(?:odbędzie|odbedzie)/iu;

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
  // Wydarzenia dodane ręcznie przez właściciela bez strony źródła (np. z plakatu): nie ma czego sprawdzać – opieramy się na jego danych.
  if (!ev.official_url) {
    const ap = ev.verification && ev.verification.approval;
    if (ap && ap.state === 'approved' && ap.by === 'owner') return { ok: true };
    return { ok: false, soft: true, reason: 'brak adresu źródła' };
  }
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
/** Polskie teksty ze źródła do przetłumaczenia na kaszubski (bilety, dla kogo, jak zgłosić) – bez tych, które kod oddaje sam. */
function translatable(ev) {
  const t = String(ev.tickets_info || '').trim();
  const out = {};
  if (t && t !== TICKETS_DEFAULT && K.ticketsKsz(t) === t && !/^\s*(kup bilety?|bilety|kup teraz)\s*[.!]?\s*$/i.test(t)) out.tickets = t;
  const pr = String(ev.price_text || '').trim();
  if (pr && !K.priceNumeric(pr)) out.price = pr;
  if (contest.isContest(ev)) { const c = contest.contestDetails(ev); if (c.audience) out.audience = c.audience; if (c.apply) out.apply = c.apply; }
  return Object.keys(out).length ? out : undefined;
}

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
    ...(CSB ? { translate: translatable(ev) } : {}),
  }));
  const r = await ctx.grok.call({ purpose: 'compose', schema: COPY_SCHEMA, schemaName: 'posts', system: SYS_COPY_BATCH, user: JSON.stringify(payload, null, 1) });
  const toCopy = CSB ? p => ({ title: K.autocorrect(p.title), description: K.autocorrect(p.description), cta: K.autocorrect(p.cta), tr: { tickets: p.tickets && K.autocorrect(p.tickets), price: p.price && K.autocorrect(p.price), audience: p.audience && K.autocorrect(p.audience), apply: p.apply && K.autocorrect(p.apply) } }) : p => ({ title: p.title, description: p.description, cta: p.cta });
  for (const p of (r.data && r.data.posts) || []) out.set(p.id, toCopy(p));
  // jedna zbiorcza poprawka (tylko tryb kaszubski): teksty odrzucone przez walidator wracają do Groka z listą problemów
  const failed = [];
  if (CSB) {
  for (const { ev, kind } of items) {
    const id = `${ev.id}:${kind}`, c = out.get(id);
    const problems = c ? validateCopy(c, { ...ev, context: ctx.snippets && ctx.snippets.get(ev.id) }) : [];
    if (problems.length) failed.push({ id, problems, previous: c });
  }
  }
  if (failed.length && ctx.grok.remaining() > 0) {
    try {
      const fixPayload = payload.filter(x => failed.some(f => f.id === x.id)).map(x => { const f = failed.find(y => y.id === x.id); return { ...x, previous_rejected: f.previous, problems: f.problems }; });
      const r2 = await ctx.grok.call({ purpose: 'compose', schema: COPY_SCHEMA, schemaName: 'posts', system: SYS_COPY_BATCH + '\nPoprzednie teksty zostały odrzucone z powodów podanych w "problems" (pole "previous_rejected" to odrzucona wersja). Napisz je od nowa PO KASZUBSKU, bez polskich słów i bez dat/godzin/cen, i popraw wskazane problemy.', user: JSON.stringify(fixPayload, null, 1) });
      for (const p of (r2.data && r2.data.posts) || []) out.set(p.id, toCopy(p));
    } catch (e) { log.warn('Poprawka tekstów (Grok) pominięta: ' + e.message); }
  }
  return out;
}

/** Minuty od północy w Warszawie. */
function warsawMinutes(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  return Number(p.find(x => x.type === 'hour').value) % 24 * 60 + Number(p.find(x => x.type === 'minute').value);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function runPublishing(ctx, opts = {}) {
  const { db, cfg, stats, run } = ctx;
  const remindersOnly = !!opts.remindersOnly;   // np. gdy budżet Groka wyczerpany: nowe zapowiedzi stoją, przypomnienia nadal wychodzą (tekst awaryjny)
  const today = todayWarsaw();
  const bannerDir = path.join(cfg.outDir, 'banners');
  fs.mkdirSync(bannerDir, { recursive: true });

  // 0. okno publikacji: w nocy nic nie wychodzi (dry-run nie jest ograniczony – niczego nie publikuje)
  const nowMin = Number.isFinite(cfg.nowMinutes) ? cfg.nowMinutes : warsawMinutes();   // cfg.nowMinutes tylko w testach
  if (!(cfg.dryRun || cfg.ignorePostWindow || (nowMin >= cfg.postWindowFrom && nowMin <= cfg.postWindowTo))) {
    stats.outside_window = true;
    log.info(`Poza oknem publikacji (${String(Math.floor(nowMin / 60)).padStart(2, '0')}:${String(nowMin % 60).padStart(2, '0')}) – nic nie wychodzi, nadrobi najbliższy slot.`);
    return;
  }

  // 1. stan dnia. ZASADY (decyzja właściciela 11.12.2026): BRAK górnego limitu postów (ani na przebieg, ani na dobę), MINIMUM MIN_POSTS_PER_DAY (12)
  //    wszystkich postów dziennie (główne + przypomnienia + przeglądy). Wydarzenia mocno kaszubskie (ocena ≥ 2) i przypomnienia wychodzą od razu
  //    (najbliższy slot, co godzinę), ocena 1 – równomiernie do końca dnia (nic nie zalega), a niekaszubskie z regionu tylko jako uzupełnienie tempa do minimum.
  let queue = remindersOnly ? [] : await db.publishQueue(5000);
  // BRAMKA KASZUBSKA (decyzja właściciela 11.12.2026): publikujemy WYŁĄCZNIE wydarzenia z oceną kaszubskości ≥ publishMinScore (2), w każdej kategorii.
  // Pozostałe zostają w bazie bez zmian (nic nie kasujemy), tylko nie trafiają do publikacji – ani jako post główny, ani jako przypomnienie, ani w przeglądach.
  const blockedNonKas = queue.filter(e => !isPublishable(e, cfg.publishMinScore));
  queue = queue.filter(e => isPublishable(e, cfg.publishMinScore));
  stats.blocked_non_kashubian = blockedNonKas.length;
  // BRAMKA ZATWIERDZANIA (13.12.2026): automatycznie wychodzą tylko wydarzenia z oceną 3; ocena 2 lub niejednoznaczne uzasadnienie czeka na zgodę
  // właściciela (pipeline/approvals.js). Wstrzymane nie liczą się do kolejki ani do minimum postów i nigdy nie dopełniają MIN_POSTS_PER_DAY.
  const awaiting = queue.filter(e => !canAutoPublish(e, cfg.publishMinScore) && !isApprovalRejected(e));   // odmowa właściciela = blokada, nie „czeka”
  stats.approval_rejected = queue.filter(e => isApprovalRejected(e)).length;
  queue = queue.filter(e => canAutoPublish(e, cfg.publishMinScore));
  stats.awaiting_approval = awaiting.map(e => ({ id: e.id, title: e.title, start_date: e.start_date, town: e.town, score: e.kashubian_score || 0, reason: holdReason(e) }));
  if (awaiting.length) log.info(`Czeka na zgodę właściciela (ocena 2 / niejednoznaczne): ${awaiting.length} – ${awaiting.map(e => `„${e.title}”`).join('; ')}. Lista: node pipeline/approvals.js list`);
  await markAwaiting(db, awaiting, cfg);
  stats.queue_size = queue.length;
  const startOfDay = warsawTime(today, '00:00').toISOString();
  const todays = await db.publishedSince(startOfDay); // [{category, town}] postów głównych opublikowanych/zaplanowanych dziś
  const catCount = {}, townCount = {};
  for (const t of todays) { catCount[t.category] = (catCount[t.category] || 0) + 1; const k = plain(t.town); townCount[k] = (townCount[k] || 0) + 1; }
  const digestsToday = await db.digestsSince(startOfDay).catch(() => 0);
  const postsToday = (await db.countPublishedSince(startOfDay).catch(() => todays.length)) + digestsToday;   // wszystkie dzisiejsze posty
  const already = todays.length;

  // 2. przypomnienia: końcowe (2 dni przed; zgubiony slot nadrabiamy 1 dzień przed i w dniu wydarzenia) + wczesne 7 dni przed (typowo kaszubskie).
  //    NIE podlegają żadnym limitom (decyzja właściciela: „przypomnienie musi być”). Najpierw te, które mają najmniej czasu.
  //    Przed wysyłką: ponowne sprawdzenie źródła (odwołanie / zniknięcie daty blokuje; chwilowa awaria sieci – ponawiamy w kolejnym przebiegu,
  //    a w ostatnim możliwym terminie (≤ 1 dzień przed) wysyłamy na podstawie wcześniej zweryfikowanych faktów).
  const reminderItems = [];
  for (const ev of await db.remindersDue()) {
    if (!isPublishable(ev, cfg.publishMinScore)) { stats.reminderLog.push({ title: ev.title, result: `pominięte: niekaszubskie (ocena ${ev.kashubian_score || 0} < ${cfg.publishMinScore}) – przypomnienia tylko dla wydarzeń kaszubskich` }); stats.reminders_blocked_non_kashubian = (stats.reminders_blocked_non_kashubian || 0) + 1; continue; }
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
    reminderItems.push({ ev, kind: d.kind, slot: '09:15', daysLeft: d.daysLeft });
  }
  reminderItems.sort((x, y) => (x.daysLeft - y.daysLeft) || x.ev.start_date.localeCompare(y.ev.start_date));
  stats.reminders_due = reminderItems.length;

  // 3. tempo minimum: ile postów trzeba dołożyć w tym slocie (przypomnienia z tego przebiegu już się liczą)
  const quota = dailyQuota({ minutes: nowMin, already: postsToday + reminderItems.length, minPosts: cfg.minPostsPerDay, slotFrom: cfg.slotFrom, slotTo: cfg.slotTo, slotStep: cfg.slotStepMin });
  const horizon = shiftDate(today, cfg.publishHorizonDays);
  const kasMin = Math.max(cfg.kashubianMinScore || 2, cfg.publishMinScore || 2);                         // od tej oceny: publikacja od razu (bez horyzontu, bez limitów miejsca/kategorii)
  const isKas = e => (e.kashubian_score || 0) >= kasMin;
  const leadLimit = shiftDate(today, cfg.maxLeadDays || 270);
  // KONKURSY (13.12.2026): zapowiedź konkursu najwcześniej 60 dni przed dniem konkursu/finału. Dalsze konkursy zostają „verified” w kolejce
  // i stają się dostępne same, gdy okno się otworzy; nie liczą się do kolejki ani do minimum postów.
  const contestWaiting = queue.filter(e => !contest.contestWindowOpen(e, today));
  if (contestWaiting.length) {
    stats.contests_waiting_window = contestWaiting.map(e => ({ title: e.title, start_date: e.start_date, window_opens: contest.contestWindowOpens(e.start_date) }));
    log.info(`Konkursy przed oknem 60 dni: ${contestWaiting.length} – czekają w kolejce (${contestWaiting.map(e => `„${e.title}” od ${contest.contestWindowOpens(e.start_date)}`).join('; ')})`);
  }
  queue = queue.filter(e => contest.contestWindowOpen(e, today));
  const publishedEvents = await db.publishedForDedupe();
  const kasQueue = await dropPublishedDuplicates(
    queue.filter(e => isKas(e) && e.start_date <= leadLimit).sort((a, b) => ((b.kashubian_score || 0) - (a.kashubian_score || 0)) || a.start_date.localeCompare(b.start_date)),
    ctx, publishedEvents);
  // Niekaszubskie (ocena 0): tylko uzupełnienie tempa do minimum, horyzont 30 dni ustępuje, gdy brakuje.
  const nonAll = queue.filter(e => !isKas(e));
  const tooEarlyRaw = nonAll.filter(e => e.start_date > horizon);
  const nonQueue = await dropPublishedDuplicates(
    nonAll.filter(e => !tooEarlyRaw.includes(e)).sort((a, b) => a.start_date.localeCompare(b.start_date)),
    ctx, publishedEvents.concat(kasQueue));
  const tooEarly = await dropPublishedDuplicates(tooEarlyRaw, ctx, publishedEvents.concat(kasQueue, nonQueue));
  // mocno kaszubskie (ocena ≥ 2): wszystkie od razu; ocena 1: równomiernie – ceil(zaległe / pozostałe sloty), w ostatnim slocie wszystkie
  const strongQ = kasQueue.filter(e => (e.kashubian_score || 0) >= cfg.kashubianStrongScore);
  const weakQ = kasQueue.filter(e => (e.kashubian_score || 0) < cfg.kashubianStrongScore);
  const weakNow = Math.ceil(weakQ.length / quota.remainingSlots);
  const nowLabel = `${String(Math.floor(nowMin / 60)).padStart(2, '0')}:${String(nowMin % 60).padStart(2, '0')}`;
  let picked = strongQ.concat(weakQ.slice(0, weakNow)).map(e => ({ ...e, publish_at_local: nowLabel }));
  const limits = { maxPerCategory: cfg.maxPerCategory, maxPerTown: cfg.maxPerTown, catCount, townCount, uncappedCategories: ['kaszuby'] };
  const limits2 = { ...limits, catCount: { ...catCount }, townCount: { ...townCount } };
  for (const p of picked) { limits2.catCount[p.category] = (limits2.catCount[p.category] || 0) + 1; const k = plain(p.town); limits2.townCount[k] = (limits2.townCount[k] || 0) + 1; }
  const nonWant = 0;   // 11.12.2026: minimum 12 postów NIGDY nie jest dopełniane treścią niekaszubską – gdy brak kaszubskich, wychodzi mniej
  const kasShortfall = Math.max(0, quota.target - picked.length);
  if (nonWant > 0) {
    let more = pickForToday(nonQueue, { ...limits2, maxTotal: nonWant, keepOrder: true }).picked;
    // jeśli za mało (limity miejscowości/kategorii albo horyzont) – poluzuj, żeby dotrzymać minimum
    if (more.length < nonWant) {
      const left = nonQueue.filter(e => !more.some(p => p.id === e.id));
      const fromHorizon = pickForToday(left, { maxTotal: nonWant - more.length, maxPerCategory: 99, maxPerTown: 99 }).picked;
      more = more.concat(fromHorizon);
    }
    if (more.length < nonWant && tooEarly.length) {
      const pref = tooEarly.filter(e => !more.some(p => p.id === e.id) && !picked.some(p => p.id === e.id));
      const rest = pickForToday(pref, { maxTotal: nonWant - more.length, maxPerCategory: 99, maxPerTown: 99 }).picked;
      if (rest.length) { stats.horizon_waived = rest.length; more = more.concat(rest.map(e => ({ ...e }))); }
    }
    picked = picked.concat(more.map(e => ({ ...e, publish_at_local: nowLabel })));
  }
  stats.held_for_horizon = tooEarly.length;
  stats.queue_kashubian = kasQueue.length;
  stats.queue_non_kashubian = nonQueue.length + tooEarly.length;
  stats.published_today_before = postsToday;
  stats.main_today_before = already;
  stats.quota = quota;
  stats.min_posts_per_day = cfg.minPostsPerDay;
  const shortfall = kasShortfall;
  stats.shortfall = shortfall;
  stats.shortfall_reason = shortfall > 0 ? 'za mało wydarzeń kaszubskich (niekaszubskich nie dopełniamy)' : null;
  if (!remindersOnly && shortfall > 0)
    log.warn(`Do tempa minimum brakuje ${shortfall} postów: za mało zweryfikowanych wydarzeń kaszubskich (kolejka kaszubska ${kasQueue.length}, zablokowane niekaszubskie ${stats.blocked_non_kashubian}). Niekaszubskich nie dopełniamy.`);
  if (!picked.length)
    log.info(`Brak postów głównych w tym przebiegu (dziś ${postsToday}/${cfg.minPostsPerDay}, kolejka ${queue.length}, slot ${quota.slot}/${quota.totalSlots}, oczekiwane do tej pory ${quota.expected}).`);
  stats.deferred = queue.length - picked.length;
  const items = reminderItems.concat(picked.map(ev => ({ ev, kind: 'main', slot: ev.publish_at_local })));
  stats.planned_this_run = items.length;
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

  const tStart = Date.now(); let sentReal = 0;
  // 4. dla każdego: walidacja tekstu → treść posta → baner → publikacja / „would publish”
  for (const { ev, kind, slot, daysLeft } of items) {
    // ostatnia bramka kaszubska (11.12.2026) – niezależnie od wyboru wyżej: nic niekaszubskiego nie wychodzi
    // bramka zatwierdzania przed wysłaniem: post główny tylko z oceną 3 lub zgodą właściciela (przypomnienia dotyczą wydarzeń już opublikowanych – bez zmian)
    if (kind === 'main' && !canAutoPublish(ev, cfg.publishMinScore)) { stats.awaiting_approval_at_send = (stats.awaiting_approval_at_send || 0) + 1; log.warn(`Wstrzymane do zgody właściciela (ocena ${ev.kashubian_score || 0}): „${ev.title}” [${kind}]`); continue; }
    if (!isPublishable(ev, cfg.publishMinScore)) { stats.blocked_non_kashubian_at_send = (stats.blocked_non_kashubian_at_send || 0) + 1; log.warn(`Zablokowane (niekaszubskie, ocena ${ev.kashubian_score || 0}): „${ev.title}” [${kind}]`); continue; }
    if (kind === 'main' && !contest.contestWindowOpen(ev, today)) { stats.contests_held_at_send = (stats.contests_held_at_send || 0) + 1; log.info(`Konkurs poza oknem 60 dni – zapowiedź od ${contest.contestWindowOpens(ev.start_date)}: „${ev.title}”`); continue; }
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
        copy = CSB ? { ...fb, tr: copy && copy.tr } : fb; problems = [];   // tłumaczenia faktów ze źródła (bilety, dla kogo…) zostają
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
    // odstęp między kolejnymi postami w jednym przebiegu + budżet czasu przebiegu (reszta – w następnym slocie; przypomnienia idą pierwsze)
    if (sentReal > 0) {
      const gapMs = cfg.postGapSeconds * 1000;
      // 13.12.2026: brak ograniczeń liczby postów – budżet czasu przebiegu wyłączony (RUN_MAX_MINUTES=0 = bez limitu); zostaje odstęp POST_GAP_SECONDS i limit czasu zadania w Actions
      if (cfg.runMaxMinutes > 0 && Date.now() - tStart + gapMs > cfg.runMaxMinutes * 60000) { stats.postponed_by_time = (stats.postponed_by_time || 0) + 1; log.info(`Budżet czasu przebiegu (${cfg.runMaxMinutes} min) – „${ev.title}” [${kind}] czeka na następny slot.`); continue; }
      await sleep(gapMs);
    }
    sentReal++;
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

/** Zapisuje flagę „czeka na zgodę” w verification.approval (tylko gdy jeszcze jej nie ma). Nic nie publikuje. */
async function markAwaiting(db, list, cfg) {
  for (const e of list) {
    const v = e.verification || {};
    if (v.approval && v.approval.state) continue;
    const approval = { state: 'awaiting', since: new Date().toISOString(), reason: holdReason(e), score: e.kashubian_score || 0 };
    e.verification = { ...v, approval };
    if (e.id && db.updateEvent) await db.updateEvent(e.id, { verification: e.verification }).catch(err => log.warn('nie udało się oznaczyć „czeka na zgodę”: ' + err.message));
  }
}

module.exports = { runPublishing, warsawMinutes, graphPublishPhoto, warsawTime, recheckSource, writeCopies };
