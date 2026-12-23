// Panel prowadzącego: zatwierdza rejestracje i pokazuje, kto gra. Kont nie zakłada sam (rejestr.js).
const $ = s => document.querySelector(s);
const el = (tag, cechy, ...dzieci) => { const e = Object.assign(document.createElement(tag), cechy); e.append(...dzieci); return e; };
let odcisk = '';
async function api(metoda, sciezka, dane) {
  const r = await fetch(`api/${sciezka}`, { method: metoda, headers: dane ? { 'content-type': 'application/json' } : {}, body: dane && JSON.stringify(dane) });
  const j = await r.json().catch(() => ({ blad: 'Serwer gry nie odpowiada.' }));
  if (!r.ok) throw Object.assign(new Error(j.blad), { kod: r.status });
  return j;
}
const STANY = { zakladam: 'Zakładam konto, zwykle 1–2 minuty', blad: 'Nie udało się. Szczegóły na maszynie: journalctl -u lo-gra-konta' };
const ruch = async (co, nicki, wiecej = {}) => { try { rysuj(await api('POST', `admin/${co}`, { nicki, ...wiecej })); } catch (e) { $('#info').textContent = e.message; } };
function rysuj(s) {
  $('#tresc').hidden = $('#wyloguj').hidden = false; $('#info').textContent = '';
  const o = JSON.stringify(s); if (o === odcisk) return; odcisk = o;
  const czekaja = s.zgloszenia.filter(z => z.stan === 'czeka').map(z => z.nick);
  $('#wszyscy').hidden = czekaja.length < 2; $('#wszyscy').onclick = () => ruch('zatwierdz', czekaja);
  $('#zgloszenia').replaceChildren(...s.zgloszenia.map(z => el('div', { className: 'wiersz' }, el('b', {}, z.nick),
    el('span', {}, STANY[z.stan] || `Zgłoszenie z ${new Date(z.kiedy).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })}`),
    ...(z.stan === 'zakladam' ? [] : [el('button', { className: 'glowny', onclick: () => ruch('zatwierdz', [z.nick]) }, z.stan === 'blad' ? 'Spróbuj ponownie' : 'Zatwierdź'), el('button', { onclick: () => ruch('odrzuc', [z.nick]) }, 'Odrzuć')]))));
  if (!s.zgloszenia.length) $('#zgloszenia').append(el('p', {}, 'Nikt nie czeka. Nowe zgłoszenia pojawią się tu same.'));
  $('#gracze').replaceChildren(...s.gracze.map(g => el('div', { className: 'wiersz' }, el('b', {}, g.nick), el('span', {}, !g.gra ? 'Jeszcze nie grał(a)' : g.gra.poziom === 'samouczek' ? (g.gra.koniec ? 'Po samouczku' : 'W samouczku') : g.gra.koniec ? `Poziom ${g.gra.poziom}, wynik ${g.gra.wynik}` : `Gra, poziom ${g.gra.poziom}, minuta ${g.gra.t} z 60`),
    el('span', {}, `Zostało gier: podstawowy ${g.zostalo.podstawowy}, zaawansowany ${g.zostalo.zaawansowany}`),
    ...[['podstawowy', '+1 podstawowy'], ['zaawansowany', '+1 zaawansowany']].map(([poziom, nazwa]) => el('button', { onclick: () => ruch('gra', [g.nick], { poziom }) }, nazwa)))));
  if (!s.gracze.length) $('#gracze').append(el('p', {}, 'Nie ma jeszcze żadnego gracza.'));
}
async function odswiez() {
  try { rysuj(await api('GET', 'admin')); }
  catch (e) {
    if (e.kod !== 401) { $('#info').textContent = e.message; return; }
    $('#tresc').hidden = $('#wyloguj').hidden = true; odcisk = '';
    $('#info').replaceChildren('Najpierw ', el('a', { href: './' }, 'zaloguj się'), ' kontem prowadzącego.');
  }
}
$('#wyloguj').onclick = async () => { await api('POST', 'logout'); location.href = './'; };
setInterval(() => { if (!document.hidden) odswiez(); }, 3000);
odswiez();
