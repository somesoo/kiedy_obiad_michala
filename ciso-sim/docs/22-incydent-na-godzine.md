# 22. Incydent na godzinę: SIEM i SOAR naprawdę

Jeden incydent, jedna godzina, prawdziwe narzędzia. Gracz ma nocny dyżur w szpitalu, w którym
ktoś właśnie szykuje ransomware. Śladów szuka w SIEM-ie, komputery i konta odcina w Energy SOAR,
a w **Centrum incydentu** (`/lo/`) dzwoni do ludzi i zapisuje, co ustalił. Nie ma prowadzenia firmy
ani miesięcy: to osobny tryb obok kampanii (`docs/18-…`) i labu S07 (`docs/21-…`).

Scenariusz: [`S02-piatek.godzina.js`](../scenariusze/S02-piatek.godzina.js), na podstawie
[S02 „Piątek, 23:47"](../scenariusze/S02-piatek-2347.md). Kod: [`incydent/`](../incydent/).
Przed pierwszą grą jest samouczek: [`S02-samouczek.godzina.js`](../scenariusze/S02-samouczek.godzina.js) (22.3).

## 22.1. Co jest prawdziwe, a co udawane

| Element | Jak działa |
|---|---|
| Logi | prawdziwe dokumenty w Logserverze, w indeksach tylko tego gracza (`lo-<gracz>-…`). Na starcie jest historia, reszta **dochodzi w chwili, gdy się wydarza** |
| Alerty, sprawy, zadania, cele (observables) | prawdziwe, w osobnej organizacji gracza w SOAR-ze |
| Szablony spraw | `LO-dyzur-podstawowy` (trzy pierwsze zadania, kolejne dochodzą w trakcie) i `LO-ransomware-zaawansowany` (same narzędzia) |
| Playbooki | 7 prawdziwych workflow w n8n, uruchamianych z zadania przyciskiem „▶ Wykonaj zadanie" (responder RunWorkflow) |
| Skutek playbooka | udawany: zmienia stan szpitala w grze, ale widać go w kolejnych logach i w dzienniku zadania |
| Szpital, ludzie, napastnik | silnik gry (`incydent/silnik.js`). Adresy napastnika są z puli dokumentacyjnej, więc nic nie trafi do obcej sieci |

Napastnik **reaguje**. Odcięcie jednego z jego wejść mówi mu, że go widać, więc przyspiesza.
Bezczynność też jest decyzją: atak toczy się do końca sam.

## 22.2. Poziomy

Na podstawowym incydent jest zawsze ten sam. Na zaawansowanym losuje się jedna z trzech wersji ataku i mniej podaje się na tacy.

| | Podstawowy | Zaawansowany |
|---|---|---|
| Alerty | same trafiają do jednej sprawy, z gotowymi celami i wyszukiwaniem | surowe, osobno, w tym pięć fałszywych |
| Sprawa | założona | zakłada ją gracz z alertu i sam wybiera szablon |
| Zadania | na start trzy, kolejne dochodzą, gdy stają się potrzebne; także „cofnij się po śladach" czy „powiadom ludzi" | same narzędzia, wszystkie od razu |
| Logi na start | ok. 1800, w jednym indeksie | ok. 5200, w pięciu osobnych indeksach |
| Wejście dostawcy | ma własny alert | trzeba je znaleźć |
| Tempo napastnika | zaczyna wolniej (×2 czasu), ale przyspiesza co 10 minut, a po spłoszeniu gwałtownie | szybsze (×0,9), mocniej przyspiesza po spłoszeniu |
| Podpowiedź | 0,5 / 1 / 1,5 min | 2 / 3 / 5 min, ostatnia także −2 pkt |
| Wersja ataku | załącznik | załącznik, VPN dostawcy albo pendrive |
| Gotowe zapytania w ściądze | za darmo | −2 pkt za każde, składnia i spisy za darmo |
| Logi na żywo na ekranie gry | treść wpisów | tylko liczba wpisów |
| Odcięcie kogoś niewinnego | ostrzeżenie | kara |

### Poziom zaawansowany: wersje, kary i powrót napastnika

Gracze techniczni kończyli ten poziom ze stoma punktami: fabuła była ta sama co na podstawowym, taśma logów na starcie pokazywała
konto i adresy napastnika, a blokowanie wszystkiego naraz nic nie kosztowało. Stąd zmiany.

**Trzy wersje ataku** (`ustawWersje`). Serwer losuje je przy starcie i nie daje tej samej dwa razy z rzędu.

| Wersja | Początek | Serwer z alertu | Konta VPN napastnika |
|---|---|---|---|
| `zalacznik` | faktura na stacji rejestracji | ZAL-FS01 | dostawca HIS |
| `vpn` | konto dostawcy HIS, wejście na stację informatyków | ZAL-PACS01 | dostawca HIS i konto pracownika |
| `pendrive` | program z pendrive'a na laptopie | ZAL-LAB01 | serwis RTG |

Mail z fakturą przychodzi zawsze, ale otwarto go tylko w pierwszej. Pytanie „od czego się zaczęło" brzmi wszędzie tak samo, żeby nie zdradzać wersji.

**Wynik = bezpieczeństwo (60) + śledztwo (40) − kary − podpowiedzi.** Śledztwo to odpowiedzi na pytania, dowody z obu komputerów
i zawiadomienia. Osobnego raportu gracz nie pisze (decyzja właściciela): dowodem pracy są odpowiedzi.

| Kara za szkodę | Punkty |
|---|---|
| wyłączenie serwerowni przed zebraniem dowodów | 15 |
| odcięcie zdrowego systemu medycznego albo konta osoby na dyżurze | 10 |
| odcięcie innego zdrowego komputera | 5 |
| blokada niewinnego konta albo adresu | 3 |

- Razem najwyżej 30. Samo odcięcie zajętego komputera nigdy nie jest karane, nawet przed dowodami: pamięć i dysk zostają.
- Serwer kopii i jego konto można odciąć zawczasu bez kary, bo każe tak procedura.
- Kar nie widać do końca gry, bo inaczej blokowanie na próbę zdradzałoby, co należy do napastnika. O skutku mówią ludzie: dzwoni lekarz, który nie może się zalogować.
- Zadanie **Cofnij blokadę** zdejmuje blokadę z celów, z których gracz zdjął znacznik IOC. W ciągu 5 minut oddaje połowę kary.
- Osoby na dyżurze są w obu ściągach, żeby kara nie była pułapką.

**Napastnik wraca.** Gdy straci jedno wejście, po 1,5 minuty wchodzi przez VPN na innym koncie i zostaje na kolejnym komputerze.
Wyprzedzi go ten, kto najpierw zablokuje konta, bo tej straty od razu nie widzi. SOAR nie ma sztucznych limitów: można działać naraz.

**Ludzie przerywają** (`S02-rozmowy.godzina.js`). Nie ma za to osobnych punktów: ceną jest zajęty telefon i skutki. SIEM i SOAR działają cały czas.

- **Telefony przychodzące:** najwyżej 6 na godzinę, jeden naraz, tylko przy wolnej linii. Dzwoni 45 s. Dźwięku nie ma, a w cudzym SIEM-ie i SOAR-ze nic nie narysujemy, więc telefon ma własne
  **okienko zawsze na wierzchu** (obraz w obrazie, Chrome i Edge, wymaga HTTPS), z przyciskami. Otwiera je kliknięcie „Zaczynam dyżur", a zamknięte
  wraca przyciskiem „Pokaż telefon na wierzchu". Do tego miga tytuł i ikona karty gry (`budzik.js`), a w grze jest czerwony pasek z ramką.
  W Firefoksie i Safari zamiast okienka jest powiadomienie systemowe.
  Można odebrać, odrzucić albo raz odłożyć na 5 minut. Ważne sprawy wracają drugi raz, a potem człowiek robi po swojemu: wyłącza komputer z dowodami,
  wstrzymuje przyjęcia albo zwołuje sztab wcześniej. Dziennikarz i drukarka tylko zabierają czas.
- **Kto dzwoni pierwszy, temu nie przerywają.** Rozmowa z dyrektorem trwa 1–3 minuty, tym krócej, im więcej ustalono.
- **Sztab** około 20. minuty: 4 minuty bez telefonu albo zastępca. Zastępca wystarcza od czterech ustaleń, inaczej dyrektor dzwoni jeszcze raz.
- **Czat zespołu:** raz trafna obserwacja, raz błędna rada. Kto miał rację, widać dopiero w podsumowaniu.
- **Przed startem** gracz czyta, że bez rozmów nie wygra i czego się spodziewać. Liczb punktów tam nie ma (decyzja właściciela).

**Fałszywe tropy** wyglądają jak prawdziwe, ale da się je wyjaśnić: kopia zdalna wysyła ponad 20 GB co noc na ten sam adres,
a informatyk co wieczór instaluje agenta z domu (można do niego zadzwonić).

Liczby żyją w `poziomy` w pliku scenariusza. Podpowiedź kosztuje czas: starszy
analityk zajmuje telefon, więc w tej chwili nie zadzwonisz do dyrektora (`docs/21-…`, 21.3). Na podstawowym zabiera też
punkty jak wskazówka przewodnika, bo mówi to samo i inaczej byłby darmowym obejściem.

### Tempo na podstawowym

Dawniej napastnik działał tu dwa razy wolniej i tyle. Szyfrowanie wypadało w 74. minucie, więc w godzinnej grze nie zaczynało się nigdy,
i nawet zablokowanie jednego adresu (podręcznikowy błąd) kończyło się obroną 100/100. Teraz:

- **Wysyłka danych** rusza w 4. minucie, a alert o niej przychodzi około 10. Kto działa szybko, zobaczy przynajmniej ją.
- **Co 10 minut** napastnik skraca resztę planu o jedną piątą i szybciej wysyła dane. Od 20. minuty szyfruje przy tym po jednym
  komputerze, zaczynając od księgowości, a nie od systemów medycznych. Bez reakcji pełne szyfrowanie zaczyna się przed 50. minutą.
- **Zablokowany jeden adres albo jeden komputer** mówi mu, że ktoś go ściga: po 2 minutach szyfruje pierwszy komputer, kolejne kroki robi
  co 2 minuty, a dane wysyła dwa razy szybciej. Gracz dostaje o tym alarm. Cele odcinane jeden po drugim liczą się jako jedno działanie.
- Kto napastnika całkiem wyrzuci, ten naprawdę go zatrzymał: przyspieszanie działa tylko, dopóki ma on skąd działać.

| Blokada jednego adresu w 12. minucie, a reszta | Obrona | Bez tego błędu |
|---|---|---|
| w 16. minucie | ok. 87 | 99 |
| w 22. minucie | ok. 56 | 91 |
| nigdy | 30–38 | 29 |

**Kolejność historii.** Telefon do inspektora ochrony danych pojawia się razem z alertem o wysyłce i przewodnik stawia go od razu na wierzchu;
zawiadomienie później niż 10 minut po alercie liczy się w połowie. Pytanie o załącznik przychodzi dopiero po wyrzuceniu napastnika
(najpóźniej w 40. minucie), a pozostałe otwierają się po kolei, a nie wszystkie naraz.

**Szum w logach** (oba poziomy). W poczcie jest kilkadziesiąt zwykłych załączników (pdf, jpg, txt, pptx, docx, xlsx i inne), także faktury i pliki wysłane do osoby,
od której się zaczęło. Wejść przez VPN jest na starcie ponad 70 i w trakcie gry stale przybywa, więc szukane konto nie leży na górze listy.

### Prowadzenie za rękę (tylko poziom podstawowy)

Z boku ekranu, tam gdzie w samouczku, jest zawsze **jeden bieżący krok**: co się stało, dlaczego to ważne i co zrobić.
Każde kliknięcie zamawia dokładniejszą wskazówkę. Pierwsza ładuje się **10 s**, druga **15 s**, a kolejne 30, 60 i 90 s
(`czas_wskazowki`): prosta podpowiedź ma przyjść od razu, a gotowe rozwiązanie dopiero po chwili. W tym czasie warto szukać samemu,
bo kto znajdzie odpowiedź wcześniej, nic nie płaci. Dawniej każda ładowała się minutę i na prostą podpowiedź czekało się za długo.
Klikanie do gotowca jest przez to szybsze niż dawniej, ale nadal daje 0 punktów.

Wskazówki są pisane dla kogoś, kto **nie pracuje w SOC**: mówią, co kliknąć i w której kolumnie patrzeć, a obce słowa wyjaśniają od razu.
Nazwy pól są tylko w samych zapytaniach. Drugi krok („z którego komputera wszedł") jest na podstawowym jednym zapytaniem: wpis
o logowaniu podaje tam nazwę komputera (`nazwy_zrodel`), a nie sam adres. Na zaawansowanym nadal trzeba sprawdzić, czyj to adres.

Kolejne wskazówki:

1. **kierunek**: czego i gdzie szukać;
2. **zapytanie** do wklejenia w SIEM-ie;
3. **prawdziwe wiersze logów** gracza, które powinny wyjść;
4. **gotowa akcja**: przycisk, który wpisuje odpowiedź albo dzwoni.

Przy SOAR-ze trzecia wskazówka to **rysunek, gdzie kliknąć** (na ekranie sprawy są trzy zębatki, działa tylko ta na końcu
wiersza zadania), z przyciskiem „Zaznacz cele za mnie", a ostatnia to „Uruchom to za mnie". Gra zaznacza wtedy cele
i uruchamia prawdziwy responder na prawdziwym zadaniu, więc skutek nadal przychodzi wyłącznie z SOAR-a.

Kolejność kroków to praktyka reagowania: najpierw rozpoznanie i uprzedzenie ludzi, potem odcięcie wszystkiego naraz.
Krok zalicza skutek, więc można działać po swojemu, a krok odłożyć na później. Wskazówki nie zajmują telefonu, ale zegar płynie.

**Cena wskazówek rośnie wykładniczo.** Wynik = obrona szpitala × samodzielność. Każdy krok ma pulę 100%, każda następna
wskazówka kosztuje dwa razy tyle co poprzednia, a wszystkie razem całą pulę:

| Odsłonięte | krok z 4 wskazówkami | z 3 | z 2 |
|---|---|---|---|
| 1 | zostaje 93% | 86% | 67% |
| 2 | 80% | 57% | 0% |
| 3 | 53% | 0% | – |
| 4 | 0% | – | – |

Samodzielność to średnia z kroków, które gracz zrobił albo podejrzał. Kto tylko klika wskazówki do końca, ma więc 0, także
gdy skończy przed czasem, choć szpital zwykle uratuje (obrona ok. 95, gdy na każdą wskazówkę czeka do końca; `incydent/proba.js`).
Ekran pokazuje cenę przed kliknięciem, a ekran końcowy obie liczby osobno. Na zaawansowanym wynik = obrona. Treść: `scenariusze/S02-prowadzenie.godzina.js`.

**Ściągi** wysuwają się z prawej krawędzi na obu poziomach i nic nie kosztują. SIEM: gotowe zapytania do przerobienia, składnia,
spis serwerów, kodów, źródeł i pól; jest też na stronie SIEM-u, gdzie kliknięcie od razu szuka. SOAR: jak zaznaczyć cel, jak
uruchomić zadanie (z rysunkiem), co na czym działa i co zrobić, gdy nie działa. Wzory nie dotyczą komputerów ani kont z ataku (test).
**Procedura** (trzeci uchwyt) to dokument szpitala na wypadek ransomware: etapy, listy do odhaczania, zadania w SOAR-ze i terminy
zgłoszeń. Treść jest w jednym pliku `incydent/public/procedura.html`, dostępnym też jako `/lo/procedura` z przyciskiem druku i zapisu do PDF.
W samym SOAR-ze ściągi nie ma, bo to cudzy ekran: zostaje w karcie gry.

Przewodnik obwodzi na żółto pole bieżącego kroku (SIEM, telefon albo SOAR), ale **niczego nie chowa**. Wersja, która
pokazywała tylko jedno pole naraz, odpadła po próbie: bez całej sytuacji na ekranie gra traciła sens.

### Wprowadzenie i okienka

Przed startem, na obu poziomach, jest **wprowadzenie**: cztery obrazki z historią (szpital jako budynek, hasła jako klucze) i trzy narzędzia
jednym zdaniem. Zegar jeszcze stoi. Treść: `wprowadzenie` i `na_start` w scenariuszu; mówi tyle, ile sam alarm.

**Okienko na środku** pojawia się, gdy skutek naprawdę zajdzie: dobra odpowiedź, zakończona rozmowa, wynik z SOAR-a. Zielone znaczy
„załatwione". Złote pojawia się na podstawowym, gdy napastnikowi coś jeszcze zostało, np. po odcięciu jednego z dwóch komputerów, i mówi,
**co się zmieniło, co zauważył napastnik i co mu zostało**. Zdania biorą się ze stanu silnika (`poPlaybooku`). Na zaawansowanym jest tylko sam skutek,
bo ustalenie, ile wejść zostało, należy tam do gracza. Okienko
zostaje, dopóki gracz go nie zamknie (przycisk, Esc albo kliknięcie obok): wersja znikająca po 7 s ginęła, gdy ktoś patrzył w SIEM na drugim ekranie.
Samo znika tylko „Zadanie ruszyło" po uruchomieniu czegoś w SOAR-ze.

**Historia kroków** to te same wpisy, od najnowszego, z godziną i punktami; każdy da się rozwinąć. Na podstawowym jest pod bieżącym krokiem
w przewodniku, na zaawansowanym pod trzema polami, a po grze przy wyniku.

### Mapa ataku

W szufladzie „Mapa ataku" przy prawej krawędzi (tak jak ściągi) rysuje się przebieg ataku: początek → pierwszy komputer → skradzione konto → serwer z alarmem,
a od niego odnogi (wyciek, serwer kopii, konto kopii, polecenie dla wszystkich komputerów, szyfrowanie, drugie wejście).
Na każdym poziomie służy do czegoś innego (decyzja właściciela):

| | Podstawowy | Zaawansowany |
|---|---|---|
| Czym jest | planem do odkrywania | zbiorem połączonych faktów |
| Czego gracz nie wie | szary obszar „do zbadania", a gdy padnie pytanie, klikalne pole | nic: ani pola, ani pustego miejsca |
| Na starcie | sześć szarych obszarów i serwer z alarmem | sam serwer z alarmem |
| Zdarzenia (serwer kopii, zasady grup) | gdy zajdą | dopiero, gdy gracz je ustali albo cofnie |

Pełna ramka to fakt, zielona: gracz już to odciął albo zablokował, czerwona: szkoda. Trafiona blokada nie dodaje pola, liczy się odpowiedź.

Gdy w zamkniętej szufladzie coś dojdzie, na uchwycie pojawia się kropka, a po otwarciu nowe pola błyskają. Kliknięcie pytania zamyka szufladę
i ustawia kursor w polu odpowiedzi. Na wąskim ekranie uchwytów nie ma, mapę otwiera link w polu SIEM-u.

Mapa jest darmowa, więc nie może być podpowiedzią. Nazwy szarych obszarów to pytania, które zadaje się przy każdym takim włamaniu.
Konto kopii, zasady grup i szyfrowanie nie mają szarego obszaru, bo mogą nie zajść. Na zaawansowanym fakty stoją zawsze obok siebie,
żeby z dziury w układzie nie dało się odczytać, czego brakuje, i żaden alert z SOAR-a nie jest potwierdzany.

Po grze na obu poziomach cały przebieg jest przy wyniku, a to, czego gracz nie ustalił, ma dopisek „nie ustalono". Treść: `scenariusze/S02-mapa.godzina.js`.

**Po wdrożeniu otwarta karta sama wczytuje nową wersję** (`x-lo-wersja` w odpowiedziach, `<meta name="wersja">` w stronie).

### Co i kiedy się pojawia

Na starcie są jeden alert, jedno pytanie i dwa telefony. Reszta dochodzi z trzech powodów:

- **bo coś się stało**: alert o kopiach przynosi zadanie „Odłącz kopie zapasowe", duży transfer telefon do inspektora ochrony danych;
- **bo gracz coś ustalił**: znana stacja otwiera rozmowę z jej użytkownikiem i pytanie o drugie wejście (na zaawansowanym o początek ataku);
- **bo minął czas**: to bezpiecznik, żeby nikt nie utknął na jednym tropie.

Pytanie nigdy nie wyprzedza zdarzenia, o które pyta, bo samo byłoby podpowiedzią. Dawkowanie **odsłania, ale nie
zamyka**: każdy telefon można wykonać od razu z „Książki telefonicznej" pod listą, więc gracz, który myśli o krok
do przodu, nie musi czekać. Wyjątkiem jest rekomendacja w sprawie okupu: nie ma jej, dopóki nie ma szyfrowania.
Na poziomie podstawowym zadania-playbooki także czekają na swoją chwilę. Warunki: pola `gdy` w scenariuszu.

Wszystko, co trwa, ma na ekranie pasek postępu z odliczaniem: rozmowa nad listą telefonów, playbook nad
wiadomościami, blokada po złej odpowiedzi nad pytaniami. Skutek pojawia się w chwili, gdy pasek dobiegnie końca.

### Logi na żywo

W trakcie gry dochodzi kilkanaście zwykłych zdarzeń na minutę (`NA_ZYWO` w scenariuszu), a między nimi ślady napastnika.
Widać to w dwóch miejscach: na taśmie u dołu ekranu gry (ostatnie cztery wpisy) i na stronie SIEM-u, która przy włączonym
„Na żywo" co 3 sekundy dokłada na górę nowe wiersze pasujące do zapytania. Odcięty komputer przestaje się odzywać.

**Indeksy.** Na podstawowym wszystkie logi są w jednym (`lo-<gracz>-latwy-siem`), a źródła to filtry z licznikami. Na zaawansowanym
każde źródło ma osobny indeks: `lo-<gracz>-trudny-windows`, `-edr`, `-vpn`, `-zapora`, `-poczta`. Widoku „wszystko naraz" nie ma, więc
gracz musi wiedzieć, gdzie szukać, i sam złożyć ślad: adres z logowania w `windows`, program w `edr`, połączenie w `zapora`.
Alerty są osobno (`…-alerty`) na obu poziomach. Samouczek ma `lo-<gracz>-cwiczenie-*`, więc logi obu gier zostają obok siebie. Ustawia to `indeksy` w poziomach scenariusza.

## 22.3. Dla gracza

**Pierwszy raz? Zacznij od samouczka** (żółta karta na ekranie startowym). To próbny alarm na prawdziwych
narzędziach: jeden telefon, jedno zapytanie w SIEM-ie, jeden playbook w SOAR-ze. Zegar stoi, nie ma napastnika
ani oceny. Kroki zaliczają się same, gdy skutek naprawdę zajdzie. Samouczek uczy obsługi narzędzi i niczego nie
zdradza o właściwym ataku. Ćwiczenie samo zamyka się po godzinie.

1. W `/lo/` kliknij „Zarejestruj się", wybierz nazwę i hasło **tylko do tej gry**. Konto tworzy się 1–2 minuty
   (gdy prowadzący zatwierdza zgłoszenia, dopiero po jego zgodzie), a potem gra otwiera się sama. To samo hasło działa w SOAR-ze (`/base/`) i w SIEM-ie.
2. Wybierz poziom i przeczytaj wprowadzenie. Zegar rusza po „Zaczynam dyżur" i nie da się go zatrzymać.
3. Alert w SOAR-ze mówi, od czego zacząć. Szukaj dalej w swoich indeksach: `lo-<gracz>-latwy-*` albo `lo-<gracz>-trudny-*`.
4. Żeby coś odciąć: w zakładce Observables dodaj cel i **zaznacz „Jest IOC"**, a potem przy zadaniu
   (np. „Odetnij komputer od sieci") kliknij zębatkę i „▶ Wykonaj zadanie". Zadanie działa na wszystkie cele
   z tym znacznikiem, które mają jego typ (tabela niżej).
5. Wynik pojawi się w dzienniku zadania po czasie, który ta czynność zajmuje (1–8 minut).
6. Rozmowy, papiery i ustalenia są w `/lo/`. Zła odpowiedź blokuje następną na minutę.
7. Koniec jest po godzinie albo gdy klikniesz „Zakończ dyżur". Potem widać całą prawdę.

**Czas:** w fabule jest 23:47, w logach prawdziwa godzina. Chwila startu to 23:47.

### Nazwy w SOAR-ze

**Zadania** mówią zwykłym językiem, co się stanie, a ich nazwy są te same w SOAR-ze, przewodniku, ściągach i procedurze, na obu poziomach (testy).
**Typy celów** zostają branżowe i po angielsku, po jednym na rodzaj celu, a ściąga SOAR tłumaczy, co znaczą (decyzje właściciela).

| Typ | Co to jest | Zadania |
|---|---|---|
| `hostname` | komputer albo serwer | Odetnij komputer od sieci, Zabezpiecz dowody z komputera, Odtwórz serwer z kopii |
| `account` | konto | Zablokuj konto |
| `ip` | adres w sieci | Zablokuj adres w internecie |
| – | bez celu | Odłącz kopie zapasowe, Cofnij polecenie dla wszystkich komputerów |

- Typ `account` zakłada instalator. Lista typów jest **wspólna dla całego SOAR-a**, więc widzą go też organizacje spoza gry.
- `source-ip` i `destination-ip` nie są z gry. Używa ich workflow „SOC Alert Orchestration" w organizacji `soc`, który szuka atakującego
  tylko po `source-ip`. Workflow jest do wyrzucenia (decyzja właściciela), ale dopóki działa, usunięcie typów by go zepsuło. Gra ich nie pokazuje, ale cel dodany pod takim typem przyjmie.
- „▶ Wykonaj zadanie" to nazwa instancji respondera w Corteksie gracza. Skrypt pod spodem nadal nazywa się `RunWorkflow_1_1`.

### Karty SOAR i SIEM

Przyciski otwierają oba narzędzia w nowych kartach, już zalogowane. Każde ma jedną kartę: kolejne kliknięcie przenosi ją
na właściwe miejsce, zamiast otwierać następną.

- **SOAR** to prawdziwy interfejs. Gra loguje gracza hasłem wpisanym przy logowaniu do niej i nigdzie tego hasła nie zapisuje,
  więc gdy sesja SOAR-a wygaśnie, zapyta o nie jeszcze raz. Działa, dopóki gra i SOAR są pod tym samym adresem;
  przy SOAR-ze na innej maszynie trzeba go wystawić przez nginx gry.
- **SIEM** (`/lo/siem`) to wyszukiwarka z gry nad prawdziwymi logami gracza, o tej samej składni zapytań co w Logserverze.
  Gdy ustawisz `LO_SIEM_GUI`, przycisk otworzy zamiast niego prawdziwe GUI, w którym gracz loguje się sam.

### SIEM bez GUI

Na maszynie działa na razie sam węzeł danych. Po podłączeniu GUI wystarczy wzorzec indeksu
`lo-<gracz>-latwy-*` i `lo-<gracz>-trudny-*` z polem czasu `@timestamp`; gracz loguje się kontem `lo-<gracz>`. Do tego czasu te
same zapytania działają przez API. Port 9200 jest dostępny z sieci, ale **bez szyfrowania**: hasło gracza
leci otwartym tekstem, więc tylko w zaufanej sieci:

```bash
# curl zapyta o hasło; 20 najnowszych zdarzeń pasujących do zapytania
curl -s -u lo-ala 'http://<maszyna>:9200/lo-ala-latwy-siem/_search?size=20&sort=@timestamp:desc&filter_path=hits.hits._source' \
  --get --data-urlencode 'q=host.name:"ZAL-FS01" AND event.code:"7045"'
```

Pola są w układzie ECS: `host.name`, `host.ip`, `user.name`, `source.ip`, `destination.ip`,
`event.code`, `event.dataset`, `process.name`, `network.bytes`, `winlog.logon.type`, `message`.

## 22.4. Dla prowadzącego

```bash
incydent/wdrozenie/wdroz.sh root@<maszyna>   # testy, kopia plików, usługa, nginx; można powtarzać
lo-gra dodaj ala      # konto wszędzie; hasło pokazuje się RAZ. Bywa, że trwa 1–2 min (patrz niżej)
lo-gra admin szef     # konto prowadzącego; hasło pokazuje się RAZ, powtórzenie daje nowe
lo-gra lista          # kto gra, na jakim poziomie, ile wysłano
lo-gra odswiez        # po zmianie nazw albo playbooków: podmienia je graczom, wyniki i hasła zostają (wdroz.sh robi to sam)
lo-gra usun ala       # kasuje wszystko, co dotyczy tego gracza
```

- **Rejestracja:** gracze rejestrują się sami, a Ty zatwierdzasz ich w `/lo/admin` (można wszystkich naraz). Zgłoszenia
  zatwierdzaj **przed** spotkaniem albo podczas wprowadzenia. Gdy konto się nie założy, przyczyna jest w
  `journalctl -u lo-gra-konta`, a w panelu jest „Spróbuj ponownie".
- **Rejestracja bez zatwierdzania:** `LO_AUTO_ZGODA=1` w `/etc/lo-gra/lo-gra.env` i `systemctl restart lo-gra`. Gracz widzi od razu
  „Tworzę Twoje konto" z paskiem. Włączaj tylko w zamkniętej sieci, bo każda rejestracja zakłada konta w SIEM-ie i SOAR-ze
  (limit: 100 na godzinę z jednego adresu, bo cała sala wychodzi zwykle spod jednego). Naraz tworzy się 10 kont, reszta czeka w kolejce. Nieudane konto ponawia się w `/lo/admin`.
- **Ranking:** `/lo/ranking` otwórz na ekranie w sali (F11). Nie wymaga logowania, więc widzi go każdy w sieci. Pokazuje
  najlepszy wynik, liczbę podejść i wynik pierwszego, bo za drugim razem gracz zna fabułę, a na podstawowym także liczbę gotowych rozwiązań. Przerwana gra liczy się jako
  podejście, samouczek nie. `lo-gra usun` kasuje też wyniki gracza.
- `lo-gra dodaj` nadal działa, gdy chcesz założyć konto ręcznie. Logserver wczytuje nowe role co około minutę i instalator na to czeka.
- Nowa gra zamyka poprzednią sprawę gracza. Za każdym razem inne są konta,
  stacja, adresy i nazwy plików, więc odpowiedzi nie da się przekazać dalej.
- **Jedna gra na poziom.** Konto ma jedno podejście na podstawowym i jedno na zaawansowanym, a samouczek bez ograniczeń. Dodatkowe daje prowadzący
  w `/lo/admin` („+1 podstawowy", „+1 zaawansowany"). Przerwana gra się liczy, a pomyłka przy wyborze poziomu (do 2 minut i bez żadnego ruchu) nie.
  Domyślną liczbę zmienia `LO_LIMIT_GIER` w pliku środowiska.
- **Po grze** gracz ogląda swoje logi i sprawę tylko do odczytu: indeksy dostają blokadę zapisu, a jego konto w SOAR-ze profil `read-only`.
  Następna gra przywraca profil analityka, a logi i sprawa poprzedniej zostają. Kasuje je dopiero kolejna gra na **tym samym** poziomie albo `lo-gra usun`.
  To 10 małych indeksów na gracza, czyli ok. 500 przy 50 osobach: sprawdź, czy SIEM ma tyle wolnego w `cluster.max_shards_per_node`.
- **Ilu graczy naraz:** cel to 30 na podstawowym i 20 na zaawansowanym. Sama gra zajmuje wtedy ok. 80 MB i 8% rdzenia (pomiar z atrapą SIEM-u i SOAR-a).
  Licencje SIEM-u i SOAR-a muszą pozwalać na tyle **jednoczesnych** zalogowań. Starty idą po 8 naraz, reszta czeka chwilę w kolejce.
- Restart usługi w trakcie gry jest bezpieczny: sesja odtwarza się z listy ruchów, a dane dochodzą.
  Zegar jednak płynie dalej. Trzeba się ponownie zalogować do `/lo/`.
- Dobry plan: 10 min wprowadzenia, 60 min gry, 20 min rozmowy na pytaniach z ekranu wyniku.
  Samouczek najlepiej zadać przed spotkaniem: wychwyci też kłopoty z logowaniem i dostępem do SIEM-u.

<details><summary><b>Zdradza rozwiązanie:</b> oś incydentu</summary>

Minuty dla tempa 1,0; na zaawansowanym ×0,9, na podstawowym ×2 i przyspieszanie opisane w 22.2 (wysyłka od 4. minuty).

| Minuta | Napastnik |
|---|---|
| wcześniej | załącznik na stacji rejestracji, hasło administratora wyjęte z pamięci, próba wejścia kontem dostawcy HIS |
| 0 | drugie wejście: usługa na serwerze plików, zaczyna wynosić dane |
| 5 | wchodzi na serwer kopii |
| 15 | przejmuje konto usługowe kopii (administrator domeny) |
| 24 | kasuje kopie |
| 31 | rozsyła program zasadami grup |
| 37 | szyfrowanie |

Najlepsza znana droga: ustalić konto i stację, uprzedzić dyrektora i oddziały, odciąć **obie**
maszyny i **trzy** konta naraz, odłączyć kopie, zabezpieczyć dowody, zawiadomić CSIRT CeZ i IOD.

</details>

### Próba wydajności przed zajęciami

50 testowych graczy na prawdziwym SIEM-ie i SOAR-ze, 25 minut. Instrukcja krok po kroku, od podłączenia SIEM-u po czytanie raportu:
[`incydent/SYMULACJA.md`](../incydent/SYMULACJA.md).

### SIEM na osobnej maszynie

Gra stoi na maszynie z SOAR-em, bo n8n i Cortex słuchają tylko lokalnie. SIEM może być gdzie indziej. Na maszynie
z SOAR-em utwórz `/etc/lo-gra/siem.env` (właściciel root, prawa 600):

```ini
LO_SIEM_URL=https://<siem>:9200
LO_SIEM_ADMIN=<administrator Logservera>
LO_SIEM_ADMIN_HASLO=<hasło>
LO_SIEM_PUBLICZNY=https://<siem>:9200
LO_SIEM_GUI=https://<siem>/
NODE_EXTRA_CA_CERTS=/etc/lo-gra/siem-ca.pem
```

`LO_SIEM_PUBLICZNY` to adres API dla graczy, `LO_SIEM_GUI` (opcjonalnie) daje przycisk „Otwórz SIEM", a `NODE_EXTRA_CA_CERTS`
jest potrzebne tylko przy własnym certyfikacie (wtedy też przed `lo-gra`). Potem `lo-gra instaluj`, `systemctl restart lo-gra` i dla istniejących graczy `usun` + `dodaj`, bo ich konta
są na starym SIEM-ie (`usun` zrób **przed** utworzeniem pliku). Port 9200 musi być otwarty dla maszyny z grą i dla graczy.

## 22.5. Ocena

Na zaawansowanym wynik liczy się inaczej, patrz 22.2.

Zasady z wagami (`ZASADY` w scenariuszu) patrzą na to, co się stało, a nie na wybrane opcje, więc
nie jest to quiz (`docs/18-…`). Wyniki automatów (`node incydent/proba.js 5`, mediany):

| Styl | Podstawowy | Zaawansowany |
|---|---|---|
| wzorcowo | 100 | 100 |
| dobrze, ale późno | 79 | 56 |
| wzorcowo i blokuje wszystkich na ślepo | 100 | 70 |
| odcina wszystko w 1. minucie i nic więcej | 71 | 55–59 |
| wyłącza wszystko | 32 | 13 |
| odcina tylko serwer z alertu | 14 | 14–17 |
| nic nie robi | 0 | 0 |

To automaty, które znają rozwiązanie. **Trudności dla ludzi jeszcze nikt nie zmierzył**: pierwsze
rozgrywki powinny posłużyć do poprawienia `tempo` i cen podpowiedzi.

## 22.6. Jak to jest zbudowane

**Szata** jest spójna z energylogserver.com: czerń i grafit w tle, złoto na nagłówkach i na tym, co się klika, zieleń na tym,
co działa, wersaliki i podwójna linia przy nagłówkach, sześciokąty w rankingu i samouczku. Czerwień jest tylko dla szkody
i alarmu. Kroje (Montserrat i Source Sans Pro, licencja OFL) leżą w `incydent/public/kroje/`, więc gra nie potrzebuje internetu.
Logo producenta nie jest użyte.

```
Centrum incydentu (/lo/) ──► reżyser (127.0.0.1:31700) ──► Logserver: logi gracza, na bieżąco
                               ▲        │
                               │        └──► SOAR: alerty, sprawa, wyniki w zadaniach
SOAR, zadanie → RunWorkflow → n8n (router gracza → playbook)
```

- **Silnik jest deterministyczny**: ziarno + lista ruchów = ta sama gra. Zdarzenia powstają dopiero,
  gdy zajdą, więc w SIEM-ie nie da się podejrzeć przyszłości.
- **W pamięci jest tylko to, co potrzebne.** Wysłany log jest zapominany (zostaje 200 ostatnich i te, z których korzystają wskazówki: `pamietaj`
  w scenariuszu). Zakończona gra leży na dysku razem z ekranem wyniku, więc restart jej nie wczytuje. Logi idą porcjami po 1000, najwyżej cztery naraz.
- **Kursory wysyłki rosną po udanym zapisie**, a dokumenty mają stałe identyfikatory. Awaria SIEM-a
  albo SOAR-a niczego nie gubi i nie dubluje.
- **Rozdzielenie graczy**: osobna organizacja w SOAR-ze, osobna rola w SIEM-ie, osobny klucz
  playbooków. Reżyser nie ma praw administratora; te ma tylko `lo-gra` uruchamiane przez roota.
- **Wszystko nosi przedrostek `lo-`**. Istniejących danych gra nie rusza.

**Wdrożenie w trakcie gier.** Restart usługi nie przerywa gry, ale zmiana scenariusza albo prowadzenia może sprawić, że
zapis się nie odtworzy. Taka gra trafia obok jako `sesje/<gracz>.json.odlozona-<id>`, gracz zaczyna od nowa, a reszta gra dalej.
Zapisane wyniki zostają.

### Pułapki środowiska, na które kod już uważa

- SOAR 2.3.0: `POST /api/v1/alert` ignoruje `X-Organisation`, gdy konto jest w kilku organizacjach.
  Alerty idą więc przez API v0.
- Cortex nie kasuje organizacji, tylko ją blokuje. `dodaj` odblokowuje ją, gdy nazwa wraca.
- Nowe role w Logserverze zaczynają działać z opóźnieniem do około dwóch minut.
- Responder w Cortexie uruchamia się po identyfikatorze instancji, a nie po nazwie.
