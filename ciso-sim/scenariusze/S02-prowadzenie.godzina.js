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
const wpisz = (id, klucz) => ({ tekst: S => `Odpowiedź: ${S.dane[klucz]}`, akcja: S => ({ nazwa: 'Wpisz tę odpowiedź', op: 'ustalenie', id, odpowiedz: S.dane[klucz] }) });
const zadzwon = (id, nazwa, tekst) => ({ tekst, akcja: () => ({ nazwa, op: 'decyzja', id }) });
// Dwie ostatnie wskazówki przy narzędziu: najpierw rysunek, gdzie kliknąć w SOAR-ze (cele może zaznaczyć bot),
// potem przycisk, który uruchamia to samo zadanie za gracza. Zawsze przez SOAR, nigdy wprost w grze.
const uruchom = (zadanie, cele, typ) => [
  { tekst: cele ? 'Najpierw kliknij „Zaznacz cele za mnie". Potem otwórz zadania w SOAR-ze i kliknij po kolei:' : 'To zadanie nie ma celu, więc nic nie zaznaczasz. Otwórz zadania w SOAR-ze i kliknij po kolei:', soar: { zadanie },
    ...(cele ? { cele, akcja: () => ({ nazwa: 'Zaznacz cele za mnie', op: 'przygotuj', typ }) } : {}) },
  { tekst: 'Nie udaje się? Ten przycisk zrobi to wszystko w SOAR-ze za Ciebie.', akcja: () => ({ nazwa: 'Uruchom to za mnie', op: 'uruchom' }) },
];
const RECZNIE = { konto: 'Dodaj je w sprawie, w zakładce Observables: typ „other", tag „konto", zaznaczone „Jest IOC".', hostname: 'Komputery są już w zakładce Observables albo dodasz je tam jako typ „hostname". Przy każdym zaznacz „Jest IOC".', ip: 'Dodaj je w zakładce Observables jako typ „ip" i zaznacz „Jest IOC".' };

const PRZEJETE = S => [S.dane.adm, S.dane.dostawca], PRZYCZOLKI = S => [S.dane.stacja, FS], ADRESY = S => [S.dane.c2a, S.dane.c2b, S.dane.ip_vpn];
const zaszyfrowane = S => [...S.zaszyfrowane.keys()].filter(h => h.startsWith('ZAL-') && !/REJ|KSG|SOR/.test(h));

module.exports = [
  // Pilne: wyprzedzają wszystko inne, gdy się pojawią.
  { id: 'gpo', tytul: 'Pilne: cofnij zmianę w zasadach grup', pole: 'soar', pb: 'usun-gpo', kiedy: S => S.gpo === 'wdrozone', gotowe: S => S.playbooki.some(p => p.id === 'usun-gpo' && p.t >= (S.plan.find(x => x.id === 'gpo').zrobiony ?? Infinity)),
    po_co: 'Napastnik ustawił w całej domenie zadanie, które uruchomi jego program na każdym komputerze naraz. To ostatni krok przed szyfrowaniem.',
    wskazowki: [{ tekst: 'Zmianę cofa się na kontrolerze domeny. Masz do tego gotowe zadanie w SOAR-ze.' }, ...uruchom('Cofnięcie zmian w zasadach grup')] },

  { id: 'konto', tytul: 'Ustal, czyim kontem ktoś wszedł', pole: 'siem', gotowe: ustalone('konto'),
    po_co: 'Ktoś zalogował się zdalnie na serwer plików i od razu zainstalował na nim usługę. Usługa na serwerze to ulubiony sposób, żeby zdalnie uruchomić swój program. Zacznij od pytania: na jakim koncie to zrobiono?',
    wskazowki: [
      { tekst: 'Windows zapisuje każdą instalację usługi jako zdarzenie o kodzie 7045. Poszukaj go na serwerze plików.' },
      { tekst: 'Uruchom to wyszukiwanie. Konto jest w kolumnie „Konto”.', zapytanie: `host.name:"${FS}" AND event.code:"7045"` },
      { tekst: 'Powinny wyjść takie wiersze: najpierw logowanie, zaraz po nim usługa. Konto jest w pierwszym.', logi: S => S.logi.filter(l => l.host?.name === FS && l.user?.name === S.dane.adm && ['4624', '7045'].includes(l.event.code) && l.t > -5 && l.t < 0) },
      wpisz('konto', 'adm')] },
  { id: 'papier', tytul: 'Uprzedź oddziały', pole: 'telefon', gotowe: zadzwonione('papier'),
    po_co: 'Za chwilę będziesz odcinać komputery. Lekarze muszą mieć wcześniej na papierze listy pacjentów i leków, inaczej Twoja obrona zaszkodzi pacjentom.',
    wskazowki: [{ tekst: 'W polu „Zadzwoń i zdecyduj" poszukaj trybu papierowego. Jeśli go nie widać, jest w „Innych możliwościach".' }, zadzwon('papier', 'Uruchom tryb papierowy', 'Rozmowa trwa 2 minuty. W tym czasie szukaj dalej w SIEM-ie.')] },
  { id: 'stacja', tytul: 'Znajdź komputer, z którego przyszedł', pole: 'siem', kiedy: pytanie('stacja'), gotowe: ustalone('stacja'),
    po_co: 'Hasło administratora skradziono i użyto z innego komputera w szpitalu. Ten komputer to pierwsze wejście napastnika. Dopóki działa, napastnik wróci.',
    wskazowki: [
      { tekst: 'Logowanie na serwer plików ma adres źródłowy, pole source.ip. Sprawdź, który to adres, a potem czyj.' },
      { tekst: 'Najpierw znajdź logowanie i odczytaj source.ip.', zapytanie: S => `host.name:"${FS}" AND event.code:"4624" AND user.name:"${S.dane.adm}"` },
      { tekst: 'Teraz sprawdź, który komputer ma ten adres. Nazwa jest w polu host.name.', zapytanie: S => `host.ip:"${S.stacje[S.dane.stacja].ip}"`, logi: S => ostatnie(S, l => l.host?.name === FS && l.event.code === '4624' && l.user.name === S.dane.adm && l.t < 0, 1).concat(ostatnie(S, l => l.host?.name === S.dane.stacja && l.event.dataset === 'edr.process' && l.t < -300, 1)) },
      wpisz('stacja', 'stacja')] },
  { id: 'dyrektor', tytul: 'Obudź dyrektora', pole: 'telefon', gotowe: zadzwonione('dyrektor'),
    po_co: 'To już nie jest pomyłka, tylko włamanie. O wyłączaniu systemów, mediach i pieniądzach decyduje dyrektor, nie nocny dyżur.',
    wskazowki: [{ tekst: 'Powiedz, co wiesz i czego nie wiesz. Nie czekaj na pełny obraz.' }, zadzwon('dyrektor', 'Zadzwoń do dyrektora', 'Rozmowa trwa 2 minuty.')] },
  { id: 'kopie', tytul: 'Ochroń kopie zapasowe', pole: 'soar', pb: 'odlacz-kopie', gotowe: uruchomione('odlacz-kopie', () => [null]),
    po_co: 'Przed szyfrowaniem napastnicy kasują kopie, żeby szpital musiał zapłacić. Odłączenie magazynu kopii nic nie psuje, a ratuje następny tydzień.',
    wskazowki: [{ tekst: 'W sprawie w SOAR-ze jest zadanie „Odłączenie repozytorium kopii". Dobrze zrobić to od razu.' }, ...uruchom('Odłączenie repozytorium kopii')] },
  { id: 'furtka', tytul: 'Sprawdź, czy nie ma drugiego wejścia', pole: 'siem', kiedy: pytanie('furtka'), gotowe: ustalone('furtka'),
    po_co: 'Zanim zaczniesz odcinać, poznaj wszystkie wejścia. Napastnik, któremu zamkniesz tylko jedno, zauważy to i przyspieszy. Z internetu do szpitala wchodzi się przez VPN.',
    wskazowki: [
      { tekst: 'Przejrzyj logowania VPN z ostatnich trzech dni. Szukaj konta, które raz weszło z innego adresu niż zwykle i o dziwnej porze.' },
      { tekst: 'Porównaj pola user.name i source.ip.', zapytanie: 'event.dataset:"zapora.vpn"' },
      { tekst: 'To samo konto, dwa różne adresy. Pierwsze wejście było w dzień, drugie dziś wieczorem.', logi: S => S.logi.filter(l => l.event.dataset === 'zapora.vpn' && l.user.name === S.dane.dostawca && l.event.outcome === 'success').slice(0, 2) },
      wpisz('furtka', 'dostawca')] },
  { id: 'blokada', tytul: 'Zablokuj przejęte konta', pole: 'soar', pb: 'blokada-konta', wymaga: poznane('furtka'), gotowe: uruchomione('blokada-konta', PRZEJETE),
    po_co: 'Znasz już konta, którymi chodzi napastnik. Zablokowane hasło przestaje działać wszędzie naraz, a tego nie da odcięcie jednego komputera.',
    wskazowki: [{ tekst: 'Zablokuj oba: konto administratora i konto, które weszło przez VPN.' }, { tekst: S => `Konta do zablokowania: ${PRZEJETE(S).join(' i ')}. ${RECZNIE.konto}` }, ...uruchom('Blokada konta', PRZEJETE, 'konto')] },
  { id: 'izolacja', tytul: 'Odetnij oba komputery napastnika', pole: 'soar', pb: 'izolacja-hosta', wymaga: S => poznane('furtka')(S) && poznane('stacja')(S), gotowe: uruchomione('izolacja-hosta', PRZYCZOLKI),
    po_co: 'Napastnik ma swój program na dwóch komputerach. Odetnij oba w jednym ruchu, żeby nie zdążył zareagować. Odcięty komputer nadal działa, więc dowody zostają.',
    wskazowki: [{ tekst: 'Jeden to komputer, od którego się zaczęło. Drugi to ten z pierwszego alertu.' }, { tekst: S => `Do odcięcia: ${PRZYCZOLKI(S).join(' i ')}. ${RECZNIE.hostname}` }, ...uruchom('Izolacja hosta', PRZYCZOLKI, 'hostname')] },
  { id: 'uslugowe', tytul: 'Sprawdź konto, którym robią się kopie', pole: 'siem', kiedy: pytanie('uslugowe'), gotowe: ustalone('uslugowe'),
    po_co: 'Napastnik był na serwerze kopii. Działa tam konto usługi, które ma prawa do całej domeny. SIEM widział je tam, gdzie nigdy nie bywa.',
    wskazowki: [
      { tekst: 'Usługi logują się w Windows typem 5. Poszukaj takiego logowania na serwerze kopii.' },
      { tekst: 'Konto jest w polu user.name.', zapytanie: 'host.name:"ZAL-BCK01" AND winlog.logon.type:5' },
      { tekst: 'Nocna kopia i to samo konto na kontrolerze domeny, gdzie nie ma nic do roboty:', logi: S => ostatnie(S, l => l.winlog?.logon.type === 5 && l.t < 0, 1).concat(ostatnie(S, l => l.host?.name === 'ZAL-DC01' && l.user?.name === S.dane.svc && l.event.code === '4624', 1)) },
      wpisz('uslugowe', 'svc')] },
  { id: 'blokada-uslugi', tytul: 'Zablokuj konto kopii', pole: 'soar', pb: 'blokada-konta', kiedy: S => S.bck || S.maSvc, gotowe: uruchomione('blokada-konta', S => [S.dane.svc]),
    po_co: 'Napastnik był na serwerze kopii, więc mógł wyjąć hasło konta, którym robią się kopie. To konto może wszystko w całej domenie. Lepiej stracić jedną nocną kopię niż szpital.',
    wskazowki: [
      { tekst: 'Najpierw poznaj nazwę konta. Usługi logują się w Windows typem 5.', zapytanie: 'host.name:"ZAL-BCK01" AND winlog.logon.type:5' },
      { tekst: S => `Konto do zablokowania: ${S.dane.svc}. ${RECZNIE.konto}` }, ...uruchom('Blokada konta', S => [S.dane.svc], 'konto')] },
  { id: 'wyciek', tytul: 'Sprawdź, dokąd wychodziły dane', pole: 'siem', kiedy: pytanie('wyciek'), gotowe: ustalone('wyciek'),
    po_co: 'Napastnicy najpierw kradną dane, a potem szyfrują. Od tego, czy coś wyszło, zależy, kogo trzeba zawiadomić.',
    wskazowki: [
      { tekst: 'Zapora zapisuje, kto z kim się łączy. Poszukaj połączeń serwera plików z adresem spoza szpitala. Nasze adresy zaczynają się od 10.20.' },
      { tekst: 'Obcy adres jest w polu destination.ip, liczba bajtów w network.bytes.', zapytanie: `source.ip:"${IP_FS}" AND NOT destination.ip:"10.20.0.0/16"` },
      { tekst: 'Wszystkie takie połączenia idą pod jeden adres:', logi: S => ostatnie(S, l => l.source?.ip === IP_FS && l.destination?.ip === S.dane.c2b) },
      wpisz('wyciek', 'c2b')] },
  { id: 'adresy', tytul: 'Zablokuj adresy napastnika', pole: 'soar', pb: 'blokada-adresu', wymaga: poznane('wyciek'), gotowe: uruchomione('blokada-adresu', ADRESY),
    po_co: 'Komputery są odcięte, konta zablokowane. Teraz zamknij na zaporze adresy, z których napastnik steruje swoim programem i wchodzi do szpitala.',
    wskazowki: [
      { tekst: 'Są trzy: z jednym rozmawiał pierwszy komputer, z drugim serwer plików, z trzeciego ktoś wszedł przez VPN.' },
      { tekst: 'Adres, z którym rozmawiał pierwszy komputer, powtarza się co kilka minut:', zapytanie: S => `source.ip:"${S.stacje[S.dane.stacja].ip}" AND destination.ip:"198.51.100.0/24"` },
      { tekst: S => `Do zablokowania: ${ADRESY(S).join(', ')}. ${RECZNIE.ip}` }, ...uruchom('Blokada adresu na zaporze', ADRESY, 'ip')] },
  { id: 'dowody', tytul: 'Zabezpiecz dowody', pole: 'soar', pb: 'zabezpiecz-dowody', wymaga: S => S.izolowane.size > 0, gotowe: S => PRZYCZOLKI(S).some(h => zlecone(S, 'zabezpiecz-dowody', h)),
    po_co: 'Zapis pamięci i dysku powie później, co dokładnie zrobił napastnik. Po wyłączeniu komputera pamięć przepada, więc zrób to teraz.',
    wskazowki: [{ tekst: 'Zabezpiecz te same dwa komputery, które odcięto. Są już w sprawie.' }, ...uruchom('Zabezpieczenie dowodów', PRZYCZOLKI, 'hostname')] },
  { id: 'odtworz', tytul: 'Odtwórz zaszyfrowane serwery', pole: 'soar', pb: 'odtworz-z-kopii', kiedy: S => zaszyfrowane(S).length > 0 && S.kopie, gotowe: S => zaszyfrowane(S).every(h => zlecone(S, 'odtworz-z-kopii', h)),
    po_co: 'Kopie ocalały, więc serwery da się postawić od nowa. Rób to dopiero teraz, gdy wejścia są zamknięte, inaczej zaszyfruje je drugi raz.',
    wskazowki: [{ tekst: 'Zacznij od systemów, bez których szpital nie leczy.' }, { tekst: S => `Do odtworzenia: ${zaszyfrowane(S).join(', ')}. ${RECZNIE.hostname}` }, ...uruchom('Odtworzenie z kopii', zaszyfrowane, 'hostname')] },
  { id: 'okup', tytul: 'Doradź w sprawie okupu', pole: 'telefon', kiedy: S => S.zaszyfrowane.size > 0, gotowe: S => !!(S.wykonane.okup_nie || S.wykonane.okup_tak),
    po_co: 'Napastnik żąda pieniędzy. Dyrektor pyta o Twoje zdanie.',
    wskazowki: [{ tekst: 'Zapłata nie gwarantuje ani klucza, ani skasowania skradzionych danych, a szpital wydaje publiczne pieniądze.' }, zadzwon('okup_nie', 'Zarekomenduj: nie płacimy', 'Notatka dla dyrektora zajmuje minutę.')] },
  { id: 'csirt', tytul: 'Ostrzeż CSIRT CeZ', pole: 'telefon', gotowe: zadzwonione('csirt'),
    po_co: 'CSIRT CeZ to zespół, który pomaga szpitalom przy atakach. Na wczesne ostrzeżenie są 24 godziny, ale wysłane teraz może uratować inny szpital.',
    wskazowki: [{ tekst: 'Zgłoszenie może być krótkie i niepełne. Uzupełnia się je do 72 godzin.' }, zadzwon('csirt', 'Wyślij wczesne ostrzeżenie', 'To zajmie 3 minuty.')] },
  { id: 'iod', tytul: 'Zawiadom inspektora ochrony danych', pole: 'telefon', kiedy: S => 'decyzja:iod' in S.odkryte, gotowe: zadzwonione('iod'),
    po_co: 'Z serwera plików mogły wyjść dane pacjentów. Inspektor ocenia, czy to naruszenie. Od jego stwierdzenia biegną 72 godziny na zgłoszenie do UODO.',
    wskazowki: [{ tekst: 'To inna instytucja i inny zegar niż CSIRT, więc trzeba zrobić jedno i drugie.' }, zadzwon('iod', 'Zawiadom inspektora', 'Rozmowa trwa 2 minuty.')] },
  { id: 'zalacznik', tytul: 'Znajdź początek', pole: 'siem', kiedy: pytanie('zalacznik'), gotowe: ustalone('zalacznik'),
    po_co: 'Najgorsze za Tobą. Zostało pytanie, od czego się zaczęło. Jeśli od maila, mogły go dostać także inne osoby.',
    wskazowki: [
      { tekst: 'Sprawdź, co po południu uruchomiono na pierwszym komputerze, a potem jaki mail przyszedł tuż przedtem.' },
      { tekst: 'Najpierw program, który otworzył skrypt z załącznika.', zapytanie: 'process.name:"wscript.exe"' },
      { tekst: 'Teraz poczta. Nazwa pliku jest na końcu wiersza:', zapytanie: S => `event.dataset:"poczta.gateway" AND email.to.address:"${S.dane.ofiara}@szpital-zalesie.example"`, logi: S => ostatnie(S, l => l.event.dataset === 'poczta.gateway' && l.email.from.address === S.dane.nadawca) },
      wpisz('zalacznik', 'zalacznik')] },
];
