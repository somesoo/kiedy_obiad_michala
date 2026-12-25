// ── DZWONI TELEFON: pasek na górze ekranu gry i okna SIEM-u ──
// Nie może się dać przeoczyć, także bez dźwięku: gracz patrzy w wyniki SIEM-u albo siedzi w innej karcie. Dlatego oprócz
// paska pulsuje ramka wokół całego ekranu, a tytuł i ikona karty migają co sekundę. `ruch` wysyła decyzję na serwer.
let telefonOdcisk = '';
const tytulKarty = document.title;
const budzik = new Worker('budzik.js');
const coTrzySekundy = f => { let n = 0; budzik.addEventListener('message', () => { if (++n % 3 === 0) f(); }); };
let miga = null, faza = false;   // [tytuł, drugi tytuł] na zmianę
// Bez `el`: ten plik wczytuje się przed gra.js i siem.js, które je definiują, a wyjątek tutaj kładzie cały ekran gry.
const ikona = document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'icon', href: 'logo.png' }));
function mignij() { faza = !faza; document.title = miga ? miga[faza ? 0 : 1] : tytulKarty; ikona.href = miga && faza ? 'dzwoni.svg' : 'logo.png'; }
budzik.addEventListener('message', () => { if (miga) mignij(); });

// ── OKIENKO TELEFONU: małe i zawsze na wierzchu ──
// SIEM i SOAR bywają cudze, więc nic w nich nie narysujemy. Okienko obrazu w obrazie leży nad każdą kartą i programem.
// Przeglądarka otwiera je tylko po kliknięciu gracza, stąd przycisk startu i „Pokaż telefon na wierzchu". Gdzie go nie ma
// (Firefox, Safari), zostaje powiadomienie systemowe.
let okienkoTel = null, powiadomienie = null, ostatni = [null, null];
const maOkienko = 'documentPictureInPicture' in window;
async function otworzTelefon() {
  try {
    if (!maOkienko) { if ('Notification' in window) await Notification.requestPermission(); return; }
    if (okienkoTel) return;
    const w = await documentPictureInPicture.requestWindow({ width: 290, height: 110 });
    okienkoTel = w;
    w.document.title = 'Telefon'; w.document.body.className = 'telefon';
    const css = w.document.createElement('link'); css.rel = 'stylesheet'; css.href = new URL('gra.css', location.href).href; w.document.head.append(css);
    w.addEventListener('pagehide', () => { okienkoTel = null; przyciskTelefonu(); });
    narysujOkienko(); przyciskTelefonu();
  } catch { okienkoTel = null; }   // odmowa gracza: zostaje migająca karta i pasek w grze
}
const zamknijTelefon = () => { okienkoTel?.close(); okienkoTel = null; powiadomienie?.close(); powiadomienie = null; };
function przyciskTelefonu() { const b = $('#telefon-okno'); if (b) b.hidden = !ostatni[0] || !maOkienko || !!okienkoTel; }

// `krotko`: okienko leży na cudzym SIEM-ie, więc ma tylko to, bez czego nie da się zdecydować. Resztę mówi pasek w grze.
function trescTelefonu(t, ruch, krotko = false) {
  const d = t.dzwoni, s = t.sztab;
  const guzik = (nazwa, op, glowny) => el('button', { type: 'button', className: glowny ? 'glowny' : '', disabled: glowny && t.zajete, onclick: async e => { for (const b of e.currentTarget.parentNode.children) b.disabled = true; telefonOdcisk = ''; await ruch(op); } }, nazwa);
  return [el('div', {}, el('b', {}, el('i', { 'aria-hidden': 'true' }, '☎'), d ? (krotko ? d.kto : `Dzwoni: ${d.kto}`) : krotko ? 'Sztab, 4 minuty' : 'Spotkanie sztabu'), !krotko && el('span', {}, s ? s.tekst : t.zajete ? 'Telefon jest zajęty. Odbierzesz, gdy skończysz rozmowę.' : 'Zaraz przestanie dzwonić.')),
    el('div', {}, ...(d ? [guzik('Odbierz', { op: 'odbierz', id: d.id }, true), d.oddzwon && guzik(krotko ? 'Za 5 min' : 'Oddzwonię za 5 minut', { op: 'oddzwon', id: d.id }), guzik('Odrzuć', { op: 'odrzuc', id: d.id })]
      : [guzik(krotko ? 'Idę' : 'Idę na spotkanie', { op: 'sztab', id: 'ide' }, true), guzik(krotko ? 'Zastępca' : 'Wyślij zastępcę', { op: 'sztab', id: 'zastepca' })]).filter(Boolean))];
}
function narysujOkienko() {
  if (!okienkoTel) return;
  const [t, ruch] = ostatni, dzwoni = !!(t?.dzwoni || t?.sztab);
  okienkoTel.document.body.replaceChildren(dzwoni ? el('section', { id: 'dzwoni' }, ...trescTelefonu(t, ruch, true)) : el('p', { className: 'cisza' }, t?.zajete ? '☎ Trwa rozmowa' : '☎ Nikt nie dzwoni'));
}
function pokazTelefon(t, ruch) {
  let pasek = $('#dzwoni');
  if (!pasek) document.body.append(pasek = el('section', { id: 'dzwoni', role: 'alert', hidden: true }));
  const d = t?.dzwoni, s = t?.sztab, klucz = JSON.stringify([!!t, d?.id, d?.t, s, t?.zajete]);
  if (klucz === telefonOdcisk) return;
  telefonOdcisk = klucz; ostatni = [t, ruch];
  pasek.hidden = !d && !s;
  miga = d ? [`☎ DZWONI: ${d.kto}`, '🔴 ODBIERZ TELEFON'] : s ? ['☎ SZTAB CZEKA', '🔴 ZDECYDUJ: idziesz czy nie'] : null;
  faza = false; mignij();
  przyciskTelefonu(); narysujOkienko();
  powiadomienie?.close(); powiadomienie = null;
  if (pasek.hidden) return;
  pasek.replaceChildren(...trescTelefonu(t, ruch));
  if (!maOkienko && document.hidden && window.Notification?.permission === 'granted') {
    powiadomienie = new Notification(d ? `Dzwoni: ${d.kto}` : 'Sztab czeka', { body: 'Kliknij, żeby wrócić do gry.', requireInteraction: true });
    powiadomienie.onclick = () => { window.focus(); powiadomienie?.close(); };
  }
}
