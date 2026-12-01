# 1. Weryfikacja strony Facebook (29.11.2026, tylko publiczne metody, bez logowania i tokenów)

Adres: https://www.facebook.com/profile.php?id=61597095029750

## Wynik: to jest STRONA (Facebook Page, „nowe środowisko stron” / New Pages Experience), nie prywatny profil.

Dowody z publicznego kodu strony (pobranej bez logowania):
| Sygnał | Wartość | Znaczenie |
|---|---|---|
| Nazwa | „Kaszubski Radar” | zgodna |
| Kanoniczny URL | `facebook.com/people/Kaszubski-Radar/61597095029750/` | format używany przez Strony NPE bez nazwy użytkownika |
| Opis kontekstu | „**Strona** · Witryna informacyjna · Przewodnik turystyczny · Centrum społeczności” | kategorie Strony |
| `category_name` | „News & media website” | kategoria Strony |
| `is_additional_profile_plus` | `true` | profil Strony w NPE (tzw. Profile Plus) |
| `profile_plus_transition_path` | `ADDITIONAL_PROFILE_CREATION` | Strona utworzona w nowym środowisku |
| `delegate_page.id` | **1507841239073996** | „klasyczny” identyfikator Strony |
| `is_business_page_active` | `false` | brak powiązanego aktywnego konta firmowego (nie przeszkadza w API) |
| Obserwujący / opinie | 0 / „Jeszcze nie oceniono (0 opinii)” | Strona świeża, opinie istnieją tylko na Stronach |
| `graph.facebook.com/61597095029750` | „An access token is required” | bez tokena Graph nie zdradza typu – zgodnie z oczekiwaniem |

## Ważne: który ID do API?
Strony NPE mają dwa identyfikatory: ID profilu (**61597095029750**, ten z adresu) oraz ID Strony (**1507841239073996**, `delegate_page`).
Do publikacji przez Graph API należy użyć ID zwróconego przez `GET /me/accounts` (lista Stron, którymi zarządzasz) – najpewniej będzie to **1507841239073996**.
Tego nie da się potwierdzić bez tokena – to pierwszy krok administratora (lista kontrolna, pkt 2.6).

## Jak administrator potwierdza sam
1. Facebook → przełącz się na Stronę „Kaszubski Radar” → *Informacje* → *Przejrzystość strony* → „Identyfikator strony”.
2. Albo Meta Business Suite → *Ustawienia* → *Zasoby firmy* → *Strony* → ID.
3. Albo Graph API Explorer: `GET /me/accounts?fields=id,name,category,tasks` – Strona musi tam być, z zadaniem `CREATE_CONTENT`.
