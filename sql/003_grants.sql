-- =====================================================================
-- KASZUBSKI RADAR – uprawnienia dla roli service_role (Supabase REST / PostgREST)
-- Potrzebne, gdy tabele utworzono z SQL Editora/psql jako inny właściciel i PostgREST
-- z kluczem service_role (sb_secret_…) dostaje "permission denied".
-- Wykonane na projekcie vsiqmzguqyzbedoopbnu 01.12.2026; plik dla odtwarzalności (idempotentny).
-- Kolejność: 001_schema.sql → 002_seed_sources.sql → 003_grants.sql
-- Role anon/authenticated NIE dostają uprawnień (RLS bez polityk = brak dostępu z frontendu).
-- =====================================================================
grant usage on schema public to service_role;
grant all privileges on all tables    in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant execute on all functions        in schema public to service_role;

-- obiekty tworzone w przyszłości (kolejne migracje)
alter default privileges in schema public grant all privileges on tables    to service_role;
alter default privileges in schema public grant all privileges on sequences to service_role;
alter default privileges in schema public grant execute        on functions to service_role;

-- (zalecane) funkcje rozszerzeń używane w kolumnach generowanych (kr_normalize → extensions.unaccent)
grant usage on schema extensions to service_role;
