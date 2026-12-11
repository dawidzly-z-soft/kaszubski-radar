#!/usr/bin/env node
'use strict';
/**
 * Bramka kaszubska (decyzja właściciela 11.12.2026): Radar publikuje WYŁĄCZNIE wydarzenia kaszubskie (ocena kaszubskości ≥ 2).
 * Ten skrypt (jednorazowy, ręczny) porządkuje już zapisane PRZYSZŁE wydarzenia:
 *   1) przelicza ocenę regułami (tytuł/organizator/miejsce) – w górę (np. „ULKA”) i w dół dla ocen 2 opartych WYŁĄCZNIE na wzmiance w kontekście źródła,
 *      której model nie potwierdził (ocena modelu < 2) – nowa definicja wymaga potwierdzenia,
 *   2) oznacza niekaszubskie (ocena < 2) w `verification.publish_gate = 'skipped_not_kashubian'` (dane zostają, nic nie jest kasowane;
 *      same publikacje blokuje kod: publishQueue, przypomnienia, przeglądy, publish-one) oraz zdejmuje znacznik, gdy ocena wzrosła.
 *   node pipeline/gate-kashubian.js          – podgląd (nic nie zapisuje)
 *   node pipeline/gate-kashubian.js --apply  – zapis w bazie
 */
const { loadConfig } = require('./lib/config');
const { setSecrets } = require('./lib/log');
const { SupabaseDb, todayWarsaw } = require('./lib/db');
const { kashubianScore, isPublishable } = require('../src/kashubian');

(async () => {
  const apply = process.argv.includes('--apply');
  const cfg = loadConfig(['--dry-run']); setSecrets(cfg.secrets);
  const db = new SupabaseDb(cfg);
  const evs = (await db.sb.from('events').select('id,title,event_type,organizer,venue,town,start_date,status,kashubian_score,kashubian_reason,verification').gte('start_date', todayWarsaw()).in('status', ['verified', 'published', 'reminded', 'needs_review']).limit(5000)).data || [];
  const out = { upgraded: [], downgraded: [], blocked: [], unblocked: [], kashubian_ok: [] };
  const count = {};
  for (const e of evs) {
    const old = e.kashubian_score || 0;
    const r = kashubianScore({ title: e.title, event_type: e.event_type, organizer: e.organizer, venue: e.venue, town: e.town });
    let score = old, reason = e.kashubian_reason;
    const weak = /kaszubska treść w opisie źródła/.test(e.kashubian_reason || '') && !/potwierdzona/.test(e.kashubian_reason || '') && /model: [01]\b/.test(e.kashubian_reason || '');
    if (r.score > old) { score = r.score; reason = r.reason; out.upgraded.push(`${old}→${score} ${e.title.slice(0, 60)}`); }
    else if (weak && old >= 2 && r.score < 2) { score = Math.max(1, r.score); reason = (e.kashubian_reason || '') + ' | 11.12.2026: obniżone – wzmianka o Kaszubach w kontekście źródła bez potwierdzenia modelu'; out.downgraded.push(`${old}→${score} [${e.status}] ${e.title.slice(0, 60)}`); }
    const v = e.verification || {};
    const patch = {};
    if (score !== old) { patch.kashubian_score = score; patch.kashubian_reason = reason; }
    const blocked = !isPublishable({ kashubian_score: score });
    if (blocked && v.publish_gate !== 'skipped_not_kashubian') { patch.verification = { ...v, publish_gate: 'skipped_not_kashubian' }; out.blocked.push(`${e.status}/s${score} ${e.start_date} ${e.title.slice(0, 60)}`); }
    else if (!blocked && v.publish_gate) { const { publish_gate, ...rest } = v; patch.verification = rest; out.unblocked.push(`${e.status}/s${score} ${e.title.slice(0, 60)}`); }
    if (!blocked) out.kashubian_ok.push(`${e.status}/s${score} ${e.start_date} ${e.title.slice(0, 60)}`);
    const k = e.status + ':' + (blocked ? 'niekaszubskie' : 'kaszubskie'); count[k] = (count[k] || 0) + 1;
    if (apply && Object.keys(patch).length) await db.updateEvent(e.id, patch);
  }
  for (const [k, list] of Object.entries(out)) { console.log(`--- ${k} (${list.length}) ---`); if (k !== 'blocked') list.forEach(x => console.log(' ', x)); }
  console.log('podział (status:grupa):', JSON.stringify(count));
  console.log(apply ? 'ZAPISANO.' : 'PODGLĄD – dodaj --apply, by zapisać.');
})().catch(e => { console.error(e.message); process.exit(1); });
