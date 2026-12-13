-- 007: kategoria „Konkursy” (decyzja właściciela 13.12.2026). Bezpieczne do wielokrotnego uruchomienia.
-- Szczegóły konkursu (termin zgłoszeń, dla kogo, jak zgłosić) są trzymane w events.verification->'contest' – bez nowych kolumn.
alter type event_category add value if not exists 'konkursy';
