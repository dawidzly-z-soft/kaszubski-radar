# Przewodnik: dostęp do publicznych Stron Facebooka przez oficjalną drogę Meta (PPCA)

> Stan na 13.12.2026. Źródła: dokumentacja Meta for Developers – *Features Reference → Page Public Content Access* (aktualizacja 1.07.2026, Features Reference 15.11.2026), *App Review submission walkthrough* (30.06.2026), *Business Verification*, *Data Deletion Request Callback*, *Graph API Reference: Page Feed* i *Event*.
> Zasada projektu: **tylko oficjalne API Meta**. Żadnego scrapingu Facebooka, automatyzacji przeglądarki ani obchodzenia zabezpieczeń. Żadnych tokenów w czacie ani w repozytorium.

## 1. Co to jest i co dokładnie dostaniemy

* **Page Public Content Access (PPCA)** to *funkcja* (feature), nie zwykłe uprawnienie. Meta opisuje ją tak: pozwala aplikacji czytać publiczne dane Stron, do których aplikacja **nie ma** uprawnień `pages_read_engagement` / `pages_read_user_content` (czyli cudzych Stron). Dozwolone użycie według Meta: *„Analyze and/or display posts and engagement on Pages”*.
* **Endpointy wymienione w dokumentacji PPCA:** `/page/feed`, `/page-post`, `/page-post/comments`. My użyjemy **tylko** `GET /{page-id}/feed` (opublikowane posty Strony: tekst, data, link do posta). Komentarzy nie czytamy.
* **Wydarzenia Facebooka (zakładka „Wydarzenia” Strony) NIE wchodzą w grę:** dokumentacja *Graph API → Event* mówi wprost: *„Access to Events on Users and Pages is only available to Facebook Marketing Partners.”* Czyli przez PPCA zobaczymy **posty** z ogłoszeniami wydarzeń, ale nie obiekty „Wydarzenie”.
* Ograniczenia endpointu `/feed` (z dokumentacji): ok. 600 opublikowanych postów na rok na Stronę, `limit` max 100, posty wygasłe niewidoczne; dane osób nie są zwracane przy tokenie innym niż token Strony. Dokumentacja radzi, by przy PPCA używać **tokenu użytkownika systemowego** (system user), żeby uniknąć limitów zapytań.

## 2. Czy to realne? (uczciwa ocena)

Funkcja **nadal istnieje** w 2026 r. i pasuje do naszego celu (czytamy publiczne posty Stron). Wymagania (z dokumentacji Meta):

1. **App Review** funkcji PPCA – bez tego aplikacja w trybie Live **nie widzi żadnych** publicznych treści cudzych Stron. Przed zatwierdzeniem aplikacja widzi tylko Strony, których administrator ma rolę (admin/developer/tester) w aplikacji.
2. **Weryfikacja firmy (Business Verification)** – dokumentacja PPCA: *„only available with business verification. You may also need to sign additional contracts”*. To jest **główna przeszkoda**: Meta weryfikuje *zarejestrowany podmiot* (firma, stowarzyszenie itp.), nie osobę prywatną.
3. Strona z polityką prywatności oraz sposób usuwania danych (patrz pkt 5).
4. Nagranie ekranu (screencast) i opis zastosowania (pkt 6–7).

**Ryzyka, o których trzeba wiedzieć:**
* Jeśli Dawid **nie ma zarejestrowanej działalności** (np. JDG w CEIDG) ani stowarzyszenia/fundacji, które mogłyby być właścicielem aplikacji, weryfikacja firmy się nie uda. (Czy Z-SOFT to działalność zarejestrowana – nie wiem; to pytanie do Dawida.)
* Nasza aplikacja jest **backendem bez interfejsu dla użytkowników** (brak logowania przez Facebooka). Recenzenci Meta „testują aplikację” – trzeba im wyjaśnić, jak to wygląda (patrz `screencast-script.md`). To zwiększa ryzyko odrzucenia, ale nie wyklucza.
* Meta ocenia ręcznie; typowe powody odrzuceń: nagranie nie pokazuje użycia funkcji, ogólnikowy opis, brak/ogólna polityka prywatności, brak instrukcji usuwania danych, niezakończona weryfikacja firmy, niezgodność odpowiedzi w formularzu z polityką prywatności.
* Decyzja zwykle w ciągu tygodnia od zgłoszenia (wg Meta), a po odrzuceniu poprawia się i wysyła ponownie.
* **Nie ma gwarancji.** Uczciwa ocena: *wykonalne, jeśli jest podmiot do weryfikacji firmy; bez podmiotu – praktycznie zablokowane.*

**Plan B (też oficjalne, bez PPCA):** poprosić organizatorów (oddziały ZKP, domy kultury, zespoły) o ogłoszenia także tam, gdzie mamy stałe źródła: kalendarz ZKP (kaszubi.pl – już mamy), e-mail/formularz do Radaru, RSS strony organizatora. Albo – jeśli administrator Strony chce – może on sam dać naszej aplikacji dostęp do swojej Strony (wtedy PPCA nie jest potrzebne, ale to też wymaga Advanced Access dla aplikacji, więc nie jest prostsze).

## 3. Co Dawid musi przygotować (lista kontrolna)

- [ ] **Podmiot do weryfikacji firmy:** pełna nazwa prawna, adres, telefon, strona WWW (HTTPS). Dokumenty akceptowane przez Meta (wg Centrum pomocy Meta *„Oficjalne dokumenty przesyłane w celu weryfikacji firmy”*): świadectwo rejestracji / statut; potwierdzenie rejestracji lub zezwolenie na działalność; dokument podatkowy wydany przez organ (samodzielnie wypełnione dokumenty podatkowe **nie** są akceptowane); firmowy wyciąg bankowy; rachunek za media – tylko dla adresu/telefonu, nie dla nazwy prawnej. Dokumenty muszą być ważne, wydane przez właściwy organ; zakryj zbędne dane osobowe. Język polski jest obsługiwany. Nazwa prawna na dokumentach musi **dokładnie** zgadzać się z nazwą w portfolio biznesowym Meta.
- [ ] **Pełna kontrola nad portfolio biznesowym Meta** (Meta Business Suite) i konto z włączonym 2FA – weryfikację może zrobić tylko administrator portfolio. (Dokumentacja deweloperska: *„only someone with an Admin role in the Business will be able to complete the verification process”*.)
- [ ] **Strona z polityką prywatności** pod publicznym adresem HTTPS, bez logowania. UWAGA: obecne `https://dawidzly-z-soft.github.io/privacy` dotyczy **gry LAZER**, nie Kaszubskiego Radaru – recenzent uzna to za niezgodne. Potrzebna osobna polityka (szkic: `privacy-policy-draft.md`) – najlepiej na domenie projektu. Meta może prosić o potwierdzenie własności domeny przy weryfikacji firmy (e-mail na domenie / weryfikacja domeny), więc własna domena jest bezpieczniejsza niż `github.io` (to moja ocena, nie zapis z dokumentacji Meta).
- [ ] **Instrukcja usuwania danych** pod publicznym adresem (szkic: `data-deletion-instructions-draft.md`) – albo callback; my dajemy stronę z instrukcją.
- [ ] **Ikona aplikacji 1024×1024** (Settings → Basic → App Icon; bez logotypów Meta).
- [ ] **Nagranie ekranu** wg `screencast-script.md` (min. 1080p, bez dźwięku jest OK – Meta nie słucha audio; podpisy/napisy po angielsku).
- [ ] **Opis zastosowania** – wklej `use-case-en.md` (każda funkcja/uprawnienie musi mieć własny, nieskopiowany opis).
- [ ] Dostęp do skrzynki **Primary Contact** aplikacji (tam przyjdą decyzje).
- [ ] **Lista Stron** (ID liczbowe), które chcemy czytać – tylko publiczne **Strony** (nie profile prywatne, nie grupy). Wpisujemy do `sources/fb_pages.json` dopiero po zatwierdzeniu. Dawid powiedział, że nie zna konkretnych – propozycja listy do przejrzenia ma przygotować Radar (oddziały ZKP, zespoły kaszubskie, domy kultury z Kaszub), a Dawid wybiera.

## 4. Kroki w panelu Meta (potwierdzone w dokumentacji Meta)

Aplikacja: istniejąca **„Kaszubski Radar BOT”** (obecnie w trybie Live – patrz uwaga o trybie na końcu).

1. **Połącz aplikację z portfolio biznesowym i zweryfikuj firmę.** Dokumentacja: *App Dashboard → Settings → Basic → Verification → Start Verification* (lub „+ Business Verification”). Jeśli portfolio jest niezweryfikowane, przycisk przenosi do Business Managera / Meta Business Suite, gdzie trzeba ukończyć weryfikację firmy (dokumenty z pkt 3). Potem wróć do *Settings → Basic* i sprawdź, że aplikacja jest połączona ze zweryfikowanym portfolio. *(Nazwy menu w Business Suite mogą się różnić – patrz Centrum pomocy Meta „Weryfikacja firmy”.)*
2. **Uzupełnij ustawienia aplikacji** w *Settings → Basic*: ikona, **Privacy Policy URL**, kategoria, Primary Contact oraz adres instrukcji usuwania danych (dokumentacja: pole *Data Deletion Request URL* w ustawieniach aplikacji – wystarczy adres strony z instrukcją *albo* adres callbacku). **App Purpose**: dokumentacja mówi „Yourself or your own business” gdy aplikacja jest dostępna tylko osobom z rolą w aplikacji, w przeciwnym razie „Clients” – dla nas (tylko my używamy aplikacji) właściwe jest „Yourself or your own business”; sprawdź, co formularz podpowiada.
3. **Wykonaj co najmniej 1 udane wywołanie API** w ciągu 30 dni przed zgłoszeniem (dane z wywołań logują się do 2 dni; do tego czasu przycisk „Request advanced access” bywa szary). Wywołania można robić Graph API Explorerem. Przed zatwierdzeniem PPCA aplikacja czyta tylko Strony, których administrator ma rolę w aplikacji – **użyj własnej Strony „Kaszubski Radar”** (Dawid jest jej adminem i adminem aplikacji): `GET /v27.0/{id-strony}/feed?fields=id,message,created_time,permalink_url&limit=5`. *Nie potwierdziłem w dokumentacji, czy takie wywołanie „odblokowuje” przycisk dla funkcji PPCA (dokumentacja mówi o wywołaniach „dla każdego uprawnienia”); jeśli przycisk pozostanie szary po 2 dniach, zapisz to i zgłoś – dalej kroki trzeba będzie dopasować.*
4. **App Review → Permissions and Features** (dokumentacja: *„Go to the App Review > Permissions and Features tab”*): wyszukaj **Page Public Content Access** i kliknij **Request advanced access**, potem **Continue the Request**. Proś **tylko** o tę jedną funkcję (nie dokładaj innych „na zapas” – to częsty powód odrzucenia).
5. **Odpowiedz na pytania „Data handling”** (pojawiają się po zatwierdzeniu weryfikacji firmy; ocena trwa do ~30 s). Odpowiadaj zgodnie z polityką prywatności – recenzenci porównują.
6. **Complete App Settings → Complete App Verification** (w formularzu zgłoszenia): w polu opisu dostępu do aplikacji wklej tekst z sekcji „Reviewer instructions” w `screencast-script.md`. Nie podawaj swoich prywatnych danych logowania – Meta testuje własnymi kontami.
7. **Usage description**: wklej `use-case-en.md` (sekcja „Text to paste”). Dołącz nagranie ekranu.
8. **Submit for Review** – zaakceptuj Platform Onboarding Terms. Decyzja: wg Meta zwykle do tygodnia. Możliwe dodatkowe umowy („You may also need to sign additional contracts”).
9. Po zatwierdzeniu: patrz pkt 6 (uruchomienie).

**Uwaga o trybie aplikacji:** dokumentacja ostrzega, że po przełączeniu aplikacji na Live bez zatwierdzonej funkcji aplikacja nie widzi publicznych treści cudzych Stron. Nasza aplikacja jest już Live (publikuje na własnej Stronie), co samo w sobie nie przeszkadza w zgłoszeniu – po prostu do czasu zatwierdzenia nie czytamy cudzych Stron.

## 5. Polityka prywatności i usuwanie danych – wymagania

* Meta wymaga, by w polityce prywatności opisać, jak użytkownik może zażądać usunięcia danych; w ustawieniach aplikacji musi być podany **albo** callback usuwania danych, **albo** adres strony z instrukcją (dokumentacja Data Deletion Request Callback + jej FAQ).
* Polityka ma być dostępna publicznie, bez logowania, i dotyczyć **tej** aplikacji (wymienić Graph API/PPCA, jakie dane, po co, gdzie przechowywane, jak długo). Szablony ogólne bez wzmianki o Facebooku są typowym powodem odrzucenia (to opinie branżowe, nie zapis z dokumentacji Meta).
* Szkice są w tym katalogu. **Nie są opublikowane.** Dawid musi: uzupełnić dane administratora (nazwa prawna, adres, e-mail), zdecydować o domenie i opublikować je sam.

## 6. Po zatwierdzeniu – jak włączyć w Radarze (nic z tego jeszcze nie jest włączone)

1. W Meta Business Suite utwórz **użytkownika systemowego** (system user) powiązanego z aplikacją, wygeneruj jego token (wg dokumentacji PPCA: token systemowy ogranicza problemy z limitami). Token wpisz **sam** jako sekret GitHub Actions `FB_PAGES_ACCESS_TOKEN` (Settings → Secrets and variables → Actions). Nie wysyłaj go w czacie, nie wpisuj do plików.
2. Dodaj Strony do `sources/fb_pages.json` (pole `page_id` – liczbowe ID; instrukcja w pliku).
3. Uruchom `node pipeline/sync-sources.js` (wgra wpisy do tabeli `sources` jako źródła nieoficjalne – każde wydarzenie nadal przechodzi weryfikację i bramkę kaszubską).
4. Ustaw zmienną repozytorium `FB_PAGES_ENABLED=true` **oraz** dopisz do `env:` w `.github/workflows/daily.yml` `FB_PAGES_ENABLED: ${{ vars.FB_PAGES_ENABLED || 'false' }}` i `FB_PAGES_ACCESS_TOKEN: ${{ secrets.FB_PAGES_ACCESS_TOKEN }}` (workflow świadomie nie został zmieniony – nic nie wystartuje bez tego kroku).
5. Zrób najpierw dry run (`mode=collect`, `dry_run=true`, `source_ids=FB-001`) i sprawdź raport.

## 7. Zasady użycia danych (nasze zobowiązania, spójne z opisem dla Meta)

* Czytamy tylko publiczne posty **Stron** (organizacji), nie profile prywatne i nie grupy; nie czytamy komentarzy; nie zbieramy danych osób.
* Z posta wyciągamy fakty o wydarzeniu (tytuł, data, miejsce, link do oryginału); wydarzenie przechodzi weryfikację i bramkę kaszubską. Posty Radaru zawsze podają źródło/link i informację o potwierdzeniu u organizatora; nie kopiujemy cudzych zdjęć ani pełnych tekstów.
* Tekst posta jest przekazywany do usługi ekstrakcji (xAI Grok API) – **trzeba to ujawnić w polityce prywatności** (jest w szkicu) i warto sprawdzić w Platform Terms Meta, czy taki przekaz do podmiotu przetwarzającego jest dozwolony dla naszego przypadku (nie zweryfikowałem tego punktu).
