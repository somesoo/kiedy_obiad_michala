> **Raport archiwalny:** dotyczy liniowej planszy sprzed taktyki v4. Aktualne przejścia i stawki pokoi są inne; bieżące wyniki to `tactics.json`.

# Biurowy Skok — analiza balansu

**Wniosek: jeden skok dziennie i pojemności pokoi są spójne z celem gry, ale obecny balans wymaga korekty dymu i celu sejfu.** Najlepiej wypadł wariant: dym zabezpiecza 60% torby przy wpadce, sejf wymaga n×450. To rekomendacja z symulacji; tych dwóch parametrów nie zmieniono w grze.

![Wyniki analizy](balance.png)

## Co zostało uwzględnione

Jeden skok dziennie, do pięciu wejść. Saldo bazowe 0; Wordle i biuro po 10 coins bez punktów rankingowych. Mapa ma n+5 miejsc podzielonych między pokoje, dla n=9 pojemności 4/3/3/2/1 plus start. Zbicie dopiero po wejściu do pełnego pokoju. Rzuty tylko do sąsiedniego pokoju. Tarcze, dzienne limity zbić i ataków, kolejki efektów, wszystkie cztery klątwy, mróz, skaner, dym, psikus, bankowanie i wspólny sejf.

Recepcja jest bezpieczną poczekalnią i mieści wszystkich oczekujących. Jedno miejsce startowe w n+5 nie blokuje dołączania. Tarcza odsyła atakującego do poprzedniego pokoju; zajętość nie przekracza pojemności. Jeśli cofnięcie przez klątwę prowadzi do pełnego pokoju, gracz wraca do recepcji.

Stary sezon zachowuje wynik i saldo. Użytkownik wybrał wymianę starych biletów po 10 coins: źródło ma 5 takich biletów u 3 osób, maksymalnie 20 coins na osobę. To jawny wyjątek ponad zerowe saldo bazowe. Główna symulacja zaczyna się bez tego zwrotu i bez starej broni. W źródle została jedna stara klątwa u jednej osoby. Jej wpływ początkowy nie jest częścią średnich symulacji.

## Historia aktywności

| Miesiąc | Dni robocze w oknie | Różni gracze | Ruchy | Ruchy / dzień roboczy | Grający / dzień roboczy |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2026-09 | 22 | 17 | 1037 | 47,1 | 11,6 |
| 2026-10 | 22 | 16 | 869 | 39,5 | 9,2 |
| 2026-11 | 20 | 12 | 661 | 33,0 | 7,0 |

Listopad obejmuje 1–27.11. Dni robocze to dni pon–pt, także bez ruchów; nie odjęto świąt ani urlopów. Liczba osób grających dziennie spadła o około 40% od września. Ci, którzy zostali, wykonywali więcej ruchów podczas aktywnego dnia (4,05 → 4,72). To wskazuje przede wszystkim na spadek frekwencji, a nie liczby kliknięć pozostałych graczy. Nie dowodzi, że sam event albo jego brak był przyczyną.

Po podziale na wizyty z przerwą >30 min wychodzi 1,05–1,10 wizyty na aktywny dzień. Odtworzono historyczne dni obecności, ale nie zakładano, że każdy stary ruch stanie się osobnym nowym skokiem. Ostatnie siedem dni kończące się 28.11 daje 9 różnych osób w unii Wordle i węży. Brak rekordów Wordle za wrzesień i październik nie jest dowodem, że wtedy nikt nie grał; nie dopisano fikcyjnych bonusów.

## Skala i kontrola modelu

Łącznie **27 167 175 przypadków**: 9,750,000 skoków indywidualnych, 7,500,000 przebiegów porównań efektów, 6,972,175 skoków biura, 2,745,000 skoków wariantu porównawczego i 200,000 losowań sprawdzających solver. To **228 000 tygodni biura**, odtwarzających 12 historycznych tygodni od 7.09 do 23.11; nie są to niezależne pomiary ludzkiego zachowania.

Poza Monte Carlo użyto dokładnego programowania dynamicznego: wszystkie sposoby wejścia, możliwe całkowite wartości torby, moment bankowania i użycia gadżetu. Sprawdzono też wszystkie 62 stałe sekwencje cicho/odważnie z wyjściem po 1–5 wejściach na każdy z 63 historycznych dni z ruchem.

Szybki model porównano z rzeczywistym silnikiem SQLite: **200 losowych przebiegów, 5099 akcji**, po każdej sprawdzając saldo, punkty, pozycję, tarczę, torbę, wejścia i gadżety. Kontrolowano pojemności, limit jednego skoku oraz bilans waluty. Solver dał 128.562, niezależny Monte Carlo 128.669 ± 0.588.

Ziarna losowania są stałe i zapisane w JSON. Bazy źródłowe otwierano tylko do odczytu; SHA256 pozostały zgodne. Raport nie zawiera nicków, tokenów ani rozwiązań Wordle.

## Ryzyko i opłacalność skoku

Wyniki dla warunków z listopada, bez innych graczy. Przedział ± to 95% przedział błędu średniej Monte Carlo; zakres 10–90% opisuje rozrzut wyników pojedynczych skoków.

| Strategia | Średni łup ± błąd | Wpadki | Wynik 10–90% |
| --- | ---: | ---: | ---: |
| Cicho, wyjście po 1 | 29,8 ± 0,0 | 0,4% | 23–37 |
| Cicho, wyjście po 3 | 108,3 ± 0,2 | 25,3% | 16–153 |
| Cicho, wyjście po 4 | 125,2 ± 0,4 | 48,4% | 16–233 |
| Cicho do 5 | 117,0 ± 0,5 | 70,4% | 16–323 |
| Odważnie do 3 | 117,3 ± 0,5 | 62,5% | 0–296 |
| Odważnie do 5 | 83,2 ± 0,6 | 92,8% | 0–115 |
| Najlepsze decyzje bez gadżetu | 129,7 ± 0,5 | 60,1% | 16–310 |
| Najlepsze decyzje z gadżetem | 212,5 ± 0,6 | 89,1% | 61–512 |

Bez gadżetu najlepsza strategia zwykle kończy się po 3–4 wejściach. Gra nie nagradza stale jednego przycisku: na większości dni najlepsze jest kilka ostrożnych wejść i jedno odważne przed wyjściem. Natomiast obowiązkowe pchanie się do piątego pokoju obniża wynik. Jest to sensowny wybór ryzyka, o ile interfejs jasno mówi, że pięć wejść jest limitem, a nie obowiązkiem.

**Dym dominuje.** Dokładna średnia w listopadzie: bez gadżetu 129,6, skaner 159,0, dym 212,5. To +64% wobec gry bez gadżetu i +34% wobec skanera. Optymalny gracz z dymem często celowo gra do alarmu, bo zachowuje całą dotychczasową torbę. Niemal 89% takich skoków kończy się wpadką, co odsyła pionki do recepcji i ogranicza dalsze kontakty na mapie. Darmowy psikus odbierający innym kilkanaście oczekiwanych punktów jest słabą alternatywą wobec około 83 punktów własnej korzyści z dymu.

## Zbicia, ataki i gospodarka

Wyniki tygodni zaczynających się w listopadzie. Osobne wizyty oznaczają dokończenie skoku przez jednego gracza przed kolejną wizytą; wariant naprzemienny przeplata wejścia graczy. Rzeczywista gra może leżeć pomiędzy nimi. Portfel dotyczy uczestników tygodnia i startu od zera, bez kupowania kosmetyki.

| Scenariusz | Łup / skok | Skoki ze zbiciem | Tygodnie z otwartym sejfem | Średni portfel na koniec |
| --- | ---: | ---: | ---: | ---: |
| Wszyscy cicho, wyjście po 4 | 124,5 | 47,3% | 0,0% | 487,5 |
| Mieszane umiejętności i ataki | 93,1 | 17,8% | 0,0% | 256,6 |
| Wszyscy optymalnie, bez ataków | 211,8 | 8,1% | 14,4% | 801,1 |
| Optymalnie, ataki, osobne wizyty | 187,4 | 7,7% | 4,4% | 542,7 |
| Ataki, ruchy graczy na przemian | 157,9 | 32,7% | 0,2% | 315,3 |
| Tylko 35% dawnych dni aktywności | 212,4 | 5,0% | 0,0% | 381,5 |
| Jeden agresor przeciw pozostałym | 206,8 | 7,5% | 12,5% | 762,5 |

Sama mapa n+5 nie gwarantuje częstych zbić. Przy bezpieczniejszej grze cicho występują w prawie połowie skoków; przy dominacji pełnego dymu tylko w około 8%. To interakcja zasad, a nie wada liczby losowań. Ataki za coins mogą być rzucane także po zakończeniu skoku. W modelu konfliktowym wychodzi około 1,0 płatnego ataku na skok; około 13,2% płatnych ataków zostaje w kolejce na koniec tygodnia. Oczekujące efekty nie znikają w prawdziwej grze, więc to opóźnienie, nie zmarnowany przedmiot.

Przy pierwszym ruchu mróz obniża średni łup strategii bez gadżetu o około 15, a losowa klątwa o około 11 punktów łupu. Kieszonkowiec oddzielnie przelewa 25 coins, nie zmienia rankingu. Późniejsze efekty mają inny wynik, a część nie uruchamia się, jeśli gracz wcześniej bankuje. Model indywidualny cofnięcia obejmuje utratę wejścia, model biura także zmianę pokoju. Porównania pojedynczych efektów nie obejmują przyszłych skoków ani wartości zajętej pozycji.

Ceny 20/30/55 pozwalają zacząć atakowanie już po pierwszym zabezpieczeniu torby. Wordle i biuro razem finansują jedną klątwę bez dodatkowego skoku. Po kilku aktywnych dniach waluta się kumuluje; w kolejnych tygodniach może przestać ograniczać ataki. Obecne dzienne limity celu nadal ograniczają skupianie ataków. Na start nie podnosiłbym cen bez krótkiego testu z ludźmi; trzeba obserwować liczbę rzutów i salda przez 2–4 tygodnie.

Dni obecności mocno wpływają na ranking: w listopadowym scenariuszu konfliktowym zwycięzca gra średnio 4,52 dnia, przeciętny uczestnik 3,50. Jeden skok dziennie wyrównuje liczbę prób w danym dniu, ale nie wyrównuje tygodniowej obecności. Nie przenosiłbym bonusów Wordle do punktów rankingu.

## Zalecany wariant porównawczy

**Dym chroni 60% torby przy wpadce, sejf wymaga n×450 zamiast n×900.** Skaner i dym dają wtedy bardzo podobny wynik: odpowiednio 159,0 i 156,7. Bankowanie znowu ma znaczenie również po użyciu dymu.

| Model z atakami, osobne wizyty | Obecnie | Wariant |
| --- | ---: | ---: |
| Średni łup / skok | 187,4 | 136,0 |
| Skoki ze zbiciem | 7,7% | 29,9% |
| Otwarcie sejfu w tygodniu | 4,4% | 49,4% |
| Portfel na koniec tygodnia | 542,7 | 361,9 |

To sensowniejszy punkt startowy do testu w biurze: więcej zbić i realna szansa wspólnego sukcesu. Przy niskiej frekwencji lub wielu pochopnych decyzjach nawet ten cel może być za trudny: w scenariuszu mieszanym wariant otwiera sejf tylko w około 8% tygodni. Warto więc ustalić docelową częstość sukcesu dla faktycznej grupy; n×450 nie jest uniwersalnie „dobrą” wartością.

Nie zmieniono w kodzie dymu ani celu na podstawie samego modelu. Wprowadzono zatwierdzone zasady: jeden skok dziennie, coins za bonusy, zerowy bazowy start i wymianę biletów, miejsca w pokojach oraz zbicie wyłącznie przy pełnym pokoju.

## Granice wniosków

Symulacja szacuje skutki reguł przy zadanych zachowaniach, nie przewiduje powrotu znudzonych graczy. Nie modeluje zmów, kupowania kosmetyki, manualnych grantów administratora, wielotygodniowej inflacji ani psychologii przegranej. Większość tygodni zaczyna z pionkami w recepcji; faktyczna gra zachowuje pozycje i efekty między tygodniami. Analiza tygodni jest więc porównaniem pierwszych tygodni sezonu, nie pełnym modelem długoterminowym. Wznowienie po przerwie, strefa czasu i koronacje są dodatkowo objęte testami produkcyjnego silnika.

Próg 30 minut odtwarza wizyty ze starych ruchów; nie ma danych o samym otwieraniu strony. Kolejność graczy w scenariuszu biura jest losowana, nie odtwarza ich godzin pracy. Nie wyciągano brakujących wygranych Wordle z dawnych biletów. Wysoka liczba przebiegów zmniejsza szum losowy, ale nie usuwa tych założeń.

## Reprodukcja

W katalogu repozytorium:

```sh
node scripts/balance/run.js /ścieżka/do/nietkniętej-kopii
node scripts/balance/candidate.js /ścieżka/do/nietkniętej-kopii
node scripts/balance/verify.js
MPLCONFIGDIR=/tmp/skok-mpl python3 scripts/balance/report.py
npm test
```

Szczegóły: `results.json`, `candidate.json`, `validation.json`. Bieżące ceny, rozkłady łupu i ryzyka są pobierane z `lib/heist-engine.js`. Po zmianie transakcji należy ponownie zweryfikować szybki model `team.js` przeciw silnikowi SQLite.
