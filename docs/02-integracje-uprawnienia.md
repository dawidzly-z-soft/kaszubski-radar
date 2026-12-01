# 2. Wymagane integracje i uprawnienia

| Integracja | Do czego | Co jest potrzebne | Gdzie trzymać sekret |
|---|---|---|---|
| **Meta Graph API** (Pages API, v27.0 – najnowsza wg dokumentacji z 4.11.2026) | publikacja posta ze zdjęciem na Stronie | Aplikacja Meta typu *Business* (use case „Manage everything on your Page”), Facebook Login for Business, uprawnienia: `pages_show_list`, `pages_manage_posts`, `pages_read_engagement` (wymagane przez `pages_manage_posts`), opcjonalnie `pages_manage_engagement`, `pages_read_user_engagement`; użytkownik z zadaniem `CREATE_CONTENT` na Stronie; **Page Access Token** (długoterminowy) | n8n Credentials „Facebook Graph API” (szyfrowane) |
| **xAI Grok API** | ekstrakcja danych ze stron, odkrywanie (web_search), teksty postów | Konto na console.x.ai, klucz API, doładowanie kredytów, limit wydatków | n8n Credentials „Header Auth” (`Authorization: Bearer …`) |
| **Supabase** | baza wydarzeń, źródeł, publikacji, raportów | Projekt (region UE – Frankfurt), uruchomione `sql/001_schema.sql` i `sql/002_seed_sources.sql`; połączenie Postgres (pooler, port 6543) lub klucz `service_role` | n8n Credentials „Postgres” – hasło bazy; klucza `service_role` nigdy w kodzie / czacie |
| **n8n** | orkiestracja, cron 06:00 | Zalecany self-hosted (Docker) na VPS – potrzebny węzeł *Execute Command* do banerów; strefa `GENERIC_TIMEZONE=Europe/Warsaw`; `N8N_ENCRYPTION_KEY` | zmienne środowiskowe serwera |
| **Node.js + sharp** | generowanie banerów | Katalog projektu na serwerze n8n (np. `/data/kaszubski-radar`), `npm install` | – |

## Meta – App Review i weryfikacja firmy (stan dokumentacji 11.2026)
* Aplikacja w trybie deweloperskim / z dostępem *Standard* może używać uprawnień tylko wobec osób z rolą w aplikacji (admin/developer/tester). **Do publikacji na WŁASNEJ Stronie przez administratora, który jest też adminem aplikacji, App Review nie jest potrzebne.**
* App Review + Advanced Access (i weryfikacja firmy) są potrzebne dopiero, gdy aplikacja ma działać dla Stron/użytkowników bez roli w aplikacji.
* Token: krótkotrwały token użytkownika → wymiana na długoterminowy (~60 dni) → `GET /me/accounts` zwraca token Strony; token Strony pobrany z długoterminowego tokenu użytkownika zwykle nie wygasa (sprawdź w `debug_token`). Alternatywa stabilniejsza: *System User* w Meta Business Suite (wymaga `business_management`).
* Endpoint publikacji: `POST /{page-id}/photos` (zdjęcie + `caption`) lub `POST /{page-id}/feed` (tekst/link). Posty planowane: `published=false` + `scheduled_publish_time` (10 min – 30 dni). **Nie używamy endpointów wydarzeń (Events).**
* Odczyt cudzych wydarzeń z Facebooka wymaga funkcji *Page Public Content Access* (App Review) – dlatego Facebook nie jest automatycznie scrapowany.

## Grok – model i narzędzia
* Ekstrakcja i teksty: `grok-4.20-0309-non-reasoning` (1,25 / 2,50 USD za 1 mln tokenów; bez tokenów rozumowania – taniej i przewidywalnie). Opcja: `grok-4.7` dla trudnych przypadków.
* Wyszukiwanie: narzędzie serwerowe `web_search` (5 USD / 1000 wywołań), opcjonalnie `x_search`. Odpowiedzi wymuszane jako JSON (structured outputs, Responses API `https://api.x.ai/v1/responses`).
* Grok **nie** generuje grafik (zakaz z instrukcji) – banery robi SVG + Sharp.
