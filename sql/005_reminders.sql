-- 005: dwa przypomnienia dla wydarzeń typowo kaszubskich (kashubian_score = 3) + publikacja z dużym wyprzedzeniem
-- UWAGA: ALTER TYPE … ADD VALUE musi być wykonane OSOBNO (poza transakcją z resztą skryptu) – w SQL Editorze uruchom najpierw tylko krok 1.

-- krok 1
alter type publication_kind add value if not exists 'reminder_early';

-- krok 2
-- wczesne przypomnienie (~7 dni przed); przypomnienie końcowe (2 dni przed) zostaje w reminder_published_at
alter table events add column if not exists early_reminder_published_at timestamptz;

-- Widoki z e.* trzeba odtworzyć po każdej nowej kolumnie w events (e.* rozwija się w chwili tworzenia widoku).
create or replace view v_publish_queue as
select e.* from events e
where e.status = 'verified'
  and e.start_date >= (now() at time zone 'Europe/Warsaw')::date
  and not exists (select 1 from publications p where p.event_id = e.id and p.kind = 'main' and p.status in ('published','publishing','queued'))
order by e.kashubian_score desc, e.importance, e.start_date;

-- Kandydaci na przypomnienie: opublikowane, w ciągu najbliższych 7 dni, bez przypomnienia końcowego.
-- Który rodzaj (wczesne / końcowe) i czy już pora – rozstrzyga kod (src/verify.js → reminderDecision),
-- z odstępem min. 3 dni od poprzedniego posta o tym wydarzeniu i ponowną weryfikacją źródła.
create or replace view v_reminders_due as
select e.* from events e
where e.status in ('published', 'reminded')
  and e.reminder_published_at is null
  and e.event_status_src = 'scheduled'
  and e.start_date >  (now() at time zone 'Europe/Warsaw')::date
  and e.start_date <= (now() at time zone 'Europe/Warsaw')::date + 7;

grant select on v_publish_queue, v_reminders_due to service_role;
notify pgrst, 'reload schema';
