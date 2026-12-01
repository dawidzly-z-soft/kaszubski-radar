-- 004: „kaszubskość” wydarzeń i źródeł (Kaszubski Radar skupia się na kulturze Kaszubów jako mniejszości etnicznej)
-- kashubian_score: 0 = brak związku, 1 = region Kaszub, ale nie kultura kaszubska, 2 = wyraźny wątek kaszubski, 3 = typowo kaszubskie
alter table events  add column if not exists kashubian_score smallint not null default 0 check (kashubian_score between 0 and 3);
alter table events  add column if not exists kashubian_reason text;
-- źródła kaszubskie (instytucje, ZKP i oddziały, muzea, media) są sprawdzane częściej
alter table sources add column if not exists kashubian boolean not null default false;
create index if not exists events_kashubian_idx on events (kashubian_score desc, start_date);

-- kolejka: najpierw kaszubskie (3 → 0), potem ważność i data
create or replace view v_publish_queue as
select e.* from events e
where e.status = 'verified'
  and e.start_date >= (now() at time zone 'Europe/Warsaw')::date
  and not exists (select 1 from publications p where p.event_id = e.id and p.kind = 'main' and p.status in ('published','publishing','queued'))
order by e.kashubian_score desc, e.importance, e.start_date;

-- widok przypomnień też trzeba odtworzyć (e.* jest rozwijane w chwili tworzenia widoku)
create or replace view v_reminders_due as
select e.* from events e
where e.status = 'published'
  and e.reminder_published_at is null
  and e.reminder_due_date = (now() at time zone 'Europe/Warsaw')::date
  and e.event_status_src = 'scheduled'
  and e.main_published_at < now() - interval '3 days';

grant select, insert, update, delete on all tables in schema public to service_role;
notify pgrst, 'reload schema';
