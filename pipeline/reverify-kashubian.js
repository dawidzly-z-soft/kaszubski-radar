#!/usr/bin/env node
'use strict';
/**
 * Jednorazowa/ręczna korekta po zmianie zasad (02.12.2026): dla PRZYSZŁYCH, jeszcze nieopublikowanych wydarzeń
 *   1) przelicza ocenę kaszubskości (tylko w górę; litery kaszubskie w tytule, konkursy „Rodnô Mòwa”, „Méster Bëlnégò Czëtaniô” itd.),
 *   2) odrzuca ogłoszenia administracyjne (ocena < 2),
 *   3) zwalnia z needs_review te z oceną ≥ 1, które były wstrzymane WYŁĄCZNIE z powodu „brak dokładnego miejsca” lub
 *      „brak źródła oficjalnego i brak drugiego potwierdzenia” (miejscowość i data z cytatem w źródle są wymagane już przy ekstrakcji).
 * Wstrzymania z innych powodów (sprzeczne źródła, możliwy duplikat, brak cytatu daty, poza województwem) zostają.
 *   node pipeline/reverify-kashubian.js          – podgląd (nic nie zapisuje)
 *   node pipeline/reverify-kashubian.js --apply  – zapis w bazie
 */
const { loadConfig } = require('./lib/config');
const { setSecrets } = require('./lib/log');
const { SupabaseDb, todayWarsaw } = require('./lib/db');
const { kashubianScore } = require('../src/kashubian');
const { isAdministrative } = require('../src/verify');

(async () => {
  const apply = process.argv.includes('--apply');
  const cfg = loadConfig(['--dry-run']); setSecrets(cfg.secrets);
  const db = new SupabaseDb(cfg);
  const evs = (await db.sb.from('events').select('id,title,event_type,organizer,venue,town,start_date,status,kashubian_score,verification').gte('start_date', todayWarsaw()).in('status', ['verified', 'needs_review']).limit(2000)).data || [];
  const out = { rescored: [], rejected: [], released: [], kept: [] };
  for (const e of evs) {
    const patch = {};
    const r = kashubianScore({ title: e.title, event_type: e.event_type, organizer: e.organizer, venue: e.venue, town: e.town });
    let score = e.kashubian_score || 0;
    if (r.score > score) { patch.kashubian_score = r.score; patch.kashubian_reason = r.reason; out.rescored.push(`${e.kashubian_score}→${r.score} ${e.title.slice(0, 60)}`); score = r.score; }
    const v = e.verification || {}; const reasons = Array.isArray(v.reasons) ? v.reasons : [];
    if (score < 2 && isAdministrative(e)) {
      patch.status = 'rejected'; patch.verification = { ...v, reasons: [...reasons, 'ODRZUCONE: ogłoszenie administracyjne/urzędowe, nie wydarzenie kulturalne'] };
      out.rejected.push(`${e.status}/s${score} ${e.title.slice(0, 60)}`);
    } else if (e.status === 'needs_review' && score >= 2) {   // 11.12.2026: zwalniamy tylko wydarzenia kaszubskie (ocena ≥ 2)
      const holds = reasons.filter(x => /^WSTRZYMANE:/.test(x));
      const relaxable = h => /brak dokładnego miejsca|brak źródła oficjalnego i brak drugiego/.test(h);
      if (holds.length && holds.every(relaxable) && e.town) {
        patch.status = 'verified'; patch.verification = { ...v, reasons: [...reasons.filter(x => !/^WSTRZYMANE:/.test(x)), 'INFO: zwolnione 02.12.2026 – zasada „kaszubskie 1–3 od razu” (brak miejsca/drugiego źródła nie wstrzymuje; miejscowość i data z cytatem są)'] };
        out.released.push(`s${score} ${e.start_date} ${e.town} | ${e.title.slice(0, 60)}`);
      } else out.kept.push(`s${score} ${e.start_date} | ${e.title.slice(0, 50)} | ${holds.join(' / ').slice(0, 110)}`);
    }
    if (apply && Object.keys(patch).length) await db.updateEvent(e.id, patch);
  }
  for (const [k, list] of Object.entries(out)) { console.log(`--- ${k} (${list.length}) ---`); list.forEach(x => console.log(' ', x)); }
  console.log(apply ? 'ZAPISANO.' : 'PODGLĄD – dodaj --apply, by zapisać.');
})().catch(e => { console.error(e.message); process.exit(1); });
