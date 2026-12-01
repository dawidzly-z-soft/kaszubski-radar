# Szacunkowe koszty miesięczne (stan cen: 29.11.2026)

## Ceny źródłowe (sprawdzone 29.11.2026)
| Usługa | Cena | Źródło |
|---|---|---|
| Grok `grok-4.20-0309-non-reasoning` / `grok-4.3` | 1,25 USD / 1 mln tokenów wejścia, 0,20 USD cache, 2,50 USD wyjście | docs.x.ai/docs/models |
| Grok `grok-4.7` (najmocniejszy) | 2,00 / 0,50 / 6,00 USD za 1 mln | docs.x.ai/docs/models |
| Grok Web Search (narzędzie) | 5 USD / 1000 wywołań | docs.x.ai/docs/pricing |
| Grok X Search | 5 USD / 1000 postów, 10 USD / 1000 profili | docs.x.ai/docs/pricing |
| Grok Batch API | −20% (odpowiedź do 24 h) | docs.x.ai/docs/pricing |
| n8n Cloud Starter | 20 €/mies. (rocznie), max 5 min na wykonanie | n8n.io/pricing |
| n8n Cloud Pro | 50 €/mies. (rocznie), max 40 min na wykonanie | n8n.io/pricing |
| n8n Community (self-hosted) | 0 € (licencja) | n8n.io/pricing |
| VPS Hetzner CX23 (2 vCPU, 4 GB) | 5,99 €/mies. netto z IPv4 (+23% VAT ≈ 7,37 €), backup +20% | hetzner.com / trackvps.com (29.11.2026; okresowo „niedostępny”) |
| Supabase Free | 0 USD (500 MB bazy, pauza po 7 dniach bez aktywności) | supabase.com/pricing |
| Supabase Pro | 25 USD/mies. (8 GB, kopie dzienne 7 dni) | supabase.com/pricing |
| Meta Graph API (Pages API) | 0 – brak opłat za wywołania | developers.facebook.com |

## Założenia
* ~170 aktywnych źródeł, pobieranych raz dziennie o 06:00. Grok dostaje tylko strony, których treść się **zmieniła** (hash/ETag) – to główna oszczędność.
* Tekst strony przycinany do 30 000 znaków (~8–12 tys. tokenów po polsku).
* Tekst posta: ~1 000 tokenów wejścia + ~200 wyjścia na post. Baner: 0 zł (SVG + Sharp lokalnie).
* Kurs orientacyjny: 1 USD ≈ 3,70 zł, 1 € ≈ 4,25 zł (sprawdź aktualny kurs).

## Scenariusze (model 1,25 / 2,50 USD)
| | NISKI (oszczędny) | ŚREDNI (zalecany) | WYSOKI |
|---|---|---|---|
| Strony do ekstrakcji / dzień | 40 × 6k tok. we / 0,4k wy | 80 × 9k / 0,6k | 170 × 12k / 1k |
| Odkrywanie przez web_search | brak | 9 zapytań (po subregionie) × ~3 wywołania | 30 zapytań × ~4 wywołania |
| Posty / dzień | 5 | 8 | 15 |
| **Grok API / mies.** | **≈ 11 USD** | **≈ 44 USD** | **≈ 142 USD** |
| n8n | self-host na VPS ≈ 7,4 € | self-host na VPS ≈ 7,4 € | n8n Cloud Pro 50 € |
| Supabase | Free 0 USD | Free 0 USD (lub Pro 25 USD) | Pro 25 USD |
| Meta Graph API | 0 | 0 | 0 |
| **Razem ≈** | **≈ 72 zł/mies.** | **≈ 195 zł/mies.** (≈ 290 zł z Supabase Pro) | **≈ 830 zł/mies.** |

Szczegóły wyliczeń Grok:
* NISKI: 40×6000 = 240 tys. tok. × 1,25 USD/mln = 0,30 USD + 16 tys. × 2,50 = 0,04 USD → 0,34 USD/dzień + posty ≈ 0,01 USD → ~11 USD/mies.
* ŚREDNI: ekstrakcja 0,90 + 0,12 USD; web_search 27 × 0,005 = 0,135 USD + ~225 tys. tok. wyników = 0,28 USD; posty ≈ 0,014 USD → ~1,46 USD/dzień → ~44 USD/mies.
* WYSOKI: ekstrakcja 2,55 + 0,43 USD; web_search 120 × 0,005 = 0,60 USD + ~0,9 mln tok. = 1,13 USD; posty ≈ 0,03 USD → ~4,74 USD/dzień → ~142 USD/mies.

## Uwagi
* `grok-4.7` zamiast tańszego modelu: koszt Grok ok. 1,6–2,4× wyższy.
* Ekstrakcję można przenieść do Batch API (−20%), uruchamiając ją np. o 22:00 dnia poprzedniego – kosztem świeżości danych.
* n8n Cloud **Starter** ma limit 5 min na wykonanie – za mało dla dziennego przebiegu z ~80 wywołaniami Groka; trzeba by dzielić workflow. Węzeł *Execute Command* (baner) działa tylko w self-hosted.
* Supabase Free wstrzymuje projekt po 7 dniach bez aktywności – codzienny przebieg utrzymuje go aktywnym, ale brak kopii zapasowych (Pro je ma).
* Liczby to szacunek; rzeczywiste zużycie zapisuje tabela `api_usage` i raport dzienny.
