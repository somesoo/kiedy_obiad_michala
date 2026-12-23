// ── S02: LUDZIE, KTÓRZY PRZERYWAJĄ (poziom z `telefony`; zasady: docs/22-…, 22.2) ──
// Telefony przychodzące, spotkanie sztabu i czat zespołu. Żadne z nich nie ma własnych punktów: kosztuje czas telefonu
// i skutki. Kto dzwoni pierwszy, temu dzwonią rzadziej, więc przerywanie jest następstwem gry, a nie losową karą.
const X = require('../incydent/silnik');
const { zrobione } = X;
const ile = S => Object.keys(S.ustalenia).length;
const krotko = S => Math.max(1, 3 - Math.floor(ile(S) / 2));   // im więcej wiadomo, tym krótsza rozmowa
const DUZO = 4;   // tyle ustaleń wystarczy zastępcy, żeby sam odpowiedział sztabowi

//   gdy      kto ma powód zadzwonić (sprawdzane też przed ponownym telefonem)      waga  pilniejsi dzwonią pierwsi
//   tekst    z czym dzwoni; zostaje jako wiadomość, gdy nikt nie odbierze           ponow ile razy spróbuje jeszcze raz
//   odbierz  skutek i odpowiedź po rozmowie                                         ignoruj  co robi, gdy straci cierpliwość
const DZWONKI = {
  dyrektor: { kto: 'Dyrektor', waga: 3, ponow: 1, min: krotko, gdy: S => S.t >= 9 && zrobione(S, 'dyrektor') === null,
    tekst: 'Portier mówi, że coś się dzieje z komputerami. Co mam powiedzieć ludziom?',
    odbierz: S => { S.wykonane.dyrektor = { od: S.t, t: S.t }; return 'Szkoda, że to ja dzwonię, a nie Ty. Ale już wiem. Zwołuję sztab, a Ty odcinaj, co musisz.'; },
    ignoruj: S => { S.tel.pilny = true; return 'Skoro nikt nie odbiera, zwołuję sztab od razu. Proszę przyjść i wytłumaczyć.'; } },
  dyrektor_pyta: { kto: 'Dyrektor', waga: 2, ponow: 1, min: krotko, gdy: S => zrobione(S, 'dyrektor') !== null && S.t >= zrobione(S, 'dyrektor') + 10 && ile(S) < 3 && !S.sztab,
    tekst: 'Od naszej rozmowy minęło trochę czasu. Co już wiemy?',
    odbierz: () => 'Rozumiem, że to jeszcze niewiele. Dzwoń, gdy tylko ustalisz coś pewnego.',
    ignoruj: S => { S.tel.pilny = true; return 'Nie mogę czekać w niepewności. Zwołuję sztab wcześniej.'; } },
  dyrektor_po_sztabie: { kto: 'Dyrektor', waga: 3, ponow: 0, min: () => 3, gdy: S => !!S.sztab?.malo && S.t >= S.sztab.t + 3,
    tekst: 'Zastępca nie umiał odpowiedzieć na nasze pytania. Muszę to usłyszeć od Ciebie.',
    odbierz: () => 'Teraz to ma sens. Przekażę sztabowi i dam Ci pracować.', ignoruj: () => 'Dobrze, poradzimy sobie z tym, co mamy.' },
  // Dzwoni dopiero, gdy gracz sam zna ten komputer, bo inaczej telefon podałby odpowiedź na pytanie.
  stacja: { kto: S => `Osoba przy ${S.dane.stacja}`, waga: 3, ponow: 1, min: () => 1,
    gdy: S => !!S.ustalenia.stacja && S.t >= S.ustalenia.stacja.t + 5 && zrobione(S, 'pracownik') === null && !S.wylaczone.has(S.dane.stacja) && !S.zaszyfrowane.has(S.dane.stacja)
      && !S.dowody.has(S.dane.stacja) && !S.zadania.some(z => z.id === 'zabezpiecz-dowody' && z.cel === S.dane.stacja),
    tekst: S => `Mój komputer, ${S.dane.stacja}, dziwnie się zachowuje. Wyłączyć go?`,
    odbierz: () => 'Dobrze, niczego nie wyłączam i odchodzę od komputera.',
    ignoruj: S => { S.wylaczone.set(S.dane.stacja, S.t); return `Nikt nie odbiera, więc wyłączam ${S.dane.stacja}. Tak będzie bezpieczniej.`; } },
  oddzial: { kto: 'Lekarz dyżurny SOR', waga: 2, ponow: 1, min: () => 1, gdy: S => S.t >= 7 && zrobione(S, 'sor') === null && zrobione(S, 'papier') === null,
    tekst: 'Mamy pacjenta w drodze. Czy komputery będą działać?',
    odbierz: S => { S.wykonane.sor = { od: S.t, t: S.t }; return 'Dzięki, że mówisz. To niech oddziały przygotują formularze, zanim cokolwiek odetniecie.'; },
    ignoruj: S => { S.szkody.opieka += 3; return 'Nikt nam nic nie mówi, więc na wszelki wypadek wstrzymujemy przyjęcia.'; } },
  faktura: { kto: 'Pracownica kadr', waga: 1, ponow: 0, min: () => 1, gdy: S => S.t >= 5,
    tekst: 'Po południu przyszła do mnie dziwna wiadomość. Mam ją Wam pokazać?',
    odbierz: S => `Nadawca to ${S.dane.nadawca}, temat „Faktura korygująca do zapłaty". Ja jej nie otwierałam, ale dostały ją też inne osoby.` },
  drukarka: { kto: 'Pielęgniarka z oddziału', waga: 1, ponow: 0, min: () => 1, gdy: S => S.t >= 4, tekst: 'Drukarka na oddziale nie drukuje. Możecie zerknąć?', odbierz: () => 'Aha, nie było papieru. Przepraszam.' },
  dziennikarz: { kto: 'Numer nieznany', waga: 1, ponow: 0, min: () => 1, gdy: S => S.t >= 14 && S.sztab?.stan !== 'byl', tekst: 'Dzwonię z portalu lokalnego. Podobno szpital ma awarię?', odbierz: () => 'Rozumiem, zadzwonię rano do rzecznika.' },
};

const SZTAB = {
  zaproszenie: 'Dyrektor zwołał sztab. Chcą usłyszeć, co się dzieje. Spotkanie zajmie około 4 minut i w tym czasie nie zadzwonisz.',
  byl: S => `Sztab zna sytuację. ${zrobione(S, 'papier') === null ? 'Oddziały same przechodzą na papier. ' : ''}Media bierze na siebie rzecznik, a dyrektor nie będzie już dzwonić.`,
  poByciu: S => { S.wykonane.dyrektor ??= { od: S.t, t: S.t }; S.wykonane.papier ??= { od: S.t, t: S.t }; },
  malo: S => ile(S) < DUZO,
  zastepca: S => (ile(S) < DUZO ? 'Poszedł zastępca, ale niewiele mógł powiedzieć, bo sami jeszcze niewiele wiecie. Dyrektor pewnie zadzwoni.' : 'Poszedł zastępca z Twoimi ustaleniami. Sztabowi to wystarczyło.'),
};

// `racja` widać dopiero w podsumowaniu. Rada, której posłuchanie kosztuje, zawsze da się wcześniej sprawdzić w logach.
const alarm = id => S => S.alerty.some(a => a.id === id);
const CZAT = [
  { od: 'Iga, pomoc techniczna', gdy: S => S.t >= 1.5, tekst: 'Lekarz z SOR-u, t.kos, wrócił z urlopu i kilka razy pomylił hasło. Pomogłam mu przez telefon.', racja: true },
  { od: 'Olek, serwery', gdy: alarm('F4'), tekst: 'Widzicie ten transfer z serwera kopii? 20 GB! To na pewno wyciek, blokujcie ten adres.', racja: false },
  { od: 'Marta, sieci', gdy: S => alarm('F4')(S) && S.t >= 5, tekst: 'Sprawdźcie, czy serwer kopii nie wysyłał tyle samo w poprzednie noce. Coś mi się kojarzy.', racja: true },
  { od: 'Olek, serwery', gdy: alarm('F5'), tekst: 'adm.sieci instaluje usługę na kontrolerze domeny, w środku nocy! To musi być on.', racja: false },
  { od: 'Marta, sieci', gdy: S => S.t >= 9, tekst: 'Porównajcie w logach VPN adresy tych samych kont. Zwykle każdy łączy się z jednego miejsca.', racja: true },
  { od: 'Iga, pomoc techniczna', gdy: S => S.t >= 12 && !S.wylaczone.size, tekst: 'A może po prostu wyłączyć całą serwerownię i mieć spokój?', racja: false },
  { od: 'Olek, serwery', gdy: alarm('A3'), tekst: 'Ten drugi duży transfer to pewnie też jakaś kopia. Ja bym się tym nie zajmował.', racja: false },
  { od: 'Marta, sieci', gdy: S => S.t >= 17 && !S.dowody.size, tekst: 'Pamiętajcie skopiować pamięć zajętych komputerów, zanim ktoś je wyłączy.', racja: true },
];
// To, co gracz ma wiedzieć przed startem: że komunikacja jest ważna i czego się spodziewać. Bez liczb punktów (decyzja właściciela).
const WSTEP = {
  tytul: 'Na tym poziomie telefon jest tak samo ważny jak SIEM',
  punkty: [
    ['Bez rozmów nie wygrasz', 'Dyrektor podejmuje decyzje, na które sam nie masz zgody. Oddziały muszą przygotować się na przerwę, a CSIRT CeZ i inspektor ochrony danych czekają na zawiadomienie.'],
    ['Dzwoń pierwszy', 'Kogo sam uprzedzisz, ten nie będzie Ci przerywał. Im więcej ustalisz w SIEM-ie, tym krótsze będą rozmowy.'],
    ['Do Ciebie też będą dzwonić', 'Po starcie otworzy się małe okienko telefonu, które zostaje na wierzchu także nad SIEM-em i SOAR-em. Nie zamykaj go. Gdy ktoś dzwoni, zrobi się czerwone i masz 45 sekund. Możesz odebrać, odrzucić albo oddzwonić za 5 minut. Kogo zignorujesz, ten zrobi po swojemu, na przykład wyłączy komputer z dowodami.'],
    ['Czeka Cię spotkanie sztabu', 'Około 20. minuty, 4 minuty bez telefonu. Możesz wysłać zastępcę, ale musi mieć co powiedzieć.'],
    ['Zespół pisze na czacie', 'Czasem ma rację, a czasem zgaduje. Sprawdź w logach, zanim coś odetniesz.'],
    ['Rozmowa nie zatrzymuje pracy', 'W SIEM-ie i SOAR-ze możesz działać także wtedy, gdy telefon jest zajęty.'],
  ],
};
module.exports = { DZWONKI, SZTAB, CZAT, WSTEP };
