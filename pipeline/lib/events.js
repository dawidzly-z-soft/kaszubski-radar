'use strict';
/**
 * Przetwarzanie wydarzeń z ekstrakcji: normalizacja → odcisk → antyduplikacja → weryfikacja → zapis
 * (events + event_sources). Logika reguł = src/verify.js, src/dedupe.js, src/normalize.js (etap 1, 18 testów).
 */
const { fingerprint, plain } = require('../../src/normalize');
const { findDuplicate } = require('../../src/dedupe');
const { verifyEvent, TICKETS_DEFAULT } = require('../../src/verify');
const { CATEGORIES } = require('./prompts');
const { todayWarsaw } = require('./db');
const { kashubianScore, needsApproval, holdReason } = require('../../src/kashubian');
const contest = require('../../src/contest');

const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const LOCKED = new Set(['published', 'reminded', 'cancelled', 'past']); // tych statusów nie zmieniamy automatycznie

/** Czy adres wygląda na kanał (RSS/Atom/JSON API), a nie stronę dla ludzi? */
function isFeedUrl(u) { return /(\.xml|\.rss|\.atom)(\?|$)|\/(feed|rss)(\/|\?|$)|\/api\/|[?&]feed=/i.test(String(u || '')); }
function cleanUrl(u, base) {
  if (!u) return null;
  try { const x = new URL(u, base); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; }
}

/** Ujednolicenie pól z Groka (bez dopisywania faktów). */
function normalizeExtracted(e, ctx) {
  const f = { ...e };
  for (const k of Object.keys(f)) if (typeof f[k] === 'string') { f[k] = f[k].trim(); if (!f[k] || /^(null|brak|n\/a|-)$/i.test(f[k])) f[k] = null; }
  f.category = CATEGORIES.includes(f.category) ? f.category : 'inne';
  // KONKURSY (13.12.2026): konkurs/dyktando/turniej konkursowy → kategoria „konkursy” (także gdy model wpisał „kaszuby” – o kaszubskości decyduje kashubian_score).
  // Turnieje sportowe zostają w kategorii „sport”.
  if (f.category !== 'sport' && (f.category === 'konkursy' || contest.isContestLike(f.title) || contest.isContestLike(f.event_type))) f.category = 'konkursy';
  f.official_url = cleanUrl(f.official_url, ctx.sourceUrl) || ctx.sourceUrl;
  // SS-21: gdy model nie podał linku do wpisu i zostałby adres kanału RSS/API (XML/JSON), post dostaje stronę źródła zamiast kanału
  if (f.official_url === ctx.sourceUrl && ctx.source && ctx.source.url && isFeedUrl(f.official_url)) f.official_url = ctx.source.url;
  if (f.start_time && /^\d:\d\d$/.test(f.start_time)) f.start_time = '0' + f.start_time;
  if (f.end_date && (!isDate(f.end_date) || f.end_date < f.start_date)) f.end_date = null;
  if (f.end_date === f.start_date) f.end_date = null;
  f.subregion = ctx.subregion || null;
  f.evidence = f.evidence || {};
  const ks = kashubianScore({ ...f, context: snippetAround(ctx.sourceText, f.title) }, Number.isInteger(e.kashubian_score) ? e.kashubian_score : null, { source: ctx.source });
  f.kashubian_score = ks.score; f.kashubian_reason = ks.reason;
  return f;
}

function eventRow(f, v) {
  return {
    fingerprint: fingerprint(f).hash,
    title: f.title, event_type: f.event_type || null, category: f.category,
    start_date: f.start_date, start_time: v.fields.start_time || null, end_date: f.end_date || null,
    town: f.town || '', venue: f.venue || null, subregion: f.subregion,
    tickets_info: v.fields.tickets_info || TICKETS_DEFAULT, price_text: v.fields.price_text || null,
    organizer: f.organizer || null, official_url: f.official_url,
    kashubian_score: f.kashubian_score || 0, kashubian_reason: f.kashubian_reason || null,
    event_status_src: f.event_status_src === 'cancelled' ? 'cancelled' : 'scheduled',
    status: v.status, confidence: v.confidence,
    verification: { reasons: v.reasons, evidence: f.evidence, checked_at: new Date().toISOString(), ...(f.category === 'konkursy' && contest.contestFromExtracted(f) ? { contest: contest.contestFromExtracted(f) } : {}),
      // bramka zatwierdzania (13.12.2026): ocena 2 lub niejednoznaczne uzasadnienie → „czeka na zgodę” właściciela (nie publikuje się automatycznie)
      ...(v.status !== 'rejected' && needsApproval(f) ? { approval: { state: 'awaiting', since: new Date().toISOString(), reason: holdReason(f), score: f.kashubian_score || 0 } } : {}) },
    reject_reason: v.status === 'rejected' ? v.reasons.filter(r => r.startsWith('ODRZUCONE')).join('; ') : null,
  };
}

/** Krótki fragment tekstu źródła wokół tytułu – kontekst dla Groka przy pisaniu posta (max 800 znaków). */
function snippetAround(text, title) {
  if (!text || !title) return '';
  const words = plain(title).split(' ').filter(w => w.length > 3);
  const low = plain(text);
  let idx = -1; for (const w of words) { idx = low.indexOf(w); if (idx >= 0) break; }
  if (idx < 0) return '';
  return text.slice(Math.max(0, idx - 150), idx + 650).replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Przetwarza jedną obserwację wydarzenia. ctx: { db, stats, run, source:{id,is_official,subregion}, sourceUrl, sourceText, snippets }
 * Zwraca { action, status, event }.
 */
async function processObservation(raw, ctx) {
  const { db, stats } = ctx;
  stats.events_found++;
  const f = normalizeExtracted(raw, ctx);
  const today = todayWarsaw();
  const obs = { source_id: ctx.source.id || null, source_url: ctx.sourceUrl || f.official_url, extracted: raw, is_official: !!ctx.source.is_official };
  const sourceTexts = ctx.sourceText ? { [ctx.sourceUrl]: ctx.sourceText } : {};

  // Ogłoszenie wyników zakończonego konkursu (wyniki, laureaci, wręczenie nagród) nie jest nadchodzącym wydarzeniem – nie zapisujemy.
  if (f.title && contest.isResultsAnnouncement(f)) {
    stats.events_rejected++;
    stats.rejected.push({ title: f.title, start_date: f.start_date, reason: 'ogłoszenie wyników konkursu – nie jest nadchodzącym wydarzeniem', source: ctx.source.id || ctx.sourceUrl });
    return { action: 'skip', status: 'rejected' };
  }

  // Wydarzenia bez poprawnej daty lub przeszłe – odrzucamy bez zapisu (nie zaśmiecamy bazy).
  if (!f.title || !isDate(f.start_date) || f.start_date < today) {
    stats.events_rejected++;
    stats.rejected.push({ title: f.title, start_date: f.start_date, reason: !isDate(f.start_date) ? 'brak/niepoprawna data' : 'wydarzenie przeszłe', source: ctx.source.id || ctx.sourceUrl });
    return { action: 'skip', status: 'rejected' };
  }

  const candidates = await db.findCandidates(f.start_date);
  const dup = findDuplicate(f, candidates);

  if (dup.action === 'duplicate' || dup.action === 'merge') {
    const ex = candidates.find(c => c.id === dup.matchId);
    const prevObs = await db.listEventSources(ex.id);
    await db.upsertEventSource({ event_id: ex.id, ...obs });
    const allObs = [...prevObs.filter(o => o.source_url !== obs.source_url), obs];
    const v = verifyEvent(f, allObs, sourceTexts, { today });
    const patch = { last_seen_at: new Date().toISOString() };
    if (!LOCKED.has(ex.status) && f.category === 'konkursy') {
      if (ex.category !== 'konkursy') patch.category = 'konkursy';
      const cd = contest.contestFromExtracted(f);
      if (cd) patch.verification = { ...(ex.verification || {}), contest: { ...((ex.verification || {}).contest || {}), ...Object.fromEntries(Object.entries(cd).filter(([, v]) => v)) } };
    }
    if ((f.kashubian_score || 0) > (ex.kashubian_score || 0)) { patch.kashubian_score = f.kashubian_score; patch.kashubian_reason = f.kashubian_reason; }
    if (!LOCKED.has(ex.status)) {
      // decyzja właściciela (zgoda/odmowa) nie może zginąć przy scalaniu; brak decyzji + ocena 2 / niejednoznaczna → oznacz „czeka na zgodę”
      const base = patch.verification || ex.verification || {};
      const prevApproval = ex.verification && ex.verification.approval;
      const merged = { ...ex, kashubian_score: patch.kashubian_score ?? ex.kashubian_score, kashubian_reason: patch.kashubian_reason ?? ex.kashubian_reason, verification: prevApproval ? { approval: prevApproval } : {} };
      if (prevApproval && prevApproval.state === 'rejected') patch.status = 'rejected';   // odmowa właściciela nie może zostać cofnięta przez scalenie
      if (prevApproval && !base.approval) patch.verification = { ...base, approval: prevApproval };
      else if (!prevApproval && needsApproval(merged)) patch.verification = { ...base, approval: { state: 'awaiting', since: new Date().toISOString(), reason: holdReason(merged), score: merged.kashubian_score || 0 } };
    }
    if (!LOCKED.has(ex.status) && dup.action === 'merge') {
      // dopisane źródło może potwierdzić (2 źródła) albo wykazać sprzeczność → przeliczamy status
      patch.status = (ex.verification && ex.verification.approval && ex.verification.approval.state === 'rejected') ? 'rejected' : v.status; patch.confidence = v.confidence;
      patch.verification = { reasons: v.reasons, evidence: f.evidence, sources: allObs.length, checked_at: new Date().toISOString() };
      // scalenie nadpisuje verification – zachowaj znacznik zgody/odmowy/oczekiwania ustawiony wyżej
      if (patch.verification && ex.verification && ex.verification.approval) patch.verification.approval = ex.verification.approval;
      else if (patch.verification && patch.verification.approval === undefined && needsApproval({ ...ex, kashubian_score: patch.kashubian_score ?? ex.kashubian_score, kashubian_reason: patch.kashubian_reason ?? ex.kashubian_reason }))
        patch.verification.approval = { state: 'awaiting', since: new Date().toISOString(), reason: holdReason({ ...ex, kashubian_score: patch.kashubian_score ?? ex.kashubian_score, kashubian_reason: patch.kashubian_reason ?? ex.kashubian_reason }), score: patch.kashubian_score ?? ex.kashubian_score ?? 0 };
      if (!ex.start_time && v.fields.start_time) patch.start_time = v.fields.start_time;
      if (!ex.price_text && v.fields.price_text) patch.price_text = v.fields.price_text;
      if (v.status === 'rejected') patch.reject_reason = v.reasons.filter(r => r.startsWith('ODRZUCONE')).join('; ');
    }
    // odwołanie po publikacji – oznaczamy, żeby nie wysłać przypomnienia
    if (LOCKED.has(ex.status) && f.event_status_src === 'cancelled' && ['published', 'reminded'].includes(ex.status)) patch.status = 'cancelled', patch.event_status_src = 'cancelled';
    await db.updateEvent(ex.id, patch);
    stats.duplicates++;
    if (dup.action === 'merge') stats.merged++;
    if (ctx.snippets) ctx.snippets.set(ex.id, snippetAround(ctx.sourceText, f.title));
    return { action: dup.action, status: patch.status || ex.status, event: ex };
  }

  const v = verifyEvent(f, [obs], sourceTexts, { today });
  const row = eventRow(f, v);
  if (dup.action === 'review') {
    row.status = row.status === 'rejected' ? 'rejected' : 'needs_review';
    row.verification.reasons.push(`WSTRZYMANE: możliwy duplikat wydarzenia ${dup.matchId} (${dup.reason})`);
  }
  const saved = await db.insertEvent(row);
  await db.upsertEventSource({ event_id: saved.id, ...obs });
  if (row.status === 'verified') stats.events_verified++;
  else if (row.status === 'rejected') { stats.events_rejected++; stats.rejected.push({ title: row.title, start_date: row.start_date, reason: row.reject_reason, source: obs.source_id || obs.source_url }); }
  else { stats.events_review++; stats.review.push({ title: row.title, start_date: row.start_date, town: row.town, reasons: row.verification.reasons.filter(r => r.startsWith('WSTRZYMANE')), url: row.official_url }); }
  if (ctx.snippets) ctx.snippets.set(saved.id, snippetAround(ctx.sourceText, f.title));
  stats.found.push({ id: saved.id, title: row.title, start_date: row.start_date, start_time: row.start_time, town: row.town, venue: row.venue, category: row.category, status: row.status, url: row.official_url, source: obs.source_id || 'web_search' });
  return { action: 'new', status: row.status, event: saved };
}

module.exports = { isFeedUrl, processObservation, normalizeExtracted, snippetAround, cleanUrl };
