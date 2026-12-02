#!/usr/bin/env node
'use strict';
/** Wgrywa katalog źródeł (sources/zrodla_pomorskie.json) do tabeli sources w Supabase: nowe wiersze + zmienione URL/flagi. Nie rusza stanu rotacji (etag, hash, last_fetched_at). */
const { loadConfig } = require('./lib/config');
const { setSecrets } = require('./lib/log');
const { SupabaseDb, catalogToSources } = require('./lib/db');
(async () => {
  const cfg = loadConfig(['--dry-run']); setSecrets(cfg.secrets);
  const db = new SupabaseDb(cfg);
  const cat = catalogToSources(cfg.sourcesFile);
  const have = new Map(((await db.sb.from('sources').select('id,url,kashubian,active,fetch_method').limit(2000)).data || []).map(r => [r.id, r]));
  let added = 0, changed = 0;
  for (const s of cat) {
    const cur = have.get(s.id);
    if (!cur) {
      const row = { id: s.id, name: s.name, subregion: s.subregion, source_type: s.source_type, url: s.url, rss_url: s.rss_url, fetch_method: s.fetch_method, is_official: s.is_official, trust_level: s.trust_level, priority: s.priority, active: s.active, kashubian: s.kashubian };
      const { error } = await db.sb.from('sources').insert(row); if (error) throw new Error(s.id + ': ' + error.message); added++; console.log('+', s.id, s.name);
    } else if (cur.url !== s.url || cur.kashubian !== s.kashubian || cur.active !== s.active || cur.fetch_method !== s.fetch_method) {
      const { error } = await db.sb.from('sources').update({ url: s.url, kashubian: s.kashubian, active: s.active, fetch_method: s.fetch_method, rss_url: s.rss_url }).eq('id', s.id); if (error) throw new Error(s.id + ': ' + error.message); changed++; console.log('~', s.id, s.name);
    }
  }
  const all = (await db.sb.from('sources').select('id,kashubian,active').limit(2000)).data;
  console.log(`dodano ${added}, zmieniono ${changed}; w bazie ${all.length} źródeł, aktywnych ${all.filter(x => x.active).length}, kaszubskich ${all.filter(x => x.kashubian && x.active).length}`);
})().catch(e => { console.error(e.message); process.exit(1); });
