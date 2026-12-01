# KASZUBSKI RADAR

> **Etap 2 (aktualny): dzienny potok na GitHub Actions – patrz [README_PL.md](README_PL.md).** Katalog `n8n/` to archiwum etapu 1 (decyzja: zamiast n8n/VPS używamy GitHub Actions).

## Etap 1 (projekt + mechanizmy)

Stan: 29.11.2026. **Nic nie jest skonfigurowane po stronie Meta, xAI, Supabase ani n8n i nic nie zostało opublikowane.**
Działające i przetestowane lokalnie: schemat SQL (PostgreSQL 17), generator banerów (sharp), wybór symbolu, weryfikacja/antyduplikacja (18 testów), import workflow do n8n 2.49.8.

| Katalog | Zawartość |
|---|---|
| `docs/` | raport etapu 1 (pkt 1–10), prompty Grok, koszty, lista kontrolna administratora |
| `sql/` | `001_schema.sql`, `002_seed_sources.sql` (210 źródeł), generator seeda |
| `sources/` | katalog źródeł `zrodla_pomorskie.csv` / `.json` + skrypt sprawdzający |
| `n8n/` | `kaszubski-radar-workflow.json` (import), `build-workflow.py` |
| `src/` | `symbols.js`, `normalize.js`, `dedupe.js`, `verify.js`, `compose.js`, `selftest.js` |
| `banner/` | `template.svg`, `themes.json`, `generate-banner.js`, `render-all.js`, `import-symbols.js`, `output/` (próbki) |

Szybki start (lokalnie):
```
npm install
npm test                                  # testy weryfikacji/antyduplikacji
node banner/import-symbols.js 01.png … 11.png   # własne symbole → banner/symbols/
node banner/render-all.js cream           # 11 banerów + arkusz kontaktowy
```
Banery: paleta **cream / granat / pomarańcz – decyzja administratora z 29.11.2026** (`BANNER_THEME=cream`, domyślnie). Prawdziwe 11 symboli są w `banner/symbols/`; arkusz: `docs/contact-sheet-cream.png`.

Sekrety: wyłącznie n8n Credentials / zmienne środowiskowe. Żadnych kluczy w plikach ani w czacie.
