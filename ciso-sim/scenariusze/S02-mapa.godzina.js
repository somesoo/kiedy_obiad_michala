// ── MAPA ATAKU w S02 (docs/22-…, „Mapa ataku") ──
// Liczy ją serwer, a do przeglądarki idzie tylko to, co gracz ma prawo zobaczyć, bo mapa jest darmowa.
// Podstawowy: plan do odkrywania. Szare obszary od startu mówią, co w ogóle trzeba zbadać. Ich nazwy to pytania, które
//   zadaje się przy każdym takim włamaniu (te same rzeczy mówi wstęp), więc nie zdradzają, co się tu stało. Konto kopii,
//   zasady grup i szyfrowanie nie mają obszaru, bo mogą nie zajść: pole pojawia się razem ze zdarzeniem.
// Zaawansowany: sam zbiór połączonych faktów, które gracz ustalił albo sam zrobił. Żadnych luk, pytań ani pustych miejsc
//   w układzie, bo z nich dałoby się odczytać, czego brakuje, i żadnego potwierdzania alertów z SOAR-a.
// Po grze na obu poziomach jest cały przebieg, a czego gracz nie ustalił, ma dopisek.
//
// pole: { id, k, w, strzalka, ciag, stan, nazwa, tresc, dopisek, pytanie }
//   k, w      kolumna i wiersz na szerokim ekranie; na telefonie liczy się kolejność na liście
//   strzalka  z której strony przychodzi: lewo | gora | prawo | null       ciag  główny ciąg, reszta to odnogi
//   stan      obszar | szukane | znane | zamkniete (gracz to odciął) | szkoda | pominiete (dopiero po grze)
const MIEJSCA = {
  poczatek: [1, 1, null, 'Od czego się zaczęło'], stacja: [2, 1, 'lewo', 'Pierwszy komputer'], konto: [3, 1, 'lewo', 'Skradzione konto'],
  serwer: [4, 1, 'lewo', 'Serwer z alarmem'], wyciek: [5, 1, 'lewo', 'Dokąd wychodzą pliki'],
  kopie: [4, 2, 'gora', 'Serwer kopii'], uslugowe: [5, 2, 'lewo', 'Konto, którym robią się kopie'],
  gpo: [5, 3, 'gora', 'Polecenie dla wszystkich komputerów'], szyfrowanie: [4, 3, null, 'Szyfrowanie'], furtka: [1, 2, null, 'Drugie wejście'],
};
const OBSZARY = { poczatek: 'Od czego się zaczęło', stacja: 'Skąd wszedł na serwer', konto: 'Czyjego konta użył', wyciek: 'Czy wynosi dane', kopie: 'Czy kopie są bezpieczne', furtka: 'Czy ma inne wejście' };
const CIAG = ['poczatek', 'stacja', 'konto'];
// Pytanie o początek nazywa się w silniku tak jak jedna z wersji ataku, więc pole na mapie ma własną nazwę.
const PYTANIE = { poczatek: 'zalacznik' };
const PRAWDA = { poczatek: S => S.poczatek, stacja: S => S.dane.stacja, konto: S => S.dane.adm, wyciek: S => S.dane.c2b, uslugowe: S => S.dane.svc, furtka: S => S.wejscia[0].konto };

const komputer = (S, h) => (S.wylaczone.has(h) ? 'wyłączony' : S.izolowane.has(h) ? 'odcięty od sieci' : null);
// Dopisek mówi, co gracz z tym zrobił. Liczy się z jego odpowiedzi, a nie z prawdy o napastniku.
const zamkniete = {
  stacja: (S, x) => komputer(S, S.scen.normalizuj('hostname', x)),
  konto: (S, x) => (S.konta.has(S.scen.normalizuj('konto', x)) ? 'zablokowane' : null),
  wyciek: (S, x) => (S.adresy.has(S.scen.normalizuj('ip', x)) ? 'zablokowany' : null),
};
zamkniete.uslugowe = zamkniete.furtka = zamkniete.konto;

function mapa(S) {
  const po = !!S.koniec, latwy = !!S.pz.prowadzenie, pola = [];
  const dodaj = (id, stan, tresc = null, dopisek = null) => { const [k, w, strzalka, nazwa] = MIEJSCA[id];
    pola.push({ id, k, w, strzalka, ciag: id === 'serwer' || CIAG.includes(id), stan, nazwa: stan === 'obszar' ? OBSZARY[id] : nazwa, tresc, dopisek, pytanie: stan === 'szukane' ? PYTANIE[id] || id : null }); };
  const pytanie = (id, zaszlo = true) => {
    const q = PYTANIE[id] || id, u = S.ustalenia[q];
    if (u) { const z = zamkniete[id]?.(S, u.odpowiedz) ?? null; return dodaj(id, z ? 'zamkniete' : 'znane', u.odpowiedz, z); }
    if (po) return zaszlo && dodaj(id, 'pominiete', PRAWDA[id](S), 'nie ustalono');
    if (!latwy) return;
    if (`pytanie:${q}` in S.odkryte) dodaj(id, 'szukane'); else if (OBSZARY[id]) dodaj(id, 'obszar');
  };
  for (const id of CIAG) pytanie(id);
  const z = komputer(S, S.serwer);
  if (S.zaszyfrowane.has(S.serwer)) dodaj('serwer', 'szkoda', S.serwer, 'zaszyfrowany'); else dodaj('serwer', z ? 'zamkniete' : 'znane', S.serwer, z);
  pytanie('wyciek', S.szkody.gb > 0);
  const odlaczone = S.kopieOdlaczone !== null;
  if (po || latwy ? S.bck || odlaczone : S.ustalenia.uslugowe) {
    const dopisek = S.kopie && odlaczone ? 'kopie bezpieczne' : komputer(S, 'ZAL-BCK01');
    // Na zaawansowanym o skasowanych kopiach mówi alert albo próba ich odłączenia, mapa tego nie uprzedza.
    if (!S.kopie && (po || latwy || odlaczone)) dodaj('kopie', 'szkoda', 'ZAL-BCK01', 'kopie skasowane'); else dodaj('kopie', dopisek ? 'zamkniete' : 'znane', 'ZAL-BCK01', dopisek);
  } else if (latwy && !po) dodaj('kopie', 'obszar');
  pytanie('uslugowe', S.maSvc);
  if (S.gpo === 'cofniete' || ((po || latwy) && S.gpo)) dodaj('gpo', S.gpo === 'cofniete' ? 'zamkniete' : 'szkoda', S.dane.gpo, S.gpo === 'cofniete' ? 'cofnięte' : 'nadal działa');
  // Liczba zaszyfrowanych obejmuje komputery, których nie widać na pasku systemów, więc na zaawansowanym jej nie ma.
  if (S.zaszyfrowane.size) dodaj('szyfrowanie', 'szkoda', po || latwy ? `Zaszyfrowane komputery: ${S.zaszyfrowane.size}` : 'Pliki są szyfrowane');
  pytanie('furtka');
  return polacz(po || latwy ? pola : scisnij(pola));
}
// Same fakty bez dziur: brakujące ogniwo znika, a sąsiednie łączą się wprost (z komputera na serwer nadal prawda).
function scisnij(pola) {
  const m = Object.fromEntries(pola.map(p => [p.id, p])), postaw = (id, k, w) => { if (m[id]) Object.assign(m[id], { k, w }); };
  pola.filter(p => p.ciag).forEach((p, i) => Object.assign(p, { k: i + 1, strzalka: i ? 'lewo' : null }));
  const s = m.serwer.k, dol = m.kopie ? 3 : 2;
  postaw('wyciek', s + 1, 1); postaw('kopie', s, 2); postaw('uslugowe', s + 1, 2); postaw('szyfrowanie', s, dol); postaw('gpo', s + 1, dol);
  postaw('furtka', 1, s > 1 ? 2 : 1 + Math.max(...pola.filter(p => p.id !== 'furtka').map(p => p.w)));
  return pola;
}
// Strzałka tylko wtedy, gdy oba jej końce są na mapie.
function polacz(pola) {
  const jest = id => pola.find(p => p.id === id), gpo = jest('gpo'), szyfr = jest('szyfrowanie');
  if (gpo && !jest('uslugowe')) gpo.strzalka = null;
  if (szyfr && gpo) szyfr.strzalka = 'prawo';
  return pola;
}
module.exports = { mapa };
