# Kiedy obiad Michała — notatki dla Claude

Biurowe gry dla ~15 osób. Express + SQLite (`node:sqlite`), front to czysty JS/HTML/CSS
w `public/` — **bez bundlera i bez kroku budowania**. Wdrożenie: pm2 na małym VPS-ie,
właściciel przeładowuje ręcznie. Domyślny tryb po wdrożeniu to **Biurowy Skok** pod
`/skok`; `/` i stare `/snakes` przekierowują do niego. Wordle nadal działa pod `/wordle`;
odgadnięte hasło daje 10 coins w Skoku.

## Biurowy Skok — przejście z węży (28.11.2026)

Opis migracji, reguł, testowania i wycofania: `docs/biurowy-skok.md`.
`lib/heist-engine.js` to reguły i czas, `lib/heist.js` to stan, transakcje, migracja i API,
`public/heist.{html,js,css}` to gra, `public/heist-admin.*` to panel `/skok/admin`.
Nowe tabele `snakes.heist_*` żyją w dotychczasowym `snakes.db`.
Wspólna mapa i walka między graczami: `lib/heist-social.js`,
`public/heist-board.js` i `public/heist-board.css`. Obowiązują trzy darmowe skoki dziennie,
każdy do 5 wejść, i czwarty za coins (`EXTRA_RUN_PRICE`, kolumna `heist_daily.extra_runs`;
zakup i start to jedna akcja `start` z `buy_extra`). Mróz i cofnięcie zużywają wejście, a nie tylko dodatkowy klik.
Pozycje zostają między skokami. Zbicie przesuwa rywala i PRZELEWA łup albo coins;
osobne 10 pkt zapisuje się w `heist_points`. Efekty czekające są prywatne.
Nie dodawaj celu lub wariantu do publicznych zdarzeń przed odpaleniem.

**Pierwszy start automatycznie zamyka aktualny sezon węży**, po wykonaniu chronionej
kopii obu baz. Każde istniejące konto dostaje koronację. Flaga `heist_migration_v1`
zapobiega ponownemu zamknięciu przy restarcie. Konta, tokeny, zdjęcia, garderoba, medale i historia zostają. Skok zaczyna się od 0 coins, stare saldo zostaje w wężach; stare bilety są jednorazowo wymieniane po 10 coins. Stare mutujące API
gry jest zablokowane. Do testów ustaw `GAME_DATA_DIR` na osobną ROBOCZĄ kopię.
Nigdy nie podmieniaj produkcji kopią z rozegranymi turami QA.

Koronacje są kolejką, a nie tylko ostatnim sezonem. Potwierdzenie zapisuje się na
serwerze po obejrzeniu. Tygodniowe wyniki są zdjęciem; coins zostają.
Wspólne rozliczenie przy żądaniu i w schedulerze zabezpiecza torby oraz zamyka tygodnie
także po przestoju. Wordle przyznaje 10 coins **wewnątrz swojej transakcji**, więc
`heist.grantWordle` nie może otwierać zagnieżdżonej.

`npm test` sprawdza nowy tryb. `test/check-production-copy.js` sprawdza HTTP na lokalnej
kopii produkcji i potwierdza koronacje wszystkich kont. Historyczne sekcje o wężach
poniżej opisują ich archiwalny kod; nie przywracaj ich schedulera lub mutacji w nowym
trybie. Awatar i warstwy kostiumu współdzielą `public/sl/pawn.js`.

## Mapa modułów

`server.js` (~1800 linii) to **rdzeń i miejsce spinania**: Express, baza, logowanie graczy,
wersjonowanie frontu, schemat i migracje Snakes, stan gracza, rzut kostką i podpięcie
modułów. Reszta siedzi w fabrykach:

| Plik | Co | Podpięcie w `server.js` (szukaj) |
|---|---|---|
| `lib/time.js` | czas Warszawy, dni robocze (czyste funkcje) | `require('./lib/time')` |
| `lib/wordle.js` | cały Wordle: schemat, hasła, słownik, trasy, Discord | `require('./lib/wordle')` |
| `lib/activity.js` | dziennik: zapis, klucze tur, moderacja + trasy dziennika | `require('./lib/activity')` |
| `lib/board.js` | **silnik planszy**: aktywny sezon, pola, ruch, rozstaje, zbicia, payload | `require('./lib/board')` |
| `lib/discord.js` | szyna zdarzeń Discorda (`slEmit`, przełączniki) | `require('./lib/discord')` |
| `lib/boss.js` | walka z bossem (schemat, rozliczenia, trasy, scheduler) | `const boss = require` |
| `lib/costumes.js` | kostiumy i skiny wsparcia | `const costumes = require` |
| `lib/seasonal.js` | kocioł, drzwi, cukierki (`events` z pliku planszy) | `const seasonal = require` |
| `lib/crowning.js` | zamknięcie sezonu: archiwum, medale, ukoronowanie | `const crowning = require` |
| `lib/backups.js` | kopie bazy o 7:30 (3 wstecz), przywracanie przez restart | `backupsLib` (przed `new DatabaseSync`) |
| `lib/shop.js` | power-upy, klątwy, cennik z rankingu, tarcza + trasy sklepu | `require('./lib/shop')` |
| `lib/office.js` | bonus za biuro: adres klienta, adresy biura, odbiór, karta w panelu | `const office = require` |
| `lib/content.js` | teksty z panelu (regulamin, opisy, pasek, stopka) obu gier, PL i EN, zmienne `{…}` | `require('./lib/content')` |
| `routes/snakes-admin.js` | reszta panelu admina Snakes | `require('./routes/snakes-admin')` |
| `lib/seasons.js`, `boards/*.js` | format i walidacja planszy, pliki sezonów | `require('./lib/seasons')` |

**Fabryka** = `require('./lib/x')({ db, transaction, … })`: moduł dostaje helpery ze
`server.js` zamiast importować je z powrotem (inaczej byłby cykl importów, a przy jednym
pliku bazy dwa uchwyty to „database is locked"). Zwraca to, czego potrzebuje reszta, a
`server.js` rozpakowuje to w `const { … } = require(…)(…)`.

**Kolejność podpięć ma znaczenie (TDZ).** Dawniej wszystko było hoistowanymi funkcjami
w jednym pliku, więc migracja przy starcie mogła wołać funkcję zdefiniowaną niżej. Eksport
fabryki to `const` — przed linią podpięcia rzuca `ReferenceError`. Stąd zasady:
- kod wykonywany przy starcie (IIFE migracji, aktywacja planszy) może wołać tylko to, co
  podpięto WYŻEJ (albo hoistowane funkcje z `server.js`, które same tego nie robią),
- zależności fabryki muszą istnieć w chwili podpięcia; po coś, co powstaje później, sięga
  się przez hoistowaną funkcję-pośrednika (wzorzec: `slBonusesOff()` → `seasonal`),
- **zmiennego stanu nie przekazuje się wartością**: aktywny sezon ma tylko jeden właściciel
  (`lib/board.js`) i czyta się go przez `slCurrentBoard()`, a zmienia przez `slSetBoard()`.

Obie strony graczy ładują w `<head>` warstwę językową: `public/i18n.js` + słowniki
`public/i18n/en-*.js` (patrz „Teksty z panelu i wersja angielska"). Lista jest w `I18N_SCRIPTS`
w `server.js`. Front Snakes to kilka zwykłych `<script>` (kolejność w `snakes.html`): biblioteki rysunków
`public/sl/art-effects.js` (`SL_EFFECTS`), `art-decor.js` (`SL_DECOR`), `art-costumes.js`
(`SL_COSTUME_ART`), potem `sl/board.js` (rysowanie planszy i pionka), `sl/activity.js`,
`sl/boss.js`, `sl/ranking.js`, a na końcu `public/snakes.js` (rdzeń: stan, API, logowanie,
rzut, sklep; woła `init()`). Pliki dzielą globalne nazwy, więc **kod wykonywany przy
wczytaniu pliku może sięgać tylko po ten plik i wcześniejsze** (listener z `openWardrobe`
podanym wprost w pliku ładowanym przed jego definicją rozsypie stronę; strzałka
`() => openWardrobe()` jest bezpieczna). Nowy plik frontu dopisz do `snakes.html` **i** do
`SNAKES_SCRIPTS` w `server.js` — inaczej nie wejdzie do `?v=` i przeglądarki zostaną przy
starej wersji.

## Jak dodać nowy sezon (planszę)

1. `boards/<id>.js` — kształt, drabiny, węże, bonusy, `events`, `view`, `special_boss`;
   wzorce: `boards/default.js` (siatka), `boards/halloween.js` (układ swobodny). Z flagą
   `testing: true`, dopóki nikt na nim naprawdę nie gra (patrz niżej).
2. `public/themes/<motyw>.css` — kolory i style efektów (`fx-<nazwa>` na `<body>`).
3. Nowe ozdoby → wpisy w `SL_DECOR` (`public/sl/art-decor.js`), nowe efekty → `SL_EFFECTS`
   (`art-effects.js`), nowe kostiumy → katalog w `lib/costumes.js` + rysunek pod tym samym
   id w `SL_COSTUME_ART` (`art-costumes.js`). Payload niesie tylko nazwy, nieznane są pomijane.
4. Nowy RODZAJ pola albo nowa reguła ruchu → `lib/board.js` (`slResolveTileEffect`) i
   rysowanie w `public/sl/board.js`; nowa mechanika sezonowa → `lib/seasonal.js`.
5. Restart serwera (plansza z błędem nie trafi na listę, powód w logu) i przełączenie w panelu.

**Nie ma testów, lintera ani CI.** Każda zmiana musi być sprawdzona ręcznie (patrz
„Jak testować"). To główny powód, dla którego duże refaktory są tu złym pomysłem.

## Co jest w środku

| Obszar | Gdzie | Stan |
|---|---|---|
| **Snakes & Ladders** (prefiks `sl*`) | `server.js` + moduły z „Mapy modułów", `public/snakes*`, `public/sl/` | **aktywna gra, tu idzie cała praca** |
| **Sezony planszy** | `boards/*.js`, `lib/seasons.js`, `public/themes/` | plansza = plik; admin przełącza sezon |
| **Zamknięcie sezonu** | `lib/crowning.js`, `slCloseSeasonAndInstall` w `server.js` | archiwum rankingu, medale, podium, wszyscy od zera |
| **Mechaniki sezonowe** | `lib/seasonal.js`, `events` w pliku planszy | kocioł, cukierek albo psikus, polowanie na cukierki |
| **Kostiumy** | `lib/costumes.js`, `SL_COSTUME_ART` w `public/sl/art-costumes.js` | kosmetyka pionka za coins, działa w każdym sezonie |
| **Walka z bossem** (co-op) | `lib/boss.js`, panel w `public/sl/boss.js` | wydzielona z `server.js`; przebudowana mechanika nagród |
| **Wordle po polsku** | `lib/wordle.js`, `public/app.js`, `wordle.html`, `wordle-admin.html` | **przerwa 2026-08-31 → 2026-10-26 8:00** (`GAME_END_AT` → `GAME_RESUME_AT`), potem gra jak dawniej, a **wygrana daje Extra Move w Snakes** (patrz „Wordle → Extra Move"). Strona pod `/wordle`, panel pod `/wordle/admin`, API pod `/api/wordle/*`. `/` i stare `/admin` przekierowują (na `/snakes` i `/wordle/admin`). |
| bukmacherka mundialowa | — | usunięta, został tylko `DROP TABLE` i ~540 linii martwego CSS w `style.css` |

Baza: `db/michal.db` z **`ATTACH`** `db/snakes.db` jako schemat `snakes`. Katalog `db/`
jest w `.gitignore` — baza produkcyjna żyje tylko na serwerze.

**Kopie zapasowe** (`lib/backups.js`): codziennie o 7:30 czasu Warszawy (przed otwarciem gry)
`VACUUM … INTO` obu plików do `db/backups/<data>_<godzina>/`, trzy ostatnie. Serwer, który
o 7:30 nie działał, robi dzisiejszą kopię zaraz po starcie (godzina w nazwie jest prawdziwa).
Przywrócenie (karta w panelu albo `node lib/backups.js restore <nazwa>`) zapisuje znacznik
`db/backups/RESTORE` i kończy proces; pm2 go podnosi, a `applyPendingRestore()` — **przed**
otwarciem bazy — odkłada obecny stan do jednej kopii `przed-przywroceniem_*`, kasuje
dzienniki `-journal`/`-wal` i kopiuje pliki kopii. Uchwytu `db` nie da się podmienić w locie,
stąd restart. To jest dzisiejszy sposób na **cofnięcie dnia**: cofa wszystko, także skutki
dla innych graczy, ale też wszystko inne po 7:30. Kopie leżą na tym samym dysku co baza.

## Sezony planszy — plansza to plik, nie kod

Kształt planszy, drabiny, węże, bonusy i motyw żyją w `boards/<id>.js` (format i walidacja:
`lib/seasons.js`, wzorzec: `boards/default.js`). Każdy sezon zostaje w repo, żeby dało się
go odpalić ponownie. Admin przełącza sezon w panelu (`POST /api/snakes/admin/season`),
a aktywny siedzi w `sl_meta.active_board`.

**Stan wdrożenia (30.09.2026):** produkcja gra na **Nocy Duchów** (`halloween`); pierwszy
sezon „Snakes Game" (`default`, klasyczna 7×7) jest zamknięty. Na listopad czeka **sezon 3
„Klasyka"** (`boards/klasyka.js`, już `testing: false` — gotowy, właściciel przełącza go sam
na koniec października): ten sam układ co `default` (przepisany, nie przez `require`), bez
`special_boss` i bez `events` — wraca zwykła rotacja bossów z eskalacją po wygranej i ulgą
po przegranej. Flaga `testing` w
`boards/halloween.js` stoi na `false`, więc każda zmiana liczby pól albo numerów to
ruszanie żywej gry (pozycje, cukierki na polach, historia ruchów) — potrzebna migracja.
Nowy sezon w przygotowaniu dostaje `testing: true`, dopóki nikt na nim naprawdę nie gra. Serwer przy starcie krzyczy
w logu, gdy liczba pól sezonu bez `testing` się zmieniła.

- **Liczba pól jest zmienna** — rozmiar zawsze przez `slBoardSize()`, nigdy ze stałej.
- `sl_board` to **lustro** aktywnego pliku, reseedowane przy każdym starcie. Poprawka w pliku
  wchodzi po restarcie. Plik z błędem nie trafia na listę, powód jest w logu.
- **Zmiana sezonu domyślnie ZAMYKA sezon** (patrz „Zamknięcie sezonu" niżej): wszyscy od zera.
  Bez zamykania (`close: false`, tylko na pomyłki i testy) wszyscy stają na polu 0
  (`abs_pos = laps × nowy rozmiar`), a okrążenia, punkty, coins i ekwipunek zostają.
  W obu wariantach `season_move_floor` zapamiętuje ostatni ruch starej planszy i cofanie ruchu
  oraz dnia **odmawia** dla starszych ruchów, bo ich `from_abs` wskazuje pole na innej planszy.
- Front rysuje pola z `board.path` w gridzie **bez gapów**. Odstęp robi symetryczny `margin`
  na `.sl-cell`. Gap rozjechałby drogę i łączniki z kafelkami (`slGridPoint`).
- Motyw: `public/themes/<theme>.css` doładowywany z payloadu, a efekty to klasy `fx-<nazwa>`
  na `<body>`. Warstwy efektów muszą żyć **poza** `#board-area`, bo `renderBoard` podmienia
  jej `innerHTML`. Efekty rysuje `renderSeasonEffects` do `#season-fx` (biblioteka
  `SL_EFFECTS` w `public/sl/art-effects.js`); nieznana nazwa efektu jest pomijana.

**Układ swobodny (`layout: 'free'`, wzorzec: `boards/halloween.js`).** Pola nie siedzą
w kratkach, tylko stoją w UŁAMKOWYCH punktach, więc droga może iść po krzywej (Noc Duchów
to ósemka ∞ liczona w pliku po długości łuku). Konwencja współrzędnych jest ta sama co
w siatce: pole to kwadrat 1×1 zaczepiony w `[x, y]`, środek = `+0.5`. Dzięki temu droga
i łączniki (`slGridPoint`) działają bez osobnej matematyki. Walidacja pilnuje wtedy
minimalnego odstępu środków (`FREE_MIN_GAP`) zamiast unikalnej kratki.

- Wygląd z pliku jedzie w `board.view` (`layout`, `tile`, `road: 'smooth'`, `closed`,
  `links: 'drawn'`, `loop_label`, `marks`, `confetti`, `decor`). Serwer tylko go przekazuje;
  front czyta przez `slBoardView()` z domyślnymi, więc plansza bez `view` wygląda klasycznie.
- `decor` niesie tylko `kind` + pozycję. Rysunki SVG siedzą w `SL_DECOR` w `public/sl/art-decor.js`,
  a payload **nigdy** nie niesie znaczników — nieznany `kind` jest pomijany.
- Tor zamknięty, który przecina sam siebie, rysuje drogę w **dwóch kawałkach** z własnym
  obrzeżem — drugi kładzie się na pierwszy jak mostek.
- **Rozstaje (`shared: [[a, b]]`)**: dwa numery pól w JEDNYM miejscu, na skrzyżowaniu
  (Noc Duchów: 6 i 26). Oba mają identyczny punkt w `path`, walidacja przepuszcza tylko
  tę parę mimo `FREE_MIN_GAP`. Serwer porównuje MIEJSCA, nie numery (`slSpotOf` w
  `slFindOccupant`) — kto stanie na 6, zbija tego z 26, a ofiara cofa się po swojej nitce.
  Front rysuje jeden kafelek „6/26" z pionkami z obu numerów. Rozstaje mogą być tylko
  zwykłym polem albo bonusem o tej samej wartości na obu numerach (bez łączników, zdarzeń
  i cukierków), bo to jedno miejsce i musi działać tak samo z obu stron.
- Pole (w każdym układzie) przy więcej niż 2 pionkach pokazuje jeden (mój, jeśli tam
  stoję) i licznik „+N"; dwa pionki stoją obok siebie na zakładkę. To ważne zaraz po
  zmianie sezonu — wszyscy stoją wtedy na starcie. Pola NIE przycinają zawartości
  (`overflow: visible`): kostiumy mają wystawać poza pole. Dawniej siatka miała
  `overflow: hidden`, który ucinał skrzydła i czapki, a przy okazji chował tłok.
- **Telefon (≤700px albo niski ekran dotykowy): plansza jest schowana za przyciskiem
  „🗺️ Podgląd planszy"** i otwiera się na pełnym ekranie, a w pionie obrócona o 90°
  (`.board-sheet` w CSS, `slBoardPeek` w `snakes.js`). `#board-area` NIE jest kopiowana —
  przycisk przełącza tylko `body.board-open`, więc odświeżanie co 10 s podglądu nie zamyka.
  Na komputerze opakowania mają `display: contents` i nie wpływają na układ. Zakres
  701–1000px zostaje przy przewijaniu w bok.
- Garderoba na planszy (`shop_at`) ma rozmiar liczony od WYSOKOŚCI planszy — plansza 'free'
  jest ~2× szersza niż wysoka i kwadrat liczony od szerokości nachodził na pola.

## Zamknięcie sezonu — podium, medale, wszyscy od zera

Przełączenie sezonu w panelu z zaznaczonym „zamknij sezon" (domyślnie) woła
`slCloseSeasonAndInstall` — archiwum, zerowanie i nowa plansza lecą w **jednej** transakcji,
żeby żaden rzut nie wpadł pomiędzy.

- **Archiwum to zdjęcie, nie przeliczenie** (`sl_season_closures` + `sl_season_results`,
  `lib/crowning.js`). Kolejność jak w rankingu: punkty, przy remisie okrążenia, potem pole
  (`abs_pos`). Do archiwum trafia tylko ten, kto w sezonie grał (punkty ≠ 0 albo ruch po
  `season_move_floor`) — gracz, który tylko zajrzał, nie zajmuje miejsca.
- **Zerowane:** punkty, coins, okrążenia, pozycja, ekwipunek, czekające efekty (freeze, klątwy,
  tarcze), dokupione dziś Extra Move, cały `sl_points_log` (rozbicie; suma żyje w archiwum),
  rejestr sezonowy (kocioł, cukierki). Znika też `season_points_floor`, więc dymek pokazuje
  jedno rozbicie. **Zostają:** kostiumy (także założone) i dzienny licznik rzutów.
- **Boss:** trwająca walka kończy się BEZ nagród, kar i zwrotów (coins i tak są zerowane),
  a nowy cykl startuje od bazowego progu (`slCloseFightForSeason`). `boss_season_cycle_floor`
  to ostatni cykl starego sezonu — `slRevertBossRewards` i `slRevertBossDay` nie sięgają za
  niego, bo odjęłyby stare nagrody od nowego zera. Reset gry zeruje tę granicę (cykle
  numerują się wtedy od 1).
- **Medale** (`medals` w wierszu rankingu) to miejsca 1–3 ze wszystkich zamknięć. Ranking ma
  zakładki sezonów (`seasons_archive` w stanie, ranking zamkniętego: `GET /api/snakes/seasons/:id`).
- **Ukoronowanie:** `crowning` w stanie gracza jest niepuste tylko dla OSTATNIEGO zamknięcia,
  tylko dla tych, którzy są w jego wynikach, i tylko dopóki `sl_state.crowned_seen` < id
  zamknięcia. Pamięć jest na serwerze, a nie w localStorage — raz na osobę, nie na urządzenie.
  Front: `slMaybeCrown` w `public/sl/ranking.js`, nakładka w `<body>` (poza `#board-area`).
- **Kostiumy mają `season`** w katalogu — kupić można tylko te z aktywnego sezonu (albo bez
  `season`), a kupione wcześniej dalej się nosi. Zestawy: Noc Duchów (`'halloween'`) i Klasyka
  (`'klasyka'`, 12 sztuk + skin wsparcia Złoty wieniec laurowy). Katalog stoi w kolejności
  sklepu, więc zestaw bieżącego sezonu idzie na początek.
- Reset gry **nie** rusza archiwum (to historia). Wyczyszczenie gracza kasuje jego wiersze
  wyników, ale miejsc innych nie przenumerowuje.

## Boss sezonu (`special_boss` w pliku planszy)

Sezon może mieć **jednego** bossa na cały czas trwania (Noc Duchów: Dynia Zagłady do nocy
Halloween) i jest to **jedyny boss tego sezonu** — zwykłe, losowe bossy się w nim nie pojawiają.
Stan liczy `slSeasonBossState()` w `lib/boss.js`:

- `'regular'` — sezon bez `special_boss`, zwykła rotacja bossów.
- `'special'` — boss sezonu nie ma jeszcze wyniku i jest przed `attack_at`: ma walczyć TERAZ.
  `slEnsureSpecialBoss()` (start serwera, przełączenie sezonu, każdy tik schedulera) wystawia
  go OD RAZU: trwającą zwykłą walkę zamyka **bez nagród i bez kar**, a wpłacone w nią coins
  wracają wierszem `season_refund` w `sl_boss_payouts` (cofanie go widzi, bo czyta rejestr).
  Zwrot idzie tylko z TRWAJĄCEJ walki — z zamkniętej byłby drukowaniem coins.
- `'over'` — boss sezonu wygrany albo przegrany w tym roku, albo minął `attack_at`: **do końca
  sezonu nie ma żadnej walki**. `slCoopInsertCycle` wtedy niczego nie otwiera (wygrana,
  przegrana, włącznik w panelu, zamknięcie sezonu dostają ostatni zamknięty cykl), payload ma
  `boss: null` i `season_over`, a front pokazuje kartę z wynikiem zamiast walki.

**Wynik to WYŁĄCZNIE prawdziwe rozliczenie**: `boss_defeated_at` albo wiersze `penalty`
w rejestrze (`slSpecialSettledCycle`). Techniczne domknięcie walki (przełączenie albo
zamknięcie sezonu, wyłącznik bossa) wynikiem nie jest, więc boss sezonu po nim wraca.
Dawniej blokował go DOWOLNY cykl z kluczem edycji — każde przełączenie sezonu w testach
„spalało" Dynię i Noc Duchów dostawała losowe bossy, także po jej pokonaniu (wrzesień 2026).

HP = `hp_per_workday` × dni robocze do `attack_at` (co najmniej 1 dzień), liczone od
NASTĘPNEGO dnia roboczego; termin startowy to `attack_at`. **Termin przesunięty w panelu
(`/admin/coop/config` → `boss_deadline_at`) wygrywa z plikiem**, dopóki trwa walka tej edycji
(`slSpecialAttackMs`): z niego liczy się licznik „atak za…", stan `'over'` i rozliczenie.
Dawniej licznik i `'over'` brały datę z pliku — licznik stał, a termin przesunięty później
chował trwającą walkę (październik 2026). Daty w pliku są bez roku, a klucz edycji
(`sl_coop.special` = `'halloween-2026'`) odróżnia lata. Dynia ma **800 HP za dzień** (decyzja
właściciela), czyli 16 000 przy włączeniu 2.10. Świadomie trudna: rzuty dają ~7 900 HP, resztę
muszą dołożyć wpłaty. Przy dawnych 1100 była arytmetycznie nie do ubicia.

**Sezon z bossem trzeba wyłączyć przed 1.01 następnego roku.** Inaczej scheduler policzy
termin na 31.10 kolejnego roku z nowym kluczem i wystawi Dynię z limitem 60 dni roboczych.

## Ekonomia planszy — dlaczego Noc Duchów ma 40 pól

Analiza z września 2026 (symulacja 12 aktywnych graczy × 3 rzuty dziennie, kostka 1–6):
na 48 polach akcja trafiała się w co trzecim rzucie, a punkty szły prawie wyłącznie z oczek
i postępu. **Portfele opróżniało przede wszystkim zbijanie**: przy −20 coins każdy był zbijany
ponad raz dziennie i połowa jego zarobku przechodziła na innych graczy. Dlatego:

- Noc Duchów ma **40 pól, ~70% z akcją**, a każda akcja jest mała (dynie 3–8 pkt, drzwi
  8/3/8, kocioł −5, okrążenie +30 przez `lap_points`). Dochód wynosi ~40 coins dziennie,
  prawie jak wcześniej (HP bossa sezonu przeliczone osobno, patrz „Boss sezonu").
- **Mniej pól = więcej zbić** (+22% przy 40 polach), dlatego `SL_KNOCKBACK_COIN_STEAL` = 10.
  Kto skraca planszę, musi to przeliczyć razem.
- **Zbicie ma dwie osobne stawki**: coins (`SL_KNOCKBACK_COIN_STEAL`, przelew od ofiary,
  przycięty do jej portfela) i punkty (`SL_KNOCKBACK_POINTS`, stałe, dawane zawsze). Dawniej
  punkty = zabrane coins, więc zbicie gracza bez coins albo z długiem nic nie dawało do rankingu.
- Kostiumy kosztują 50–100 coins (1–3 dni gry). Przy dawnych 150–450 („premium”, 4–11 dni
  zbierania) w Nocy Duchów nikt nic nie kupił: zbicia i Extra Move zjadały portfel, zanim
  dało się odłożyć. Obniżka z października 2026, decyzja właściciela.
- **Extra Move: 2 dziennie zostają, ale cena zależy od BIEŻĄCEGO miejsca w rankingu**,
  liczonego przy każdym zakupie (1. → 60, 2. → 55, 3. → 50, 4.–7. → 40, 8.+ → 30;
  `slPowerupBaseCost`). Ludzie kupują go zawsze, więc przy równej cenie lidera nie dało się
  dogonić (przewaga >10% w co ósmym sezonie; z cennikiem — w 1%). Front odsyła w
  `/shop/buy` cenę, którą pokazał (`expected_cost`); gdy ranking zmienił się w międzyczasie,
  serwer wstrzymuje zakup (409 `price_changed`, nic nie pobiera) i dosyła świeży cennik.
  W ekwipunku najwyżej 2 sztuki — inaczej dało się kupić tanio z dołu tabeli na zapas.
  Drożyzna mnoży cenę per gracz, nie stałą z `SL_POWERUP_COSTS`. Regulamin bierze cennik ze
  zmiennej `{ceny_extra_move}` (lib/content.js) — liczy się ze stałych `lib/shop.js`, więc
  zmiana stałych zmienia też tekst. Nowa stała w tekście = nowa zmienna w `snakesVars`.

## Mechaniki sezonowe — kocioł, drzwi, cukierki

`lib/seasonal.js` (fabryka), konfiguracja w `events` pliku planszy. Zdarzenie odpala
**tylko rzucający**, na polu, na którym **wylądował** (po drabinie/wężu/rozwidleniu, przed
wypychaniem); wypchnięci nic nie płacą i nic nie zbierają. Każde pole ma najwyżej jedno
zdarzenie, a cukierki sypią się tylko na zwykłe pola — lądowanie nigdy nie rozstrzyga
dwóch rzeczy naraz.

- **Własny rejestr `sl_season_ledger`** (`kind`, `points`, `coins`, `candies`, `day`, `ref`).
  `resolveLanding()` tylko rozstrzyga (psikus może cofnąć pionek — przed wypychaniem),
  a `apply(ref)` zapisuje, gdy ruch zna już swoje id. Cofanie czyta rejestr.
- **Cofanie (ruchu i dnia) odejmuje `earned` od salda BEZ przycinania do zera.** Dawne
  `MAX(0, balance - ?)` kasowało dług po bossie i wydane w międzyczasie coins, czyli
  drukowało je. Bez przycięcia kolejność względem cofania rejestru nie ma już znaczenia.
- **Pula kotła nie jest trzymana**, tylko liczona: minus suma coins z wierszy kotła. Przy
  wyczyszczeniu gracza jego wiersze kotła zostają z `player_id = NULL` — skasowanie
  wyjęcia powiększyłoby pulę, czyli wydrukowało coins dla następnego. Cofanie te wiersze
  pomija, a wrzutkę zwraca **najwyżej w kwocie, która dziś leży w kotle** (`revertRows`):
  jeśli pulę ktoś już zgarnął, pełny zwrot drukowałby coins. Niezwrócona reszta zostaje
  w wierszu bez `ref` i `day`.
- Polowanie na cukierki **nie ma osobnego rankingu**: `candies` idzie w wierszu rankingu
  (`seasonal.candyMap()`), `null` = sezon bez cukierków i kolumny w ogóle nie ma.
- **Każdy 🍬 daje punkty** (`events.candy.points`, domyślnie 5; z drzwi dochodzą do
  `candy_points`). Dawniej cukierek był samym licznikiem i gracze słusznie mówili, że „nic
  nie daje". Za cukierki są tylko punkty, nigdy coins, bo biorą się z niczego.
- **Nagroda za polowanie**: `events.candy.prize` = id kostiumu z `award` w katalogu.
  `slCloseSeasonAndInstall` rozdaje go (przed `seasonal.resetAll`) wszystkim z najwyższą
  liczbą 🍬, nie zakłada go od razu i pisze wpis do dziennika. Noc Duchów:
  `candy_hunter_prize` = 🍭 Korona Łowcy Cukierków (czapka). Nagrody siedzą w sklepie w
  zakładce „Golden Carrot" obok skinów wsparcia (`slAwardCard` w `snakes.js`): w swoim
  sezonie widzi je każdy jako „do zdobycia", potem tylko właściciel.
- Zasady mechanik składa `slRenderSeasonRules` (`snakes.js`) ze stawek w payloadzie,
  do punktu `#rules-season` w regulaminie. Sezon bez `events` go chowa.
- Drzwi bez `weekdays` są otwarte codziennie (tak jest na Nocy Duchów). Z `weekdays`
  działają tylko w te dni, a `hide_bonuses` wyłącza wtedy pola bonusowe
  (`seasonal.bonusesOff()` w `slResolveTileEffect`) — drzwi ZASTĘPUJĄ dynie. Noc Duchów
  tego nie używa: dynie i drzwi działają obok siebie. Stawki drzwi (`treat_points`,
  `candy_points`, `trick_coins`) mogą przyjść z pliku planszy.
- Kocioł i psikus zabierają coins **bez przycinania** (można zejść na minus, jak po
  bossie). Cukierek z drzwi daje **tylko punkty** — kategoria `season` w rozbiciu.

## Kostiumy — czysta kosmetyka

`lib/costumes.js` (fabryka, jak boss): katalog (id, slot, nazwa, cena) żyje **tylko na
serwerze**, rysunki SVG **tylko na froncie** (`SL_COSTUME_ART`). Payload niesie wyłącznie
id — przez bazę nie da się niczego wstrzyknąć, nieznane id front pomija. Cztery sloty:
czapka, skrzydła, gadżet, nakładka (overlay = filtr na zdjęciu + rysunek na wierzchu).
Pionek na planszy i podgląd w sklepie składa **jedna** funkcja `slPawnHtml`, więc podgląd
nie może się rozjechać z tym, co widzą inni.

**Kostiumy od Klasyki są „malowane"** (pierwsza, płaska wersja wyglądała jak z Painta):
gradienty, faktury i połysk. Wspólne gradienty i wzory (`#slg-*`, `#slp-*`) siedzą RAZ
w `SL_COSTUME_DEFS` w `art-costumes.js` i trafiają do niewidocznego `<svg>` w `<body>` —
nie do kostiumu, bo definicje w schowanym elemencie (`display:none`, np. zamknięty sklep)
Chrome pomija. Rysunki biorą je klasami `c-*` (`fill: url(#…)` w `snakes.css`); części
składa się helperami „pędzla" (`slLeaf`, `slMaple`, `slAcorn`, `slFeather`, `slSnowflake`…).
Skrzydło może być konturem (Noc Duchów) albo całym rysunkiem zaczynającym się od `<`
(Klasyka, klasa `is-painted`, może wystawać poza pudełko). Uwaga na nazwy klas: `.c-stick`
i `.c-leaf` należą do miotły i dyni — nowa klasa o tej samej nazwie przejmie ich kolor.

**Nagrody sezonowe** (`award` w katalogu) nie są do kupienia; w zakładce „Golden Carrot"
widzi je każdy w ich sezonie, a potem tylko właściciel. Reset gry ich nie kasuje (jak archiwum, z którego wynikają), wyczyszczenie
gracza — tak.

**Okienko „Promocja w sklepie z ubraniami"** (`slRenderShopPromo` w `snakes.js`) wyskakuje
raz dziennie na urządzenie (localStorage z datą serwera), gdy w sezonie jest coś do kupienia,
czego gracz nie ma — i nigdy na okienku Rzutu od Prezesa, tylko po nim. Od 19.10.2026
wyłączone stałą `PROMO_ACTIVE = false`; kolejna akcja = nowa treść i `true`.

Kostium to odpływ coins, który **nie rusza równowagi gry**. Zakup nie jest ruchem, więc
cofanie ruchu i dnia go nie dotyczy (jak zakupów power-upów); reset gry i wyczyszczenie
gracza kasują szafę (`slResetCostumes`, `slClearPlayerCostumes`).

**Skiny wsparcia (BLIK 5 zł)** — pozycje z `supporter: true, season: '<id planszy>'`
w katalogu, po jednej na sezon. Nie ma bramki płatności: gracz robi BLIK-a na numer
z `sl_meta.supporter_blik_phone` (ustawiany w panelu, pusty = wyłączone), twórca sprawdza
przelew i nadaje skin w panelu (`/admin/supporter/grant`, odebranie: `/revoke`). Za coins
się ich nie kupi. Sklep pokazuje tylko skin aktywnego sezonu, ale skin z innego sezonu,
który ktoś już ma, dalej da się nosić. Numer **nie jedzie** w stanie gry, front dociąga
go dopiero po kliknięciu (`/costumes/supporter-phone`). **Reset gry i wyczyszczenie
gracza NIE kasują skinów wsparcia** — są zapłacone złotówkami, a nie coins.

## Bonus za biuro (`lib/office.js`)

Kto otworzy grę z adresu biura (lista w panelu: adresy i zakresy CIDR, przy IPv6 cała sieć
`/64`), dostaje okienko „Odbierz Extra Move" — raz dziennie (`sl_state.office_bonus_date`).
Odbiór działa **jak kupienie i od razu użycie Extra Move**: slot w `extra_rolls`, sufit dnia
dalej 5. Przy zajętych slotach sztuka ląduje w ekwipunku, także jako trzecia. Bez punktów
i coins, więc ścieżek cofania nie dotyczy. Status (`office_bonus`) jedzie **tylko** w
`GET /state`, bo potrzebuje adresu z żądania; front trzyma go w `state.officeBonus`.

**Adres klienta to wpis z `X-Forwarded-For` liczony OD PRAWEJ** — tyle miejsc, ile proxy
stoi przed serwerem (`office_trust_hops` w panelu, domyślnie 1 na tunel wykr.es). Lewą
stronę listy może dopisać sam gracz, więc nigdy nie bierz pierwszego wpisu. Karta w panelu
pokazuje, co widzi serwer — liczbę proxy ustawia się, patrząc na nią z biura. Każda zmiana
adresu gracza leci do konsoli (`Snakes/biuro:` w `pm2 logs`) i na listę „ostatnie połączenia"
w karcie (w pamięci, od restartu).

W UI bonus nazywa się **„Rzut od Prezesa za przyjście do biura"** (decyzja właściciela).
Przycisk przy kostce stoi ZAWSZE, obok „🟩 Wordle": aktywny w biurze, szary poza biurem,
po odebraniu i przy pustej liście adresów (wtedy z opisem, że funkcja jest wyłączona).

## Wordle → Extra Move (od 26.10.2026)

Wordle wrócił po przerwie i działa jak dawniej (hasło dnia pon–pt od 8:00 do północy, sezon =
miesiąc, zestawy w `sets/<RRRR-MM>.json`). Nowe jest tylko to, że **odgadnięte hasło daje
Extra Move w Snakes**, raz na hasło (gra `(player, word)` jest unikalna). Przegrana nie daje nic.

- **Przerwa**, nie koniec: `gameHasEnded()` = między `GAME_END_AT` a `GAME_RESUME_AT` (env
  `WORDLE_GAME_END_AT` / `WORDLE_RESUME_AT`, puste = brak). W przerwie faza `'ended'`,
  `resumes_at` w stanie, front pisze „Wordle wraca …", a sezon stoi na miesiącu końca.
- **Zestawy wczytują się SAME przy starcie** (`autoloadSets`, poza przerwą): każdy plik z
  `sets/`, którego przyszłe dni są w bazie PUSTE, po kolei od najwcześniejszego — jeden restart
  obsadza bieżący miesiąc (od dziś) i kolejne, na które są pliki. „Puste", a nie
  „niewczytane", żeby restart nie nadpisał haseł poprawionych w panelu ani nie przetasował
  wczytanego zestawu. `frozenThroughIndex` zamraża dzień bieżący tylko wtedy, gdy ma hasło
  (ktoś może być w trakcie); pusty dzień wolno obsadzić, także przyciskiem w panelu.
- **Hasła nie są nigdzie wypisywane** poza `sets/*.json` (właściciel też gra): nie w commitach,
  opisach PR ani odpowiedziach. Sprawdzaj zestawy skryptem, który pokazuje same statystyki.
- Grudzień 2026 ma dwa alternatywne zestawy po 23 hasła: `2026-12-pl` jest domyślny,
  `2026-12-en` ma `autoload:false` i czeka na wybór w panelu. Język interfejsu nie wybiera
  zestawu: pula pozostaje wspólna dla całego biura. Restart nie zmienia istniejącej puli.
- **Lokalny test:** świeża baza i zwykły start — zestawy wczytają się same od dziś.
- **Nagroda**: `lib/wordle.js` woła `deps.onWin` WEWNĄTRZ transakcji zgadywania → hoistowana
  `slWordleReward` w `server.js` (fabryka Wordle stoi przed Snakes, TDZ) → `office.grantExtraMove`
  (ta sama funkcja co Rzut od Prezesa; nie otwiera transakcji). Slot na dziś, gdy jest miejsce
  pod sufitem i okno rzutów jeszcze trwa; inaczej sztuka do ekwipunku — Wordle gra się do
  północy, a slot po 16:00 przepadłby. Wynik (`'roll'`/`'item'`) siedzi w `games.snakes_bonus`.
- **W Snakes widać to przy kostce**: `wordle` w stanie (`wordle.todayStatus`: `paused` / `off` /
  `todo` / `playing` / `won`+`bonus` / `lost`, bez hasła) rysuje przycisk „🟩 Wordle"
  (`slRenderWordleBonus`, prowadzi do `/wordle`), a po wygranej raz dziennie wyskakuje okienko
  „Wordle odgadnięte!" (localStorage z datą serwera; nigdy na okienku Rzutu od Prezesa,
  promocja garderoby czeka na oba). Nic się tam nie „odbiera" — rzut jest już przyznany.
- Wpis w dzienniku Snakes: typ `wordle_bonus` (🟩), bez hasła. Bez punktów i coins Snakes,
  więc ścieżek cofania nie dotyczy (jak Rzut od Prezesa).

## Teksty z panelu i wersja angielska (od 4.11.2026)

**Teksty z panelu** (`lib/content.js`, karta „📝 Teksty i zasady" w obu panelach admina,
`public/content-admin.js`): regulamin, wstęp, opis logowania, pasek pod nagłówkiem i stopka
Snakes oraz zasady, boczna karta i opis logowania Wordle. Domyślna treść obu wersji
językowych siedzi w `SECTIONS` w `lib/content.js` — HTML ma tylko puste miejsce
`data-content="<klucz>"`, wypełniane przez `I18N.loadContent(gra)` (`GET /api/content/:gra`).
Nadpisanie z panelu leży w tabeli `content_texts` (klucz + język); pusty tekst = domyślny.
W panelu każda sekcja ma **dwa pola obok siebie (PL i EN)** i jeden przycisk „Zapisz PL i EN";
podgląd i „Przywróć domyślny" działają osobno na każdy język. Zapis przerysowuje tylko swoją
sekcję, więc niezapisane zmiany w innych sekcjach zostają. W panelu Snakes karta stoi na pełną
szerokość pod kolumnami — w wąskiej kolumnie dwa pola się nie mieszczą.
- Format to **bezpieczny mini-markdown**: najpierw wszystko jest escapowane, potem znaczniki
  z zamkniętej listy (`**`, `*`, `[tekst](/adres)`, listy z wcięciami). Admin nie wstawi HTML-a.
- **Liczby idą ze zmiennych** `{godziny}`, `{ruchy}`, `{ceny_extra_move}`… liczonych przy
  każdym żądaniu (`snakesVars`/`wordleVars` w `server.js`). Dzięki temu regulamin nie kłamie
  po zmianie okna gry w panelu — dawniej godziny były zaszyte w `snakes.html` w trzech miejscach.
- `[[sezon]]` i `[[boss]]` w regulaminie Snakes to punkty składane przez front ze stawek
  w payloadzie (`slRenderSeasonRules`, `slRenderBossRules`) — renderer daje im te same id co
  dawniej (`#rules-season`, `#rules-boss-text`). Po wczytaniu tekstów front dostaje zdarzenie
  `i18n:content` i przerysowuje stan, żeby te punkty się wypełniły.

**Wersja angielska** (przełącznik 🇬🇧/🇵🇱 w nagłówku obu stron, wybór w `localStorage.ui_lang`,
przełączenie przeładowuje stronę). Hasła i klawiatura Wordle zostają po polsku
(`data-i18n-skip`). Panele admina i Discord są tylko po polsku.
- **Kluczem jest polski tekst**, dokładnie taki, jaki ląduje w DOM-ie. W trybie EN
  `MutationObserver` z `public/i18n.js` tłumaczy każdy tekst (i `title`/`placeholder`) w chwili
  wstawienia — niezależnie od tego, czy przyszedł z `snakes.js`, `app.js`, czy z serwera.
  Dzięki temu **dziennik aktywności zostaje w bazie po polsku** (cofanie dnia dalej parsuje
  „Wypchnięty") i tłumaczy się dopiero przy wyświetlaniu, wzorcami w `en-snakes.js`.
- Słowniki: `en-common.js` (wspólne, błędy logowania), `en-snakes.js` (Snakes + teksty
  z serwera: błędy, dziennik, nazwy kostiumów, klątw, bossów, sezonów), `en-wordle.js`.
  `{nazwa}` w kluczu = miejsce na liczbę/nick; wstawka sama też jest tłumaczona (nazwa
  kostiumu, dzień tygodnia). Klucz z tagami tłumaczy cały element „mieszany" (tekst
  z `<strong>` w środku). Wiodące emoji, liczby i kropki silnik obcina sam — klucz zaczynaj
  od litery. Dokładne trafienie wygrywa ze wzorcem, a z wzorców ten z najdłuższym stałym tekstem.
- Długie akapity składane z liczb mają wersję angielską w kodzie: `I18N.pick(pl, en)`
  (regulamin bossa, mechaniki sezonu, a także `'pl-PL'`/`'en-GB'` przy datach).
- **Brak tłumaczenia niczego nie psuje** — zostaje polski tekst. W konsoli (tryb EN)
  `i18nMissing()` wypisuje polskie teksty, które nie znalazły klucza.
- **Zmieniając tekst widoczny dla gracza** (w JS frontu albo w komunikacie/wpisie serwera),
  popraw też klucz w słowniku — inaczej w wersji EN wyskoczy po polsku. Szablon wpisu
  dziennika i wzorzec w `en-snakes.js` muszą się zgadzać słowo w słowo.

## Dwie waluty — to jest fundament, nie szczegół

- `sl_state.total_points` — **ranking**, nie da się ich wydać.
- `sl_state.balance` — **coins**, portfel na sklep i wpłaty dla bossa.

Rzut dopisuje tę samą liczbę do obu. Rozdzielenie jest **celowe i nośne**: cała ochrona
przed pętlą farmienia na nim stoi. Coins mogą z gry tylko wypływać, punkty tylko rosnąć.
Jeśli kiedykolwiek jakaś zmiana zacznie *drukować* coins, to jest błąd — jedyny wyjątek
to świadome, jednorazowe doładowanie od admina zamknięte flagą.

Nazewnictwo w UI: waluta to **zawsze „coins"**, ranking to **„pkt"**. Nie „monety",
nie „saldo" — te nazwy zostały zunifikowane i nie wracamy do nich.

**Saldo może być UJEMNE** — przegrana z bossem zabiera płaskie 50 coins bez przycinania
do stanu konta. Klątwa Kieszonkowiec zabiera zawsze co najmniej 25 coins
(`SL_CURSE_COIN_STEAL_MIN`), też w dług, bo inaczej na pustym portfelu nic nie robi. Dług blokuje sklep i wpłaty (wszędzie jest warunek „stać cię?"), a wychodzi
się z niego normalną grą. Nie dorzucaj nigdzie `MAX(0, balance …)` przy odejmowaniu —
to by tę karę po cichu rozbroiło.

## Nagrody za bossa — dlaczego są takie, a nie inne

**„Walczący" to ten, kto WPŁACIŁ COINS.** Rzuty kostką nadal ranią bossa (oczka × 3)
i zdejmują większość HP, ale **nie dają żadnej nagrody** — są darmowe, więc nic nie
ryzykują, a gdyby płaciły, nagroda za bossa byłaby tylko mnożnikiem do zwykłego grania.

Cztery strumienie, wszystkie liczone z wpłaconych coins (`slCoopPayoutPlan` — **jedna**
funkcja obsługuje i rozliczenie, i podgląd „ile mi wpadnie" w panelu, żeby UI nie mogło
obiecać czegoś innego, niż wypłaci gra):

1. `contrib` — 0,7 pkt za coin + **zwrot 50% wpłaty** (procent, NIE kwota — patrz niżej),
2. `fighter` — ryczałt +40 pkt od progu 50 coins (płaski, bo ma ciągnąć do udziału),
3. `podium` — +40/+25/+15 pkt za trzy największe wpłaty,
4. `milestone` — +15 pkt przy 75%, 50% i 25% HP, **wypłacane od ręki**, wszystkim, którzy
   wpłacili DO TEJ PORY. Stąd premia za wczesne dorzucenie się: kto dopłaci po ostatnim
   progu, nie łapie żadnego.

**Zwrot MUSI być procentem, nie kwotą.** Dawne `min(50, wpłata)` zabetonowało budżet całej
ekipy: pierwsze 50 coins wracało w całości (a kara i tak wynosiła 50, więc wpłata 50 była
darmowa w obu scenariuszach), a każdy coin powyżej 50 nie wracał wcale. Nikomu nie opłacało
się wpłacić więcej niż 50 i bossa arytmetycznie nie dało się ubić.

**Podłoga ulgi po przegranej to UŁAMEK bazy** (`SL_COOP_RELIEF_FLOOR`), nie sama baza.
Wcześniej było `max(base, …)`, czyli ulga nie robiła nic: próg wracał do bazy i stał tam
na zawsze. Jeśli baza była nie do ubicia, gra wpadała w nieskończoną pętlę przegranych.

## Ukryta informacja — łatwo zepsuć, trudno zauważyć

Freeze i Curse mają się ujawniać **dopiero przy odpaleniu**. Dziennik aktywności jest
**publiczny**, więc obowiązuje zasada:

> Atak nie nazywa celu **nigdzie** — ani w dzienniku, ani na Discordzie, ani w payloadzie.

Cel nie dostaje własnego wpisu i nie widzi nic w swoim stanie gry. Wyjątek: blokada tarczą
— atak przepadł, więc nie ma już czego kryć, i tam obie strony są nazwane.

**Dziennik grupuje się w TURY.** Wszystkie wpisy z jednego rzutu (sam rzut, klątwa, zbicia
z całą kaskadą, trafienie bossa) dostają wspólny `sl_activity.ref` ze `slNewTurnRef()`
i front rysuje je jako jeden blok: rzut robi za nagłówek, reszta wcina się pod nim.
Dokładając cokolwiek, co dzieje się W TRAKCIE rzutu, przekaż `turnRef` do `slLogActivity` —
bez tego wpis wypadnie z bloku i znów zrobi się ściana nierozróżnialnych wierszy.
Front zakłada, że wpisy jednej tury **sąsiadują ze sobą** na liście (są, bo sortowanie idzie
po `id`), i sortuje podlinijki **ROSNĄCO po `id`**, czyli chronologicznie: blok czyta się
z góry na dół, odwrotnie niż sama lista dni (ta zostaje od najnowszych). Dlatego serwer
zapisuje kaskadę zbić PO KOLEI — kolejność zapisu jest kolejnością na ekranie. Kiedyś było
odwrotnie (wpisy szły od ostatniego domina, żeby płaski feed `id DESC` czytał się
chronologicznie); po wprowadzeniu bloków ta sztuczka zaczęła działać przeciwko nim i jej
nie ma. Cena: w płaskim widoku panelu admina kaskada czyta się od końca — to narzędzie
moderacji, nie narracja.

Historię sprzed tej zmiany dogrywa jednorazowa migracja `backfillActivityTurnRefs`
(flaga `activity_turn_ref_backfill_done`). Odtwarza klucz z CIĄGŁOŚCI `id`: cały rzut leci
w jednej transakcji, więc wpisy jednej tury nie mogą się przepleść z cudzym rzutem, a układ
jest stały — `[zbicia] 🎲 rzut [klątwa] [boss]`. Kotwicę rozpoznaje po emoji na początku
treści i to jeden z **dwóch** dozwolonych wyjątków od „nie filtruj po treści": starsze klątwy
miały typ `roll` zamiast `curse_fired`, więc po samym typie nie dało się ich odróżnić od
rzutu, a samo rysowanie ramek wokół publicznych wierszy niczego nie zdradza.

**Rozliczenia bossa też są blokiem.** Kamień milowy, wygrana i kara piszą wpis KAŻDEMU
graczowi (bo „to ja" liczy się z `player_id`), więc przy karze to kilkanaście identycznych
wierszy. Dostają wspólny `ref` ze `slBossActivityRef()` (`boss:<cycle>:<rodzaj>`), a front
rysuje nagłówek-podsumowanie. Stare rozliczenia dogrywa `backfillBossRewardRefs` (flaga
`activity_boss_ref_backfill_done`) — drugi wyjątek: skleja sąsiednie `boss_reward` o tym
samym początku treści sprzed „ — ".

**Bloki są domyślnie ZWINIĘTE.** Widać nagłówek i pod nim rząd malutkich awatarów „kogo to
dotyczy" (w turze: inni gracze niż autor rzutu; w rozliczeniu bossa: wszyscy). Awatary biorą
się **wyłącznie z `player_id` wpisów w bloku** — pasek nie może pokazać nikogo, kogo nie widać
już jako nicku po rozwinięciu. Stan „rozwinięty" trzyma `activityOpen` po `ref`, bo lista
przerysowuje się co 10 s przez `innerHTML`.

Konsekwencja przy pisaniu kodu: **nigdy nie podświetlaj ani nie filtruj po treści wpisu**.
Predykat „to mój wpis" to zawsze `entry.player_id`. Dopasowanie po nicku w tekście
natychmiast wysypałoby sekret Freeze'a. Z tego powodu odpalona klątwa ma własny typ wpisu
`curse_fired` (ofiara i rzucający dostają osobne wpisy, front świeci je na zielono po
`player_id` + typie).

**Drożyzna (wariant 8) ma TRZY stany**, nie dwa — kolumna `sl_effects.revealed_at` trzyma
ten środkowy: *ukryta* (ceny w sklepie bazowe, gracz nic nie wie) → *odsłonięta* (pierwsza
próba zakupu zostaje **wstrzymana**, nic nie jest pobierane, ceny idą w górę) → *zużyta*
(dopiero następny, świadomy zakup ją zdejmuje). Dzięki temu nie trzeba wybierać między
„witryna kłamie o cenie" a „klątwa zdradza się przed odpaleniem": dopóki jest ukryta, nikt
nie zapłaci więcej, niż zobaczył, bo NIC nie zostaje pobrane.

**Odsłonięcie NIE zostawia wpisu w dzienniku** — i to nie jest przeoczenie. Dziennik jest
publiczny, więc wpis „zakup wstrzymany" zdradziłby tarczę okrężną drogą: wszyscy widzieliby,
że gracz coś kupował, a gdyby kupił Shield (po którym wpisu nie ma), zostałoby „próbował"
bez „kupił" — czyli jednoznaczna informacja, co kupił. Ofiara dowiaduje się z toasta
i ze stałego ostrzeżenia w sklepie; w dzienniku ląduje dopiero sam zakup.

**Wariantu klątwy nie zna nikt, także rzucający**, dopóki nie odpali — nie ma go
w odpowiedzi `/shop/use` ani w toaście. Klątwy na jednym graczu odpalają **po jednej na
ruch** (FIFO), nigdy naraz, a kolejka ma sufit: `SL_CURSE_MAX_PENDING_PER_TARGET` (2)
i `SL_CURSE_MAX_PENDING_PER_CASTER` (1). Limit sprawdzany jest **przed** zużyciem sztuki,
więc odbita klątwa zostaje w ekwipunku. Odmowa przy pełnym celu świadomie mówi
rzucającemu (tylko jemu, toastem), że ktoś już tego gracza przeklął.

## Pięć ścieżek cofania — muszą zostać spójne

Dodając cokolwiek, co zapisuje punkty lub coins, sprawdź wszystkie pięć:

1. cofnięcie całego dnia (`slRollbackDay`) — kasuje po `day` — **TRASA WYŁĄCZONA** (patrz niżej;
   sama funkcja żyje i sama woła `slRevertBossDay` oraz `seasonal.revertDay`, więc spójność
   nadal trzeba utrzymywać — to ją odblokuje się po przebudowie)
2. cofnięcie ostatniego ruchu (`/admin/players/:id/undo-move`) — kasuje po `ref = move:<id>`
3. cofnięcie nagród bossa (`slRevertBossRewards`) — tylko cykle bieżącego sezonu
4. reset całej gry (`/admin/reset`)
5. wyczyszczenie gracza

Dotyczy to zwłaszcza `sl_points_log` (rozbicie punktów na kategorie). Licznik trzymany
na `sl_state` rozjechałby się po cichu — dlatego jest osobna tabela kasowalna po dniu
i po ruchu.

**Rozbicie „ten sezon / wcześniej"** w dymku gracza liczy się z granicy
`sl_meta.season_points_floor` (ostatnie `id` z `sl_points_log` przed przełączeniem sezonu
w panelu). Granica to ID, a nie kolumna, więc każda ścieżka cofania, która kasuje wiersze
rozbicia, poprawia też sezon sama z siebie. „Wcześniej" to reszta do `total_points`
(razem z pulą „sprzed podziału" i ręcznymi korektami) i w dymku idzie JEDNĄ sumą bez
kategorii, pod nazwą pierwszego sezonu „Snakes Game" (`SL_FIRST_SEASON_NAME`; od drugiego
przełączenia — „Poprzednie sezony"). Brak granicy = sezonu jeszcze nikt
nie przełączał i dymek pokazuje jedno rozbicie, jak dawniej.

**Boss ma własny rejestr: `sl_boss_payouts`.** Każda wypłata i każda kara ma tam wiersz
(`kind`, `points`, `coins`, `day`, `cycle`). Cofanie **CZYTA ten rejestr, nigdy nie
przelicza wzorem** — dzięki temu zmiana stawek nie psuje cofania starych cykli, a kara
(dawniej przycinana do salda i nigdzie niezapisywana) jest wreszcie odwracalna. Wiersz
z `player_id = NULL` to znacznik przekroczonego kamienia milowego: musi powstać nawet
wtedy, gdy nie ma komu zapłacić, inaczej ten sam próg odpala się w kółko.

`sl_coop_contributions` ma `day` i `ref` (`move:<id>`) — dzięki temu cofnięcie dnia
i cofnięcie ruchu **oddają bossowi zabrane HP**. Wcześniej nie dało się tego zrobić
w ogóle. Wszystkie pięć ścieżek woła gotowe funkcje modułu: `slRevertBossDay`,
`slRevertBossDamageForRef`, `slRevertBossRewards`, `slResetBossData`,
`slClearPlayerBossData`.

## Pułapki, w które już wdepnęliśmy

- **SQL i NULL:** `a.visibility = 'hidden'` daje NULL, nie fałsz, gdy kolumna jest NULL —
  `WHERE NOT (…)` wycina wtedy WSZYSTKO. Używaj `IS`.
- **`node:sqlite` binduje liczbę JS jako REAL.** `'move:' || ?` z liczbą `16` daje
  `'move:16.0'`, nie `'move:16'` — warunek po cichu nie trafia w nic. Składaj string w JS
  i binduj jako tekst.
- **Backtick w komentarzu SQL wewnątrz `db.exec(\`…\`)` urywa template literal** i psuje
  cały plik. W komentarzach SQL pisz `"nazwa_kolumny"`, nie w backtickach.
- **Cofanie dnia parsuje `detail LIKE '%Wypchnięty%'`**, żeby znaleźć wypchniętych.
  Zmiana tego słowa w `slApplyKnockback` po cichu psuje rollback. Nowy wpis dla
  *zbijającego* celowo mówi „Zbiłeś", żeby się w to nie łapał.
- **`backfillKnockbackPoints` celowo szuka słowa „monet", nie „coins"** — czyta wpisy
  sprzed przemianowania waluty. To nie jest przeoczenie.
- **Redakcja wpisów pisze do `public_detail`**, nigdy do `detail` — bo `detail` jest
  parsowany przez narzędzia wyżej.
- **Nie wołaj `buildState` / `slBuildState` wewnątrz `transaction()`.** Stan woła
  `seasonal.payload()`, a ta sypie cukierki we WŁASNEJ transakcji — `BEGIN` w `BEGIN` to
  wyjątek i 500. Tak padała każda wpłata na bossa w sezonie z cukierkami (wrzesień 2026).
  Stan buduje się po zamknięciu transakcji, tak jak w trasie rzutu i sklepu.
- **Klątwa Odwrotny Ruch może cofnąć przez start na poprzednie okrążenie — celowo.**
  Podłoga w `slResolveTileEffect` to pole 0 całej gry, więc gracz dostaje szansę przejść
  przez start jeszcze raz i wziąć premię za okrążenie. To decyzja właściciela, nie
  drukowanie coins; zbicie i psikus mają własną podłogę okrążenia.

## Migracje przy starcie

Jednorazowe IIFE zabezpieczone flagą w `sl_meta` (wzorzec: `if (slMetaGet(FLAG)) return;`,
flaga ustawiana **w tej samej transakcji** co zmiana). Większość już się wykonała na
produkcji i jest martwa. Migracje bossa przeniosły się do `lib/boss.js`
(`runStartupMigrations`).

**Wyjątek:** przeliczanie wpłat z czasów zbiórki na obrażenia **nie jest jednorazowe** —
jego flaga trzyma numer cyklu, więc odpala się raz na każdy nowy cykl bossa. To żywa
logika, nie migracja.

**Usunięta:** `shutDownBossAndRevertRewards` — awaryjny hamulec, który gasił bossa i cofał
rozdane przez niego punkty. Zniknął razem z przebudową mechaniki, bo gasił bossa także na
**każdej świeżej instalacji**. Cofanie nagród nie zniknęło: przeniosło się do trasy
`POST /api/snakes/admin/coop/revert-rewards`, czyli da się je uruchomić kiedykolwiek,
a nie raz w życiu przy starcie.

**W jej miejsce: `relaunchBossOnce`** (flaga `boss_relaunch_v2_done`). Produkcja miała
`boss_enabled = '0'` po tamtym hamulcu, więc sam deploy by bossa nie zapalił. Ta migracja
robi to raz: ustawia `coop_threshold_override` **wprost** (w `sl_meta` mógł siedzieć stary
override, który po cichu przebiłby nowy default z kodu), domyka przeterminowaną walkę
**bez nagród i bez kar** — inaczej pierwszy tik schedulera rozliczyłby ją jako przegraną
i zabrał wszystkim po 50 coins za walkę, której nikt nie miał szans rozegrać — i startuje
świeży cykl. Flaga pilnuje, żeby **świadome wyłączenie bossa z panelu zostało wyłączeniem**:
kolejny restart go nie wskrzesza.

Nazwa flagi niesie **wersję mechaniki**. Kolejna przebudowa, która ma wystartować bossa od
nowa = podbicie numeru (`boss_relaunch_v3_done`); stara flaga zostaje i niczego nie blokuje.
Ten sam wzorzec ma baner w UI (`BOSS_NOTICE_VERSION` w `public/sl/boss.js`) — podbicie
wersji sprawia, że ogłoszenie wraca wszystkim, także tym, którzy zamknęli poprzednie.
Baner „faza testów" jest od października 2026 wyłączony (`BOSS_NOTICE_ACTIVE = false`);
nowe ogłoszenie = nowa treść, podbita wersja i wyłącznik z powrotem na `true`.

## Jak testować

Nie ma testów automatycznych, więc: świeża baza, serwer na porcie testowym, `curl`.

```bash
rm -rf db && mkdir -p db
PORT=31535 ADMIN_PASSWORD=123michal node server.js &
curl -s -X POST localhost:31535/api/register -H 'Content-Type: application/json' -d '{"nickname":"Ala"}'
# ... scenariusze przez curl, token leci w nagłówku X-Token
rm -rf db   # na koniec
```

- Rzut wymaga **zdjęcia profilowego**; serwer sprawdza magiczne bajty JPEG (`FF D8`),
  więc do testów wystarczy sztuczny plik z poprawnym nagłówkiem.
- Boss bywa domyślnie wyłączony — włącz przez `POST /api/snakes/admin/coop/toggle`.
- Admin: GET/DELETE biorą `?password=`, POST bierze `{password}` w ciele.
- Zawsze `node --check` na każdym zmienionym pliku: `server.js`, `lib/*.js`, `routes/*.js`,
  `public/snakes.js`, `public/sl/*.js`, `public/i18n.js`, `public/i18n/*.js`.
- Wersja angielska: w przeglądarce `localStorage.ui_lang = 'en'` (albo przycisk 🇬🇧),
  przeklikaj ekran i wywołaj w konsoli `i18nMissing()` — lista polskich tekstów bez klucza.
  Słowniki da się też sprawdzić w node: wczytaj `public/i18n.js` i `public/i18n/en-*.js` na
  atrapie `window`/`document` (z `localStorage.getItem = () => 'en'`) i wołaj `I18N.t(tekst)`.
  Skrypt panelu admina siedzi inline w `snakes-admin.html` — trzeba go wyciąć, żeby
  sprawdzić składnię.
- **Rzuty działają tylko w oknie gry** (domyślnie pon–pt, 8:00–16:00). Okno zmienia się
  w panelu admina (karta „Godziny gry", `POST /api/snakes/admin/play-hours` z
  `{start, end, weekends}` albo `{reset: true}`) i siedzi w `sl_meta`
  (`play_start_hour`, `play_end_hour`, `play_weekends`). „Bez blokady" = 0–24 z weekendami.
  Na produkcji pamiętaj wrócić do domyślnych — to ustawienie przeżywa restart. Serwer czyta
  okno zawsze przez `slPlayHours()`, nigdy wprost ze stałych `SL_PLAY_*_HOUR` (to tylko
  domyślne z env). Do testów konkretnej daty (np. Halloween) dalej przydaje się atrapa zegara:
  `node --require faketime.js server.js`, gdzie preload nadpisuje `global.Date` klasą
  przesuniętą o stałą różnicę. Nie modyfikuj do tego kodu projektu.
- Bossa najszybciej ustawia się w dowolnym stanie przez `POST /api/snakes/admin/coop/boss`
  z `{hp}`, a przegraną wymusza `POST /api/snakes/admin/coop/config` z `deadline_at`
  w przeszłości (rozlicza się od razu, bez czekania na tik schedulera).
- Testując front, uruchamiaj **prawdziwą funkcję wyciętą z pliku** na atrapie DOM, zamiast
  odtwarzać jej logikę w teście — inaczej testujesz swoją kopię, nie kod, który pojedzie.

## Konwencje

- **Cały tekst dla użytkownika po polsku**, łącznie z komunikatami błędów i Discordem —
  a każdy nowy tekst widoczny dla gracza dostaje też klucz w `public/i18n/en-*.js`
  (patrz „Teksty z panelu i wersja angielska"). Regulamin i opisy zmienia się w panelu albo
  w `SECTIONS` w `lib/content.js`, nie w HTML-u.
- **Komentarze tłumaczą DLACZEGO**, nie co robi kod — i to jest tu cenne. Przy przenoszeniu
  kodu zabieraj je ze sobą.
- Front: `esc()` na wszystkim, co wchodzi do HTML; klasa `is-me` oznacza „to ja"
  (pionek, ranking, chipy bossa, wpisy w dzienniku); `showToast()` do informacji zwrotnej.
- Panel gracza odświeża się co 10 s — przy przerysowaniu trzeba zachowywać to, co użytkownik
  właśnie wpisuje (patrz pole wpłaty dla bossa).

## Znane, niezałatane

- **Cofanie dnia (`/admin/day/rollback`) jest WYŁĄCZONE** (cały dzień cofa się teraz
  przywróceniem porannej kopii zapasowej, patrz „Kopie zapasowe”) — stała `SL_DAY_ROLLBACK_ENABLED
  = false` tuż nad trasą, blokada zwraca 503. To świadoma decyzja właściciela, nie awaria:
  funkcja czeka na przebudowę. Blokada siedzi po stronie SERWERA, bo trasa jest wystawiona
  na świat i schowanie przycisku niczego by nie zamknęło; w panelu admina karta jest
  wyszarzona, a przycisk `disabled`. **Nie odblokowuj jej mimochodem** — odblokowanie to
  świadoma zmiana tej jednej stałej na `true`, po naprawieniu powodów niżej.
- **Cofanie dnia i ruchu nie odkręca skutków rzutu dla INNYCH graczy.** Dotyczy to
  obu narzędzi, ale cofanie pojedynczego ruchu (`undo-move`) **ZOSTAŁO włączone** — działa
  na jednym ruchu, więc pomyłka jest tania i do poprawienia ręcznie w panelu. Nie odkręca:
  - **Kieszonkowca.** Rzut dopisuje do salda `earned - curseCoinSteal`, a cofanie odejmuje
    pełne `earned`, więc ofiara traci 50 coins za dużo, a rzucający zatrzymuje swoje 50.
    `sl_moves` nie pamięta tej różnicy ani przelewu. To główny powód wyłączenia cofania dnia.
  - **Zbić.** Ofiara zostaje na polu, na które spadła, bez zabranych coins, a zbijający
    zatrzymuje coins i `SL_KNOCKBACK_POINTS`. Dotyczy to całej kaskady. Wiersze
    `knockback`/`bonus` w `sl_points_log` mają `ref = NULL`, więc naprawa wymaga najpierw
    zapisywania ich z `ref` tury.
  - **Zużytych Freeze i klątw.** Nie wracają do ekwipunku.
- **Scheduler Discorda Wordle (`lib/wordle.js`) loguje „powiadomienie wysłane"**, choć
  wywołanie jest zakomentowane.
- **~540 z 1397 linii `public/style.css` to martwy kod** po bukmacherce, ładowany na
  wszystkich stronach. Do tego `.lb-row`, `.lb-rank`, `.lb-nick` i `:root` są zdefiniowane
  po dwa razy — pierwszy zestaw jest w całości nadpisywany, więc zmiany w nim nie działają.
- **Tekst nadpisany w panelu, który wpisze liczbę zamiast zmiennej** (np. „8:00–16:00"
  zamiast `{godziny}`), znów zacznie kłamać po zmianie ustawień — panel pokazuje listę
  zmiennych, ale nie pilnuje, czy ich użyto. Wersje PL i EN nadpisuje się osobno: poprawka
  tylko polskiej zostawia angielską przy starym (domyślnym) tekście.
- **Okienko promocji garderoby (`#promo-overlay`) i baner bossa** mają treść w HTML/JS,
  nie w panelu — oba są dziś wyłączone stałymi (`PROMO_ACTIVE`, `BOSS_NOTICE_ACTIVE`).

Plansza Skoku: `lib/heist-map.js` zapisuje tygodniowy układ w `heist_maps`: n różnych aktywnych w ostatnich 7 dniach + 5 miejsc, zwężających się ku sejfowi. Demo-skoki (`is_demo=1`) nie liczą się do n. Mróz/klątwa/psikus wymagają korytarza do pokoju celu; kliknięcie kupuje i rzuca atomowo, bez kosztu przy błędnym zasięgu.

Aktualne reguły: trzy skoki dziennie + jeden kupiony; Wordle i biuro po 10 coins. `heist_coin_bonus_v1` wymienia stare bilety raz. Węże zachowują pełny wynik/saldo, Skok ma bazowe 0 coins. Pokoje mają pojemności (dla n=9: 4,3,3,2,1); n+5 to suma miejsc, a nie liczba pokoi. Zbicie tylko przy pełnym pokoju; tarcza odsyła wchodzącego bez przekroczenia pojemności. Recepcja to bezpieczna poczekalnia. Analiza i reprodukcja: `docs/balance/report.md`, `scripts/balance/`.

Taktyka v5: `TACTICAL_ROOMS` i `roomPlan` w heist-engine.js są źródłem połączeń i stawek pokoju. Mapa to rysunek biura na trzech poziomach (`public/heist-office.js`, przybliżanie z poziomami szczegółów liczone w przeglądarce), a wejście klika się w karcie wybranego pokoju pod mapą. Od v6 każdy pokój łączy się z każdym (`links` to pełny graf ruchu i zbicia), ale ataki sięgają tylko sąsiadów z `near` (stare połączenia według budynku); Biuro prezesa dopiero jako 3.–5. wejście (`roomOpenAt`, `locked` w stanie). Nowa para pokoi na różnych poziomach potrzebuje wpisu w `VIA` w heist-office.js. Id pokoi są te same co w v4 (id 3 to dziś Sekretariat). Wartości wejścia są per cel, z +3 pp czujności za wejście i modyfikatorem dnia. `entry_options` w każdym pokoju są wiążącym podglądem zwykłego ryzyka (ukryte klątwy pozostają ukryte). Dym chroni 60%. Powrót do Lobby bankuje i kończy skok, bankowanie przyciskiem zostawia pozycję. Nie przywracaj liniowych stawek przy refaktorze. Stare analizy w docs/balance/report.* są archiwalne; aktualne strategie sprawdza tactics.js, a transakcje weryfikuje verify.js.

Zbicie w Skoku wysyła ofiarę zawsze do Lobby (0), nie na poprzednią pozycję atakującego. Zdarzenie bump ma to_node=0. Samo zbicie nie kończy aktywnego skoku ofiary i nie zużywa jej wejścia; nie przyznaje dodatkowego skoku.

Prezent od Mikołaja (`lib/heist-gift.js`): raz dziennie między 9 a 15 w losowym pokoju; pierwsze udane wejście dostaje 25–60 pkt (tylko `heist_points`, nigdy coins). Pokój i godzina nie trafiają do payloadu przed zrzutem.

Garderoba Skoku: kostiumy z `season: 'heist'` w katalogu `lib/costumes.js` (w trybie Skoku
`activeSeasonId()` zwraca `'heist'`). Płaci się je coins SKOKU akcją `costume`, która woła
`costumes.slBuyWith(…, pay)` wewnątrz transakcji Skoku; saldo węży (`sl_state.balance`) nic
tu nie kupi, a stara trasa `/api/snakes/costumes/buy` jest zablokowana (410). Kostiumy
z sezonów węży nie wracają do sprzedaży. Karty sklepu mają klasy `heist-costume-*`, bo
`.costume-card`/`.costume-preview` należą do sklepu węży w `snakes.css`.

Niespodzianki w mapie Skoku (`EGGS`, `EGG_POINTS` = 5, tabela `heist_eggs`): trzy rysunki widoczne dopiero z bliska, każdy daje pkt raz na tydzień rankingu, nigdy coins. Bez podpowiedzi na mapie; zdarzenie publiczne nie zdradza, która to była. Szczegóły: `docs/biurowy-skok.md`.
