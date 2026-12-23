// Serwer incydentu na godzinę naprawdę uruchomiony, z atrapą SIEM-a i SOAR-a: co zostaje po grze i co znika z pamięci.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');

const J = { 'content-type': 'application/json' }, spij = ms => new Promise(ok => setTimeout(ok, ms));
const nasluch = obsluga => new Promise(ok => { const s = http.createServer(async (q, r) => { let c = ''; for await (const x of q) c += x; r.setHeader('content-type', 'application/json'); const o = obsluga(q, c); r.statusCode = o?.kod || 200; r.end(JSON.stringify(o?.kod ? {} : o || {})); }).listen(0, '127.0.0.1', () => ok(s)); });
const doczekaj = async (co, f, s = 15) => { for (let i = 0; i < s * 10; i++) { const w = await f(); if (w) return w; await spij(100); } assert.fail(`nie doczekałem się: ${co}`); };

test('po grze: historia tylko do odczytu, gra poza pamięcią, a restart i nowa gra działają', { timeout: 60000 }, async t => {
  const dane = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-')), siem = [], soar = []; let nr = 1, padSoar = 1;
  const es = await nasluch((q, c) => { siem.push([q.method, q.url, c]); return q.url === '/_bulk' ? { errors: false } : {}; });
  const so = await nasluch((q, c) => { soar.push([q.method, q.url, c]);
    if (c.includes('read-only') && padSoar-- > 0) return { kod: 500 };   // pierwsza próba się nie udaje: serwer ma ponowić
    return q.url === '/api/v1/query' ? (c.includes('listCase') ? [{ _id: '~5', tags: [] }] : []) : { _id: `~${nr++}` }; });
  const h = crypto.scryptSync('haslo-testowe1', 's', 32).toString('hex');
  fs.writeFileSync(path.join(dane, 'gracze.json'), JSON.stringify({ ala: { org: 'lo-ala', login: 'ala@lo.local', sol: 's', skrot: h, klucz_playbookow: 'x'.repeat(64) } }));
  fs.writeFileSync(path.join(dane, 'admini.json'), JSON.stringify({ szef: { sol: 's', skrot: h } }));
  const port = await new Promise(ok => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); }), U = `http://127.0.0.1:${port}/lo/api/`;
  let gra, ciastko;
  const start = async () => {
    gra = spawn(process.execPath, [path.join(__dirname, '../incydent/serwer.js')], { env: { ...process.env, LO_DANE: dane, LO_PORT: port, LO_SIEM_URL: `http://127.0.0.1:${es.address().port}`, LO_SIEM_USER: 'x', LO_SIEM_HASLO: 'x', LO_SOAR_URL: `http://127.0.0.1:${so.address().port}`, LO_SOAR_KLUCZ: 'x' } });
    let wyjscie = ''; gra.stdout.on('data', x => { wyjscie += x; });
    await doczekaj('start serwera', () => /gier: \d/.test(wyjscie));
    const zle = await fetch(`${U}login`, { method: 'POST', headers: J, body: JSON.stringify({ nick: 'ala', haslo: 'nie to hasło' }) }); assert.equal(zle.status, 401);
    ciastko = (await fetch(`${U}login`, { method: 'POST', headers: J, body: JSON.stringify({ nick: 'ala', haslo: 'haslo-testowe1' }) })).headers.get('set-cookie').split(';')[0];
    return wyjscie;
  };
  const api = async (sciezka, cialo) => { const r = await fetch(U + sciezka, { method: cialo ? 'POST' : 'GET', headers: { ...J, cookie: ciastko }, body: cialo && JSON.stringify(cialo) }); return { kod: r.status, ...(await r.json()) }; };
  t.after(async () => { gra.kill(); es.close(); so.close(); es.closeAllConnections(); so.closeAllConnections(); await spij(200); fs.rmSync(dane, { recursive: true, force: true }); });

  await start();
  assert.equal((await api('start', { poziom: 'zaawansowany' })).kod, 200);
  const wynik = (await api('ruch', { op: 'koniec' })).stan.gra.koniec.wynik;
  const plik = path.join(dane, 'sesje', 'ala.json'), zapis = () => JSON.parse(fs.readFileSync(plik, 'utf8'));
  // Druga próba idzie po pół minuty, więc skracamy czekanie restartem: serwer ma dokończyć zamykanie także po nim.
  await doczekaj('odłożenie gry', () => zapis().koniec); await doczekaj('pierwsza próba', () => padSoar === 0);
  assert.equal(zapis().koniec.zamknieta, false);
  const po = await api('stan'); assert.equal(po.gra.koniec.wynik, wynik); assert.ok(po.gra.koniec.debrief.prawda.length); assert.ok(po.siem.wzorce.includes('vpn'));
  const ruch = await api('ruch', { op: 'decyzja', id: 'dyrektor' }); assert.equal(ruch.kod, 409); assert.match(ruch.blad, /zakończona/);

  gra.kill(); await spij(300);
  assert.match(await start(), /gier: 0/, 'zakończona gra nie wraca do pamięci');
  assert.equal((await api('stan')).gra.koniec.wynik, wynik);
  await doczekaj('historia tylko do odczytu', () => zapis().koniec.zamknieta, 40);
  for (const co of ['windows', 'edr', 'vpn', 'zapora', 'poczta', 'alerty']) assert.ok(siem.some(([m, u, c]) => m === 'PUT' && u === `/lo-ala-trudny-${co}/_settings` && JSON.parse(c).index.blocks.write === true), co);
  const profil = () => soar.filter(([m, u]) => m === 'PATCH' && u === '/api/v1/user/ala@lo.local').map(x => JSON.parse(x[2]));
  assert.deepEqual(profil().at(-1), { organisation: 'lo-ala', profile: 'read-only' });
  assert.ok(soar.some(([m, u, c]) => m === 'PATCH' && u === '/api/v1/case/~5' && JSON.parse(c).status === 'Resolved' && c.includes('tylko do odczytu')));

  // Jedna gra na poziom: trudna już była, łatwa jeszcze nie.
  const zostalo = s => Object.fromEntries(s.scenariusz.poziomy.map(p => [p.id, p.zostalo]));
  assert.deepEqual(zostalo(await api('stan')), { podstawowy: 1, zaawansowany: 0 });
  const druga = await api('start', { poziom: 'zaawansowany' }); assert.equal(druga.kod, 409); assert.match(druga.blad, /prowadząca/); assert.ok(zapis().koniec, 'odmowa niczego nie kasuje');
  const przed = siem.length, nowa = await api('start', { poziom: 'podstawowy' });
  assert.ok(!siem.slice(przed).some(([, u, c]) => u.includes('trudny') || c.includes('lo-ala-trudny')), 'łatwa gra nie rusza logów z trudnej');
  assert.equal(nowa.siem.indeks, 'lo-ala-latwy-*'); assert.equal(nowa.gra.koniec, null);
  assert.equal(profil().at(-1).profile, 'analyst'); assert.ok(!zapis().koniec);
  await api('ruch', { op: 'decyzja', id: 'dyrektor' });
  for (const poziom of ['podstawowy', 'zaawansowany', 'samouczek']) assert.match((await api('start', { poziom })).blad, /jeszcze trwa/, poziom);
  await api('ruch', { op: 'koniec' }); assert.equal((await api('start', { poziom: 'podstawowy' })).kod, 409);

  // Dodatkową grę daje tylko prowadzący. Otwarta przez pomyłkę i od razu porzucona nie przepada.
  assert.equal((await api('admin/gra', { nicki: ['ala'], poziom: 'zaawansowany' })).kod, 401);
  const gracza = ciastko; ciastko = (await fetch(`${U}login`, { method: 'POST', headers: J, body: JSON.stringify({ nick: 'szef', haslo: 'haslo-testowe1' }) })).headers.get('set-cookie').split(';')[0];
  assert.deepEqual((await api('admin/gra', { nicki: ['ala'], poziom: 'zaawansowany' })).gracze[0].zostalo, { podstawowy: 0, zaawansowany: 1 });
  ciastko = gracza; assert.equal((await api('start', { poziom: 'zaawansowany' })).kod, 200);
  assert.equal((await api('start', { poziom: 'samouczek' })).kod, 200); assert.equal(zostalo(await api('stan')).zaawansowany, 1);
});
