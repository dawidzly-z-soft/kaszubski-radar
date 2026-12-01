#!/usr/bin/env python3
"""Buduje n8n/kaszubski-radar-workflow.json. Logika weryfikacji/antyduplikacji jest wklejana z src/*.js (jedno źródło prawdy)."""
import json, re, pathlib, uuid
root = pathlib.Path(__file__).resolve().parent.parent
def lib(name):
    s = (root/'src'/name).read_text(encoding='utf-8')
    s = re.sub(r"^'use strict';\n", '', s)
    s = re.sub(r"^const \{[^}]+\} = require\([^)]+\);\n", '', s, flags=re.M)
    s = re.sub(r"^const (crypto|fs|path) = require\('[a-z]+'\);.*\n", '', s, flags=re.M)
    s = re.sub(r"^module\.exports = .*\n", '', s, flags=re.M)
    return s
LIB = "const crypto = require('crypto');\n" + lib('normalize.js') + lib('dedupe.js') + lib('verify.js') + lib('compose.js')

nodes, conns = [], {}
def node(name, typ, ver, params, x, y, **extra):
    n = {"parameters": params, "id": str(uuid.uuid5(uuid.NAMESPACE_URL, name)), "name": name, "type": typ, "typeVersion": ver, "position": [x, y]}
    n.update(extra); nodes.append(n); return name
def link(a, b, out=0, inp=0):
    conns.setdefault(a, {"main": []})
    while len(conns[a]["main"]) <= out: conns[a]["main"].append([])
    conns[a]["main"][out].append({"node": b, "type": "main", "index": inp})

PG = {"postgres": {"id": "SUPABASE_POSTGRES_CREDENTIAL_ID", "name": "Supabase Postgres (UZUPEŁNIJ)"}}
XAI = {"httpHeaderAuth": {"id": "XAI_HEADER_CREDENTIAL_ID", "name": "xAI API – Authorization: Bearer (UZUPEŁNIJ)"}}
META = {"facebookGraphApi": {"id": "META_PAGE_TOKEN_CREDENTIAL_ID", "name": "Meta Page Access Token (UZUPEŁNIJ)"}}

def pg(name, sql, x, y, **kw):
    return node(name, "n8n-nodes-base.postgres", 2.5, {"operation": "executeQuery", "query": sql, "options": {}}, x, y, credentials=PG, **kw)
def code(name, js, x, y, mode="runOnceForAllItems", **kw):
    p = {"jsCode": js}
    if mode != "runOnceForAllItems": p["mode"] = mode
    return node(name, "n8n-nodes-base.code", 2, p, x, y, **kw)

EXTRACT_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["events"], "properties": {"events": {"type": "array", "items": {"type": "object", "additionalProperties": False,
  "required": ["title","event_type","category","start_date","start_time","end_date","town","venue","organizer","tickets_info","price_text","official_url","event_status_src","voivodeship","powiat","evidence"],
  "properties": {"title": {"type": "string"}, "event_type": {"type": ["string","null"]}, "category": {"type": "string", "enum": ["muzyka","literatura","sztuka","warsztaty","nauka","festyny","sport","rodzina","kaszuby","kulinaria","inne"]},
   "start_date": {"type": "string"}, "start_time": {"type": ["string","null"]}, "end_date": {"type": ["string","null"]}, "town": {"type": ["string","null"]}, "venue": {"type": ["string","null"]},
   "organizer": {"type": ["string","null"]}, "tickets_info": {"type": ["string","null"]}, "price_text": {"type": ["string","null"]}, "official_url": {"type": ["string","null"]},
   "event_status_src": {"type": "string", "enum": ["scheduled","cancelled"]}, "voivodeship": {"type": ["string","null"]}, "powiat": {"type": ["string","null"]},
   "evidence": {"type": "object", "additionalProperties": False, "required": ["date","time","price"], "properties": {"date": {"type": ["string","null"]}, "time": {"type": ["string","null"]}, "price": {"type": ["string","null"]}}}}}}}}

SYS_EXTRACT = (root/'docs'/'prompts.md').read_text(encoding='utf-8').split('System:\n```\n')[1].split('```')[0]
SYS_COPY = (root/'docs'/'prompts.md').read_text(encoding='utf-8').split('System:\n```\n')[2].split('```')[0]

# ---- węzły ----
x = 0
node("Codziennie 06:00 (Europe/Warsaw)", "n8n-nodes-base.scheduleTrigger", 1.2, {"rule": {"interval": [{"field": "cronExpression", "expression": "0 6 * * *"}]}}, x, 300)
node("Uruchom ręcznie (test)", "n8n-nodes-base.manualTrigger", 1, {}, x, 500)
node("Konfiguracja", "n8n-nodes-base.set", 3.4, {"mode": "raw", "jsonOutput": json.dumps({
    "DRY_RUN": True, "XAI_MODEL": "grok-4.20-0309-non-reasoning", "FB_PAGE_ID": "UZUPEŁNIJ_PAGE_ID_Z_/me/accounts",
    "GRAPH_VERSION": "v27.0", "MAX_POSTS_PER_DAY": 8, "MAX_PER_CATEGORY": 2, "BANNER_THEME": "cream",
    "BANNER_DIR": "/data/kaszubski-radar/banner/output", "APP_DIR": "/data/kaszubski-radar",
    "PRICE_IN": 1.25, "PRICE_CACHED": 0.20, "PRICE_OUT": 2.50, "PRICE_WEB_SEARCH_CALL": 0.005}, ensure_ascii=False), "options": {}}, 220, 400)
link("Codziennie 06:00 (Europe/Warsaw)", "Konfiguracja"); link("Uruchom ręcznie (test)", "Konfiguracja")
pg("Start przebiegu + oznacz przeszłe", "select kr_mark_past() as past_marked;\ninsert into runs (trigger, dry_run) values ('cron', {{ $json.DRY_RUN }}) returning id as run_id, started_at;", 440, 400)
link("Konfiguracja", "Start przebiegu + oznacz przeszłe")
pg("Pobierz aktywne źródła", "select id, name, url, rss_url, fetch_method, is_official, content_hash, etag, last_modified\nfrom sources where active and fetch_method <> 'grok_search' and consecutive_failures < 5\norder by priority, last_fetched_at nulls first;", 660, 400)
link("Start przebiegu + oznacz przeszłe", "Pobierz aktywne źródła")
node("Pętla po źródłach (po 5)", "n8n-nodes-base.splitInBatches", 3, {"batchSize": 5, "options": {}}, 880, 400)
link("Pobierz aktywne źródła", "Pętla po źródłach (po 5)")
node("Pobierz stronę / RSS", "n8n-nodes-base.httpRequest", 4.2, {"url": "={{ $json.rss_url || $json.url }}", "options": {"response": {"response": {"fullResponse": True, "responseFormat": "text", "neverError": True}}, "timeout": 20000,
    "redirect": {"redirect": {"maxRedirects": 5}}}, "sendHeaders": True, "headerParameters": {"parameters": [{"name": "User-Agent", "value": "KaszubskiRadarBot/0.1 (+kontakt: UZUPEŁNIJ e-mail)"}, {"name": "If-None-Match", "value": "={{ $json.etag || '' }}"}]}},
    1100, 300, onError="continueRegularOutput")
link("Pętla po źródłach (po 5)", "Pobierz stronę / RSS", out=1)
code("Tekst + hash (pomiń niezmienione)", r"""
const out = [];
for (const [i, item] of $input.all().entries()) {
  const src = $('Pętla po źródłach (po 5)').all()[i]?.json || {};
  const r = item.json; const status = r.statusCode || 0;
  if (status === 304) { out.push({ json: { ...src, skip: true, reason: 'bez zmian (304)', status } }); continue; }
  if (status < 200 || status >= 400 || !r.body) { out.push({ json: { ...src, skip: true, error: true, reason: 'HTTP ' + status, status } }); continue; }
  let t = String(r.body).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<nav[\s\S]*?<\/nav>|<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<br\s*\/?>|<\/p>|<\/li>|<\/h\d>|<\/item>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  t = t.slice(0, 30000);
  const hash = require('crypto').createHash('sha256').update(t).digest('hex');
  out.push({ json: { ...src, status, text: t, new_hash: hash, etag_new: r.headers?.etag || null, skip: hash === src.content_hash, reason: hash === src.content_hash ? 'treść bez zmian' : 'zmiana' } });
}
return out;
""", 1320, 300)
link("Pobierz stronę / RSS", "Tekst + hash (pomiń niezmienione)")
node("Czy treść się zmieniła?", "n8n-nodes-base.if", 2.2, {"conditions": {"options": {"caseSensitive": True, "typeValidation": "loose"}, "conditions": [{"leftValue": "={{ $json.skip }}", "rightValue": False, "operator": {"type": "boolean", "operation": "false", "singleValue": True}}], "combinator": "and"}, "options": {}}, 1540, 300)
link("Tekst + hash (pomiń niezmienione)", "Czy treść się zmieniła?")
node("Grok: ekstrakcja wydarzeń", "n8n-nodes-base.httpRequest", 4.2, {"method": "POST", "url": "https://api.x.ai/v1/responses", "authentication": "genericCredentialType", "genericAuthType": "httpHeaderAuth",
    "sendBody": True, "specifyBody": "json", "jsonBody": "={{ JSON.stringify({ model: $('Konfiguracja').first().json.XAI_MODEL, store: false, temperature: 0, input: [ { role: 'system', content: " + json.dumps(SYS_EXTRACT, ensure_ascii=False) + ".replace('{{TODAY}}', $now.setZone('Europe/Warsaw').toISODate()) }, { role: 'user', content: 'Źródło: ' + $json.name + ' (' + $json.url + ')\\nDzisiaj: ' + $now.setZone('Europe/Warsaw').toISODate() + '\\n---\\n' + $json.text } ], text: { format: { type: 'json_schema', name: 'events', strict: true, schema: " + json.dumps(EXTRACT_SCHEMA) + " } } }) }}",
    "options": {"timeout": 120000, "batching": {"batch": {"batchSize": 2, "batchInterval": 1500}}}}, 1760, 200, credentials=XAI, onError="continueRegularOutput")
link("Czy treść się zmieniła?", "Grok: ekstrakcja wydarzeń", out=0)
code("Parsuj + odcisk + kategoria + koszt", LIB + r"""
const cfg = $('Konfiguracja').first().json; const run = $('Start przebiegu + oznacz przeszłe').first().json;
const srcs = $('Czy treść się zmieniła?').all(); const out = [];
for (const [i, item] of $input.all().entries()) {
  const src = srcs[i]?.json || {}; const r = item.json;
  const u = r.usage || {}; const inTok = u.input_tokens || 0, cached = u.input_tokens_details?.cached_tokens || 0, outTok = u.output_tokens || 0;
  const cost = ((inTok - cached) * cfg.PRICE_IN + cached * cfg.PRICE_CACHED + outTok * cfg.PRICE_OUT) / 1e6;
  let events = [];
  try { const txt = (r.output || []).flatMap(o => o.content || []).find(c => c.type === 'output_text')?.text || r.output_text; events = JSON.parse(txt).events || []; }
  catch (e) { out.push({ json: { kind: 'error', stage: 'extract', source_id: src.id, message: 'Nie udało się sparsować odpowiedzi Groka: ' + (r.error?.message || e.message), run_id: run.run_id } }); continue; }
  out.push({ json: { kind: 'usage', run_id: run.run_id, model: cfg.XAI_MODEL, purpose: 'extract', input_tokens: inTok, cached_tokens: cached, output_tokens: outTok, cost_usd: cost, source_id: src.id, new_hash: src.new_hash, etag_new: src.etag_new } });
  for (const e of events) {
    e.official_url = e.official_url || src.url;
    const fp = fingerprint(e);
    out.push({ json: { kind: 'event', run_id: run.run_id, source_id: src.id, source_url: e.official_url, is_official: !!src.is_official, fingerprint: fp.hash, event: e, page_text: src.text } });
  }
}
return out;
""", 1980, 200)
link("Grok: ekstrakcja wydarzeń", "Parsuj + odcisk + kategoria + koszt")
pg("Zapisz zużycie API + stan źródła", "insert into api_usage (run_id, provider, model, purpose, input_tokens, cached_tokens, output_tokens, cost_usd)\nselect '{{ $json.run_id }}', 'xai', '{{ $json.model }}', 'extract', {{ $json.input_tokens || 0 }}, {{ $json.cached_tokens || 0 }}, {{ $json.output_tokens || 0 }}, {{ $json.cost_usd || 0 }}\nwhere '{{ $json.kind }}' = 'usage';\nupdate sources set last_fetched_at = now(), last_status = 200, consecutive_failures = 0, content_hash = coalesce(nullif('{{ $json.new_hash }}',''), content_hash) where id = '{{ $json.source_id }}' and '{{ $json.kind }}' = 'usage';", 2200, 60)
link("Parsuj + odcisk + kategoria + koszt", "Zapisz zużycie API + stan źródła")
node("Tylko wydarzenia", "n8n-nodes-base.filter", 2.2, {"conditions": {"options": {"caseSensitive": True, "typeValidation": "loose"}, "conditions": [{"leftValue": "={{ $json.kind }}", "rightValue": "event", "operator": {"type": "string", "operation": "equals"}}], "combinator": "and"}, "options": {}}, 2200, 220)
link("Parsuj + odcisk + kategoria + koszt", "Tylko wydarzenia")
pg("Podobne wydarzenia w bazie (±1 dzień)", "select coalesce(json_agg(t), '[]'::json) as similar from (\n  select e.id, e.title, e.start_date::text, e.town, e.venue, e.status, e.fingerprint from events e\n  where e.fingerprint = '{{ $json.fingerprint }}'\n     or (e.start_date between ('{{ $json.event.start_date }}'::date - 1) and ('{{ $json.event.start_date }}'::date + 1)\n         and extensions.similarity(e.town_norm, kr_normalize($${{ $json.event.town || '' }}$$)) > 0.6)\n  limit 30) t;", 2420, 220, alwaysOutputData=True)
link("Tylko wydarzenia", "Podobne wydarzenia w bazie (±1 dzień)")
code("Antyduplikacja + weryfikacja", LIB + r"""
const evs = $('Tylko wydarzenia').all(); const out = [];
for (const [i, item] of $input.all().entries()) {
  const ev = evs[i].json; const e = ev.event; const similar = item.json.similar || [];
  const dup = findDuplicate(e, similar);
  const obs = [{ is_official: ev.is_official, source_url: ev.source_url, extracted: { start_date: e.start_date, start_time: e.start_time, town: e.town } }];
  const v = verifyEvent(e, obs, { [ev.source_url]: ev.page_text || '' });
  out.push({ json: { ...ev, page_text: undefined, dedupe: dup, verification: v, final: v.fields } });
}
return out;
""", 2640, 220)
link("Podobne wydarzenia w bazie (±1 dzień)", "Antyduplikacja + weryfikacja")
pg("Zapisz wydarzenie (upsert) + źródło", """with ev as (
  insert into events (fingerprint, title, event_type, category, start_date, start_time, end_date, town, venue, tickets_info, price_text, organizer, official_url, event_status_src, status, verification, confidence, reject_reason)
  values ('{{ $json.fingerprint }}', $${{ $json.final.title }}$$, $${{ $json.final.event_type || '' }}$$, '{{ $json.final.category || 'inne' }}', '{{ $json.final.start_date }}',
          nullif('{{ $json.final.start_time || '' }}','')::time, nullif('{{ $json.final.end_date || '' }}','')::date, $${{ $json.final.town || '?' }}$$, $${{ $json.final.venue || '' }}$$,
          $${{ $json.final.tickets_info }}$$, nullif($${{ $json.final.price_text || '' }}$$,''), nullif($${{ $json.final.organizer || '' }}$$,''), '{{ $json.final.official_url }}', '{{ $json.final.event_status_src || 'scheduled' }}',
          (case when '{{ $json.dedupe.action }}' in ('duplicate','merge') then 'candidate' when '{{ $json.dedupe.action }}' = 'review' then 'needs_review' else '{{ $json.verification.status }}' end)::event_status,
          $${{ JSON.stringify($json.verification) }}$$::jsonb, {{ $json.verification.confidence }}, nullif($${{ $json.verification.reasons.filter(r => r.startsWith('ODRZUCONE')).join('; ') }}$$,''))
  on conflict (fingerprint) do update set last_seen_at = now()
  returning id)
insert into event_sources (event_id, source_id, source_url, extracted, is_official)
select coalesce(nullif('{{ $json.dedupe.matchId || '' }}','')::uuid, (select id from ev)), '{{ $json.source_id }}', '{{ $json.source_url }}', $${{ JSON.stringify($json.event) }}$$::jsonb, {{ $json.is_official }}
on conflict (event_id, source_url) do update set seen_at = now()
returning event_id;""", 2860, 220, onError="continueRegularOutput")
link("Antyduplikacja + weryfikacja", "Zapisz wydarzenie (upsert) + źródło")
link("Zapisz wydarzenie (upsert) + źródło", "Pętla po źródłach (po 5)")
link("Czy treść się zmieniła?", "Pętla po źródłach (po 5)", out=1)
link("Zapisz zużycie API + stan źródła", "Pętla po źródłach (po 5)")

# --- po pętli: kolejka publikacji ---
pg("Kolejka: nowe zweryfikowane + przypomnienia na dziś", "select q.*, 'main' as kind from v_publish_queue q\nunion all\nselect r.*, 'reminder' as kind from v_reminders_due r;", 1100, 640)
link("Pętla po źródłach (po 5)", "Kolejka: nowe zweryfikowane + przypomnienia na dziś", out=0)
code("Różnorodność + limit dzienny", LIB + r"""
const cfg = $('Konfiguracja').first().json; const all = $input.all().map(i => i.json).filter(e => e.id);
const reminders = all.filter(e => e.kind === 'reminder');
const { picked, deferred } = pickForToday(all.filter(e => e.kind === 'main'), { maxTotal: Math.max(0, cfg.MAX_POSTS_PER_DAY - reminders.length), maxPerCategory: cfg.MAX_PER_CATEGORY });
return [...reminders, ...picked].map(e => ({ json: { ...e, deferred } }));
""", 1320, 640)
link("Kolejka: nowe zweryfikowane + przypomnienia na dziś", "Różnorodność + limit dzienny")
node("Grok: tytuł + opis posta", "n8n-nodes-base.httpRequest", 4.2, {"method": "POST", "url": "https://api.x.ai/v1/responses", "authentication": "genericCredentialType", "genericAuthType": "httpHeaderAuth",
    "sendBody": True, "specifyBody": "json", "jsonBody": "={{ JSON.stringify({ model: $('Konfiguracja').first().json.XAI_MODEL, store: false, temperature: 0.4, input: [ { role: 'system', content: " + json.dumps(SYS_COPY, ensure_ascii=False) + " }, { role: 'user', content: JSON.stringify({ title: $json.title, event_type: $json.event_type, category: $json.category, town: $json.town, venue: $json.venue, organizer: $json.organizer, kind: $json.kind }) } ], text: { format: { type: 'json_schema', name: 'copy', strict: true, schema: { type: 'object', additionalProperties: false, required: ['title','description'], properties: { title: { type: 'string' }, description: { type: 'string' } } } } } }) }}",
    "options": {"timeout": 60000}}, 1540, 640, credentials=XAI, onError="continueRegularOutput")
link("Różnorodność + limit dzienny", "Grok: tytuł + opis posta")
code("Złóż post + walidacja", LIB + r"""
const evs = $('Różnorodność + limit dzienny').all(); const out = [];
for (const [i, item] of $input.all().entries()) {
  const e = evs[i].json; let copy = null, message = null, error = null;
  try { const txt = (item.json.output || []).flatMap(o => o.content || []).find(c => c.type === 'output_text')?.text; copy = JSON.parse(txt); message = composePost(e, copy, e.kind); }
  catch (err) { error = err.message; }
  out.push({ json: { ...e, copy, message, compose_error: error, usage: item.json.usage || null } });
}
return out;
""", 1760, 640)
link("Grok: tytuł + opis posta", "Złóż post + walidacja")
node("Generuj baner (SVG + Sharp)", "n8n-nodes-base.executeCommand", 1, {"command": "=cd {{ $('Konfiguracja').first().json.APP_DIR }} && BANNER_THEME={{ $('Konfiguracja').first().json.BANNER_THEME }} node banner/generate-banner.js --event '{{ JSON.stringify({ category: $json.category, title: ($json.title || '').replace(/'/g, ' ') }) }}' --out {{ $('Konfiguracja').first().json.BANNER_DIR }}/{{ $json.id }}-{{ $json.kind }}.png"}, 1980, 640, onError="continueRegularOutput",
     notes="Wymaga n8n self-hosted (Execute Command). Na n8n Cloud zastąp wywołaniem małej usługi HTTP z tym samym skryptem.")
link("Złóż post + walidacja", "Generuj baner (SVG + Sharp)")
code("Kontrola kompletności przed publikacją", r"""
const posts = $('Złóż post + walidacja').all(); const out = [];
for (const [i, item] of $input.all().entries()) {
  const p = posts[i].json; let banner = null; const problems = [];
  try { banner = JSON.parse(item.json.stdout); } catch (e) { problems.push('generator banera nie zwrócił JSON: ' + (item.json.stderr || e.message)); }
  if (banner && !banner.ok) problems.push('baner: ' + banner.error);
  if (banner && banner.placeholder) problems.push('użyto symbolu PLACEHOLDER – blokada');
  if (!p.message) problems.push('treść: ' + p.compose_error);
  for (const k of ['title', 'start_date', 'town', 'official_url']) if (!p[k]) problems.push('brak pola ' + k);
  out.push({ json: { ...p, banner, ready: problems.length === 0, problems } });
}
return out;
""", 2200, 640)
link("Generuj baner (SVG + Sharp)", "Kontrola kompletności przed publikacją")
pg("Zapisz szkic publikacji", "insert into publications (event_id, kind, status, message, symbol_file, banner_path, banner_sha256, fb_page_id, run_id, last_error)\nvalues ('{{ $json.id }}', '{{ $json.kind }}', '{{ $json.ready ? 'queued' : 'failed' }}', $${{ $json.message || '' }}$$, '{{ $json.banner?.symbol || '' }}', '{{ $json.banner?.file || '' }}', '{{ $json.banner?.check?.sha256 || '' }}', '{{ $('Konfiguracja').first().json.FB_PAGE_ID }}', '{{ $('Start przebiegu + oznacz przeszłe').first().json.run_id }}', nullif($${{ ($json.problems || []).join('; ') }}$$,''))\non conflict (event_id, kind) do update set message = excluded.message, banner_path = excluded.banner_path, status = case when publications.status = 'published' then publications.status else excluded.status end\nreturning id, event_id, kind, status;", 2420, 640)
link("Kontrola kompletności przed publikacją", "Zapisz szkic publikacji")
node("Tylko gotowe i DRY_RUN=false", "n8n-nodes-base.filter", 2.2, {"conditions": {"options": {"caseSensitive": True, "typeValidation": "loose"}, "conditions": [
    {"leftValue": "={{ $('Kontrola kompletności przed publikacją').item.json.ready }}", "rightValue": True, "operator": {"type": "boolean", "operation": "true", "singleValue": True}},
    {"leftValue": "={{ $('Konfiguracja').first().json.DRY_RUN }}", "rightValue": False, "operator": {"type": "boolean", "operation": "false", "singleValue": True}}], "combinator": "and"}, "options": {}}, 2640, 640)
link("Zapisz szkic publikacji", "Tylko gotowe i DRY_RUN=false")
node("Wczytaj PNG banera", "n8n-nodes-base.readWriteFile", 1, {"operation": "read", "fileSelector": "={{ $('Kontrola kompletności przed publikacją').item.json.banner.file }}", "options": {"dataPropertyName": "banner"}}, 2860, 640, disabled=True)
link("Tylko gotowe i DRY_RUN=false", "Wczytaj PNG banera")
node("PUBLIKACJA: Meta Graph /{page-id}/photos (WYŁĄCZONE)", "n8n-nodes-base.httpRequest", 4.2, {"method": "POST", "url": "=https://graph.facebook.com/{{ $('Konfiguracja').first().json.GRAPH_VERSION }}/{{ $('Konfiguracja').first().json.FB_PAGE_ID }}/photos",
    "authentication": "predefinedCredentialType", "nodeCredentialType": "facebookGraphApi", "sendBody": True, "contentType": "multipart-form-data",
    "bodyParameters": {"parameters": [{"parameterType": "formBinaryData", "name": "source", "inputDataFieldName": "banner"}, {"name": "caption", "value": "={{ $('Kontrola kompletności przed publikacją').item.json.message }}"}, {"name": "published", "value": "true"}]}, "options": {"timeout": 60000}},
    3080, 640, credentials=META, disabled=True, onError="continueRegularOutput",
    notes="ETAP 1: węzeł WYŁĄCZONY. Włączyć dopiero po akceptacji administratora, ustawieniu FB_PAGE_ID i DRY_RUN=false. Nigdy nie tworzy Facebook Events.")
link("Wczytaj PNG banera", "PUBLIKACJA: Meta Graph /{page-id}/photos (WYŁĄCZONE)")
pg("Zapisz ID posta FB (WYŁĄCZONE)", "update publications set status = case when '{{ $json.post_id || '' }}' <> '' then 'published' else 'failed' end, fb_post_id = nullif('{{ $json.post_id || '' }}',''), fb_permalink = case when '{{ $json.post_id || '' }}' <> '' then 'https://www.facebook.com/{{ $json.post_id }}' end,\n  published_at = case when '{{ $json.post_id || '' }}' <> '' then now() end, attempts = attempts + 1, last_error = nullif($${{ $json.error ? JSON.stringify($json.error) : '' }}$$,'')\nwhere id = {{ $('Zapisz szkic publikacji').item.json.id }};\nupdate events set status = (case when '{{ $('Zapisz szkic publikacji').item.json.kind }}' = 'main' then 'published' else 'reminded' end)::event_status,\n  main_published_at = case when '{{ $('Zapisz szkic publikacji').item.json.kind }}' = 'main' then now() else main_published_at end,\n  reminder_published_at = case when '{{ $('Zapisz szkic publikacji').item.json.kind }}' = 'reminder' then now() else reminder_published_at end\nwhere id = '{{ $('Zapisz szkic publikacji').item.json.event_id }}' and '{{ $json.post_id || '' }}' <> '';", 3300, 640, disabled=True)
link("PUBLIKACJA: Meta Graph /{page-id}/photos (WYŁĄCZONE)", "Zapisz ID posta FB (WYŁĄCZONE)")

pg("Raport dzienny (SQL)", """with r as (select id, started_at from runs where id = '{{ $('Start przebiegu + oznacz przeszłe').first().json.run_id }}')
update runs set finished_at = now(),
  events_found    = (select count(*) from event_sources es join r on es.seen_at >= r.started_at),
  events_verified = (select count(*) from events e, r where e.created_at >= r.started_at and e.status = 'verified'),
  events_rejected = (select count(*) from events e, r where e.created_at >= r.started_at and e.status = 'rejected'),
  duplicates      = (select count(*) from event_sources es, r where es.seen_at >= r.started_at) - (select count(*) from events e, r where e.created_at >= r.started_at),
  posts_prepared  = (select count(*) from publications p where p.run_id = runs.id and p.status in ('queued','published')),
  posts_published = (select count(*) from publications p where p.run_id = runs.id and p.status = 'published'),
  search_errors   = (select count(*) from errors x where x.run_id = runs.id and x.stage in ('fetch','extract')),
  publish_errors  = (select count(*) from publications p where p.run_id = runs.id and p.status = 'failed'),
  tokens_input    = (select coalesce(sum(input_tokens),0) from api_usage u where u.run_id = runs.id),
  tokens_cached   = (select coalesce(sum(cached_tokens),0) from api_usage u where u.run_id = runs.id),
  tokens_output   = (select coalesce(sum(output_tokens),0) from api_usage u where u.run_id = runs.id),
  cost_usd        = (select coalesce(sum(cost_usd),0) from api_usage u where u.run_id = runs.id),
  status = 'ok'
from r where runs.id = r.id
returning runs.*;""", 2640, 860, executeOnce=True)
link("Zapisz szkic publikacji", "Raport dzienny (SQL)")
code("Treść raportu", r"""
const r = $input.first().json; const cfg = $('Konfiguracja').first().json;
const txt = `KASZUBSKI RADAR – raport ${new Date(r.started_at).toLocaleDateString('pl-PL', { timeZone: 'Europe/Warsaw' })}${cfg.DRY_RUN ? ' (TRYB TESTOWY – bez publikacji)' : ''}
Znalezione wydarzenia: ${r.events_found}
Zweryfikowane: ${r.events_verified}
Odrzucone: ${r.events_rejected}
Duplikaty: ${r.duplicates}
Przygotowane posty: ${r.posts_prepared}
Opublikowane posty: ${r.posts_published}
Błędy wyszukiwania: ${r.search_errors}
Błędy publikacji: ${r.publish_errors}
Tokeny: wejście ${r.tokens_input} (cache ${r.tokens_cached}), wyjście ${r.tokens_output}
Koszt API: ${Number(r.cost_usd).toFixed(4)} USD`;
return [{ json: { run_id: r.id, report_text: txt } }];
""", 2860, 860)
link("Raport dzienny (SQL)", "Treść raportu")
pg("Zapisz raport", "update runs set report_text = $${{ $json.report_text }}$$ where id = '{{ $json.run_id }}';", 3080, 860)
link("Treść raportu", "Zapisz raport")

wf = {"name": "Kaszubski Radar – dzienny przebieg (ETAP 1, bez publikacji)", "nodes": nodes, "connections": conns, "active": False,
      "settings": {"executionOrder": "v1", "timezone": "Europe/Warsaw", "saveManualExecutions": True, "errorWorkflow": ""},
      "meta": {"templateCredsSetupCompleted": False}, "pinData": {}, "tags": []}
(root/'n8n'/'kaszubski-radar-workflow.json').write_text(json.dumps(wf, ensure_ascii=False, indent=2), encoding='utf-8')
print(len(nodes), 'węzłów')
