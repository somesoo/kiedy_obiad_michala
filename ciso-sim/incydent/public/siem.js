// ── Okno SIEM-u: wyszukiwarka po prawdziwym indeksie gracza ──
// Osobna strona, bo otwiera się w karcie obok gry. Zapytanie z gry przychodzi w adresie po „#" i rusza samo.
const $ = s => document.querySelector(s);
const el = (tag, cechy = {}, ...dzieci) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(cechy)) k in e ? (e[k] = v) : e.setAttribute(k, v); e.append(...dzieci.filter(d => d !== null && d !== undefined && d !== false)); return e; };
const splaszcz = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? splaszcz(v, `${p}${k}.`) : [[p + k, v]]));
const UKRYTE = new Set(['event.id', 'organization.id', 'ecs.version']);   // technika gry, nie ślad
const czas = t => new Date(t).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

const ZRODLA = [[null, 'Wszystkie logi'], ['windows', 'Windows'], ['edr', 'EDR'], ['zapora', 'Zapora i VPN'], ['poczta', 'Poczta'], ['alerty', 'Alerty']];
let zrodlo = null, wzorce = null, numer = 0, znane = new Set(), nowych = 0;
const przyciski = new Map();
// Na podstawowym to filtry jednego indeksu, na zaawansowanym osobne indeksy: „wszystkich logów" wtedy nie ma.
function rysujZrodla(siem) {
  wzorce = siem.wzorce; document.body.classList.toggle('wzorce', !!wzorce);
  for (const [id, nazwa] of wzorce ? wzorce.map(w => [w, `${siem.przedrostek}-${w}*`]) : ZRODLA) przyciski.set(id, el('button', { type: 'button', onclick: () => { zrodlo = id; if (wzorce) sessionStorage.setItem('lo-wzorzec', id); szukaj(); } }, nazwa, el('span', {})));
  if (wzorce) { const w = sessionStorage.getItem('lo-wzorzec'); zrodlo = wzorce.includes(w) ? w : null; }
  $('#zrodla').replaceChildren(...przyciski.values());
}
function liczniki(z) {
  for (const [id, b] of przyciski) {
    b.setAttribute('aria-pressed', String(id === zrodlo));
    if (z) b.lastChild.textContent = id === 'alerty' ? '' : ` ${(id ? z[id] || 0 : Object.values(z).reduce((a, x) => a + x, 0)).toLocaleString('pl-PL')}`;
  }
}
// `cicho`: odświeżenie na żywo. Dokłada nowe wiersze na górę i nie rusza reszty, żeby nie zwijać tego, co ktoś czyta.
async function szukaj({ cicho = false } = {}) {
  const brak = !!wzorce && !zrodlo;
  $('#wybierz').hidden = !brak; $('table').hidden = brak;
  if (brak) { liczniki(null); return; }
  const n = cicho ? numer : ++numer, q = ostatnie = cicho ? ostatnie : $('#q').value.trim();
  if (!cicho) { $('#blad').textContent = ''; $('#ile').textContent = 'Szukam…'; nowych = 0; liczniki(null); }
  try {
    const r = await fetch('api/siem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ q, minuty: Number($('#minuty').value), zrodlo }) });
    const j = await r.json();
    if (n !== numer) return;   // w międzyczasie ruszyło nowsze zapytanie
    // Nowa gra na innym poziomie: ta karta pokazuje źródła z poprzedniej.
    if (r.status === 409 || (r.ok && j.indeksy !== !!wzorce)) return location.reload();
    if (!r.ok) throw new Error(r.status === 401 ? 'Zaloguj się w grze i spróbuj jeszcze raz.' : j.blad);
    $('#blad').textContent = '';
    $('#ile').textContent = `Znaleziono: ${j.ile.toLocaleString('pl-PL')}${j.ile > j.wiersze.length ? `, widać ${j.wiersze.length} najnowszych` : ''}`;
    $('#pusto').hidden = j.wiersze.length > 0; liczniki(j.zrodla);
    if (!cicho) { znane = new Set(j.wiersze.map(d => d.event.id)); $('#w').replaceChildren(...j.wiersze.map(wiersz)); }
    else {
      const swieze = j.wiersze.filter(d => !znane.has(d.event.id));
      // Nowa gra w tej samej karcie: stare wiersze są już z innego świata.
      if (swieze.length && swieze.length === j.wiersze.length && znane.size) return szukaj();
      for (const d of [...swieze].reverse()) {
        znane.add(d.event.id); const tr = wiersz(d); tr.classList.add('nowy');
        // Wpisy przychodzą paczkami i nie zawsze po kolei, więc każdy trafia na miejsce według czasu.
        const przed = [...$('#w').children].find(x => x.dataset.t && x.dataset.t <= d['@timestamp']);
        przed ? przed.before(tr) : $('#w').append(tr);
      }
      nowych += swieze.length;
    }
    $('#nowe').textContent = nowych ? `+${nowych}` : '';
  } catch (e) { if (n === numer) { if (!cicho) { $('#ile').textContent = ''; $('#w').replaceChildren(); } $('#blad').textContent = e instanceof TypeError ? 'Serwer gry nie odpowiada.' : e.message; } }
}
let ostatnie = '', pyta = false, gotowe = false;   // `gotowe`: wiadomo już, jakie są źródła
setInterval(async () => { if (!gotowe || pyta || document.hidden || !$('#zywo').checked || $('#blad').textContent.startsWith('SIEM nie rozumie')) return; pyta = true; await szukaj({ cicho: true }); pyta = false; }, 3000);
function wiersz(d) {
  const skad = [d.source?.domain ? `${d.source.domain} (${d.source.ip})` : d.source?.ip, d.destination?.ip].filter(Boolean), b = el('button', { type: 'button', className: 'link', title: 'Pokaż wszystkie pola' }, czas(d['@timestamp']));
  b.setAttribute('aria-expanded', 'false');
  const tr = el('tr', {}, el('td', {}, b), el('td', {}, d.host?.name || ''), el('td', {}, d.user?.name || ''), el('td', {}, d.destination?.ip ? `${skad.length > 1 ? skad[0] : ''} → ${d.destination.ip}` : skad[0] || ''), el('td', {}, `${d.rule?.name ? `${d.rule.name}. ` : ''}${d.message || ''}`));
  tr.dataset.t = d['@timestamp'];
  let pola = null;
  const przelacz = () => {
    if (pola) { pola.remove(); pola = null; } else { pola = szczegoly(d); tr.after(pola); }
    b.setAttribute('aria-expanded', String(!!pola)); tr.classList.toggle('otwarty', !!pola);
  };
  tr.onclick = () => { if (!String(getSelection())) przelacz(); };   // zaznaczanie tekstu nie zwija wiersza
  return tr;
}
const szczegoly = d => el('tr', { className: 'wszystkie-pola' }, el('td', { colSpan: 5 }, el('dl', {}, ...splaszcz(d).filter(([k]) => !UKRYTE.has(k) && k !== '@timestamp' && k !== 'message').flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, el('span', {}, String(v)),
  el('button', { type: 'button', className: 'link', onclick: e => { e.stopPropagation(); dodaj(`${k}:"${String(v).replace(/["\\]/g, '\\$&')}"`); } }, 'dodaj do zapytania'))]))));

const dodaj = w => { const q = $('#q').value.trim(); $('#q').value = `${q ? `${q} AND ` : ''}${w}`; ruszaj(); };
// Zapytanie zostaje w adresie, więc „wstecz" wraca do poprzedniego.
function ruszaj() { const h = `#${encodeURIComponent($('#q').value.trim())}`; if (h === (location.hash || '#')) szukaj(); else location.hash = h; }
function zAdresu() { try { $('#q').value = decodeURIComponent(location.hash.slice(1)); } catch { /* ręcznie zepsuty adres */ } szukaj(); }
$('#f').onsubmit = e => { e.preventDefault(); ruszaj(); };
$('#minuty').onchange = () => szukaj();
addEventListener('hashchange', zAdresu);
fetch('api/stan').then(async r => {
  if (!r.ok) throw new Error(r.status === 401 ? 'Zaloguj się w grze i odśwież tę stronę.' : 'Serwer gry nie odpowiada. Odśwież stronę.');
  const s = await r.json();
  rysujZrodla(s.siem);
  const kup = async i => {
    const r = await fetch('api/ruch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'zapytanie', id: String(i) }) }).catch(() => null), j = await r?.json().catch(() => null);
    if (!r?.ok) { $('#blad').textContent = j?.blad || 'Serwer gry nie odpowiada.'; return null; }
    return j.zapytanie;
  };
  wlozSciage('siem', 'Ściąga: SIEM', sciagaSiem(s.scenariusz.sciaga, { kup, wzorce: wzorce && wzorce.map(w => `${s.siem.przedrostek}-${w}*`), szukaj: q => { $('#q').value = q; ruszaj(); }, dodaj }));
  wlozProcedure();
  gotowe = true; zAdresu();
  if (wzorce) {
    const zadzwon = async () => { const r = await fetch('api/telefon').catch(() => null); if (r?.ok) pokazTelefon((await r.json()).telefon, odpowiedz); };
    const odpowiedz = async op => { const r = await fetch('api/ruch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(op) }).catch(() => null); if (!r?.ok) $('#blad').textContent = (await r?.json().catch(() => null))?.blad || 'Serwer gry nie odpowiada.'; await zadzwon(); };
    coTrzySekundy(zadzwon);
  }
}).catch(e => { $('#blad').textContent = e instanceof TypeError ? 'Serwer gry nie odpowiada. Odśwież stronę.' : e.message; });
