// ── S02 „Piątek, 23:47" na godzinę: jeden incydent w SIEM-ie i SOAR-ze (docs/22-…) ──
// Szpital w Zalesiu (fikcyjny). Ta sama historia co S02-piatek-2347.md, ale zaczynamy PRZED
// szyfrowaniem: napastnik jest w środku od popołudnia i właśnie rusza dalej. Gracz ma około pół
// godziny, żeby zobaczyć zakres i odciąć wszystko — a jak odetnie tylko kawałek, napastnik
// to zauważy i przyspieszy.
//
// Prawda (konta, komputer, adresy) losuje się z ziarna, więc odpowiedzi nie da się przepisać od
// kolegi. Adresy zewnętrzne tylko z pul dokumentacyjnych (RFC 5737), domeny .example — żaden log
// z gry nie wskaże prawdziwej sieci. Fakty prawne: docs/02-realia-polskie.md (24 h/72 h KSC, art. 33 RODO).
//
// Czas T = minuty od 23:47. W SIEM-ie znaczniki są prawdziwe (T+0 = chwila startu sesji), dlatego
// treść logów i alertów NIE podaje godzin z fabuły: byłyby sprzeczne z zegarem Logservera.

const X = require('../incydent/silnik');
const { log, alert, wiadomosc, wynik, zrobione, wybierz } = X;
const PROWADZENIE = require('./S02-prowadzenie.godzina');

const DOMENA = 'ZALESIE';
const OSOBY = ['m.wrona', 'k.sikora', 'e.pawlak', 'j.lis', 'a.gajda', 'b.maj'];
const PERSONEL = ['t.kos', 'n.duda', 'p.zych', 'i.rak', 'h.bak', 'w.kruk', 'o.sowa', 'l.wilk', 's.jarosz', 'd.kania', 'r.gil', 'z.fil'];

// Spis serwerów i stacji. `opieka` = ile kosztuje pacjentów minuta bez tego systemu (jednostki umowne).
const HOSTY = {
  'ZAL-DC01': { ip: '10.20.1.10', rola: 'kontroler domeny', opieka: 0 },
  'ZAL-FS01': { ip: '10.20.1.20', rola: 'serwer plików', opieka: 0.2 },
  'ZAL-BCK01': { ip: '10.20.1.40', rola: 'serwer kopii', opieka: 0 },
  'ZAL-HIS01': { ip: '10.20.2.20', rola: 'system szpitalny HIS', opieka: 1 },
  'ZAL-LAB01': { ip: '10.20.2.30', rola: 'laboratorium', opieka: 0.6 },
  'ZAL-PACS01': { ip: '10.20.2.40', rola: 'obrazy RTG (PACS)', opieka: 0.4 },
  'ZAL-SOR-01': { ip: '10.20.12.11', rola: 'stanowisko SOR', opieka: 1.5 },
  'ZAL-KSG-02': { ip: '10.20.11.12', rola: 'księgowość', opieka: 0 },
};
const KLINICZNE = ['ZAL-HIS01', 'ZAL-LAB01', 'ZAL-PACS01', 'ZAL-SOR-01'];

// ── WZORY LOGÓW (pola jak w ECS / Winlogbeat, żeby GUI Logservera widziało je bez przeróbek) ──
const ipHosta = (S, h) => (HOSTY[h] || S.stacje[h])?.ip;
const host = (S, h) => ({ name: h, ip: ipHosta(S, h) });
const win = (S, t, h, code, action, outcome, user, extra, message) => log(S, t, {
  event: { module: 'windows', dataset: 'windows.security', code: String(code), action, outcome }, host: host(S, h),
  user: { name: user, domain: DOMENA }, ...extra, message });
// Na podstawowym logowanie podaje też NAZWĘ komputera, z którego przyszło (jak WorkstationName w Windows): szukanie,
// czyj jest adres IP, było dla osób spoza IT zbyt trudne jak na drugi krok. Nazwę mają wszystkie logowania, nie tylko obce.
const nazwaZrodla = (S, ip) => (S.pz.nazwy_zrodel ? [...Object.entries(S.stacje), ...Object.entries(HOSTY)].find(([, x]) => x.ip === ip)?.[0] : null) ?? null;
const logon = (S, t, h, user, zrodlo, typ = 3, ok = true, powod = '') => {
  const nazwa = nazwaZrodla(S, zrodlo), skad = nazwa ? ` z komputera ${nazwa} (${zrodlo}), typ ${typ}` : `, typ ${typ}, źródło ${zrodlo}`;
  win(S, t, h, ok ? 4624 : 4625, 'logon', ok ? 'success' : 'failure', user, { source: { ip: zrodlo, ...(nazwa ? { domain: nazwa } : {}) }, winlog: { logon: { type: typ } } },
    `${ok ? 'Logowanie' : 'Nieudane logowanie'} konta ${DOMENA}\\${user} na ${h}${skad}${powod ? `: ${powod}` : ''}`);
};
const proc = (S, t, h, user, name, cmd, parent, extra = {}) => log(S, t, {
  event: { module: 'edr', dataset: 'edr.process', action: 'process-start', outcome: 'success' }, host: host(S, h), user: { name: user, domain: DOMENA },
  process: { name, command_line: cmd, parent: { name: parent }, pid: 1000 + Math.floor(S.rnd.szum() * 9000) }, ...extra, message: `${h}: ${parent} uruchomił ${name} (${cmd})` });
const fw = (S, t, src, dst, port, bytes, allow = true, extra = {}) => log(S, t, {
  event: { module: 'zapora', dataset: 'zapora.traffic', action: allow ? 'allow' : 'deny', outcome: allow ? 'success' : 'failure' },
  source: { ip: src }, destination: { ip: dst, port }, network: { bytes, transport: 'tcp' }, ...extra,
  message: `${allow ? 'ALLOW' : 'DENY'} tcp ${src} -> ${dst}:${port} bajty=${bytes}` });
const vpn = (S, t, user, src, ok = true, powod = '') => log(S, t, {
  event: { module: 'zapora', dataset: 'zapora.vpn', action: 'vpn-login', outcome: ok ? 'success' : 'failure' }, user: { name: user }, source: { ip: src },
  message: `VPN: ${ok ? 'zalogowano' : 'odrzucono'} ${user} z ${src}${powod ? ` (${powod})` : ''}` });
const mail = (S, t, od, komu, temat, plik) => log(S, t, {
  event: { module: 'poczta', dataset: 'poczta.gateway', action: 'delivered', outcome: 'success' },
  email: { from: { address: od }, to: { address: komu }, subject: temat, ...(plik ? { attachments: { file: { name: plik } } } : {}) },
  message: `Dostarczono: ${od} -> ${komu}, temat „${temat}"${plik ? `, załącznik ${plik}` : ''}` });
const plik = (S, t, h, user, src, sciezka) => win(S, t, h, 5145, 'share-access', 'success', user, { source: { ip: src }, file: { path: sciezka } }, `Dostęp do udziału ${sciezka} przez ${user} z ${src}`);

// ── PRAWDA O NAPASTNIKU ──
const odciety = (S, h) => S.izolowane.has(h) || S.wylaczone.has(h);
const dziala = (S, h) => !odciety(S, h) && !S.zaszyfrowane.has(h);
const aktywne = S => S.przyczolki.filter(p => !odciety(S, p.host) && !S.adresy.has(p.c2));
const zFs = S => aktywne(S)[0];
const konto = S => (S.maSvc && !S.konta.has(S.dane.svc) ? S.dane.svc : !S.konta.has(S.dane.adm) ? S.dane.adm : null);
const furtka = S => !S.konta.has(S.dane.dostawca) && !S.adresy.has(S.dane.ip_vpn) && !odciety(S, 'ZAL-HIS01') && !S.wylaczone.size;
// Otwarte tylne drzwi to nadal wejście, także wtedy, gdy napastnik już raz nimi wszedł.
const wyparty = S => !aktywne(S).length && !furtka(S);

const minuty = (S, t) => t * S.pz.tempo;
const zaplanuj = (S, id, t) => S.plan.push({ id, t: minuty(S, t) });
const krokT = (S, id) => S.plan.find(x => x.id === id);

const KROKI = {
  // Ruch na serwer kopii: stąd wezmą drugie konto i tu skasują kopie.
  kopie_wejscie(S) {
    const p = zFs(S), u = konto(S);
    if (!p || !u) return false;
    if (S.konta.has(u) || odciety(S, 'ZAL-BCK01')) return false;
    logon(S, S.t, 'ZAL-BCK01', u, ipHosta(S, p.host));
    win(S, S.t, 'ZAL-BCK01', 7045, 'service-installed', 'success', u, { service: { name: S.dane.usluga } }, `Zainstalowano usługę ${S.dane.usluga} na ZAL-BCK01`);
    proc(S, S.t, 'ZAL-BCK01', 'SYSTEM', 'rundll32.exe', `rundll32.exe C:\\Windows\\Temp\\${S.dane.dll},Start`, 'services.exe');
    S.bck = true;
    alert(S, { id: 'A2', tytul: 'Nowa usługa zdalna na serwerze kopii', waga: 3, opis: `Na ZAL-BCK01 zainstalowano usługę „${S.dane.usluga}" zaraz po zdalnym logowaniu. Ta sama nazwa usługi mogła pojawić się także gdzie indziej.`,
      obs: [['hostname', 'ZAL-BCK01', 'host, na którym powstała usługa'], ['other', u, 'konto, które ją zainstalowało', 'konto']], szukaj: `winlog.logon.type:3 AND user.name:"${u}"` });
    return true;
  },
  // Drugie konto: usługa kopii ma prawa administratora domeny (typowy grzech), hasło leży w pamięci serwera.
  konto_uslugi(S) {
    if (!S.bck || odciety(S, 'ZAL-BCK01') || !zFs(S)) return false;
    proc(S, S.t, 'ZAL-BCK01', 'SYSTEM', 'rundll32.exe', 'rundll32.exe comsvcs.dll, MiniDump 712 C:\\Windows\\Temp\\d.bin full', 'cmd.exe');
    S.maSvc = true;
    if (S.konta.has(S.dane.svc) || odciety(S, 'ZAL-DC01')) return true;
    logon(S, S.t, 'ZAL-DC01', S.dane.svc, HOSTY['ZAL-BCK01'].ip);
    alert(S, { id: 'A4', tytul: 'Konto usługowe zalogowane na kontrolerze domeny', waga: 3, opis: `Konto ${S.dane.svc} nigdy wcześniej nie logowało się na ZAL-DC01. To konto usługi, nie człowieka.`,
      obs: [['other', S.dane.svc, 'konto usługowe', 'konto'], ['hostname', 'ZAL-DC01', 'kontroler domeny'], ['ip', HOSTY['ZAL-BCK01'].ip, 'adres źródłowy logowania (nasz serwer)']], szukaj: `user.name:"${S.dane.svc}"` });
    return true;
  },
  kasowanie_kopii(S) {
    if (!S.bck || odciety(S, 'ZAL-BCK01') || S.kopieOdlaczone || !zFs(S)) return false;
    proc(S, S.t, 'ZAL-BCK01', 'SYSTEM', 'vssadmin.exe', 'vssadmin.exe delete shadows /all /quiet', 'cmd.exe');
    proc(S, S.t, 'ZAL-BCK01', 'SYSTEM', 'wbadmin.exe', 'wbadmin delete catalog -quiet', 'cmd.exe');
    S.kopie = false;
    alert(S, { id: 'A5', tytul: 'Kasowanie kopii zapasowych', waga: 4, opis: 'Na serwerze kopii uruchomiono polecenia, które usuwają migawki i katalog kopii.',
      obs: [['hostname', 'ZAL-BCK01', 'serwer kopii']], szukaj: 'process.name:"vssadmin.exe" OR process.name:"wbadmin.exe"' });
    return true;
  },
  gpo(S) {
    if (!S.maSvc || S.konta.has(S.dane.svc) || odciety(S, 'ZAL-DC01') || !zFs(S)) return false;
    logon(S, S.t, 'ZAL-DC01', S.dane.svc, ipHosta(S, zFs(S).host));
    win(S, S.t, 'ZAL-DC01', 5136, 'directory-object-modified', 'success', S.dane.svc, { group: { name: S.dane.gpo } }, `Zmieniono zasadę grup „${S.dane.gpo}": zadanie zaplanowane na wszystkich komputerach domeny`);
    S.gpo = 'wdrozone';
    alert(S, { id: 'A6', tytul: 'Nowa zasada grup dla całej domeny', waga: 4, opis: `Konto ${S.dane.svc} dodało zasadę „${S.dane.gpo}", która uruchomi program na każdym komputerze w domenie.`,
      obs: [['hostname', 'ZAL-DC01', 'kontroler domeny'], ['other', S.dane.svc, 'konto, które dodało zasadę', 'konto']], szukaj: 'event.code:"5136"' });
    return true;
  },
  szyfrowanie(S) { S.szyfruje = true; S.nastepnaFala = S.t; return true; },
};

function szyfruj(S, h, jak) {
  S.zaszyfrowane.set(h, S.t);
  proc(S, S.t, h, 'SYSTEM', S.dane.exe, `C:\\ProgramData\\${S.dane.exe} -all`, jak);
  log(S, S.t, { event: { module: 'edr', dataset: 'edr.file', action: 'mass-rename', outcome: 'success' }, host: host(S, h), process: { name: S.dane.exe }, file: { extension: 'zalock' }, message: `${h}: ${S.dane.exe} zmienił nazwy 4812 plików na *.zalock w 60 s` });
  if (S.zaszyfrowane.size === 1) {
    alert(S, { id: 'A7', tytul: 'Masowa zmiana nazw plików: szyfrowanie', waga: 4, opis: `${h} szyfruje pliki. Kolejne komputery mogą dołączyć w ciągu minut.`,
      obs: [['hostname', h, 'pierwszy szyfrujący host'], ['filename', S.dane.exe, 'program szyfrujący']], szukaj: 'event.action:"mass-rename"' });
    wiadomosc(S, 'Drukarka na portierni', 'Wszystkie drukarki drukują tę samą kartkę: „Your files are encrypted. We have your patients. 72 hours."', 'alarm');
  }
  if (h === 'ZAL-HIS01') wiadomosc(S, 'Oddział wewnętrzny', 'HIS padł. Na ekranie jakaś kartka po angielsku. Skąd mam wziąć zlecenia leków?', 'alarm');
  if (h === 'ZAL-SOR-01') wiadomosc(S, 'SOR', 'Komputery na SOR-ze nie działają, mamy sześć osób w poczekalni!', 'alarm');
}

function tikSzyfrowania(S) {
  if (!S.szyfruje || S.t < S.nastepnaFala) return;
  const kolej = ['ZAL-KSG-02', S.dane.stacja, 'ZAL-FS01', 'ZAL-LAB01', 'ZAL-PACS01', 'ZAL-HIS01', 'ZAL-SOR-01'];
  const wolny = h => dziala(S, h);
  let cel = null, jak = null;
  if (S.gpo === 'wdrozone' && !odciety(S, 'ZAL-DC01')) { cel = kolej.find(wolny); jak = 'taskeng.exe'; }
  // Bez zasady grup zostaje ręczne uruchamianie z przyczółka: wolniej i tylko na serwerach.
  else if (zFs(S) && konto(S)) { cel = ['ZAL-FS01', 'ZAL-LAB01', 'ZAL-PACS01', 'ZAL-HIS01'].find(wolny); jak = 'services.exe'; }
  else if (S.vendor && furtka(S) && wolny('ZAL-HIS01')) { cel = 'ZAL-HIS01'; jak = 'cmd.exe'; }
  if (cel) szyfruj(S, cel, jak);
  S.nastepnaFala = S.t + (jak === 'taskeng.exe' ? 1.25 : 3);
}

// Wyciek trwa, dopóki serwer plików ma wyjście na adres napastnika. Zablokowany adres → po chwili drugi.
function tikWycieku(S, dt) {
  if (S.t < minuty(S, 9) || S.szkody.gb >= 160 || !dziala(S, 'ZAL-FS01') || S.konta.has(S.dane.adm)) return;
  const cel = [S.dane.c2b, S.dane.c2a].find(a => !S.adresy.has(a));
  if (!cel) return;
  if (cel === S.dane.c2a && S.t < S.adresy.get(S.dane.c2b) + 4) return;
  S.szkody.gb += 2.4 * dt;
  if (S.k % 4 === 0) fw(S, S.t, HOSTY['ZAL-FS01'].ip, cel, 443, Math.round(2.4e9 * (0.95 + 0.1 * S.rnd.atak())));
  if (!S.alertWyciek && S.szkody.gb >= 8) {
    S.alertWyciek = true;
    alert(S, { id: 'A3', tytul: 'Nietypowo duży transfer wychodzący', waga: 3, opis: 'ZAL-FS01 wysłał do internetu ponad 8 GB w kilka minut. Zwykle wysyła kilkadziesiąt MB na dobę.',
      obs: [['hostname', 'ZAL-FS01', 'źródło transferu'], ['ip', cel, 'adres docelowy']], szukaj: `source.ip:"${HOSTY['ZAL-FS01'].ip}" AND event.dataset:"zapora.traffic"` });
  }
}

// Napastnik patrzy na swoje sesje. Utrata JEDNEJ z nich mówi mu, że go widać: przyspiesza resztę.
// Lekcja: najpierw zakres, potem odcięcie wszystkiego naraz.
function tikReakcji(S) {
  const ile = aktywne(S).length;
  if (ile < S.ostatnioAktywne && ile > 0 && !S.sploszony) {
    S.sploszony = S.t;
    for (const x of S.plan) if (!x.zrobiony) x.t = Math.max(S.t + 2, x.t - S.pz.przyspieszenie);
  }
  if (!ile && S.wypartyOd === null) S.wypartyOd = S.t;
  if (ile) S.wypartyOd = null;
  S.ostatnioAktywne = ile;
  // Tylne drzwi: konto serwisu dostawcy HIS. Używają go dopiero, gdy stracą wszystko inne.
  if (!ile && !S.furtkaUzyta && S.t >= S.wypartyOd + S.pz.powrot) {
    S.furtkaUzyta = S.t;
    if (!furtka(S)) { vpn(S, S.t, S.dane.dostawca, S.dane.ip_vpn, false, S.konta.has(S.dane.dostawca) ? 'konto wyłączone' : 'adres zablokowany'); return; }
    vpn(S, S.t, S.dane.dostawca, S.dane.ip_vpn);
    logon(S, S.t, 'ZAL-HIS01', S.dane.dostawca, '10.20.99.7', 10);
    S.vendor = true; S.furtkaWeszli = true;
    S.szyfruje = true; S.nastepnaFala = S.t + 8;
    if (S.pz.alert_furtki) alert(S, { id: 'A8', tytul: 'Logowanie serwisu dostawcy w nocy', waga: 3, opis: `Konto ${S.dane.dostawca} (zdalny serwis HIS) weszło przez VPN i zalogowało się na ZAL-HIS01.`,
      obs: [['other', S.dane.dostawca, 'konto dostawcy', 'konto'], ['ip', S.dane.ip_vpn, 'adres, z którego przyszło połączenie'], ['hostname', 'ZAL-HIS01', 'serwer HIS']], szukaj: 'event.dataset:"zapora.vpn"' });
  }
}

function tikPlanu(S) {
  for (const x of S.plan) {
    if (x.zrobiony || S.t < x.t) continue;
    if (KROKI[x.id](S)) { x.zrobiony = S.t; continue; }
    // Nie wyszło: ślad nieudanej próby (dowód, że odcięcie działa) i kolejna za 3 minuty.
    const p = zFs(S);
    if (p) {
      if (!konto(S)) logon(S, S.t, x.id === 'gpo' ? 'ZAL-DC01' : 'ZAL-BCK01', S.maSvc ? S.dane.svc : S.dane.adm, ipHosta(S, p.host), 3, false, 'konto wyłączone');
      else fw(S, S.t, ipHosta(S, p.host), HOSTY[x.id === 'gpo' ? 'ZAL-DC01' : 'ZAL-BCK01'].ip, 445, 0, false);
    }
    x.t = S.t + 3;
  }
}

// Sygnał do serwera napastnika z każdego żywego przyczółka, a po blokadzie — odbijające się próby.
function tikSygnalu(S) {
  if (S.k % 12 !== 0) return;
  for (const p of S.przyczolki) {
    if (odciety(S, p.host) || S.zaszyfrowane.has(p.host)) continue;
    const wolno = !S.adresy.has(p.c2);
    fw(S, S.t, ipHosta(S, p.host), p.c2, 443, wolno ? 900 + Math.floor(S.rnd.atak() * 300) : 0, wolno);
  }
}

function uslugi(S) {
  const dc = dziala(S, 'ZAL-DC01');
  const stan = h => S.zaszyfrowane.has(h) ? 'zaszyfrowany' : S.wylaczone.has(h) ? 'wyłączony' : S.izolowane.has(h) ? 'odcięty' : !dc && h !== 'ZAL-DC01' ? 'bez logowania' : 'działa';
  return ['ZAL-SOR-01', 'ZAL-HIS01', 'ZAL-LAB01', 'ZAL-PACS01', 'ZAL-FS01', 'ZAL-DC01', 'ZAL-BCK01'].map(h => ({ host: h, nazwa: HOSTY[h].rola, stan: stan(h) }));
}

// ── SZUM: normalne życie szpitala, żeby szukanie było szukaniem ──
const NA_ZYWO = 4;   // średnio tyle zwykłych zdarzeń co 15 sekund, na obu poziomach
function szumMinuty(S, t, gestosc) {
  const r = S.rnd.szum, n = Math.floor(gestosc * (S.pz.szum ?? 1) * 2 * r() + r() * (S.pz.szum ?? 1));
  for (let i = 0; i < n; i++) {
    const tt = t - r() * 0.24, u = wybierz(r, PERSONEL), st = wybierz(r, S.listaStacji), co = r();
    if (!dziala(S, st)) continue;
    if (co < 0.3) { const cel = wybierz(r, ['ZAL-DC01', 'ZAL-FS01', 'ZAL-HIS01']); if (dziala(S, cel)) logon(S, tt, cel, u, ipHosta(S, st)); }
    else if (co < 0.36) dziala(S, 'ZAL-DC01') && logon(S, tt, 'ZAL-DC01', u, ipHosta(S, st), 3, false, 'błędne hasło');
    else if (co < 0.6) fw(S, tt, ipHosta(S, st), `192.0.2.${10 + Math.floor(r() * 60)}`, 443, Math.floor(2000 + r() * 900000));
    else if (co < 0.75) { const udzial = wybierz(r, ['\\\\ZAL-FS01\\grafiki', '\\\\ZAL-FS01\\kadry', '\\\\ZAL-FS01\\skany', '\\\\ZAL-FS01\\szablony']); if (dziala(S, 'ZAL-FS01')) plik(S, tt, 'ZAL-FS01', u, ipHosta(S, st), udzial); }
    else if (co < 0.93) proc(S, tt, st, u, ...wybierz(r, [['his-klient.exe', 'his-klient.exe /auto', 'explorer.exe'], ['chrome.exe', 'chrome.exe --restore', 'explorer.exe'], ['winword.exe', 'winword.exe /n', 'explorer.exe'], ['splwow64.exe', 'splwow64.exe 8192', 'winword.exe']]));
    else mail(S, tt, wybierz(r, ['biuro@apteka-centralna.example', 'zamowienia@medhurt.example', 'info@nfz-komunikaty.example']), `${u}@szpital-zalesie.example`, wybierz(r, ['Grafik na styczeń', 'Zamówienie 4471', 'Komunikat', 'Potwierdzenie dostawy']), r() < 0.3 ? 'zamowienie.pdf' : null);
  }
  // Prawdziwa, codzienna praca kont, które przejęto: bez tego konto napastnika byłoby jedynym takim w logach.
  if (r() < 0.006 * Math.min(gestosc, 3.4) && !S.konta.has(S.dane.adm)) logon(S, t, 'ZAL-HIS01', S.dane.adm, S.stacje['ZAL-IT-01'].ip, 10);
}

function historia(S) {
  const d = S.dane, st = d.stacja, ipSt = S.stacje[st].ip, FS = HOSTY['ZAL-FS01'].ip;
  // T−2 doby…T: gęściej w dzień roboczy, rzadziej w nocy (T = 23:47, więc doba liczona wstecz od niego).
  for (let t = -2880; t < 0; t += 1) { const g = (((23.78 + t / 60) % 24) + 24) % 24; szumMinuty(S, t, g > 7 && g < 16 ? 3.4 : 0.7); }
  for (const t of [-2860, -1420]) { win(S, t, 'ZAL-BCK01', 4624, 'logon', 'success', d.svc, { source: { ip: '127.0.0.1' }, winlog: { logon: { type: 5 } } }, `Logowanie usługi ${d.svc} na ZAL-BCK01 (nocna kopia)`); fw(S, t + 5, FS, HOSTY['ZAL-BCK01'].ip, 445, 38e9); }
  // Zwykłe wejścia zdalne i instalacje: bez nich samo zapytanie o VPN albo o usługi byłoby gotową odpowiedzią.
  // Każdy wchodzi zawsze z tego samego adresu, więc konto z dwoma adresami nadal się wyróżnia.
  for (const [i, u] of PERSONEL.slice(0, 7).entries()) for (const t of [-2700 + i * 31, -1330 + i * 47, ...(i % 2 ? [-420 + i * 29] : [])]) vpn(S, t, u, `192.0.2.${101 + i}`, !(i === 3 && t > -500), 'błędne hasło');
  for (const [i, h] of ['ZAL-HIS01', 'ZAL-LAB01', 'ZAL-PACS01', 'ZAL-DC01'].entries()) win(S, -2050 + i * 6, h, 7045, 'service-installed', 'success', 'SYSTEM', { service: { name: 'AgentMonitoringu' } }, `Zainstalowano usługę AgentMonitoringu na ${h}`);
  vpn(S, -2300, d.dostawca, '192.0.2.77');   // tak wygląda PRAWDZIWY serwis: w dzień, z innego adresu
  logon(S, -2298, 'ZAL-HIS01', d.dostawca, '10.20.99.7', 10);
  // Pracownik IT pomagał rano na tej stacji: jego hasło zostało w pamięci (stąd przejęte konto).
  logon(S, -900, st, d.adm, S.stacje['ZAL-IT-01'].ip, 10);
  for (const [i, u] of [d.ofiara, ...d.pozostali].entries()) mail(S, -538 + i * 0.1, d.nadawca, `${u}@szpital-zalesie.example`, 'Faktura korygująca do zapłaty', d.zalacznik);
  proc(S, -531, st, d.ofiara, 'wscript.exe', `wscript.exe D:\\${d.zalacznik.replace('.iso', '.js')}`, 'explorer.exe');
  proc(S, -530.8, st, d.ofiara, 'powershell.exe', 'powershell.exe -w hidden -enc SQBFAFgA…', 'wscript.exe');
  for (let t = -530; t < 0; t += 5) if (S.rnd.atak() < 0.9) fw(S, t, ipSt, d.c2a, 443, 900 + Math.floor(S.rnd.atak() * 300));
  for (const [i, c] of ['whoami /all', 'nltest /dclist:', 'net group "Domain Admins" /domain'].entries()) proc(S, -410 + i, st, d.ofiara, c.split(' ')[0] + '.exe', c, 'powershell.exe');
  proc(S, -301, st, 'SYSTEM', 'rundll32.exe', 'rundll32.exe comsvcs.dll, MiniDump 640 C:\\Windows\\Temp\\d.bin full', 'powershell.exe');
  // Próba tylnych drzwi: weszli na chwilę i wyszli. Kto przejrzy VPN, znajdzie drugi adres.
  vpn(S, -182, d.dostawca, d.ip_vpn);
  logon(S, -181, 'ZAL-HIS01', d.dostawca, '10.20.99.7', 10);
  logon(S, -1, 'ZAL-FS01', d.adm, ipSt);
  win(S, -0.8, 'ZAL-FS01', 7045, 'service-installed', 'success', d.adm, { service: { name: d.usluga } }, `Zainstalowano usługę ${d.usluga} na ZAL-FS01`);
  proc(S, -0.6, 'ZAL-FS01', 'SYSTEM', 'rundll32.exe', `rundll32.exe C:\\Windows\\Temp\\${d.dll},Start`, 'services.exe');
  fw(S, -0.4, FS, d.c2b, 443, 1100);
}

// ── PLAYBOOKI (wywołuje je SOAR; cel = obserwabla oznaczona jako IOC) ──
const nieznany = (S, h) => (!HOSTY[h] && !S.stacje[h] ? `${h}: nie ma takiego komputera w spisie szpitala.` : S.wylaczone.has(h) ? `${h} jest wyłączony, nie ma czego dotknąć.` : null);
const PLAYBOOKI = {
  'izolacja-hosta': {
    nazwa: 'Izolacja hosta', typ: 'hostname', przyklad: 'np. ZAL-XXX-00', min: 1,
    opis: 'Agent EDR odcina komputer od sieci. Komputer działa dalej (dowody w pamięci zostają), ale nikt z niego nie korzysta, także pacjenci i lekarze.',
    powod: nieznany,
    skutek(S, h, z) {
      S.izolowane.set(h, S.t);
      log(S, S.t, { event: { module: 'edr', dataset: 'edr.response', action: 'host-isolated', outcome: 'success' }, host: host(S, h), message: `EDR: ${h} odizolowany od sieci` });
      wynik(S, z.id, `${h} odcięty od sieci. Pamięć i dyski nienaruszone.`, true, z.zrodlo);
      if (S.zaszyfrowane.has(h)) return;
      const glos = { 'ZAL-SOR-01': ['SOR', 'Straciliśmy komputer na SOR-ze. To Wy? Mamy pacjenta w drodze!'], 'ZAL-HIS01': ['Dyżurna pielęgniarka', 'HIS nie odpowiada na żadnym oddziale.'], 'ZAL-DC01': ['Dyżurna pielęgniarka', 'Nikt nie może się zalogować, w całym szpitalu.'], 'ZAL-LAB01': ['Laboratorium', 'Wyniki nie wychodzą na oddziały.'] }[h];
      if (glos) wiadomosc(S, glos[0], glos[1], zrobione(S, 'papier') !== null ? 'info' : 'alarm');
    },
  },
  'blokada-konta': {
    nazwa: 'Blokada konta', typ: 'konto', przyklad: 'nazwa konta, np. j.kowalski', min: 1,
    opis: 'Wyłącza konto w domenie i na VPN oraz zrywa jego sesje.',
    powod: (S, u) => (S.znaneKonta.has(u) ? null : `${u}: nie ma takiego konta w domenie ZALESIE.`),
    skutek(S, u, z) {
      S.konta.set(u, S.t);
      win(S, S.t, 'ZAL-DC01', 4725, 'user-account-disabled', 'success', 'lo-soar', { user: { name: 'lo-soar', domain: DOMENA, target: { name: u } } }, `Wyłączono konto ${u}`);
      wynik(S, z.id, `Konto ${u} wyłączone, sesje zerwane.${u === S.dane.svc ? ' Uwaga: nocna kopia nie ruszy, dopóki nie dostanie nowego konta.' : ''}`, true, z.zrodlo);
    },
  },
  'blokada-adresu': {
    nazwa: 'Blokada adresu na zaporze', typ: 'ip', przyklad: 'adres zewnętrzny', min: 1,
    opis: 'Zapora odrzuca ruch do i z podanego adresu.',
    powod: (S, ip) => (ip.startsWith('10.20.') ? `${ip} to nasz adres wewnętrzny. Do odcięcia własnego komputera służy izolacja hosta.` : null),
    skutek(S, ip, z) {
      S.adresy.set(ip, S.t);
      log(S, S.t, { event: { module: 'zapora', dataset: 'zapora.config', action: 'rule-added', outcome: 'success' }, destination: { ip }, message: `Zapora: dodano regułę DENY dla ${ip}` });
      wynik(S, z.id, `Ruch do i z ${ip} zablokowany.`, true, z.zrodlo);
    },
  },
  'odlacz-kopie': {
    nazwa: 'Odłączenie repozytorium kopii', typ: null, min: 2,
    opis: 'Odłącza magazyn kopii od sieci i od serwera kopii. Kopie zostają, ale do odwołania nie robi się nowych.',
    skutek(S, _, z) { S.kopieOdlaczone ??= S.t; wynik(S, z.id, S.kopie ? 'Magazyn kopii odłączony. Ostatnia dobra kopia: z poprzedniej nocy.' : 'Magazyn odłączony, ale kopie były już skasowane.', S.kopie, z.zrodlo); },
  },
  'zabezpiecz-dowody': {
    nazwa: 'Zabezpieczenie dowodów', typ: 'hostname', przyklad: 'np. ZAL-XXX-00', min: 5,
    opis: 'Zrzut pamięci i obraz dysku. Działa także na odizolowanym komputerze. Z wyłączonego pamięci już nie ma.',
    powod: nieznany,
    skutek(S, h, z) {
      const pelne = !S.wylaczone.has(h) && !S.odtworzone.has(h);
      S.dowody.set(h, { t: S.t, pelne });
      const slad = h === S.dane.stacja ? `W pamięci: ${S.dane.zalacznik.replace('.iso', '.js')} i otwarte połączenie z ${S.dane.c2a}.` : h === 'ZAL-FS01' ? `W pamięci: ${S.dane.dll} i otwarte połączenie z ${S.dane.c2b}.` : 'Bez śladów obcych programów w pamięci.';
      wynik(S, z.id, pelne ? `${h}: pamięć i dysk zabezpieczone. ${slad}` : `${h}: jest tylko dysk, pamięć przepadła.`, true, z.zrodlo);
    },
  },
  'usun-gpo': {
    nazwa: 'Cofnięcie zmian w zasadach grup', typ: null, min: 2,
    opis: 'Przywraca zasady grup z poprzedniego dnia na kontrolerze domeny.',
    powod: S => (odciety(S, 'ZAL-DC01') ? 'ZAL-DC01 jest odcięty, nie ma jak zmienić zasad.' : null),
    skutek(S, _, z) {
      const byla = S.gpo === 'wdrozone';
      S.gpo = byla ? 'cofniete' : S.gpo;
      wynik(S, z.id, byla ? `Usunięto zasadę „${S.dane.gpo}".${S.konta.has(S.dane.svc) ? '' : ' Konto, które ją dodało, nadal działa.'}` : 'Brak różnic względem wczoraj, nie było czego cofać.', true, z.zrodlo);
      const g = krokT(S, 'gpo');
      if (byla && !S.konta.has(S.dane.svc)) { g.zrobiony = null; g.t = S.t + 4; }   // kto zostawia konto, zaprasza powtórkę
    },
  },
  'odtworz-z-kopii': {
    nazwa: 'Odtworzenie z kopii', typ: 'hostname', przyklad: 'np. ZAL-XXX-00', min: 8,
    opis: 'Stawia zaszyfrowany serwer z ostatniej kopii. Obecny dysk zostaje nadpisany.',
    powod: (S, h) => nieznany(S, h) || (!S.zaszyfrowane.has(h) ? `${h} nie jest zaszyfrowany.` : !S.kopie ? 'Nie ma z czego: kopie zostały skasowane.' : null),
    skutek(S, h, z) {
      S.zaszyfrowane.delete(h); S.izolowane.delete(h); S.odtworzone.set(h, S.t);
      const wraca = !wyparty(S) || S.gpo === 'wdrozone';
      wynik(S, z.id, `${h} odtworzony z kopii i podłączony do sieci.`, true, z.zrodlo);
      if (wraca) { S.szyfruje = true; S.nastepnaFala = Math.min(S.nastepnaFala ?? S.t, S.t + 2); }
    },
  },
};

// ── CO SIĘ ZMIENIŁO (okienko po działaniu w SOAR-ze) ──
// Po odcięciu jednego z dwóch wejść gracz ma zobaczyć, co mu to dało i co zauważył napastnik, bo to jest główna
// lekcja tego incydentu. Zdania biorą się ze stanu silnika, więc nie mogą obiecać czegoś innego, niż się dzieje.
// Na zaawansowanym zostaje sam skutek: ile wejść jeszcze zostało, gracz ustala tam sam.
const iLista = l => (l.length > 1 ? `${l.slice(0, -1).join(', ')} i ${l.at(-1)}` : l[0]);
function poPlaybooku(S, id, cele) {
  const co = [], zostalo = [], d = S.dane, x = iLista(cele), wiele = cele.length > 1;
  let napastnik = null, uwaga = false, dalej = null;
  const stracil = S.sploszony === S.t ? 'Zauważył, że stracił połączenie. Wie już, że go widzisz, i zaczyna się spieszyć.' : null;
  const wToku = (pb, lista) => S.zadania.some(z => z.skutek === 'playbook' && z.id === pb && lista.includes(z.cel));
  if (id === 'izolacja-hosta') {
    const jego = S.przyczolki.map(p => p.host), trafione = cele.filter(h => jego.includes(h));
    co.push(`${x}: ${wiele ? 'odcięte' : 'odcięty'} od sieci. Nikt już nie wejdzie z ${wiele ? 'nich' : 'niego'} na inne komputery.`);
    if (cele.some(h => KLINICZNE.includes(h))) co.push('Oddziały też straciły do tego dostęp.');
    if (!trafione.length) { napastnik = 'Nic. Nie miał tam swojego programu, więc pracuje dalej jak przedtem.'; uwaga = true; }
    else if (aktywne(S).length) {
      napastnik = stracil || 'Stracił jedno połączenie, ale to go nie zatrzymuje.'; zostalo.push('drugi komputer, na którym działa jego program');
      if (wToku(id, aktywne(S).map(p => p.host))) dalej = 'Odcinanie drugiego komputera już trwa.';
    } else napastnik = 'Stracił połączenie ze wszystkimi komputerami, na których miał swój program.';
    if (trafione.length && furtka(S)) zostalo.push('konto, którym wchodzi z internetu przez VPN');
  } else if (id === 'blokada-konta') {
    const jego = [d.adm, d.dostawca, ...(S.bck || S.maSvc ? [d.svc] : [])];
    co.push(`${x}: ${wiele ? 'konta zablokowane, ich hasła już nie działają' : 'konto zablokowane, jego hasło już nie działa'}. Nikt się ${wiele ? 'nimi' : 'nim'} nie zaloguje, także ${wiele ? 'prawdziwi właściciele' : 'prawdziwy właściciel'}.`);
    if (!cele.some(u => jego.includes(u))) { napastnik = 'Nic. Nie używał tego konta.'; uwaga = true; }
    else {
      napastnik = 'Na razie nic. Zorientuje się, gdy przy następnej próbie hasło nie zadziała.';
      if (!S.konta.has(d.adm)) zostalo.push('konto informatyka, którym chodzi po serwerach');
      if (furtka(S)) zostalo.push('konto, którym wchodzi z internetu przez VPN');
      if (S.maSvc && !S.konta.has(d.svc)) zostalo.push('konto, którym robią się kopie zapasowe');
      if (zostalo.length && wToku(id, jego)) dalej = 'Kolejna blokada już trwa.';
    }
  } else if (id === 'blokada-adresu') {
    const jego = [d.c2a, d.c2b, d.ip_vpn], reszta = jego.filter(a => !S.adresy.has(a)).length;
    co.push(`${x}: zapora nie przepuszcza już nic z ${wiele ? 'tych adresów' : 'tego adresu'} ani do ${wiele ? 'nich' : 'niego'}.`);
    if (!cele.some(a => jego.includes(a))) { napastnik = 'Nic. To nie był jego adres.'; uwaga = true; }
    else {
      napastnik = stracil || (aktywne(S).length ? 'Jedno z jego połączeń przestało działać.' : 'Jego programy nie mają już z kim się połączyć.');
      if (reszta) zostalo.push(reszta === 1 ? 'jeszcze jeden adres w internecie' : 'jeszcze dwa adresy w internecie');
    }
  } else if (id === 'odlacz-kopie') {
    uwaga = !S.kopie;
    co.push(S.kopie ? 'Kopie zapasowe są bezpieczne. Nawet po szyfrowaniu szpital da się z nich odtworzyć.' : 'Magazyn kopii jest odłączony, ale napastnik zdążył je wcześniej skasować.');
    if (S.kopie) napastnik = 'Nic, dopóki nie spróbuje ich skasować. Wtedy zobaczy, że nie ma do nich dostępu.';
  } else if (id === 'zabezpiecz-dowody') {
    co.push(`${x}: pamięć i dysk są skopiowane. Będzie można dokładnie sprawdzić, co robił tu napastnik.`);
    if (cele.some(h => !S.dowody.get(h)?.pelne)) { uwaga = true; co[0] = `${x}: zapis jest niepełny, bo pamięć przepadła przy wyłączeniu albo odtwarzaniu.`; }
  } else if (id === 'usun-gpo') {
    uwaga = S.gpo !== 'cofniete';
    co.push(uwaga ? 'Nie było czego cofać. W zasadach domeny nic się od wczoraj nie zmieniło.' : 'Polecenie, które miało uruchomić program napastnika na wszystkich komputerach, zostało usunięte.');
    if (!uwaga && !S.konta.has(d.svc)) { napastnik = 'Zobaczy, że jego polecenie zniknęło, i za kilka minut spróbuje wydać je jeszcze raz.'; zostalo.push('konto, którym wydał to polecenie'); }
  } else if (id === 'odtworz-z-kopii') {
    co.push(`${x}: ${wiele ? 'znowu działają' : 'znowu działa'}, bez płacenia okupu.`);
    if (!wyparty(S) || S.gpo === 'wdrozone') { napastnik = 'Widzi, że serwer wrócił, i może zaszyfrować go drugi raz.'; zostalo.push('wejście do szpitala'); }
  } else return null;
  if (!S.pz.prowadzenie) return { tytul: 'Wykonane', co };
  if (zostalo.length) dalej ??= 'Zamknij mu też to, zanim zdąży tego użyć.';
  return { rodzaj: uwaga || zostalo.length ? 'czesc' : 'dobrze', tytul: uwaga ? 'Wykonane, ale to niewiele zmienia' : zostalo.length ? 'Udało się, ale to nie koniec' : 'Dobrze zrobione!',
    co, napastnik, zostalo: zostalo.length ? `Nadal ma: ${iLista(zostalo)}.` : null, dalej };
}

// ── ZADANIA W SPRAWIE (tylko poziom podstawowy; treść: incydent/playbooki.js) ──
// Szablon zakłada trzy pierwsze, resztę dokłada reżyser, gdy staje się potrzebna. Na zaawansowanym
// wszystkie narzędzia leżą na stole od początku: tam wybór, po co sięgnąć, jest częścią zadania.
const ZADANIA = {
  slady: { nazwa: 'Cofnij się po śladach do początku', gdy: S => !!S.ustalenia.konto || S.t >= 4 },
  ludzie: { nazwa: 'Powiadom ludzi', gdy: S => S.t >= 3 },
  'odlacz-kopie': { gdy: S => S.bck || S.t >= 8 },
  zakres: { nazwa: 'Sprawdź, gdzie jeszcze jest napastnik', gdy: S => !!S.ustalenia.stacja || S.t >= 9 },
  'blokada-adresu': { gdy: S => !!S.ustalenia.stacja || S.alertWyciek || S.t >= 11 },
  'zabezpiecz-dowody': { gdy: S => S.izolowane.size > 0 || S.t >= 14 },
  'usun-gpo': { gdy: S => S.gpo !== null },
  'odtworz-z-kopii': { gdy: S => S.zaszyfrowane.size > 0 },
};

// ── DECYZJE (rozmowy i papiery: to, czego nie robi się w SOAR-ze) ──
const DECYZJE = {
  dyrektor: { po: 'Dyrektor już wie i zwołuje sztab. Decyzje o całym szpitalu nie są już tylko na Twojej głowie.', nazwa: 'Zadzwoń do dyrektora', opis: 'Obudź i powiedz, co wiadomo, a czego nie. Od tej chwili może zwołać sztab i podejmować decyzje za szpital.', min: 2, kto: 'Dyrektor',
    skutek: S => (S.zaszyfrowane.size ? 'Jadę. Czemu dowiaduję się dopiero, jak wszystko stoi?' : 'Dobrze, że dzwonisz teraz, a nie rano. Zwołuję sztab. Odcinaj, co musisz, biorę to na siebie.') },
  sor: { nazwa: 'Zadzwoń na SOR', opis: 'Zapytaj, co działa i co się stanie, gdy odetniesz im komputery.', min: 1, kto: 'Lekarz dyżurny SOR',
    skutek: S => (zrobione(S, 'papier') !== null ? 'Jedziemy na papierze, dajemy radę. Róbcie swoje.' : 'Na razie działa. Jak nam to wyłączysz bez uprzedzenia, nie mam listy leków pacjentów. Daj najpierw formularze.') },
  papier: { gdy: S => zrobione(S, 'sor') !== null || zrobione(S, 'dyrektor') !== null || S.izolowane.size > 0 || S.zaszyfrowane.size > 0 || S.t >= 6, po: 'Oddziały pracują na papierze. Gdy odetniesz komputery, lekarze nadal będą mieli z czego leczyć.', nazwa: 'Uruchom tryb papierowy', opis: 'Oddziały wyciągają formularze i drukują listy pacjentów, dopóki systemy działają. Łagodzi każdą przerwę, także tę, którą zrobisz sam.', min: 3, kto: 'Naczelna pielęgniarka',
    skutek: S => (dziala(S, 'ZAL-HIS01') ? 'Listy pacjentów i leków wydrukowane, formularze na oddziałach.' : 'Mamy formularze, ale list leków już nie wydrukuję. Odtwarzamy z pamięci i z kart przy łóżkach.') },
  pracownik: { gdy: S => !!S.ustalenia.stacja, nazwa: 'Zadzwoń do osoby z tej stacji', opis: 'Zapytaj, co działo się po południu, bez szukania winnego.', min: 2, kto: 'Pracownik rejestracji',
    powod: S => (S.ustalenia.stacja ? null : 'nie wiesz jeszcze, od którego komputera się zaczęło'),
    skutek: S => `Tak, po południu przyszła mailem faktura. Po otwarciu nic się nie pokazało. Dostali ją też inni. Rano był u mnie informatyk i logował się na swoje konto.` },
  dostawca: { gdy: S => 'pytanie:furtka' in S.odkryte, nazwa: 'Zadzwoń do dostawcy HIS', opis: 'Numer alarmowy serwisu. Zapytaj, kto od nich jest teraz w Waszej sieci.', min: 2, kto: 'Serwis HIS',
    skutek: S => `Od nas? Nikt. Ostatni raz łączyliśmy się dwa dni temu, w południe. Jeśli dziś ktoś wchodził na ${S.dane.dostawca}, to nie my. Wyłączcie to konto.` },
  dfir: { gdy: S => S.bck || S.t >= 12, nazwa: 'Wezwij zespół reagowania', opis: 'Firma, z którą szpital ma umowę. Przyjadą nad ranem, ale zdalnie spojrzą w logi już teraz.', min: 2, kto: 'Zespół reagowania',
    skutek: S => { S.dfirT = S.t + 8; return 'Jedziemy, będziemy przed szóstą. Zdalnie rzucimy okiem na logi, dajcie nam kilka minut. Niczego nie formatujcie.'; } },
  csirt: { gdy: S => (zrobione(S, 'dyrektor') !== null && !!S.ustalenia.konto) || S.t >= 14, po: 'Zespół, który pomaga szpitalom przy atakach, dostał ostrzeżenie i przekaże je innym.', nazwa: 'Wczesne ostrzeżenie do CSIRT CeZ', opis: 'Krótkie i niepełne wystarczy. Termin to 24 h od wykrycia, uzupełnienie do 72 h.', min: 3, kto: 'CSIRT CeZ',
    skutek: () => 'Przyjęte. Podobne zdarzenie widzimy w dwóch innych szpitalach, przekażemy ostrzeżenie dalej. Zgłoszenie uzupełnicie w 72 h.' },
  iod: { gdy: S => S.alertWyciek || !!S.ustalenia.wyciek || S.zaszyfrowane.size > 0 || S.t >= 20, po: 'Inspektor sprawdza już, czy trzeba zgłosić wyciek danych pacjentów.', nazwa: 'Zawiadom inspektora ochrony danych', opis: 'IOD ocenia, czy to naruszenie danych osobowych. Na zgłoszenie do UODO są 72 h od stwierdzenia naruszenia.', min: 2, kto: 'Inspektor ochrony danych',
    skutek: S => (S.ustalenia.wyciek ? 'Skoro wiemy, że dane wyszły, liczę 72 godziny od teraz. Przygotuję zgłoszenie do UODO i projekt zawiadomienia pacjentów.' : 'Zakładam rejestr i czekam na zakres. Powiedz mi, czy i ile danych wyszło, gdy tylko to ustalisz.') },
  komunikat: { gdy: S => zrobione(S, 'dyrektor') !== null && (S.t >= 20 || uslugi(S).some(u => u.stan !== 'działa')), nazwa: 'Wydaj krótki komunikat', opis: 'Prawdziwy i bez szczegółów technicznych: co działa, dokąd zgłaszać się z pilnymi sprawami, kiedy następna informacja.', min: 2, kto: 'Rzecznik',
    powod: S => (zrobione(S, 'dyrektor') === null ? 'komunikat w imieniu szpitala zatwierdza dyrektor' : null),
    skutek: () => 'Poszło na stronę i do dyspozytora medycznego. Następna informacja o szóstej.' },
  wylacz: { gdy: S => S.zaszyfrowane.size > 0 || S.t >= 10, nazwa: 'Wyłącz serwerownię', opis: 'Główny wyłącznik. Zatrzymuje wszystko naraz: atak, HIS, laboratorium i logowanie. Pamięć serwerów przepada.', min: 3, kto: 'Ochrona',
    skutek: S => { for (const h of Object.keys(HOSTY)) if (h !== 'ZAL-SOR-01' && h !== 'ZAL-KSG-02') S.wylaczone.set(h, S.t); return 'Zrobione, w serwerowni cisza. Na oddziałach też nic nie działa.'; } },
  okup_nie: { po: 'Dyrektor zna Twoje zdanie. Decyzja należy do niego.', nazwa: 'Doradź, żeby nie płacić', opis: 'Notatka dla dyrektora: odtwarzamy z tego, co mamy, i przygotowujemy się na publikację danych.', min: 1, kto: 'Dyrektor', widoczna: S => S.zaszyfrowane.size > 0 || zrobione(S, 'okup_nie') !== null,
    powod: S => (S.wykonane.okup_tak ? 'dyrektor zna już Twoje zdanie' : null), skutek: () => 'Zgoda. Nie będziemy płacić z publicznych pieniędzy za obietnicę złodzieja.' },
  okup_tak: { po: 'Dyrektor zna Twoje zdanie. Decyzja należy do niego.', nazwa: 'Doradź, żeby zapłacić', opis: 'Notatka dla dyrektora: zapłata może skrócić przestój.', min: 1, kto: 'Dyrektor', widoczna: S => S.zaszyfrowane.size > 0 || zrobione(S, 'okup_tak') !== null,
    powod: S => (S.wykonane.okup_nie ? 'dyrektor zna już Twoje zdanie' : null), skutek: () => 'Prawnik mówi, że to publiczne pieniądze i żadnej gwarancji. Muszę to przemyśleć.' },
};

// ── USTALENIA (gracz wpisuje, co znalazł w SIEM-ie; nic do wyboru z listy) ──
const czysc = x => x.toLowerCase().replace(/^.*\\/, '').replace(/@.*$/, '').trim();
const rowne = klucz => (S, o) => czysc(o) === String(S.dane[klucz]).toLowerCase();
const USTALENIA = {
  konto: { pytanie: 'Czyim kontem napastnik zalogował się na serwer plików?', sprawdz: rowne('adm'), po: 'To konto informatyka. Ktoś używa jego hasła.',
    podpowiedzi: ['Kto logował się zdalnie na ZAL-FS01 tuż przed pierwszym alertem?', 'Zdarzenie 4624 na ZAL-FS01, typ logowania 3. Porównaj je z chwilą instalacji usługi (7045).', S => `host.name:"ZAL-FS01" AND event.code:"7045". Konto jest w polu user.name.`] },
  stacja: { gdy: S => !!S.ustalenia.konto || S.t >= 6, pytanie: 'Z którego komputera wszedł na serwer plików?', sprawdz: (S, o) => o.toUpperCase().trim() === S.dane.stacja, po: 'Tu napastnik siedzi od popołudnia i stąd wchodzi dalej. Ten komputer trzeba będzie odciąć.',
    podpowiedzi: ['Logowanie na serwer plików przyszło z jakiegoś adresu. Czyj on jest?', 'Weź source.ip z tego logowania i poszukaj go w host.ip.', S => `host.ip:"${S.stacje[S.dane.stacja].ip}". Nazwa jest w host.name.`] },
  zalacznik: { gdy: S => !!S.ustalenia.stacja || S.t >= 16, pytanie: 'Jak nazywał się załącznik, od którego się zaczęło?', sprawdz: (S, o) => czysc(o).replace(/\.\w+$/, '') === S.dane.zalacznik.toLowerCase().replace(/\.\w+$/, ''), po: 'Ten sam mail dostały jeszcze inne osoby.',
    podpowiedzi: ['Co uruchomiono na tej stacji, zanim zaczęła łączyć się z obcym adresem?', 'Procesy (edr.process) z tej stacji z popołudnia. Szukaj programu, który uruchomił PowerShella.', () => 'process.name:"wscript.exe", a potem poczta: event.dataset:"poczta.gateway" i pole email.attachments.file.name.'] },
  wyciek: { gdy: S => S.alertWyciek || S.szkody.gb > 5 || S.t >= 12, pytanie: 'Na jaki adres wychodzą pliki z serwera plików?', sprawdz: rowne('c2b'), po: 'Tam trafiają skradzione pliki. To inny adres niż ten, z którym rozmawia pierwszy komputer.',
    podpowiedzi: ['Który nasz serwer wysyła dziś najwięcej w świat i dokąd?', 'Zapora: ruch z 10.20.1.20, posortowany po network.bytes. Pomiń ruch do naszych adresów 10.20.*.', () => 'source.ip:"10.20.1.20" AND NOT destination.ip:"10.20.0.0/16"'] },
  uslugowe: { gdy: S => S.maSvc, pytanie: 'Które konto usługowe przejęto na serwerze kopii?', sprawdz: rowne('svc'), po: 'To konto może wszystko na każdym komputerze szpitala, więc jest bardzo groźne w obcych rękach.',
    podpowiedzi: ['Czym loguje się nocna kopia? I czy to konto robi dziś coś innego niż zwykle?', 'Logowania na ZAL-BCK01 z typem 5 (usługa).', () => 'host.name:"ZAL-BCK01" AND winlog.logon.type:5'] },
  furtka: { gdy: S => (S.pz.prowadzenie && !!S.ustalenia.stacja) || !!S.ustalenia.zalacznik || ['pracownik', 'dostawca'].some(id => zrobione(S, id) !== null) || S.vendor || S.t >= 10, pytanie: 'Jakim jeszcze kontem ktoś obcy wchodził dziś z zewnątrz?', sprawdz: rowne('dostawca'), po: 'To drugie wejście do szpitala. Dopóki jest otwarte, napastnik może wrócić.',
    podpowiedzi: ['Kto w ogóle może wejść do nas z internetu? Czy wszyscy wchodzili dziś ze swoich zwykłych adresów?', 'Logi VPN z ostatnich trzech dni. Porównaj adresy tego samego konta.', () => 'event.dataset:"zapora.vpn"'] },
};

// ── ZASADY (oceniają praktykę na końcu; bezczynność niczego nie zalicza) ──
const dzialal = S => S.playbooki.length > 0 || Object.keys(S.wykonane).length > 0;
const ZASADY = [
  { id: 'zakres', tytul: 'Odcięcie napastnika od szpitala', waga: 14, sprawdz: S => (S.wypartyOd === null || !dzialal(S) ? 0 : S.szyfrowanieOd !== null && S.wypartyOd > S.szyfrowanieOd ? 0.3 : 1),
    dlaczego: 'Jego program działał na dwóch komputerach naraz. Gdy odetniesz jeden, napastnik zobaczy, że ktoś go ściga, i przyspieszy.' },
  { id: 'furtka', tytul: 'Zamknięcie drugiego wejścia', waga: 9, sprawdz: S => S.konta.has(S.dane.dostawca) || S.adresy.has(S.dane.ip_vpn) ? (S.furtkaWeszli ? 0.5 : 1) : 0,
    dlaczego: 'Firma serwisująca HIS wchodziła z internetu na samo hasło, a napastnik je znał. Dopóki to wejście jest otwarte, może wrócić.' },
  { id: 'konta', tytul: 'Zablokowanie przejętych kont', waga: 9, // Konto kopii liczy się dopiero wtedy, gdy napastnik miał do niego dostęp: kto wyrzucił go wcześniej, nie ma czego blokować.
    sprawdz: S => { const l = [S.dane.adm, ...(S.bck || S.maSvc ? [S.dane.svc] : [])]; return l.filter(k => S.konta.has(k)).length / l.length; },
    dlaczego: 'Po odcięciu komputera skradzione hasło nadal działa, tylko z innego miejsca.' },
  { id: 'kopie', tytul: 'Ocalenie kopii zapasowych', waga: 12, sprawdz: S => S.kopie && dzialal(S),
    dlaczego: 'Z kopii szpital wraca do pracy w jeden dzień, bez niej po tygodniach. Dlatego napastnik kasuje ją przed szyfrowaniem.' },
  { id: 'klinika', tytul: 'Ochrona systemów medycznych', waga: 14, sprawdz: S => dzialal(S) && 1 - KLINICZNE.filter(h => S.zaszyfrowane.has(h) || S.odtworzone.has(h)).length / KLINICZNE.length,
    dlaczego: 'HIS, laboratorium, RTG i SOR to systemy, bez których szpital nie może leczyć.' },
  { id: 'wyciek', tytul: 'Zatrzymanie wycieku', waga: 9, sprawdz: S => dzialal(S) && (S.szkody.gb < 15 ? 1 : Math.max(0, 1 - (S.szkody.gb - 15) / 65)),
    dlaczego: 'Szyfrowanie da się odkręcić z kopii. Danych, które wyszły, nie odzyska nikt.' },
  { id: 'opieka', tytul: 'Leczenie bez przerw', waga: 9, sprawdz: S => (dzialal(S) ? 1 - S.szkody.opieka / 40 : 0),
    dlaczego: 'Odcięty system też utrudnia leczenie. Gdy oddziały mają wcześniej listy na papierze, możesz odcinać bez szkody dla pacjentów.' },
  { id: 'dowody', tytul: 'Zabezpieczenie dowodów', waga: 7, sprawdz: S => [S.dane.stacja, 'ZAL-FS01'].some(h => S.dowody.get(h)?.pelne),
    dlaczego: 'Bez kopii pamięci i dysku nie wiadomo, co wykradziono, a więc i kogo zawiadomić.' },
  { id: 'dyrektor', tytul: 'Telefon do dyrektora na czas', waga: 6, sprawdz: S => { const t = zrobione(S, 'dyrektor'); return t === null ? 0 : t <= 20 ? 1 : 0.5; },
    dlaczego: 'Decyzje o pacjentach, pieniądzach i mediach nie należą do dyżurnego IT.' },
  { id: 'csirt', tytul: 'Ostrzeżenie dla CSIRT CeZ', waga: 5, sprawdz: S => zrobione(S, 'csirt') !== null,
    dlaczego: 'Ustawa daje 24 godziny, ale ostrzeżenie w nocy pomaga innym szpitalom jeszcze przed ranem.' },
  { id: 'iod', tytul: 'Zawiadomienie inspektora ochrony danych', waga: 4, gdy: S => S.szkody.gb > 1, sprawdz: S => zrobione(S, 'iod') !== null,
    dlaczego: 'Zgłoszenie do UODO ma własny termin i trafia do innej instytucji niż ostrzeżenie dla CSIRT.' },
  { id: 'ustalenia', tytul: 'Ustalenie, co się stało', waga: 10, sprawdz: S => Object.keys(S.ustalenia).length / 5,
    dlaczego: 'Odcięcie na ślepo czasem się udaje, ale nie wiesz wtedy, czy to koniec.' },
  { id: 'okup', tytul: 'Rada w sprawie okupu', waga: 3, gdy: S => S.zaszyfrowane.size > 0 || S.odtworzone.size > 0, sprawdz: S => zrobione(S, 'okup_nie') !== null,
    dlaczego: 'Zapłata nie gwarantuje ani klucza, ani skasowania danych, a szpital wydaje publiczne pieniądze.' },
];

const gb = x => `${Math.round(x)} GB`;
module.exports = {
  id: 'S02', tytul: 'Piątek, 23:47', firma: 'Szpital w Zalesiu', hosty: HOSTY,
  wstep: 'Jest noc, a ktoś obcy chodzi po komputerach szpitala. Na SOR-ze są pacjenci, dyrektor śpi i na dyżurze nie ma nikogo poza Tobą. Sprawdź, co się dzieje, i zatrzymaj to, zanim stanie szpital.',
  // Pokazuje się przed startem zegara. Mówi tyle, ile alarm i zdrowy rozsądek: niczego z tego konkretnego ataku.
  wprowadzenie: {
    sceny: [
      { rys: 'noc', tytul: 'Piątek, 23:47', tekst: 'Pilnujesz dziś w nocy komputerów szpitala w Zalesiu. Na SOR-ze są pacjenci, dyrektor śpi, a informatycy wrócą dopiero rano. Na miejscu nie ma nikogo poza Tobą.' },
      { rys: 'klucz', tytul: 'Ktoś chodzi z cudzym kluczem', tekst: 'Wyobraź sobie szpital jako budynek: komputery to pokoje, a hasła to klucze. Przed chwilą włączył się alarm w archiwum, czyli na serwerze z plikami. Ktoś tam wszedł i coś zostawił. Zamek jest cały, więc miał klucz.' },
      { rys: 'klodka', tytul: 'Czego może chcieć', tekst: 'Tak często zaczyna się atak dla okupu. Włamywacz zbiera klucze, wynosi dokumenty i niszczy kopie zapasowe. Na końcu zakłada na wszystkie pokoje własne kłódki i żąda pieniędzy. Lekarze nie widzą wtedy ani leków, ani wyników badań.' },
      { rys: 'drzwi', tytul: 'Twoje zadanie', tekst: 'Masz godzinę. Sprawdź, którędy wszedł i gdzie już był. Uprzedź ludzi, a potem zamknij mu wszystkie drzwi naraz. Jeśli zamkniesz tylko jedne, zauważy to i zacznie się spieszyć.' },
    ],
    narzedzia: [
      { nazwa: 'SIEM', jak: 'jak nagrania z kamer', tekst: 'Zapisuje, kto, kiedy i na którym komputerze coś zrobił. Tu szukasz śladów.' },
      { nazwa: 'Telefon', jak: 'ludzie w szpitalu', tekst: 'Dzwonisz do dyrektora i na oddziały. Telefon jest jeden, więc rozmawiasz z jedną osobą naraz.' },
      { nazwa: 'SOAR', jak: 'jak pilot do zamków', tekst: 'Odcina komputery od sieci i blokuje konta. Ty wskazujesz cel, a on robi resztę.' },
    ],
  },
  poziomy: {
    podstawowy: { nazwa: 'Podstawowy', opis: 'Dobry na pierwszy raz, także bez wiedzy o komputerach. Przewodnik prowadzi krok po kroku, a napastnik działa spokojniej. Pierwsze wskazówki są szybkie i tanie. Każda następna mówi więcej, ale dłużej się ładuje i zabiera dwa razy więcej punktów. Same wskazówki dają 0.',
      na_start: 'Nie musisz się na tym znać. Przewodnik po lewej stronie zawsze powie, co teraz zrobić i dlaczego. Gdy utkniesz, poproś o wskazówkę.',
      tempo: 2, przyspieszenie: 5, powrot: 6, alert_furtki: true, sprawa: true, prowadzenie: true, nazwy_zrodel: true, czas_wskazowki: [10, 15, 30, 60, 90].map(s => s / 60), szum: 0.5, szablon: 'LO-dyzur-podstawowy', cena_podpowiedzi: [0.5, 1, 1.5] },
    zaawansowany: { nazwa: 'Zaawansowany', opis: 'Alerty bez objaśnień, w tym fałszywe. Logi leżą w kilku osobnych zbiorach (indeksach), więc ślad składasz z kawałków. Sprawę zakładasz sam, wskazówek prawie nie ma, a napastnik działa szybciej.',
      na_start: 'Tu nikt nie prowadzi za rękę. Zacznij od alertów w SOAR-ze i załóż z nich sprawę.',
      tempo: 0.9, przyspieszenie: 9, powrot: 3, alert_furtki: false, sprawa: false, indeksy: true, cena_podpowiedzi: [2, 3, 5] },
  },
  dane(r) {
    const o = [...OSOBY]; const wez = () => o.splice(Math.floor(r() * o.length), 1)[0];
    const a = 20 + Math.floor(r() * 60), b = 100 + Math.floor(r() * 100);
    return {
      ofiara: wez(), pozostali: [wez(), wez()], stacja: `ZAL-REJ-0${2 + Math.floor(r() * 6)}`,
      adm: wybierz(r, ['adm.helpdesk', 'adm.serwis', 'adm.wsparcie', 'adm.stacje']), svc: wybierz(r, ['svc.backup', 'svc.kopie', 'svc.archiwum']),
      dostawca: wybierz(r, ['his.serwis', 'ext.his', 'zdalny.his']), usluga: wybierz(r, ['WinUpdSvc32', 'TelemetryHost', 'PrintCacheSvc']), dll: wybierz(r, ['mscache.dll', 'wdi32.dll', 'netapi3.dll']),
      gpo: wybierz(r, ['Aktualizacja_2026', 'Stacje_Update', 'Drukarki_v2']), exe: wybierz(r, ['updhlp.exe', 'svcrun.exe', 'winmgr32.exe']),
      zalacznik: wybierz(r, ['Faktura_korygujaca_1128.iso', 'FV_korekta_4417.iso', 'Korekta_FV_2209.iso']), nadawca: wybierz(r, ['rozliczenia@medhurt-faktury.example', 'ksiegowosc@apteka-centrala.example']),
      c2a: `198.51.100.${a}`, c2b: `203.0.113.${b}`, ip_vpn: `198.51.100.${a + 110}`,
    };
  },
  normalizuj(typ, x) { const s = String(x).trim(); return typ === 'hostname' ? s.toUpperCase().split('.')[0] : typ === 'konto' ? czysc(s) : s; },
  start(S) {
    S.stacje = { 'ZAL-IT-01': { ip: '10.20.10.5' } };
    for (let i = 1; i <= 8; i++) S.stacje[`ZAL-REJ-0${i}`] = { ip: `10.20.10.${20 + i}` };
    for (let i = 3; i <= 5; i++) S.stacje[`ZAL-KSG-0${i}`] = { ip: `10.20.11.${10 + i}` };
    S.listaStacji = Object.keys(S.stacje).filter(h => h !== 'ZAL-IT-01');
    S.znaneKonta = new Set([...OSOBY, ...PERSONEL, S.dane.adm, S.dane.svc, S.dane.dostawca]);
    Object.assign(S, { przyczolki: [{ host: S.dane.stacja, c2: S.dane.c2a }, { host: 'ZAL-FS01', c2: S.dane.c2b }], ostatnioAktywne: 2, wypartyOd: null, sploszony: null,
      maSvc: false, bck: false, kopie: true, kopieOdlaczone: null, gpo: null, szyfruje: false, szyfrowanieOd: null, furtkaUzyta: null, vendor: false, plan: [] });
    historia(S);
    for (const [id, t] of [['kopie_wejscie', 5], ['konto_uslugi', 15], ['kasowanie_kopii', 24], ['gpo', 31], ['szyfrowanie', 37]]) zaplanuj(S, id, t);
    alert(S, { id: 'A1', tytul: 'Nietypowa usługa na serwerze plików', waga: 2, opis: `Na ZAL-FS01 zainstalowano usługę „${S.dane.usluga}" zaraz po zdalnym logowaniu. Usługa uruchomiła program z katalogu tymczasowego.`,
      obs: [['hostname', 'ZAL-FS01', 'host, na którym powstała usługa'], ['filename', S.dane.dll, 'uruchomiony plik']], szukaj: 'host.name:"ZAL-FS01" AND event.code:"7045"' });
    wiadomosc(S, 'SIEM', S.pz.prowadzenie ? 'Alarm: ktoś zalogował się z daleka na serwer plików ZAL-FS01 i zostawił tam nieznany program.' : 'Alert: nietypowa usługa na serwerze plików ZAL-FS01. Szczegóły w SOAR-ze.', 'alarm');
  },
  tik(S, dt) {
    // Gęściej niż w historii: gracz ma widzieć, że logi spływają, a nie zgadywać, czy SIEM żyje.
    szumMinuty(S, S.t, NA_ZYWO / (S.pz.szum ?? 1));
    tikReakcji(S); tikPlanu(S); tikWycieku(S, dt); tikSygnalu(S);
    const przed = S.zaszyfrowane.size; tikSzyfrowania(S);
    if (S.szyfrowanieOd === null && S.zaszyfrowane.size > przed) S.szyfrowanieOd = S.t;
    const papier = zrobione(S, 'papier') !== null ? 0.2 : 1;
    for (const u of uslugi(S)) if (u.stan !== 'działa') S.szkody.opieka += HOSTY[u.host].opieka * dt * papier;
    this.zdarzenia(S);
  },
  // Świat puka do dyżurki. Zdarzenia zależą od stanu, każde raz.
  zdarzenia(S) {
    const raz = (id, warunek, od, tekst, rodzaj) => { S.raz ??= new Set(); if (!S.raz.has(id) && warunek) { S.raz.add(id); wiadomosc(S, od, tekst, rodzaj); } };
    raz('wolno', S.szkody.gb > 15 && S.t < 40, 'Dyżurna pielęgniarka', 'Internet strasznie wolny, wyniki z zewnętrznego laboratorium się nie otwierają. Coś robicie?', 'info');
    raz('dyr', S.t >= 25 && !S.wykonane.dyrektor, 'Portier', 'Na oddziałach pytają, co się dzieje. Dyrektor już wie?', 'info');
    raz('dfir', S.dfirT && S.t >= S.dfirT, 'Zespół reagowania', S.konta.has(S.dane.dostawca) ? 'Przejrzeliśmy logi. Konto serwisu HIS macie już wyłączone, dobrze. Sprawdźcie jeszcze, czy nic nie zostało na serwerze kopii.' : 'Przejrzeliśmy logi. Zanim uznacie, że to koniec, popatrzcie, kto i skąd wchodził dziś przez VPN.', 'odpowiedz');
    if (!S.pz.sprawa) for (const f of FALSZYWE) { S.falsz ??= new Set(); if (!S.falsz.has(f.id) && S.t >= f.t) { S.falsz.add(f.id); f.logi?.(S); alert(S, f); } }
  },
  playbooki: PLAYBOOKI, zadania: ZADANIA, decyzje: DECYZJE, ustalenia: USTALENIA, zasady: ZASADY, poPlaybooku, prowadzenie: PROWADZENIE, uslugi,
  // Ściąga dla obu poziomów: to wie każdy na dyżurze. Stacji celowo nie ma, bo „czyj to adres" jest pytaniem gry.
  sciaga: {
    serwery: Object.entries(HOSTY).map(([host, h]) => [host, h.ip, h.rola]),
    kody: [['4624', 'udane logowanie (typ 3: przez sieć, 5: usługa, 10: zdalny pulpit)'], ['4625', 'nieudane logowanie'], ['7045', 'zainstalowano usługę'], ['5136', 'zmiana w domenie, np. zasady grup'], ['5145', 'dostęp do udziału z plikami']],
    // Wzory do przerobienia, a nie odpowiedzi: komputery, konta i adresy w nich nie mają nic wspólnego z atakiem.
    zapytania: [
      ['Kto logował się na komputer', 'host.name:"ZAL-HIS01" AND event.code:"4624"'],
      ['Nieudane logowania', 'event.code:"4625"'],
      ['Co robiło konto', 'user.name:"t.kos"'],
      ['Czyj to adres', 'host.ip:"10.20.11.13"'],
      ['Jakie programy uruchomiono na komputerze', 'host.name:"ZAL-KSG-03" AND event.dataset:"edr.process"'],
      ['Dokąd w internecie łączył się komputer', 'source.ip:"10.20.11.13" AND NOT destination.ip:"10.20.0.0/16"'],
      ['Zainstalowane usługi', 'event.code:"7045"'],
      ['Wejścia przez VPN', 'event.dataset:"zapora.vpn"'],
      ['Maile z załącznikiem', '_exists_:email.attachments.file.name'],
    ],
    pola: [['host.name', 'komputer, którego dotyczy wpis'], ['host.ip', 'adres tego komputera'], ['user.name', 'konto'], ['source.ip', 'skąd przyszło połączenie'], ['destination.ip', 'dokąd poszło'], ['network.bytes', 'ile bajtów przesłano'], ['process.name', 'uruchomiony program'], ['winlog.logon.type', 'typ logowania'], ['email.to.address', 'odbiorca maila']],
    playbooki: Object.values(PLAYBOOKI).map(p => ({ nazwa: p.nazwa, typ: p.typ || null, min: p.min })),
    zrodla: [['windows.security', 'logowania i zmiany w Windows'], ['edr.process', 'uruchomione programy'], ['zapora.traffic', 'połączenia sieciowe'], ['zapora.vpn', 'wejścia z internetu przez VPN'], ['poczta.gateway', 'maile']],
  },
  skutki: S => ({
    'Wykradzione dane': gb(S.szkody.gb), 'Zaszyfrowane systemy': [...S.zaszyfrowane.keys()].join(', ') || 'żadne', 'Odtworzone z kopii': [...S.odtworzone.keys()].join(', ') || (S.zaszyfrowane.size ? 'nic' : 'nie było potrzeby'),
    'Kopie zapasowe': S.kopie ? 'ocalały' : 'skasowane', 'Napastnik na koniec': wyparty(S) ? 'odcięty' : 'nadal w sieci', 'Utrudnienia w leczeniu': S.szkody.opieka < 5 ? 'małe' : S.szkody.opieka < 20 ? 'odczuwalne' : 'poważne',
  }),
  debrief: S => {
    const d = S.dane, m = t => `${Math.round(t)} min po alarmie`;
    return { prawda: [
      `Po południu ${d.ofiara} otwiera na ${d.stacja} załącznik ${d.zalacznik}. Komputer zaczyna łączyć się z adresem napastnika, ${d.c2a}.`,
      `Rano logował się tam pracownik IT. Napastnik wyciąga z pamięci hasło konta ${d.adm}.`,
      `Trzy godziny przed alarmem próbuje drugiego wejścia: loguje się przez VPN na konto ${d.dostawca} z adresu ${d.ip_vpn}.`,
      `23:47: wchodzi na serwer plików i uruchamia tam swój program. Ten łączy się już z innym adresem (${d.c2b}).`,
      S.maSvc ? `Na serwerze kopii przejmuje ${d.svc}, konto z prawami administratora domeny.` : `Nie zdążył przejąć konta ${d.svc} na serwerze kopii.`,
      S.sploszony ? `${m(S.sploszony)}: traci jedno z wejść, widzi, że go odkryto, i przyspiesza.` : null,
      S.furtkaWeszli ? `${m(S.furtkaUzyta)}: wraca na konto dostawcy HIS.` : null,
      S.szyfrowanieOd !== null ? `${m(S.szyfrowanieOd)}: zaczyna się szyfrowanie.` : 'Szyfrowanie nie ruszyło.',
    ].filter(Boolean), pytania: ['Kto u nas może o północy odciąć serwer i czy ta osoba o tym wie?', 'Które konta usługowe mają prawa administratora domeny?', 'Czy dostawcy, którzy łączą się z nami zdalnie, muszą podać coś więcej niż hasło?', 'Czy ktoś, kto pozna hasło administratora, może skasować nasze kopie?'] };
  },
  // Do testów i dla prowadzącego: rozgrywka wzorcowa jako lista [minuta, operacja].
  automaty: {
    wzorcowo: S => [
      [1, { op: 'decyzja', id: 'papier' }], [3, { op: 'ustalenie', id: 'konto', odpowiedz: S.dane.adm }], [4, { op: 'ustalenie', id: 'stacja', odpowiedz: S.dane.stacja }],
      [4.5, { op: 'decyzja', id: 'dyrektor' }], [7, { op: 'decyzja', id: 'dostawca' }], [9, { op: 'ustalenie', id: 'furtka', odpowiedz: S.dane.dostawca }], [10, { op: 'playbook', id: 'odlacz-kopie', cele: [] }],
      [11, { op: 'playbook', id: 'blokada-konta', cele: [S.dane.adm, S.dane.dostawca, S.dane.svc] }], [11, { op: 'playbook', id: 'izolacja-hosta', cele: [S.dane.stacja, 'ZAL-FS01'] }],
      [12, { op: 'playbook', id: 'zabezpiecz-dowody', cele: [S.dane.stacja, 'ZAL-FS01'] }], [12.5, { op: 'ustalenie', id: 'wyciek', odpowiedz: S.dane.c2b }], [13, { op: 'playbook', id: 'blokada-adresu', cele: [S.dane.c2a, S.dane.c2b, S.dane.ip_vpn] }],
      [14, { op: 'decyzja', id: 'csirt' }], [18, { op: 'decyzja', id: 'iod' }], [19, { op: 'ustalenie', id: 'zalacznik', odpowiedz: S.dane.zalacznik }],
    ],
    // Ktoś, kto działa dobrze, ale późno: tak wygląda pierwsza gra większości osób.
    pozno: S => [
      [6, { op: 'decyzja', id: 'dyrektor' }], [12, { op: 'ustalenie', id: 'konto', odpowiedz: S.dane.adm }], [16, { op: 'ustalenie', id: 'stacja', odpowiedz: S.dane.stacja }], [17, { op: 'decyzja', id: 'papier' }],
      [20, { op: 'playbook', id: 'blokada-konta', cele: [S.dane.adm] }], [21, { op: 'playbook', id: 'izolacja-hosta', cele: [S.dane.stacja, 'ZAL-FS01'] }], [24, { op: 'playbook', id: 'blokada-konta', cele: [S.dane.adm, S.dane.svc] }],
      [26, { op: 'decyzja', id: 'csirt' }], [30, { op: 'decyzja', id: 'dostawca' }], [33, { op: 'playbook', id: 'blokada-konta', cele: [S.dane.adm, S.dane.svc, S.dane.dostawca] }], [35, { op: 'playbook', id: 'zabezpiecz-dowody', cele: ['ZAL-FS01'] }],
    ],
    polowicznie: S => [[8, { op: 'playbook', id: 'izolacja-hosta', cele: ['ZAL-FS01'] }], [12, { op: 'decyzja', id: 'dyrektor' }]],
    wylacznik: () => [[5, { op: 'decyzja', id: 'wylacz' }]],
    bezczynnie: () => [],
  },
};

// Fałszywe alarmy (tylko poziom zaawansowany): prawdziwe zdarzenia z niewinnym wyjaśnieniem w logach.
const FALSZYWE = [
  { id: 'F1', t: 0.5, tytul: 'Seria nieudanych logowań', waga: 2, opis: 'Konto t.kos: 6 nieudanych logowań w 2 minuty na ZAL-DC01.', obs: [['other', 't.kos', 'konto', 'konto'], ['ip', '10.20.10.27', 'adres źródłowy']],
    logi: S => { for (let i = 0; i < 6; i++) logon(S, S.t - 0.4 + i * 0.05, 'ZAL-DC01', 't.kos', '10.20.10.27', 3, false, 'błędne hasło'); logon(S, S.t, 'ZAL-DC01', 't.kos', '10.20.10.27'); } },
  { id: 'F2', t: 7, tytul: 'Skanowanie portów z sieci wewnętrznej', waga: 2, opis: '10.20.10.5 połączył się z 40 adresami w minutę.', obs: [['ip', '10.20.10.5', 'źródło skanowania']],
    logi: S => { for (let i = 0; i < 40; i++) fw(S, S.t - 0.2 + i * 0.004, '10.20.10.5', `10.20.12.${10 + i}`, 9100, 60); proc(S, S.t - 0.3, 'ZAL-IT-01', 'SYSTEM', 'inwentarz.exe', 'inwentarz.exe --drukarki --harmonogram=nocny', 'taskeng.exe'); } },
  { id: 'F3', t: 13, tytul: 'Uruchomienie PowerShella przez administratora', waga: 2, opis: 'Na ZAL-LAB01 uruchomiono skrypt PowerShell poza godzinami pracy.', obs: [['hostname', 'ZAL-LAB01', 'host']],
    logi: S => proc(S, S.t, 'ZAL-LAB01', 'SYSTEM', 'powershell.exe', 'powershell.exe -File C:\\LAB\\czyszczenie_kolejki.ps1', 'taskeng.exe') },
];
