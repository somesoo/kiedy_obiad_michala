// Ekran gracza. Tylko pokazuje stan z serwera i wysyła ruchy: żadnej logiki incydentu tu nie ma,
// więc podejrzenie kodu strony niczego nie zdradza.
const $ = s => document.querySelector(s);
const el = (tag, cechy = {}, ...dzieci) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(cechy)) k in e ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...dzieci.filter(d => d !== null && d !== undefined && d !== false));
  return e;
};
let stan = null, widok = null, zegarOd = 0;
const WERSJA = $('meta[name=wersja]').content;

async function api(metoda, sciezka, dane) {
  const r = await fetch(`api/${sciezka}`, { method: metoda, headers: dane ? { 'content-type': 'application/json' } : {}, body: dane && JSON.stringify(dane) });
  const w = r.headers.get('x-lo-wersja');
  if (w && w !== WERSJA) { location.reload(); return new Promise(() => {}); }   // wdrożono nową wersję: stan gry jest na serwerze, nic nie ginie
  const j = await r.json().catch(() => ({ blad: 'Serwer gry nie odpowiada.' }));
  if (!r.ok) throw Object.assign(new Error(j.blad), { kod: r.status });
  return j;
}
let dymekT;
function dymek(tekst) { const d = $('#dymek'); d.textContent = tekst; d.classList.add('widac'); clearTimeout(dymekT); dymekT = setTimeout(() => d.classList.remove('widac'), 5000); }
function zapytaj(tekst) {
  const d = $('#pytanie'); d.querySelector('p').textContent = tekst; d.returnValue = 'nie'; d.showModal();
  return new Promise(ok => d.addEventListener('close', () => ok(d.returnValue === 'tak'), { once: true }));
}
for (const b of document.querySelectorAll('#pytanie button')) b.onclick = () => $('#pytanie').close(b.value);

function pokaz(nazwa) {
  if (widok === nazwa) return false;
  widok = nazwa;
  if (nazwa !== 'gra') { zamknijOkienka(); pokazTelefon(null); }
  for (const id of ['logowanie', 'poczekalnia', 'wprowadzenie', 'gra', 'wynik']) $(`#${id}`).hidden = id !== nazwa;
  scrollTo(0, 0);
  pokazSciagi(nazwa === 'gra');
  return true;
}
// Godzina z fabuły: start to 23:47.
const godzina = t => { const m = (23 * 60 + 47 + Math.floor(t)) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const ileMin = m => (m < 1 ? 'pół minuty' : `ok. ${String(m).replace('.', ',')} min`);

async function ruch(dane) {
  try { const r = await api('POST', 'ruch', dane); if (r.tekst && !['podpowiedz', 'koniec', 'wskazowka'].includes(dane.op) && !r.zgadza) dymek(r.tekst); przyjmij(r.stan); return r; }
  catch (e) { dymek(e.message); return null; }
}

function poczekalnia(s) {
  pokaz('poczekalnia');
  $('#poziomy').replaceChildren(el('section', { className: 'poziom nauka' }, el('h2', {}, 'Pierwszy raz? Samouczek'), el('p', {}, 'Próbny alarm na prawdziwych narzędziach: jeden telefon, jedno zapytanie w SIEM-ie, jedno zadanie w SOAR-ze. Bez zegara i bez oceny.'),
    el('button', { onclick: () => zacznij('samouczek') }, 'Przećwicz narzędzia')), ...s.scenariusz.poziomy.map(p => el('section', { className: 'poziom' }, el('h2', {}, p.nazwa), el('p', {}, p.opis),
    p.zostalo ? el('button', { className: 'glowny', onclick: () => wprowadzenie(p) }, 'Zacznij dyżur') : el('p', {}, el('b', {}, 'Ta gra jest już za Tobą.'), ' Kolejną może przyznać osoba prowadząca.'))),
    ...(s.gra?.koniec && s.gra.poziom !== 'samouczek' ? [el('section', { className: 'poziom' }, el('h2', {}, 'Twoja ostatnia gra'), el('p', {}, 'Wynik, przebieg i to, co naprawdę się stało.'), el('button', { onclick: () => { nowa = false; przyjmij(stan); } }, 'Zobacz wynik'))] : []));
}
// Historia przed startem: zegar jeszcze stoi, więc można ją spokojnie przeczytać albo opowiedzieć w sali.
function wprowadzenie(p) {
  const w = stan.scenariusz.wprowadzenie;
  const rys = id => { const svg = document.createElementNS(SVG, 'svg'), use = document.createElementNS(SVG, 'use'); svg.setAttribute('viewBox', '0 0 160 90'); svg.setAttribute('aria-hidden', 'true'); use.setAttribute('href', `#s-${id}`); svg.append(use); return svg; };
  pokaz('wprowadzenie');
  $('#sceny').replaceChildren(...w.sceny.map(s => el('li', {}, rys(s.rys), el('div', {}, el('h2', {}, s.tytul), el('p', {}, p.sceny?.[s.rys] ?? s.tekst)))));
  $('#narzedzia').replaceChildren(...w.narzedzia.map(n => el('li', {}, el('h3', {}, n.nazwa, el('span', {}, n.jak)), el('p', {}, n.tekst))));
  $('#o-rozmowach').hidden = !p.rozmowy;
  if (p.rozmowy) { $('#o-rozmowach h2').textContent = p.rozmowy.tytul; $('#o-rozmowach dl').replaceChildren(...p.rozmowy.punkty.map(([a, b]) => el('div', {}, el('dt', {}, a), el('dd', {}, b)))); }
  $('#na-start').textContent = `${p.na_start} ${p.zostalo === 1 ? 'Na tym poziomie masz jedno podejście.' : `Na tym poziomie zostały Ci podejścia: ${p.zostalo}.`}`;
  const b = $('#zaczynam'); b.disabled = false; b.textContent = 'Zaczynam dyżur'; b.onclick = () => zacznij(p.id);
}
$('#do-poziomow').onclick = () => poczekalnia(stan);
async function zacznij(poziom) {
  if (stan.gra && stan.gra.poziom !== 'samouczek' && !await zapytaj('Ekran wyniku poprzedniej gry zniknie. Jej logi w SIEM-ie i sprawa w SOAR-ze zostaną. Zacząć?')) return;
  // Od razu po kliknięciu, przed pierwszym żądaniem: później przeglądarka nie pozwoli otworzyć okienka.
  if (stan.scenariusz.poziomy.find(p => p.id === poziom)?.rozmowy) otworzTelefon();
  const p = document.querySelectorAll('#poziomy button, #zaczynam'); p.forEach(b => { b.disabled = true; b.textContent = 'Przygotowuję szpital…'; });
  try { nowa = false; pytania = null; przyjmij(await api('POST', 'start', { poziom })); }
  catch (e) { zamknijTelefon(); poczekalnia(stan); $('#poczekalnia .blad').textContent = e.message; }
}
$('#telefon-okno').onclick = () => otworzTelefon();

let pytania = null, nowa = false;
const swieze = od => od > 0 && stan.gra.t - od < 2;
// Otwarte jest jedno pytanie naraz, reszta to same tytuły: człowiek i tak szuka jednej rzeczy.
// Formularze powstają raz, bo odświeżanie co kilka sekund nie może skasować tego, co ktoś wpisuje.
function ustalenia(lista) {
  if (!pytania) { pytania = new Map(); $('#ustalenia').replaceChildren(); }
  const pisze = () => [...pytania.values()].some(x => x.li.open && (x.pole.value || x.li.contains(document.activeElement)));
  for (const u of [...lista].sort((a, b) => a.od - b.od)) {
    if (!pytania.has(u.id)) {
      const pole = el('input', { id: `u-${u.id}`, maxLength: 200, autocomplete: 'off', spellcheck: false, 'aria-label': u.pytanie });
      const pomoc = el('button', { type: 'button', className: 'pomoc', onclick: () => ruch({ op: 'podpowiedz', id: u.id }) });
      const form = el('form', { onsubmit: async e => { e.preventDefault(); if (!pole.value.trim()) return; const r = await ruch({ op: 'ustalenie', id: u.id, odpowiedz: pole.value }); if (r && !r.zgadza) pole.select(); } }, pole, el('button', {}, 'Sprawdź'));
      const znak = el('span', { className: 'nowe' }, 'nowe');
      const li = el('details', {}, el('summary', {}, el('span', {}, u.pytanie), znak), form, pomoc);
      li.setAttribute('name', 'pytanie');
      const otworz = !u.ustalone && !pisze();
      pytania.set(u.id, { li, pole, pomoc, znak }); $('#ustalenia').prepend(li);
      if (otworz) { for (const x of pytania.values()) x.li.open = false; li.open = true; }
    }
    const x = pytania.get(u.id);
    x.znak.hidden = !swieze(u.od);
    if (u.ustalone && x.li.isConnected) { const byloOtwarte = x.li.open; x.li.remove(); x.li.open = false; if (byloOtwarte) { const n = $('#ustalenia details'); if (n) n.open = true; } }
    x.pomoc.hidden = !!stan.gra.krok;   // tu podpowiada przewodnik
    x.pomoc.disabled = u.cena === null || !!stan.gra.linia;
    x.pomoc.textContent = u.cena === null ? 'Więcej podpowiedzi nie ma' : `Zapytaj starszego analityka (${ileMin(u.cena)}${u.pkt ? `, −${u.pkt} pkt` : ''}${stan.gra.krok ? ', liczy się jak wskazówka' : ''})`;
  }
  $('#ustalone').replaceChildren(...lista.filter(u => u.ustalone).flatMap(u => [el('dt', {}, u.pytanie), el('dd', {}, u.odpowiedz)]));
}

// Przewodnik otwiera pytanie, o którym właśnie mówi, chyba że gracz coś już pisze w innym.
function otworzPytanie(id) {
  const x = pytania?.get(id);
  if (!x) return;
  for (const y of pytania.values()) y.li.open = y === x;
}

const STANY = { 'działa': '', zaszyfrowany: 'zle' };
const SVG = 'http://www.w3.org/2000/svg';
const pokoje = uslugi => uslugi.map(u => {
  const svg = document.createElementNS(SVG, 'svg'), use = document.createElementNS(SVG, 'use');
  svg.setAttribute('viewBox', '0 0 96 60'); svg.setAttribute('aria-hidden', 'true'); use.setAttribute('href', `#p-${u.host}`); svg.append(use);
  return el('li', { className: `pokoj ${STANY[u.stan] ?? 'uwaga'}` }, el('div', { className: 'okno' }, svg), el('div', { className: 'podpis' }, el('span', { className: 'nazwa' }, u.nazwa), el('small', {}, u.host), el('span', { className: 'stan' }, u.stan)));
});

// ── OKIENKO NA ŚRODKU: co się udało, co się zmieniło i co zauważył napastnik ──
// Zostaje, dopóki gracz go nie zamknie: SIEM i SOAR są w innych oknach, więc znikające samo łatwo przegapić. Samo
// znika tylko „zadanie ruszyło". Fokusu nie zabiera, bo ktoś może właśnie coś wpisywać.
let relacjeDo = 0, okienka = [], okienkoT;
function noweOkienka(g) {
  const nowe = g.relacje.slice(relacjeDo).filter(r => !r.cicho); relacjeDo = Math.max(relacjeDo, g.relacje.length);
  // Wynik już jest, więc zapowiedź „ruszyło" nic nie wnosi.
  okienka = [...okienka, ...nowe].filter((r, i, l) => r.rodzaj !== 'start' || !l.slice(i + 1).some(x => x.rodzaj !== 'start' && x.nazwa === r.nazwa));
  if ($('#okienko').hidden || (nowe.length && $('#okienko').className === 'start')) pokazOkienko(); else ileOkienek();
}
const ileOkienek = () => { $('#okienko button').textContent = okienka.length ? `Dalej (jeszcze ${okienka.length})` : 'Dalej'; };
const akapity = (tytul, l) => (l.length ? [tytul && el('h3', {}, tytul), ...l.map(t => el('p', {}, t))] : []).filter(Boolean);
const trescRelacji = r => [...akapity(r.napastnik ? 'Co się zmieniło' : null, r.co), ...akapity('Co zauważył napastnik', [r.napastnik, r.zostalo].filter(Boolean))];
function pokazOkienko() {
  clearTimeout(okienkoT);
  const o = $('#okienko'), r = okienka.shift();
  o.hidden = !r;
  if (!r) return;
  o.className = r.rodzaj;
  o.querySelector('.znak').textContent = { dobrze: '✓', czesc: '!', start: '…' }[r.rodzaj];
  const k = stan.gra?.krok, zamkniete = r.kroki.length > 0, dalej = r.dalej || (zamkniete && k?.id && k.tytul);
  o.querySelector('div').replaceChildren(el('h2', {}, zamkniete && r.rodzaj === 'dobrze' ? 'Zadanie wykonane!' : r.tytul), ...r.kroki.map(x => el('p', { className: 'ktore' }, x.tytul)), ...trescRelacji(r), ...akapity(r.dalej ? 'Co dalej' : 'Następny krok', dalej ? [dalej] : []));
  ileOkienek();
  if (r.rodzaj === 'start') okienkoT = setTimeout(pokazOkienko, 5000);
}
function zamknijOkienka() { okienka = []; clearTimeout(okienkoT); $('#okienko').hidden = true; }
$('#okienko').onclick = e => { if (e.target === $('#okienko') || e.target.tagName === 'BUTTON') pokazOkienko(); };
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#okienko').hidden && !document.querySelector('dialog[open]')) pokazOkienko(); });

// ── HISTORIA KROKÓW: te same wpisy co w okienkach, od najnowszego, każdy da się rozwinąć ──
// Jeden węzeł na całą grę: przewodnik rysuje się od nowa i tylko go sobie dokłada, więc rozwinięte wiersze zostają.
const historia = el('section', { id: 'historia' });
let historiaOdcisk = '';
const wierszHistorii = r => {
  const punkty = r.kroki.length ? `punkty: ${Math.round(100 * r.kroki.reduce((a, k) => a + k.zostaje, 0) / r.kroki.length)}%` : null;
  const d = el('details', { className: r.rodzaj }, el('summary', {}, el('span', { className: 'znak', 'aria-hidden': 'true' }, r.rodzaj === 'czesc' ? '!' : '✓'), el('b', {}, r.kroki.map(k => k.tytul).join(', ') || r.nazwa), el('time', {}, stan.gra.poziom === 'samouczek' ? '' : godzina(r.t))),
    ...trescRelacji(r), punkty && el('p', { className: 'punkty-kroku' }, punkty));
  d.dataset.n = r.n; return d;
};
const wpisyHistorii = g => g.relacje.filter(r => r.rodzaj !== 'start').reverse();
function rysujHistorie(g) {
  const o = JSON.stringify([g.relacje.length, g.trwa.map(x => x.co), g.odlozone, stan.gra.start]);
  if (o === historiaOdcisk) return;
  historiaOdcisk = o;
  const otwarte = new Set([...historia.querySelectorAll('details[open]')].map(d => d.dataset.n)), wpisy = wpisyHistorii(g).map(wierszHistorii);
  for (const d of wpisy) d.open = otwarte.has(d.dataset.n);
  const trwa = g.trwa.filter(x => x.rodzaj !== 'trop').map(x => el('p', { className: 'w-toku' }, el('span', { className: 'znak', 'aria-hidden': 'true' }, '…'), el('b', {}, x.co[0].toUpperCase() + x.co.slice(1)), 'trwa'));
  historia.replaceChildren(el('h2', {}, `Historia kroków${wpisy.length ? ` (${wpisy.length})` : ''}`), ...trwa, ...wpisy, ...(g.odlozone.length ? [el('p', { className: 'odlozone' }, `Na później: ${g.odlozone.join(', ')}`)] : []), ...(trwa.length || wpisy.length ? [] : [el('p', { className: 'odlozone' }, 'Tu pojawi się wszystko, co zrobisz.')]));
}

// ── MAPA ATAKU: co już wiadomo, a czego brakuje ──
// Co na niej jest, decyduje serwer (scenariusze/*-mapa.godzina.js), więc tu nie ma czego podejrzeć.
// Leży w szufladzie obok ściąg, a element jest jeden na całą stronę: szuflada powstaje od nowa z każdą grą.
let mapaOdcisk = '', mapaByla = null;
const mapaEl = el('section', { id: 'mapa' }, el('p', { className: 'opis' }), el('ol', {}));
// Podświetlenie ma błysnąć raz, a nie przy każdym otwarciu szuflady.
mapaEl.addEventListener('animationend', e => e.target.parentElement.classList.remove('swieze'));
const poleMapy = (p, nowe) => {
  const dopisek = p.dopisek || (p.pytanie ? 'szukaj odpowiedzi' : p.stan === 'obszar' && 'do zbadania');
  const tresc = [el('span', {}, p.nazwa), p.stan !== 'obszar' && el('b', {}, p.tresc ?? '?'), dopisek && el('small', {}, dopisek)].filter(Boolean);
  const li = el('li', { className: `${p.stan}${p.strzalka ? ` z-${p.strzalka}` : ''}${p.ciag ? ' ciag' : ''}${nowe ? ' swieze' : ''}` },
    p.pytanie ? el('button', { type: 'button', onclick: () => { przelaczSciage('mapa', false); otworzPytanie(p.pytanie); $(`#u-${p.pytanie}`)?.focus(); } }, ...tresc) : el('div', {}, ...tresc));
  li.style.setProperty('--k', p.k); li.style.setProperty('--w', p.w);
  return li;
};
function rysujMape(g) {
  const m = mapaEl, o = JSON.stringify([stan.gra.start, g.mapa]), { uchwyt, panel } = sciagi.get('mapa'); uchwyt.hidden = $('#p-mapa').hidden = !g.mapa;
  if (!g.mapa || o === mapaOdcisk) return;
  mapaOdcisk = o;
  const szare = g.mapa.some(p => ['obszar', 'szukane'].includes(p.stan)), klucz = p => `${p.id}|${p.stan}`, fokus = m.contains(document.activeElement);
  m.querySelector('.opis').textContent = szare ? 'Szare obszary są jeszcze do zbadania. Gdy pojawi się w nich pytanie, kliknij je, żeby wpisać odpowiedź.' : 'Tu łączą się fakty, które już znasz.';
  m.querySelector('ol').replaceChildren(...g.mapa.map(p => poleMapy(p, mapaByla && !mapaByla.has(klucz(p)))));
  if (fokus) m.querySelector('button')?.focus();
  if (mapaByla && !panel.classList.contains('otwarta')) return oznaczNowe('mapa', true);   // `mapaByla` czeka: po otwarciu ma błysnąć wszystko, co doszło
  mapaByla = new Set(g.mapa.map(klucz));
}

function rysujCzat(l) {
  const c = $('#czat'); c.hidden = !l.length;
  if (c.hidden || c.dataset.ile === `${stan.gra.start}|${l.length}`) return;
  c.dataset.ile = `${stan.gra.start}|${l.length}`;
  c.querySelector('summary').textContent = `Czat zespołu (${l.length})`;
  c.querySelector('ol').replaceChildren(...[...l].reverse().map(w => el('li', {}, el('time', {}, godzina(w.t)), el('b', {}, w.od), el('span', {}, w.tekst))));
}
let odcisk = '', ileZadan = -1;
function gra(s) {
  const g = s.gra;
  const uczy = g.poziom === 'samouczek';
  if (pokaz('gra')) {
    odcisk = ''; ileZadan = -1; historiaOdcisk = ''; historia.replaceChildren(); mapaOdcisk = ''; mapaByla = null; sprawdzSoar();
    relacjeDo = g.relacje.length;   // po odświeżeniu strony nie pokazujemy starych okienek od nowa
    $('#soar-login').textContent = soarTuz() ? 'Otworzy się w nowej karcie, już zalogowany.' : `Zaloguj się jako ${s.soar.login}, hasło to samo.`;
    $('#poziom').textContent = uczy ? 'Ćwiczenie' : `Poziom: ${s.scenariusz.poziomy.find(p => p.id === g.poziom).nazwa.toLowerCase()}`;
    $('#koniec').textContent = uczy ? 'Przerwij samouczek' : 'Zakończ dyżur';
    wlozSciage('mapa', 'Mapa ataku', [mapaEl], { szeroka: true });
    wlozSciage('siem', 'Ściąga: SIEM', sciagaSiem(s.scenariusz.sciaga, { kup: async i => (await ruch({ op: 'zapytanie', id: i }))?.zapytanie, wzorce: s.siem.wzorce && s.siem.wzorce.map(w => `${s.siem.przedrostek}-${w}*`), szukaj: otworzSiem, dodatek: zTerminala('host.name:"ZAL-HIS01" AND event.code:"4624"') }));
    wlozSciage('soar', 'Ściąga: SOAR', sciagaSoar(s.scenariusz.sciaga, { otworz: otworzSoar }));
    wlozProcedure().then(jest => { $('#p-procedura').hidden = !jest; });
    tasmaDo = 0; $('#tasma').hidden = uczy; $('#tasma ol').hidden = !g.naZywo?.ostatnie; $('#tasma ol').replaceChildren();
  }
  zegarOd = performance.now() - g.zegar * 60000; paski(g.trwa); tik();
  $('#opoznienie').hidden = !g.opoznienie.length;
  $('#opoznienie').textContent = g.opoznienie.length ? `${g.opoznienie.map(k => k.toUpperCase()).join(' i ')} chwilowo nie odpowiada. Nic nie zginie: dane dojdą, gdy wróci.` : '';
  ustalenia(g.ustalenia);
  przewodnik(g);
  rysujHistorie(g); rysujMape(g);
  $('#historia-tu').hidden = !!g.krok || uczy;
  if (!g.krok && !uczy && historia.parentNode !== $('#historia-tu')) $('#historia-tu').append(historia);
  wskazPole(g);
  pokazTelefon(g.telefon, ruch); rysujCzat(g.czat);
  noweOkienka(g);
  // Reszta przerysowuje się tylko przy zmianie, żeby nie gubić fokusu i zaznaczenia.
  if (g.zadania.length > ileZadan && ileZadan >= 0) dymek(`Nowe zadanie w SOAR-ze: ${g.zadania.at(-1).nazwa}`);
  ileZadan = g.zadania.length;
  const nowy = JSON.stringify([g.uslugi, g.wiadomosci.length, g.playbooki.length, g.decyzje, g.decyzje.map(d => swieze(d.od)), g.zadania.map(z => swieze(z.t)), g.sprawa, g.krok?.id]);
  if (nowy === odcisk) return;
  odcisk = nowy;
  $('#uslugi').replaceChildren(...pokoje(g.uslugi));

  // Najnowsza wiadomość jest duża, dwie poprzednie małe, starsze zwinięte: od razu widać, co się zmieniło.
  const wpisy = [...g.wiadomosci, ...g.playbooki.map(p => ({ t: p.t, od: `SOAR: ${p.nazwa}`, tekst: p.tekst, rodzaj: p.ok ? 'soar' : 'soar uwaga' }))].map((w, i) => ({ ...w, i })).sort((a, b) => b.t - a.t || b.i - a.i);
  const wpis = w => el('li', { className: w.rodzaj }, el('div', { className: 'kto' }, el('b', {}, w.od), el('span', {}, uczy ? '' : godzina(w.t))), el('p', {}, w.tekst));
  const ileDuzych = 3;
  $('#wiadomosci').replaceChildren(...wpisy.slice(0, ileDuzych).map(wpis));
  $('#starsze').hidden = wpisy.length <= ileDuzych; $('#starsze summary').textContent = `Wcześniejsze (${wpisy.length - ileDuzych})`;
  $('#starsze ol').replaceChildren(...wpisy.slice(ileDuzych).map(wpis));

  const fokus = document.activeElement?.dataset?.id;
  const wiersz = d => {
    const b = el('button', { disabled: !!d.powod, onclick: async () => { if (d.id === 'wylacz' && !await zapytaj('To zatrzyma HIS, laboratorium i logowanie w całym szpitalu. Włączenie potrwa godziny. Przepadnie też pamięć serwerów, więc dowody zabezpiecz wcześniej. Wyłączyć?')) return; ruch({ op: 'decyzja', id: d.id }); } }, el('b', {}, d.nazwa), el('span', {}, `${d.min} min`));
    b.dataset.id = d.id;
    return el('li', {}, b, el('p', {}, swieze(d.od) && el('span', { className: 'nowe' }, 'nowe'), d.powod && !d.powod.startsWith('trwa') ? `${d.opis} Teraz niedostępne: ${d.powod}.` : d.opis));
  };
  // Na wierzchu trzy najświeższe możliwości, reszta czeka w spisie: mniej na raz, ale nic nie jest
  // zamknięte. Rozmowę w toku pokazuje pasek, więc na liście jej nie powtarzamy.
  const wolne = g.decyzje.filter(d => d.t === null && d.powod !== 'w toku').sort((a, b) => (b.od ?? -1) - (a.od ?? -1));
  // Telefon z bieżącego kroku idzie na górę, żeby nie trzeba go było szukać w „Innych możliwościach".
  const tenKrok = g.krok?.pole === 'telefon' ? wolne.filter(d => d.id.split('_')[0] === g.krok.id) : [];
  const naWierzchu = [...new Set([...tenKrok, ...wolne.filter(d => d.od !== null)])].slice(0, Math.max(3, tenKrok.length)), reszta = wolne.filter(d => !naWierzchu.includes(d)), zrobione = g.decyzje.filter(d => d.t !== null).sort((a, b) => b.t - a.t);
  $('#decyzje').replaceChildren(...naWierzchu.map(wiersz));
  $('#ksiazka').hidden = !reszta.length; $('#ksiazka summary').textContent = `Inne możliwości (${reszta.length})`;
  $('#ksiazka ul').replaceChildren(...reszta.map(wiersz));
  $('#zalatwione').hidden = !zrobione.length; $('#zalatwione summary').textContent = `Załatwione (${zrobione.length})`;
  $('#zalatwione ul').replaceChildren(...zrobione.map(d => el('li', {}, el('b', {}, d.nazwa), el('span', {}, uczy ? '' : godzina(d.t)))));
  if (fokus) document.querySelector(`[data-id="${CSS.escape(fokus)}"]`)?.focus();

  $('#do-soara').textContent = !g.sprawa ? 'Otwórz SOAR' : g.krok ? 'Otwórz zadania' : 'Otwórz sprawę';
  $('#zadania').replaceChildren(...g.zadania.slice(-3).reverse().map(z => el('li', {}, el('span', {}, `Doszło zadanie: ${z.nazwa}`), swieze(z.t) && el('span', { className: 'nowe' }, 'nowe'))));
}
// Przewodnik obwodzi pole bieżącego kroku, ale niczego nie chowa: gracz ma widzieć całą sytuację.
function wskazPole(g) { for (const [pole, id] of Object.entries(POLA)) $(id).classList.toggle('teraz', g.krok?.pole === pole); }
// Paski tego, co trwa, każdy w swoim polu: rozmowa, playbooki, fałszywy trop.
// Element żyje, dopóki trwa czynność, więc pasek płynie, zamiast zaczynać od nowa przy odświeżeniu.
const MIEJSCA = { telefon: '#t-telefon', playbook: '#t-playbook', trop: '#t-trop' };
const biegnace = new Map();
function paski(lista) {
  const klucz = x => `${x.rodzaj}|${x.co}|${x.od}`, jest = new Set(lista.map(klucz));
  for (const [k, p] of biegnace) if (!jest.has(k)) { p.li.remove(); biegnace.delete(k); }
  for (const x of lista) {
    if (biegnace.has(klucz(x))) continue;
    const ile = el('span', {}), pasek = el('progress', { max: 1, value: 0, 'aria-label': x.co });
    const li = el('li', {}, el('div', {}, el('b', {}, x.co[0].toUpperCase() + x.co.slice(1)), ile), pasek);
    $(MIEJSCA[x.rodzaj]).append(li); biegnace.set(klucz(x), { ...x, li, ile, pasek });
  }
}
const minSek = m => { const s = Math.ceil(m * 60); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function tikPaskow(t) {
  let koniec = false;
  for (const p of biegnace.values()) {
    const z = p.do - t;
    p.pasek.value = Math.min(1, Math.max(0, (t - p.od) / (p.do - p.od)));
    p.ile.textContent = z > 0 ? `jeszcze ${minSek(z)}` : 'kończy się…';
    if (z <= 0 && !p.pytano) p.pytano = koniec = true;   // skutek od razu, bez czekania na kolejne odświeżenie
  }
  if (koniec) odswiez();
}
// Taśma z logami. Silnik wydaje je paczkami co 15 sekund, więc pokazujemy je z takim opóźnieniem, w swoim
// rytmie: wtedy widać, że spływają, a nie że coś się przeładowało.
let tasmaDo = 0;
const ZRODLO = { windows: 'Windows', edr: 'EDR', zapora: 'Zapora', poczta: 'Poczta' };
function tasma(t) {
  const n = stan.gra.naZywo; if (!n || $('#tasma').hidden) return;
  if (!n.ostatnie) { $('#tasma-ile').textContent = `${n.ile.toLocaleString('pl-PL')} wpisów, w ostatniej minucie ${n.minuta}. Treść jest w SIEM-ie.`; return; }
  const widac = n.ostatnie.filter(l => l.t <= t - 0.3).sort((a, b) => a.t - b.t).slice(-4), klucz = widac.map(l => l.n).join();
  $('#tasma-ile').textContent = `${n.ile.toLocaleString('pl-PL')} wpisów, w ostatniej minucie ${n.minuta}`;
  if (klucz === tasmaDo) return;
  const bylo = new Set(String(tasmaDo).split(','));
  $('#tasma ol').replaceChildren(...widac.map(l => el('li', { className: tasmaDo && !bylo.has(String(l.n)) ? 'wjezdza' : '' }, el('time', {}, new Date(stan.gra.start + l.t * 60000).toLocaleTimeString('pl-PL')), el('b', {}, ZRODLO[l.skad.split('.')[0]] || l.skad), el('span', {}, l.tekst))));
  tasmaDo = klucz;
}
function tik() {
  if (widok !== 'gra' || !stan?.gra) return;
  tikPaskow((performance.now() - zegarOd) / 60000); tikWskazowki(); tasma((performance.now() - zegarOd) / 60000);
  if (stan.gra.poziom === 'samouczek') { $('#zegar').textContent = '23:47'; $('#zostalo').textContent = 'zegar stoi'; $('#godzina i').style.width = 0; return; }
  const t = Math.min((performance.now() - zegarOd) / 60000, stan.gra.limit), z = Math.max(0, stan.gra.limit - t);
  $('#zegar').textContent = godzina(t);
  $('#godzina i').style.width = `${100 * t / stan.gra.limit}%`;
  $('#zostalo').textContent = `zostało ${Math.floor(z)}:${String(Math.floor((z % 1) * 60)).padStart(2, '0')}`;
}
setInterval(tik, 1000);

const ulamek = x => String(x).replace('.', ',');
const nowaGra = () => el('button', { onclick: () => { nowa = true; przyjmij(stan); } }, 'Wróć do wyboru poziomu');
function wynik(s) {
  if (!pokaz('wynik')) return;
  zamknijTelefon();
  const k = s.gra.koniec;
  const ocena = z => (z.czesc === null ? ['', 'nie dotyczy'] : z.czesc >= 0.95 ? ['tak', 'udało się'] : z.czesc > 0.05 ? ['czesc', 'częściowo'] : ['nie', 'nie udało się']);
  $('#wynik').replaceChildren(
    el('div', { className: 'gorawyniku' }, el('div', { className: 'punkty' }, String(k.wynik), el('small', {}, ' / 100')),
      el('div', {}, el('p', { className: 'firma' }, k.powod === 'czas' ? 'Minęła godzina, dyżur zakończony' : `Dyżur zakończony o ${godzina(k.t)}`), el('h1', {}, k.obrona >= 80 ? 'Szpital działa' : k.obrona >= 50 ? 'Udało się, ale nie bez strat' : 'Ciężka noc'),
        k.samodzielnosc !== null && el('p', {}, k.samodzielnosc === 1 ? 'Bez wskazówek, więc cały wynik jest Twój.' : `Obrona szpitala: ${k.obrona} na 100. Po odliczeniu wskazówek zostaje z tego ${Math.round(k.samodzielnosc * 100)}%.`),
        k.punkty && el('p', {}, `Bezpieczeństwo szpitala: ${Math.round(k.punkty.obrona)} z ${k.punkty.z.obrona}. Śledztwo: ${Math.round(k.punkty.sledztwo)} z ${k.punkty.z.sledztwo}.${k.punkty.kary ? ` Kary: −${ulamek(k.punkty.kary)}.` : ''}${k.punkty.podpowiedzi ? ` Podpowiedzi: −${ulamek(k.punkty.podpowiedzi)}.` : ''}`),
        el('div', { className: 'co-dalej' }, el('a', { className: 'przycisk glowny', href: `ranking#${encodeURIComponent(s.gracz)}` }, 'Przejdź do rankingu'), nowaGra()),
        el('p', {}, 'Twoje logi i sprawa zostają do przejrzenia, tylko do odczytu. Następna gra ich nie skasuje.'),
        el('div', { className: 'co-dalej' }, el('button', { type: 'button', onclick: () => otworzSiem() }, 'Przejrzyj logi w SIEM-ie'), el('button', { type: 'button', onclick: () => otworzSoar() }, 'Przejrzyj sprawę w SOAR-ze'))),
      el('dl', {}, ...Object.entries(k.skutki).flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)]))),
    el('section', { className: 'szpital', 'aria-label': 'Szpital na koniec' }, el('ul', { className: 'budynek' }, ...pokoje(s.gra.uslugi))),
    s.gra.mapa && el('section', { className: 'mapa' }, el('h2', {}, 'Mapa ataku'), el('p', { className: 'opis' }, s.gra.mapa.some(p => p.stan === 'pominiete') ? 'Przerywaną ramkę mają pola, do których nie udało się dojść w czasie gry.' : 'Cały przebieg ustalony w czasie gry.'), el('ol', {}, ...s.gra.mapa.map(p => poleMapy(p, false)))),
    el('div', { className: 'dwie' },
      el('section', {}, el('h2', {}, 'Co zadecydowało'), el('ul', { className: 'zasady' }, ...k.zasady.filter(z => z.czesc !== null).map(z => { const [kl, tx] = ocena(z); return el('li', { className: kl }, el('span', { className: 'ocena' }, tx), el('div', {}, el('b', {}, z.tytul), el('p', {}, z.dlaczego))); }), ...(k.kary || []).map(x => el('li', { className: x.zwrot ? 'czesc' : 'nie' }, el('span', { className: 'ocena' }, `−${ulamek(x.pkt - x.zwrot)} pkt`), el('div', {}, el('b', {}, x.tekst), el('p', {}, x.zwrot ? 'Blokada szybko cofnięta, więc połowa kary wraca.' : `Stało się to o ${godzina(x.t)}.`)))))),
      el('section', {}, el('h2', {}, 'Twoje kroki'), el('div', { className: 'historia' }, ...wpisyHistorii(s.gra).reverse().map(wierszHistorii)), el('h2', {}, 'Co naprawdę się stało'), el('ol', { className: 'prawda' }, ...k.debrief.prawda.map(x => el('li', {}, x))),
        ...(k.debrief.czat ? [el('h2', {}, 'Kto miał rację na czacie'), el('ul', { className: 'zasady' }, ...k.debrief.czat.map(c => el('li', { className: c.racja ? 'tak' : 'nie' }, el('span', { className: 'ocena' }, c.racja ? 'racja' : 'pomyłka'), el('div', {}, el('b', {}, c.od), el('p', {}, c.tekst)))))] : []),
        el('h2', {}, 'Do rozmowy w zespole'), el('ul', { className: 'pytania' }, ...k.debrief.pytania.map(x => el('li', {}, x))),
        nowaGra())));
}

function przyjmij(s) {
  stan = s;
  for (const e of document.querySelectorAll('[data-t]')) e.textContent = s.scenariusz[e.dataset.t];
  // Po samouczku nie ma wyniku: wracamy do wyboru poziomu.
  if (!s.gra || nowa || (s.gra.koniec && s.gra.poziom === 'samouczek')) { if (widok !== 'poczekalnia') poczekalnia(s); }
  else if (s.gra.koniec) wynik(s);
  else gra(s);
}
async function odswiez() {
  try { const s = await api('GET', 'stan'); $('#opoznienie').hidden = true; przyjmij(s); }
  catch (e) { if (e.kod === 401) pokaz('logowanie'); else if (widok === 'gra') { $('#opoznienie').hidden = false; $('#opoznienie').textContent = 'Brak połączenia z serwerem gry. Próbuję dalej.'; } }
}
// Rejestracja czeka na prowadzącego. Hasło zostaje w pamięci karty, żeby po zatwierdzeniu wejść samemu.
const CZEKANIE = {
  czeka: ['Zgłoszenie wysłane', 'Osoba prowadząca musi je zatwierdzić. Nie zamykaj tej karty, gra otworzy się sama.'],
  zakladam: ['Tworzę Twoje konto', 'Poczekaj, to trwa zwykle 1–2 minuty, a gdy rejestruje się wiele osób naraz, trochę dłużej. Konto powstaje w grze, SOAR-ze i SIEM-ie. Nie zamykaj tej karty, gra otworzy się sama.'],
  blad: ['Konto się nie założyło', 'Powiedz osobie prowadzącej. Może ponowić zakładanie w swoim panelu.'],
};
let czekaT = null;
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function ekranLogowania(co) {
  for (const id of ['f-login', 'f-rejestracja', 'czekanie']) $(`#${id}`).hidden = id !== co;
  document.querySelectorAll('#logowanie .blad').forEach(b => { b.textContent = ''; });
  if (co !== 'czekanie') { clearTimeout(czekaT); czekaT = null; $(`#${co} input`).focus(); }
}
function czekaj(stanKonta, dane, trwa = 0) {
  ekranLogowania('czekanie');
  const [t, o] = CZEKANIE[stanKonta] || CZEKANIE.czeka;
  if ($('#czekanie h2').textContent !== t) { $('#czekanie h2').textContent = t; $('#czekanie p').textContent = o; }
  // Pasek mierzy typowe 2 minuty i staje tuż przed końcem: prawdziwy koniec zna tylko serwer.
  const tworze = stanKonta === 'zakladam'; $('#tworzenie').hidden = !tworze;
  if (tworze) { $('#tworzenie progress').value = Math.min(trwa, 115); $('#tworzenie span').textContent = trwa > 150 ? `Trwa dłużej niż zwykle (${mmss(trwa)}), ale konto nadal się tworzy.` : `Minęło ${mmss(trwa)}`; }
  clearTimeout(czekaT);
  const moj = czekaT = setTimeout(async () => {
    try { const r = await api('POST', 'login', dane); if (moj === czekaT) await poLogowaniu(r, dane); }
    catch (e) { if (moj !== czekaT) return; if (e.kod === 401) { ekranLogowania('f-login'); $('#f-login .blad').textContent = 'Zgłoszenie zostało odrzucone. Zapytaj osobę prowadzącą.'; } else czekaj(stanKonta, dane, trwa + 4); }
  }, 4000);
}
async function poLogowaniu(r, dane) {
  if (r.czeka) return czekaj(r.czeka, dane, r.trwa);
  if (r.admin) { location.href = 'admin'; return; }
  document.querySelectorAll('#logowanie form').forEach(f => f.reset());
  ekranLogowania('f-login'); await odswiez();
  if (stan) await zalogujSoar(dane.haslo);   // hasło jest tylko w tej chwili
}
const wyslijFormularz = (id, sciezka) => { $(id).onsubmit = async e => {
  e.preventDefault();
  const f = e.target, b = f.querySelector('.blad'), dane = { nick: f.nick.value, haslo: f.haslo.value }; b.textContent = '';
  if (f.haslo2 && f.haslo2.value !== dane.haslo) { b.textContent = 'Hasła się różnią.'; f.haslo2.select(); return; }
  try { await poLogowaniu(await api('POST', sciezka, dane), dane); } catch (x) { b.textContent = x.message; }
}; };
wyslijFormularz('#f-login', 'login'); wyslijFormularz('#f-rejestracja', 'rejestracja');
$('#do-siem').onclick = $('#tasma-siem').onclick = () => otworzSiem();
$('#pomoc-procedura').onclick = () => przelaczSciage('procedura', true);
$('#do-mapy').onclick = () => przelaczSciage('mapa', true);
$('#pomoc-siem').onclick = () => przelaczSciage('siem', true);
$('#pomoc-soar').onclick = () => przelaczSciage('soar', true);
$('#do-soara').onclick = () => otworzSoar(stan.gra.krok ? 'tasks' : 'observables');
$('#soar-nie').onclick = () => $('#haslo-soar').close();
$('#do-rejestracji').onclick = () => ekranLogowania('f-rejestracja');
$('#do-logowania').onclick = $('#przerwij').onclick = () => ekranLogowania('f-login');
$('#koniec').onclick = async () => { if (stan.gra.poziom === 'samouczek') ruch({ op: 'koniec' }); else if (await zapytaj('Po zakończeniu nic już nie zrobisz, a jeśli napastnik ma jeszcze wejście, dokończy swoje. Kończysz?')) ruch({ op: 'koniec' }); };
setInterval(() => { if (widok === 'gra' && !document.hidden) odswiez(); }, 3000);
// W schowanej karcie wystarczy sam telefon: tytuł karty ma powiedzieć, że ktoś dzwoni.
coTrzySekundy(async () => { if (widok === 'gra' && document.hidden && stan?.gra?.telefon) { const r = await api('GET', 'telefon').catch(() => null); if (r && widok === 'gra') pokazTelefon(r.telefon, ruch); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && widok === 'gra') odswiez(); });
odswiez();
