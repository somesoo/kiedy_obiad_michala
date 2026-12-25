// ── ŚCIĄGI: wysuwane panele z prawej strony ──
// Ten sam plik działa na ekranie gry i na stronie SIEM-u, bo ściąga ma być tam, gdzie się pisze zapytanie.
// Treść przychodzi ze scenariusza (`sciaga`): to wzory do przerobienia, a nie odpowiedzi.
// Panel nie przysłania reszty tłem i nie łapie klawiatury: można czytać i klikać w grę jednocześnie.

// Gdzie kliknąć w SOAR-ze. Rysunek, a nie sam opis, bo na ekranie sprawy są trzy zębatki i tylko
// ta na końcu wiersza uruchamia playbook.
const rysunekSoar = zadanie => el('ol', { className: 'klik' },
  el('li', {}, el('p', {}, 'Przewiń do listy zadań. W tym wierszu kliknij ', el('b', {}, 'ostatnią ikonę, zębatkę'), ':'),
    el('div', { className: 'mak wiersz' }, el('b', {}, zadanie), el('span', { className: 'ik' }, '✕'), el('span', { className: 'ik' }, '▶'), el('span', { className: 'ik tu' }, '⚙'))),
  el('li', {}, el('p', {}, 'Z prawej wysunie się panel. Kliknij nazwę:'), el('div', { className: 'mak' }, el('span', { className: 'tu' }, '▶ Wykonaj zadanie'))),
  el('li', {}, el('p', {}, 'Potwierdź:'), el('div', { className: 'mak' }, el('span', {}, 'Anuluj'), el('span', { className: 'tu' }, 'Tak, uruchom'))));

const TYPY = { hostname: 'komputer', konto: 'konto', ip: 'adres' };
// Słowniczek typów: w SOAR-ze zostają nazwy branżowe, więc ściąga mówi, co znaczą i które zadanie na nie działa.
// `soar` przychodzi z serwera, żeby nazwa typu nie mogła się tu rozjechać z tym, co przyjmuje gra.
const CO_TO = { hostname: 'nazwa komputera albo serwera, np. ZAL-HIS01', konto: 'konto, czyli nazwa, którą ktoś się loguje, np. t.kos', ip: 'adres w sieci, np. 192.0.2.10' };
const typySoar = playbooki => Object.keys(CO_TO).map(t => ({ co: CO_TO[t], pb: playbooki.filter(p => p.typ === t && p.soar) })).filter(x => x.pb.length);
// `szukaj(q)` rusza z gotowym zapytaniem, `dodaj(q)` dokłada warunek do tego, co już wpisane.
// Na zaawansowanym gotowe zapytanie kosztuje: `kup(i)` oddaje jego treść, a wiersz zamienia się w zwykły.
function sciagaSiem(s, { szukaj, dodaj = szukaj, dodatek = null, wzorce = null, kup = null }) {
  const gotowe = (opis, q) => el('button', { type: 'button', onclick: () => szukaj(q) }, el('span', {}, opis), el('code', {}, q));
  const wzor = ([opis, q], i) => {
    const li = el('li', {});
    li.append(q !== null ? gotowe(opis, q) : el('button', { type: 'button', onclick: async e => { const b = e.currentTarget; b.disabled = true; const t = await kup(i); if (t) li.replaceChildren(gotowe(opis, t)); else b.disabled = false; } }, el('span', {}, opis), el('code', {}, `Pokaż zapytanie (−${s.cena} pkt)`)));
    return li;
  };
  const wpis = (q, opis, co) => el('li', {}, el('button', { type: 'button', onclick: () => co(q) }, el('code', {}, q), el('span', {}, opis)));
  const spis = (tytul, wiersze, co) => el('details', {}, el('summary', {}, tytul), el('ul', { className: 'wzory' }, ...wiersze.map(([q, opis]) => wpis(q, opis, co))));
  return [
    // Nazwy mówią same za siebie, a co w którym leży, gracz na trudnym poziomie ustala sam.
    wzorce && el('section', {}, el('h3', {}, 'Wzorce indeksów'), el('p', {}, 'Każde źródło ma osobny indeks. Zapytanie przeszukuje tylko ten, który wybierzesz.'), el('ul', { className: 'indeksy' }, ...wzorce.map(w => el('li', {}, el('code', {}, w))))),
    el('p', {}, s.cena ? `Gotowe zapytanie kosztuje ${s.cena} pkt, raz. Składnia i spisy niżej są za darmo.` : 'Kliknij zapytanie, a wyszukiwarka je uruchomi. Potem zmień w nim nazwę na swoją.'),
    el('ul', { className: 'wzory' }, ...s.zapytania.map(wzor)),
    el('h3', {}, 'Jak pisać'),
    el('dl', { className: 'skladnia' }, ...[['pole:"wartość"', 'dokładnie ta wartość w tym polu'], ['A AND B', 'oba warunki naraz'], ['A OR B', 'jeden albo drugi'], ['NOT A', 'wszystko oprócz tego'], ['host.name:ZAL-REJ*', 'gwiazdka zastępuje końcówkę'], ['samo słowo', 'szuka w treści wpisu']].flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)])),
    el('h3', {}, 'Spisy'),
    spis('Serwery', s.serwery.map(([h, ip, r]) => [`host.name:"${h}"`, `${r}, ${ip}`]), dodaj),
    s.dyzur && spis('Kto ma dziś dyżur', s.dyzur.map(([u, r]) => [`user.name:"${u}"`, r]), dodaj),
    spis('Kody zdarzeń', s.kody.map(([k, o]) => [`event.code:"${k}"`, o]), dodaj),
    spis('Skąd są logi', s.zrodla.map(([z, o]) => [`event.dataset:"${z}"`, o]), dodaj),
    el('details', {}, el('summary', {}, 'Co jest w którym polu'), el('dl', { className: 'skladnia' }, ...s.pola.flatMap(([p, o]) => [el('dt', {}, p), el('dd', {}, o)])), el('p', {}, 'Nasze adresy zaczynają się od 10.20.')),
    dodatek,
  ];
}
function sciagaSoar(s, { otworz }) {
  const krok = (tytul, ...tresc) => el('section', {}, el('h3', {}, tytul), ...tresc);
  return [
    krok('1. Zaznacz cel', el('button', { type: 'button', onclick: () => otworz('observables') }, 'Otwórz cele w SOAR-ze'),
      el('p', {}, 'W zakładce ', el('b', {}, 'Observables'), ' (po polsku „Monitorowane obiekty") kliknij komputer, konto albo adres i zaznacz gwiazdkę przy ', el('b', {}, '„Jest IOC"'), ' (Is IOC). Zadanie zadziała na wszystko, co ma gwiazdkę i pasuje typem. Nie ma go na liście? Dodaj go i wybierz typ z tabeli niżej.'),
      el('dl', { className: 'skladnia' }, el('dt', {}, 'Observable'), el('dd', {}, 'rzecz ze sprawy: komputer, konto, adres albo plik'), el('dt', {}, 'IOC'), el('dd', {}, 'ślad włamania (indicator of compromise). Gwiazdka znaczy: to jest złe, działaj na tym'))),
    krok('Który typ do którego zadania', el('table', { className: 'typy' }, ...typySoar(s.playbooki).map(({ co, pb }) => el('tr', {}, el('th', {}, pb[0].soar), el('td', {}, co, el('ul', {}, ...pb.map(p => el('li', {}, p.nazwa))))))),
      el('p', {}, 'Na liście w SOAR-ze jest więcej typów, ale w grze potrzebujesz tylko tych. ', el('b', {}, 'filename'), ' to nazwa pliku: ważny ślad, ale żadne zadanie na nim nie działa.')),
    krok('2. Uruchom zadanie', el('button', { type: 'button', onclick: () => otworz('tasks') }, 'Otwórz zadania w SOAR-ze'), rysunekSoar('Odetnij komputer od sieci')),
    krok('3. Poczekaj na wynik', el('p', {}, 'Pasek postępu i wynik pojawią się w grze. Ten sam wynik jest w dzienniku zadania w SOAR-ze.')),
    krok('Ile co trwa', el('table', {}, ...s.playbooki.map(p => el('tr', {}, el('th', {}, p.nazwa), el('td', {}, p.cel || p.soar || (p.typ ? TYPY[p.typ] : 'bez celu')), el('td', {}, `${String(p.min).replace('.', ',')}\u00a0min`))))),
    s.playbooki.some(p => p.tylko) && krok('Pomyłka?', el('p', {}, 'Odcięcie zdrowego komputera albo konta kosztuje punkty. Zdejmij z niego gwiazdkę IOC i uruchom ', el('b', {}, 'Cofnij blokadę'), '. Kto zdąży w 5 minut, odzyska połowę.'),
      el('p', {}, 'Te osoby mają dziś dyżur i nie mogą stracić dostępu:'), el('table', {}, ...s.dyzur.map(([u, r]) => el('tr', {}, el('th', {}, u), el('td', {}, r))))),
    krok('Nie działa?', el('p', {}, el('b', {}, '„Brak celu": '), 'cel nie ma gwiazdki IOC albo ma inny typ, niż trzeba.'),
      el('p', {}, el('b', {}, '„Już obsłużone": '), 'zadanie działa tylko na nowe cele. Zaznacz kolejny.'),
      el('p', {}, el('b', {}, 'Nie ma sprawy: '), 'na poziomie zaawansowanym najpierw załóż ją z alertu i wybierz szablon LO-ransomware-zaawansowany.')),
  ];
}

// Uchwyty przy prawej krawędzi: mapa ataku, ściągi i procedura. Otwarta jest najwyżej jedna szuflada, żeby nie zasłoniły gry.
const sciagi = new Map();
function wlozSciage(id, nazwa, tresc, { szeroka = false } = {}) {
  if (!$('#uchwyty')) document.body.append(el('nav', { id: 'uchwyty', 'aria-label': 'Mapa i ściągi' }));
  sciagi.get(id)?.panel.remove(); sciagi.get(id)?.uchwyt.remove();
  const uchwyt = el('button', { type: 'button', 'aria-expanded': 'false', 'aria-controls': `sciaga-${id}`, onclick: () => przelaczSciage(id) }, nazwa);
  const panel = el('aside', { id: `sciaga-${id}`, className: `szuflada${szeroka ? ' szeroka' : ''}`, 'aria-label': nazwa, inert: true },
    el('header', {}, el('h2', {}, nazwa), el('button', { type: 'button', onclick: () => przelaczSciage(id, false) }, 'Zamknij')), el('div', { className: 'tresc' }, ...tresc.filter(Boolean)));
  $('#uchwyty').append(uchwyt); document.body.append(panel);
  sciagi.set(id, { uchwyt, panel });
}
// Kropka na uchwycie: w zamkniętej szufladzie coś się zmieniło.
function oznaczNowe(id, tak) {
  const { uchwyt, panel } = sciagi.get(id), nazwa = panel.getAttribute('aria-label');
  uchwyt.classList.toggle('nowe', tak); uchwyt.setAttribute('aria-label', tak ? `${nazwa}, są zmiany` : nazwa);
}
function przelaczSciage(id, otworz = !sciagi.get(id).panel.classList.contains('otwarta')) {
  for (const [k, { uchwyt, panel }] of sciagi) {
    const tak = k === id && otworz;
    panel.classList.toggle('otwarta', tak); panel.inert = !tak; uchwyt.setAttribute('aria-expanded', String(tak));
    if (tak) oznaczNowe(k, false);
  }
  document.body.classList.toggle('ze-sciaga', otworz);
  document.body.classList.toggle('z-mapa', otworz && id === 'mapa');
  document.body.classList.toggle('z-szeroka', otworz && sciagi.get(id).panel.classList.contains('szeroka'));
  if (otworz) sciagi.get(id).panel.querySelector('header button').focus(); else sciagi.get(id).uchwyt.focus();
}
// Procedura ma jedno źródło, stronę do druku, a panel bierze z niej samą kartkę. Gdy się nie wczyta,
// uchwytu nie ma: lepiej żaden niż pusty.
let kartka = null;
async function wlozProcedure() {
  try {
    if (!kartka) { const r = await fetch('procedura'); if (!r.ok) return false; kartka = new DOMParser().parseFromString(await r.text(), 'text/html').querySelector('.kartka'); }
    wlozSciage('procedura', 'Procedura', [el('p', {}, el('a', { href: 'procedura', target: '_blank' }, 'Otwórz do druku albo zapisu jako PDF')), document.importNode(kartka, true)], { szeroka: true });
    return true;
  } catch { return false; }
}
const pokazSciagi = tak => { const u = $('#uchwyty'); if (u) u.hidden = !tak; if (!tak) for (const [k, { panel }] of sciagi) if (panel.classList.contains('otwarta')) przelaczSciage(k, false); };
addEventListener('keydown', e => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) for (const [k, { panel }] of sciagi) if (panel.classList.contains('otwarta')) przelaczSciage(k, false); });
