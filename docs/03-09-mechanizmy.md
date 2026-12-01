# 3–9. Baza, źródła, workflow, grafika, weryfikacja

## 3. Baza danych (Supabase / PostgreSQL) – `sql/001_schema.sql`
| Tabela | Zawartość |
|---|---|
| `sources` | 210 źródeł: URL, RSS, metoda pobierania, oficjalne/pomocnicze, poziom zaufania, hash/ETag ostatniej treści, licznik błędów |
| `events` | wydarzenie: **odcisk (unikalny)**, nazwa, rodzaj, kategoria (11), data, godzina (NULL = brak, nie zgadujemy), miejscowość, miejsce, bilety (domyślnie „Informacja o biletach u organizatora”), cena, organizator, link, status (`candidate → verified/needs_review/rejected → published → reminded / past / cancelled`), wynik weryfikacji (JSON), `reminder_due_date = start_date − 2` |
| `event_sources` | każde wystąpienie wydarzenia w źródle (wiele źródeł = jedno wydarzenie) – podstawa reguł zgodności |
| `publications` | posty: rodzaj `main`/`reminder` (**unikalne na wydarzenie** → max 1 post główny + 1 przypomnienie), treść, symbol, baner + SHA-256, **ID posta FB**, permalink, status, błędy |
| `runs` | dzienny przebieg + wszystkie liczby raportu (znalezione, zweryfikowane, odrzucone, duplikaty, przygotowane, opublikowane, błędy, tokeny, koszt) |
| `errors`, `api_usage` | błędy etapów i koszt każdego wywołania API |

Widoki/funkcje: `v_publish_queue`, `v_reminders_due`, `kr_find_similar()` (trigramy), `kr_mark_past()`, `kr_normalize()`.
RLS włączony bez polityk – dostęp tylko z backendu. Schemat przetestowany lokalnie na PostgreSQL 17 (tworzenie, seed 210 źródeł, unikalność odcisku, wyszukiwanie podobnych, data przypomnienia).

## 4. Katalog źródeł – `sources/zrodla_pomorskie.csv` / `.json`
210 pozycji: Trójmiasto 45, Kaszuby 49, Kociewie 21, Żuławy 19, Powiśle 9, Bory Tucholskie 11, Północ/Hel 10, Pomorze Środkowe 16, całe województwo 30.
Każdy adres sprawdzony 29.11.2026: 168 odpowiada poprawnie (HTTP 200 lub potwierdzony wyszukiwarką), 5 istnieje za ochroną anty-bot, 36 nie zweryfikowano (błąd połączenia, 500 lub domena prowadzi do innej treści – oznaczone `aktywne=nie`), 1 to Facebook (tylko ręcznie).
Metody: RSS 57, WordPress REST 25, HTML + ekstrakcja Groka 85, Grok web_search 5.

## 5. Workflow n8n – `n8n/kaszubski-radar-workflow.json` (30 węzłów, import przetestowany w n8n 2.49.8)
```
Cron 06:00 (Europe/Warsaw) ─┐
Ręczny test ────────────────┴→ Konfiguracja (DRY_RUN=true) → Start przebiegu + kr_mark_past()
 → Pobierz aktywne źródła → Pętla (po 5)
     → HTTP GET (RSS/strona, ETag) → Tekst + hash → [zmiana?] ─nie→ (następne)
                                                    └tak→ Grok: ekstrakcja (JSON schema) → Parsuj + odcisk + koszt
                                                          → Podobne w bazie (±1 dzień) → Antyduplikacja + weryfikacja → Upsert wydarzenia + źródła
 → Kolejka (nowe zweryfikowane + przypomnienia na dziś) → Różnorodność + limit dzienny
 → Grok: tytuł + opis → Złóż post + walidacja → Baner (SVG + Sharp) → Kontrola kompletności → Szkic publikacji (queued)
 → [gotowe i DRY_RUN=false] → Wczytaj PNG → ✖ PUBLIKACJA Graph /{page-id}/photos (WYŁĄCZONE) → ✖ Zapisz ID posta (WYŁĄCZONE)
 → Raport dzienny (SQL) → Treść raportu → Zapisz raport
```
Logika weryfikacji i antyduplikacji w węzłach Code jest generowana z `src/*.js` (`python3 n8n/build-workflow.py`) – jedno źródło prawdy.

## 6. Wybór grafiki – `src/symbols.js`
Kategoria od Groka → (gdy brak) 19 dziedzin z instrukcji → (gdy brak) słowa kluczowe (pierwszeństwo: kultura kaszubska, KGW) → `inne`.
Przed użyciem plik symbolu jest sprawdzany (istnieje, podpis PNG, min. 256 px, pełne dekodowanie). Zapas: `11-inne.png` (ZŁOTY PUNKT) → `09-kaszuby.png` (SERCE). Gdy nic nie przejdzie – błąd `SYMBOL_UNAVAILABLE` i post zostaje wstrzymany.

## 7. Banery – `banner/`
`template.svg` (1080×1350, ramka, ornamenty narożne – stylizowane tulipany i listki, pierścień „radaru”, opcjonalny znak KASZUBSKI RADAR) + `generate-banner.js` (sharp). **Paleta ustalona przez administratora (29.11.2026): cream / granat / pomarańcz** (`themes.json` → `cream`, domyślna; zmiana tylko za zgodą administratora). Używane są prawdziwe symbole administratora (`banner/symbols/01-muzyka.png … 11-inne.png`, import: `import-symbols.js`). Symbol (4:3, z własnym papierowym tłem) pokazywany jest w całości jako karta 880×660 w ozdobnej ramce; odcień papieru każdego symbolu jest korygowany do koloru tła banera, krawędzie karty są miękko wygaszone (64 px), a całe tło ma delikatną fakturę papieru – bez twardej krawędzi prostokąta. Arkusz kontaktowy: `docs/contact-sheet-cream.png`.
Kontrola przed publikacją: PNG, dokładnie 1080×1350, rozmiar pliku, obraz nie jest pusty, w centrum jest symbol, SHA-256; zapis atomowy (plik tymczasowy → rename). Testy: brakujący i uszkodzony symbol → zapas; pusta biblioteka → blokada; pusty symbol → `BANNER_INVALID`.

## 8. Weryfikacja i antyduplikacja – `src/verify.js`, `src/dedupe.js`, `src/normalize.js`
* **Odcisk:** SHA-256 z (tytuł bez szumu: numer edycji, rok, „koncert/festiwal…”, polskie znaki) | data | miejscowość | miejsce.
* **Fuzzy:** bigramy (Dice) + Jaccard słów; ta sama miejscowość i ±1 dzień; ≥0,78 = to samo wydarzenie (dopisz źródło, nie publikuj ponownie), 0,60–0,78 = do przeglądu.
* **Weryfikacja:** pola obowiązkowe; przeszłe/odwołane/poza województwem → odrzucone; data, godzina i cena muszą mieć **dosłowny cytat w tekście źródła** (inaczej godzina/cena usunięte, data → wstrzymane); sprzeczne źródła (data/godzina/miejscowość) → wstrzymane; tylko portal bez drugiego potwierdzenia → wstrzymane.
* **Przypomnienie:** dokładnie 2 dni przed, tylko raz, tylko jeśli post główny ma ≥3 dni i wydarzenie nadal „scheduled” (ponowna weryfikacja źródła).
* **Różnorodność:** max 8 postów dziennie, max 2 na kategorię i 2 na miejscowość, rotacja kategorii, sloty 08:00–20:00.
* 18 testów offline (`npm test`) – wszystkie zaliczone.

## 9. Koszty – patrz `docs/costs.md`.
