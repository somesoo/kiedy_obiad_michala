// ── PROWADZENIE za rękę po S02 (tylko poziom podstawowy; docs/22-…, 22.2) ──
// Zawsze jeden bieżący krok: co się stało, dlaczego to ważne i co zrobić. Wskazówki odsłania gracz, od
// kierunku do gotowej akcji: kierunek → zapytanie → prawdziwe wiersze logów → `akcja` (przycisk).
// Kolejność to praktyka reagowania: najpierw zakres i ludzie, potem odcięcie wszystkiego naraz.
//
// Tekst kroku (`po_co`) nie może zdradzać odpowiedzi: gracz widzi go bez klikania. Odpowiedzi są tylko
// we wskazówkach. Krok zalicza skutek w grze, nieważne, czy gracz szedł za wskazówką, czy sam.
//
// kiedy(S)  krok ma sens (bez tego pola zawsze)     gotowe(S)  zrobione albo właśnie trwa
// wymaga(S) krok czeka na wcześniejszy; w odróżnieniu od `kiedy` na pewno jeszcze przyjdzie
// pole      gdzie to się robi: siem | telefon | soar
// pb        playbook, który ten krok uruchamia (tylko przy soar)
// wskazówka: { tekst, zapytanie?, logi?, soar?, cele?, akcja? }, każde może być funkcją stanu
const zlecone = (S, id, cel) => S.playbooki.some(p => p.id === id && p.cel === cel && !p.odrzucony);
const uruchomione = (id, cele) => S => cele(S).every(c => zlecone(S, id, c));
const ustalone = id => S => !!S.ustalenia[id];
const zadzwonione = id => S => !!S.wykonane[id];
const pytanie = id => S => `pytanie:${id}` in S.odkryte;
// Odcinać dopiero, gdy wiadomo co. Kto pominął szukanie, też idzie dalej: odpowiedź da mu wskazówka.
const poznane = id => S => !!S.ustalenia[id] || S.pominiete.has(id);
const ostatnie = (S, f, n = 3) => S.logi.filter(f).sort((a, b) => a.t - b.t).slice(-n);

const FS = 'ZAL-FS01', IP_FS = '10.20.1.20';
// Język wskazówek: dla kogoś, kto nie pracuje w SOC. Zdanie mówi, co kliknąć i gdzie patrzeć (nazwy KOLUMN z okna
// SIEM-u, a nie pól), a każde obce słowo jest od razu wyjaśnione. Nazwy pól zostają tylko w samym zapytaniu.
const wpisz = (id, klucz) => ({ tekst: S => `Odpowiedź: ${S.dane[klucz]}`, akcja: S => ({ nazwa: 'Wpisz tę odpowiedź', op: 'ustalenie', id, odpowiedz: S.dane[klucz] }) });
const zadzwon = (id, nazwa, tekst) => ({ tekst, akcja: () => ({ nazwa, op: 'decyzja', id }) });
// Dwie ostatnie wskazówki przy narzędziu: najpierw rysunek, gdzie kliknąć w SOAR-ze (cele może zaznaczyć bot),
// potem przycisk, który uruchamia to samo zadanie za gracza. Zawsze przez SOAR, nigdy wprost w grze.
const uruchom = (zadanie, cele, typ) => [
  { tekst: cele ? 'Najpierw kliknij „Zaznacz cele za mnie". Potem otwórz zadania w SOAR-ze i kliknij po kolei:' : 'Tu nie trzeba niczego zaznaczać. Otwórz zadania w SOAR-ze i kliknij po kolei:', soar: { zadanie },
    ...(cele ? { cele, akcja: () => ({ nazwa: 'Zaznacz cele za mnie', op: 'przygotuj', typ }) } : {}) },
  { tekst: 'Nie udaje się? Ten przycisk zrobi to wszystko w SOAR-ze za Ciebie.', akcja: () => ({ nazwa: 'Uruchom to za mnie', op: 'uruchom' }) },
];
const RECZNIE = { konto: 'W SOAR-ze, w zakładce Observables, dodaj każde jako typ „account" (konto) i zaznacz „Jest IOC". To znaczy: działaj na tym.', hostname: 'W SOAR-ze, w zakładce Observables, przy każdym zaznacz „Jest IOC". To znaczy: działaj na tym. Jeśli któregoś tam nie ma, dodaj go jako typ „hostname" (nazwa komputera).', ip: 'W SOAR-ze, w zakładce Observables, dodaj każdy jako typ „ip" (adres w sieci) i zaznacz „Jest IOC". To znaczy: działaj na tym.' };

const PRZEJETE = S => [S.dane.adm, S.dane.dostawca], PRZYCZOLKI = S => [S.dane.stacja, FS], ADRESY = S => [S.dane.c2a, S.dane.c2b, S.dane.ip_vpn];
const zaszyfrowane = S => [...S.zaszyfrowane.keys()].filter(h => h.startsWith('ZAL-') && !/REJ|KSG|SOR/.test(h));

module.exports = [
  // Pilne: wyprzedzają wszystko inne, gdy się pojawią.
  { id: 'gpo', tytul: 'Pilne: cofnij polecenie dla wszystkich komputerów', pole: 'soar', pb: 'usun-gpo', kiedy: S => S.gpo === 'wdrozone', gotowe: S => S.playbooki.some(p => p.id === 'usun-gpo' && p.t >= (S.plan.find(x => x.id === 'gpo').zrobiony ?? Infinity)),
    po_co: 'Napastnik wydał wszystkim komputerom szpitala polecenie, żeby uruchomiły jego program. To ostatni krok przed zaszyfrowaniem plików. Takie wspólne polecenia nazywają się „zasady grup" i da się je cofnąć.',
    wskazowki: [{ tekst: 'W SOAR-ze czeka na to gotowe zadanie: „Cofnij polecenie dla wszystkich komputerów".' }, ...uruchom('Cofnij polecenie dla wszystkich komputerów')] },

  // Pilne, ale telefon jest jeden: gdy linia jest zajęta, przewodnik pokazuje tymczasem następne kroki.
  { id: 'iod', tytul: 'Zawiadom inspektora ochrony danych', pole: 'telefon', kiedy: S => 'decyzja:iod' in S.odkryte, wymaga: S => !S.linia, gotowe: zadzwonione('iod'),
    po_co: 'Z serwera z plikami mogą wychodzić dane pacjentów. Nie czekaj, aż to zatrzymasz: inspektora zawiadamia się od razu. To on ocenia, czy to naruszenie. Od jego stwierdzenia są 72 godziny na zgłoszenie do UODO, czyli urzędu, który pilnuje danych osobowych.',
    wskazowki: [{ tekst: 'W polu „Zadzwoń i zdecyduj" kliknij „Zawiadom inspektora ochrony danych". Ostrzeżenie do CSIRT tego nie zastępuje, bo to inna instytucja.' }, zadzwon('iod', 'Zawiadom inspektora', 'Rozmowa trwa 2 minuty.')] },
  { id: 'konto', tytul: 'Sprawdź, czyim kontem ktoś wszedł', pole: 'siem', gotowe: ustalone('konto'),
    po_co: 'Ktoś zalogował się z daleka na serwer z plikami i zostawił tam swój program. Żeby wejść, musiał użyć czyjegoś konta, czyli nazwy i hasła. Czyjego? Odpowiedź jest w SIEM-ie, który zapisuje każde wejście.',
    wskazowki: [
      { tekst: `Serwer z plikami nazywa się ${FS}. Szukasz na nim wpisu o tym, że ktoś coś zainstalował. Każdy rodzaj wpisu ma swój numer, a instalacja usługi (programu działającego w tle) to 7045.` },
      { tekst: 'Kliknij przycisk pod zapytaniem. Otworzy się SIEM z jednym wpisem. Nazwę konta przeczytasz w kolumnie „Konto”.', zapytanie: `host.name:"${FS}" AND event.code:"7045"` },
      { tekst: 'To te dwa wpisy: najpierw ktoś się zalogował, a chwilę później coś zainstalował. Nazwa konta stoi w pierwszym, po ukośniku „\\”.', logi: S => S.logi.filter(l => l.host?.name === FS && l.user?.name === S.dane.adm && ['4624', '7045'].includes(l.event.code) && l.t > -5 && l.t < 0) },
      wpisz('konto', 'adm')] },
  { id: 'papier', tytul: 'Uprzedź oddziały', pole: 'telefon', gotowe: zadzwonione('papier'),
    po_co: 'Za chwilę będziesz odcinać komputery. Lekarze muszą wcześniej wydrukować listy pacjentów i leków, inaczej Twoja obrona zaszkodzi chorym.',
    wskazowki: [{ tekst: 'W polu „Zadzwoń i zdecyduj" kliknij „Uruchom tryb papierowy". Jeśli go nie widać, rozwiń „Inne możliwości".' }, zadzwon('papier', 'Uruchom tryb papierowy', 'Rozmowa trwa 3 minuty. W tym czasie szukaj dalej w SIEM-ie.')] },
  { id: 'stacja', tytul: 'Sprawdź, z którego komputera wszedł', pole: 'siem', kiedy: pytanie('stacja'), gotowe: ustalone('stacja'),
    po_co: 'Napastnik nie siedzi przy serwerze. Wszedł na niego z innego komputera w szpitalu, nad którym już panuje. Znajdź ten komputer, bo dopóki działa, napastnik będzie wracał.',
    wskazowki: [
      { tekst: 'Wpis o logowaniu mówi, kto wszedł, dokąd i z jakiego komputera. Potrzebujesz jednego: jak konto z poprzedniego kroku weszło na serwer z plikami.' },
      { tekst: 'Kliknij przycisk pod zapytaniem. Zostanie jeden wpis. Nazwa komputera jest w kolumnie „Skąd → dokąd”.', zapytanie: S => `host.name:"${FS}" AND event.code:"4624" AND user.name:"${S.dane.adm}"` },
      { tekst: 'To ten wpis. Nazwa stoi po słowach „z komputera”.', logi: S => ostatnie(S, l => l.host?.name === FS && l.event.code === '4624' && l.user.name === S.dane.adm && l.t < 0, 1) },
      wpisz('stacja', 'stacja')] },
  { id: 'dyrektor', tytul: 'Obudź dyrektora', pole: 'telefon', gotowe: zadzwonione('dyrektor'),
    po_co: 'To już nie jest pomyłka, tylko włamanie. O wyłączaniu systemów, mediach i pieniądzach decyduje dyrektor, nie nocny dyżur.',
    wskazowki: [{ tekst: 'W polu „Zadzwoń i zdecyduj" kliknij „Zadzwoń do dyrektora". Nie czekaj, aż będziesz wiedzieć wszystko.' }, zadzwon('dyrektor', 'Zadzwoń do dyrektora', 'Rozmowa trwa 2 minuty.')] },
  { id: 'wyciek', tytul: 'Sprawdź, dokąd wychodziły dane', pole: 'siem', kiedy: pytanie('wyciek'), gotowe: ustalone('wyciek'),
    po_co: 'Napastnicy najpierw kradną dane, a potem szyfrują. Sprawdź, dokąd serwer z plikami wysyłał coś do internetu. Od tego zależy, kogo trzeba zawiadomić.',
    wskazowki: [
      { tekst: 'Każdy komputer ma w sieci adres, coś jak numer telefonu. Adresy szpitala zaczynają się od 10.20. Szukasz adresu, który zaczyna się inaczej, a serwer z plikami się z nim łączył.' },
      { tekst: 'Kliknij przycisk pod zapytaniem. Obcy adres stoi w kolumnie „Skąd → dokąd”, za strzałką.', zapytanie: `source.ip:"${IP_FS}" AND NOT destination.ip:"10.20.0.0/16"` },
      { tekst: 'Wszystkie takie połączenia idą pod jeden adres, ten za strzałką:', logi: S => ostatnie(S, l => l.source?.ip === IP_FS && l.destination?.ip === S.dane.c2b) },
      wpisz('wyciek', 'c2b')] },
  { id: 'kopie', tytul: 'Odłącz kopie zapasowe', pole: 'soar', pb: 'odlacz-kopie', gotowe: uruchomione('odlacz-kopie', () => [null]),
    po_co: 'Kopie zapasowe to drugi komplet danych szpitala. Napastnicy kasują je przed szyfrowaniem, żeby szpital musiał zapłacić. Odłącz magazyn kopii od sieci, a nikt się do nich nie dostanie. Nic się od tego nie zepsuje.',
    wskazowki: [{ tekst: 'W SOAR-ze jest do tego gotowe zadanie: „Odłącz kopie zapasowe".' }, ...uruchom('Odłącz kopie zapasowe')] },
  { id: 'furtka', tytul: 'Sprawdź, czy nie ma drugiego wejścia', pole: 'siem', kiedy: pytanie('furtka'), gotowe: ustalone('furtka'),
    po_co: 'Zanim zaczniesz odcinać, poznaj wszystkie wejścia. Napastnik, któremu zamkniesz tylko jedno, zauważy to i się pospieszy. Z internetu wchodzi się do szpitala przez VPN: to takie strzeżone drzwi dla osób pracujących zdalnie.',
    wskazowki: [
      { tekst: 'Każdy wchodzi przez VPN zwykle z tego samego miejsca, więc ma stale ten sam adres. Szukasz konta, które ma dwa różne adresy.' },
      { tekst: 'Kliknij przycisk pod zapytaniem. Zobaczysz wejścia z trzech dni. Jest ich dużo i ciągle dochodzą nowe, więc przewiń listę niżej. Porównuj kolumny „Konto” i „Skąd → dokąd”: każdy pracownik ma stale jeden adres, a jedno konto ma dwa różne.', zapytanie: 'event.dataset:"zapora.vpn"' },
      { tekst: 'To samo konto, dwa różne adresy. Pierwsze wejście było w dzień, drugie dziś wieczorem.', logi: S => S.logi.filter(l => l.event.dataset === 'zapora.vpn' && l.user.name === S.dane.dostawca && l.event.outcome === 'success').slice(0, 2) },
      wpisz('furtka', 'dostawca')] },
  { id: 'blokada', tytul: 'Zablokuj skradzione konta', pole: 'soar', pb: 'blokada-konta', wymaga: poznane('furtka'), gotowe: uruchomione('blokada-konta', PRZEJETE),
    po_co: 'Napastnik używa cudzych kont jak skradzionych kluczy. Zablokowane konto przestaje otwierać cokolwiek w całym szpitalu. Zablokuj oba naraz.',
    wskazowki: [{ tekst: 'Oba konta masz już w odpowiedziach pod „Szukaj w SIEM-ie": to, którym wszedł na serwer z plikami, i to, które weszło przez VPN.' }, { tekst: S => `Konta do zablokowania: ${PRZEJETE(S).join(' i ')}. ${RECZNIE.konto}` }, ...uruchom('Zablokuj konto', PRZEJETE, 'konto')] },
  { id: 'izolacja', tytul: 'Odetnij oba komputery napastnika', pole: 'soar', pb: 'izolacja-hosta', wymaga: S => poznane('furtka')(S) && poznane('stacja')(S), gotowe: uruchomione('izolacja-hosta', PRZYCZOLKI),
    po_co: 'Napastnik ma swój program na dwóch komputerach. Odcięcie działa jak wyjęcie kabla od sieci: komputer nadal jest włączony, ale nikt się z nim nie połączy. Odetnij oba naraz, żeby nie zdążył zareagować.',
    wskazowki: [{ tekst: 'Pierwszy to komputer, z którego wszedł. Drugi to serwer z plikami, na którym włączył się alarm. Zadanie w SOAR-ze nazywa się „Odetnij komputer od sieci".' }, { tekst: S => `Do odcięcia: ${PRZYCZOLKI(S).join(' i ')}. ${RECZNIE.hostname}` }, ...uruchom('Odetnij komputer od sieci', PRZYCZOLKI, 'hostname')] },
  { id: 'uslugowe', tytul: 'Sprawdź konto, którym robią się kopie', pole: 'siem', kiedy: pytanie('uslugowe'), gotowe: ustalone('uslugowe'),
    po_co: 'Napastnik był na serwerze kopii. Kopie robi tam co noc automat, który ma własne konto i może wejść na każdy komputer szpitala. Ktoś właśnie użył tego konta tam, gdzie nigdy się nie pojawia. Znajdź jego nazwę.',
    wskazowki: [
      { tekst: 'Serwer kopii nazywa się ZAL-BCK01. Automaty logują się inaczej niż ludzie: SIEM oznacza to jako typ logowania 5.' },
      { tekst: 'Kliknij przycisk pod zapytaniem. Nazwa jest w kolumnie „Konto”.', zapytanie: 'host.name:"ZAL-BCK01" AND winlog.logon.type:5' },
      { tekst: 'Najpierw zwykła nocna kopia, a potem to samo konto na ZAL-DC01, głównym serwerze haseł, gdzie nie ma nic do roboty. Nazwa konta stoi w obu wpisach:', logi: S => ostatnie(S, l => l.winlog?.logon.type === 5 && l.t < 0, 1).concat(ostatnie(S, l => l.host?.name === 'ZAL-DC01' && l.user?.name === S.dane.svc && l.event.code === '4624', 1)) },
      wpisz('uslugowe', 'svc')] },
  { id: 'blokada-uslugi', tytul: 'Zablokuj konto kopii', pole: 'soar', pb: 'blokada-konta', kiedy: S => S.bck || S.maSvc, gotowe: uruchomione('blokada-konta', S => [S.dane.svc]),
    po_co: 'Napastnik był na serwerze kopii, więc mógł poznać hasło konta, którym robią się kopie. To konto może wejść wszędzie. Lepiej stracić jedną nocną kopię niż cały szpital.',
    wskazowki: [
      { tekst: 'Najpierw poznaj nazwę konta. Kliknij przycisk pod zapytaniem, nazwa jest w kolumnie „Konto”.', zapytanie: 'host.name:"ZAL-BCK01" AND winlog.logon.type:5' },
      { tekst: S => `Konto do zablokowania: ${S.dane.svc}. ${RECZNIE.konto}` }, ...uruchom('Zablokuj konto', S => [S.dane.svc], 'konto')] },
  { id: 'adresy', tytul: 'Zablokuj adresy napastnika', pole: 'soar', pb: 'blokada-adresu', wymaga: poznane('wyciek'), gotowe: uruchomione('blokada-adresu', ADRESY),
    po_co: 'Napastnik steruje swoim programem przez internet, z kilku adresów. Zapora to strażnik na granicy szpitala i internetu. Powiedz jej, żeby nikogo spod tych adresów nie wpuszczała i nic tam nie wysyłała.',
    wskazowki: [
      { tekst: 'Są trzy: z jednym łączył się pierwszy komputer, z drugim serwer z plikami, a z trzeciego ktoś wszedł przez VPN.' },
      { tekst: 'Drugi adres znasz z poprzedniego pytania, trzeci widać przy podejrzanym wejściu przez VPN. Pierwszego brakuje: kliknij przycisk pod zapytaniem i zobacz, co stoi za strzałką.', zapytanie: S => `source.ip:"${S.stacje[S.dane.stacja].ip}" AND destination.ip:"198.51.100.0/24"` },
      { tekst: S => `Do zablokowania: ${ADRESY(S).join(', ')}. ${RECZNIE.ip}` }, ...uruchom('Zablokuj adres w internecie', ADRESY, 'ip')] },
  { id: 'dowody', tytul: 'Zabezpiecz dowody', pole: 'soar', pb: 'zabezpiecz-dowody', wymaga: S => S.izolowane.size > 0, gotowe: S => PRZYCZOLKI(S).some(h => zlecone(S, 'zabezpiecz-dowody', h)),
    po_co: 'Jak na miejscu przestępstwa: najpierw zdjęcia, potem sprzątanie. Kopia pamięci i dysku pokaże później, co dokładnie zrobił napastnik. Po wyłączeniu komputera pamięć przepada, więc zrób to teraz.',
    wskazowki: [{ tekst: 'Zabezpiecz te same dwa komputery, które są już odcięte. Zadanie w SOAR-ze nazywa się „Zabezpiecz dowody z komputera".' }, ...uruchom('Zabezpiecz dowody z komputera', PRZYCZOLKI, 'hostname')] },
  { id: 'odtworz', tytul: 'Odtwórz zaszyfrowane serwery', pole: 'soar', pb: 'odtworz-z-kopii', kiedy: S => zaszyfrowane(S).length > 0 && S.kopie, gotowe: S => zaszyfrowane(S).every(h => zlecone(S, 'odtworz-z-kopii', h)),
    po_co: 'Kopie ocalały, więc serwery da się postawić od nowa. Rób to dopiero wtedy, gdy wszystkie wejścia są zamknięte, inaczej napastnik zaszyfruje je drugi raz.',
    wskazowki: [{ tekst: 'Zaszyfrowane serwery są u góry na czerwono. Zacznij od tych, bez których szpital nie leczy.' }, { tekst: S => `Do odtworzenia: ${zaszyfrowane(S).join(', ')}. ${RECZNIE.hostname}` }, ...uruchom('Odtwórz serwer z kopii', zaszyfrowane, 'hostname')] },
  { id: 'okup', tytul: 'Doradź w sprawie okupu', pole: 'telefon', kiedy: S => S.zaszyfrowane.size > 0, gotowe: S => !!(S.wykonane.okup_nie || S.wykonane.okup_tak),
    po_co: 'Napastnik żąda pieniędzy. Dyrektor pyta o Twoje zdanie.',
    wskazowki: [{ tekst: 'Zapłata nie daje pewności, że napastnik odda pliki albo skasuje skradzione dane. A szpital wydaje publiczne pieniądze.' }, zadzwon('okup_nie', 'Doradź, żeby nie płacić', 'Notatka dla dyrektora zajmuje minutę.')] },
  { id: 'csirt', tytul: 'Ostrzeż CSIRT CeZ', pole: 'telefon', gotowe: zadzwonione('csirt'),
    po_co: 'CSIRT CeZ to zespół, który pomaga szpitalom przy atakach. Na wczesne ostrzeżenie są 24 godziny, ale wysłane teraz może uratować inny szpital.',
    wskazowki: [{ tekst: 'W polu „Zadzwoń i zdecyduj" kliknij „Wczesne ostrzeżenie do CSIRT CeZ". Może być krótkie i niepełne, resztę dosyła się do 72 godzin.' }, zadzwon('csirt', 'Wyślij wczesne ostrzeżenie', 'To zajmie 3 minuty.')] },
  { id: 'zalacznik', tytul: 'Znajdź początek', pole: 'siem', kiedy: pytanie('zalacznik'), gotowe: ustalone('zalacznik'),
    po_co: 'Najgorsze za Tobą. Zostało pytanie, jak napastnik w ogóle dostał się do szpitala. Często zaczyna się od maila z plikiem, który ktoś otworzył. Jeśli tak było, mogły go dostać także inne osoby.',
    wskazowki: [
      { tekst: 'Szukasz pliku dołączonego do maila. Sprawdź, co dziś po południu uruchomiono na pierwszym komputerze, a potem jaki mail przyszedł tuż przedtem.' },
      { tekst: 'Kliknij przycisk pod zapytaniem. Pokaże program, który otworzył plik z maila. Nazwa pliku stoi na końcu wpisu.', zapytanie: 'process.name:"wscript.exe"' },
      { tekst: 'A to ten mail. Nazwa pliku stoi na końcu, po słowie „załącznik”:', zapytanie: S => `event.dataset:"poczta.gateway" AND email.to.address:"${S.dane.ofiara}@szpital-zalesie.example"`, logi: S => ostatnie(S, l => l.event.dataset === 'poczta.gateway' && l.email.from.address === S.dane.nadawca) },
      wpisz('zalacznik', 'zalacznik')] },
];
