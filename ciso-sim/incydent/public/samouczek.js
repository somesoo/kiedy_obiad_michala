// ── SAMOUCZEK: przewodnik po ekranie i narzędziach ──
// Świat ćwiczenia jest w scenariusze/S02-samouczek.godzina.js, tutaj są tylko kroki. Krok z `gotowe`
// zalicza się sam, gdy serwer zobaczy skutek (np. playbook naprawdę przeszedł przez SOAR i n8n).
// Krok bez `gotowe` to pokazanie miejsca na ekranie i przycisk „Dalej".
// Nazwy przycisków SOAR-a: po polsku i po angielsku, bo język ustawia sobie każdy sam.
const KROKI = [
  { tytul: 'Szpital', cel: '#szpital', tresc: () => ['Każde okno to jeden system. Gdy świeci, działa. Gdy zgaśnie, jest odcięty, także przez Ciebie. Czerwony jest zaszyfrowany.'] },
  { tytul: 'Co się dzieje', cel: '#s-rozmowy', tresc: () => ['Tu odzywają się ludzie, SIEM i SOAR. Najnowsze jest zawsze największe. Właśnie przyszedł próbny alarm z sali szkoleń.'] },
  { tytul: 'Zadzwoń', cel: '#s-decyzje', gotowe: g => g.decyzje.some(d => d.t !== null), tresc: g => ['Zanim coś odetniesz, zapytaj, komu to zaszkodzi. Kliknij „Zadzwoń do informatyka".', 'Telefon jest jeden: dopóki trwa rozmowa, nie zadzwonisz nigdzie indziej.', g.linia && czekam('Rozmowa trwa pół minuty…')] },
  { tytul: 'Znajdź ślad w SIEM-ie', cel: '#s-ustalenia', gotowe: g => g.ustalenia.every(u => u.ustalone), tresc: () => ['Sprawdź, kto zalogował się na komputer w sali szkoleń. To zapytanie do SIEM-u:', ...polecenia('host.name:"ZAL-SZK-01" AND event.code:"4624"'),
    'Nazwa stoi w kolumnie „Konto". Wpisz ją pod pytaniem i kliknij „Sprawdź".'] },
  { tytul: 'Zaznacz cel w SOAR-ze', cel: '#s-dzialaj', gotowe: g => g.playbooki.length > 0, tresc: g => [
    el('button', { type: 'button', onclick: () => otworzSoar('observables') }, 'Otwórz sprawę w SOAR-ze'),
    lista(['Sprawa otworzy się w nowej karcie, na zakładce ', el('b', {}, 'Observables'), '. Przewiń do listy.'],
      ['Kliknij ', el('b', {}, 'ZAL-SZK-01'), ' i zaznacz gwiazdkę przy „Jest IOC" (Is IOC). To znaczy: na tym mają działać playbooki.'],
      ['Przejdź do zakładki ', el('b', {}, 'Zadania'), ' (Tasks) i kliknij tak:']), rysunekSoar('Izolacja hosta'),
    czekam('Czekam na wynik z SOAR-a. Po uruchomieniu trwa to zwykle kilkanaście sekund, czasem do minuty.')] },
  { tytul: 'Zobacz skutek', cel: '#szpital', gotowe: g => g.playbooki.some(p => p.ok) ? null : false, tresc: g => (g.playbooki.some(p => p.ok)
    ? ['Sala szkoleń zgasła, a wynik jest też w dzienniku zadania w SOAR-ze. SIEM również to widzi:', ...polecenia('event.dataset:"edr.response"')]
    : [el('p', { className: 'zle-poszlo' }, g.playbooki.at(-1).tekst), 'Popraw to w sprawie i uruchom zadanie jeszcze raz.', czekam('Czekam na kolejną próbę…')]) },
  { tytul: 'Umiesz już wszystko', tresc: () => ['W grze zegar płynie i nie da się go zatrzymać, a po drugiej stronie jest ktoś, kto zauważy, że go odcinasz.', 'Komputer zaznaczasz tak jak tutaj. Konto dodajesz jako obserwablę typu „other" z tagiem „konto", a adres jako „ip". Każdą zaznaczasz jako IOC.', 'Przy prawej krawędzi masz wysuwane ściągi do SIEM-u i SOAR-a oraz procedurę na wypadek ransomware.'], przycisk: 'Przejdź do gry' },
];
const czekam = tekst => el('p', { className: 'czekam' }, tekst);
const lista = (...punkty) => el('ol', {}, ...punkty.map(p => el('li', {}, ...p)));

// Zapytanie do GUI i to samo przez API. Cudzysłowy w wersji curl znikają, bo inaczej każda powłoka
// chciałaby innego ich zapisu; dla tych pól wynik jest ten sam. Ukośnik (np. 10.20.0.0/16) bez cudzysłowu
// zaczyna w SIEM-ie wyrażenie regularne, więc dostaje przed siebie znak „\”.
function polecenia(q) {
  const pole = tekst => { const c = el('code', {}, tekst); return el('div', { className: 'polecenie' }, c, el('div', {}, el('button', { type: 'button', className: 'glowny', onclick: () => otworzSiem(q) }, stan.siem.gui ? 'Otwórz SIEM' : 'Szukaj w SIEM-ie'), el('button', { type: 'button', onclick: () => kopiuj(tekst, c) }, 'Kopiuj'))); };
  return [pole(q)];
}
function zTerminala(q) {
  const konto = stan.siem.konto, adres = `${stan.siem.adres || `http://${location.hostname}:9200`}/${konto}-${stan.siem.wzorce ? 'windows' : 'siem'}/_search?size=10&pretty&sort=@timestamp:desc&filter_path=hits.hits._source.message,hits.hits._source.user`;
  const pole = tekst => { const c = el('code', {}, tekst); return el('div', { className: 'polecenie' }, c, el('button', { type: 'button', onclick: () => kopiuj(tekst, c) }, 'Kopiuj')); };
  return el('details', {}, el('summary', {}, 'Zapytania z terminala'), el('p', {}, `Konto ${konto}, indeks ${stan.siem.indeks}.`), pole(`curl -u ${konto} -G "${adres}" --data-urlencode "q=${q.replaceAll('"', '').replaceAll('/', '\\/')}"`), el('p', {}, 'Zapyta o hasło, to samo co do gry. W PowerShellu wpisz curl.exe zamiast curl.'));
}
async function kopiuj(tekst, wezel) {
  try { await navigator.clipboard.writeText(tekst); dymek('Skopiowane.'); }
  catch { getSelection().selectAllChildren(wezel); dymek('Zaznaczone. Skopiuj skrótem Ctrl+C.'); }
}

// Numer kroku trzymamy przy sesji gry: odświeżenie strony nie cofa ćwiczenia, a nowe zaczyna od zera.
const kluczKroku = g => `lo-krok-${g.start}`;
let narysowany = '';
function przewodnik(g) {
  const p = $('#przewodnik'), uczy = g.poziom === 'samouczek';
  p.hidden = !uczy && !g.krok; $('#gra').classList.toggle('uczy', uczy || !!g.krok);
  if (g.krok) return prowadzenie(p, g);
  if (!uczy) { wskaz(null); narysowany = ''; return; }
  let n = Number(sessionStorage.getItem(kluczKroku(g)) || 0);
  while (n < KROKI.length - 1 && KROKI[n].gotowe?.(g)) n++;
  sessionStorage.setItem(kluczKroku(g), n);
  const k = KROKI[n], gotowe = k.gotowe ? k.gotowe(g) : null;
  const odcisk = JSON.stringify([g.start, n, gotowe, !!g.linia, g.sprawa, g.playbooki.length]);
  if (odcisk === narysowany) return;
  narysowany = odcisk;
  const dalej = () => { sessionStorage.setItem(kluczKroku(g), n + 1); przewodnik(stan.gra); };
  p.replaceChildren(el('h2', {}, 'Samouczek'), el('p', {}, 'Bez zegara i bez oceny. Prawdziwe narzędzia, próbny alarm.'), el('ol', {}, ...KROKI.map((x, i) => el('li', { className: i < n ? 'bylo' : i === n ? 'teraz' : '' }, el('h3', {}, x.tytul),
    i === n && el('div', { className: 'tresc' }, ...x.tresc(g).filter(Boolean).map(t => (typeof t === 'string' ? el('p', {}, t) : t)),
      gotowe === null && el('button', { className: 'glowny', onclick: x.przycisk ? () => ruch({ op: 'koniec' }) : dalej }, x.przycisk || 'Dalej'))))));
  wskaz(k.cel);
}
function wskaz(cel, przewin = true) {
  document.querySelectorAll('.wskaz').forEach(e => e.classList.remove('wskaz'));
  if (cel) { $(cel).classList.add('wskaz'); if (przewin && innerWidth > 860) requestAnimationFrame(() => $(cel).scrollIntoView({ block: 'nearest' })); }
}

// ── PROWADZENIE w grze na poziomie podstawowym: to samo miejsce i wygląd co samouczek ──
// Treść i kolejność przychodzą z serwera (scenariusze/*-prowadzenie.godzina.js), tu jest tylko ekran.
const POLA = { siem: '#s-ustalenia', telefon: '#s-decyzje', soar: '#s-dzialaj' };
const kiedyLog = t => { const d = new Date(stan.gra.start + t * 60000), dzis = d.toDateString() === new Date().toDateString(); return d.toLocaleString('pl-PL', { ...(dzis ? {} : { day: '2-digit', month: '2-digit' }), hour: '2-digit', minute: '2-digit' }); };
let ostatniKrok = '';
function tikWskazowki() {
  const l = stan?.gra?.krok?.laduje, e = $('#przewodnik .laduje');
  if (!l || !e) return;
  const t = (performance.now() - zegarOd) / 60000, z = l.do - t;
  e.querySelector('progress').value = Math.min(1, Math.max(0, (t - l.od) / (l.do - l.od)));
  e.querySelector('span').textContent = z > 0 ? `jeszcze ${minSek(z)}` : 'już jest…';
  if (z <= 0 && !l.pytano) { l.pytano = true; odswiez(); }
}
function prowadzenie(p, g) {
  const k = g.krok, odcisk = JSON.stringify([g.start, k, !!g.linia, g.sprawa]);
  if (odcisk === narysowany) return;
  narysowany = odcisk;
  const nowy = ostatniKrok !== `${g.start}${k.id}`, zrobioneOtwarte = !!p.querySelector('.zrobione-kroki')?.open;
  ostatniKrok = `${g.start}${k.id}`;
  const akcja = a => {
    if (!a) return null;
    const { nazwa, zrobione, ...op } = a, zajety = op.op === 'decyzja' && !!g.linia;
    if (['przygotuj', 'uruchom'].includes(op.op)) op.id = k.id;
    return el('button', { className: 'glowny', disabled: zrobione || zajety, onclick: () => ruch(op) }, zrobione ? (op.op === 'uruchom' ? 'Uruchamiam w SOAR-ze…' : 'Cele są zaznaczone') : zajety ? 'Telefon zajęty, zaraz się zwolni' : nazwa);
  };
  const wsk = w => el('li', {}, el('p', {}, w.tekst), ...(w.zapytanie ? polecenia(w.zapytanie) : []), w.soar && w.akcja && akcja(w.akcja), w.soar && el('button', { type: 'button', onclick: () => otworzSoar('tasks') }, 'Otwórz zadania w SOAR-ze'), w.soar && rysunekSoar(w.soar.zadanie),
    w.logi.length > 0 && el('ul', { className: 'wiersze' }, ...w.logi.map(l => el('li', {}, el('b', {}, kiedyLog(l.t)), ' ', l.tekst))), !w.soar && akcja(w.akcja));
  const zostalo = k.id ? k.ile - k.wskazowki.length : 0;
  const procent = x => `${Math.round(x * 100)}%`;
  // Pasek zamiast przycisku: wskazówka już jedzie, a gracz widzi, ile ma czasu na własne szukanie.
  const przycisk = !k.id || !zostalo ? null : k.laduje ? el('div', { className: 'laduje' }, el('div', {}, el('b', {}, 'Wskazówka się ładuje'), el('span', {})), el('progress', { max: 1, value: 0, 'aria-label': 'Wskazówka się ładuje' }), el('p', {}, 'Szukaj dalej. Jeśli zdążysz wcześniej, ta wskazówka nic nie kosztuje.')) : el('button', { className: k.wskazowki.length ? '' : 'glowny', onclick: () => ruch({ op: 'wskazowka', id: k.id }) }, zostalo === 1 ? 'Pokaż gotowe rozwiązanie' : k.wskazowki.length ? 'Pokaż dokładniej' : 'Jak to zrobić?');
  p.replaceChildren(...[el('p', { className: 'ktory' }, `Krok ${k.zrobione.length + (k.id ? 1 : 0)}`),
    el('h2', {}, k.id ? k.tytul : k.wszystko ? 'Zrobione wszystko, co trzeba' : 'Chwila oddechu'),
    el('p', { className: 'po-co' }, k.id ? k.po_co : k.wszystko ? 'Popatrz jeszcze chwilę, czy nikt nie próbuje wrócić. Jeśli jest spokój, kliknij „Zakończ fazę ostrą" i zobacz, co naprawdę się stało.' : 'Na teraz nie ma nic pilnego. Kolejny krok pojawi się tu sam.'),
    k.id && el('ol', { className: 'wskazowki', 'aria-live': 'polite' }, ...k.wskazowki.map(wsk)),
    k.id && el('p', { className: 'cena' }, k.po_nastepnej === null ? `Punkty za ten krok: ${procent(k.zostaje)}.` : `Punkty za ten krok: ${procent(k.zostaje)}. Po następnej wskazówce: ${procent(k.po_nastepnej)}.${k.czas_nastepnej && !k.laduje ? ` Poczekasz na nią ${Math.round(k.czas_nastepnej * 60)} s.` : ''}`),
    przycisk, k.mozna_pominac && el('button', { className: 'link', onclick: () => ruch({ op: 'pomin', id: k.id }) }, 'Zostaw to na później'),
    k.zrobione.length > 0 && el('details', { className: 'zrobione-kroki', open: zrobioneOtwarte }, el('summary', {}, 'Co już zrobione'), el('ul', {}, ...k.zrobione.map(t => el('li', {}, t))))].filter(Boolean));
  tikWskazowki();
  wskaz(k.id ? POLA[k.pole] : null, nowy);
  if (nowy) p.scrollTop = 0; else p.querySelector('.wskazowki > li:last-child')?.scrollIntoView({ block: 'nearest' });
  if (nowy && k.pole === 'siem') otworzPytanie(k.id);
}
