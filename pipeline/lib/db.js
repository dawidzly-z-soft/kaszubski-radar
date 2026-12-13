'use strict';
/**
 * Warstwa danych. SupabaseDb = Supabase REST (PostgREST) przez @supabase/supabase-js z kluczem service_role.
 * MemoryDb = tryb --no-db (lokalny test): źródła z sources/zrodla_pomorskie.json, reszta w pamięci.
 * Obie klasy mają ten sam interfejs. Nazwy kolumn = sql/001_schema.sql.
 */
const fs = require('fs');
const crypto = require('crypto');

const EVENT_COLS = 'id,fingerprint,title,event_type,category,start_date,start_time,end_date,town,venue,subregion,tickets_info,price_text,organizer,official_url,event_status_src,status,verification,confidence,importance,main_published_at,reminder_due_date,reminder_published_at,kashubian_score,early_reminder_published_at,kashubian_reason';

function todayWarsaw() { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date()); }
function shiftDate(iso, days) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }

class SupabaseDb {
  constructor(cfg) {
    const { createClient } = require('@supabase/supabase-js');
    if (!cfg.supabaseUrl || !cfg.supabaseKey) throw new Error('Brak SUPABASE_URL lub SUPABASE_SERVICE_KEY');
    this.sb = createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
    this.kind = 'supabase';
  }
  async q(p, what) { const { data, error } = await p; if (error) throw new Error(`Supabase (${what}): ${error.message}${error.details ? ' – ' + error.details : ''}`); return data; }

  async startRun(row) { return (await this.q(this.sb.from('runs').insert(row).select('id,started_at').single(), 'runs.insert')); }
  async finishRun(id, patch) { await this.q(this.sb.from('runs').update(patch).eq('id', id), 'runs.update'); }
  async markPast() { return await this.q(this.sb.rpc('kr_mark_past'), 'kr_mark_past'); }

  async listSources({ limit, ids, kashubianShare = 0.5, kashubianRecheckHours = 20 }) {
    const cols = 'id,name,subregion,source_type,url,rss_url,fetch_method,is_official,trust_level,priority,etag,last_modified,content_hash,consecutive_failures,kashubian,last_fetched_at';
    const base = () => this.sb.from('sources').select(cols).eq('active', true).neq('fetch_method', 'grok_search').lt('consecutive_failures', 5)
      .order('last_fetched_at', { ascending: true, nullsFirst: true }).order('priority', { ascending: true }); // rotacja: najdawniej sprawdzane najpierw
    if (ids && ids.length) return await this.q(base().in('id', ids), 'sources.select');
    // 1) źródła kaszubskie – sprawdzane co ~dzień (do kashubianShare dziennego limitu), 2) reszta – zwykła rotacja
    const cutoff = new Date(Date.now() - kashubianRecheckHours * 3600e3).toISOString();
    const kLimit = Math.ceil((limit || 30) * kashubianShare);
    const kas = await this.q(base().eq('kashubian', true).or(`last_fetched_at.is.null,last_fetched_at.lt.${cutoff}`).limit(kLimit), 'sources.kashubian');
    const rest = limit ? Math.max(0, limit - kas.length) : null;
    let q = base().eq('kashubian', false); if (rest !== null) q = q.limit(rest);
    const other = rest === 0 ? [] : await this.q(q, 'sources.select');
    return [...kas, ...other];
  }
  async listAllSourcesLite() { return await this.q(this.sb.from('sources').select('id,url,is_official,subregion').eq('active', true), 'sources.lite'); }
  async updateSource(id, patch) { await this.q(this.sb.from('sources').update(patch).eq('id', id), 'sources.update'); }

  async findCandidates(startDate) {
    return await this.q(this.sb.from('events').select(EVENT_COLS).gte('start_date', shiftDate(startDate, -1)).lte('start_date', shiftDate(startDate, 1)), 'events.window');
  }
  async insertEvent(row) {
    const { data, error } = await this.sb.from('events').insert(row).select(EVENT_COLS).single();
    if (error && error.code === '23505') { // unikalny odcisk – równoległy duplikat
      return await this.q(this.sb.from('events').select(EVENT_COLS).eq('fingerprint', row.fingerprint).single(), 'events.byFingerprint');
    }
    if (error) throw new Error('Supabase (events.insert): ' + error.message);
    return data;
  }
  async updateEvent(id, patch) { await this.q(this.sb.from('events').update(patch).eq('id', id), 'events.update'); }
  async upsertEventSource(row) { await this.q(this.sb.from('event_sources').upsert(row, { onConflict: 'event_id,source_url' }), 'event_sources.upsert'); }
  async listEventSources(eventId) { return await this.q(this.sb.from('event_sources').select('source_id,source_url,extracted,is_official').eq('event_id', eventId), 'event_sources.select'); }

  async publishQueue(limit = 50) { return await this.q(this.sb.from('v_publish_queue').select(EVENT_COLS).order('kashubian_score', { ascending: false }).order('importance').order('start_date').limit(limit), 'v_publish_queue'); }
  /** Kandydaci na przypomnienie: bezpośrednio z tabeli events (bez widoku v_reminders_due, który pomijał dzień wydarzenia):
   *  opublikowane, w oknie [dziś, dziś+7], bez przypomnienia końcowego. Rodzaj i termin rozstrzyga src/verify.js (reminderDecision). */
  async remindersDue() {
    const t = todayWarsaw();
    return await this.q(this.sb.from('events').select(EVENT_COLS).in('status', ['published', 'reminded']).is('reminder_published_at', null)
      .gte('start_date', t).lte('start_date', shiftDate(t, 7)).order('start_date'), 'events.remindersDue');
  }
  async getPublications(eventId) { return await this.q(this.sb.from('publications').select('id,event_id,kind,status,published_at,scheduled_for,fb_post_id').eq('event_id', eventId), 'publications.select'); }
  /** Wydarzenia z już opublikowanym, kolejkującym się lub właśnie wysyłanym postem głównym (bezpiecznik duplikatów). */
  async publishedForDedupe() {
    const pubs = await this.q(this.sb.from('publications').select('event_id').eq('kind', 'main').in('status', ['published', 'queued', 'publishing']), 'publications.dedupe');
    const ids = [...new Set((pubs || []).map(r => r.event_id).filter(Boolean))];
    const out = [];
    for (let i = 0; i < ids.length; i += 100) {
      const rows = await this.q(this.sb.from('events').select(EVENT_COLS).in('id', ids.slice(i, i + 100)), 'events.publishedForDedupe');
      out.push(...rows);
    }
    return out;
  }
  async upsertPublication(row) { return await this.q(this.sb.from('publications').upsert(row, { onConflict: 'event_id,kind' }).select('id,event_id,kind,status').single(), 'publications.upsert'); }
  async publishedSince(iso) {
    const rows = await this.q(this.sb.from('publications').select('kind,status,events(category,town,kashubian_score)').eq('kind', 'main').in('status', ['published', 'queued', 'publishing']).or(`published_at.gte.${iso},scheduled_for.gte.${iso}`), 'publications.today');
    return rows.map(r => ({ category: r.events && r.events.category, town: (r.events && r.events.town) || '', kashubian_score: (r.events && r.events.kashubian_score) || 0 }));
  }
  async countPublishedSince(iso) {
    const { count, error } = await this.sb.from('publications').select('id', { count: 'exact', head: true }).in('status', ['published', 'queued']).gte('created_at', iso);
    if (error) throw new Error('Supabase (publications.count): ' + error.message); return count || 0;
  }

  // ---- przeglądy (sql/006_digests.sql) ----
  /** Wydarzenia z zakresu dat do przeglądu (filtrowanie statusu i oceny robi src/digest.js). */
  async eventsBetween(from, to) {
    const out = [];
    for (let off = 0; ; off += 1000) {
      const rows = await this.q(this.sb.from('events').select(EVENT_COLS).gte('start_date', from).lte('start_date', to).order('start_date').order('id').range(off, off + 999), 'events.between');
      out.push(...rows); if (rows.length < 1000) break;
    }
    return out;
  }
  /** true, gdy tabela digests istnieje (inaczej: migracja sql/006_digests.sql nie była uruchomiona). */
  async digestsReady() { const { error } = await this.sb.from('digests').select('id').limit(1); if (!error) return true; if (/digests|schema cache|does not exist|relation/i.test(error.message)) return false; throw new Error('Supabase (digests.ready): ' + error.message); }
  async getDigest(kind, periodKey) { const { data, error } = await this.sb.from('digests').select('*').eq('kind', kind).eq('period_key', periodKey).maybeSingle(); if (error) throw new Error('Supabase (digests.get): ' + error.message); return data; }
  /** Zajmuje okres: INSERT (UNIQUE kind+period_key). Zwraca wiersz albo null, gdy okres jest już zajęty (inny przebieg / już opublikowany). */
  async claimDigest(row) {
    const { data, error } = await this.sb.from('digests').insert({ ...row, status: 'publishing', attempts: 1 }).select('*').single();
    if (!error) return data;
    if (error.code === '23505') return null;
    throw new Error('Supabase (digests.insert): ' + error.message);
  }
  /** Ponowna próba po nieudanej (status failed → publishing); warunek w UPDATE = tylko jeden przebieg wygra. */
  async reclaimDigest(id, patch) {
    const { data, error } = await this.sb.from('digests').update({ ...patch, status: 'publishing' }).eq('id', id).eq('status', 'failed').select('*');
    if (error) throw new Error('Supabase (digests.reclaim): ' + error.message);
    return data && data[0] || null;
  }
  async updateDigest(id, patch) { await this.q(this.sb.from('digests').update(patch).eq('id', id), 'digests.update'); }
  /** Ile przeglądów dziś zajęło miejsce w limicie dobowym (published + publishing). */
  async digestsSince(iso) {
    const { count, error } = await this.sb.from('digests').select('id', { count: 'exact', head: true }).in('status', ['published', 'publishing']).gte('created_at', iso);
    if (error) { if (/digests|schema cache|does not exist|relation/i.test(error.message)) return 0; throw new Error('Supabase (digests.count): ' + error.message); } return count || 0;
  }
  async insertError(row) { await this.q(this.sb.from('errors').insert(row), 'errors.insert'); }
  async insertUsage(row) { await this.q(this.sb.from('api_usage').insert(row), 'api_usage.insert'); }
  /** Suma kosztów z api_usage od początku miesiąca (stronicowanie po 1000 wierszy; agregaty PostgREST są domyślnie wyłączone). */
  async monthSpent(fromIso) {
    let sum = 0;
    for (let off = 0; ; off += 1000) {
      const rows = await this.q(this.sb.from('api_usage').select('cost_usd').gte('created_at', fromIso).order('id').range(off, off + 999), 'api_usage.month');
      for (const r of rows) sum += Number(r.cost_usd) || 0;
      if (rows.length < 1000) break;
    }
    return sum;
  }
}

/** Źródła z katalogu JSON → kształt tabeli sources (ta sama logika co sql/002_seed_sources.py). */
function catalogToSources(file) {
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  const method = m => m.startsWith('API JSON') ? 'zkp_api' : m.startsWith('RSS') ? 'rss' : m.startsWith('iCal') ? 'ical' : m.startsWith('WordPress') ? 'wp_json' : (m.startsWith('Grok') || m.startsWith('Brak')) ? 'grok_search' : 'html';
  return rows.map(r => {
    const official = !['portal', 'bilety', 'kalendarz', 'media społecznościowe', 'media'].includes(r.typ);
    return {
      id: r.id, name: r.nazwa, subregion: r.subregion, source_type: r.typ, url: r.url, rss_url: r.rss ? r.rss.split(';')[0] : null,
      fetch_method: method(r.metoda_pobierania || ''), is_official: official, trust_level: official ? 1 : (['kalendarz', 'bilety'].includes(r.typ) ? 2 : 3),
      priority: r.priorytet, active: r.aktywne === 'tak', consecutive_failures: 0, kashubian: r.kaszubskie === 'tak',
    };
  });
}

class MemoryDb {
  constructor(cfg) { this.kind = 'memory'; this.sources = catalogToSources(cfg.sourcesFile); this.events = []; this.es = []; this.pubs = []; this.errors = []; this.usage = []; this.runs = []; }
  async startRun(row) { const r = { id: crypto.randomUUID(), started_at: new Date().toISOString(), ...row }; this.runs.push(r); return r; }
  async finishRun(id, patch) { Object.assign(this.runs.find(r => r.id === id) || {}, patch); }
  async markPast() { return 0; }
  async listSources({ limit, ids }) {
    let s = this.sources.filter(x => x.active && x.fetch_method !== 'grok_search');
    if (ids && ids.length) s = ids.map(id => s.find(x => x.id === id)).filter(Boolean);
    else s = s.sort((a, b) => (b.kashubian - a.kashubian) || (a.priority - b.priority));
    return limit ? s.slice(0, limit) : s;
  }
  async listAllSourcesLite() { return this.sources.filter(s => s.active); }
  async updateSource(id, patch) { Object.assign(this.sources.find(s => s.id === id) || {}, patch); }
  async findCandidates(d) { const a = shiftDate(d, -1), b = shiftDate(d, 1); return this.events.filter(e => e.start_date >= a && e.start_date <= b); }
  async insertEvent(row) {
    const ex = this.events.find(e => e.fingerprint === row.fingerprint); if (ex) return ex;
    const e = { id: crypto.randomUUID(), status: 'candidate', importance: 2, ...row, reminder_due_date: shiftDate(row.start_date, -2) }; this.events.push(e); return e;
  }
  async updateEvent(id, patch) { Object.assign(this.events.find(e => e.id === id) || {}, patch); }
  async upsertEventSource(row) { const i = this.es.findIndex(x => x.event_id === row.event_id && x.source_url === row.source_url); if (i >= 0) this.es[i] = row; else this.es.push(row); }
  async listEventSources(id) { return this.es.filter(x => x.event_id === id); }
  async publishQueue() {
    const t = todayWarsaw();
    return this.events.filter(e => e.status === 'verified' && e.start_date >= t && !this.pubs.some(p => p.event_id === e.id && p.kind === 'main' && ['published', 'publishing', 'queued'].includes(p.status)))
      .sort((a, b) => ((b.kashubian_score || 0) - (a.kashubian_score || 0)) || (a.importance - b.importance) || a.start_date.localeCompare(b.start_date));
  }
  async remindersDue() {
    const t = todayWarsaw(), t7 = shiftDate(t, 7);
    return this.events.filter(e => ['published', 'reminded'].includes(e.status) && !e.reminder_published_at && e.start_date >= t && e.start_date <= t7);
  }
  async getPublications(id) { return this.pubs.filter(p => p.event_id === id); }
  async publishedForDedupe() { const ids = new Set(this.pubs.filter(p => p.kind === 'main' && ['published', 'queued', 'publishing'].includes(p.status)).map(p => p.event_id)); return this.events.filter(e => ids.has(e.id)); }
  async upsertPublication(row) { const i = this.pubs.findIndex(p => p.event_id === row.event_id && p.kind === row.kind); const r = { id: i >= 0 ? this.pubs[i].id : this.pubs.length + 1, ...row }; if (i >= 0) this.pubs[i] = r; else this.pubs.push(r); return r; }
  async countPublishedSince(iso) { return this.pubs.filter(p => ['published', 'queued'].includes(p.status) && (!iso || (p.published_at && p.published_at >= iso) || (p.scheduled_for && p.scheduled_for >= iso))).length; }
  async publishedSince(iso) { return this.pubs.filter(p => p.kind === 'main' && ['published', 'queued', 'publishing'].includes(p.status) && (!iso || (p.published_at && p.published_at >= iso) || (p.scheduled_for && p.scheduled_for >= iso))).map(p => { const e = this.events.find(x => x.id === p.event_id) || {}; return { category: e.category, town: e.town || '', kashubian_score: e.kashubian_score || 0 }; }); }
  // ---- przeglądy ----
  async eventsBetween(from, to) { return this.events.filter(e => e.start_date >= from && e.start_date <= to); }
  async digestsReady() { return true; }
  async getDigest(kind, key) { return (this.digests = this.digests || []).find(d => d.kind === kind && d.period_key === key) || null; }
  async claimDigest(row) { this.digests = this.digests || []; if (this.digests.some(d => d.kind === row.kind && d.period_key === row.period_key)) return null; const d = { id: this.digests.length + 1, created_at: new Date().toISOString(), ...row, status: 'publishing', attempts: 1 }; this.digests.push(d); return d; }
  async reclaimDigest(id, patch) { const d = (this.digests || []).find(x => x.id === id); if (!d || d.status !== 'failed') return null; Object.assign(d, patch, { status: 'publishing' }); return d; }
  async updateDigest(id, patch) { Object.assign((this.digests || []).find(x => x.id === id) || {}, patch); }
  async digestsSince(iso) { return (this.digests || []).filter(d => ['published', 'publishing'].includes(d.status) && (!iso || d.created_at >= iso)).length; }
  async insertError(row) { this.errors.push(row); }
  async insertUsage(row) { this.usage.push(row); }
  async monthSpent() { return 0; }
}

function openDb(cfg) { return cfg.noDb ? new MemoryDb(cfg) : new SupabaseDb(cfg); }

module.exports = { openDb, SupabaseDb, MemoryDb, catalogToSources, todayWarsaw, shiftDate };
