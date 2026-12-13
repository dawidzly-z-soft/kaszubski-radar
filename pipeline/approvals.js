#!/usr/bin/env node
'use strict';
/**
 * Zgody właściciela dla wątpliwych wydarzeń (decyzja 13.12.2026): automatycznie publikujemy tylko ocenę kaszubskości 3.
 * Ocena 2 albo niejednoznaczne uzasadnienie czeka na zgodę (flaga verification.approval.state = 'awaiting'); ocena 0–1 jest zablokowana.
 *
 *   node pipeline/approvals.js list [--json] [--all]      – wydarzenia czekające na zgodę (przyszłe, verified/needs_review)
 *   node pipeline/approvals.js show <id>                 – szczegóły jednego wydarzenia
 *   node pipeline/approvals.js approve <id> [--note "…"] – zgoda: status verified + znacznik approval=approved → wychodzi zwykłą kolejką
 *   node pipeline/approvals.js reject <id> [--note "…"]  – odmowa: status rejected + znacznik approval=rejected
 *   node pipeline/approvals.js regate [--apply]          – ponowna bramka przyszłych verified/needs_review: oznacza wątpliwe jako „czeka na zgodę”
 * <id> = pełny UUID albo jego jednoznaczny początek (min. 6 znaków).
 * Tylko baza (Supabase) – niczego nie publikuje.
 */
const { loadConfig } = require('./lib/config');
const { setSecrets } = require('./lib/log');
const { SupabaseDb, todayWarsaw } = require('./lib/db');
const { needsApproval, holdReason, approvalState, isPublishable, canAutoPublish } = require('../src/kashubian');

const COLS = 'id,title,start_date,start_time,town,venue,status,category,kashubian_score,kashubian_reason,official_url,verification';

async function sourcesOf(db, ids) {
  const map = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const rows = await db.q(db.sb.from('event_sources').select('event_id,source_id,source_url').in('event_id', ids.slice(i, i + 100)), 'event_sources.select');
    for (const r of rows) { if (!map.has(r.event_id)) map.set(r.event_id, []); const l = map.get(r.event_id); const s = r.source_id || r.source_url; if (s && !l.includes(s)) l.push(s); }
  }
  return map;
}

async function candidates(db) {
  return await db.q(db.sb.from('events').select(COLS).gte('start_date', todayWarsaw()).in('status', ['verified', 'needs_review']).order('start_date').limit(5000), 'events.approvals');
}

/** Czeka na zgodę: ocena ≥ 2, brak decyzji właściciela i (ocena 2 / niejednoznaczne uzasadnienie / flaga awaiting). */
function isHeld(e) {
  if (!isPublishable(e)) return false;
  const st = approvalState(e);
  if (st === 'approved' || st === 'rejected') return false;
  return needsApproval(e) || st === 'awaiting';
}

function row(e, src) {
  return {
    id: e.id, title: e.title, date: e.start_date, time: e.start_time ? String(e.start_time).slice(0, 5) : null, place: [e.venue, e.town].filter(Boolean).join(', '),
    status: e.status, category: e.category, source: (src.get(e.id) || []).join(', '), kashubian_score: e.kashubian_score, kashubian_reason: e.kashubian_reason,
    hold_reason: holdReason(e), approval: approvalState(e), url: e.official_url,
    review_reasons: ((e.verification && e.verification.reasons) || []).filter(r => /^WSTRZYMANE/.test(r)),
  };
}

async function findEvent(db, idArg) {
  const id = String(idArg || '').trim().toLowerCase();
  if (!/^[0-9a-f-]{6,36}$/.test(id)) throw new Error('podaj ID wydarzenia (UUID lub jego początek, min. 6 znaków)');
  const rows = await db.q(db.sb.from('events').select(COLS).limit(10000), 'events.all');
  const hits = rows.filter(e => e.id.startsWith(id));
  if (!hits.length) throw new Error('nie znaleziono wydarzenia o ID ' + id);
  if (hits.length > 1) throw new Error('ID niejednoznaczne: ' + hits.map(e => e.id).join(', '));
  return hits[0];
}

async function decide(db, idArg, decision, note) {
  const e = await findEvent(db, idArg);
  if (['published', 'reminded', 'past', 'cancelled'].includes(e.status)) throw new Error(`wydarzenie ma status ${e.status} – decyzja dotyczy tylko nieopublikowanych`);
  const v = e.verification || {};
  const approval = { state: decision, at: new Date().toISOString(), by: 'owner', score: e.kashubian_score || 0, prev_status: e.status, ...(note ? { note } : {}) };
  const patch = { verification: { ...v, approval } };
  if (decision === 'approved') {
    if (!isPublishable(e)) throw new Error(`ocena kaszubskości ${e.kashubian_score || 0} < 2 – wydarzenia niekaszubskie pozostają zablokowane (zgoda ich nie odblokowuje)`);
    patch.status = 'verified'; patch.reject_reason = null;
  } else {
    patch.status = 'rejected'; patch.reject_reason = 'odrzucone przez właściciela (bramka zatwierdzania)' + (note ? ': ' + note : '');
  }
  await db.updateEvent(e.id, patch);
  console.log(`${decision === 'approved' ? 'ZATWIERDZONO' : 'ODRZUCONO'}: ${e.id} „${e.title}” (${e.start_date}, ${e.town || '?'}) – status ${e.status} → ${patch.status}`);
}

async function regate(db, apply) {
  const evs = await candidates(db);
  const held = [], already = [];
  for (const e of evs) {
    if (!isHeld(e)) continue;
    const v = e.verification || {};
    if (v.approval && v.approval.state === 'awaiting') { already.push(e); continue; }
    held.push(e);
    if (apply) await db.updateEvent(e.id, { verification: { ...v, approval: { state: 'awaiting', since: new Date().toISOString(), reason: holdReason(e), score: e.kashubian_score || 0, prev_status: e.status } } });
  }
  const src = await sourcesOf(db, held.concat(already).map(e => e.id));
  console.log(`${apply ? 'OZNACZONO' : 'PODGLĄD'}: nowe „czeka na zgodę”: ${held.length}, już oznaczone: ${already.length}`);
  for (const e of held.concat(already)) { const r = row(e, src); console.log(`- ${r.id} | ${r.status} | ocena ${r.kashubian_score} | ${r.date} | ${r.place} | ${r.title} | ${r.hold_reason} | ${r.url}`); }
  if (!apply) console.log('PODGLĄD – dodaj --apply, by zapisać.');
}

(async () => {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const cfg = loadConfig(['--dry-run']); setSecrets(cfg.secrets);
  const db = new SupabaseDb(cfg);
  const note = (() => { const i = argv.indexOf('--note'); return i >= 0 ? argv[i + 1] : undefined; })();
  if (cmd === 'list') {
    const evs = (await candidates(db)).filter(isHeld);
    const src = await sourcesOf(db, evs.map(e => e.id));
    const rows = evs.map(e => row(e, src));
    if (argv.includes('--json')) { console.log(JSON.stringify(rows, null, 1)); return; }
    console.log(`Czeka na zgodę: ${rows.length}`);
    for (const r of rows) console.log(`- ${r.id}\n  ${r.title}\n  ${r.date}${r.time ? ' ' + r.time : ''} | ${r.place || '?'} | status ${r.status} | źródło: ${r.source || '?'}\n  ocena ${r.kashubian_score}: ${r.kashubian_reason || ''}\n  powód wstrzymania: ${r.hold_reason}${r.review_reasons.length ? ' | ' + r.review_reasons.join('; ') : ''}\n  ${r.url}`);
    return;
  }
  if (cmd === 'show') {
    const e = await findEvent(db, argv[1]); const src = await sourcesOf(db, [e.id]);
    console.log(JSON.stringify({ ...row(e, src), can_auto_publish: canAutoPublish(e), verification: e.verification }, null, 1)); return;
  }
  if (cmd === 'approve' || cmd === 'reject') { await decide(db, argv[1], cmd === 'approve' ? 'approved' : 'rejected', note); return; }
  if (cmd === 'regate') { await regate(db, argv.includes('--apply')); return; }
  console.log('Użycie: node pipeline/approvals.js list [--json] | show <id> | approve <id> [--note "…"] | reject <id> [--note "…"] | regate [--apply]');
  process.exitCode = cmd ? 1 : 0;
})().catch(e => { console.error('Błąd: ' + e.message); process.exit(1); });
