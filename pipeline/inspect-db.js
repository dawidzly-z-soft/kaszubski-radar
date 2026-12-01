'use strict';
/** Podgląd stanu tabel przez Supabase REST (bez sekretów w wyjściu). Użycie: node pipeline/inspect-db.js [--dry-run] */
const { loadConfig } = require('./lib/config');
const { createClient } = require('@supabase/supabase-js');
(async () => {
  const cfg = loadConfig(process.argv.slice(2).length ? process.argv.slice(2) : ['--dry-run']);
  const sb = createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
  for (const t of ['sources', 'events', 'event_sources', 'publications', 'runs', 'errors', 'api_usage']) {
    const { count, error } = await sb.from(t).select('*', { count: 'exact', head: true });
    console.log(`${t.padEnd(14)} ${error ? 'BŁĄD ' + error.message : count}`);
  }
  const runs = await sb.from('runs').select('id,started_at,finished_at,trigger,dry_run,status,sources_checked,events_found,events_verified,events_rejected,posts_prepared,posts_published,search_errors,cost_usd').order('started_at', { ascending: false }).limit(5);
  console.log('\nruns:', JSON.stringify(runs.data, null, 1));
  const ev = await sb.from('events').select('title,start_date,start_time,town,category,status,official_url').order('created_at', { ascending: false }).limit(10);
  console.log('\nevents:', JSON.stringify(ev.data, null, 1));
  const pub = await sb.from('publications').select('id,kind,status,symbol_file,banner_path,fb_post_id,last_error,created_at').order('id', { ascending: false }).limit(10);
  console.log('\npublications:', JSON.stringify(pub.data, null, 1));
  const u = await sb.from('api_usage').select('model,purpose,input_tokens,output_tokens,web_search_calls,cost_usd,created_at').order('id', { ascending: false }).limit(10);
  console.log('\napi_usage:', JSON.stringify(u.data, null, 1));
  const er = await sb.from('errors').select('stage,source_id,message,created_at').order('id', { ascending: false }).limit(10);
  console.log('\nerrors:', JSON.stringify(er.data, null, 1));
})().catch(e => { console.error(e.message); process.exit(1); });
