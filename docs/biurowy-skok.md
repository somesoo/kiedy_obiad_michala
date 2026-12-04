# Biurowy Skok

Express + `node:sqlite`, Node 22+, bez bundlera i nowych zależności.
Gra: `/skok`. Panel: `/skok/admin`. Wordle: `/wordle`.
Wspólna mapa i interakcje: `lib/heist-map.js`, `lib/heist-social.js`, `public/heist-board.js`, `public/heist-board.css`, a rysunek biura `public/heist-office.js` i `public/heist-office.css`.
Stare `/`, `/snakes` i `/snakes.html` przekierowują do Skoku.

## Migracja po wdrożeniu

Nowa gra jest domyślnie włączona. Pierwszy restart nowego kodu automatycznie:

1. Tworzy spójną kopię `michal.db` i `snakes.db` w `db/backups/przed-skokiem-<czas>/`.
   Rotacja trzech kopii dziennych jej nie usuwa. Błąd kopii przerywa migrację.
2. W jednej transakcji archiwizuje aktualny sezon węży i zapisuje znacznik
   `heist_migration_v1`. Do finału trafia każde istniejące konto, także spoza podium.
3. Zachowuje konta, tokeny, nicki, zdjęcia, wcześniejsze medale i kupione kostiumy,
   w tym skiny wsparcia. Skok ma saldo bazowe 0 coins; wynik i saldo węży pozostają bez zmian w starej bazie i archiwum. Niewykorzystane
   sztuki Extra Move są jednorazowo wymieniane po 10 coins, osobno ponad saldo bazowe.
4. Pozostawia historyczne `sl_*`; nowa gra zapisuje się w `snakes.heist_*`, w tym samym
   `snakes.db`. Blokuje stare ruchy, sklep, zmianę sezonu i reset, również z otwartych
   kart i starego panelu. Nie rozlicza starego bossa karą ani nie rozpoczyna nowego.

Kolejne restarty nie archiwizują ponownie sezonu i nie powielają coins ani biletów.
Produkcyjne awatary nadal korzystają z `public/avatars/`.

**Nie wgrywaj testowej bazy na produkcję.** Zawiera rozgrywki QA, obejrzane koronacje
i zmienione godziny. Wdrożenie ma wykonać migrację na aktualnej bazie produkcyjnej.

## Koronacje i tygodnie

Niewidziane finały węży tworzą kolejkę od najstarszego do najnowszego; po nich pojawiają
się finały Skoku. Nowe konto nie ogląda cudzych starych sezonów. Potwierdzenie następuje
po przycisku „Gramy dalej” i udanym zapisie na serwerze. Błąd połączenia pozostawia
podium otwarte. Pamięć jest na gracza, niezależnie od przeglądarki.

Tydzień ma klucz poniedziałku w strefie Europe/Warsaw. Zwykle zamyka się w piątek
o końcu godzin gry; z włączonymi weekendami w niedzielę. Termin ustala pierwsze wejście
w danym tygodniu i nie przesuwa się po zmianie godzin. Przy remisie rozstrzyga stałe ID
konta. Ranking zamkniętego tygodnia jest zdjęciem wyników.

Nowy tydzień zeruje punkty. Coins, garderoba, tytuły i medale zostają.
Po zamknięciu godzin gry aktywne torby zabezpieczają się automatycznie, również po
zamknięciu przeglądarki. Scheduler i żądania gry wykonują to samo rozliczenie, więc
przestój przez weekend nie gubi wyniku. Łup należy do tygodnia rozpoczęcia skoku.

## Reguły

- Mapa ma n+5 miejsc łącznie ze startem, rozdzielonych między pokoje. Recepcja jest bezpieczną poczekalnią dla wszystkich; nie blokuje dołączania. n to różni gracze, którzy wykonali ruch w wężach, wpisali próbę Wordle lub zagrali w Skok przez siedem dni kończących się dniem utworzenia mapy (włącznie). Zaczęte puste skoki i skoki z `is_demo=1` nie zawyżają n. Układ zapisuje się w `heist_maps` na cały tydzień. Pokoje mają coraz mniej miejsc ku sejfowi; dla n=9 pojemności wynoszą 4→3→3→2→1 oraz start. Po zmianie tygodnia pozycje są przenoszone do odpowiednich pasów nowej mapy.
- Atak: wybierz mróz/klątwę nad planszą, następnie kliknij podświetlonego rywala w bezpośrednio połączonym pokoju. Własny pokój i dalsze pokoje są poza zasięgiem. Serwer ponownie sprawdza zasięg; zakup i rzut są atomowe, błędny cel nie kosztuje coins ani przedmiotu. Taki sam zasięg obowiązuje psikus.
- Trzy darmowe skoki dziennie, w każdym do pięciu wejść. Po ich wykorzystaniu czwarty można
  kupić za 100 coins (raz dziennie); zakup i start są jedną atomową akcją, więc brak coins
  nic nie pobiera. Bonusy (Wordle, biuro) nie dają kolejnego skoku. Darmowy gadżet zostaje
  jeden na dzień, wspólny dla wszystkich skoków.
- Do 5 wejść w skoku; ostrożne lub odważne wejście do dowolnego innego pokoju wspólnej mapy. Serwer pokazuje bazowe ryzyko i zakres
  nagrody przed decyzją. Warunki dnia są wspólne, losowania i łup niezależne.
- Można wyjść z całą torbą po każdym udanym wejściu. Wpadka zachowuje 25% dotychczasowej
  torby, zaokrąglone w dół. Piąty pokój zabezpiecza wszystko.
- Jeden darmowy gadżet dziennie: skaner (−15 pp ryzyka następnego wejścia), dym (zachowanie
  60% torby przy wpadce w tym skoku), psikus (+8 pp ryzyka jednego wejścia znajomego).
  Jedna osoba otrzymuje najwyżej jeden psikus dziennie; nie zabiera on tur.
  Publiczny dziennik nie ujawnia celu.
- Pionki zostają w pokojach między skokami. Wejście na wolne miejsce nie zbija nikogo. Dopiero wejście do pełnego pokoju zbija wybranego rywala do Lobby.
  Jeśli ma niewykorzystane wejścia, może stamtąd kontynuować skok. Atakujący przejmuje do 20 łupu z torby albo do 10 coins z pustej
  torby i daje osobno 10 pkt. Zabezpieczone punkty ofiary nie maleją. Recepcja jest
  bezpieczna. Jedno zbicie danej osoby przez danego gracza dziennie, najwyżej trzy
  zbicia jednej osoby dziennie w całym biurze. Gracz wybiera cel, jeśli w pokoju stoi
  więcej osób; bez wyboru pierwszeństwo ma najbogatsza torba.
- Sklep: mróz 30 coins, klątwa 20, tarcza 55. Mróz zużywa jedno z pięciu wejść bez
  nagrody. Klątwa: dodatkowe 15 pp ryzyka, połowa nagrody, cofnięcie kosztem wejścia
  lub przelew 25 coins do rzucającego (także w dług). Tarcza blokuje jedno zbicie lub
  atak. Efekty czekają na ruch rywala, również po zmianie dnia. Cel i wariant nie są
  publiczne do odpalenia; tarcza jest widoczna tylko właścicielowi do blokady.
  Dzienny limit na ofiarę: jeden mróz i dwie klątwy; kolejka najwyżej dwóch efektów.
  Od danego rzucającego jeden atak każdego typu na osobę dziennie.
- Garderoba: zimowa kolekcja Skoku (8 kostiumów, 120–220 coins) kupowana coins Skoku;
  kupiony kostium od razu jest założony. Kostiumy z sezonów węży można nosić, ale nie kupić.
- Cel sejfu domyślnie n×750 (wcześniej n×400 przy jednym skoku dziennie; dane z 1–3.12 w
  komentarzu `VAULT_PER_PLAYER`); tydzień już utworzony zachowuje swój cel.
- Zabezpieczony łup daje równocześnie pkt i coins. Coins służą atakom, obronie i kosmetyce;
  zakup nie zmienia punktów. Dotychczasowa garderoba i ekwipunek nadal działają.
- Wordle daje 10 coins w tej samej transakcji co wygrana. Bonus za obecność w biurze to również 10 coins, raz dziennie; używa istniejącej
  konfiguracji sieci biura i zaufanych proxy; odbiór sprawdza adres ponownie na serwerze.
- Cel wspólnego sejfu bazuje na aktywności z siedmiu dni przy ustaleniu planszy; można go zmienić w panelu.
  Otwarcie daje raz 50 coins każdemu uczestnikowi tygodnia, także dołączającemu później.
  Nie daje punktów do rankingu.
- Identyfikator żądania i wersja stanu chronią przed podwójnym naliczeniem i starą kartą.

Mapa pokazuje pokoje, połączone korytarze, awatary z garderobą, niesiony łup i dostępne
przejścia. Zmiany pozycji są animowane; zbicia, mróz, klątwy i tarcze mają osobne efekty
oraz komentarz. Efekt na mapie znika po 850 ms, okienko akcji po 3,2 s, toast po co najmniej 3,5 s (jak w wężach; dłuższy tekst dłużej). Publiczne zdarzenia nie ujawniają oczekujących celów. Historia pięciu
wejść pokazuje także wejście stracone przez mróz lub cofnięcie.

Zasady i opisy PL/EN są edytowalne w nowym panelu. Stare teksty węży pozostają osobno.
Discord używa istniejącego webhooka i osobnych przełączników: zbicia i odbite ataki,
mróz i klątwy, podsumowanie dnia, tygodniowe podium, wspólny sejf. Rzucenie czaru
nie ujawnia celu ani wariantu; komunikat o odpaleniu nazywa już ofiarę. Po restarcie po godzinie podsumowania nie wysyła
wstecz dzisiejszego raportu.

## Testy na kopii danych

`npm test` sprawdza reguły, migrację, koronacje, ekonomię i granice czasu.
Składnię zmienionych skryptów sprawdzaj także przez `node --check`.

Zachowaj osobno nietknięty oryginał obu baz. Pracuj na drugim egzemplarzu:

```sh
GAME_DATA_DIR=/pełna/ścieżka/do/roboczej-kopii \
GAME_AVATARS_DIR=/pełna/ścieżka/do/testowych-awatarów \
PORT=31536 ADMIN_PASSWORD=hasło-lokalne \
DISCORD_WEBHOOK_URL= SNAKES_DISCORD_WEBHOOK_URL= node server.js
```

Katalog `GAME_DATA_DIR` musi zawierać oba pliki `.db`. Zawierają tokeny użytkowników
i hasła Wordle, dlatego przechowuj je w ignorowanym `db/`; raportuj tylko statystyki.

Kontrolę HTTP uruchom **raz na świeżej roboczej kopii**, po starcie lokalnego serwera:

```sh
HEIST_TEST_ADMIN=hasło-lokalne node test/check-production-copy.js \
  /pełna/ścieżka/do/nietkniętego-oryginału \
  /pełna/ścieżka/do/roboczej-kopii http://127.0.0.1:31536
```

Sprawdza zachowanie danych, potwierdza koronacje wszystkich kont i rozgrywa turę QA.
Zmienia godziny i adresy biura w kopii. Przyjmuje tylko lokalny adres; nie wypisuje
tokenów ani odpowiedzi Wordle.

Kopia produkcji pobrana 28.11.2026 zawierała 39 kont, 22 stany węży, 2567 ruchów
i dwa zakończone sezony. Aktywny: `klasyka`. Kontrola migracji objęła wszystkie 39 kont.

## Wycofanie

Przy zatrzymanym procesie wróć do poprzedniej wersji kodu i przywróć **oba** pliki
z chronionej kopii `przed-skokiem-*`, następnie uruchom poprzednią wersję.
Samo przywrócenie starej bazy pod nowym kodem uruchomi migrację ponownie.
Przywrócenie odrzuca postęp po wykonaniu kopii.

`HEIST_ENABLED=0` służy do lokalnej kontroli starego trybu; nie zastępuje pełnego
wycofania kodu i danych.

## Analiza balansu

Raport: [balans](balance/report.md), samodzielny podgląd: `docs/balance/report.html`.
Reprodukcja (źródłowe bazy otwierane wyłącznie do odczytu):

```sh
node scripts/balance/run.js /ścieżka/do/nietkniętego-źródła
node scripts/balance/candidate.js /ścieżka/do/nietkniętego-źródła
node scripts/balance/verify.js
MPLCONFIGDIR=/tmp/skok-mpl python3 scripts/balance/report.py
```

Model jest sprawdzany przeciw rzeczywistym transakcjom SQLite. Wariant porównawczy
z raportu nie zmienia automatycznie parametrów gry.

## Motyw grudniowy

Mapa to rysunek biura (`public/heist-office.js`): przekrój budynku od ulicy na trzech poziomach (piwnica, parter, piętro) w rzucie ukośnym, rysowany w całości przez przeglądarkę. Statyczna część SVG powstaje raz; przy odświeżeniu zmieniają się tylko sloty (kółka miejsc), trasy do sąsiednich pokoi, plakietki obłożenia i pionki. Pionki to HTML (`slPawnHtml`, z kostiumami) położony nad SVG; pozycję liczy rzut punktu na podłodze pokoju, a ruch innego gracza jest animowany wzdłuż prawdziwej trasy korytarzem i schodami. Pokoje spoza gry (Handlowcy, Pre-Sales, SOC, Wdrożeniowcy, Volt, Marketing, Łukasz i tylny rząd) są wyszarzonym tłem. Kliknięcie pokoju (albo zakładki pod mapą) wybiera go, a decyzja o wejściu (🤫 Po cichu / 🔥 Na całość) siedzi w karcie wybranego pokoju pod mapą; na rysunku przyciski byłyby za małe. Panel po prawej prowadzi nowe osoby trzema krokami i ma przycisk „Uciekaj z łupem”; na wąskim ekranie start i ucieczka siedzą w przyklejonym pasku na dole.

Przybliżanie (kółko, dwa palce, przyciski, 📍 do własnego pionka) działa tylko w przeglądarce. Poziom szczegółów zależy od wielkości na ekranie: obrys z jedną-dwiema rzeczami i slotami, potem meble, z bliska ozdoby, tylny rząd i niespodzianki. Sufit wybiera heurystyka mocy urządzenia i pomiar klatek przy przesuwaniu; gracz może go zmienić („Szczegóły: auto/oszczędne/pełne”, `localStorage.heist_map_detail`). Na telefonie mapa startuje przybliżona do własnego pokoju; jednym palcem w pionie przewija się strona. Przy pierwszej wizycie pulsuje „+” i pokazuje się dymek o niespodziankach (`localStorage.heist_map_zoom_hint`).

## Pokoje biura i Lobby

Pomieszczenia w grze: Lobby (przybudówka wejścia na parterze), Kuchnia i Sala Konferencyjna (piwnica), Serwerownia (parter), Sekretariat i Biuro prezesa (piętro). Id pokoi są te same co w v4 (dawny „Korytarz na piętrze” to dziś Sekretariat, id 3). Lobby mieści do 12 widocznych pionków, resztę pokazuje „+N”.

Lobby pokazuje innych graczy stojących na pozycji 0, którzy zagrali w Wordle, węże lub Skok w ostatnich trzech dniach kalendarzowych (dzisiaj i dwa poprzednie dni, Europe/Warsaw). Osoba z wyższego pokoju nie jest powielana w Lobby. Właściciel otwartego widoku ma zawsze własny pionek. Na rysunku Lobby mieści 12 pionków; resztę otwiera przycisk „+N” z pełną listą. Liczba miejsc n+5 nadal opiera się na osobnej tygodniowej aktywności.

## Plansza taktyczna v5 (rysunek biura)

Połączenia (od mapy v6): **z każdego pokoju jednym krokiem do każdego innego**, `links` w `TACTICAL_ROOMS` to pełny graf bez pętli. Rysunek prowadzi trasę korytarzem na jednym poziomie, a między poziomami schodami wskazanymi w `VIA` (`public/heist-office.js`; para spoza `VIA` na różnych poziomach poszłaby kręconymi). Jedyny warunek wejścia, który został: Biuro prezesa dopiero jako `CEO_MIN_ENTRY` (3.), 4. albo 5. wejście skoku (`E.roomOpenAt`, sprawdzane w `explore` na serwerze; stan niesie `locked` i `min_entry`, a UI rysuje taką trasę na czerwono kropkami). Zasięg mrozu, klątwy i fałszywego tropu wyznacza osobne pole `near` — stare połączenia według budynku (Lobby ↔ Sala, Serwerownia; Kuchnia ↔ Sala, Serwerownia; Sala ↔ Serwerownia; Serwerownia ↔ Sekretariat; Sekretariat → prezes; z prezesa do wszystkich). Zbicie zostaje przy `links`, bo dzieje się przy wejściu. Zapisany układ tygodnia w wersji 3–5 jest przy pierwszym odczycie podmieniany na v6 bez przestawiania pionków (`lib/heist-map.js`). Stawki pokoi zostały bez zmian; po tej zmianie warto ponownie przepuścić `scripts/balance/tactics.js`.

`lib/heist-engine.js`: `TACTICAL_ROOMS` określa połączenia, łup i zagrożenie. `roomPlan` dodaje wspólny modyfikator dnia oraz +3 pp czujności za każde wykonane wejście. Lobby nie daje łupu, nie losuje wpadki; udany powrót do niego zabezpiecza torbę i kończy skok. Mróz lub cofnięcie mogą zużyć wejście przed dojściem. Ręczne bankowanie nadal pozostawia pionek w aktualnym pokoju.

Kuchnia: bazowo 20–34 łupu / 8% zagrożenia. Sala: 36–60 / 16%. Sekretariat: 14–26 / 12%. Serwerownia: 65–100 / 30%. Biuro prezesa: 95–140 / 40%. To wartości przed modyfikatorem dnia, czujnością i wyborem ostrożnego lub odważnego wejścia. UI pokazuje gotowe wartości dla każdego celu. Serwer ponownie wylicza nagrodę i ryzyko z celu ruchu.

Dym zabezpiecza 60% torby przy wpadce; zwykła wpadka 25%. Nowy domyślny cel sejfu to `max(1,n) × 400`; ustawienie administratora ma pierwszeństwo, wcześniej rozpoczęty tydzień zachowuje swój zapisany cel. Układy v3 i v4 są aktualizowane do v5 w miejscu (`lib/heist-map.js`) bez zmiany identyfikatorów, pozycji, coins i koronacji; sprawdzone na kopii produkcji 3.12.2026. Wersja stanu rośnie, więc stara karta nie wykonuje ruchu według dawnych połączeń.

Aktualne sprawdzenie strategii: `node scripts/balance/tactics.js` i `docs/balance/tactics.json` (milion przebiegów oraz dokładny solver, bez przeciwników). `node scripts/balance/verify.js` porównuje szybki model z silnikiem SQLite. Poprzedni raport opisuje wcześniejsze, liniowe reguły; nie jest oceną bieżącej planszy.

Zbicie zawsze przenosi ofiarę do Lobby (pozycja 0), także gdy atakujący przyszedł z wyższego pokoju. Samo zbicie nie kończy aktywnego skoku ofiary ani nie zużywa jej wejścia; zachowuje pozostałą torbę po przelewie łupu i może kontynuować z Lobby. Zakończony wcześniej skok nie jest otwierany ponownie. Tarcza nadal zatrzymuje ofiarę na miejscu i odsyła atakującego do jego pokoju.

## Prezent od Mikołaja (grudzień 2026)

`lib/heist-gift.js`, tabela `snakes.heist_gifts` (jeden wiersz na dzień). Pierwsze żądanie dnia (albo tik schedulera, przez `settleInside`) losuje porę między 9:00 a 15:00, przyciętą do godzin gry, i pokój 1–5 (nigdy Lobby). Dzień bez gry dostaje wiersz bez prezentu. Do chwili zrzutu stan niesie tylko `status: 'pending'` i okno 9–15, bez pokoju i godziny. Prezent zgarnia pierwsze **udane** wejście do pokoju (wpadka, mróz i cofnięcie się nie liczą; warunek `claimed_by IS NULL` rozstrzyga wyścig). Daje tylko punkty do tygodnia (`heist_points`, rodzaj `gift`): Kuchnia 25, Sekretariat 30, Sala 35, Serwerownia 45, Biuro prezesa 60. Nigdy coins. Front: baner nad mapą, plakietka na pokoju, okienko „Prezent spadł!” raz dziennie na urządzenie (`localStorage.heist_gift_flash`), wpis `gift` w dzienniku. Zmiana godzin gry w trakcie dnia nie przelosowuje już zapisanego prezentu.

## Godziny obu gier

Skok i Wordle działają pon–pt od 8:00 włącznie do 20:00 wyłącznie (Europe/Warsaw, CET/CEST). Poza tym oknem nie ma wejść, ataków, gadżetów, odbioru bonusu biurowego ani prób Wordle. Stan, rankingi i koronacje można oglądać cały czas. O 20:00 niezakończone skoki zabezpieczają torbę; Wordle blokuje klawiaturę. Finał tygodnia jest w piątek o 20:00.

Migracja `play_hours_weekdays_8_20_v1` ustawia okno raz także na istniejącej bazie (usuwa testowe 0–24 i weekendy), aktualizuje termin bieżącego niezakończonego tygodnia, zachowuje archiwalne finały i wyniki. Późniejsze świadome ustawienia administratora pozostają po restarcie. Obie gry czytają `slPlayHours`; domyślne wartości są w `lib/time.js`.

## Niespodzianki w mapie (grudzień 2026)

W rysunku biura schowane są trzy niespodzianki (`EGGS` w `lib/heist-engine.js`, rysunki w `public/heist-office.js` pod tymi samymi id): plakat „This is fine.” na regale u Łukasza, szczur na szafie w serwerowni i ślimak na talerzu na wyspie w kuchni. Widać je tylko przy pełnym przybliżeniu (od wielkości na ekranie, nie od mocy komputera) i nic ich nie zdradza z daleka: bez gwiazdek i podpowiedzi (decyzja właściciela). Kliknięcie wysyła akcję `egg`; pierwsza w tygodniu rankingu daje `EGG_POINTS` (5) pkt w `heist_points` (rodzaj `egg`), tylko pkt, nigdy coins. Znalezione zapisuje `snakes.heist_eggs (player_id, week, egg)`, więc licznik „Niespodzianki x/3” jest ten sam na każdym urządzeniu i zeruje się z nowym tygodniem. Publiczne zdarzenie i wpis w dzienniku mówią tylko, że ktoś coś znalazł, bez nazwy i miejsca. Akcja działa także poza godzinami gry; w zamkniętym tygodniu jest odrzucana.

