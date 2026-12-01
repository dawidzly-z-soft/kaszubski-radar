# 10. Lista kontrolna administratora (krok po kroku)

> Żadnych haseł ani tokenów nie wysyłaj w czacie. Wszystko wpisujesz sam w panelach (n8n Credentials / zmienne środowiskowe).

## A. Decyzje (przed konfiguracją)
1. ~~Kolorystyka banerów~~ – **ustalone 29.11.2026: cream / granat / pomarańcz** (`BANNER_THEME=cream`). Symbole wgrane do `banner/symbols/`. Nic do zrobienia.
2. Scenariusz kosztów (niski / średni / wysoki) i miesięczny limit wydatków na Grok.
3. Limit postów dziennie (domyślnie 8, max 2 na kategorię) i godziny publikacji.

## B. Facebook / Meta
1. Upewnij się, że Twoje konto osobiste ma pełną kontrolę (admin) nad Stroną „Kaszubski Radar”.
2. Odczytaj ID Strony: Strona → Informacje → Przejrzystość strony (spodziewane: 1507841239073996).
3. Wejdź na developers.facebook.com → *Moje aplikacje* → *Utwórz aplikację* → typ **Business** → use case „Manage everything on your Page”.
4. Dodaj produkt **Facebook Login for Business**; zostaw aplikację w trybie deweloperskim (wystarczy dla własnej Strony).
5. Graph API Explorer → wybierz aplikację → uprawnienia `pages_show_list`, `pages_manage_posts`, `pages_read_engagement` → *Generate Access Token* → zatwierdź dostęp do Strony.
6. Wymień token na długoterminowy (Access Token Debugger → *Extend*), potem `GET /me/accounts` → skopiuj **id** i **access_token** Strony.
7. Sprawdź token w Access Token Debugger: typ „Page”, właściwa Strona, „Expires: Never”.
8. (Opcjonalnie, stabilniej) Meta Business Suite → Użytkownicy systemowi → token z uprawnieniami do Strony.

## C. xAI (Grok)
1. console.x.ai → konto zespołu → doładuj kredyty (np. 25 USD na start) i ustaw limit wydatków.
2. Utwórz klucz API z ograniczeniem do potrzebnych modeli/endpointów.

## D. Supabase
1. supabase.com → *New project* → region **Frankfurt (eu-central-1)** → zapisz hasło bazy w menedżerze haseł.
2. SQL Editor → wklej i uruchom `sql/001_schema.sql`, potem `sql/002_seed_sources.sql` (210 źródeł).
3. *Project Settings → Database → Connection string (Transaction pooler)* – dane do n8n.
4. Nie udostępniaj klucza `service_role`; RLS jest włączony bez polityk (dostęp tylko z backendu).

## E. Serwer i n8n
1. Kup VPS (np. Hetzner CX23, Ubuntu 24.04, lokalizacja Niemcy/Finlandia) lub użyj komputera działającego 24/7.
2. Zainstaluj Docker; uruchom n8n z `GENERIC_TIMEZONE=Europe/Warsaw`, `TZ=Europe/Warsaw`, własnym `N8N_ENCRYPTION_KEY`, HTTPS (np. Caddy) i włączonym logowaniem.
   n8n 2.x domyślnie blokuje węzły *Execute Command* i *Read/Write File* – odblokuj je świadomie (`NODES_EXCLUDE=[]`) i pozwól węzłom Code na moduł `crypto` (`NODE_FUNCTION_ALLOW_BUILTIN=crypto`). Import workflow przetestowano na n8n 2.49.8.
3. Skopiuj katalog `kaszubski-radar/` do wolumenu n8n (np. `/data/kaszubski-radar`), uruchom `npm install` (Node 20+).
4. Wgraj 11 symboli: `node banner/import-symbols.js 01.png … 11.png` → `banner/symbols/`.
5. n8n → *Credentials*: „Postgres” (Supabase pooler), „Header Auth” (`Authorization` = `Bearer <klucz xAI>`), „Facebook Graph API” (token Strony).
6. n8n → *Import from file* → `n8n/kaszubski-radar-workflow.json` → podepnij credentiale w węzłach oznaczonych „UZUPEŁNIJ”.
7. W węźle *Konfiguracja* ustaw `FB_PAGE_ID`, `BANNER_THEME`, kontakt w User-Agent; **zostaw `DRY_RUN: true`**.

## F. Testy (bez publikacji)
1. Uruchom workflow ręcznie → sprawdź tabelę `runs.report_text`, `events`, `publications` (status `queued`) i pliki PNG.
2. Przejrzyj 10–20 przygotowanych postów i banerów; popraw progi/limity.
3. Przez 3–7 dni zostaw tryb testowy z cronem 06:00 i porównuj raporty.

## G. Uruchomienie publikacji (dopiero po akceptacji)
1. Włącz węzły „Wczytaj PNG banera”, „PUBLIKACJA: Meta Graph…”, „Zapisz ID posta FB”.
2. Ustaw `DRY_RUN: false`, aktywuj workflow.
3. Pierwszego dnia kontroluj każdy post na Stronie; w razie problemu wyłącz workflow jednym przełącznikiem.
