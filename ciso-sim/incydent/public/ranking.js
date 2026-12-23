// Ranking na ekran w sali: sam się odświeża, nie wymaga klikania ani logowania.
const $ = s => document.querySelector(s);
const el = (tag, cechy, ...dzieci) => { const e = Object.assign(document.createElement(tag), cechy); e.append(...dzieci); return e; };
$('#adres').textContent = location.host + location.pathname.replace(/ranking$/, '');
// Z podsumowania gry wchodzi się tu z nazwą gracza po „#": wtedy jest powrót, własny wiersz i cała lista do przewijania.
let ja = ''; try { ja = decodeURIComponent(location.hash.slice(1)); } catch { /* zepsuty adres: zwykły ranking */ }
document.body.classList.toggle('gracza', !!ja); $('#wroc').hidden = !ja; $('#zagraj').hidden = !!ja;
let stan = null, od = 0;
const minSek = m => { const s = Math.max(0, Math.ceil(m * 60)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const proby = n => (n === 1 ? '1 podejście' : `${n} ${n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'podejścia' : 'podejść'}`);

// Każdy dyżurujący to zapalone okno szpitala z czasem, który mu został.
function dyzur() {
  const d = stan.dyzur, minelo = (performance.now() - od) / 60000;
  $('#dyzur').replaceChildren(...(d.length ? d.map(g => el('li', { className: 'pokoj' }, el('div', { className: 'okno' }, el('strong', {}, minSek(g.limit - g.zegar - minelo))), el('div', { className: 'podpis' }, el('span', { className: 'nazwa' }, g.nick), el('small', {}, g.poziom.toLowerCase()))))
    : [el('li', { className: 'pokoj uwaga pusty' }, el('div', { className: 'okno' }, 'Nikt teraz nie dyżuruje'))]));
}
function tablice() {
  const zapelnione = stan.poziomy.filter(p => p.lista.length);
  $('#tablice').replaceChildren(...(zapelnione.length ? zapelnione : [null]).map(p => p === null ? el('section', { className: 'pusto' }, el('h2', {}, 'Jeszcze nikt nie skończył dyżuru'), el('p', {}, 'Pierwszy wynik pojawi się tutaj.'))
    : el('section', {}, el('h2', {}, `Poziom ${p.nazwa.toLowerCase()}`), el('ol', {}, ...p.lista.map(w => el('li', { className: `${w.miejsce === 1 ? 'pierwszy' : ''}${w.nick === ja ? ' ja' : ''}` },
      el('span', { className: 'miejsce' }, String(w.miejsce)),
      el('div', { className: 'kto' }, el('b', {}, w.nick), w.nick === ja ? el('span', { className: 'nowe' }, 'to Ty') : '', stan.teraz - w.kiedy < 3 * 60e3 ? el('span', { className: 'nowe' }, 'przed chwilą') : '', el('small', {}, w.proby === 1 ? 'pierwsze podejście' : `${proby(w.proby)}, pierwsze: ${w.pierwszy ?? 'przerwane'}`, w.gotowce === null ? '' : ` · gotowe rozwiązania: ${w.gotowce}`)),
      el('strong', {}, String(w.najlepszy))))), el('p', { className: 'reszta' }))));
  // Na ścianie nikt nie przewija: pokazujemy tylu, ilu się mieści, a resztę liczbą.
  if (!ja && matchMedia('(min-width: 900px)').matches) for (const s of document.querySelectorAll('#tablice section:not(.pusto)')) {
    const ol = s.querySelector('ol'), r = s.querySelector('.reszta'); let n = 0;
    while (ol.scrollHeight > ol.clientHeight + 1 && ol.children.length > 1) { ol.lastElementChild.remove(); n++; r.textContent = `i jeszcze ${n}`; }
  }
}
async function odswiez() {
  try { const r = await fetch('api/ranking'); if (!r.ok) throw 0; stan = await r.json(); od = performance.now(); $('#brak').hidden = true; dyzur(); tablice(); }
  catch { $('#brak').hidden = false; }
}
setInterval(odswiez, 5000); setInterval(() => stan?.dyzur.length && dyzur(), 1000);
addEventListener('resize', () => stan && tablice());
odswiez();
