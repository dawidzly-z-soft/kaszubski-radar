#!/usr/bin/env node
'use strict';
/**
 * Ręczna, kontrolowana publikacja JEDNEGO szkicu (np. pierwszy test lub post poprawiony przez redaktora).
 *   META_PAGE_TOKEN=… META_PAGE_ID=… SUPABASE_SERVICE_KEY=… node pipeline/publish-one.js --publication 2 \
 *       --title "…" --description "…" [--cta "👉 Zapisz datę"] [--tickets "…"] [--confirm]
 * Bez --confirm: tylko podgląd (treść + baner), nic nie wysyła.
 * Z --confirm: POST /{PAGE_ID}/photos, potem GET weryfikujący, zapis fb_post_id w publications i statusu w events.
 * Odmawia, jeśli wydarzenie nie jest 'verified', jest przeszłe albo ma już opublikowany post główny.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadConfig } = require('./lib/config');
const { setSecrets, log } = require('./lib/log');
const { SupabaseDb, todayWarsaw } = require('./lib/db');
const { composePost, validateCopy, hashtags } = require('../src/compose');
const { isPublishable, canAutoPublish, holdReason } = require('../src/kashubian');
const contest = require('../src/contest');
const { generateBanner } = require('../banner/generate-banner');
const { graphPublishPhoto } = require('./lib/publish');

(async () => {
  const argv = process.argv.slice(2); const get = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const cfg = loadConfig(['--dry-run']); // --dry-run tylko po to, by wczytać lokalny klucz Supabase z .secrets; publikacja jest jawna (--confirm)
  setSecrets(cfg.secrets);
  const db = new SupabaseDb(cfg);
  const pubId = Number(get('--publication'));
  const { data: pub, error } = await db.sb.from('publications').select('*, events(*)').eq('id', pubId).single();
  if (error) throw new Error(error.message);
  const ev = pub.events;
  if (!isPublishable(ev, cfg.publishMinScore)) throw new Error(`wydarzenie niekaszubskie (ocena ${ev.kashubian_score || 0} < ${cfg.publishMinScore}) – Radar publikuje wyłącznie wydarzenia kaszubskie`);
  if (ev.status !== 'verified') throw new Error('wydarzenie nie ma statusu verified: ' + ev.status);
  // bramka zatwierdzania (13.12.2026): ocena 2 lub niejednoznaczne uzasadnienie wymaga zgody właściciela (pipeline/approvals.js approve)
  if (pub.kind === 'main' && !canAutoPublish(ev, cfg.publishMinScore)) throw new Error(`wydarzenie czeka na zgodę właściciela lub zostało odrzucone (${holdReason(ev)}) – publikacja wstrzymana`);
  if (ev.start_date < todayWarsaw()) throw new Error('wydarzenie przeszłe');
  if (pub.kind === 'main' && !contest.contestWindowOpen(ev, todayWarsaw())) throw new Error(`konkurs poza oknem 60 dni – zapowiedź najwcześniej ${contest.contestWindowOpens(ev.start_date)}`);
  if (pub.status === 'published' || pub.fb_post_id) throw new Error('ten szkic jest już opublikowany: ' + pub.fb_post_id);
  if (get('--tickets')) { ev.tickets_info = get('--tickets'); ev.price_text = null; }
  const copy = { title: get('--title'), description: get('--description'), cta: get('--cta') };
  const problems = validateCopy(copy, ev);
  if (problems.length) throw new Error('tekst odrzucony: ' + problems.join('; '));
  const message = composePost({ ...ev, start_time: ev.start_time ? String(ev.start_time).slice(0, 5) : null }, copy, pub.kind);
  const file = path.join(cfg.ROOT, 'output', 'manual', `${todayWarsaw()}-${ev.id.slice(0, 8)}-${pub.kind}.png`);
  const banner = await generateBanner(ev, file, { theme: cfg.bannerTheme });
  if (banner.placeholder) throw new Error('symbol PLACEHOLDER – blokada');
  console.log('--- TREŚĆ POSTA ---\n' + message + '\n--- baner: ' + path.relative(cfg.ROOT, file) + ' (' + banner.symbol.file + ')');
  if (!argv.includes('--confirm')) { console.log('PODGLĄD – nic nie wysłano (dodaj --confirm).'); return; }
  if (!cfg.metaPageId || !cfg.metaPageToken) throw new Error('brak META_PAGE_ID / META_PAGE_TOKEN');

  const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const base = { event_id: ev.id, kind: pub.kind, message, hashtags: hashtags(ev).map(h => h.slice(1)), symbol_file: banner.symbol.file, banner_path: path.relative(cfg.ROOT, file), banner_sha256: sha, fb_page_id: cfg.metaPageId };
  await db.upsertPublication({ ...base, status: 'publishing', attempts: (pub.attempts || 0) + 1, last_error: null });
  let r;
  try { r = await graphPublishPhoto(cfg, { file, caption: message, scheduleAt: null }); }
  catch (e) { await db.upsertPublication({ ...base, status: 'failed', last_error: e.message.slice(0, 1000) }); throw e; }
  // weryfikacja GET-em
  const q = new URLSearchParams({ fields: 'id,permalink_url,is_published,created_time,privacy', access_token: cfg.metaPageToken });
  const v = await (await fetch(`https://graph.facebook.com/${cfg.graphVersion}/${r.postId}?${q}`)).json();
  const permalink = v.permalink_url || `https://www.facebook.com/${r.postId}`;
  const now = new Date().toISOString();
  await db.upsertPublication({ ...base, status: 'published', fb_post_id: r.postId, fb_permalink: permalink, published_at: now, last_error: null });
  await db.updateEvent(ev.id, pub.kind === 'main' ? { status: 'published', main_published_at: now } : { status: 'reminded', reminder_published_at: now });
  console.log(JSON.stringify({ published: true, post_id: r.postId, photo_id: r.photoId, verify: { id: v.id, is_published: v.is_published, created_time: v.created_time, privacy: v.privacy && v.privacy.value, permalink, error: v.error && v.error.message } }, null, 2));
})().catch(e => { log.error(e.message); process.exit(1); });
