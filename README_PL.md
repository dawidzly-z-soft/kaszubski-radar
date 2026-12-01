# Kaszubski Radar – etap 2: dzienny potok na GitHub Actions

Potok działa raz dziennie na GitHub Actions (bez n8n i bez serwera VPS):

1. **Start**: wpis w tabeli `runs`, wydarzenia, które już się odbyły, dostają status `past` (`kr_mark_past`).
2. **Źródła**: aktywne wpisy z tabeli `sources` przez Supabase REST (klucz service_role). Domyślnie 30 dziennie, najdawniej sprawdzane najpierw, więc wszystkie 210 źródeł są obsłużone w ok. 7 dni.
3. **Pobranie**: RSS, WordPress REST albo HTML zamieniony na tekst, z SHA-256 treści. **Strona bez zmian = brak wywołania Groka.**
4. **Ekstrakcja**: Grok (`grok-4.20-0309-non-reasoning`, `https://api.x.ai/v1/responses`, JSON Schema) zwraca wydarzenia z dosłownymi cytatami dowodowymi.
5. **Odkrywanie**: Grok z narzędziem `web_search`, domyślnie **raz w tygodniu (poniedziałek), 1 zapytanie**, subregiony w rotacji. Każdy kandydat jest sprawdzany na **pobranej przez nas** stronie źródła.
6. **Weryfikacja i antyduplikacja**: `src/verify.js` i `src/dedupe.js` z etapu 1.
   - Nic nie jest wymyślane. Data, godzina i cena muszą mieć cytat w tekście źródła.
   - Brak biletów daje tekst „Informacja o biletach u organizatora”.
   - Przypomnienie wychodzi 2 dni przed wydarzeniem, tylko raz, po ponownym sprawdzeniu źródła.
7. **Zapis**: `events`, `event_sources`, `errors`, `api_usage` (tokeny i koszt każdego wywołania).
8. **Kolejka**: max 8 postów dziennie, max 2 na kategorię i 2 na miejscowość. Tytuł i opis pisze Grok jednym wywołaniem na cały dzień. Fakty (data, godzina, miejsce, bilety, link) wstawia kod. Walidator odrzuca godziny, ceny, clickbait i dopisany motyw kaszubski. Każdy post ma `#kaszubskiradar`.
9. **Baner**: `banner/generate-banner.js` (Sharp, motyw **cream**), PNG 1080×1350 z kontrolą poprawności.
10. **Publikacja**: Graph API `v27.0 /{PAGE_ID}/photos`, **tylko gdy `PUBLISH_ENABLED=true`**. W przeciwnym razie powstaje szkic w `publications` (`status='draft'`, `last_error='would publish…'`), a post trafia do raportu.
11. **Raport**: plik `output/raport-RRRR-MM-DD.md` (artefakt Actions i podsumowanie przebiegu) oraz wpis w `runs.report_text`.

## Struktura

```
.github/workflows/daily.yml   harmonogram (06:00 zimą) + ręczne uruchomienie
pipeline/index.js             orkiestracja przebiegu
pipeline/lib/config.js        konfiguracja (env + flagi CLI)
pipeline/lib/db.js            Supabase REST (supabase-js) / baza w pamięci dla --no-db
pipeline/lib/fetch.js         pobieranie RSS/WP/HTML → tekst + hash
pipeline/lib/xai.js           klient Grok: limit wywołań, tokeny, koszt → api_usage
pipeline/lib/prompts.js       prompty (z docs/prompts.md) + schematy JSON
pipeline/lib/collect.js       źródła + odkrywanie web_search
pipeline/lib/events.js        normalizacja → antyduplikacja → weryfikacja → zapis
pipeline/lib/publish.js       kolejka, przypomnienia, tekst, baner, Graph API (za flagą)
pipeline/lib/report.js        raport markdown + runs
pipeline/lib/log.js           logi z ukrywaniem sekretów
pipeline/selftest.js          test offline potoku
src/                          reguły z etapu 1 (weryfikacja, duplikaty, skład posta, symbole)
banner/                       szablon SVG, motyw cream, 11 symboli, generator
sql/                          001 schemat, 002 seed 210 źródeł, 003 uprawnienia service_role (wszystko już wgrane w Supabase)
n8n/                          ARCHIWUM etapu 1 – nieużywane (decyzja: GitHub Actions)
```

## 1. Repozytorium na GitHubie (robisz sam)

1. Utwórz na GitHubie **prywatne** repozytorium, np. `kaszubski-radar`.
2. W katalogu projektu:
   ```
   git remote add origin git@github.com:TWOJ_LOGIN/kaszubski-radar.git
   git push -u origin main
   ```
   Katalog `.secrets/` jest w `.gitignore` i nie trafi do repozytorium. Sprawdź to przed pushem: `git ls-files | grep -i secret` nie może nic zwrócić.

## Baza: uprawnienia service_role

Po wgraniu `001_schema.sql` i `002_seed_sources.sql` trzeba jeszcze uruchomić **`sql/003_grants.sql`** (SQL Editor). Plik nadaje roli `service_role` uprawnienia do schematu `public`: tabele, sekwencje, funkcje i domyślne uprawnienia dla przyszłych obiektów. Bez tego Supabase REST zwraca „permission denied”. Na projekcie `vsiqmzguqyzbedoopbnu` zostało to już wykonane 01.12.2026.

Klucz `sb_secret_…` nie jest tokenem JWT. `@supabase/supabase-js` wysyła go w nagłówku `apikey` (i w `Authorization`), a bramka Supabase go akceptuje. Sprawdzone lokalnie: REST 200, odczyt i zapis wszystkich tabel.

## 2. Sekrety w GitHubie

Wejdź w repozytorium **Settings → Secrets and variables → Actions**. Na zakładce **Secrets** kliknij **New repository secret** i dodaj kolejno 5 sekretów:

| Nazwa | Wartość |
|---|---|
| `XAI_API_KEY` | klucz API z console.x.ai |
| `SUPABASE_URL` | `https://vsiqmzguqyzbedoopbnu.supabase.co` |
| `SUPABASE_SERVICE_KEY` | Supabase → Project Settings → API Keys → klucz **service_role** (albo nowy klucz „secret” `sb_secret_…`). Nie podawaj klucza anon/publishable, bo RLS go zablokuje. |
| `META_PAGE_ID` | ID Strony z `GET /me/accounts` (najpewniej 1507841239073996) |
| `META_PAGE_TOKEN` | długoterminowy token **Strony** z `/me/accounts`, z uprawnieniami `pages_manage_posts`, `pages_read_engagement`, `pages_show_list` |

Sekretów nie wpisuje się nigdzie indziej: ani w kodzie, ani w czacie, ani w plikach.

## 3. Zmienne (opcjonalne)

Na tej samej stronie, zakładka **Variables → New repository variable**:

| Nazwa | Domyślnie | Znaczenie |
|---|---|---|
| `PUBLISH_ENABLED` | `false` | **`true` = publikacja na Facebooku** |
| `MONTHLY_BUDGET_USD` | `5` | **twardy limit miesięczny** (suma `api_usage` w bieżącym miesiącu); po przekroczeniu przebieg działa bez Groka i raport to zgłasza |
| `MAX_SOURCES` | `30` | źródeł na przebieg (rotacja: najdawniej sprawdzane najpierw, 210 źródeł ≈ 7 dni) |
| `MAX_GROK_CALLS` | `40` | twardy limit wywołań Groka na przebieg (kontrola kosztu) |
| `MAX_POSTS_PER_DAY` | `8` | limit postów dziennie |
| `DISCOVERY_MAX` | `1` | zapytań web_search w dniu odkrywania (ok. 0,11 USD każde) |
| `DISCOVERY_DAYS` | `1` | dni odkrywania (1=pon … 7=niedz, np. `1,4`) |
| `XAI_EXTRACT_MODEL` | jak `XAI_MODEL` | model do ekstrakcji (najtańszy dostępny) |
| `PAGE_TEXT_LIMIT` | `8000` | max znaków tekstu strony wysyłanych do Groka |
| `MAX_POSTS_PER_RUN` | `2` | postów na jedno uruchomienie publikujące (4 uruchomienia × 2 = 8 dziennie) |
| `SCHEDULE_POSTS` | `false` | eksperymentalne planowanie przez Graph (`scheduled_publish_time`); nieprzetestowane na żywo, domyślnie wyłączone |
| `XAI_MODEL` | `grok-4.20-0309-non-reasoning` | model |

## 4. Pierwsze uruchomienie (bez publikacji)

1. Zakładka **Actions** → „Kaszubski Radar – dzienny przebieg” → **Run workflow**. Zostaw „Tryb testowy” zaznaczony i ustaw np. `max_sources` = 10.
2. Po przebiegu otwórz podsumowanie: raport jest na stronie przebiegu, a banery i raport są w artefakcie `kaszubski-radar-…`.
3. W Supabase sprawdź tabele `runs`, `events`, `publications` (status `draft`), `api_usage` i `errors`.
4. Od tej chwili przebieg rusza sam codziennie. Dopóki `PUBLISH_ENABLED` ≠ `true`, tylko zbiera dane i przygotowuje szkice.

## 5. Włączenie publikacji (po kilku dniach testów)

1. Przejrzyj kilka raportów: czy wydarzenia są prawdziwe, teksty poprawne, a banery dobre.
2. Upewnij się, że sekrety `META_PAGE_ID` i `META_PAGE_TOKEN` są ustawione.
3. **Settings → Secrets and variables → Actions → Variables**: ustaw `PUBLISH_ENABLED` = `true`.
4. Posty rozkładają się w czasie przez **kilka uruchomień dziennie** (bez planowania po stronie Facebooka): 06:00 zbieranie, 08:00 / 12:00 / 16:00 / 19:00 publikacja po max 2 posty, razem max 8. Każde uruchomienie publikujące liczy, ile postów już wyszło dziś (także limity 2 na kategorię i 2 na miejscowość), i tuż przed wysłaniem jeszcze raz sprawdza w bazie, czy wydarzenie nie ma już posta – opublikowane wydarzenie nigdy nie wraca do kolejki (widok `v_publish_queue` + unikalne `(event_id, kind)` w `publications`).
5. Przypomnienie wychodzi 2 dni przed wydarzeniem w pierwszym uruchomieniu publikującym tego dnia (pomijane, jeśli post główny ma < 3 dni).
6. Wyłączenie publikacji = `PUBLISH_ENABLED` z powrotem na `false` (albo usunięcie zmiennej).

Ręczne uruchomienie z zaznaczonym „Tryb testowy” nigdy nie publikuje, nawet przy `PUBLISH_ENABLED=true`. Pole „mode” w ręcznym uruchomieniu: `full`, `collect` (tylko zbieranie) albo `publish` (tylko kolejka).

Ręczna publikacja jednego szkicu (np. po poprawce redaktora): `node pipeline/publish-one.js --publication ID --title "…" --description "…" [--tickets "…"]` – bez `--confirm` tylko podgląd i baner w `output/manual/`; z `--confirm` publikuje, sprawdza GET-em i zapisuje `fb_post_id`.

## Koszty i budżet

* Twardy limit: `MONTHLY_BUDGET_USD` (domyślnie 5 USD), liczony z tabeli `api_usage` od 1. dnia miesiąca (Europe/Warsaw). Przydział na jeden przebieg to pozostały budżet podzielony przez pozostałe dni i pomnożony przez 2. Po wyczerpaniu przydziału ekstrakcja się zatrzymuje, a po wyczerpaniu budżetu miesięcznego przebieg działa całkiem bez Groka. Raport pokazuje sekcję „Budżet” i ewentualny STOP.
* Koszty są liczone z pola `cost_in_usd_ticks` zwracanego przez xAI (1 tick = 1e-10 USD), a ceny modeli są pobierane z `GET /v1/language-models`.
* Oszczędności:
  * strona bez zmian (hash odchudzonego tekstu) nie trafia do Groka,
  * tekst strony jest obcinany do 8000 znaków (menu, powtórzenia i same daty są usuwane; zostają fragmenty wokół dat),
  * teksty wszystkich postów dnia powstają w jednym wywołaniu,
  * web_search jest raz w tygodniu.

### Szacunek miesięczny (pomiar z 01.12.2026)

Zmierzone koszty:
* ekstrakcja: średnio **0,0049 USD** za stronę (2,5–3,4 tys. tokenów wejścia po odchudzeniu, do 850 tokenów wyjścia),
* teksty postów: **0,003 USD** dziennie (jedno wywołanie),
* web_search: ok. **0,11 USD** za zapytanie.

Założenia:
* 30 źródeł dziennie, z czego ok. 22 daje się pobrać,
* strona bez zmian nie trafia do Groka.

| Scenariusz | Ekstrakcje dziennie | Ekstrakcja / mies. | Teksty | web_search (4–5 × 0,11) | **Razem / mies.** |
|---|---|---|---|---|---|
| realny (połowa stron bez zmian) | ~11 | 11 × 0,0049 × 30 = 1,62 USD | 0,09 | 0,48 | **≈ 2,2 USD** |
| pesymistyczny (każda strona zmieniona codziennie) | ~22 | 22 × 0,0049 × 30 = 3,23 USD | 0,09 | 0,48 | **≈ 3,8 USD** |
| twardy limit | – | – | – | – | **5 USD** (`MONTHLY_BUDGET_USD`) |

W pierwszym tygodniu żadne źródło nie ma jeszcze zapisanego hasha, więc koszty są bliżej scenariusza pesymistycznego.

## Godzina uruchomienia

Crony są w UTC: `0 5` (zbieranie), `0 7`, `0 11`, `0 15`, `0 18` (publikacja). Zimą to 06:00, 08:00, 12:00, 16:00, 19:00 w Warszawie, latem o godzinę później. GitHub potrafi opóźnić start o kilka–kilkanaście minut. Uruchomienia publikujące robią jedno wywołanie Groka na teksty (≈ 0,003 USD), czyli ok. +0,3 USD/mies.

## Lokalnie

```
npm ci
npm test                       # testy offline (reguły + potok), bez sieci
npm run dry-run                # 5 źródeł z sources/zrodla_pomorskie.json + max 5 wywołań Groka, bez bazy i bez publikacji
node pipeline/index.js --dry-run --no-db --ids SRC-069,SRC-096 --max-grok 3 --no-discover
```

Lokalny `--dry-run` / `--no-db` czyta klucz xAI z `.secrets/xai_api_key`, jeśli nie ma go w zmiennych środowiskowych. Wyniki trafiają do `output/`.
