// ── KARTY: SIEM i SOAR w osobnych kartach, od razu zalogowane ──
// Każde narzędzie ma jedną kartę o stałej nazwie: kolejne kliknięcie przenosi ją na właściwe miejsce,
// zamiast otwierać dziesiątą. Kartę trzeba otworzyć w tej samej chwili co kliknięcie, inaczej
// przeglądarka uzna ją za reklamę i zablokuje.
function karta(nazwa, url) {
  const o = window.open(url, `lo-${nazwa}`);
  if (!o) dymek('Przeglądarka zablokowała nową kartę. Zezwól tej stronie na wyskakujące okna i kliknij jeszcze raz.');
  else o.focus();
}

// SOAR pod tym samym adresem co gra: gracz podaje hasło raz, a my logujemy go też tam. Hasło idzie
// prosto do SOAR-a i nigdzie się nie zapisuje. Gdy SOAR stoi pod innym adresem, przeglądarka na to
// nie pozwala i zostaje zwykłe logowanie w jego karcie.
const soarTuz = () => new URL(stan.soar.adres, location.href).origin === location.origin;
let soarGotowy = false;
async function zalogujSoar(haslo) {
  if (!soarTuz()) return false;
  try {
    const r = await fetch(`${stan.soar.adres}api/v1/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: stan.soar.login, password: haslo }) });
    if (!r.ok) return false;
    zapamietajSoar(await r.json());
    return soarGotowy = true;
  } catch { return false; }
}
// Ekran SOAR-a pamięta w przeglądarce, kto jest zalogowany i w jakiej organizacji. Bez tego mimo dobrej
// sesji pokazałby formularz albo organizację poprzedniej osoby.
function zapamietajSoar(konto) {
  let p = {}; try { p = JSON.parse(localStorage.getItem('persist:root')) || {}; } catch { /* uszkodzony wpis zastępujemy */ }
  localStorage.setItem('persist:root', JSON.stringify({ _persist: '{"version":-1,"rehydrated":true}', ...p, user: JSON.stringify({ ...konto, isAuthenticated: true }) }));
  localStorage.setItem('organisation', stan.soar.org);
  if (!localStorage.getItem('appLang')) localStorage.setItem('appLang', 'pl');   // wskazówki podają polskie nazwy
}
// Sesja SOAR-a bywa krótsza niż gra, a w tej samej przeglądarce ktoś mógł zalogować się na inne konto.
async function sprawdzSoar() {
  if (!stan?.gra || !soarTuz()) return;
  try { const r = await fetch(`${stan.soar.adres}api/v1/user/current`, { headers: { 'x-organisation': stan.soar.org } }); const k = r.ok && await r.json(); soarGotowy = !!k && k.login === stan.soar.login; if (soarGotowy) zapamietajSoar(k); }
  catch { /* chwilowy brak sieci: zostaje to, co wiemy */ }
}
setInterval(() => { if (widok === 'gra' && !document.hidden) sprawdzSoar(); }, 60000);

const adresSoar = miejsce => stan.soar.adres + (stan.gra?.sprawa ? `#/case-${miejsce}/${stan.gra.sprawa}` : '');
async function otworzSoar(miejsce = 'tasks') {
  if (soarGotowy || !soarTuz()) return karta('soar', adresSoar(miejsce));
  const d = $('#haslo-soar'), f = d.querySelector('form'), b = d.querySelector('.blad');
  f.haslo.value = ''; b.textContent = ''; d.showModal();
  f.onsubmit = async e => { e.preventDefault(); if (await zalogujSoar(f.haslo.value)) { f.haslo.value = ''; d.close(); karta('soar', adresSoar(miejsce)); } else b.textContent = 'Nie udało się zalogować. Sprawdź hasło.'; };
}
const otworzSiem = q => karta('siem', stan.siem.gui || `siem${q ? `#${encodeURIComponent(q)}` : ''}`);
