-- =====================================================================
-- KASZUBSKI RADAR – schemat bazy Supabase (PostgreSQL 15+)
-- Etap 1 – projekt. NIE uruchomiono na żadnym projekcie Supabase.
-- Uruchom w: Supabase Dashboard → SQL Editor (jako właściciel projektu).
-- =====================================================================

-- Supabase trzyma rozszerzenia w schemacie "extensions" – odwołujemy się do nich jawnie,
-- żeby kolumny generowane działały niezależnie od search_path (PostgREST, n8n, SQL Editor).
create schema if not exists extensions;
create extension if not exists pg_trgm  with schema extensions;   -- fuzzy matching nazw (similarity)
create extension if not exists unaccent with schema extensions;   -- normalizacja polskich znaków
create extension if not exists pgcrypto with schema extensions;   -- digest()

-- ---------- Typy wyliczeniowe ----------
do $$ begin
  create type event_status as enum (
    'candidate',      -- znalezione, jeszcze nie zweryfikowane
    'verified',       -- zweryfikowane, gotowe do publikacji
    'needs_review',   -- sprzeczne źródła / brak danych – czeka na wyjaśnienie
    'rejected',       -- odrzucone (przeszłe, odwołane, niepotwierdzone, spoza województwa)
    'published',      -- opublikowany post główny
    'reminded',       -- opublikowane przypomnienie (2 dni przed)
    'cancelled',      -- organizator odwołał po publikacji
    'past'            -- wydarzenie się odbyło
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type publication_kind as enum ('main', 'reminder');
exception when duplicate_object then null; end $$;

do $$ begin
  create type publication_status as enum ('draft','queued','publishing','published','failed','skipped','deleted');
exception when duplicate_object then null; end $$;

do $$ begin
  create type event_category as enum (
    'muzyka','literatura','sztuka','warsztaty','nauka','festyny',
    'sport','rodzina','kaszuby','kulinaria','inne'
  );
exception when duplicate_object then null; end $$;

-- ---------- Funkcja normalizacji tekstu (do fingerprintu) ----------
create or replace function kr_normalize(txt text)
returns text language sql immutable parallel safe
set search_path = '' as $$
  select trim(regexp_replace(
           regexp_replace(lower(extensions.unaccent('extensions.unaccent'::regdictionary, replace(replace(coalesce(txt,''),'ł','l'),'Ł','L'))), '[^a-z0-9 ]+', ' ', 'g'),
           '\s+', ' ', 'g'))
$$;

-- ---------- Źródła ----------
create table if not exists sources (
  id              text primary key,                 -- np. SRC-027
  name            text not null,
  subregion       text not null,                    -- Trójmiasto, Kaszuby, Kociewie, Żuławy, Powiśle, ...
  source_type     text not null,                    -- samorząd, muzeum, teatr, portal, bilety, ...
  categories      text[] not null default '{}',
  url             text not null unique,
  rss_url         text,
  ical_url        text,
  fetch_method    text not null default 'html',     -- rss | ical | wp_json | html | grok_search
  is_official     boolean not null default true,    -- oficjalne źródło organizatora/instytucji
  trust_level     smallint not null default 2 check (trust_level between 1 and 3), -- 1 = najwyższe
  priority        smallint not null default 2,
  active          boolean not null default true,
  last_fetched_at timestamptz,
  last_status     int,
  last_error      text,
  consecutive_failures int not null default 0,
  etag            text,                             -- do warunkowego GET (oszczędność)
  last_modified   text,
  content_hash    text,                             -- hash ostatniej treści – pomijamy Groka, gdy bez zmian
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ---------- Wydarzenia ----------
create table if not exists events (
  id               uuid primary key default gen_random_uuid(),
  fingerprint      text not null,                   -- sha256(norm(nazwa)|data|norm(miejscowość)|norm(miejsce))
  title            text not null,
  title_norm       text generated always as (kr_normalize(title)) stored,
  event_type       text,                            -- rodzaj (koncert, spektakl, bieg…)
  category         event_category not null default 'inne',
  start_date       date not null,
  start_time       time,                            -- NULL = brak godziny (NIE zgadujemy)
  end_date         date,
  town             text not null,
  town_norm        text generated always as (kr_normalize(town)) stored,
  venue            text,                            -- dokładne miejsce
  subregion        text,
  tickets_info     text not null default 'Informacja o biletach u organizatora',
  price_text       text,                            -- tylko jeśli podana w źródle
  organizer        text,
  official_url     text,                            -- link do oficjalnego źródła (do posta)
  event_status_src text default 'scheduled',        -- status wg organizatora: scheduled | cancelled | postponed | sold_out
  status           event_status not null default 'candidate',
  verification     jsonb not null default '{}'::jsonb, -- wynik weryfikacji (pola, zgodność źródeł, powody)
  confidence       numeric(3,2),                    -- 0..1 z weryfikacji
  importance       smallint not null default 2 check (importance between 1 and 3), -- 1 = ważne → wcześniejsza publikacja
  reject_reason    text,
  first_seen_at    timestamptz not null default now(),
  last_seen_at     timestamptz not null default now(),
  main_published_at     timestamptz,
  reminder_due_date     date generated always as (start_date - 2) stored,  -- przypomnienie 2 dni przed
  reminder_published_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint events_fingerprint_uq unique (fingerprint),
  constraint events_dates_chk check (end_date is null or end_date >= start_date)
);

create index if not exists events_start_date_idx  on events (start_date);
create index if not exists events_status_idx      on events (status);
create index if not exists events_reminder_idx    on events (reminder_due_date) where reminder_published_at is null and status = 'published';
create index if not exists events_title_trgm_idx  on events using gin (title_norm extensions.gin_trgm_ops);
create index if not exists events_town_date_idx   on events (town_norm, start_date);

-- ---------- Obserwacje wydarzenia w źródłach (wielu źródłom = 1 wydarzenie) ----------
create table if not exists event_sources (
  id            bigint generated always as identity primary key,
  event_id      uuid not null references events(id) on delete cascade,
  source_id     text references sources(id) on delete set null,
  source_url    text not null,                      -- konkretna podstrona wydarzenia
  extracted     jsonb not null,                     -- surowe pola z ekstrakcji Groka
  is_official   boolean not null default false,
  seen_at       timestamptz not null default now(),
  unique (event_id, source_url)
);
create index if not exists event_sources_event_idx on event_sources (event_id);

-- ---------- Publikacje (posty FB) ----------
create table if not exists publications (
  id              bigint generated always as identity primary key,
  event_id        uuid not null references events(id) on delete cascade,
  kind            publication_kind not null,
  status          publication_status not null default 'draft',
  message         text not null,                    -- treść posta
  hashtags        text[] not null default '{kaszubskiradar}',
  symbol_file     text not null,                    -- np. 09-kaszuby.png
  banner_path     text,                             -- ścieżka/URL PNG (Supabase Storage)
  banner_sha256   text,
  fb_page_id      text,
  fb_post_id      text,                             -- id zwrócone przez Graph API
  fb_permalink    text,
  scheduled_for   timestamptz,
  published_at    timestamptz,
  attempts        smallint not null default 0,
  last_error      text,
  run_id          uuid,
  created_at      timestamptz not null default now(),
  -- jedna publikacja główna i jedno przypomnienie na wydarzenie:
  constraint publications_event_kind_uq unique (event_id, kind)
);
create index if not exists publications_status_idx on publications (status);
create index if not exists publications_published_idx on publications (published_at desc);

-- ---------- Przebiegi dzienne + raport ----------
create table if not exists runs (
  id                 uuid primary key default gen_random_uuid(),
  started_at         timestamptz not null default now(),
  finished_at        timestamptz,
  trigger            text not null default 'cron',  -- cron | manual
  dry_run            boolean not null default true, -- etap 1: zawsze true
  sources_checked    int default 0,
  events_found       int default 0,
  events_verified    int default 0,
  events_rejected    int default 0,
  duplicates         int default 0,
  posts_prepared     int default 0,
  posts_published    int default 0,
  search_errors      int default 0,
  publish_errors     int default 0,
  tokens_input       bigint default 0,
  tokens_cached      bigint default 0,
  tokens_output      bigint default 0,
  tool_calls_web     int default 0,
  tool_calls_x       int default 0,
  cost_usd           numeric(10,4) default 0,
  report_text        text,
  status             text not null default 'running' -- running | ok | partial | failed
);

-- ---------- Błędy ----------
create table if not exists errors (
  id          bigint generated always as identity primary key,
  run_id      uuid references runs(id) on delete cascade,
  stage       text not null,        -- fetch | extract | verify | dedupe | banner | compose | publish | report
  source_id   text references sources(id) on delete set null,
  event_id    uuid references events(id) on delete set null,
  message     text not null,
  details     jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists errors_run_idx on errors (run_id);

-- ---------- Zużycie API (na wywołanie) ----------
create table if not exists api_usage (
  id            bigint generated always as identity primary key,
  run_id        uuid references runs(id) on delete cascade,
  provider      text not null,      -- xai | meta
  model         text,
  purpose       text,               -- extract | verify | compose | search
  input_tokens  int default 0,
  cached_tokens int default 0,
  output_tokens int default 0,
  reasoning_tokens int default 0,
  web_search_calls int default 0,
  x_search_items   int default 0,
  cost_usd      numeric(10,6) default 0,
  created_at    timestamptz not null default now()
);

-- ---------- Trigger updated_at ----------
create or replace function kr_touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists events_touch on events;
create trigger events_touch before update on events for each row execute function kr_touch();
drop trigger if exists sources_touch on sources;
create trigger sources_touch before update on sources for each row execute function kr_touch();

-- ---------- Widoki pomocnicze ----------
-- Kolejka publikacji głównych: zweryfikowane, przyszłe, bez posta
create or replace view v_publish_queue as
select e.* from events e
where e.status = 'verified'
  and e.start_date >= (now() at time zone 'Europe/Warsaw')::date
  and not exists (select 1 from publications p where p.event_id = e.id and p.kind = 'main' and p.status in ('published','publishing','queued'))
order by e.importance, e.start_date;

-- Przypomnienia na dziś (2 dni przed wydarzeniem)
create or replace view v_reminders_due as
select e.* from events e
where e.status = 'published'
  and e.reminder_published_at is null
  and e.reminder_due_date = (now() at time zone 'Europe/Warsaw')::date
  and e.event_status_src = 'scheduled'
  -- nie przypominamy, jeśli post główny wyszedł mniej niż 3 dni temu (unikamy spamu)
  and e.main_published_at < now() - interval '3 days';

-- Kandydaci na duplikat (fuzzy) – użyj w kroku antyduplikacji
create or replace function kr_find_similar(p_title text, p_town text, p_date date, p_threshold real default 0.55)
returns table (id uuid, title text, start_date date, town text, sim real)
language sql stable as $$
  select e.id, e.title, e.start_date, e.town, extensions.similarity(e.title_norm, kr_normalize(p_title)) as sim
  from events e
  where e.start_date between p_date - 1 and p_date + 1
    and (e.town_norm = kr_normalize(p_town) or extensions.similarity(e.town_norm, kr_normalize(p_town)) > 0.6)
    and extensions.similarity(e.title_norm, kr_normalize(p_title)) >= p_threshold
  order by sim desc
  limit 5
$$;

-- Oznacz przeszłe wydarzenia (uruchamiane na początku każdego przebiegu)
create or replace function kr_mark_past() returns int language sql as $$
  with u as (
    update events set status = 'past'
    where status in ('candidate','verified','needs_review','published','reminded')
      and coalesce(end_date, start_date) < (now() at time zone 'Europe/Warsaw')::date
    returning 1)
  select count(*)::int from u
$$;

-- ---------- RLS ----------
-- Dostęp ma wyłącznie backend (n8n) przez klucz service_role, który omija RLS.
-- Włączamy RLS bez polityk => klucze anon/authenticated nie widzą nic.
alter table sources       enable row level security;
alter table events        enable row level security;
alter table event_sources enable row level security;
alter table publications  enable row level security;
alter table runs          enable row level security;
alter table errors        enable row level security;
alter table api_usage     enable row level security;
-- (Opcjonalnie później: publiczny widok read-only na stronę www – osobna polityka SELECT.)
