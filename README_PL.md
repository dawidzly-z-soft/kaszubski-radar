# Kaszubski Radar – etap 2: dzienny potok na GitHub Actions

Potok działa raz dziennie na GitHub Actions (bez n8n i bez serwera VPS):

1. **Start**: wpis w tabeli `runs`, wydarzenia, które już się odbyły, dostają status `past` (`kr_mark_past`).
2. **Źródła**: aktywne wpisy z tabeli `sources` przez Supabase REST (klucz service_role). Domyślnie 30 dziennie, najdawniej sprawdzane najpierw, więc wszystkie 210 źródeł są obsłużone w ok. 7 dni.
3. **Pobranie**: RSS, WordPress REST albo HTML zamieniony na tekst, z SHA-256 treści. **Strona bez zmian = brak wywołania Groka.**
4. **Ekstrakcja**: Grok (`grok-4.20-0309-non-reasoning`, `https://api.x.ai/v1/responses`, JSON Schema) zwraca wydarzenia z dosłownymi cytatami dowodowymi.
5. **Odkrywanie**: Grok z narzędziem `web_search`, domyślnie **raz w tygodniu (poniedziałek), 1 zapytanie**, subregiony w rotacji. Każdy kandydat jest sprawdzany na **pobranej przez nas** stronie źródła.
6. **Weryfikacja i antyduplikacja**: `src/verify.js` i `src/dedupe.js` z etapu 1.
   - Nic nie jest wymyślane. Data, godzina i cena muszą mieć cytat w tekście źródła.
   - Brak biletów daje tekst „Wiadła ò bilietach są ù òrganizatora.” (w bazie zostaje stały znacznik „Informacja o biletach u organizatora”).
   - Przypomnienie wychodzi 2 dni przed wydarzeniem (ocena 3: także 7 dni przed), tylko raz, po ponownym sprawdzeniu źródła. **Przypomnienia nie podlegają żadnym limitom.**
7. **Zapis**: `events`, `event_sources`, `errors`, `api_usage` (tokeny i koszt każdego wywołania).
8. **Kolejka** (od 11.12.2026: **brak górnego limitu postów, minimum 12 dziennie**): wydarzenia z kaszubską oceną ≥ 2 idą **od razu** (najbliższy slot, co godzinę), w kolejności 3 → 2 (w ramach oceny najbliższa data), bez horyzontu 30 dni i bez limitów miejscowości/kategorii; ocena 1 – równomiernie do końca dnia (nic nie zalega); ocena 0 (najlepsze niekaszubskie z regionu, najbliższa data) – tylko jako uzupełnienie tempa do 12 postów dziennie. Grok jednym wywołaniem na cały dzień pisze haczyk, zdanie „dlaczego / dla kogo” i CTA (👉). Fakty (data i godzina, miejsce, bilety, link) wstawia kod. Walidator odrzuca godziny, ceny, clickbait, engagement bait i dopisany motyw kaszubski. Każdy post ma `#kaszubskiradar`.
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

## Profil kaszubski (od 01.12.2026)

Radar skupia się na kulturze Kaszubów jako mniejszości etnicznej (język kaszubski, folklor, zespoły regionalne, haft, tabaka, ZKP i oddziały, kaszubskie muzea, Instytut Kaszubski, Radio Kaszëbë, Zjazd Kaszubów, msze po kaszubsku, gminy kaszubskie).

* **Ocena `kashubian_score` 0–3** (kolumna w `events`, migracja `sql/004_kashubian.sql`): 3 = typowo kaszubskie, 2 = wyraźny wątek kaszubski, 1 = teren Kaszub bez kaszubskiej treści, 0 = brak związku. Ocenę podaje Grok przy ekstrakcji, a kod (`src/kashubian.js`) sprawdza ją słowami-kluczami: ocena ≥ 2 wymaga kaszubskiego słowa w danych wydarzenia lub fragmencie źródła, inaczej spada do 1. Uzasadnienie trafia do `kashubian_reason`. **Premia za źródło (SS-21):** wydarzenie z rdzeniowego źródła kaszubskiego (ZKP/kaszubi.pl, Kaszubski Instytut, muzea kaszubskie, Kaszubskie Forum Kultury itp. – `CORE_HOSTS` w `src/kashubian.js`) i z kaszubskim śladem w treści dostaje minimum 2 (3, gdy Grok dał ≥ 2); wydarzenie ze źródła oznaczonego jako kaszubskie – minimum 1; sama ocena modelu bez śladu w treści jest ograniczona do 1.
* **Kolejka i harmonogram (11.12.2026)** – **brak górnego limitu postów** (zniesione: 3 na przebieg i 12 na dobę), **MINIMUM 12 postów dziennie** (`MIN_POSTS_PER_DAY`; liczą się wszystkie posty: główne, przypomnienia i przeglądy). Publikacja co godzinę, 08:00–21:00 Warszawa (14 slotów; cron `0 7-20 * * *` UTC zimą), zbieranie o 06:00. W każdym slocie: (1) **przypomnienia** – wszystkie należne, najpierw te z najmniejszą liczbą dni; (2) **wydarzenia mocno kaszubskie (ocena ≥ 2)** – wszystkie od razu; (3) **ocena 1** – `ceil(zaległe / pozostałe sloty)`, żeby wychodziły równomiernie do końca dnia (w ostatnim slocie wszystkie); (4) **uzupełnienie do tempa minimum** najlepszymi niekaszubskimi wydarzeniami z regionu (najbliższa data; limity 2/miejscowość i 2/kategoria oraz horyzont 30 dni ustępują, gdy inaczej nie da się dotrzymać tempa). Tempo = `ceil(12 × numer_slotu / 14)` postów „do tej pory” (1. slot: 1, 12:00: 5, 15:00: 7, 21:00: wszystkie 12); zaległości po pominiętym przez GitHub cronie nadrabia następny slot, a ostatni dobija cały brak. Odstęp: slot co godzinę, a wewnątrz przebiegu kolejne posty co `POST_GAP_SECONDS` (120 s) i nie dłużej niż `RUN_MAX_MINUTES` (25 min) – reszta czeka na następny slot (przypomnienia idą pierwsze). Poza oknem 07:30–22:30 nic nie wychodzi. Brak zweryfikowanych wydarzeń w kolejce = ostrzeżenie w raporcie i w `errors` (nic nie jest wymyślane); raport przebiegu ma sekcję „Minimum dzienne” (ile postów dziś, tempo, niedobór).
* **Wstrzymania (hold) dla ocen ≥ 1**: brak dokładnego miejsca albo drugiego źródła NIE wstrzymuje (w poście zostaje miejscowość, o ile data ma cytat w źródle). Twarde blokady zostają zawsze: sprzeczne źródła, możliwy duplikat, brak cytatu daty, poza woj. pomorskim, odwołane. Ogłoszenia urzędowe (Czyste Powietrze, mammografia, budżet obywatelski…) są odrzucane przy ocenie 0–1.
* **Konkursy szkolne i recytatorskie**: ekstrakcja traktuje je jak wydarzenia (finał/gala/przesłuchania publiczne lub podana data i miejsce); tytuły po kaszubsku („Rodnô Mòwa”, „Méster Bëlnégò Czëtaniô”, „Tatczëzna”) dostają ocenę 3, szkolny konkurs na Kaszubach – 1. Ręczna korekta bazy po zmianie zasad: `node pipeline/reverify-kashubian.js [--apply]`; wgranie katalogu źródeł do bazy: `node pipeline/sync-sources.js`.
* **Źródła**: kolumna `sources.kashubian`. Źródła kaszubskie (51 w katalogu, od SS-21) dostają 75% dziennej rotacji (`KASHUBIAN_SOURCE_SHARE=0.75`, przy `MAX_SOURCES=60` to ok. 45 kaszubskich + 15 pozostałych; pozostałe rzadziej, ok. co 2 tygodnie). Nowe od SS-21: komunikaty i aktualności oddziałów ZKP z API kaszubi.pl (`message/list/1`, `news/list` – to wspólne źródło dla ok. 69 oddziałów), oddział Rumia, Kaszubskie Forum Kultury, Muzeum Hymnu Narodowego, Muzeum Ziemi Kościerskiej, GOK Luzino, CKiB Gniewino, gminy Krokowa/Gniewino/Nowa Karczma, biblioteka w Rumi, Kaszuby24. Kaszubskie są sprawdzane co ok. 1,5 dnia (`KASHUBIAN_RECHECK_HOURS=36`), pozostałe raz w tygodniu. Strona bez zmian (hash) nie idzie do Groka. ZKP (kaszubi.pl) jest czytane z publicznego API JSON, z którego korzysta ich strona.
* **Wyszukiwanie w sieci** (poniedziałek, 1 zapytanie): kaszubskie tematy po polsku i po kaszubsku, rotacja co tydzień (`DISCOVERY_TOPICS`, tematy rozdzielone `|`).
* **Teksty** – przełącznik `POST_LANG`: domyślnie (zmienna nieustawiona lub `pl`) posty są **po polsku**, dokładnie jak przed 13.12.2026; `POST_LANG=csb` włącza kaszubski. Decyzja właściciela z 13.12.2026 22:36: kaszubski zostaje wyłączony do jego zatwierdzenia. Opis kaszubskiego trybu: od 13.12.2026 (decyzja właściciela) CAŁY tekst postów jest **po kaszubsku** (standardowa ortografia: ë, ò, ó, ô, ù, ã, ą, é, ł) – zastępuje wcześniejszą regułę „tylko po polsku”. Dotyczy postów głównych, przypomnień, konkursów, przeglądu weekendu i kalendarza miesiąca. Stałe napisy (dni, miesiące, „gòdz.”, „Wicy wiadłów:”, CTA, nagłówki przeglądów, linia wsparcia) są w `src/lang.js`; Grok pisze haczyk, opis i CTA po kaszubsku (prompt w `docs/prompts.md`, reguła „was = waji”, zatwierdzone zwroty), a także tłumaczy krótkie teksty ze źródła (bilety, cena, „dla kogo”, „jak zgłosić”) – tłumaczenie jest przyjmowane tylko, gdy zachowuje wszystkie liczby, adresy e-mail i linki, inaczej zostaje oryginał. Tytuły i nazwy własne zostają dosłownie ze źródła. Walidator odrzuca polskie słowa/litery (ę, ś, ć, ź, „się”, „jest”…) spoza tytułu i nazw ze źródła; teksty odrzucone wracają do Groka raz z listą problemów (1 dodatkowe tanie wywołanie), potem tekst awaryjny (też po kaszubsku). Układ posta (i przypomnień): haczyk, 📅 data i godzina, 📍 miejsce, 🎟️ bilety (gdy brak danych: „Wiadła ò bilietach są ù òrganizatora.”), 🔗 „Wicy wiadłów:” + źródło, jedno zdanie dlaczego warto / dla kogo, CTA zaczynające się od 👉 (konkretne działanie, bez engagement baitu; „Zanim sã skùńczą” tylko gdy źródło mówi o małej liczbie biletów). Hashtagi zaczynają się od `#kaszubskiradar`, kategorie mają kaszubskie nazwy (#muzyka, #leteratura, #kunszt, #warkownie, #nauka, #festine, #sport, #rodzena, #kuchnio, #konkurse, #kaszebe). Ostatnia linia zawsze brzmi dokładnie: „Wspòmòżë dzejanié Kaszëbsczégò Radaru https://cuplink.to/dawidzly”. Przypomnienia mają ten sam układ, ale pilniejszy haczyk i CTA („Za tidzéń!”, „Za dwa dni!”, „To je już witro!”, „To je już dzysô!”). Grafiki (karty) zostają na razie po polsku.
* Zdjęcie profilowe strony: `assets/profilowe-kaszubski-radar.png` (ustawiane ręcznie na Facebooku).

### Bramka kaszubska (od 11.12.2026 21:43): publikujemy WYŁĄCZNIE wydarzenia kaszubskie

Radar publikuje tylko wydarzenia z oceną `kashubian_score` ≥ 2 (`PUBLISH_MIN_KASHUBIAN_SCORE`, nie da się obniżyć poniżej 2), **w każdej kategorii i w każdym rodzaju posta**: posty główne, przypomnienia (także wczesne), przegląd weekendu i kalendarz miesiąca. Ocena 0–1 (w tym samo położenie w kaszubskiej miejscowości: kabaret, stand-up, koncert gwiazdy, spektakl objazdowy, jarmark „gminy”) zostaje w bazie bez zmian, ale nie jest publikowana; nic nie kasujemy. Bramka działa w kodzie w czterech miejscach (`runPublishing` – kolejka, przypomnienia i ostatnia kontrola przed wysyłką; `publish-one.js`; budowa przeglądów `src/digest.js`), a skrypt `pipeline/gate-kashubian.js` jednorazowo oznacza zapisane wydarzenia (`verification.publish_gate = skipped_not_kashubian`).

**Definicja:** wydarzenie samo w sobie ma kaszubski element – język kaszubski, kultura i tradycja, sztuka ludowa (ceramika, haft, tabaka), kaszubscy artyści/zespoły/pisarze, pieśni i kolędy po kaszubsku, ZKP i oddziały, wydarzenia kulturalne kaszubskich muzeów i skansenów, edukacja kaszubska (np. ULKA, kursy języka), historia i dziedzictwo. **Ocena 2 z fragmentu strony źródła** (a nie z tytułu, organizatora czy miejsca) wymaga potwierdzenia przez model (prompt: ocena ≥ 2 = jawny wątek w tekście o tym wydarzeniu).

**Minimum 12 dziennie nigdy nie jest dopełniane treścią niekaszubską.** Gdy wydarzeń kaszubskich jest mniej, wychodzi mniej postów (przypomnienia wydarzeń kaszubskich też się liczą). Raport przebiegu (sekcja „Minimum dzienne”) i raport dzienny (`daily-summary.js`, 21:20) wprost podają, że minimum nie zostało osiągnięte z braku wydarzeń kaszubskich oraz ile zweryfikowanych wydarzeń zablokowano jako niekaszubskie.

**Źródła:** komercyjne serwisy biletowe (Biletyna, KupBilecik, eBilet, Going, strony biletowe) i kluby sportowe są wyłączone (prawie same wydarzenia niekaszubskie); rotacja źródeł daje kaszubskim 90% (`KASHUBIAN_SOURCE_SHARE=0.9`, `MAX_SOURCES=70`). Limit miesięczny `MONTHLY_BUDGET_USD` = 15 USD; raporty ostrzegają po przekroczeniu 10 USD.

### Wyprzedzenie i przypomnienia

| Ocena | Post główny | Przypomnienia |
|---|---|---|
| 3 (typowo kaszubskie) | od razu po weryfikacji, bez limitu wyprzedzenia (także > miesiąc przed) | **2**: wczesne („Za tydzień!”) 7 dni przed (okno 7–5 dni) + końcowe („To już pojutrze!”) 2 dni przed (okno 2–1 dzień) |
| 1–2 | od razu po weryfikacji, bez limitu wyprzedzenia | 1: końcowe 2 dni przed |
| 0 | najwcześniej 30 dni przed (`PUBLISH_HORIZON_DAYS`), tylko do dobicia minimum | 1: końcowe 2 dni przed |

**Przypomnienia są poza limitami** (SS-21): nie podlegają żadnym limitom (od 11.12.2026 nie ma też limitu dla nowych ogłoszeń), nie zależą od miejsca w kolejce ani od limitu miejscowości. Reguły: każde przypomnienie tylko raz danego rodzaju (`publications` – rodzaje `reminder_early` i `reminder`, unikalne `(event_id, kind)`); od poprzedniego posta o wydarzeniu musi minąć co najmniej dzień kalendarzowy; tekst z wyrażeniem zależnym od dni do wydarzenia („pojutrze”, „jutro”, „dziś”, „za tydzień”, „za N dni”). Okno końcowego: od 2 dni przed do dnia wydarzenia (0–2 dni), wczesnego: 7–5 dni; **zaległe przypomnienie jest nadrabiane** w kolejnym przebiegu, dopóki wydarzenie się nie odbyło (ocena 3, utracone „7 dni” – nadrabiane do 2 dni przed). Post główny „w kolejce” z datą w przeszłości liczy się jako wysłany. Ponowne sprawdzenie strony źródła: odwołanie lub zniknięcie daty zawsze blokuje przypomnienie; chwilowa awaria źródła (HTTP ≥ 500/403/429, błąd sieci) wstrzymuje je do następnego przebiegu, ale w ostatniej szansie (≤ 1 dzień do wydarzenia) wychodzi na podstawie wcześniej zweryfikowanych faktów. Gdy Grok nie działa lub budżet miesięczny jest wyczerpany, przypomnienia nadal wychodzą (szablonowy tekst `fallbackCopy`); wstrzymane są tylko nowe ogłoszenia. Próg oceny: `EARLY_REMINDER_MIN_SCORE` (domyślnie 3), termin wczesnego: `EARLY_REMINDER_DAYS` (7). Migracja: `sql/005_reminders.sql` (krok 1 – nowa wartość typu – uruchom osobno).

**Kolejność SQL przy nowej bazie:** `001_schema.sql` → `003_grants.sql` → `004_kashubian.sql` → `005_reminders.sql` → `002_seed_sources.sql` (seed używa kolumny `kashubian`).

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
| `MAX_SOURCES` | `60` | źródeł na przebieg (ok. 45 kaszubskich + 15 pozostałych) |
| `MAX_GROK_CALLS` | `40` | twardy limit wywołań Groka na przebieg (kontrola kosztu) |
| `DISCOVERY_MAX` | `1` | zapytań web_search w dniu odkrywania (ok. 0,11 USD każde) |
| `DISCOVERY_DAYS` | `1` | dni odkrywania (1=pon … 7=niedz, np. `1,4`) |
| `XAI_EXTRACT_MODEL` | jak `XAI_MODEL` | model do ekstrakcji (najtańszy dostępny) |
| `PAGE_TEXT_LIMIT` | `8000` | max znaków tekstu strony wysyłanych do Groka |
| `MIN_POSTS_PER_DAY` | `12` | **minimum** wszystkich postów dziennie (bez górnego limitu) |
| `POST_GAP_SECONDS` | `120` | odstęp między postami w jednym przebiegu |
| `RUN_MAX_MINUTES` | `25` | budżet czasu publikacji w przebiegu; reszta czeka na następny slot |
| `SLOT_FROM` / `SLOT_TO` / `SLOT_STEP_MIN` | `08:00` / `21:00` / `60` | sloty publikacji (do wyliczania tempa) |
| `POST_WINDOW_FROM` / `POST_WINDOW_TO` | `07:30` / `22:30` | poza oknem nic nie wychodzi |
| `KASHUBIAN_STRONG_SCORE` | `2` | od tej oceny wszystko wychodzi od razu; niższa kaszubska – równomiernie |
| `KASHUBIAN_SOURCE_SHARE` | `0.75` | część dziennej rotacji dla źródeł kaszubskich |
| `KASHUBIAN_MIN_SCORE` | `1` | od tej oceny kaszubskości wydarzenie idzie od razu (bez horyzontu i limitów miejsca) |
| `KASHUBIAN_RECHECK_HOURS` | `36` | źródło kaszubskie ponownie nie wcześniej niż po tylu godzinach |
| `DISCOVERY_TOPICS` | 4 tematy kaszubskie | tematy cotygodniowego wyszukiwania, rozdzielone `|` |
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
4. Posty rozkładają się w czasie przez **uruchomienia co godzinę** (bez planowania po stronie Facebooka): 06:00 zbieranie, 08:00–21:00 publikacja (14 slotów). **Brak górnego limitu, minimum 12 dziennie** – szczegóły w sekcji „Kolejka i harmonogram”. Każde uruchomienie liczy, ile postów już wyszło dziś, i tuż przed wysłaniem jeszcze raz sprawdza w bazie, czy wydarzenie nie ma już posta – opublikowane wydarzenie nigdy nie wraca do kolejki (widok `v_publish_queue` + unikalne `(event_id, kind)` w `publications`).
5. Przypomnienia wychodzą w pierwszym uruchomieniu publikującym danego dnia: 2 dni przed (wszystkie wydarzenia) oraz dodatkowo 7 dni przed dla wydarzeń z oceną 3 – szczegóły w sekcji „Wyprzedzenie i przypomnienia”.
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

**Pomiar z 01–11.12.2026 (tabela `api_usage`, razem z przebiegami testowymi):** 2,87 USD w 11 dni (≈ 0,26 USD dziennie), z czego ekstrakcja 640 wywołań po średnio **0,0038 USD**, teksty postów 59 wywołań po 0,0025 USD, web_search 2 × 0,13 USD. Przy ~275 źródłach w katalogu (230 aktywnych, 83 kaszubskie) rotacja (`MAX_SOURCES=60`, limit `MAX_GROK_CALLS=55`) będzie codziennie dobijać do limitu wywołań, czyli **≈ 0,21 USD dziennie na ekstrakcję + ≈ 0,03 USD na teksty (14 slotów publikacji, Grok tylko gdy jest co pisać) + ≈ 0,02 USD dziennie web_search (raz w tygodniu) ≈ 0,25 USD dziennie ≈ 7,5 USD/mies.** Realnie niższy koszt dają strony bez zmian (hash), więc rozsądny przedział to **5,5–7,5 USD/mies.** Twardy limit 5 USD (`MONTHLY_BUDGET_USD`) w takim tempie **zacznie dławić ekstrakcję ok. 20–22 dnia miesiąca** (przydział dzienny = pozostały budżet / pozostałe dni ×2) – to decyzja właściciela, czy podnieść limit (np. do 8 USD); kod sam go nie podnosi. Gdy limit zacznie blokować, raport dzienny pokaże to w sekcji „Budżet”.

## Godzina uruchomienia

Crony są w UTC: `0 5` (zbieranie) i `0 7-20` (publikacja co godzinę). Zimą to 06:00 oraz 08:00–21:00 w Warszawie, latem o godzinę później (przy zmianie czasu przesuń godziny w `daily.yml`). GitHub potrafi opóźnić start o kilka–kilkanaście minut (slot „należy” do przebiegu do 20 min po czasie startu). Uruchomienia publikujące robią jedno wywołanie Groka na teksty tylko wtedy, gdy mają coś do wysłania (≈ 0,004 USD; do 14 dziennie ≈ do 1,7 USD/mies.). Pełne testy (z banerami) lecą tylko przy zbieraniu i ręcznie, w slotach publikacji – szybkie testy logiki (oszczędność minut Actions).

## Lokalnie

```
npm ci
npm test                       # testy offline (reguły + potok), bez sieci
npm run dry-run                # 5 źródeł z sources/zrodla_pomorskie.json + max 5 wywołań Groka, bez bazy i bez publikacji
node pipeline/index.js --dry-run --no-db --ids SRC-069,SRC-096 --max-grok 3 --no-discover
```

Lokalny `--dry-run` / `--no-db` czyta klucz xAI z `.secrets/xai_api_key`, jeśli nie ma go w zmiennych środowiskowych. Wyniki trafiają do `output/`.

## Przeglądy: „Weekend na Kaszubach” i „Kalendarz miesiąca”

Dwie karuzele (kilka zdjęć w jednym poście na Stronie), osobny workflow `.github/workflows/digest.yml` (job `przeglad`, osobna grupa `kaszubski-radar-digest`, więc nie koliduje z przebiegiem dziennym).

| | Weekend na Kaszubach | Kalendarz miesiąca |
|---|---|---|
| Kiedy | **czwartek ~18:00** (okno 17:30–23:59) | **1. dnia miesiąca ~09:00** (okno 08:30–23:59) |
| Zakres | piątek–niedziela tego tygodnia | cały miesiąc (1.–ost.) |
| Wydarzenia | `verified/published/reminded`, ocena kaszubskości 3→2→1, potem data; maks. 8; gdy < 4 kaszubskich – dopełnienie najlepszymi z oceną 0 w osobnej sekcji „Poza kaszubskim kręgiem”; bez kaszubskich weekend nie wychodzi | tylko ocena ≥ 1, maks. 14, min. 3 (`DIGEST_MONTH_MIN_ITEMS`); kropki w kalendarzu dla wszystkich dni z kaszubskimi wydarzeniami |
| Przypięcie | – | próba `is_pinned=true` przez Graph (wynik w `digests.pinned` / `pin_note`); gdy Meta odmówi – przypnij ręcznie |

Zasady: nic nie jest dopisywane (godzin, miejsc ani biletów nie zgadujemy), duplikaty usuwa ten sam bezpiecznik co przy postach (`findPublishedDuplicate`), tekst z szablonu po polsku (domyślnie; po kaszubsku przy `POST_LANG=csb`) (Grok najwyżej 1 tanie wywołanie ≈ 0,002 USD do skrócenia zbyt długich tytułów; wynik przyjmowany tylko, gdy nie dodaje słów ani liczb), ostatnia linia = linia wsparcia, `#kaszubskiradar`, CTA 👉. Przegląd liczy się jako 1 z 12 postów na dobę (zmniejsza „miejsce” kolejnych przebiegów), ale nie blokuje zwykłych postów i nie wlicza się do minimum 3 dziennie.

**Idempotencja:** tabela `digests` (`sql/006_digests.sql`, **uruchom raz w Supabase → SQL Editor**), `UNIQUE (kind, period_key)`: ten sam weekend / miesiąc nigdy nie wyjdzie dwa razy, nawet przy wielu uruchomieniach. Wpis `failed` (jednoznaczny błąd Graph) wolno ponowić (do 3 prób); wpis `publishing` bez wyniku (np. timeout po wysłaniu) NIE jest ponawiany automatycznie – sprawdź Stronę i popraw wiersz ręcznie. Bez tabeli przebieg produkcyjny kończy się błędem i nic nie publikuje.

**Uruchamianie (bezpieczne o dowolnej porze):** `workflow_dispatch` z `kind=auto`, `dry_run=false`. Poza oknem lub po publikacji przebieg kończy się bez działania. Rutyna zapasowa:
`gh workflow run digest.yml -f kind=auto -f dry_run=false` (albo `POST /repos/dawidzly-z-soft/kaszubski-radar/actions/workflows/digest.yml/dispatches` z `{"ref":"main","inputs":{"kind":"auto","dry_run":"false"}}`) – w czwartki ok. 18:15 i 20:15 oraz 1. dnia miesiąca ok. 09:15 i 13:15. Natywny cron w workflow to robi też sam (gdy GitHub go odpali).

**Test bez publikacji:** `node pipeline/digest.js --dry-run --as-of 2026-12-10T18:00` (weekend 11–13.12) lub `--as-of 2027-01-01T09:00` (styczeń 2027); w Actions: `dry_run=true`, `as_of=…`. Wyniki: `output/digest/<rodzaj>-<okres>/` (PNG, `post.txt`, `spec.json`) i `output/digest-report.json`. `--as-of` działa tylko w dry-run.

**Grafiki:** `digest/render.py` (Python + Pillow, czcionki DejaVu z `apt fonts-dejavu-core`), logo `assets/logo-radar.png` (jedyny plik graficzny w repozytorium; bez sekretów). Zmienne: `DIGEST_WEEKEND_MAX`, `DIGEST_MONTH_MAX`, `DIGEST_MONTH_MIN_ITEMS`, `DIGEST_WEEKEND_MIN_KASHUBIAN`, `DIGEST_PIN`.

## Raport dzienny (ok. 21:30) i zapasowy wyzwalacz publikacji

**Raport dzienny:** `node pipeline/daily-summary.js` (tylko odczyt z bazy) – ile postów wyszło dziś (główne / przypomnienia / przeglądy) względem minimum `MIN_POSTS_PER_DAY` = 12 (bez górnego limitu), kolejka (kaszubskie / pozostałe), błędy dnia, koszt miesiąca z 5 USD. W Actions: workflow `podsumowanie.yml` (cron `20 20 * * *` = 21:20 zimą; ręcznie `gh workflow run podsumowanie.yml`), wynik w logu i w „Job summary”. Uruchomiony po ostatnim slocie (21:00) pokazuje, czy minimum zostało dotrzymane.

**Zapasowy wyzwalacz (rutyna):** natywny cron GitHuba bywa zawodny, więc rutyna powinna co godzinę wysyłać `gh workflow run daily.yml -f mode=publish -f dry_run=false` (albo `POST /repos/dawidzly-z-soft/kaszubski-radar/actions/workflows/daily.yml/dispatches` z `{"ref":"main","inputs":{"mode":"publish","dry_run":"false"}}`) o **08:10, 09:10 … 21:10** (14 uruchomień; każde bezpieczne, bo `concurrency` pilnuje jednego przebiegu naraz, a slot, który już się odbył, nie dokłada nic ponad tempo) oraz o **06:10** z `mode=collect` (zbieranie). Wcześniej rutyna uzupełniała 4 sloty (08, 12, 16, 19); teraz sloty są co godzinę, a tempo dogania zaległości samo – wystarczy, że w ciągu doby przejdzie dowolny przebieg po pominiętym slocie (ostatni slot dobiera cały brak do 12). Latem (CEST) przesuń godziny rutyny i crony `daily.yml` / `podsumowanie.yml` o godzinę (okno publikacji 07:30–22:30 czasu warszawskiego zostaje).

