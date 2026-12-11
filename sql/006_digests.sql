-- 006: przeglądy (karuzela „Weekend na Kaszubach”, „Kalendarz miesiąca”) – rejestr i idempotencja.
-- Jeden wiersz na okres: UNIQUE (kind, period_key) = ten sam weekend / miesiąc nigdy nie wyjdzie dwa razy,
-- nawet gdy workflow zostanie uruchomiony wielokrotnie (wiersz „publishing” zakłada tylko jeden przebieg).
--   weekend: period_key = data piątku (YYYY-MM-DD)     month: period_key = YYYY-MM
-- Przegląd liczy się jako 1 post do minimum dziennego (MIN_POSTS_PER_DAY, od 11.12.2026: 12); górnego limitu postów nie ma.
create table if not exists digests (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in ('weekend', 'month')),
  period_key    text not null,
  period_from   date not null,
  period_to     date not null,
  status        text not null default 'publishing' check (status in ('publishing', 'published', 'failed')),
  message       text,
  event_ids     uuid[] not null default '{}',
  item_count    int not null default 0,
  slides        int,
  fb_post_id    text,
  fb_permalink  text,
  fb_photo_ids  text[],
  pinned        boolean,                 -- tylko kalendarz: czy Graph przypiął post
  pin_note      text,                    -- wynik próby przypięcia (kod błędu Graph, jeśli odmówił)
  attempts      smallint not null default 0,
  last_error    text,
  run_id        uuid,
  created_at    timestamptz not null default now(),
  published_at  timestamptz,
  constraint digests_kind_period_uq unique (kind, period_key)
);
create index if not exists digests_created_idx on digests (created_at desc);
alter table digests enable row level security;
grant all privileges on digests to service_role;
grant all privileges on all sequences in schema public to service_role;
notify pgrst, 'reload schema';
