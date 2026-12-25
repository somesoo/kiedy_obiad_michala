// Incydent na godzinę: silnik, scenariusz S02 i to, co trafia do SIEM-a, SOAR-a i n8n. Bez sieci.
const test = require('node:test');
const assert = require('node:assert/strict');
const X = require('../incydent/silnik');
const scen = require('../scenariusze/S02-piatek.godzina');
const { zagraj } = require('../incydent/proba');
const SIEM = require('../incydent/siem');
const PB = require('../incydent/playbooki');

const nowa = (poziom = 'podstawowy', seed = 'x') => X.nowy({ poziom, seed }, scen);
const ZIARNA = Array.from({ length: 12 }, (_, i) => `z${i}`);

test('ta sama sesja odtwarza się co do logu', () => {
  for (const poziom of X.POZIOMY) {
    const S = nowa(poziom, 'odtworzenie');
    for (const [t, op] of scen.automaty.pozno(S).filter(([t]) => t < 40)) { X.przesun(S, t); X.wykonaj(S, op); }
    X.przesun(S, 40);
    const R = X.odtworz(S.p, scen, JSON.parse(JSON.stringify(S.ops)), 40);
    for (const co of ['logi', 'alerty', 'wiadomosci', 'wyniki']) assert.deepEqual(R[co], S[co], co);
    assert.equal(R.szkody.gb, S.szkody.gb);
  }
});

test('wynik: wzorcowo wysoko, bezczynność niczego nie zalicza, półśrodki nisko', () => {
  for (const poziom of X.POZIOMY) for (const z of ZIARNA) {
    assert.ok(zagraj(poziom, 'wzorcowo', z).koniec.wynik >= 90);
    const b = zagraj(poziom, 'bezczynnie', z).koniec;
    assert.deepEqual(b.zasady.filter(x => x.czesc > 0).map(x => x.id), []);
    assert.ok(zagraj(poziom, 'polowicznie', z).koniec.wynik < 35);
    assert.ok(zagraj(poziom, 'wylacznik', z).koniec.wynik < 50);
  }
  const sr = p => ZIARNA.reduce((a, z) => a + zagraj(p, 'pozno', z).koniec.wynik, 0) / ZIARNA.length;
  assert.ok(sr('podstawowy') > sr('zaawansowany') + 5, 'zaawansowany jest trudniejszy przy tej samej grze');
});

test('nic nie pojawia się przed czasem', () => {
  const S = nowa();
  assert.ok(S.logi.every(l => l.t <= 0));
  let n = S.logi.length;
  for (let t = 1; t <= 50; t++) { X.przesun(S, t); assert.ok(S.logi.slice(n).every(l => l.t <= t + 1e-9 && l.t > t - 1.5), `minuta ${t}`); n = S.logi.length; }
});

test('odpowiedzi da się znaleźć w logach, które gracz już ma', () => {
  for (const z of ZIARNA) {
    const S = nowa('zaawansowany', z); X.przesun(S, 14);
    const maja = (f, v) => S.logi.some(l => f(l) === v);
    assert.ok(maja(l => l.event.code === '7045' && l.host.name === 'ZAL-FS01' && l.user.name, S.dane.adm));
    assert.ok(maja(l => l.destination?.ip, S.dane.c2b));
    assert.ok(maja(l => l.email?.attachments?.file.name, S.dane.zalacznik));
    assert.ok(maja(l => l.winlog?.logon.type === 5 && l.user.name, S.dane.svc));
    assert.equal(new Set(S.logi.filter(l => l.event.dataset === 'zapora.vpn' && l.user.name === S.dane.dostawca).map(l => l.source.ip)).size, 2);
    assert.ok(S.logi.some(l => l.host?.ip === S.logi.find(x => x.event.code === '4624' && x.t === -1).source.ip && l.host.name === S.dane.stacja));
  }
});

test('odcięcie jednego przyczółka przyspiesza napastnika, odcięcie obu go zatrzymuje', () => {
  // Zaawansowany, bo na podstawowym szyfrowanie bez pomocy gracza nie zdąży zacząć się w godzinę.
  const bez = nowa('zaawansowany'), jeden = nowa('zaawansowany'), oba = nowa('zaawansowany');
  X.przesun(jeden, 8); X.wykonaj(jeden, { op: 'playbook', id: 'izolacja-hosta', cele: ['ZAL-FS01'] });
  X.przesun(oba, 4); X.wykonaj(oba, { op: 'playbook', id: 'izolacja-hosta', cele: ['ZAL-FS01', oba.dane.stacja] });
  X.wykonaj(oba, { op: 'playbook', id: 'blokada-konta', cele: [oba.dane.dostawca] });
  for (const S of [bez, jeden, oba]) X.przesun(S, 59);
  assert.ok(jeden.szyfrowanieOd < bez.szyfrowanieOd);
  assert.equal(oba.szyfrowanieOd, null);
  assert.ok(oba.logi.some(l => l.event.action === 'vpn-login' && l.event.outcome === 'failure'), 'nieudany powrót widać w logach');
});

test('po izolacji host milczy w sieci', () => {
  const S = nowa(); X.przesun(S, 5); X.wykonaj(S, { op: 'playbook', id: 'izolacja-hosta', cele: ['zal-fs01.zalesie.local'] }); X.przesun(S, 7);
  const n = S.logi.length; X.przesun(S, 50);
  assert.ok(!S.logi.slice(n).some(l => l.source?.ip === scen.hosty['ZAL-FS01'].ip && l.event.action === 'allow'));
});

test('playbook: brak celu, obcy cel, powtórka, adres wewnętrzny', () => {
  const S = nowa(); X.przesun(S, 2);
  assert.equal(X.wykonaj(S, { op: 'playbook', id: 'izolacja-hosta', cele: [] }).ok, false);
  assert.equal(X.wykonaj(S, { op: 'playbook', id: 'izolacja-hosta', cele: ['NIE-MA'] }).ok, false);
  assert.equal(X.wykonaj(S, { op: 'playbook', id: 'blokada-adresu', cele: ['10.20.1.20'] }).ok, false);
  assert.equal(X.wykonaj(S, { op: 'playbook', id: 'blokada-konta', cele: [`ZALESIE\\${S.dane.adm}`] }).ok, true);
  assert.equal(X.wykonaj(S, { op: 'playbook', id: 'blokada-konta', cele: [S.dane.adm] }).ok, false);
  assert.throws(() => X.wykonaj(S, { op: 'playbook', id: 'constructor', cele: [] }), e => e.odmowa);
});

test('odtworzenie przy obecnym napastniku kończy się drugim szyfrowaniem', () => {
  const S = nowa('zaawansowany'); X.przesun(S, 48);
  X.wykonaj(S, { op: 'playbook', id: 'odtworz-z-kopii', cele: ['ZAL-KSG-02'] });
  assert.equal(S.wyniki.at(-1).ok, false, 'kopie skasowane');
  const T = nowa('zaawansowany'); X.przesun(T, 15); X.wykonaj(T, { op: 'playbook', id: 'odlacz-kopie', cele: [] }); X.przesun(T, 48);
  X.wykonaj(T, { op: 'playbook', id: 'odtworz-z-kopii', cele: ['ZAL-KSG-02'] }); X.przesun(T, 57); X.przesun(T, 59.5);
  assert.ok(T.zaszyfrowane.has('ZAL-KSG-02'));
});

test('jeden telefon naraz; podpowiedź go zajmuje; zła odpowiedź kosztuje minutę', () => {
  const S = nowa(); X.przesun(S, 1);
  X.wykonaj(S, { op: 'podpowiedz', id: 'konto' });
  assert.throws(() => X.wykonaj(S, { op: 'decyzja', id: 'dyrektor' }), e => e.odmowa);
  assert.equal(X.wykonaj(S, { op: 'ustalenie', id: 'konto', odpowiedz: 'admin' }).zgadza, false);
  assert.throws(() => X.wykonaj(S, { op: 'ustalenie', id: 'konto', odpowiedz: S.dane.adm }), e => e.odmowa);
  X.przesun(S, 2.25);
  assert.equal(X.wykonaj(S, { op: 'ustalenie', id: 'konto', odpowiedz: S.dane.adm }).zgadza, true);
});

test('podstawowy: jeden zablokowany adres rozjusza napastnika i kosztuje, a odcięcie wszystkiego naraz nie', () => {
  const pb = (id, ...cele) => ({ op: 'playbook', id, cele });
  const gra = (z, blad, reszta) => {
    const S = nowa('podstawowy', z), d = S.dane, ruchy = scen.automaty.wzorcowo(S).filter(([, o]) => o.op !== 'playbook').map(([t, o]) => [o.id === 'zalacznik' ? 30 : t, o]);   // to pytanie pada dopiero po odcięciu
    if (blad) ruchy.push([12, pb('blokada-adresu', d[blad])]);
    ruchy.push([reszta, pb('odlacz-kopie')], [reszta, pb('blokada-konta', d.adm, d.dostawca, d.svc)], [reszta, pb('izolacja-hosta', d.stacja, 'ZAL-FS01')], [reszta + 1, pb('zabezpiecz-dowody', d.stacja)], [reszta + 2, pb('blokada-adresu', d.c2a, d.c2b, d.ip_vpn)]);
    for (const [t, o] of ruchy.sort((a, b) => a[0] - b[0])) { X.przesun(S, t); X.wykonaj(S, o); }
    return X.przesun(S, 60);
  };
  for (const z of ZIARNA.slice(0, 4)) {
    const dobrze = gra(z, null, 16); assert.equal(dobrze.sploszony, null); assert.ok(dobrze.koniec.obrona >= 95);
    for (const blad of ['c2a', 'c2b', 'ip_vpn']) {
      const S = gra(z, blad, 16); assert.equal(S.sploszony, 13, blad); assert.equal(S.szyfrowanieOd, 15, blad);
      assert.ok(S.koniec.obrona <= 90, `${blad}: ${S.koniec.obrona}`); assert.ok(S.wiadomosci.some(w => w.t === 13 && /przyspieszył/.test(w.tekst)));
      assert.ok(gra(z, blad, 22).koniec.obrona <= 65, 'zwlekanie po błędzie kosztuje dużo więcej');
    }
    // Drugi komputer odcinany chwilę po pierwszym to nadal jedno działanie.
    const S = nowa('podstawowy', z); X.przesun(S, 5); X.wykonaj(S, pb('izolacja-hosta', 'ZAL-FS01')); X.przesun(S, 5.5); X.wykonaj(S, pb('izolacja-hosta', S.dane.stacja)); X.przesun(S, 8); assert.equal(S.sploszony, null);
  }
});
test('podstawowy: napastnik przyspiesza sam co 10 minut, wysyłka i szyfrowanie mieszczą się w godzinie', () => {
  for (const z of ZIARNA) {
    const S = nowa('podstawowy', z); X.przesun(S, 11); assert.ok(S.alertWyciek, 'wysyłkę widać wcześnie'); assert.ok('decyzja:iod' in S.odkryte, 'telefon do inspektora razem z wysyłką');
    X.przesun(S, 19.75); assert.equal(S.zaszyfrowane.size, 0); X.przesun(S, 20); assert.deepEqual([...S.zaszyfrowane.keys()], ['ZAL-KSG-02'], 'pierwszy nie jest systemem medycznym');
    X.przesun(S, 59); assert.ok(S.zaszyfrowane.has('ZAL-HIS01'));
  }
  const iod = t => { const S = nowa(); X.przesun(S, t); X.wykonaj(S, { op: 'decyzja', id: 'iod' }); X.przesun(S, 60); return S.koniec.zasady.find(x => x.id === 'iod').czesc; };
  assert.equal(iod(12), 1); assert.equal(iod(40), 0.5, 'inspektora zawiadamia się od razu');
});
test('podstawowy: pytanie o załącznik jest na koniec, a pytania dochodzą po kolei', () => {
  const S = nowa(), sa = () => X.widok(S).ustalenia.map(u => u.id), odp = (id, k) => X.wykonaj(S, { op: 'ustalenie', id, odpowiedz: S.dane[k] });
  X.przesun(S, 2); odp('konto', 'adm'); assert.deepEqual(sa().sort(), ['konto', 'stacja']); odp('stacja', 'stacja'); assert.ok(!sa().includes('zalacznik'));
  X.przesun(S, 5); X.wykonaj(S, { op: 'playbook', id: 'izolacja-hosta', cele: [S.dane.stacja, 'ZAL-FS01'] }); X.przesun(S, 7); assert.ok(sa().includes('zalacznik'));
  const N = nowa(); X.przesun(N, 39); assert.ok(!('pytanie:zalacznik' in N.odkryte)); X.przesun(N, 40); assert.ok('pytanie:zalacznik' in N.odkryte, 'bezpiecznik');
});
test('poczta i VPN: dużo uczciwych załączników, a szukane konto nie jest na górze i wejść stale przybywa', () => {
  for (const poziom of X.POZIOMY) for (const z of ZIARNA) {
    const S = nowa(poziom, z), pliki = l => l.email?.attachments?.file.name, vpn = () => S.logi.filter(l => l.event.dataset === 'zapora.vpn').sort((a, b) => b.t - a.t);
    assert.ok(new Set(S.logi.filter(pliki).map(l => pliki(l).split('.').pop())).size >= 7, 'rodzaje plików');
    assert.ok(S.logi.filter(l => pliki(l) && l.email.to.address.startsWith(S.dane.ofiara)).length >= 6, 'ofiara dostała też zwykłe pliki');
    assert.equal(new Set(S.logi.filter(l => pliki(l) === S.dane.zalacznik).map(l => l.email.from.address)).size, 1);
    const start = vpn(); assert.ok(start.length >= 70); assert.ok(start.findIndex(l => l.source.ip === S.dane.ip_vpn) >= 10);
    X.przesun(S, 20); const po = vpn().length; assert.ok(po >= start.length + 4, `${po - start.length} nowych`); X.przesun(S, 59); assert.ok(vpn().length < 200, 'mieści się w oknie SIEM-u');
  }
});

test('mgła wojny: widok gracza nie zdradza odpowiedzi, a opcje nie mają ocen', () => {
  for (const poziom of X.POZIOMY) {
    const S = nowa(poziom); X.przesun(S, 3);
    const w = JSON.stringify(X.widok(S));
    for (const k of ['adm', 'svc', 'dostawca', 'stacja', 'c2a', 'c2b', 'ip_vpn', 'zalacznik']) assert.ok(!w.includes(S.dane[k]), k);
  }
  for (const x of [...Object.values(scen.decyzje), ...Object.values(scen.playbooki)]) for (const f of ['ocena', 'pkt', 'punkty']) assert.ok(!(f in x));
});

test('logi: bez podpisu „to atak", adresy tylko dokumentacyjne albo wewnętrzne', () => {
  const S = zagraj('zaawansowany', 'bezczynnie', 'adresy');
  const tekst = JSON.stringify(S.logi);
  assert.doesNotMatch(tekst, /napastnik|atakuj|złośliw|przyczółek/i);
  for (const ip of new Set(tekst.match(/\b\d+\.\d+\.\d+\.\d+\b/g))) assert.match(ip, /^(10\.20\.|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.|127\.0\.0\.1$)/);
});

test('SIEM: dokument ma prawdziwy czas, stałe id i organizację gracza', () => {
  const S = nowa(), sesja = { id: 'abc', gracz: 'ala', t0: Date.parse('2026-12-22T20:00:00Z') };
  const d = SIEM.dokument(sesja, S.logi.at(-1));
  assert.ok(Date.parse(d['@timestamp']) <= sesja.t0);
  assert.equal(d.event.id, `abc-${S.logi.length - 1}`);
  assert.equal(d.organization.id, 'ala');
  assert.equal(SIEM.indeks({ gracz: 'ala', poziom: 'podstawowy' }, 'siem'), 'lo-ala-latwy-siem');
});

test('n8n i szablony: każdy playbook ma workflow, a zadania wskazują istniejące', () => {
  const wf = PB.workflowy('ala', 'http://127.0.0.1:31700'), ids = new Set(wf.map(w => w.id));
  assert.equal(ids.size, Object.keys(scen.playbooki).length + 1);
  for (const w of wf) for (const [z, c] of Object.entries(w.connections)) for (const n of [z, c.main[0][0].node]) assert.ok(w.nodes.some(x => x.name === n));
  const podst = [...PB.szablonPodstawowy('ala').tasks, ...Object.keys(scen.zadania).map(id => PB.zadanie('ala', id))];
  for (const s of [{ tasks: podst }, ...PB.szablony('ala')]) assert.equal(s.tasks.filter(t => ids.has(t.workflowId)).length, Object.values(scen.playbooki).filter(p => !p.tylko || s.name?.includes(p.tylko)).length);
  assert.ok(!PB.workflowy('ola', 'x').some(w => ids.has(w.id)), 'playbooki graczy są rozłączne');
});

test('ustalone zostaje na ekranie z treścią, nieustalone nie zdradza odpowiedzi', () => {
  const S = nowa('podstawowy', 'ust');
  X.przesun(S, 11); X.wykonaj(S, { op: 'ustalenie', id: 'stacja', odpowiedz: ` ${S.dane.stacja} ` });
  const u = Object.fromEntries(X.widok(S).ustalenia.map(x => [x.id, x.odpowiedz]));
  assert.equal(u.stacja, S.dane.stacja);
  assert.equal(u.konto, null);
});

test('otwarte konto dostawcy: napastnik nie jest wyparty, a odtworzony HIS szyfruje drugi raz', () => {
  const S = nowa('podstawowy', 'drzwi');
  X.przesun(S, 1); X.wykonaj(S, { op: 'playbook', id: 'izolacja-hosta', cele: [S.dane.stacja, 'ZAL-FS01'] });
  X.przesun(S, 25); assert.ok(S.zaszyfrowane.has('ZAL-HIS01'));
  X.wykonaj(S, { op: 'playbook', id: 'odtworz-z-kopii', cele: ['ZAL-HIS01'] });
  X.przesun(S, 60);
  assert.equal(S.koniec.skutki['Napastnik na koniec'], 'nadal w sieci');
  assert.ok(S.zaszyfrowane.has('ZAL-HIS01'));
  const Z = nowa('podstawowy', 'drzwi');
  X.przesun(Z, 1); X.wykonaj(Z, { op: 'playbook', id: 'izolacja-hosta', cele: [Z.dane.stacja, 'ZAL-FS01'] });
  X.wykonaj(Z, { op: 'playbook', id: 'blokada-konta', cele: [Z.dane.dostawca] });
  X.przesun(Z, 60);
  assert.equal(Z.koniec.skutki['Napastnik na koniec'], 'odcięty');
});

// ── POZIOM ZAAWANSOWANY: wersje ataku, kary za szkodę, powrót napastnika, płatne podpowiedzi ──
const WERSJE = scen.poziomy.zaawansowany.wersje;
const trudna = (wersja, seed = 'x') => X.nowy({ poziom: 'zaawansowany', seed, wersja }, scen);
const graj = (S, ruchy) => { for (const [t, op] of [...ruchy].sort((a, b) => a[0] - b[0])) { X.przesun(S, t); X.wykonaj(S, op); } return X.przesun(S, 60); };
const pb = (id, ...cele) => ({ op: 'playbook', id, cele });

test('wersje ataku: każda ma ślady w logach, własny początek i da się wygrać na 100', () => {
  const pole = (S, f) => S.logi.filter(f);
  for (const z of ZIARNA) {
    const serwery = new Set();
    for (const w of WERSJE) {
      const S = trudna(w, z); serwery.add(S.serwer); X.przesun(S, 14);
      assert.ok(pole(S, l => l.event.code === '7045' && l.host.name === S.serwer && l.user.name === S.dane.adm).length, w);
      assert.equal(pole(S, l => l.event.code === '4624' && l.t === -1)[0].source.ip, S.stacje[S.dane.stacja].ip);
      const start = { zalacznik: l => l.email?.attachments?.file.name === S.poczatek, vpn: l => l.event.dataset === 'zapora.vpn' && l.user.name === S.poczatek, pendrive: l => l.process?.name === S.poczatek && l.host.name === S.dane.stacja }[w];
      assert.ok(pole(S, start).length, `${w}: początku nie ma w logach`);
      assert.ok(pole(S, l => l.source?.ip === scen.hosty[S.serwer].ip && l.destination?.ip === S.dane.c2b).length, 'wyciek');
      // Każde obce wejście ma w VPN dwa adresy, a uczciwe konta po jednym.
      const adresy = {}; for (const l of pole(S, l => l.event.dataset === 'zapora.vpn')) (adresy[l.user.name] ??= new Set()).add(l.source.ip);
      assert.deepEqual(Object.keys(adresy).filter(u => adresy[u].size > 1).sort(), S.wejscia.map(x => x.konto).sort());
      assert.equal(pole(S, l => l.process?.name === 'wscript.exe').length, w === 'zalacznik' ? 1 : 0, 'nieotwarty mail niczego nie uruchamia');
      assert.equal(graj(trudna(w, z), scen.automaty.wzorcowo(trudna(w, z))).koniec.wynik, 100, w);
    }
    assert.equal(serwery.size, 3);
  }
});
test('wersja nie zdradza się na ekranie, odtwarza się i nie powtarza dwa razy z rzędu', () => {
  for (const w of WERSJE) {
    const S = trudna(w); X.przesun(S, 3); const ekran = JSON.stringify(X.widok(S));
    for (const k of [S.poczatek, S.dane.stacja, S.dane.adm, S.wejscia[0].ip, `"${w}"`]) assert.ok(!ekran.includes(k), k);
    const P = trudna(w, 'odt'); graj(P, scen.automaty.pozno(P));
    const R = X.odtworz(P.p, scen, JSON.parse(JSON.stringify(P.ops)), 60);
    assert.deepEqual(R.logi, P.logi); assert.deepEqual(X.widok(R), X.widok(P));
  }
  for (const p of WERSJE) assert.deepEqual([0, 1].map(i => X.losujWersje(WERSJE, p, () => i)), WERSJE.filter(w => w !== p));
  const pytania = WERSJE.map(w => { const S = trudna(w); X.przesun(S, 16); return X.widok(S).ustalenia.find(u => u.id === 'zalacznik').pytanie; });
  assert.equal(new Set(pytania).size, 1, 'pytanie nie zdradza, która to wersja');
});
test('samo odcięcie nie wystarcza, a blokowanie na ślepo kosztuje', () => {
  for (const w of WERSJE) {
    const k = a => zagrajWersje(w, a).koniec;
    const o = k('odciecie'); assert.ok(o.wynik <= 60 && o.punkty.sledztwo === 0 && o.obrona >= 90, `${w}: ${o.wynik}`);
    const n = k('naoslep'); assert.equal(n.punkty.kary, 30); assert.equal(n.wynik, 70);
    assert.deepEqual(k('wzorcowo').kary, [], 'uzasadnione odcięcie nigdy nie jest karane');
  }
});
const zagrajWersje = (w, a) => { const S = trudna(w); return graj(S, scen.automaty[a](S).filter(([, op]) => op.id !== 'okup_nie')); };
test('kary: wysokość zależy od szkody, serwerownia tylko przed dowodami, szybkie cofnięcie oddaje połowę', () => {
  const S = trudna('zalacznik'); X.przesun(S, 1);
  X.wykonaj(S, pb('izolacja-hosta', 'ZAL-LAB01', 'ZAL-KSG-04', 'ZAL-BCK01', S.dane.stacja)); X.wykonaj(S, pb('blokada-konta', 't.kos', 'z.fil', S.dane.adm, S.dane.svc)); X.wykonaj(S, pb('blokada-adresu', '192.0.2.200', S.dane.c2a));
  X.przesun(S, 2.25);
  const ile = () => Object.fromEntries(S.kary.map(x => [x.cel, x.pkt - x.zwrot]));
  assert.deepEqual(ile(), { 'ZAL-LAB01': 10, 'ZAL-KSG-04': 5, 't.kos': 10, 'z.fil': 3, '192.0.2.200': 3 });
  assert.ok(!JSON.stringify(X.widok(S)).includes('"kary"'), 'kar nie widać przed końcem');
  assert.ok(S.wiadomosci.some(m => m.od.includes('SOR') && m.tekst.includes('zalogować')), 'lekarz dzwoni sam');
  assert.equal(X.wykonaj(S, pb('cofnij-blokade', 'n.duda')).ok, false, 'nie był zablokowany');
  X.wykonaj(S, pb('cofnij-blokade', 't.kos', 'zal-lab01')); X.przesun(S, 4);
  assert.ok(!S.konta.has('t.kos') && !S.izolowane.has('ZAL-LAB01') && S.konta.has(S.dane.adm));
  assert.equal(ile()['t.kos'], 5); assert.equal(ile()['ZAL-LAB01'], 5);
  assert.equal(X.wykonaj(S, pb('blokada-konta', 't.kos')).ok, true, 'cofnięte da się zablokować jeszcze raz');
  X.przesun(S, 12); X.wykonaj(S, pb('cofnij-blokade', 'ZAL-KSG-04')); X.przesun(S, 14); assert.equal(ile()['ZAL-KSG-04'], 5, 'po czasie bez zwrotu');
  for (const dowody of [false, true]) {
    const T = trudna('vpn'); X.przesun(T, 1); if (dowody) X.wykonaj(T, pb('zabezpiecz-dowody', T.serwer)); X.przesun(T, 7); X.wykonaj(T, { op: 'decyzja', id: 'wylacz' }); X.przesun(T, 11);
    assert.equal(T.kary.length, dowody ? 0 : 1);
  }
  const P = nowa('podstawowy'); X.przesun(P, 1); X.wykonaj(P, pb('izolacja-hosta', 'ZAL-LAB01')); X.przesun(P, 3);
  assert.equal(P.kary.length, 0); assert.match(P.relacje.at(-1).co.join(' '), /Ostrzeżenie: ZAL-LAB01/);
});
test('połowiczne odcięcie: napastnik wraca przez VPN z innego konta, chyba że konto jest już zamknięte', () => {
  for (const w of WERSJE) {
    const S = trudna(w); X.przesun(S, 1); X.wykonaj(S, pb('izolacja-hosta', S.dane.stacja)); X.przesun(S, 2.25); const n = S.logi.length; X.przesun(S, 4);
    const v = S.logi.slice(n).find(l => l.event.dataset === 'zapora.vpn' && !/^192\./.test(l.source.ip)); assert.equal(v.user.name, S.wejscia[0].konto); assert.equal(v.event.outcome, 'success');
    X.wykonaj(S, pb('izolacja-hosta', S.serwer)); X.przesun(S, 6); assert.equal(S.wypartyOd, null, 'został na kolejnym komputerze');
    X.wykonaj(S, pb('blokada-konta', ...S.wejscia.map(x => x.konto))); X.przesun(S, 8); assert.notEqual(S.wypartyOd, null);
    const T = trudna(w); X.przesun(T, 1); X.wykonaj(T, pb('blokada-konta', ...T.wejscia.map(x => x.konto))); X.przesun(T, 3); X.wykonaj(T, pb('izolacja-hosta', T.dane.stacja)); X.przesun(T, 8);
    assert.equal(T.furtkaUzyta, null); assert.ok(T.logi.some(l => l.event.action === 'vpn-login' && l.event.outcome === 'failure' && l.user.name === T.wejscia[0].konto), 'nieudaną próbę widać w logach');
  }
});
test('fałszywe tropy: podobne do prawdziwych, ale wyjaśnia je historia z poprzednich nocy, a prawdziwy nigdy nie jest fałszywy', () => {
  for (const w of WERSJE) {
    const S = trudna(w), dawne = S.logi.length; X.przesun(S, 14);
    const f = Object.fromEntries(S.alerty.filter(a => /^F/.test(a.id)).map(a => [a.id, a])); assert.deepEqual(Object.keys(f).sort(), ['F1', 'F2', 'F3', 'F4', 'F5']);
    const ip = f.F4.obs[1][1]; assert.equal(S.logi.slice(0, dawne).filter(l => l.destination?.ip === ip).length, 2);
    const kto = f.F5.obs[1][1]; assert.equal(S.logi.slice(0, dawne).filter(l => l.event.code === '7045' && l.user.name === kto).length, 2);
    assert.ok(!S.slady.has(f.F3.obs[0][1]));
    assert.match(scen.decyzje.informatyk.skutek(S), new RegExp(kto));
  }
  assert.ok(!X.widok(nowa()).decyzje.some(d => d.id === 'informatyk'));
});
test('podpowiedzi na zaawansowanym kosztują punkty raz, a treści płatnych zapytań nie ma w ściądze', () => {
  const S = trudna('zalacznik'), q = scen.sciaga.zapytania;
  assert.ok(X.sciaga(S).zapytania.every(([, x]) => x === null));
  for (let i = 0; i < 2; i++) assert.equal(X.wykonaj(S, { op: 'zapytanie', id: '7' }).zapytanie, q[7][1]);
  assert.equal(X.sciaga(S).zapytania[7][1], q[7][1]); assert.throws(() => X.wykonaj(S, { op: 'zapytanie', id: 'constructor' }), e => e.odmowa);
  for (const t of [1, 4, 8]) { X.przesun(S, t); X.wykonaj(S, { op: 'podpowiedz', id: 'konto' }); }
  assert.equal(S.koszty.reduce((a, k) => a + k.pkt, 0), 4);
  assert.equal(X.sciaga(nowa()).zapytania[7][1], q[7][1]); assert.throws(() => X.wykonaj(nowa(), { op: 'zapytanie', id: '7' }), e => e.odmowa);
  assert.ok(!X.sciaga(nowa()).playbooki.some(p => p.tylko)); assert.equal(X.sciaga(nowa()).dyzur, null);
  assert.ok(X.sciaga(S).dyzur.length && X.sciaga(S).kody.some(([k]) => k === '6416'));
});
// ── LUDZIE PRZERYWAJĄ: telefony, sztab, czat ──
const doDzwonka = (S, id, max = 58) => { while (S.t < max && S.tel.dzwoni?.id !== id) { X.przesun(S, S.t + 0.25); if (S.tel.dzwoni && S.tel.dzwoni.id !== id) X.wykonaj(S, { op: 'odrzuc', id: S.tel.dzwoni.id }); } return S.tel.dzwoni?.id === id; };
test('telefony: jeden naraz, z przerwami, najwyżej sześć, a na podstawowym cisza', () => {
  for (const w of WERSJE) for (const z of ZIARNA) {
    const S = trudna(w, z), start = [];
    for (let t = 0.25; t < 60; t += 0.25) { X.przesun(S, t); const d = S.tel.dzwoni; if (d && d.t !== start.at(-1)) { start.push(d.t); assert.ok(!S.linia); } }
    assert.ok(start.length >= 3 && start.length <= 6, `${w} ${z}: ${start.length}`); assert.ok(start[0] >= 4);
    for (let i = 1; i < start.length; i++) assert.ok(start[i] - start[i - 1] >= 3, 'za gęsto');
    assert.ok(S.czat.length >= 5); for (let i = 1; i < S.czat.length; i++) assert.ok(S.czat[i].t - S.czat[i - 1].t >= 1.5);
  }
  const P = nowa(); X.przesun(P, 59); assert.equal(P.tel.ile, 0); assert.equal(P.czat.length, 0); assert.equal(P.sztab, null); assert.equal(X.widok(P).telefon, null);
});
test('telefon: odebranie zajmuje linię, ale nie SOAR, oddzwonić można raz, a obcej rozmowy odebrać się nie da', () => {
  const S = trudna('vpn'); assert.ok(doDzwonka(S, 'dyrektor'));
  assert.throws(() => X.wykonaj(S, { op: 'odbierz', id: 'constructor' }), e => e.odmowa);
  X.wykonaj(S, { op: 'oddzwon', id: 'dyrektor' }); const t = S.t; assert.ok(doDzwonka(S, 'dyrektor')); assert.ok(S.t >= t + 5);
  assert.throws(() => X.wykonaj(S, { op: 'oddzwon', id: 'dyrektor' }), e => e.odmowa);
  X.wykonaj(S, { op: 'odbierz', id: 'dyrektor' }); assert.equal(S.linia.do - S.linia.od, 3);
  assert.throws(() => X.wykonaj(S, { op: 'decyzja', id: 'csirt' }), e => e.odmowa); assert.throws(() => X.wykonaj(S, { op: 'podpowiedz', id: 'konto' }), e => e.odmowa);
  assert.equal(X.wykonaj(S, pb('izolacja-hosta', S.dane.stacja)).ok, true, 'SOAR działa w trakcie rozmowy');
  X.przesun(S, S.t + 3); assert.notEqual(S.wykonane.dyrektor.t, null); assert.ok(X.widok(S).relacje.some(r => r.nazwa === 'Telefon: Dyrektor'));
});
test('dzwoń pierwszy: uprzedzeni nie przerywają, a zignorowani robią po swojemu', () => {
  const S = trudna('zalacznik'); X.przesun(S, 1); X.wykonaj(S, { op: 'decyzja', id: 'dyrektor' }); X.przesun(S, 3.25); X.wykonaj(S, { op: 'decyzja', id: 'papier' });
  for (const [t, id, o] of [[6.5, 'konto', S.dane.adm], [7, 'stacja', S.dane.stacja]]) { X.przesun(S, t); X.wykonaj(S, { op: 'ustalenie', id, odpowiedz: o }); }
  X.wykonaj(S, { op: 'decyzja', id: 'pracownik' }); X.przesun(S, 59);
  for (const id of ['dyrektor', 'oddzial', 'stacja']) assert.ok(!S.tel.byly[id], id);
  const Z = trudna('zalacznik'); X.przesun(Z, 1); X.wykonaj(Z, { op: 'ustalenie', id: 'konto', odpowiedz: Z.dane.adm }); X.przesun(Z, 2); X.wykonaj(Z, { op: 'ustalenie', id: 'stacja', odpowiedz: Z.dane.stacja });
  X.przesun(Z, 45); assert.equal(Z.tel.byly.stacja, 2, 'najpierw dzwoni drugi raz'); assert.ok(Z.wylaczone.has(Z.dane.stacja));
  assert.equal(X.wykonaj(Z, pb('zabezpiecz-dowody', Z.dane.stacja)).ok, false, 'pamięć przepadła');
  assert.ok(Z.sztab.t < 20 || Z.tel.byly.dyrektor === 2);
});
test('sztab: spotkanie zajmuje telefon, zastępca wystarcza tylko z wiedzą, a brak decyzji to zastępca', () => {
  const doSztabu = S => { while (S.sztab?.stan !== 'zaproszenie') X.przesun(S, S.t + 0.25); return S; };
  const A = doSztabu(trudna('pendrive')); assert.ok(X.widok(A).telefon.sztab); X.wykonaj(A, { op: 'sztab', id: 'ide' });
  assert.throws(() => X.wykonaj(A, { op: 'decyzja', id: 'csirt' }), e => e.odmowa); X.przesun(A, A.t + 4); assert.equal(A.sztab.stan, 'byl'); assert.throws(() => X.wykonaj(A, { op: 'sztab', id: 'ide' }), e => e.odmowa);
  X.przesun(A, 59); assert.ok(!A.tel.byly.dyrektor_po_sztabie);
  const B = doSztabu(trudna('pendrive')); X.przesun(B, B.t + 2.25); assert.equal(B.sztab.stan, 'zastepca'); assert.equal(B.sztab.malo, true);
  const C = trudna('pendrive'); graj(C, scen.automaty.wzorcowo(C)); assert.equal(C.sztab.malo, false); assert.ok(!C.tel.byly.dyrektor_po_sztabie); assert.equal(C.koniec.wynik, 100, 'kto dzwoni sam, nie musi odbierać');
});
test('rozmowy: odtwarzają się, nie zdradzają odpowiedzi ani racji, a wstęp mówi, że są ważne, bez liczb punktów', () => {
  for (const w of WERSJE) {
    const S = trudna(w, 'gada');
    for (let t = 0.5; t < 50; t += 0.5) { X.przesun(S, t); const d = X.widok(S).telefon; if (d.dzwoni && !d.zajete) X.wykonaj(S, { op: 'odbierz', id: d.dzwoni.id }); else if (d.sztab && !d.zajete) X.wykonaj(S, { op: 'sztab', id: 'ide' });
      const e = JSON.stringify(X.widok(S)); assert.ok(!e.includes('racja')); for (const k of [S.dane.adm, S.dane.stacja, S.dane.c2b, S.wejscia[0].konto, S.wejscia[0].ip]) assert.ok(!e.includes(k), k); }
    X.przesun(S, 50); const R = X.odtworz(S.p, scen, JSON.parse(JSON.stringify(S.ops)), 50); assert.deepEqual(X.widok(R), X.widok(S)); assert.deepEqual(R.logi, S.logi);
    X.wykonaj(S, { op: 'koniec' }); assert.ok(S.koniec.debrief.czat.some(c => c.racja) && S.koniec.debrief.czat.some(c => !c.racja));
  }
  const z = scen.poziomy.zaawansowany; assert.ok(z.rozmowy.punkty.length); assert.doesNotMatch(JSON.stringify([z.rozmowy.tytul, ...z.rozmowy.punkty, z.opis, z.na_start]), /punkt|pkt/i); assert.ok(!scen.poziomy.podstawowy.rozmowy);
});
test('zapominanie logów: gra, ekran i wskazówki bez zmian, a w pamięci zostaje garstka', () => {
  const okrojony = S => { X.zapomnij(S, S.logi.length); return S; }, ile = S => S.logi.filter(() => true).length;
  for (const z of ZIARNA.slice(0, 6)) {
    const A = X.nowy({ poziom: 'podstawowy', seed: z, czas_wskazowki: 0 }, scen), B = X.nowy({ poziom: 'podstawowy', seed: z, czas_wskazowki: 0 }, scen);
    for (let t = 1; t < 60; t++) {
      for (const S of [A, B]) X.przesun(S, t); okrojony(B);
      for (const k of scen.prowadzenie) for (const w of k.wskazowki) assert.deepEqual(w.logi?.(B), w.logi?.(A), `${k.id}, minuta ${t}`);
    }
    X.przesun(A, 60); X.przesun(B, 60); assert.deepEqual(X.widok(B), X.widok(A)); assert.equal(B.logi.length, A.logi.length);
    assert.ok(ile(B) < 600, `podstawowy: ${ile(B)}`);
    const C = trudna('vpn', z); for (let t = 5; t < 60; t += 5) { X.przesun(C, t); okrojony(C); } assert.ok(ile(C) < 700, `zaawansowany: ${ile(C)}`);
  }
});
test('cofnięcie blokady bierze ze sprawy tylko cele bez znacznika IOC', async () => {
  const SOAR = require('../incydent/soar.js'), o = [['t.kos', 'account', false], ['ZAL-FS01', 'hostname', true], ['192.0.2.9', 'ip', false], ['x.dll', 'filename', false], ['a', 'account', true], ['a', 'account', false]].map(([data, dataType, ioc]) => ({ data, dataType, ioc }));
  const api = async () => o;
  assert.deepEqual(await SOAR.cele(api, '~1', scen.playbooki['cofnij-blokade']), ['t.kos', '192.0.2.9']);
  assert.deepEqual(await SOAR.cele(api, '~1', scen.playbooki['izolacja-hosta']), ['ZAL-FS01']);
});

// Pliki frontu dzielą globalne nazwy: użycie nazwy z późniejszego pliku już przy wczytaniu kładzie cały ekran gry.
test('skrypty ekranu gry i SIEM-u wczytują się w swojej kolejności bez błędu', () => {
  const fs = require('node:fs'), vm = require('node:vm'), P = require('node:path').join(__dirname, '../incydent/public/');
  const atrapa = () => new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][Symbol.iterator] : atrapa()), set: () => true, apply: () => atrapa(), construct: () => atrapa() });
  for (const strona of ['index.html', 'siem.html']) {
    const swiat = vm.createContext(Object.fromEntries(['document', 'window', 'location', 'localStorage', 'Worker', 'addEventListener', 'setInterval', 'setTimeout', 'clearTimeout', 'fetch', 'performance', 'navigator', 'scrollTo', 'history'].map(k => [k, atrapa()])));
    for (const [, f] of fs.readFileSync(P + strona, 'utf8').matchAll(/<script src="([^"]+)"/g)) assert.doesNotThrow(() => vm.runInContext(fs.readFileSync(P + f, 'utf8'), swiat, { filename: f }), `${strona}: ${f}`);
  }
});
// ── MAPA ATAKU ──
const mapa = S => Object.fromEntries(X.widok(S).mapa.map(p => [p.id, p]));
const SEKRETY = S => [S.dane.adm, S.dane.svc, S.dane.stacja, S.poczatek, S.dane.c2b, S.wejscia[0].konto, S.wejscia[0].ip];
test('mapa na podstawowym: szare obszary od startu, bez odpowiedzi i bez zdarzeń, które jeszcze nie zaszły', () => {
  const S = nowa(), stany = () => Object.fromEntries(X.widok(S).mapa.map(p => [p.id, p.stan]));
  assert.deepEqual(stany(), { poczatek: 'obszar', stacja: 'obszar', konto: 'szukane', serwer: 'znane', wyciek: 'obszar', kopie: 'obszar', furtka: 'obszar' });
  for (let t = 0; t < 60; t += 0.5) {
    X.przesun(S, t); const w = X.widok(S), pytania = new Set(w.ustalenia.map(u => u.id));
    for (const p of w.mapa) {
      if (p.stan === 'obszar') assert.ok(p.nazwa && p.tresc === null && p.pytanie === null && !pytania.has(p.id === 'poczatek' ? 'zalacznik' : p.id), p.id);
      if (p.stan === 'szukane') assert.ok(p.tresc === null && pytania.has(p.pytanie), p.id);
      assert.notEqual(p.stan, 'pominiete');
    }
    const s = stany(); assert.equal('gpo' in s, !!S.gpo); assert.equal('szyfrowanie' in s, S.zaszyfrowane.size > 0); assert.equal(s.kopie === 'obszar', !S.bck); assert.equal('uslugowe' in s, pytania.has('uslugowe'));
    const e = JSON.stringify(w.mapa); for (const x of SEKRETY(S)) assert.ok(!e.includes(x), x);
  }
  const K = nowa(); X.przesun(K, 1); X.wykonaj(K, pb('odlacz-kopie')); X.przesun(K, 4); assert.equal(mapa(K).kopie.stan, 'zamkniete');
});
test('mapa na zaawansowanym: same fakty, połączone, bez luk i bez potwierdzania alertów', () => {
  const pytania = { konto: S => S.dane.adm, stacja: S => S.dane.stacja, zalacznik: S => S.poczatek, wyciek: S => S.dane.c2b, uslugowe: S => S.dane.svc, furtka: S => S.wejscia[0].konto }, ids = Object.keys(pytania);
  for (const w of WERSJE) {
    const B = trudna(w);
    for (let t = 0; t < 60; t += 0.5) { X.przesun(B, t); const m = X.widok(B).mapa; assert.deepEqual(m.map(p => p.id), B.zaszyfrowane.size ? ['serwer', 'szyfrowanie'] : ['serwer']); assert.ok(m.every(p => !p.pytanie)); }
    // Każdy możliwy zestaw ustaleń: pola nie nachodzą na siebie, a strzałka zawsze ma skąd wychodzić.
    for (let maska = 0; maska < 64; maska++) {
      const S = trudna(w); X.przesun(S, 16); const zna = ids.filter((_, i) => maska >> i & 1);
      for (const id of zna) X.wykonaj(S, { op: 'ustalenie', id, odpowiedz: pytania[id](S) });
      const m = X.widok(S).mapa, na = (k, r) => m.find(p => p.k === k && p.w === r);
      assert.equal(new Set(m.map(p => `${p.k},${p.w}`)).size, m.length, zna.join());
      assert.deepEqual(m.map(p => p.id).sort(), ['serwer', ...zna.map(id => (id === 'zalacznik' ? 'poczatek' : id)), ...(zna.includes('uslugowe') ? ['kopie'] : [])].sort());
      for (const p of m) {
        assert.ok(['znane', 'zamkniete'].includes(p.stan));
        if (p.strzalka) assert.ok(p.strzalka === 'lewo' ? na(p.k - 1, p.w) : p.strzalka === 'gora' ? na(p.k, p.w - 1) : na(p.k + 1, p.w), `${p.id}: ${zna}`);
        if (p.w > 1) assert.ok(m.some(x => x.w === p.w - 1), 'pusty wiersz zdradza lukę');
      }
    }
  }
});
test('mapa ataku: odpowiedź zapala pole, blokada je zamyka, a po grze luki wypełnia prawda', () => {
  for (const w of WERSJE) {
    const S = trudna(w); X.przesun(S, 1); X.wykonaj(S, { op: 'ustalenie', id: 'konto', odpowiedz: `ZALESIE\\${S.dane.adm}` });
    assert.equal(mapa(S).konto.stan, 'znane'); assert.ok(!mapa(S).stacja);
    X.wykonaj(S, pb('blokada-konta', S.dane.adm)); X.wykonaj(S, pb('izolacja-hosta', S.dane.stacja, S.serwer)); X.przesun(S, 2.25);
    assert.equal(mapa(S).konto.stan, 'zamkniete'); assert.equal(mapa(S).serwer.stan, 'zamkniete'); assert.ok(!mapa(S).stacja, 'trafiona blokada nie zdradza odpowiedzi');
    X.wykonaj(S, { op: 'koniec' });
    assert.equal(mapa(S).konto.stan, 'zamkniete'); assert.deepEqual([mapa(S).stacja.stan, mapa(S).stacja.tresc], ['pominiete', S.dane.stacja]); assert.equal(mapa(S).poczatek.tresc, S.poczatek);
    const T = trudna(w); graj(T, scen.automaty.wzorcowo(T)); assert.ok(!X.widok(T).mapa.some(p => ['obszar', 'szukane'].includes(p.stan)));
    for (const id of ['poczatek', 'stacja', 'konto', 'wyciek', 'furtka']) assert.notEqual(mapa(T)[id].stan, 'pominiete', id);
  }
});
const samouczek = require('../scenariusze/S02-samouczek.godzina');
test('samouczek: da się przejść, bez IOC mówi, co poprawić, odtwarza się i nie ma oceny', () => {
  const S = X.nowy({ poziom: 'samouczek', seed: 'nauka' }, samouczek);
  const slad = S.logi.filter(l => l.host.name === samouczek.KOMPUTER && l.event.code === '4624');
  assert.equal(slad.length, 1);
  X.wykonaj(S, { op: 'decyzja', id: 'informatyk' });
  assert.equal(X.wykonaj(S, { op: 'ustalenie', id: 'konto', odpowiedz: `ZALESIE\\${slad[0].user.name}` }).zgadza, true);
  assert.equal(X.wykonaj(S, { op: 'playbook', id: 'izolacja-hosta', cele: [] }).ok, false);
  assert.equal(X.wykonaj(S, { op: 'playbook', id: 'izolacja-hosta', cele: ['ZAL-HIS01'] }).ok, false);
  assert.equal(X.wykonaj(S, { op: 'playbook', id: 'izolacja-hosta', cele: [samouczek.KOMPUTER] }).ok, true);
  X.przesun(S, 5);
  assert.equal(X.widok(S).uslugi.at(-1).stan, 'odcięty');
  assert.ok(S.logi.some(l => l.event.dataset === 'edr.response'));
  assert.deepEqual(X.odtworz(S.p, samouczek, S.ops, 5).logi, S.logi);
  X.wykonaj(S, { op: 'koniec' });
  assert.equal(S.koniec.wynik, null);
});
test('samouczek i gra dzielą workflow, a każdy pokój szpitala ma rysunek', () => {
  const [z] = PB.szablonSamouczka('ala').tasks;
  assert.ok(PB.workflowy('ala', 'http://x').some(w => w.id === z.workflowId));
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../incydent/public/index.html'), 'utf8');
  for (const s of [nowa(), X.nowy({ poziom: 'samouczek', seed: 'x' }, samouczek)]) for (const u of X.widok(s).uslugi) assert.ok(html.includes(`id="p-${u.host}"`), u.host);
});

test('dawkowanie: na starcie mało, nowe rzeczy z czasem i wiedzą, nic nie znika i nikt nie utyka', () => {
  for (const poziom of X.POZIOMY) for (const z of ZIARNA) {
    const S = nowa(poziom, z), na = w => w.decyzje.filter(d => d.od !== null).length;
    let w = X.widok(S);
    assert.ok(na(w) <= 2 && w.ustalenia.length === 1 && !S.zadaniaSoar.length, 'start');
    assert.throws(() => X.wykonaj(S, { op: 'ustalenie', id: 'uslugowe', odpowiedz: S.dane.svc }), e => e.odmowa);
    let bylo = new Set();
    for (let t = 1; t <= 59; t++) {
      X.przesun(S, t); w = X.widok(S);
      const jest = new Set(Object.keys(S.odkryte)); for (const k of bylo) assert.ok(jest.has(k), k);
      assert.ok([...jest].filter(k => !bylo.has(k) && !k.startsWith('zadanie')).length <= (t === 1 ? 3 : 4), `naraz w minucie ${t}`); bylo = jest;
      if (!S.maSvc) assert.ok(!w.ustalenia.some(u => u.id === 'uslugowe'), 'pytanie nie wyprzedza zdarzenia');
    }
    assert.ok(w.ustalenia.length >= 5);
  }
});
test('dawkowanie nie zamyka drogi: decyzję spoza listy można podjąć od razu', () => {
  const S = nowa(); X.przesun(S, 1);
  assert.equal(X.widok(S).decyzje.find(d => d.id === 'csirt').od, null);
  X.wykonaj(S, { op: 'decyzja', id: 'csirt' }); X.przesun(S, 5);
  assert.equal(X.widok(S).decyzje.find(d => d.id === 'csirt').t, 4);
  assert.throws(() => X.wykonaj(S, { op: 'decyzja', id: 'okup_nie' }), e => e.odmowa);
});

test('zadanie dokładane w trakcie idzie ścieżką v0 i nie powstaje drugi raz', async () => {
  const SOAR = require('../incydent/soar.js'), zadania = [], posty = [];
  const api = async (m, p, b) => { if (p.startsWith('/api/v1/query')) return zadania; posty.push(p); zadania.push(b); return b; };
  for (let i = 0; i < 2; i++) await SOAR.zadanie(api, '~1', { title: 'Odłączenie', workflowId: 'lo1' });
  assert.deepStrictEqual(posty, ['/api/case/~1/task']);
  assert.strictEqual(zadania[0].workflowId, 'lo1');
});

test('paski: rozmowa, playbook i fałszywy trop mówią, od kiedy i do kiedy trwają, a potem znikają', () => {
  const S = nowa(); X.przesun(S, 1);
  X.wykonaj(S, { op: 'decyzja', id: 'dyrektor' });
  X.wykonaj(S, { op: 'playbook', id: 'odlacz-kopie', cele: [] });
  X.wykonaj(S, { op: 'ustalenie', id: 'konto', odpowiedz: 'nie-to-konto' });
  assert.deepStrictEqual(X.widok(S).trwa.map(x => [x.rodzaj, x.od, x.do]), [['telefon', 1, 3], ['playbook', 1, 3], ['trop', 1, 2]]);
  X.przesun(S, 2); assert.deepStrictEqual(X.widok(S).trwa.map(x => x.rodzaj), ['telefon', 'playbook']);
  X.przesun(S, 3); assert.deepStrictEqual(X.widok(S).trwa, []);
});

test('rejestracja: hasło czyta tylko root, zgoda idzie do kolejki, zajęte i złe nazwy odpadają', () => {
  const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), REJ = require('../incydent/rejestr.js');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-')), R = REJ(d);
  try {
    assert.throws(() => R.zglos('ala', 'jednorazowe1'), e => e.kod === 503);
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    fs.writeFileSync(path.join(d, 'rejestracja.pub'), publicKey); fs.writeFileSync(path.join(d, 'gracze.json'), '{"ola":{}}');
    for (const n of ['ola', 'rezyser', '../x', 'A', '__proto__', 'zażółć', 5]) assert.throws(() => R.zglos(n, 'jednorazowe1'), e => e.odmowa, String(n));
    for (const h of ['krótkie', 'ze spacja 1', 'dwu:kropek1', 'zażółćgęślą', null]) assert.throws(() => R.zglos('ala', h), e => e.odmowa);
    R.zglos('ala', 'jednorazowe1');
    assert.throws(() => R.zglos('ala', 'inneinne1'), e => e.kod === 409);
    assert.ok(!fs.readFileSync(path.join(d, 'zgloszenia', 'ala.json'), 'utf8').includes('jednorazowe1'));
    assert.equal(crypto.privateDecrypt({ key: privateKey, oaepHash: 'sha256' }, Buffer.from(R.zgloszenie('ala').haslo, 'base64')).toString(), 'jednorazowe1');
    assert.deepEqual(R.kolejka(), []); R.zatwierdz('ala'); assert.deepEqual(R.kolejka(), ['ala']);
    assert.throws(() => R.zatwierdz('ala'), e => e.kod === 409); assert.throws(() => R.odrzuc('ala'), e => e.kod === 409);
    assert.equal(R.stanKonta(R.zgloszenie('ala')), 'zakladam'); assert.equal(R.stanKonta({ stan: 'zakladam', od: Date.now() - 11 * 60e3 }), 'blad');
    R.ustaw('ala', { stan: 'blad' }); R.odrzuc('ala'); assert.equal(R.zgloszenie('ala'), null);
    const S = nowa(); X.przesun(S, 60); const meta = { id: 'aa', gracz: 'ola', poziom: 'podstawowy', t0: 0 };
    R.zanotuj(meta, S); R.zanotuj(meta, S); assert.equal(R.wyniki().length, 1); assert.equal(R.wyniki()[0].wynik, S.koniec.wynik);
    R.usunGracza('ola'); assert.equal(R.wyniki().length, 0);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
test('ranking: najlepszy wynik, remis rozstrzyga pierwsze podejście, przerwana gra to próba', () => {
  const { ranking } = require('../incydent/rejestr.js');
  const w = (gracz, start, wynik, poziom = 'podstawowy') => ({ gracz, start, kiedy: start + 1, wynik, poziom });
  const r = ranking([w('a', 1, 40), w('a', 2, 80), w('b', 1, 80), w('c', 1, null), w('c', 3, 90), w('d', 1, null), w('e', 1, 99, 'zaawansowany')], 'podstawowy');
  assert.deepEqual(r.map(x => [x.miejsce, x.nick, x.najlepszy, x.pierwszy, x.proby]), [[1, 'c', 90, null, 2], [2, 'b', 80, 80, 1], [3, 'a', 80, 40, 2]]);
});

test('prowadzenie: od pierwszego alertu do końca, nawet powoli, a odcinanie dopiero po rozpoznaniu', () => {
  const { prowadz } = require('../incydent/proba');
  for (const z of ZIARNA) for (const co of [1, 1.5, 4]) {
    const { S, kroki } = prowadz(z, co), ids = kroki.filter(k => !k.odmowa).map(k => k.id);
    assert.ok(S.koniec.obrona >= (co < 4 ? 88 : 65), `${z}/${co}: ${S.koniec.obrona}`);
    assert.equal(S.koniec.wynik, 0, 'same wskazówki nie dają punktów');
    assert.equal(new Set(ids).size, ids.length, `krok się powtarza: ${ids}`);
    for (const [a, b] of [['konto', 'stacja'], ['furtka', 'blokada'], ['blokada', 'izolacja'], ['papier', 'izolacja']]) assert.ok(ids.indexOf(a) >= 0 && ids.indexOf(a) < ids.indexOf(b), `${a} przed ${b}: ${ids}`);
  }
  assert.equal(X.widok(nowa('zaawansowany')).krok, null);
});
test('prowadzenie: krok bez wskazówek nie zdradza odpowiedzi, a wskazówki mają dowód w logach', () => {
  const TAJNE = { konto: 'adm', stacja: 'stacja', furtka: 'dostawca', wyciek: 'c2b', uslugowe: 'svc', zalacznik: 'zalacznik' };
  for (const z of ZIARNA) {
    const S = X.nowy({ poziom: 'podstawowy', seed: z, czas_wskazowki: 0 }, scen);
    for (let t = 0.5; t < 40; t += 1.5) {
      X.przesun(S, t); const k = X.krokTeraz(S); if (!k) continue;
      if (!S.wskazowki[k.id]) {
        const w = JSON.stringify(X.widok(S).krok);
        for (const [u, d] of Object.entries(TAJNE)) if (!S.ustalenia[u]) assert.ok(!w.includes(S.dane[d]), `${k.id} zdradza ${d}`);
        assert.throws(() => X.wykonaj(S, { op: 'przygotuj', id: k.id }), e => e.odmowa);
        for (let i = 0; i < k.wskazowki.length; i++) X.wykonaj(S, { op: 'wskazowka', id: k.id });
      }
      assert.throws(() => X.wykonaj(S, { op: 'wskazowka', id: k.id }), e => e.odmowa);
      const p = X.widok(S).krok; assert.equal(p.id, k.id);
      for (const [i, x] of k.wskazowki.entries()) if (x.logi) assert.ok(p.wskazowki[i].logi.length, `${k.id}: brak wierszy`);
      const a = p.wskazowki.at(-1).akcja;
      try { X.wykonaj(S, a && a.op !== 'przygotuj' ? { op: a.op, id: a.id, odpowiedz: a.odpowiedz } : { op: 'pomin', id: k.id }); } catch (e) { if (!e.odmowa) throw e; }
    }
    assert.deepEqual(X.widok(X.odtworz({ poziom: 'podstawowy', seed: z, czas_wskazowki: 0 }, scen, S.ops, S.t)), X.widok(S));
  }
});
test('cena wskazówek: każda następna dwa razy droższa, analityk nie jest obejściem, a bez wskazówek nic nie ubywa', () => {
  const S = X.nowy({ poziom: 'podstawowy', seed: 'cena', czas_wskazowki: 0 }, scen), cena = [];
  let p = X.widok(S).krok; assert.equal(p.zostaje, 1);
  while (p.po_nastepnej !== null) { cena.push(p.zostaje - p.po_nastepnej); X.wykonaj(S, { op: 'wskazowka', id: p.id }); p = X.widok(S).krok; }
  for (let i = 1; i < cena.length; i++) assert.ok(Math.abs(cena[i] / cena[i - 1] - 2) < 1e-9);
  assert.equal(p.zostaje, 0);
  X.wykonaj(S, { op: 'koniec' }); assert.equal(S.koniec.wynik, 0, 'wczesny koniec nie ratuje punktów');

  const A = nowa(); X.przesun(A, 1); X.wykonaj(A, { op: 'podpowiedz', id: 'konto' });
  assert.ok(X.widok(A).krok.zostaje < 1);
  const { zagraj } = require('../incydent/proba');
  for (const poziom of X.POZIOMY) { const k = zagraj(poziom, 'wzorcowo', 1).koniec; assert.equal(k.wynik, k.obrona); }
});
test('playbook bez celu da się powtórzyć, gdy napastnik wróci ze zmianą, ale nie dwa naraz', () => {
  const S = nowa('zaawansowany'); while (S.gpo !== 'wdrozone') X.przesun(S, S.t + 0.25);
  const cofnij = () => X.wykonaj(S, { op: 'playbook', id: 'usun-gpo', cele: [] });
  assert.equal(cofnij().ok, true); assert.equal(cofnij().ok, false);
  X.przesun(S, S.t + 2.25); assert.equal(S.gpo, 'cofniete');
  while (S.gpo !== 'wdrozone' && S.t < 55) X.przesun(S, S.t + 0.25);
  assert.equal(S.gpo, 'wdrozone'); assert.equal(cofnij().ok, true);
  X.przesun(S, S.t + 2.25); assert.equal(S.gpo, 'cofniete');
});
test('„uruchom to za mnie" idzie przez zadanie w sprawie, a nie obok SOAR-a', async () => {
  const S = X.nowy({ poziom: 'podstawowy', seed: 'kopie', czas_wskazowki: 0 }, scen); X.przesun(S, 1);
  while (X.krokTeraz(S).id !== 'kopie') X.wykonaj(S, { op: 'pomin', id: X.krokTeraz(S).id });
  assert.ok(S.zadaniaSoar.some(z => z.id === 'odlacz-kopie'), 'zadanie jest w sprawie, gdy przewodnik o nim mówi');
  assert.throws(() => X.wykonaj(S, { op: 'uruchom', id: 'kopie' }), e => e.odmowa);
  for (let i = X.krokTeraz(S).wskazowki.length; i; i--) X.wykonaj(S, { op: 'wskazowka', id: 'kopie' });
  X.wykonaj(S, { op: 'uruchom', id: 'kopie' });
  assert.equal(S.playbooki.length, 0, 'silnik sam niczego nie uruchamia');
  assert.throws(() => X.wykonaj(S, { op: 'uruchom', id: 'kopie' }), e => e.odmowa);
  const SOAR = require('../incydent/soar.js'), ruchy = [];
  await SOAR.uruchom(async (m, p, b) => { if (p.startsWith('/api/v1/query')) return [{ _id: '~7', title: 'Zablokuj konto' }]; if (m === 'GET') return [{ id: 'r0', name: 'Inny' }, { id: 'r1', name: SOAR.RESPONDER }]; ruchy.push([p, b.objectId, b.responderId]); }, '~9', 'Zablokuj konto');
  assert.deepEqual(ruchy, [['/api/connector/cortex/action', '~7', 'r1']]);
});
const ALA = { gracz: 'ala', poziom: 'podstawowy' };
test('okno SIEM-u: indeks wynika z gracza, a zapytanie nie może go zmienić', async () => {
  const SIEM = require('../incydent/siem.js'), w = [];
  const es = async (m, p, c) => { w.push([p, c]); return { hits: { total: { value: 1 }, hits: [{ _source: { message: 'x' } }] }, aggregations: { zrodla: { buckets: [{ key: 'edr', doc_count: 3 }] } } }; };
  assert.deepEqual(await SIEM.szukaj(es, ALA, '_index:lo-bob-siem', 60), { ile: 1, wiersze: [{ message: 'x' }], zrodla: { edr: 3 } });
  assert.equal(w[0][0], '/lo-ala-latwy-siem/_search'); assert.equal(w[0][1].query.bool.must[0].query_string.query, '_index:lo-bob-siem');
  await SIEM.szukaj(es, ALA, '', 0, 'alerty'); assert.equal(w[1][0], '/lo-ala-latwy-alerty/_search');
  await SIEM.szukaj(es, ALA, '', 0, 'edr'); assert.deepEqual(w[2][1].post_filter, { term: { 'event.module': 'edr' } });
  assert.equal(await SIEM.szukaj(async () => ({ error: {} }), ALA, '(', 0), null);
});
test('prowadzenie: cele „za mnie" dodaje do sprawy albo tylko oznacza, bez powtórek', async () => {
  const SOAR = require('../incydent/soar.js'), o = [{ _id: '~1', data: 'ZAL-FS01', dataType: 'hostname', ioc: false }], ruchy = [];
  const api = async (m, p, b) => { if (p.startsWith('/api/v1/query')) return o; ruchy.push(`${m} ${p}`); if (m === 'PATCH') o[0].ioc = true; else o.push({ _id: '~2', data: b.data[0], dataType: b.dataType, ioc: b.ioc }); };
  for (let i = 0; i < 2; i++) { await SOAR.oznacz(api, '~9', { typ: 'hostname', cel: 'ZAL-FS01' }); await SOAR.oznacz(api, '~9', { typ: 'konto', cel: 'adm.x' }); }
  assert.deepEqual(ruchy, ['PATCH /api/v1/observable/~1', 'POST /api/v1/case/~9/observable']);
});
test('wskazówki ładują się 10 s, 15 s i coraz dłużej, a kto znajdzie odpowiedź wcześniej, nic za nią nie płaci', () => {
  const S = nowa(); X.przesun(S, 1);
  const id = X.krokTeraz(S).id, w = () => X.widok(S).krok;
  X.wykonaj(S, { op: 'wskazowka', id });
  assert.equal(w().wskazowki.length, 0); assert.deepEqual(w().laduje, { od: 1, do: 1 + 10 / 60 }); assert.equal(w().zostaje, 1);
  assert.throws(() => X.wykonaj(S, { op: 'wskazowka', id }), e => e.odmowa);
  X.przesun(S, 1.16); assert.equal(w().wskazowki.length, 0);
  // Silnik zmienia świat co 15 s, ale wskazówka dochodzi dokładnie po 10 s, a nie na najbliższym kroku.
  X.przesun(S, 1.17); assert.equal(w().wskazowki.length, 1); assert.equal(w().laduje, null); assert.ok(w().zostaje < 1);
  X.wykonaj(S, { op: 'wskazowka', id }); assert.ok(Math.abs(w().laduje.do - w().laduje.od - 0.25) < 1e-9); X.przesun(S, 1.3);
  X.wykonaj(S, { op: 'ustalenie', id: 'konto', odpowiedz: S.dane.adm });
  X.przesun(S, 5); assert.equal(S.wskazowki[id], 1, 'druga nie doszła, bo krok był już zrobiony');
  const c = scen.poziomy.podstawowy.czas_wskazowki; for (let i = 1; i < c.length; i++) assert.ok(c[i] > c[i - 1]);
  assert.ok(c.length >= Math.max(...scen.prowadzenie.map(k => k.wskazowki.length)));
  assert.deepEqual(X.widok(X.odtworz({ poziom: 'podstawowy', seed: 'x' }, scen, JSON.parse(JSON.stringify(S.ops)), 5)), X.widok(S));
  const { prowadz } = require('../incydent/proba'), { S: B } = prowadz('czeka', 1, 'podstawowy', true);
  assert.ok(B.koniec.obrona >= 75, `same wskazówki: ${B.koniec.obrona}`); assert.equal(B.koniec.wynik, 0);
  assert.deepEqual(X.widok(X.odtworz({ poziom: 'podstawowy', seed: 'czeka' }, scen, B.ops, 60)), X.widok(B));
});
test('logi spływają na bieżąco, a odcięty komputer nie odbiera zwykłego ruchu', () => {
  for (const poziom of X.POZIOMY) {
    const S = nowa(poziom); let n = S.logi.length;
    for (let t = 5; t <= 50; t += 5) { X.przesun(S, t); const m = (S.logi.length - n) / 5; n = S.logi.length; assert.ok(m >= 6 && m <= 40, `${poziom}, minuta ${t}: ${m} na minutę`); }
  }
  const S = nowa(); X.przesun(S, 2); X.wykonaj(S, { op: 'playbook', id: 'izolacja-hosta', cele: ['ZAL-FS01'] }); X.przesun(S, 4);
  const n = S.logi.length; X.przesun(S, 30);
  assert.ok(!S.logi.slice(n).some(l => l.host?.name === 'ZAL-FS01' && l.event.outcome === 'success' && l.event.module === 'windows'));
});
test('ściąga: wzory działają na logach i nie zdradzają niczego o ataku', () => {
  for (const z of ZIARNA) {
    const S = nowa('podstawowy', z); X.przesun(S, 5);
    const tekst = JSON.stringify(scen.sciaga);
    for (const k of ['adm', 'svc', 'dostawca', 'stacja', 'c2a', 'c2b', 'ip_vpn', 'zalacznik', 'usluga', 'ofiara']) assert.ok(!tekst.includes(S.dane[k]), k);
    const pole = (l, p) => p.split('.').reduce((o, x) => o?.[x], l);
    for (const [opis, q] of scen.sciaga.zapytania) {
      const w = [...q.replace(/NOT \S+/, '').matchAll(/([\w.]+):"([^"]+)"/g)].map(m => [m[1], m[2]]), jest = /_exists_:(\S+)/.exec(q)?.[1];
      assert.ok(S.logi.some(l => w.every(([p, v]) => String(pole(l, p)) === v) && (!jest || pole(l, jest) !== undefined)), `${opis}: nic nie znajduje`);
    }
  }
});
test('gra zakończona przyciskiem odtwarza się po restarcie z tym samym wynikiem', () => {
  const S = nowa(); X.przesun(S, 7); X.wykonaj(S, { op: 'decyzja', id: 'dyrektor' }); X.przesun(S, 12); X.wykonaj(S, { op: 'koniec' });
  const O = X.odtworz({ poziom: 'podstawowy', seed: 'x' }, scen, JSON.parse(JSON.stringify(S.ops)), 60);
  assert.equal(O.koniec.powod, 'gracz'); assert.equal(O.koniec.t, 12); assert.deepEqual(X.widok(O), X.widok(S));
});
test('drugie wejście trzeba wypatrzyć: przez VPN wchodzi wiele kont, ale tylko jedno z dwóch adresów', () => {
  for (const z of ZIARNA) {
    const S = nowa('podstawowy', z), adresy = {};
    for (const l of S.logi.filter(l => l.event.dataset === 'zapora.vpn')) (adresy[l.user.name] ??= new Set()).add(l.source.ip);
    assert.ok(Object.keys(adresy).length >= 6);
    assert.deepEqual(Object.keys(adresy).filter(u => adresy[u].size > 1), [S.dane.dostawca]);
  }
});
test('indeksy: na zaawansowanym każde źródło osobno, na podstawowym razem, a nowa gra nie rusza logów z drugiego poziomu', async () => {
  const SIEM = require('../incydent/siem.js');
  for (const indeksy of [false, true]) {
    const sesja = { id: 'q', gracz: 'ala', t0: 0, poziom: indeksy ? 'zaawansowany' : 'podstawowy', indeksy }, P = `lo-ala-${indeksy ? 'trudny' : 'latwy'}-`, w = [], es = async (m, p, c) => { w.push([m, p, c]); return { hits: { total: { value: 0 }, hits: [] } }; };
    await SIEM.przygotuj(es, sesja);
    assert.deepEqual(w.filter(x => x[0] === 'DELETE').map(x => x[1]).sort(), SIEM.WSZYSTKIE.map(co => `/${P}${co}`).sort());
    const sa = w.filter(x => x[0] === 'PUT').map(x => x[1].slice(1 + P.length)); assert.deepEqual(sa.sort(), (indeksy ? [...SIEM.INDEKSY, 'alerty'] : ['siem', 'alerty']).sort());
    assert.ok(w.filter(x => x[0] === 'PUT').every(x => x[2].mappings.properties.source), 'adresy muszą mieć typ ip');
    const S = nowa('zaawansowany'); X.przesun(S, 59); X.wykonaj(S, { op: 'playbook', id: 'izolacja-hosta', cele: ['ZAL-FS01'] });
    w.length = 0; await SIEM.wyslij(es, sesja, 'siem', S.logi);
    const uzyte = new Set(w.flatMap(x => x[2].trim().split('\n').filter((_, i) => i % 2 === 0).map(l => JSON.parse(l).index._index.slice(P.length))));
    assert.deepEqual([...uzyte].sort(), indeksy ? [...SIEM.INDEKSY].sort() : ['siem']);
    w.length = 0; await SIEM.szukaj(es, sesja, '', 0, indeksy ? 'vpn' : null); assert.equal(w[0][1], `/${P}${indeksy ? 'vpn' : 'siem'}/_search`); assert.equal(w[0][2].post_filter, undefined);
  }
  assert.ok(scen.poziomy.zaawansowany.indeksy); assert.ok(!scen.poziomy.podstawowy.indeksy);
});
test('nazwy: przewodnik i ściągi mówią o zadaniach tak samo jak SOAR, a typy celów są tylko trzy', () => {
  const czytaj = f => require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8');
  const nazwy = new Set(Object.values(scen.playbooki).map(p => p.nazwa)), SOAR = require('../incydent/soar.js');
  for (const k of scen.prowadzenie.filter(x => x.pb)) {
    const soar = k.wskazowki.filter(w => w.soar).map(w => w.soar.zadanie); assert.ok(soar.length, k.id);
    for (const n of soar) assert.equal(n, scen.playbooki[k.pb].nazwa, k.id);
  }
  for (const f of ['incydent/public/sciagi.js', 'incydent/public/samouczek.js']) for (const [, n] of czytaj(f).matchAll(/rysunekSoar\('([^']+)'\)/g)) assert.ok(nazwy.has(n), `${f}: ${n}`);
  assert.ok(czytaj('incydent/public/sciagi.js').includes(`'${SOAR.RESPONDER}'`));
  for (const f of ['incydent/public/sciagi.js', 'incydent/public/samouczek.js', 'incydent/public/procedura.html', 'scenariusze/S02-prowadzenie.godzina.js']) assert.ok(!/RunWorkflow|„other|Izolacja hosta|Blokada (konta|adresu)/.test(czytaj(f)), f);
  const typy = ['account', 'filename', 'hostname', 'ip'];
  for (const w of scen.poziomy.zaawansowany.wersje) { const S = trudna(w); X.przesun(S, 59); for (const a of S.alerty) for (const o of a.obs) { assert.ok(typy.includes(o[0]), `${a.id}: ${o[0]}`); assert.equal(o.length, 3, a.id); } }
  assert.deepEqual([...new Set(X.sciaga(nowa()).playbooki.map(p => p.soar).filter(Boolean))].sort(), ['account', 'hostname', 'ip']);
  for (const p of Object.values(scen.playbooki).filter(x => x.typ)) { const z = PB.szablony('ala')[0].tasks.find(t => t.title === p.nazwa); assert.ok(z.description.includes(`\`${X.TYP_SOAR[p.typ]}\``), p.nazwa); }
});
test('szablon sprawy: istniejący dostaje nowe zadania, a inny błąd nie ginie', async () => {
  const SOAR = require('../incydent/soar.js'), ruchy = [];
  const api = jest => async (m, p, b) => { if (p === '/api/v1/query') return jest; ruchy.push([m, p, Object.keys(b)]); return m === 'POST' ? { type: 'CreateError' } : {}; };
  await SOAR.szablonSprawy(api([{ _id: '~5', name: 'A' }]), { name: 'A', tasks: [] });
  assert.deepEqual(ruchy, [['POST', '/api/v1/caseTemplate', ['name', 'tasks']], ['PATCH', '/api/case/template/~5', ['tasks']]]);
  await assert.rejects(SOAR.szablonSprawy(api([]), { name: 'A', tasks: [] }), /CreateError/);
});
test('procedura: nazwy zadań jak w SOAR-ze, wszystkie playbooki, nic z tego ataku', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '../incydent/public/procedura.html'), 'utf8');
  assert.deepEqual([...html.matchAll(/data-pb>([^<]+)</g)].map(m => m[1]).sort(), Object.values(scen.playbooki).filter(p => !p.tylko).map(p => p.nazwa).sort());
  for (const z of ZIARNA) for (const [k, v] of Object.entries(nowa('podstawowy', z).dane)) for (const x of [v].flat()) assert.ok(!html.includes(x), `zdradza ${k}`);
  assert.ok(!/ZAL-|10\.20\.|style=|<script>/.test(html));
});
test('okienko: połowa roboty mówi, co zostało i co zauważył napastnik, całość jest zielona', () => {
  for (const z of ZIARNA) {
    const S = nowa('podstawowy', z), pb = (id, ...cele) => { const n = S.relacje.length; X.wykonaj(S, { op: 'playbook', id, cele }); assert.equal(S.relacje.at(-1).rodzaj, 'start'); X.przesun(S, S.t + 2.25); assert.equal(S.relacje.length, n + 2, 'cele uruchomione razem to jedno okienko'); return S.relacje.at(-1); };
    X.przesun(S, 1);
    let r = pb('blokada-konta', S.dane.adm); assert.equal(r.rodzaj, 'czesc'); assert.match(r.zostalo, /VPN/);
    r = pb('blokada-konta', 't.kos'); assert.match(r.napastnik, /^Nic\./); assert.equal(r.rodzaj, 'czesc');
    r = pb('izolacja-hosta', 'ZAL-FS01'); assert.equal(r.rodzaj, 'czesc'); assert.match(r.napastnik, /spieszyć/); assert.match(r.zostalo, /drugi komputer/); assert.ok(S.sploszony !== null);
    for (const k of ['stacja', 'dostawca', 'c2a', 'ip_vpn']) assert.ok(!JSON.stringify(S.relacje).includes(S.dane[k]), `okienko zdradza ${k}`);
    r = pb('blokada-konta', S.dane.dostawca); assert.equal(r.rodzaj, 'dobrze');
    r = pb('izolacja-hosta', S.dane.stacja); assert.equal(r.rodzaj, 'dobrze'); assert.equal(r.zostalo, null);
  }
  const Z = nowa('zaawansowany'); X.przesun(Z, 1); X.wykonaj(Z, { op: 'playbook', id: 'izolacja-hosta', cele: ['ZAL-FS01'] }); X.przesun(Z, 3);
  assert.equal(Z.relacje[1].napastnik, null); assert.ok(!Z.relacje[1].zostalo, 'na zaawansowanym gracz sam ustala, ile wejść zostało');
});
test('wprowadzenie i nazwy komputerów: historia nie zdradza ataku, a drugi krok to jedno zapytanie i jeden wpis', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '../incydent/public/index.html'), 'utf8');
  for (const s of scen.wprowadzenie.sceny) assert.ok(html.includes(`id="s-${s.rys}"`), s.rys);
  for (const z of ZIARNA) {
    const S = nowa('podstawowy', z), tekst = JSON.stringify([scen.wprowadzenie, scen.wstep, scen.poziomy]);
    for (const [k, v] of Object.entries(S.dane)) for (const x of [v].flat()) assert.ok(!tekst.includes(x), k);
    const w = S.logi.filter(l => l.host?.name === 'ZAL-FS01' && l.event.code === '4624' && l.user.name === S.dane.adm);
    assert.equal(w.length, 1); assert.equal(w[0].source.domain, S.dane.stacja); assert.ok(w[0].message.includes(S.dane.stacja));
    assert.ok(new Set(S.logi.filter(l => l.source?.domain).map(l => l.source.domain)).size > 5, 'nazwę mają wszystkie logowania, nie tylko obce');
    assert.ok(!nowa('zaawansowany', z).logi.some(l => l.source?.domain));
  }
});
test('historia: każdy krok przewodnika zostawia dokładnie jeden wpis, dopiero po skutku, a koniec gry jej nie kasuje', () => {
  const { prowadz } = require('../incydent/proba');
  for (const z of ZIARNA.slice(0, 5)) {
    const { S, kroki } = prowadz(z, 1.5), wpisy = X.widok(S).relacje.flatMap(r => r.kroki.map(k => k.tytul));
    assert.equal(new Set(wpisy).size, wpisy.length, 'krok powtórzony');
    for (const k of kroki.filter(k => !k.odmowa)) assert.ok(wpisy.includes(scen.prowadzenie.find(x => x.id === k.id).tytul), `${z}: brak ${k.id}`);
    assert.ok(S.relacje.every(r => r.nazwa && r.co.length));
  }
  const S = nowa(); X.przesun(S, 1);
  X.wykonaj(S, { op: 'playbook', id: 'odlacz-kopie', cele: [] });
  assert.ok(!S.relacje.some(r => r.kroki.length), 'zlecone to jeszcze nie wykonane');
  X.przesun(S, 3); assert.deepEqual(S.relacje.at(-1).kroki, [{ tytul: 'Odłącz kopie zapasowe', zostaje: 1 }]);
  X.wykonaj(S, { op: 'pomin', id: 'konto' }); assert.deepEqual(X.widok(S).odlozone, ['Sprawdź, czyim kontem ktoś wszedł']);
  X.wykonaj(S, { op: 'koniec' }); assert.ok(X.widok(S).relacje.every(r => r.t <= 3));
});

// Gracz zapytał, co znaczy „faza ostra". Żargon przełożony słowo w słowo jest niezrozumiały dla każdego spoza branży.
test('teksty dla gracza nie zawierają kalek z angielskiego', () => {
  const S02 = require('../scenariusze/S02-piatek.godzina'), S = X.nowy({ poziom: 'podstawowy', seed: 7 }, S02);
  const teksty = JSON.stringify([S02.wstep, S02.wprowadzenie, S02.poziomy, S02.zasady, S02.decyzje, S02.skutki(S), S02.debrief(S)]);
  const ekran = ['gra.js', 'samouczek.js', 'index.html'].map(f => require('fs').readFileSync(require('path').join(__dirname, '../incydent/public', f), 'utf8')).join();
  assert.doesNotMatch(teksty + ekran, /faz\S+ ostr|przyczół|tyln\S+ drzwi|drugi\S* składnik/i);
});
