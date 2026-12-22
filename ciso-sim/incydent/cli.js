#!/usr/bin/env node
// ── INSTALATOR I KONTA GRACZY (root na maszynie z SOAR-em) ──
//   lo-gra instaluj                 raz: konto-bot w SOAR-ze, konto reżysera w SIEM-ie, szablon indeksów, plik środowiska
//   lo-gra dodaj <gracz>            organizacja + konto + playbooki + szablony w SOAR-ze, konto i rola w SIEM-ie
//   lo-gra usun <gracz>             kasuje wszystko, co powyżej, tylko dla tego gracza
//   lo-gra lista                    gracze i ich gry
// Hasło gracza (jedno do gry, SOAR-a i SIEM-a) pokazuje się RAZ. Dane administratora czytamy z plików,
// które już są na maszynie; nic z nich nie zapisujemy dalej.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const SIEM = require('./siem');
const SOAR = require('./soar');
const PB = require('./playbooki');

const KONF = '/etc/lo-gra/lo-gra.env', DANE = '/var/lib/lo-gra', BOT = 'lo-rezyser@lo.local', KONTO_SIEM = 'lo-rezyser';
const URL_ES = 'http://127.0.0.1:9200', URL_SOAR = 'http://127.0.0.1:9000/base', URL_CORTEX = 'http://127.0.0.1:9001/automation/api', URL_N8N = 'http://127.0.0.1:5678', URL_GRY = 'http://127.0.0.1:31700';
const haslo = () => crypto.randomBytes(15).toString('base64url').replace(/[-_]/g, 'x') + '7aZ';
const zPliku = (plik, wzor) => { const m = wzor.exec(fs.readFileSync(plik, 'utf8')); if (!m) throw new Error(`Nie znalazłem danych w ${plik}`); return m[1]; };
const K = '/etc/energysoar/application.conf.d/';
const esAdmin = () => SIEM.klient({ url: URL_ES, user: 'logserver', haslo: zPliku(K + 'database.conf', /http\.auth\.basic\.password="?([^"\n]+)"?/) });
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
const graczePlik = path.join(DANE, 'gracze.json');
const gracze = () => (fs.existsSync(graczePlik) ? JSON.parse(fs.readFileSync(graczePlik, 'utf8')) : {});
function zapiszGraczy(g) {
  const st = fs.statSync(DANE);
  fs.writeFileSync(graczePlik + '.tmp', JSON.stringify(g, null, 1), { mode: 0o600 });
  fs.chownSync(graczePlik + '.tmp', st.uid, st.gid);
  fs.renameSync(graczePlik + '.tmp', graczePlik);
}
const poczekaj = async (co, f, ile = 20) => { for (let i = 0; i < ile; i++) { const r = await f().catch(() => null); if (r) return r; await new Promise(ok => setTimeout(ok, 500)); } throw new Error(`Nie doczekałem się: ${co}`); };

const rola = (es, nazwa, sciezki, metody) => es('POST', '/_logserver/constraints', { roles: nazwa, paths: sciezki, methods: metody, apps: [] }, { wolno: [409] });   // rola już jest: ścieżki zależą tylko od nazwy
const kontoSiem = (es, username, password) => es('POST', '/_logserver/accounts', { username, password, roles: [username, 'gui-access'], defaultrole: username, email: '' }, { wolno: [400, 409] })
  .then(() => es('PUT', '/_logserver/accounts', { username, password, roles: [username, 'gui-access'], defaultrole: username, email: '' }));

async function instaluj() {
  const es = esAdmin(), adm = soarAdmin();
  await es('PUT', '/_index_template/lo-gra', SIEM.SZABLON);
  const hasloEs = haslo();
  await rola(es, KONTO_SIEM, ['lo-*', '_bulk'], ['get', 'post', 'put', 'delete', 'head']);
  await kontoSiem(es, KONTO_SIEM, hasloEs);
  // Bot potrzebuje organizacji „domowej": ta jest pusta i służy tylko do tego.
  await adm('POST', '/api/v1/organisation', { name: 'lo-rezyser', description: 'Linia Obrony: konto techniczne gry' }, { wolno: [400] });
  await adm('POST', '/api/v1/user', { login: BOT, name: 'Reżyser incydentu', organisation: 'lo-rezyser', profile: 'org-admin' }, { wolno: [400] });
  const klucz = await adm('POST', `/api/v1/user/${BOT}/key/renew`, {});
  fs.mkdirSync(path.dirname(KONF), { recursive: true });
  fs.writeFileSync(KONF, [`LO_DANE=${DANE}`, 'LO_PORT=31700', `LO_SIEM_URL=${URL_ES}`, `LO_SIEM_USER=${KONTO_SIEM}`, `LO_SIEM_HASLO=${hasloEs}`, `LO_SOAR_URL=${URL_SOAR}`, `LO_SOAR_KLUCZ=${klucz}`, ''].join('\n'), { mode: 0o600 });
  console.log(`Gotowe: ${KONF}`);
}

async function dodaj(gracz) {
  if (!/^[a-z][a-z0-9]{1,15}$/.test(gracz || '') || gracz === 'rezyser') throw new Error('Nazwa gracza: 2–16 znaków, małe litery bez polskich znaków i cyfry, na początku litera.');
  const g = gracze();
  if (g[gracz]) throw new Error(`Gracz ${gracz} już jest. Najpierw: lo-gra usun ${gracz}`);
  const org = `lo-${gracz}`, login = `${gracz}@lo.local`, pass = haslo(), klucz = crypto.randomBytes(32).toString('base64url'), sol = crypto.randomBytes(16).toString('hex');
  const es = esAdmin(), adm = soarAdmin();

  await rola(es, org, [`${org}-*`], ['get', 'post', 'head']);
  await kontoSiem(es, org, pass);
  await SIEM.przygotuj(es, gracz);

  await adm('POST', '/api/v1/organisation', { name: org, description: `Linia Obrony: gracz ${gracz}` }, { wolno: [400] });
  await adm('POST', '/api/v1/user', { login: BOT, name: 'Reżyser incydentu', organisation: org, profile: 'org-admin' }, { wolno: [400] });
  await adm('POST', '/api/v1/user', { login, name: gracz, organisation: org, profile: 'analyst' }, { wolno: [400] });
  await adm('POST', `/api/v1/user/${login}/password/set`, { password: pass });

  // Cortex nie kasuje organizacji, tylko ją blokuje. Gracz o nazwie, która już kiedyś była, dostaje
  // więc starą, zablokowaną organizację i bez tego kroku jej klucz jest odrzucany.
  const oc = `${URL_CORTEX}/organization/${org}`, stara = await json(oc, kluczCortexa(), 'GET', undefined, [404]);
  if (stara?.status === 'Locked') await json(oc, kluczCortexa(), 'PATCH', { status: 'Active' });

  // Konto bota w Cortexie zakłada sam SOAR przy pierwszym pytaniu o respondery organizacji.
  const b = bot(org), C = kluczCortexa();
  await b('POST', '/api/connector/cortex/responder/_search', { query: {} }, { wolno: [400, 404, 500] });
  const kc = await poczekaj('konto bota w Cortexie', async () => { const k = await json(`${URL_CORTEX}/user/${encodeURIComponent(`${BOT}@${org}`)}/key`, C); return typeof k === 'string' && k.length > 20 && k; });
  const sa = await json(`${URL_CORTEX}/organization/responder`, kc);
  // Po przerwanej próbie responder mógł zostać ze starym kluczem: zakładamy go od nowa.
  for (const r of sa) if (r.name === 'RunWorkflow_1_1') await json(`${URL_CORTEX}/responder/${r.id}`, kc, 'DELETE');
  await json(`${URL_CORTEX}/organization/responder/RunWorkflow_1_1`, kc, 'POST', { name: 'RunWorkflow_1_1', configuration: { url: `${URL_N8N}/webhook/${PB.sciezkaRoutera(gracz)}`, api_key: klucz, VerifySSL: false }, jobCache: 0, jobTimeout: 5 });

  const f = new FormData();
  f.append('file', new Blob([JSON.stringify(PB.workflowy(gracz, URL_GRY))], { type: 'application/json' }), 'lo.json');
  f.append('active', 'true');
  const im = await b('POST', '/api/v1/n8n/workflows/import', f);
  const zle = (im.workflows || []).filter(w => w.activationError);
  if (zle.length) throw new Error(`Playbooki się nie włączyły: ${JSON.stringify(zle)}`);
  for (const s of PB.szablony(gracz)) await b('POST', '/api/v1/caseTemplate', s, { wolno: [400] });

  // Logserver wczytuje nowe role cyklicznie (około minuty). Czekamy, bo do tego czasu gracz dostaje
  // 403 na własnych logach i w grze na czas uznałby to za awarię.
  console.log('Czekam, aż SIEM uzna nowe konto (do 3 minut)…');
  await poczekaj('uprawnienia w SIEM-ie', async () => (await fetch(`${URL_ES}/${SIEM.indeks(gracz, 'siem')}/_count`, { headers: { authorization: `Basic ${Buffer.from(`${org}:${pass}`).toString('base64')}` } })).ok, 360);

  g[gracz] = { org, login, sol, skrot: crypto.scryptSync(pass, sol, 32).toString('hex'), klucz_playbookow: crypto.createHash('sha256').update(klucz).digest('hex') };
  zapiszGraczy(g);
  console.log([`Gracz ${gracz} gotowy. Hasło pokazuję tylko raz.`, `  Centrum incydentu:  /lo/      ${gracz}`, `  SOAR:               /base/    ${login}`, `  SIEM:               ${org}   (indeksy ${org}-*)`, `  Hasło (wspólne):    ${pass}`].join('\n'));
}

async function n8n() {
  const u = zPliku(K + 'n8n.conf', /username\s*=\s*"?([^"\n]+)"?/), p = zPliku(K + 'n8n.conf', /password\s*=\s*"?([^"\n]+)"?/);
  const r = await fetch(`${URL_N8N}/rest/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ emailOrLdapLoginId: u, email: u, password: p }) });
  if (!r.ok) throw new Error(`n8n: logowanie ${r.status}`);
  const cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  return async (metoda, s) => { const x = await fetch(URL_N8N + s, { method: metoda, headers: { cookie, 'content-type': 'application/json' }, body: metoda === 'POST' ? '{}' : undefined }); return x.status; };
}

async function usun(gracz) {
  const g = gracze();
  if (!/^[a-z][a-z0-9]{1,15}$/.test(gracz || '') || gracz === 'rezyser') throw new Error('Podaj nazwę gracza.');
  const org = `lo-${gracz}`, es = esAdmin(), adm = soarAdmin(), raport = [];
  const krok = async (co, f) => { try { await f(); raport.push(`  ok    ${co}`); } catch (e) { raport.push(`  BŁĄD  ${co}: ${e.message}`); } };
  delete g[gracz]; zapiszGraczy(g);
  fs.rmSync(path.join(DANE, 'sesje', `${gracz}.json`), { force: true });
  await krok('playbooki', async () => { const n = await n8n(); for (const w of PB.workflowy(gracz, URL_GRY)) { if (await n('GET', `/rest/workflows/${w.id}`) !== 200) continue; await n('POST', `/rest/workflows/${w.id}/archive`); const s = await n('DELETE', `/rest/workflows/${w.id}`); if (![200, 204, 404].includes(s)) throw new Error(`${w.name}: ${s}`); } });
  await krok('konto w SOAR-ze', () => adm('DELETE', `/api/v1/user/${gracz}@lo.local/force?organisation=${org}`, undefined, { wolno: [404] }));
  await krok('organizacja w SOAR-ze', () => adm('DELETE', `/api/v1/organisation/${org}?force=true`, undefined, { wolno: [404] }));
  await krok('organizacja w Cortexie', () => json(`${URL_CORTEX}/organization/${org}`, kluczCortexa(), 'DELETE', undefined, [404]));
  await krok('indeksy w SIEM-ie', async () => { for (const co of ['siem', 'alerty']) await es('DELETE', `/${SIEM.indeks(gracz, co)}`, undefined, { wolno: [404] }); });
  await krok('konto w SIEM-ie', () => es('DELETE', '/_logserver/accounts', { username: org }, { wolno: [404] }));
  await krok('rola w SIEM-ie', () => es('DELETE', '/_logserver/constraints', { roles: org }, { wolno: [404] }));
  console.log([`Usunięto gracza ${gracz}:`, ...raport].join('\n'));
  if (raport.some(r => r.includes('BŁĄD'))) process.exitCode = 1;
}

function lista() {
  for (const n of Object.keys(gracze())) {
    const f = path.join(DANE, 'sesje', `${n}.json`), m = fs.existsSync(f) && JSON.parse(fs.readFileSync(f, 'utf8'));
    console.log(`${n.padEnd(16)} ${m ? `${m.poziom}, start ${new Date(m.t0).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}, wysłano logów ${m.wyslane.logi}, alertów ${m.wyslane.alerty}, ruchów ${m.ops.length}` : 'jeszcze nie grał(a)'}`);
  }
}

const [, , co, kto] = process.argv;
Promise.resolve({ instaluj, dodaj, usun, lista }[co]?.(kto) ?? (co in { instaluj, dodaj, usun, lista } ? null : console.log('lo-gra instaluj | dodaj <gracz> | usun <gracz> | lista')))
  .catch(e => { console.error(`Błąd: ${e.message}${co === "dodaj" && !e.message.includes("już jest") ? `\nZrobiona część została na maszynie. Sprzątnie ją: lo-gra usun ${kto}` : ""}`); process.exit(1); });
