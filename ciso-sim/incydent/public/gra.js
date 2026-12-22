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

async function api(metoda, sciezka, dane) {
  const r = await fetch(`api/${sciezka}`, { method: metoda, headers: dane ? { 'content-type': 'application/json' } : {}, body: dane && JSON.stringify(dane) });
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
  for (const id of ['logowanie', 'poczekalnia', 'gra', 'wynik']) $(`#${id}`).hidden = id !== nazwa;
  scrollTo(0, 0);
  return true;
}
// Godzina z fabuły: start to 23:47.
const godzina = t => { const m = (23 * 60 + 47 + Math.floor(t)) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const ileMin = m => (m < 1 ? 'pół minuty' : `ok. ${String(m).replace('.', ',')} min`);

async function ruch(dane) {
  try { const r = await api('POST', 'ruch', dane); if (r.tekst && !['podpowiedz', 'koniec'].includes(dane.op)) dymek(r.tekst); przyjmij(r.stan); return r; }
  catch (e) { dymek(e.message); return null; }
}

function poczekalnia(s) {
  pokaz('poczekalnia');
  $('#poziomy').replaceChildren(el('section', { className: 'poziom nauka' }, el('h2', {}, 'Pierwszy raz? Samouczek'), el('p', {}, 'Próbny alarm na prawdziwych narzędziach: jeden telefon, jedno zapytanie w SIEM-ie, jeden playbook w SOAR-ze. Bez zegara i bez oceny.'),
    el('button', { onclick: () => zacznij('samouczek') }, 'Przećwicz narzędzia')), ...s.scenariusz.poziomy.map(p => el('section', { className: 'poziom' }, el('h2', {}, p.nazwa), el('p', {}, p.opis),
    el('button', { className: 'glowny', onclick: () => zacznij(p.id) }, 'Zacznij dyżur'))));
}
async function zacznij(poziom) {
  if (stan.gra && stan.gra.poziom !== 'samouczek' && !await zapytaj('Nowa gra czyści Twoje logi w SIEM-ie i zamyka poprzednią sprawę w SOAR-ze. Zacząć?')) return;
  const p = document.querySelectorAll('#poziomy button'); p.forEach(b => { b.disabled = true; b.textContent = 'Przygotowuję szpital…'; });
  try { nowa = false; pytania = null; przyjmij(await api('POST', 'start', { poziom })); }
  catch (e) { $('#poczekalnia .blad').textContent = e.message; poczekalnia(stan); }
}

let pytania = null, nowa = false;
// Formularze pytań powstają raz: odświeżanie co kilka sekund nie może skasować tego, co ktoś wpisuje.
function ustalenia(lista) {
  if (!pytania) {
    pytania = new Map(lista.map(u => {
      const pole = el('input', { id: `u-${u.id}`, maxLength: 200, autocomplete: 'off', spellcheck: false });
      const pomoc = el('button', { type: 'button', className: 'pomoc', onclick: () => ruch({ op: 'podpowiedz', id: u.id }) });
      const form = el('form', { onsubmit: async e => { e.preventDefault(); if (!pole.value.trim()) return; const r = await ruch({ op: 'ustalenie', id: u.id, odpowiedz: pole.value }); if (r && !r.zgadza) pole.select(); } }, pole, el('button', {}, 'Sprawdź'));
      const ok = el('p', { className: 'ok', hidden: true });
      return [u.id, { li: el('li', {}, el('label', { htmlFor: pole.id }, u.pytanie), form, pomoc, ok), pole, form, pomoc, ok }];
    }));
    $('#ustalenia').replaceChildren(...[...pytania.values()].map(x => x.li));
  }
  for (const u of lista) {
    const x = pytania.get(u.id);
    x.form.hidden = x.pomoc.hidden = u.ustalone; x.ok.hidden = !u.ustalone;
    if (u.ustalone) x.ok.textContent = `Ustalone: ${u.odpowiedz}`;
    x.pomoc.disabled = u.cena === null || !!stan.gra.linia;
    x.pomoc.textContent = u.cena === null ? 'Więcej podpowiedzi nie ma' : `Zapytaj starszego analityka (${ileMin(u.cena)})`;
  }
}

const STANY = { 'działa': '', zaszyfrowany: 'zle' };
const SVG = 'http://www.w3.org/2000/svg';
const pokoje = uslugi => uslugi.map(u => {
  const svg = document.createElementNS(SVG, 'svg'), use = document.createElementNS(SVG, 'use');
  svg.setAttribute('viewBox', '0 0 96 60'); svg.setAttribute('aria-hidden', 'true'); use.setAttribute('href', `#p-${u.host}`); svg.append(use);
  return el('li', { className: `pokoj ${STANY[u.stan] ?? 'uwaga'}` }, el('div', { className: 'okno' }, svg), el('div', { className: 'podpis' }, el('span', { className: 'nazwa' }, u.nazwa), el('small', {}, u.host), el('span', { className: 'stan' }, u.stan)));
});

let odcisk = '';
function gra(s) {
  const g = s.gra;
  const uczy = g.poziom === 'samouczek';
  if (pokaz('gra')) {
    odcisk = '';
    $('#narzedzia').replaceChildren(
      el('div', {}, el('a', { href: '/base/', target: '_blank', rel: 'noopener' }, 'Otwórz SOAR'), el('span', {}, s.soar.login)),
      el('div', {}, el('b', {}, 'SIEM'), el('span', {}, `konto ${s.siem.konto}, indeks ${s.siem.indeks}`)));
    $('#poziom').textContent = uczy ? 'Ćwiczenie' : `Poziom: ${s.scenariusz.poziomy.find(p => p.id === g.poziom).nazwa.toLowerCase()}`;
    $('#koniec').textContent = uczy ? 'Przerwij samouczek' : 'Zakończ fazę ostrą';
    $('#siem-pomoc').hidden = uczy;
    $('#siem-pomoc div').replaceChildren(el('p', {}, 'Przykład: kto logował się na serwer plików. Zmień zapytanie na swoje.'), ...polecenia('host.name:"ZAL-FS01" AND event.code:"4624"'));
  }
  zegarOd = performance.now() - g.t * 60000; tik();
  $('#opoznienie').hidden = !g.opoznienie.length;
  $('#opoznienie').textContent = g.opoznienie.length ? `${g.opoznienie.map(k => k.toUpperCase()).join(' i ')} chwilowo nie odpowiada. Nic nie zginie: dane dojdą, gdy wróci.` : '';
  $('#linia').textContent = g.linia ? `Telefon zajęty: ${g.linia.co}` : '';
  ustalenia(g.ustalenia);
  przewodnik(g);
  // Reszta przerysowuje się tylko przy zmianie, żeby nie gubić fokusu i zaznaczenia.
  const nowy = JSON.stringify([g.uslugi, g.wiadomosci.length, g.playbooki.length, g.decyzje]);
  if (nowy === odcisk) return;
  odcisk = nowy;
  $('#uslugi').replaceChildren(...pokoje(g.uslugi));
  const wpisy = [...g.wiadomosci, ...g.playbooki.map(p => ({ t: p.t, od: `SOAR: ${p.nazwa}`, tekst: p.tekst, rodzaj: 'soar' }))].map((w, i) => ({ ...w, i })).sort((a, b) => b.t - a.t || b.i - a.i);
  $('#wiadomosci').replaceChildren(...wpisy.map(w => el('li', { className: w.rodzaj }, el('span', { className: 'kolko', 'aria-hidden': 'true' }, w.od[0]), el('div', { className: 'kto' }, el('b', {}, w.od), el('span', {}, uczy ? '' : godzina(w.t))), el('div', {}, w.tekst))));
  const fokus = document.activeElement?.dataset?.id;
  $('#decyzje').replaceChildren(...g.decyzje.map(d => {
    if (d.t !== null) return el('li', { className: 'zrobione' }, el('b', {}, d.nazwa), el('p', {}, uczy ? 'Zrobione' : `Zrobione o ${godzina(d.t)}`));
    const b = el('button', { disabled: !!d.powod, onclick: async () => { if (d.id === 'wylacz' && !await zapytaj('To zatrzyma HIS, laboratorium i logowanie w całym szpitalu. Włączenie potrwa godziny. Wyłączyć?')) return; ruch({ op: 'decyzja', id: d.id }); } }, d.nazwa);
    b.dataset.id = d.id;
    return el('li', {}, el('div', { className: 'gora' }, b, el('span', { className: 'ile' }, `${d.min} min`)), el('p', {}, d.powod && !d.powod.startsWith('trwa') ? `${d.opis} Teraz niedostępne: ${d.powod}.` : d.opis));
  }));
  if (fokus) document.querySelector(`[data-id="${CSS.escape(fokus)}"]`)?.focus();
}
function tik() {
  if (widok !== 'gra' || !stan?.gra) return;
  if (stan.gra.poziom === 'samouczek') { $('#zegar').textContent = '23:47'; $('#zostalo').textContent = 'zegar stoi'; $('#godzina i').style.width = 0; return; }
  const t = Math.min((performance.now() - zegarOd) / 60000, stan.gra.limit), z = Math.max(0, stan.gra.limit - t);
  $('#zegar').textContent = godzina(t);
  $('#godzina i').style.width = `${100 * t / stan.gra.limit}%`;
  $('#zostalo').textContent = `zostało ${Math.floor(z)}:${String(Math.floor((z % 1) * 60)).padStart(2, '0')}`;
}
setInterval(tik, 1000);

function wynik(s) {
  if (!pokaz('wynik')) return;
  const k = s.gra.koniec;
  const ocena = z => (z.czesc === null ? ['', 'nie dotyczy'] : z.czesc >= 0.95 ? ['tak', 'udało się'] : z.czesc > 0.05 ? ['czesc', 'częściowo'] : ['nie', 'nie udało się']);
  $('#wynik').replaceChildren(
    el('div', { className: 'gorawyniku' }, el('div', { className: 'punkty' }, String(k.wynik), el('small', {}, ' / 100')),
      el('div', {}, el('p', { className: 'firma' }, k.powod === 'czas' ? 'Koniec godziny' : `Faza ostra zamknięta o ${godzina(k.t)}`), el('h1', {}, k.wynik >= 80 ? 'Szpital działa' : k.wynik >= 50 ? 'Udało się, ale nie bez strat' : 'Ciężka noc')),
      el('dl', {}, ...Object.entries(k.skutki).flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)]))),
    el('section', { className: 'szpital', 'aria-label': 'Szpital na koniec' }, el('ul', { className: 'budynek' }, ...pokoje(s.gra.uslugi))),
    el('div', { className: 'dwie' },
      el('section', {}, el('h2', {}, 'Co zadecydowało'), el('ul', { className: 'zasady' }, ...k.zasady.filter(z => z.czesc !== null).map(z => { const [kl, tx] = ocena(z); return el('li', { className: kl }, el('span', { className: 'ocena' }, tx), el('div', {}, el('b', {}, z.tytul), el('p', {}, z.dlaczego))); }))),
      el('section', {}, el('h2', {}, 'Co naprawdę się stało'), el('ol', { className: 'prawda' }, ...k.debrief.prawda.map(x => el('li', {}, x))),
        el('h2', {}, 'Do rozmowy w zespole'), el('ul', { className: 'pytania' }, ...k.debrief.pytania.map(x => el('li', {}, x))),
        el('button', { className: 'glowny', onclick: () => { nowa = true; przyjmij(stan); } }, 'Zagraj jeszcze raz'))));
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
$('#f-login').onsubmit = async e => {
  e.preventDefault();
  const f = e.target, b = f.querySelector('.blad'); b.textContent = '';
  try { await api('POST', 'login', { nick: f.nick.value, haslo: f.haslo.value }); f.reset(); await odswiez(); } catch (x) { b.textContent = x.message; }
};
$('#koniec').onclick = async () => { if (stan.gra.poziom === 'samouczek') ruch({ op: 'koniec' }); else if (await zapytaj('Po zakończeniu nic już nie zrobisz, a jeśli napastnik ma jeszcze wejście, dokończy swoje. Kończysz?')) ruch({ op: 'koniec' }); };
setInterval(() => { if (widok === 'gra' && !document.hidden) odswiez(); }, 3000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && widok === 'gra') odswiez(); });
odswiez();
