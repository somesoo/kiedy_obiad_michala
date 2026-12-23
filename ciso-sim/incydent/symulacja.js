#!/usr/bin/env node
// ── SYMULACJA GRACZY na prawdziwym środowisku (instrukcja: SYMULACJA.md) ──
//   node incydent/symulacja.js konta    zakłada konta sym01, sym02… i czeka, aż będą gotowe
//   node incydent/symulacja.js graj     gra nimi naraz i mierzy, czy SOAR, Cortex, n8n i SIEM nadążają
//   node incydent/symulacja.js usun     wypisuje polecenie, które skasuje te konta na maszynie z grą
//
// Każdy gracz robi to co człowiek: loguje się, szuka śladów zapytaniami, dzwoni i uruchamia zadania w SOAR-ze na SWOIM
// koncie. Odpowiedzi znajduje w logach, a nie w kodzie gry, więc przechodzi całą drogę: SOAR → Cortex → n8n → gra.
// Uruchamiaj z innej maszyny niż gra, żeby sama symulacja nie zabierała jej procesora.
//
// Zmienne: LO_SYM_GRA=https://<maszyna>  LO_SYM_HASLO=<hasło kont testowych>
//   opcjonalnie: LO_SYM_ADMIN i LO_SYM_ADMIN_HASLO (prowadzący: zatwierdza konta, dodaje gry przy powtórce),
//   LO_SYM_SOAR (gdy inny adres niż w grze), LO_SYM_SIEM=https://<siem>:9200 (zapytania wprost, jako gracz),
//   NODE_EXTRA_CA_CERTS=<plik>, gdy certyfikat jest własny. Haseł nie podawaj w argumentach: widać je na liście procesów.
const fs = require('fs');
const SOAR = require('./soar');
const { playbooki: PLAYBOOKI } = require('../scenariusze/S02-piatek.godzina');

const arg = (n, d) => { const x = process.argv.find(a => a.startsWith(`--${n}=`)); const v = x ? Number(x.split('=')[1]) : d; if (!Number.isFinite(v) || v < 0) { console.error(`--${n}: podaj liczbę`); process.exit(1); } return v; };
const LATWE = arg('latwe', 30), TRUDNE = arg('trudne', 20), ROZRZUT = arg('rozrzut', 5), MINUTY = arg('minuty', 25), SZTURM = arg('szturm', 20), ZGUBIONE = arg('zgubione', 120);
const SKALA = arg('skala', 1);   // tylko do testu skryptu: skraca przerwy między ruchami
const env = n => { if (!process.env[n]) { console.error(`Brak zmiennej ${n}. Opis jest na początku pliku.`); process.exit(1); } return process.env[n]; };
const MIN = 60000 * SKALA, ILE = LATWE + TRUDNE;
const J = { 'content-type': 'application/json' };
const spij = ms => new Promise(ok => setTimeout(ok, ms));
const los = (a, b) => a + Math.random() * (b - a);
const nick = i => `sym${String(i + 1).padStart(2, '0')}`;
// Łatwe i trudne na przemian, a nie najpierw jedne, potem drugie.
const poziomy = Array.from({ length: ILE }, (_, i) => (Math.floor((i + 1) * TRUDNE / ILE) > Math.floor(i * TRUDNE / ILE) ? 'zaawansowany' : 'podstawowy'));

// ── POMIARY ──
const pomiary = [], t0 = Date.now();
const zapisz = (co, ms, blad = null, kto = null) => pomiary.push({ co, ms: Math.round(ms), blad, kto, minuta: +((Date.now() - t0) / 60000).toFixed(2) });
async function mierz(co, kto, f) { const t = Date.now(); try { const r = await f(); zapisz(co, Date.now() - t, null, kto); return r; } catch (e) { zapisz(co, Date.now() - t, e.message.slice(0, 200), kto); throw e; } }
// Dobrze do pierwszej liczby, źle powyżej drugiej (sekundy, 95% przypadków).
const PROGI = { 'kliknięcie w SOAR-ze → gra': [15, 60], 'szturm: kliknięcie → gra': [15, 60], 'świeżość logów w SIEM-ie': [30, 60], 'start gry': [30, 60], 'logowanie do SOAR-a': [5, 15], 'zapytanie w SIEM-ie': [3, 10], 'ekran gry': [1, 3] };

function gra(U) {
  let ciastko = '';
  return async (sciezka, cialo) => {
    const r = await fetch(`${U}/lo/api/${sciezka}`, { method: cialo ? 'POST' : 'GET', signal: AbortSignal.timeout(120000), headers: { ...J, ...(ciastko ? { cookie: ciastko } : {}) }, body: cialo && JSON.stringify(cialo) });
    const c = r.headers.getSetCookie().find(x => x.startsWith('lo_sesja=') && !x.startsWith('lo_sesja=;')); if (c) ciastko = c.split(';')[0];
    const j = await r.json().catch(() => ({ blad: `odpowiedź ${r.status} bez treści` }));
    if (!r.ok) throw Object.assign(new Error(j.blad || String(r.status)), { kod: r.status });
    return j;
  };
}
async function prowadzacy(U) {
  if (!process.env.LO_SYM_ADMIN) return null;
  const api = gra(U); await api('login', { nick: process.env.LO_SYM_ADMIN, haslo: env('LO_SYM_ADMIN_HASLO') }); return api;
}

// Sesja gracza w SOAR-ze, taka jak w przeglądarce: zajmuje miejsce w licencji i ma prawa analityka, a nie konta gry.
async function soarGracza(adres, login, haslo, org) {
  const ciastka = new Map();
  const wyslij = async (m, p, b) => {
    const xsrf = [...ciastka].find(([k]) => /xsrf/i.test(k));
    const r = await fetch(adres + p, { method: m, signal: AbortSignal.timeout(60000), headers: { ...J, 'x-organisation': org, cookie: [...ciastka].map(([k, v]) => `${k}=${v}`).join('; '), ...(xsrf ? { [`x-${xsrf[0].toLowerCase()}`]: xsrf[1] } : {}) }, body: b === undefined ? undefined : JSON.stringify(b) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(c) || []; if (k) ciastka.set(k, v); }
    return r;
  };
  const api = async (m, p, b, { wolno = [] } = {}) => { const r = await wyslij(m, p, b), t = await r.text(); if (!r.ok && !wolno.includes(r.status)) throw new Error(`SOAR ${m} ${p}: ${r.status} ${t.slice(0, 120)}`); try { return JSON.parse(t); } catch { return t; } };
  await api('POST', '/api/v1/login', { user: login, password: haslo });
  return api;
}

// ── JEDEN GRACZ ──
async function gracz(U, i, poczatek) {
  const kto = nick(i), poziom = poziomy[i], trudny = poziom === 'zaawansowany', haslo = env('LO_SYM_HASLO'), api = gra(U);
  await spij(los(0, ROZRZUT * MIN));
  await api('login', { nick: kto, haslo });
  let s = await mierz('start gry', kto, () => api('start', { poziom })), koniec = false;
  const start = Date.now(), doMinuty = m => spij(Math.max(0, start + m * MIN - Date.now()));

  // Otwarta karta gry pyta o stan co 3 sekundy przez cały czas.
  const karta = (async () => { while (!koniec) { try { s = await mierz('ekran gry', kto, () => api('stan')); if (s.gra?.opoznienie.length) zapisz('gra zgłasza opóźnienie', 0, s.gra.opoznienie.join(' i '), kto); } catch { /* już w pomiarach */ } await spij(3000); } })();
  const ruch = async cialo => { try { const r = await api('ruch', cialo); s = r.stan; return r; } catch (e) { if (e.kod !== 409) zapisz('ruch w grze', 0, e.message, kto); return null; } };

  const wprost = process.env.LO_SYM_SIEM;
  const szukaj = (q, zrodlo) => mierz('zapytanie w SIEM-ie', kto, async () => {
    if (!wprost) return (await api('siem', { q, minuty: 0, zrodlo: trudny ? zrodlo : null })).wiersze;
    const adres = `${wprost.replace(/\/$/, '')}/${s.siem.przedrostek}-${trudny ? zrodlo : 'siem'}/_search`;
    const r = await fetch(adres, { method: 'POST', signal: AbortSignal.timeout(30000), headers: { ...J, authorization: `Basic ${Buffer.from(`${s.siem.konto}:${haslo}`).toString('base64')}` }, body: JSON.stringify({ size: 200, sort: [{ '@timestamp': 'desc' }], ...(q ? { query: { query_string: { query: q } } } : {}) }) });
    if (!r.ok) throw new Error(`SIEM ${r.status}`);
    return (await r.json()).hits.hits.map(h => h._source);
  });
  // Zwykły ruch leci bez przerwy, więc wiek najnowszego wpisu to opóźnienie całej drogi do SIEM-u.
  const swiezosc = (async () => { await spij(60000 * SKALA); while (!koniec) { const w = await szukaj('', 'zapora').catch(() => []); if (w[0] && !koniec) zapisz('świeżość logów w SIEM-ie', Math.max(0, Date.now() - Date.parse(w[0]['@timestamp'])), null, kto); await spij(los(20000, 40000) * SKALA); } })();
  // Na zaawansowanym dzwonią ludzie: połowę odbiera.
  const telefon = (async () => { while (!koniec) { const t = s.gra?.telefon; if (t?.dzwoni && !t.zajete) await ruch({ op: Math.random() < 0.5 ? 'odbierz' : 'odrzuc', id: t.dzwoni.id }); else if (t?.sztab && !t.zajete) await ruch({ op: 'sztab', id: Math.random() < 0.5 ? 'ide' : 'zastepca' }); await spij(4000); } })();

  let soar = null, sprawa = null;
  try {
    const adres = (process.env.LO_SYM_SOAR || new URL(s.soar.adres, U).href).replace(/\/$/, '');
    soar = await mierz('logowanie do SOAR-a', kto, () => soarGracza(adres, s.soar.login, haslo, s.soar.org));
  } catch { /* gra dalej bez SOAR-a: w raporcie widać, ilu osób nie wpuścił */ }

  // ── ŚLEDZTWO: te same zapytania, które wpisałby człowiek ──
  const serwer = trudny ? /serwerze (ZAL-[A-Z0-9]+)/.exec(s.gra.wiadomosci[0].tekst)[1] : 'ZAL-FS01';
  const znajdz = async (q, zrodlo) => { for (let n = 0; n < 6; n++) { const w = await szukaj(q, zrodlo).catch(() => []); if (w.length) return w; await spij(3000); } throw new Error(`w SIEM-ie nic nie ma: ${q}`); };
  const cel = {};
  try {
    await doMinuty(los(1, 2)); await ruch({ op: 'decyzja', id: 'papier' });
    const usluga = (await znajdz(`host.name:"${serwer}" AND event.code:"7045"`, 'windows')).find(w => w.service.name !== 'AgentMonitoringu');
    cel.adm = usluga.user.name; await doMinuty(los(2, 4)); await ruch({ op: 'ustalenie', id: 'konto', odpowiedz: cel.adm });
    const ip = (await znajdz(`host.name:"${serwer}" AND event.code:"4624" AND user.name:"${cel.adm}"`, 'windows')).find(w => w['@timestamp'] <= usluga['@timestamp']).source.ip;
    await spij(los(0.3, 1) * MIN);
    cel.stacja = (await znajdz(`host.ip:"${ip}"`, trudny ? 'edr' : null)).find(w => w.host.ip === ip).host.name; await ruch({ op: 'ustalenie', id: 'stacja', odpowiedz: cel.stacja });
    await doMinuty(los(4, 6)); await ruch({ op: 'decyzja', id: 'dyrektor' });
    // Obce wejście poznaje się po tym, że to samo konto łączyło się z dwóch adresów; ten nowszy jest jego.
    const vpn = {}; for (const w of await znajdz('event.dataset:"zapora.vpn"', 'vpn')) if (w.event.outcome === 'success') (vpn[w.user.name] ??= new Set()).add(w.source.ip);
    const obce = Object.entries(vpn).filter(([, a]) => a.size > 1); cel.konta = [cel.adm, ...obce.map(([u]) => u)]; cel.adresy = obce.map(([, a]) => [...a][0]);
    const wyciek = await znajdz(`source.ip:"${usluga.host.ip}" AND NOT destination.ip:"10.20.0.0/16"`, 'zapora'); cel.adresy.push(wyciek[0].destination.ip);
    await doMinuty(los(6, 8)); for (const [u] of obce) await ruch({ op: 'ustalenie', id: 'furtka', odpowiedz: u });
  } catch (e) { zapisz('śledztwo', 0, e.message, kto); }

  // ── SOAR: sprawa, cele, zadania ──
  const licz = n => s.gra.relacje.filter(r => r.rodzaj === 'start' && r.nazwa === n).length + s.gra.playbooki.filter(p => p.nazwa === n).length;
  async function zadanie(id, cele = [], co = 'kliknięcie w SOAR-ze → gra') {
    const nazwa = PLAYBOOKI[id].nazwa;
    if (!soar || !sprawa) return;
    try { for (const c of cele) await SOAR.oznacz(soar, sprawa, { typ: PLAYBOOKI[id].typ, cel: c }); } catch (e) { return zapisz('zaznaczanie celu w SOAR-ze', 0, e.message, kto); }
    const przed = licz(nazwa), t = Date.now();
    try { await SOAR.uruchom(soar, sprawa, nazwa); }
    catch (e) { if (/brak zadania/.test(e.message)) return 'brak'; return zapisz(co, Date.now() - t, e.message.slice(0, 200), kto); }   // na łatwym zadania dochodzą z czasem
    while (licz(nazwa) <= przed) { if (Date.now() - t > ZGUBIONE * 1000) return zapisz(co, Date.now() - t, `ZGUBIONE: gra nie dostała zadania przez ${ZGUBIONE} s`, kto); await spij(500); s = await api('stan').catch(() => s); }
    zapisz(co, Date.now() - t, null, kto);
  }
  const cierpliwie = async (id, cele) => { for (let n = 0; n < 8 && !koniec; n++) { if (await zadanie(id, cele) !== 'brak') return; await spij(los(0.5, 1) * MIN); } };
  try {
    if (soar && !trudny) { for (let n = 0; n < 40 && !(sprawa = s.gra.sprawa); n++) await spij(3000); }
    else if (soar) sprawa = await mierz('zakładanie sprawy z alertu', kto, async () => {
      const a = (await SOAR.zapytanie(soar, { _name: 'listAlert' })).filter(x => !x.caseId && x.title.includes(serwer)).sort((a, b) => b.date - a.date)[0];
      if (!a) throw new Error('w SOAR-ze nie ma alertu');
      return (await soar('POST', `/api/v1/alert/${a._id}/case`, { caseTemplate: SOAR.szablon('zaawansowany') }))._id;
    });
    if (soar && !sprawa) throw new Error('sprawa nie powstała');
  } catch (e) { zapisz('sprawa w SOAR-ze', 0, e.message, kto); }

  await doMinuty(los(8, 13));
  if (cel.adresy) await Promise.all([cierpliwie('odlacz-kopie'), cierpliwie('blokada-konta', cel.konta), cierpliwie('izolacja-hosta', [cel.stacja, serwer]), cierpliwie('blokada-adresu', cel.adresy)]);
  await ruch({ op: 'decyzja', id: 'csirt' });
  if (cel.stacja) await cierpliwie('zabezpiecz-dowody', [cel.stacja, serwer]);

  // ── SZTURM: wszyscy wybrani klikają w tej samej chwili ──
  await spij(Math.max(0, poczatek + (MINUTY - 4) * MIN - Date.now()));
  if (i < SZTURM) await zadanie('izolacja-hosta', ['ZAL-REJ-01'], 'szturm: kliknięcie → gra');
  await spij(Math.max(0, poczatek + (MINUTY - 1) * MIN - Date.now()) + los(0, 0.5) * MIN);

  const w = await ruch({ op: 'koniec' }); koniec = true; await Promise.all([karta, swiezosc, telefon]);
  // Po grze konto w SOAR-ze ma być tylko do odczytu. Zamykanie idzie w tle, więc dajemy mu dwie minuty.
  if (soar) { let p = null; for (let n = 0; n < 24 && p !== 'read-only'; n++) { p = (await soar('GET', '/api/v1/user/current').catch(() => null))?.profile; if (p !== 'read-only') await spij(5000); } zapisz('SOAR tylko do odczytu po grze', 0, p === 'read-only' ? null : `profil: ${p}`, kto); }
  return { kto, poziom, wynik: w?.stan.gra.koniec?.wynik ?? null };
}

// ── RAPORT ──
const s1 = ms => (ms / 1000).toFixed(1).replace('.', ',');
function raport(wyniki) {
  console.log(`\n${'Pomiar'.padEnd(34)}${'ile'.padStart(7)}${'typowo'.padStart(9)}${'95%'.padStart(9)}${'najgorzej'.padStart(11)}${'błędy'.padStart(7)}  ocena (sekundy)`);
  let zle = 0;
  for (const co of new Set([...Object.keys(PROGI), ...pomiary.map(p => p.co)])) {
    const l = pomiary.filter(p => p.co === co), dobre = l.filter(p => !p.blad).map(p => p.ms).sort((a, b) => a - b), bledy = l.length - dobre.length, x = q => (dobre.length ? s1(dobre[Math.min(dobre.length - 1, Math.floor(dobre.length * q))]) : '–');
    const prog = PROGI[co], p95 = dobre[Math.min(dobre.length - 1, Math.floor(dobre.length * 0.95))] / 1000;
    // Jedno potknięcie na tysiąc odświeżeń ekranu niczego nie psuje, ale zgubione zadanie psuje komuś grę.
    const ocena = !l.length ? 'BRAK POMIARU' : bledy && (co.includes('→ gra') || bledy > l.length / 100) ? 'ŹLE: są błędy' : !prog ? 'ok' : p95 <= prog[0] ? 'dobrze' : p95 <= prog[1] ? 'wolno' : 'ŹLE';
    if (/ŹLE|BRAK/.test(ocena)) zle++;
    console.log(`${co.padEnd(34)}${String(l.length).padStart(7)}${x(0.5).padStart(9)}${x(0.95).padStart(9)}${x(1).padStart(11)}${String(bledy).padStart(7)}  ${ocena}`);
  }
  const b = new Map(); for (const p of pomiary) if (p.blad) { const k = `${p.co}: ${p.blad}`; b.set(k, [...(b.get(k) || []), p]); }
  if (b.size) { console.log('\nBłędy, od najczęstszych:'); for (const [k, l] of [...b].sort((a, c) => c[1].length - a[1].length).slice(0, 15)) console.log(`  ${l.length}× ${k}  (minuty ${l[0].minuta}–${l.at(-1).minuta}, np. ${l[0].kto})`); }
  for (const p of ['podstawowy', 'zaawansowany']) { const w = wyniki.filter(x => x?.poziom === p && x.wynik !== null).map(x => x.wynik); if (w.length) console.log(`\nWyniki, ${p}: ${Math.min(...w)}–${Math.max(...w)} (${w.length} gier)`); }
  const plik = `symulacja-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.json`;
  fs.writeFileSync(plik, JSON.stringify({ ustawienia: { LATWE, TRUDNE, ROZRZUT, MINUTY, SZTURM }, wyniki, pomiary }));
  console.log(`\nWszystkie pomiary z minutami: ${plik}\n${zle ? `Do sprawdzenia: ${zle}.` : 'Środowisko nadąża.'}`);
  return zle;
}

async function konta() {
  const U = env('LO_SYM_GRA').replace(/\/$/, ''), haslo = env('LO_SYM_HASLO'), api = gra(U), admin = await prowadzacy(U), czeka = new Set(Array.from({ length: ILE }, (_, i) => nick(i)));
  for (const n of czeka) { try { await api('rejestracja', { nick: n, haslo }); } catch (e) { if (e.kod !== 409) throw e; } }   // 409: już jest, dokończymy
  const t = Date.now(); let zatwierdzone = false;
  while (czeka.size) {
    if (Date.now() - t > 40 * 60000) throw new Error(`po 40 minutach nadal nie ma: ${[...czeka].join(', ')}`);
    if (admin && !zatwierdzone) { const l = (await admin('admin')).zgloszenia.filter(z => czeka.has(z.nick) && z.stan === 'czeka').map(z => z.nick); if (l.length) await admin('admin/zatwierdz', { nicki: l }); zatwierdzone = true; }
    // Jedno logowanie na konto w obiegu: częstsze gra uznałaby za zgadywanie hasła.
    for (const n of czeka) { const r = await gra(U)('login', { nick: n, haslo }); if (r.ok) czeka.delete(n); else if (r.czeka === 'blad') throw new Error(`${n}: konto się nie założyło. Szczegóły na maszynie: journalctl -u lo-gra-konta`); }
    console.log(`${Math.round((Date.now() - t) / 1000)} s: gotowe ${ILE - czeka.size} z ${ILE}`);
    if (czeka.size) await spij(20000);
  }
}
async function graj() {
  const U = env('LO_SYM_GRA').replace(/\/$/, ''), haslo = env('LO_SYM_HASLO');
  // Powtórka: konta mają po jednej grze na poziom, więc prowadzący dokłada im następną.
  const admin = await prowadzacy(U), bez = { podstawowy: [], zaawansowany: [] };
  for (let i = 0; i < ILE; i++) { const a = gra(U); await a('login', { nick: nick(i), haslo }); const s = await a('stan'); if (s.gra && !s.gra.koniec && s.gra.poziom !== 'samouczek') await a('ruch', { op: 'koniec' }); if (!(await a('stan')).scenariusz.poziomy.find(p => p.id === poziomy[i]).zostalo) bez[poziomy[i]].push(nick(i)); }
  for (const [poziom, nicki] of Object.entries(bez)) if (nicki.length) { if (!admin) throw new Error(`${nicki.length} kont ma już grę za sobą. Podaj LO_SYM_ADMIN albo dodaj im gry w /lo/admin.`); await admin('admin/gra', { nicki, poziom }); }
  console.log(`${LATWE} łatwych i ${TRUDNE} trudnych, starty w ciągu ${ROZRZUT} min, szturm ${SZTURM} osób w ${MINUTY - 4}. minucie, koniec w ${MINUTY}. minucie. Ctrl+C przerywa i pokazuje raport.`);
  const poczatek = Date.now(), wyniki = [];
  const zegar = setInterval(() => { const z = pomiary.filter(p => p.co.includes('→ gra')); console.log(`${((Date.now() - poczatek) / 60000).toFixed(0).padStart(3)} min: gier ${pomiary.filter(p => p.co === 'start gry' && !p.blad).length}, zadań z SOAR-a ${z.length}, błędów ${pomiary.filter(p => p.blad).length}`); }, 60000);
  process.once('SIGINT', () => { raport(wyniki); process.exit(1); });
  await Promise.all(Array.from({ length: ILE }, (_, i) => gracz(U, i, poczatek).then(w => wyniki.push(w), e => zapisz('gracz nie dokończył', 0, e.message, nick(i)))));
  clearInterval(zegar);
  process.exitCode = raport(wyniki) ? 1 : 0;
}
const POLECENIA = { konta, graj, usun: () => console.log(`Na maszynie z grą, jako root:\n  for n in $(seq -f %02g 1 ${ILE}); do lo-gra usun sym$n; done`) };
if (ILE > 99) { console.error('Najwyżej 99 graczy.'); process.exit(1); }
Promise.resolve(Object.hasOwn(POLECENIA, process.argv[2] || '') ? POLECENIA[process.argv[2]]() : console.log('node incydent/symulacja.js konta | graj | usun  [--latwe=30 --trudne=20 --rozrzut=5 --minuty=25 --szturm=20]')).catch(e => { console.error(`Błąd: ${e.message}`); process.exitCode = 1; });
