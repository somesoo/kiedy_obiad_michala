// Skrypt symulacji graczy na prawdziwym serwerze gry i atrapie SIEM-u, SOAR-a, Corteksa i n8n.
// Sprawdza skrypt, a nie wydajność: gracz ma sam znaleźć odpowiedzi w logach, a zgubione zadanie ma być w raporcie.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { playbooki } = require('../scenariusze/S02-piatek.godzina');

const nasluch = f => new Promise(ok => { const s = http.createServer(async (q, r) => { let c = ''; for await (const x of q) c += x; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(await f(q, c, r) ?? {})); }).listen(0, '127.0.0.1', () => ok(s)); });
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
const pole = (d, p) => p.split('.').reduce((o, k) => o?.[k], d);
// Tyle składni zapytań, ile używa skrypt: pole:"wartość", AND, NOT i nasza sieć.
const pasuje = (d, q) => !q || q.split(' AND ').every(w => { const [, nie, p, v] = /^(NOT )?([\w.]+):"([^"]+)"$/.exec(w), x = String(pole(d, p)), tak = v.includes('/') ? x.startsWith('10.20.') : x === v; return nie ? !tak : tak; });

test('symulacja: gracze sami rozwiązują incydent przez SOAR, a zgubione zadanie widać w raporcie', { timeout: 110000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-sym-')), docs = new Map(), h = crypto.scryptSync('haslo-testowe1', 's', 32).toString('hex');
  const NICKI = ['sym01', 'sym02'];
  fs.writeFileSync(path.join(dir, 'gracze.json'), JSON.stringify(Object.fromEntries(NICKI.map(n => [n, { org: `lo-${n}`, login: `${n}@lo.local`, sol: 's', skrot: h, klucz_playbookow: sha(n) }]))));
  fs.writeFileSync(path.join(dir, 'admini.json'), JSON.stringify({ szef: { sol: 's', skrot: h } }));
  const es = await nasluch((q, c) => {
    if (q.url === '/_bulk') { const l = c.trim().split('\n').map(JSON.parse); for (let i = 0; i < l.length; i += 2) { const n = l[i].index._index; docs.set(n, [...(docs.get(n) || []), l[i + 1]]); } return { errors: false }; }
    const m = /^\/([^/]+)\/_search$/.exec(q.url); if (!m) return {};
    const query = JSON.parse(c).query.bool.must[0]?.query_string.query, w = (docs.get(m[1]) || []).filter(d => pasuje(d, query)).sort((a, b) => (a['@timestamp'] < b['@timestamp'] ? 1 : -1));
    return { hits: { total: { value: w.length }, hits: w.slice(0, 200).map(_source => ({ _source })) } };
  });
  let nr = 1, port; const orgi = {}, org = q => (orgi[q.headers['x-organisation']] ??= { alerty: [], cele: [], profil: 'analyst', zadania: Object.entries(playbooki).map(([id, p]) => ({ _id: `~${nr++}`, title: p.nazwa, id })) }), zgubione = [];
  const so = await nasluch((q, c, r) => {
    const o = org(q), b = c ? JSON.parse(c) : {}, u = q.url.replace('/base', '');
    const gracza = !q.headers.authorization;   // konto gry ma klucz, a gracz sesję
    if (u === '/api/v1/login') { assert.equal(b.password, 'haslo-testowe1'); r.setHeader('set-cookie', ['SESJA=abc; Path=/', 'THEHIVE-XSRF-TOKEN=t1; Path=/']); return { login: b.user }; }
    if (gracza) { assert.match(q.headers.cookie, /SESJA=abc/); assert.equal(q.headers['x-thehive-xsrf-token'], 't1'); }
    if (u === '/api/v1/query') return { getCase: b.query[1]?._name === 'tasks' ? o.zadania : o.cele, listAlert: b.query[1] ? [] : o.alerty, listCase: [] }[b.query[0]._name];
    if (u === '/api/alert') { o.alerty.push({ _id: `~${nr++}`, title: b.title, date: b.date }); return o.alerty.at(-1); }
    if (/\/observable$/.test(u)) { o.cele.push({ _id: `~${nr++}`, data: b.data[0], dataType: b.dataType, ioc: true }); return {}; }
    if (u.includes('/responder/case_task/')) return [{ id: 'r1', name: 'RunWorkflow_1_1' }];
    if (u === '/api/connector/cortex/action') {
      const z = o.zadania.find(x => x._id === b.objectId), n = q.headers['x-organisation'].slice(3);
      if (z.id === 'odlacz-kopie' && n === 'sym02') { zgubione.push(n); return {}; }   // Cortex przyjął, ale zadanie nie doszło
      setTimeout(() => fetch(`http://127.0.0.1:${port}/soar/playbook/${z.id}`, { method: 'POST', headers: { authorization: `Bearer ${n}`, 'content-type': 'application/json' }, body: JSON.stringify({ zadanie: z._id, sprawa: '~99' }) }), 300);
      return {};
    }
    if (u.startsWith('/api/v1/user/') && q.method === 'PATCH') { o.profil = b.profile; return {}; }
    if (u === '/api/v1/user/current') return { profile: o.profil };
    return { _id: '~99' };
  });
  port = await new Promise(ok => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const A = s => `http://127.0.0.1:${s.address().port}`;
  const serwer = spawn(process.execPath, [path.join(__dirname, '../incydent/serwer.js')], { env: { ...process.env, LO_DANE: dir, LO_PORT: port, LO_SIEM_URL: A(es), LO_SIEM_USER: 'x', LO_SIEM_HASLO: 'x', LO_SOAR_URL: `${A(so)}/base`, LO_SOAR_KLUCZ: 'x' } });
  t.after(async () => { serwer.kill(); for (const s of [es, so]) { s.close(); s.closeAllConnections(); } await new Promise(ok => setTimeout(ok, 300)); fs.rmSync(dir, { recursive: true, force: true }); });
  await new Promise(ok => serwer.stdout.once('data', ok));

  // Pierwsza gra już się odbyła: skrypt ma poprosić prowadzącego o następną.
  fs.mkdirSync(path.join(dir, 'wyniki')); fs.writeFileSync(path.join(dir, 'wyniki', 'stara.json'), JSON.stringify({ gracz: 'sym01', poziom: 'zaawansowany', start: 1, kiedy: 1, wynik: 5 })); fs.writeFileSync(path.join(dir, 'wyniki', 'stara2.json'), JSON.stringify({ gracz: 'sym02', poziom: 'zaawansowany', start: 1, kiedy: 1, wynik: 5 }));
  const sym = spawn(process.execPath, [path.join(__dirname, '../incydent/symulacja.js'), 'graj', '--latwe=0', '--trudne=2', '--rozrzut=0', '--szturm=2', '--skala=0.02', '--zgubione=6'], { cwd: dir, env: { ...process.env, LO_SYM_GRA: `http://127.0.0.1:${port}`, LO_SYM_HASLO: 'haslo-testowe1', LO_SYM_SOAR: `${A(so)}/base`, LO_SYM_ADMIN: 'szef', LO_SYM_ADMIN_HASLO: 'haslo-testowe1' } });
  let wy = ''; sym.stdout.on('data', x => { wy += x; }); sym.stderr.on('data', x => { wy += x; });
  const kod = await new Promise(ok => sym.on('exit', ok));
  const zapis = n => JSON.parse(fs.readFileSync(path.join(dir, 'sesje', `${n}.json`), 'utf8'));
  const m = zapis('sym01'); assert.ok(m.koniec, wy);
  const u = m.koniec.gra.ustalenia.filter(x => x.ustalone).map(x => x.id); assert.ok(u.includes('konto') && u.includes('stacja'), `${u}\n${wy}`);
  const uruchomione = new Set(m.ops.filter(o => o.op === 'playbook' && o.cele).map(o => o.id));
  for (const id of ['odlacz-kopie', 'blokada-konta', 'izolacja-hosta', 'blokada-adresu', 'zabezpiecz-dowody']) assert.ok(uruchomione.has(id), `${id}\n${wy}`);
  assert.ok(!m.koniec.gra.koniec.kary.some(k => !k.cel.includes('ZAL-REJ-01')), 'jedyny zdrowy cel to ten ze szturmu');
  assert.equal(zgubione.length, 1); assert.equal(kod, 1);
  assert.match(wy, /kliknięcie w SOAR-ze → gra .* 1  ŹLE: są błędy/); assert.match(wy, /1× kliknięcie w SOAR-ze → gra: ZGUBIONE.*sym02/);
  assert.match(wy, /szturm: kliknięcie → gra +2 .* 0  dobrze/); assert.match(wy, /SOAR tylko do odczytu po grze +2 .* 0  ok/);
  assert.ok(!/BRAK POMIARU/.test(wy), wy); assert.match(wy, /Wyniki, zaawansowany: .*2 gier/);
});
