#!/usr/bin/env node
// ── INSTALATOR I KONTA GRACZY (root na maszynie z SOAR-em) ──
//   lo-gra instaluj                 raz: konto-bot w SOAR-ze, konto reżysera w SIEM-ie, szablon indeksów, plik środowiska
//   lo-gra dodaj <gracz>            organizacja + konto + playbooki + szablony w SOAR-ze, konto i rola w SIEM-ie
//   lo-gra usun <gracz>             kasuje wszystko, co powyżej, tylko dla tego gracza
//   lo-gra odswiez [gracz]          nowe nazwy zadań, playbooki i szablony u istniejących graczy; wyniki i logi zostają
//   lo-gra lista                    gracze i ich gry
//   lo-gra admin <nazwa>            konto prowadzącego do /lo/admin (zatwierdza rejestracje); powtórzone daje nowe hasło
//   lo-gra kolejka                  zakłada konta zatwierdzone w /lo/admin; uruchamia to systemd
// Hasło gracza (jedno do gry, SOAR-a i SIEM-a) pokazuje się RAZ. Dane administratora czytamy z plików,
// które już są na maszynie; nic z nich nie zapisujemy dalej.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const SIEM = require('./siem');
const SOAR = require('./soar');
const PB = require('./playbooki');
const REJ = require('./rejestr');
const { TYP_SOAR } = require('./silnik');

const KONF = '/etc/lo-gra/lo-gra.env', KLUCZ_REJ = '/etc/lo-gra/rejestracja.key', DANE = '/var/lib/lo-gra', BOT = 'lo-rezyser@lo.local', KONTO_SIEM = 'lo-rezyser';
// SIEM może stać na innej maszynie: wtedy jego adres i konto administratora są w SIEM_ENV (docs/22-…, 22.4).
// Gra zostaje przy SOAR-ze, bo n8n i Cortex słuchają tylko lokalnie.
const SIEM_ENV = '/etc/lo-gra/siem.env';
const zdalny = fs.existsSync(SIEM_ENV) ? Object.fromEntries(fs.readFileSync(SIEM_ENV, 'utf8').split(/\r?\n/).map(l => /^([A-Z_]+)=(.*)$/.exec(l.trim())).filter(Boolean).map(m => [m[1], m[2]])) : null;
const URL_ES = zdalny?.LO_SIEM_URL?.replace(/\/$/, '') || 'http://127.0.0.1:9200', URL_SOAR = 'http://127.0.0.1:9000/base', URL_CORTEX = 'http://127.0.0.1:9001/automation/api', URL_N8N = 'http://127.0.0.1:5678', URL_GRY = 'http://127.0.0.1:31700';
const haslo = () => crypto.randomBytes(15).toString('base64url').replace(/[-_]/g, 'x') + '7aZ';
const zPliku = (plik, wzor) => { const m = wzor.exec(fs.readFileSync(plik, 'utf8')); if (!m) throw new Error(`Nie znalazłem danych w ${plik}`); return m[1]; };
const K = '/etc/energysoar/application.conf.d/';
const esAdmin = () => SIEM.klient(zdalny ? { url: URL_ES, user: zdalny.LO_SIEM_ADMIN, haslo: zdalny.LO_SIEM_ADMIN_HASLO } : { url: URL_ES, user: 'logserver', haslo: zPliku(K + 'database.conf', /http\.auth\.basic\.password="?([^"\n]+)"?/) });
const soarAdmin = () => SOAR.klient({ url: URL_SOAR, klucz: fs.readFileSync('/root/adminkey', 'utf8').trim() })(null);
const kluczBota = () => zPliku(KONF, /^LO_SOAR_KLUCZ=(.+)$/m);
const bot = org => SOAR.klient({ url: URL_SOAR, klucz: kluczBota() })(org);
async function json(url, klucz, metoda = 'GET', cialo, wolno = []) {
  const r = await fetch(url, { method: metoda, headers: { ...(klucz ? { authorization: `Bearer ${klucz}` } : {}), ...(cialo ? { 'content-type': 'application/json' } : {}) }, body: cialo && JSON.stringify(cialo), signal: AbortSignal.timeout(30000) });
  const t = await r.text();
  if (!r.ok && !wolno.includes(r.status)) throw new Error(`${metoda} ${url}: ${r.status} ${t.slice(0, 250)}`);
  try { return JSON.parse(t); } catch { return t; }
}
const kluczCortexa = () => { const m = [...fs.readFileSync(K + 'cortex.conf', 'utf8').matchAll(/^\s*adminkey\s*[:=]\s*"?([^"\n]+)"?/gim)]; return m.at(-1)[1].trim(); };
const rejestr = REJ(DANE), { gracze } = rejestr;
const NAZWA = n => REJ.NICK.test(n || '') && n !== 'rezyser';
// Odczyt i zapis pod blokadą: kolejka i ręczne `lo-gra` potrafią działać naraz, a wtedy jedno
// przywróciłoby wpis skasowany przez drugie. Blokada starsza niż 10 s to pozostałość po przerwanym procesie.
async function zmienGraczy(zmien) {
  const blokada = path.join(DANE, 'gracze.lock');
  for (let i = 0; ; i++) {
    try { fs.mkdirSync(blokada); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (Date.now() - fs.statSync(blokada, { throwIfNoEntry: false })?.mtimeMs > 10000) fs.rmSync(blokada, { recursive: true, force: true });
    if (i > 200) throw new Error('lista graczy jest zablokowana');
    await new Promise(ok => setTimeout(ok, 100));
  }
  try { const g = gracze(); zmien(g); REJ.zapisz(path.join(DANE, 'gracze.json'), g, fs.statSync(DANE)); } finally { fs.rmSync(blokada, { recursive: true, force: true }); }
}
const poczekaj = async (co, f, ile = 20) => { for (let i = 0; i < ile; i++) { const r = await f().catch(() => null); if (r) return r; await new Promise(ok => setTimeout(ok, 500)); } throw new Error(`Nie doczekałem się: ${co}`); };

const rola = (es, nazwa, sciezki, metody) => es('POST', '/_logserver/constraints', { roles: nazwa, paths: sciezki, methods: metody, apps: [] }, { wolno: [409] });   // rola już jest: ścieżki zależą tylko od nazwy
const kontoSiem = (es, username, password) => es('POST', '/_logserver/accounts', { username, password, roles: [username, 'gui-access'], defaultrole: username, email: '' }, { wolno: [400, 409] })
  .then(() => es('PUT', '/_logserver/accounts', { username, password, roles: [username, 'gui-access'], defaultrole: username, email: '' }));

// Typ `account` jest wspólny dla całego SOAR-a, więc zakładamy go raz, a gdy już jest, nic się nie dzieje.
async function typKonta(adm) {
  const jest = async () => (await adm('GET', '/api/observable/type?range=all')).some(t => t.name === TYP_SOAR.konto);
  if (await jest()) return;
  await adm('POST', '/api/observable/type', { name: TYP_SOAR.konto, isAttachment: false }, { wolno: [400] });
  if (!await jest()) throw new Error(`SOAR nie przyjął typu „${TYP_SOAR.konto}"`);
}
// Skrót tego, co gracz ma w SOAR-ze. Równy = nie ma czego odświeżać, więc zwykłe wdrożenie nikogo nie rusza.
const wersjaSoar = gracz => crypto.createHash('sha256').update(JSON.stringify([SOAR.RESPONDER, PB.workflowy(gracz, URL_GRY), PB.szablony(gracz)])).digest('hex').slice(0, 16);
const kluczWCorteksie = async org => { const k = await json(`${URL_CORTEX}/user/${encodeURIComponent(`${BOT}@${org}`)}/key`, kluczCortexa()); return typeof k === 'string' && k.length > 20 && k; };
// Po definicji, a nie po nazwie: Cortex pamięta respondera także po usunięciu gracza, a nazwa bywa stara albo nowa.
const respondery = async kc => (await json(`${URL_CORTEX}/organization/responder`, kc)).filter(r => r.workerDefinitionId === SOAR.DEFINICJA);
async function wgrajPlaybooki(gracz, b) {
  const f = new FormData();
  f.append('file', new Blob([JSON.stringify(PB.workflowy(gracz, URL_GRY))], { type: 'application/json' }), 'lo.json');
  f.append('active', 'true');
  const im = await b('POST', '/api/v1/n8n/workflows/import', f);
  const zle = (im.workflows || []).filter(w => w.activationError);
  if (zle.length) throw new Error(`Playbooki się nie włączyły: ${JSON.stringify(zle)}`);
  for (const s of PB.szablony(gracz)) await SOAR.szablonSprawy(b, s);
}
async function kasujPlaybooki(gracz) {
  const n = await n8n();
  for (const w of PB.workflowy(gracz, URL_GRY)) { if (await n('GET', `/rest/workflows/${w.id}`) !== 200) continue; await n('POST', `/rest/workflows/${w.id}/archive`); const s = await n('DELETE', `/rest/workflows/${w.id}`); if (![200, 204, 404].includes(s)) throw new Error(`${w.name}: ${s}`); }
}
const graTrwa = gracz => { try { const m = JSON.parse(fs.readFileSync(path.join(DANE, 'sesje', `${gracz}.json`), 'utf8')); return !m.koniec && Date.now() - m.t0 < 75 * 60e3; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } };

// Zamiast `usun` i `dodaj`, które kasują wyniki i hasło. Importer n8n nie podmienia workflow, więc zakładamy je od nowa
// pod tymi samymi identyfikatorami. Przerwane w połowie wystarczy powtórzyć: wersja zapisuje się na końcu.
async function odswiez(kto) {
  if (kto && !Object.hasOwn(gracze(), kto)) throw new Error(`Nie ma gracza ${kto}.`);
  await typKonta(soarAdmin());
  for (const gracz of kto ? [kto] : Object.keys(gracze())) {
    const { org, wersja_soar } = gracze()[gracz], wersja = wersjaSoar(gracz);
    if (!kto && wersja_soar === wersja) continue;
    if (graTrwa(gracz)) { console.log(`${gracz}: gra trwa, pomijam. Po grze: lo-gra odswiez ${gracz}`); continue; }
    try {
      const kc = await kluczWCorteksie(org);
      for (const r of await respondery(kc)) if (r.name !== SOAR.RESPONDER) await json(`${URL_CORTEX}/responder/${r.id}`, kc, 'PATCH', { name: SOAR.RESPONDER });
      await kasujPlaybooki(gracz);
      await wgrajPlaybooki(gracz, bot(org));
      await zmienGraczy(g => { if (g[gracz]) g[gracz].wersja_soar = wersja; });
      console.log(`${gracz}: odświeżony`);
    } catch (e) { console.error(`${gracz}: ${e.message}`); process.exitCode = 1; }
  }
}

async function instaluj() {
  const es = esAdmin(), adm = soarAdmin();
  await es('PUT', '/_index_template/lo-gra', SIEM.SZABLON);
  await typKonta(adm);
  const hasloEs = haslo();
  await rola(es, KONTO_SIEM, ['lo-*', '_bulk'], ['get', 'post', 'put', 'delete', 'head']);
  await kontoSiem(es, KONTO_SIEM, hasloEs);
  // Bot potrzebuje organizacji „domowej": ta jest pusta i służy tylko do tego.
  await adm('POST', '/api/v1/organisation', { name: 'lo-rezyser', description: 'Linia Obrony: konto techniczne gry' }, { wolno: [400] });
  await adm('POST', '/api/v1/user', { login: BOT, name: 'Reżyser incydentu', organisation: 'lo-rezyser', profile: 'org-admin' }, { wolno: [400] });
  const klucz = await adm('POST', `/api/v1/user/${BOT}/key/renew`, {});
  fs.mkdirSync(path.dirname(KONF), { recursive: true });
  fs.writeFileSync(KONF, [`LO_DANE=${DANE}`, 'LO_PORT=31700', `LO_SIEM_URL=${URL_ES}`, `LO_SIEM_USER=${KONTO_SIEM}`, `LO_SIEM_HASLO=${hasloEs}`, `LO_SOAR_URL=${URL_SOAR}`, `LO_SOAR_KLUCZ=${klucz}`, ...['LO_SIEM_PUBLICZNY', 'LO_SIEM_GUI', 'LO_SOAR_PUBLICZNY', 'NODE_EXTRA_CA_CERTS'].filter(n => zdalny?.[n]).map(n => `${n}=${zdalny[n]}`), ''].join('\n'), { mode: 0o600 });
  console.log(`Gotowe: ${KONF}`);
}

// `wlasne` = hasło wybrane przy rejestracji; wtedy nic nie wypisujemy, bo wyjście trafia do dziennika systemu.
async function dodaj(gracz, wlasne) {
  if (!NAZWA(gracz)) throw new Error(REJ.REGULA_NICKU);
  if (Object.hasOwn(rejestr.admini(), gracz)) throw new Error(`${gracz} to konto prowadzącego`);
  if (Object.hasOwn(gracze(), gracz)) throw new Error(`Gracz ${gracz} już jest. Najpierw: lo-gra usun ${gracz}`);
  const org = `lo-${gracz}`, login = `${gracz}@lo.local`, pass = wlasne || haslo(), klucz = crypto.randomBytes(32).toString('base64url'), sol = crypto.randomBytes(16).toString('hex');
  const es = esAdmin(), adm = soarAdmin();

  await rola(es, org, [`${org}-*`], ['get', 'post', 'head']);
  await kontoSiem(es, org, pass);
  await SIEM.przygotuj(es, { gracz, poziom: 'samouczek' });

  await typKonta(adm);
  await adm('POST', '/api/v1/organisation', { name: org, description: `Linia Obrony: gracz ${gracz}` }, { wolno: [400] });
  await adm('POST', '/api/v1/user', { login: BOT, name: 'Reżyser incydentu', organisation: org, profile: 'org-admin' }, { wolno: [400] });
  await adm('POST', '/api/v1/user', { login, name: gracz, organisation: org, profile: 'analyst' }, { wolno: [400] });
  await adm('POST', `/api/v1/user/${login}/password/set`, { password: pass });

  // Cortex nie kasuje organizacji, tylko ją blokuje. Gracz o nazwie, która już kiedyś była, dostaje
  // więc starą, zablokowaną organizację i bez tego kroku jej klucz jest odrzucany.
  const oc = `${URL_CORTEX}/organization/${org}`, stara = await json(oc, kluczCortexa(), 'GET', undefined, [404]);
  if (stara?.status === 'Locked') await json(oc, kluczCortexa(), 'PATCH', { status: 'Active' });

  // Konto bota w Cortexie zakłada sam SOAR przy pierwszym pytaniu o respondery organizacji.
  const b = bot(org);
  await b('POST', '/api/connector/cortex/responder/_search', { query: {} }, { wolno: [400, 404, 500] });
  const kc = await poczekaj('konto bota w Cortexie', () => kluczWCorteksie(org));
  // Po przerwanej próbie responder mógł zostać ze starym kluczem: zakładamy go od nowa.
  for (const r of await respondery(kc)) await json(`${URL_CORTEX}/responder/${r.id}`, kc, 'DELETE');
  await json(`${URL_CORTEX}/organization/responder/${SOAR.DEFINICJA}`, kc, 'POST', { name: SOAR.RESPONDER, configuration: { url: `${URL_N8N}/webhook/${PB.sciezkaRoutera(gracz)}`, api_key: klucz, VerifySSL: false }, jobCache: 0, jobTimeout: 5 });

  await wgrajPlaybooki(gracz, b);

  // Logserver wczytuje nowe role cyklicznie (około minuty). Czekamy, bo do tego czasu gracz dostaje
  // 403 na własnych logach i w grze na czas uznałby to za awarię.
  if (!wlasne) console.log('Czekam, aż SIEM uzna nowe konto (do 3 minut)…');
  await poczekaj('uprawnienia w SIEM-ie', async () => (await fetch(`${URL_ES}/${SIEM.indeks({ gracz, poziom: 'samouczek' }, 'siem')}/_count`, { headers: { authorization: `Basic ${Buffer.from(`${org}:${pass}`).toString('base64')}` } })).ok, 360);

  await zmienGraczy(g => { g[gracz] = { org, login, wersja_soar: wersjaSoar(gracz), sol, skrot: REJ.skrot(pass, sol), klucz_playbookow: crypto.createHash('sha256').update(klucz).digest('hex') }; });
  if (!wlasne) console.log([`Gracz ${gracz} gotowy. Hasło pokazuję tylko raz.`, `  Centrum incydentu:  /lo/      ${gracz}`, `  SOAR:               /base/    ${login}`, `  SIEM:               ${org}   (indeksy ${org}-*)`, `  Hasło (wspólne):    ${pass}`].join('\n'));
}

async function n8n() {
  const u = zPliku(K + 'n8n.conf', /username\s*=\s*"?([^"\n]+)"?/), p = zPliku(K + 'n8n.conf', /password\s*=\s*"?([^"\n]+)"?/);
  const r = await fetch(`${URL_N8N}/rest/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ emailOrLdapLoginId: u, email: u, password: p }) });
  if (!r.ok) throw new Error(`n8n: logowanie ${r.status}`);
  const cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  return async (metoda, s) => { const x = await fetch(URL_N8N + s, { method: metoda, headers: { cookie, 'content-type': 'application/json' }, body: metoda === 'POST' ? '{}' : undefined }); return x.status; };
}

async function usun(gracz, zostawZgloszenie) {
  if (!NAZWA(gracz)) throw new Error('Podaj nazwę gracza.');
  const org = `lo-${gracz}`, es = esAdmin(), adm = soarAdmin(), raport = [];
  const krok = async (co, f) => { try { await f(); raport.push(`  ok    ${co}`); } catch (e) { raport.push(`  BŁĄD  ${co}: ${e.message}`); } };
  await zmienGraczy(g => { delete g[gracz]; });
  fs.rmSync(path.join(DANE, 'sesje', `${gracz}.json`), { force: true });
  if (!zostawZgloszenie) await krok('wyniki i zgłoszenie', async () => rejestr.usunGracza(gracz));
  await krok('playbooki', () => kasujPlaybooki(gracz));
  await krok('konto w SOAR-ze', () => adm('DELETE', `/api/v1/user/${gracz}@lo.local/force?organisation=${org}`, undefined, { wolno: [404] }));
  await krok('organizacja w SOAR-ze', () => adm('DELETE', `/api/v1/organisation/${org}?force=true`, undefined, { wolno: [404] }));
  await krok('organizacja w Cortexie', () => json(`${URL_CORTEX}/organization/${org}`, kluczCortexa(), 'DELETE', undefined, [404]));
  await krok('indeksy w SIEM-ie', async () => { for (const i of SIEM.wszystkieGracza(gracz)) await es('DELETE', `/${i}`, undefined, { wolno: [404] }); });
  await krok('konto w SIEM-ie', () => es('DELETE', '/_logserver/accounts', { username: org }, { wolno: [404] }).catch(e => { if (!e.message.includes('user does not exist')) throw e; }));
  await krok('rola w SIEM-ie', () => es('DELETE', '/_logserver/constraints', { roles: org }, { wolno: [404] }));
  console.log([`Usunięto gracza ${gracz}:`, ...raport].join('\n'));
  if (raport.some(r => r.includes('BŁĄD'))) process.exitCode = 1;
}

function admin(nazwa) {
  if (!NAZWA(nazwa) || Object.hasOwn(gracze(), nazwa) || rejestr.zgloszenie(nazwa)) throw new Error(`Podaj wolną nazwę. ${REJ.REGULA_NICKU}`);
  const wl = fs.statSync(DANE);
  if (!fs.existsSync(KLUCZ_REJ)) {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 3072, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    fs.writeFileSync(KLUCZ_REJ, privateKey, { mode: 0o600 });
  }
  // Właścicielem jest serwer gry: przy ostrym umask roota inaczej nie mógłby go przeczytać.
  REJ.zapisz(path.join(DANE, 'rejestracja.pub'), crypto.createPublicKey(fs.readFileSync(KLUCZ_REJ, 'utf8')).export({ type: 'spki', format: 'pem' }), wl, true);
  const pass = haslo(), sol = crypto.randomBytes(16).toString('hex');
  REJ.zapisz(path.join(DANE, 'admini.json'), { ...rejestr.admini(), [nazwa]: { sol, skrot: REJ.skrot(pass, sol) } }, wl);
  console.log([`Prowadzący ${nazwa} gotowy. Hasło pokazuję tylko raz.`, '  Adres:   /lo/admin', `  Hasło:   ${pass}`].join('\n'));
}

// Konta zatwierdzone przez prowadzącego. Kilka naraz, bo każde czeka do minuty, aż SIEM wczyta rolę,
// a to jedno wczytanie obsłuży wszystkich. Kto dojdzie w trakcie, dołącza bez czekania na resztę.
async function kolejka() {
  const wl = fs.statSync(DANE), trwa = new Map(), klucz = fs.readFileSync(KLUCZ_REJ, 'utf8');
  const jeden = async nick => {
    const z = rejestr.zgloszenie(nick);
    // Istniejącego gracza nie ruszamy: sprzątanie po błędzie skasowałoby jego konto.
    if (!z || Object.hasOwn(gracze(), nick)) { rejestr.zKolejki(nick); return; }
    try {
      const pass = crypto.privateDecrypt({ key: klucz, oaepHash: 'sha256' }, Buffer.from(z.haslo, 'base64')).toString();
      if (!REJ.HASLO.test(pass)) throw new Error('hasło ma niedozwolone znaki');
      await dodaj(nick, pass);
      fs.rmSync(path.join(DANE, 'zgloszenia', `${nick}.json`), { force: true });
      console.log(`${nick}: konto gotowe`);
    } catch (e) {
      console.error(`${nick}: ${e.message}`);
      await usun(nick, true);
      rejestr.ustaw(nick, { stan: 'blad' }, wl);
    }
    rejestr.zKolejki(nick);
  };
  for (;;) {
    for (const n of rejestr.kolejka()) if (!trwa.has(n) && trwa.size < 10) trwa.set(n, jeden(n).finally(() => trwa.delete(n)));
    if (!trwa.size) break;
    await Promise.race([...trwa.values(), new Promise(ok => setTimeout(ok, 1000))]);
  }
  process.exitCode = 0;
}

function lista() {
  for (const z of rejestr.zgloszenia()) console.log(`${z.nick.padEnd(16)} rejestracja: ${{ czeka: 'czeka na zatwierdzenie', zakladam: 'konto się zakłada', blad: 'błąd zakładania' }[z.stan]}`);
  for (const n of Object.keys(gracze())) {
    const f = path.join(DANE, 'sesje', `${n}.json`), m = fs.existsSync(f) && JSON.parse(fs.readFileSync(f, 'utf8'));
    console.log(`${n.padEnd(16)} ${m ? `${m.poziom}, start ${new Date(m.t0).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}, wysłano logów ${m.wyslane.logi}, alertów ${m.wyslane.alerty}, ruchów ${m.ops.length}` : 'jeszcze nie grał(a)'}`);
  }
}

const [, , co, kto] = process.argv;
const POLECENIA = { instaluj, dodaj, usun, odswiez, lista, admin, kolejka };
(async () => (Object.hasOwn(POLECENIA, co || '') ? POLECENIA[co](kto) : console.log('lo-gra instaluj | dodaj <gracz> | usun <gracz> | odswiez [gracz] | lista | admin <nazwa> | kolejka')))()
  .catch(e => { console.error(`Błąd: ${e.message}${co === "dodaj" && !e.message.includes("już jest") ? `\nZrobiona część została na maszynie. Sprzątnie ją: lo-gra usun ${kto}` : ""}`); process.exit(1); });
