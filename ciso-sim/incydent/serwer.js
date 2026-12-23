// ── REŻYSER: serwer incydentu na godzinę ──
// Trzyma sesje graczy, co 3 s przesuwa każdy trwający incydent do bieżącej minuty i dosyła to, co
// właśnie się wydarzyło: logi do indeksu gracza, alerty do jego organizacji, wyniki playbooków do
// zadań. W SIEM-ie nic nie pojawia się przed czasem, bo zdarzenia powstają dopiero, gdy zajdą.
//
// Słucha wyłącznie na 127.0.0.1. Z zewnątrz widać tylko /lo/ (nginx); /soar/ woła lokalny n8n.
// Konta zakłada cli.js (root), także te zatwierdzone na stronie /lo/admin — ten proces nie ma praw
// admina do SIEM-a ani SOAR-a, zostawia tylko zgodę w kolejce (rejestr.js).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const X = require('./silnik');
const SIEM = require('./siem');
const SOAR = require('./soar');
const PB = require('./playbooki');
const REJ = require('./rejestr');
const scen = require('../scenariusze/S02-piatek.godzina');
const samouczek = require('../scenariusze/S02-samouczek.godzina');
const scenDla = poziom => (poziom === 'samouczek' ? samouczek : scen);

const env = n => { const v = process.env[n]; if (!v) { console.error(`Brak zmiennej ${n}`); process.exit(1); } return v; };
// Zgoda bez prowadzącego: tylko tam, gdzie do gry nie dostanie się nikt obcy, bo każda rejestracja zakłada
// konta w SIEM-ie i SOAR-ze. Limity rejestracji działają tak samo.
const AUTO_ZGODA = process.env.LO_AUTO_ZGODA === '1';
const DANE = env('LO_DANE'), PORT = Number(process.env.LO_PORT || 31700);
const es = SIEM.klient({ url: env('LO_SIEM_URL'), user: env('LO_SIEM_USER'), haslo: env('LO_SIEM_HASLO') });
const soar = SOAR.klient({ url: env('LO_SOAR_URL'), klucz: env('LO_SOAR_KLUCZ') });
const DIR = path.join(DANE, 'sesje');
fs.mkdirSync(DIR, { recursive: true });

const rejestr = REJ(DANE), { admini } = rejestr;
// Lista graczy jest potrzebna przy każdym żądaniu, a zmienia ją tylko `lo-gra` (podmienia cały plik).
let listaG = null;
function gracze() {
  const s = fs.statSync(path.join(DANE, 'gracze.json'), { throwIfNoEntry: false }), znak = s ? `${s.ino}|${s.mtimeMs}|${s.size}` : '';
  if (listaG?.znak !== znak) listaG = { znak, G: rejestr.gracze() };
  return listaG.G;
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const rowne = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Najwyżej `ile` zadań naraz, reszta czeka w kolejce.
function bramka(ile) {
  const czekaja = []; let trwa = 0;
  return async f => {
    if (trwa >= ile) await new Promise(ok => czekaja.push(ok)); else trwa++;
    try { return await f(); } finally { const n = czekaja.shift(); n ? n() : trwa--; }
  };
}

// ── SESJE GRY ──
// W pamięci są tylko gry, które trwają. Zakończona leży na dysku razem z ekranem wyniku, a tu zostaje o niej kilka pól:
// inaczej pamięć zajmowałby każdy, kto kiedykolwiek zagrał, i po restarcie wczytywałyby się też stare gry.
const gry = new Map();         // gracz → { meta, S }
const skonczone = new Map();   // gracz → { poziom, indeksy, t, wynik, zamknieta }
const wSkrocie = m => ({ poziom: m.poziom, indeksy: m.indeksy, t: m.koniec.gra.koniec.t, wynik: m.koniec.gra.koniec.wynik, zamknieta: !!m.koniec.zamknieta, proby: 0 });
const plikSesji = g => path.join(DIR, `${g}.json`);
function zapisz(g) {
  g.meta.ops = g.S.ops;
  zapiszPlik(g.meta);
}
function zapiszPlik(meta) {
  const f = plikSesji(meta.gracz);
  fs.writeFileSync(f + '.tmp', JSON.stringify(meta));
  fs.renameSync(f + '.tmp', f);   // zerwany zapis nie może zjeść trwającej gry
}
const zDysku = gracz => JSON.parse(fs.readFileSync(plikSesji(gracz), 'utf8'));
const teraz = m => (Date.now() - m.t0) / 60000;
for (const f of fs.readdirSync(DIR).filter(f => f.endsWith('.json'))) {
  const meta = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
  if (meta.koniec) { skonczone.set(meta.gracz, wSkrocie(meta)); continue; }
  // Po zmianie scenariusza stara gra może się nie odtworzyć. Jeden taki plik nie może zatrzymać serwera
  // wszystkim: odkładamy go obok (nie kasujemy), a gracz zaczyna od nowa.
  try { gry.set(meta.gracz, { meta, S: X.odtworz({ poziom: meta.poziom, seed: meta.seed, czas_wskazowki: meta.czas_wskazowki ?? 0, wersja: meta.wersja }, scenDla(meta.poziom), meta.ops, teraz(meta)) }); X.zapomnij(gry.get(meta.gracz).S, meta.wyslane.logi); }
  catch (e) { console.error(`Gra „${meta.gracz}" nie pasuje do obecnego scenariusza, odkładam: ${e.message}`); fs.renameSync(path.join(DIR, f), path.join(DIR, `${f}.odlozona-${meta.id}`)); }
}

// Jedna gra na poziom: drugie podejście z pamięci psułoby ranking. Samouczek można powtarzać.
const LIMIT_GIER = Number(process.env.LO_LIMIT_GIER || 1);
// Pomyłka przy wyborze poziomu: nic jeszcze nie zrobiono i minęły niecałe dwie minuty.
const pomylka = g => !g.S.koniec && g.S.t < 2 && !g.S.ops.length;
const ileZostalo = (gracz, poziom) => { const g = gry.get(gracz); return Math.max(0, rejestr.zostalo(gracz, poziom, LIMIT_GIER) - (g && g.meta.poziom === poziom && !g.S.koniec && !pomylka(g) ? 1 : 0)); };
function czyMoze(gracz, poziom) {
  const g = gry.get(gracz);
  if (g && !g.S.koniec) X.przesun(g.S, teraz(g.meta));
  if (g?.S.koniec) zanotujKoniec(g);
  if (g && g.meta.poziom !== 'samouczek' && !g.S.koniec && !pomylka(g)) throw X.odmowa('Twoja gra jeszcze trwa. Najpierw ją dokończ albo zakończ dyżur.');
  if (poziom !== 'samouczek' && !ileZostalo(gracz, poziom)) throw X.odmowa('Tę grę masz już za sobą. Kolejną może przyznać tylko osoba prowadząca.');
}
async function nowaGra(gracz, poziom) {
  const G = gracze()[gracz];
  const stara = gry.get(gracz), po = skonczone.get(gracz);
  await zamykane.get(gracz);
  if (stara) {
    await stara.wysylka;
    if (!stara.S.koniec) X.przesun(stara.S, teraz(stara.meta));
    // Przerwana gra to też podejście, inaczej dałoby się powtarzać początek do skutku. Pomyłka przy wyborze poziomu się nie liczy.
    if (!pomylka(stara)) rejestr.zanotuj(stara.meta, stara.S);
    gry.delete(gracz);
  }
  const indeksy = !!scenDla(poziom).poziomy[poziom].indeksy, wersje = scenDla(poziom).poziomy[poziom].wersje;
  // Poprzednia wersja z wyników, a nie z ostatniej sesji: tę mógł nadpisać samouczek albo gra na podstawowym.
  const poprzednia = wersje && (stara?.meta.wersja || rejestr.wyniki().filter(w => w.gracz === gracz && w.wersja).sort((a, b) => b.start - a.start)[0]?.wersja);
  await SIEM.przygotuj(es, { gracz, poziom, indeksy });
  // Po poprzedniej grze konto w SOAR-ze jest tylko do odczytu. Bez cofnięcia tego gracz nie mógłby nic zrobić.
  if (po) await SOAR.dostep(soar(G.org), G, 'analyst').catch(e => { if (po.zamknieta && po.poziom !== 'samouczek') throw e; });
  await SOAR.archiwizuj(soar(G.org));
  const wzor = { samouczek: PB.szablonSamouczka, podstawowy: PB.szablonPodstawowy }[poziom];
  if (wzor) await soar(G.org)('POST', '/api/v1/caseTemplate', wzor(gracz), { wolno: [400] });
  const meta = { id: crypto.randomBytes(5).toString('hex'), gracz, login: G.login, org: G.org, poziom, seed: crypto.randomBytes(6).toString('hex'), czas_wskazowki: scenDla(poziom).poziomy[poziom].czas_wskazowki ?? 0, indeksy, ...(wersje ? { wersja: X.losujWersje(wersje, poprzednia) } : {}), t0: Date.now(), ops: [], wyslane: { logi: 0, alerty: 0, zadania: 0, cele: 0, uruchom: 0, wyniki: 0 }, sprawa: null };
  const g = { meta, S: X.nowy({ poziom, seed: meta.seed, czas_wskazowki: meta.czas_wskazowki, wersja: meta.wersja }, scenDla(poziom)) };
  skonczone.delete(gracz); gry.set(gracz, g); zapisz(g);
  await wyslij(g);
}

// ── KONIEC GRY: wszystko wysłane → ekran wyniku na dysk, gra z pamięci, historia tylko do odczytu ──
const zamykane = new Map();   // gracz → trwające zamykanie
function odloz(g) {
  g.odKonca ??= Date.now();
  // Gdy SIEM albo SOAR nie przyjmuje reszty, czekamy 10 minut. Dłużej nie: jedna zepsuta sprawa nie może zajmować pamięci.
  if (g.wysylka || (zaległe(g) && Date.now() - g.odKonca < 600e3)) return;
  const { gracz } = g.meta, gra = widokGry(g);
  g.meta.ops = g.S.ops;
  const meta = { ...g.meta, koniec: { gra, sciaga: X.sciaga(g.S, scen.sciaga), zamknieta: g.meta.poziom === 'samouczek' } };   // po samouczku od razu zaczyna się gra
  zapiszPlik(meta); gry.delete(gracz); skonczone.set(gracz, wSkrocie(meta));
}
function zamknijHistorie(gracz, s) {
  const G = gracze()[gracz];
  if (s.zamknieta || s.proby >= 10 || zamykane.has(gracz) || startuje.has(gracz) || !G) return;
  s.proby++;
  zamykane.set(gracz, (async () => {
    await SIEM.tylkoOdczyt(es, { gracz, poziom: s.poziom, indeksy: s.indeksy });
    await SOAR.tylkoOdczyt(soar(G.org), G, `Koniec gry. Wynik: ${s.wynik ?? 'brak'} na 100. Sprawa jest tylko do odczytu.`);
    s.zamknieta = true;
    if (skonczone.get(gracz) === s) { const m = zDysku(gracz); m.koniec.zamknieta = true; zapiszPlik(m); }
  })().catch(e => console.error(new Date().toISOString(), gracz, `historia tylko do odczytu, próba ${s.proby}:`, e.message)).finally(() => zamykane.delete(gracz)));
}

// Tekst jednej porcji to ok. 1 MB, a zaległości po awarii SIEM-u albo restarcie mają wszyscy naraz. Bez tej bramki samo
// przygotowanie ich do wysłania przepełniało pamięć.
const PORCJA = 1000, wysylkaLogow = bramka(4);
// Kursory rosną dopiero po udanej wysyłce, więc chwilowy brak SIEM-a albo SOAR-a niczego nie gubi.
// Każdy kanał osobno: awaria SOAR-a nie zatrzymuje logów.
function wyslij(g) {
  if (g.wysylka) return g.wysylka;
  const { meta, S } = g, w = meta.wyslane, api = soar(meta.org);
  const kanal = async (nazwa, f) => { try { await f(); g.blad = { ...g.blad, [nazwa]: null }; } catch (e) { if (g.blad?.[nazwa] !== e.message) console.error(new Date().toISOString(), meta.gracz, nazwa, e.message); g.blad = { ...g.blad, [nazwa]: e.message }; } };
  g.wysylka = Promise.all([
    kanal('siem', async () => { while (w.logi < S.logi.length) await wysylkaLogow(async () => { const n = Math.min(w.logi + PORCJA, S.logi.length); await SIEM.wyslij(es, meta, 'siem', S.logi.slice(w.logi, n)); w.logi = n; X.zapomnij(S, n); }); }),
    kanal('soar', async () => {
      while (w.alerty < S.alerty.length) { const a = S.alerty[w.alerty]; await SIEM.wyslij(es, meta, 'alerty', [SIEM.alertDoSiem(a)]); await SOAR.alert(api, meta, a, S.pz); w.alerty++; }
      while (meta.sprawa && w.zadania < S.zadaniaSoar.length) { await SOAR.zadanie(api, meta.sprawa, PB.zadanie(meta.gracz, S.zadaniaSoar[w.zadania].id)); w.zadania++; }
      // `?? 0`: sesje sprzed tej zmiany nie mają tego kursora.
      while (meta.sprawa && (w.cele ?? 0) < S.celeSoar.length) { await SOAR.oznacz(api, meta.sprawa, S.celeSoar[w.cele ?? 0]); w.cele = (w.cele ?? 0) + 1; }
      while (meta.sprawa && (w.uruchom ?? 0) < S.uruchomSoar.length) { await SOAR.uruchom(api, meta.sprawa, S.scen.playbooki[S.uruchomSoar[w.uruchom ?? 0].pb].nazwa); w.uruchom = (w.uruchom ?? 0) + 1; }
      while (w.wyniki < S.wyniki.length) { const r = S.wyniki[w.wyniki]; if (r.zrodlo) await SOAR.wpis(api, r.zrodlo, `${r.ok ? '✅' : '⚠️'} **T+${Math.floor(r.t)} min** ${r.tekst}`); w.wyniki++; }
    }),
  ]).then(() => { g.wysylka = null; if (gry.get(meta.gracz) === g) zapisz(g); });
  return g.wysylka;
}
const zaległe = g => { const w = g.meta.wyslane; return w.logi < g.S.logi.length || w.alerty < g.S.alerty.length || w.zadania < g.S.zadaniaSoar.length || (w.cele ?? 0) < g.S.celeSoar.length || (w.uruchom ?? 0) < g.S.uruchomSoar.length || w.wyniki < g.S.wyniki.length; };
// Gracza usuniętego z konsoli (lo-gra usun) nie trzymamy dalej: jego gra straszyłaby na ekranie w sali.
setInterval(() => { const G = gracze(); for (const n of gry.keys()) if (!Object.hasOwn(G, n)) { gry.delete(n); fs.rmSync(plikSesji(n), { force: true }); }
  for (const [n, s] of skonczone) Object.hasOwn(G, n) ? zamknijHistorie(n, s) : skonczone.delete(n);
  for (const [k, s] of sesje) if (s.do < Date.now()) sesje.delete(k);
  for (const [m, okres] of [[proby, 5 * 60e3], [rejestracje, 3600e3]]) for (const [k, l] of m) if (l.at(-1) < Date.now() - okres) m.delete(k); }, 30000);
setInterval(() => { for (const g of gry.values()) { if (!g.S.koniec) X.przesun(g.S, teraz(g.meta)); zanotujKoniec(g); if (zaległe(g)) wyslij(g); if (g.S.koniec) { odloz(g); const s = skonczone.get(g.meta.gracz); if (s) zamknijHistorie(g.meta.gracz, s); } } }, 3000);

// Od razu, a nie przy następnym obiegu: z podsumowania jest przycisk do rankingu i wynik ma już tam być.
function zanotujKoniec(g) { if (g.S.koniec && !g.zanotowana) { rejestr.zanotuj(g.meta, g.S); g.zanotowana = true; } }

function operacja(gracz, op) {
  const g = gry.get(gracz);
  if (!g) throw X.odmowa(skonczone.has(gracz) ? 'Ta gra jest już zakończona. Możesz ją przeglądać, ale nic się nie zmieni.' : 'nie trwa żadna gra: zacznij ją w Centrum incydentu');
  X.przesun(g.S, teraz(g.meta));
  const r = X.wykonaj(g.S, op);
  zanotujKoniec(g);
  zapisz(g); wyslij(g);
  return r;
}

// ── LOGOWANIE: hasło (scrypt), ciasteczko, limit prób ──
const sesje = new Map(), proby = new Map();
const CZAS_SESJI = 10 * 3600e3;
const skrotHasla = (haslo, sol) => new Promise((ok, zle) => crypto.scrypt(haslo, sol, 32, (e, k) => (e ? zle(e) : ok(k.toString('hex')))));   // w tle: 50 osób logujących się naraz nie zatrzymuje gier
async function zaloguj(nick, haslo, ip) {
  const klucz = `${ip}|${nick}`, p = (proby.get(klucz) || []).filter(t => t > Date.now() - 5 * 60e3);
  if (p.length >= 8) throw X.odmowa('Za dużo prób. Poczekaj 5 minut.', 429);
  const z = [admini(), gracze()].find(x => Object.hasOwn(x, nick)), admin = !!z && Object.hasOwn(admini(), nick), G = z ? z[nick] : rejestr.zgloszenie(nick);
  // Liczymy skrót także dla nieznanego gracza: czas odpowiedzi nie zdradza, kto istnieje.
  // Próbę liczymy z góry, bo skrót liczy się w tle i wiele prób naraz ominęłoby limit.
  proby.set(klucz, [...p, Date.now()]);
  const h = await skrotHasla(haslo, G ? G.sol : 'brak');
  if (!G || !rowne(h, G.skrot)) { throw X.odmowa('Zła nazwa albo hasło.', 401); }
  proby.delete(klucz);
  if (!z) return { czeka: rejestr.stanKonta(G), trwa: G.od ? Math.round((Date.now() - G.od) / 1000) : 0 };   // hasło dobre, ale konto jeszcze nie istnieje
  const token = crypto.randomBytes(32).toString('base64url');
  sesje.set(sha(token), { gracz: nick, admin, do: Date.now() + CZAS_SESJI });
  return { token, admin };
}
function ktoTo(req, admin = false) {
  const m = /(?:^|;\s*)lo_sesja=([\w-]+)/.exec(req.headers.cookie || '');
  const s = m && sesje.get(sha(m[1]));
  if (!s || s.do < Date.now() || s.admin !== admin || !Object.hasOwn(admin ? admini() : gracze(), s.gracz)) throw X.odmowa('zaloguj się', 401);
  return s.gracz;
}

const cialo = req => new Promise((ok, zle) => {
  let d = ''; req.setEncoding('utf8');
  req.on('data', x => { d += x; if (d.length > 20000) { zle(X.odmowa('za duże żądanie', 413)); req.destroy(); } });
  req.on('end', () => { try { ok(d ? JSON.parse(d) : {}); } catch { zle(X.odmowa('to nie jest JSON', 400)); } });
  req.on('error', zle);
});
// Wersja ekranu. Po wdrożeniu otwarta karta pytała tylko o hasło i dalej działała na starym kodzie, więc nowości nie
// było widać. Strona dostaje wersję w <meta>, a każda odpowiedź w nagłówku: gdy się różnią, karta wczytuje się od nowa.
const PUBLIC = path.join(__dirname, 'public');
const WERSJA = sha(fs.readdirSync(PUBLIC).filter(f => /\.(js|css|html|svg)$/.test(f)).sort().map(f => sha(fs.readFileSync(path.join(PUBLIC, f)))).join()).slice(0, 12);
const PLIKI = { '/lo/': ['index.html', 'text/html'], '/lo/ranking': ['ranking.html', 'text/html'], '/lo/ranking.js': ['ranking.js', 'text/javascript'], '/lo/ranking.css': ['ranking.css', 'text/css'], '/lo/admin': ['admin.html', 'text/html'], '/lo/admin.js': ['admin.js', 'text/javascript'], '/lo/gra.js': ['gra.js', 'text/javascript'], '/lo/samouczek.js': ['samouczek.js', 'text/javascript'], '/lo/gra.css': ['gra.css', 'text/css'], '/lo/siem': ['siem.html', 'text/html'], '/lo/siem.js': ['siem.js', 'text/javascript'], '/lo/siem.css': ['siem.css', 'text/css'], '/lo/procedura': ['procedura.html', 'text/html'], '/lo/procedura.js': ['procedura.js', 'text/javascript'], '/lo/procedura.css': ['procedura.css', 'text/css'], '/lo/logo.png': ['logo.png', 'image/png'], '/lo/sciagi.js': ['sciagi.js', 'text/javascript'], '/lo/dzwoni.svg': ['dzwoni.svg', 'image/svg+xml'], '/lo/budzik.js': ['budzik.js', 'text/javascript'], '/lo/telefon.js': ['telefon.js', 'text/javascript'], '/lo/okna.js': ['okna.js', 'text/javascript'], '/lo/scena.svg': ['scena.svg', 'image/svg+xml'], ...Object.fromEntries(['szyld-300', 'szyld-700', 'tekst-400', 'tekst-600'].map(k => [`/lo/kroje/${k}.woff`, [`kroje/${k}.woff`, 'font/woff']])) };

// Taśma z logami na ekranie gry: to samo, co właśnie poszło do SIEM-a, bez pytania SIEM-a co 3 sekundy za każdego gracza.
const naZywo = S => ({ ile: S.logi.length, minuta: S.logi.slice(-200).filter(l => l.t > S.t - 1).length, 
  // Na zaawansowanym treść w ogóle nie wychodzi z serwera: schowana tylko na ekranie, byłaby w podglądzie sieci.
  ostatnie: S.pz.tasma === false ? null : S.logi.slice(-40).map(l => ({ n: l.n, t: l.t, skad: l.event.dataset, tekst: l.message })) });
// `t` z silnika skacze co KROK (15 s), `zegar` to prawdziwy czas: bez niego odliczanie na ekranie cofałoby się.
function stan(gracz) {
  const g = gry.get(gracz), G = gracze()[gracz], s = g ? null : skonczone.get(gracz), k = s && zDysku(gracz).koniec;
  const baza = { gracz, soar: { login: G.login, org: G.org, adres: process.env.LO_SOAR_PUBLICZNY || '/base/' }, siem: { konto: G.org, ...(p => ({ przedrostek: p, indeks: `${p}-*` }))(SIEM.przedrostek({ gracz, poziom: (g?.meta || s)?.poziom || 'samouczek' })), adres: process.env.LO_SIEM_PUBLICZNY || null, gui: process.env.LO_SIEM_GUI || null, wzorce: (g?.meta || s)?.indeksy ? [...SIEM.INDEKSY, 'alerty'] : null }, scenariusz: { tytul: scen.tytul, firma: scen.firma, wstep: scen.wstep, wprowadzenie: scen.wprowadzenie, sciaga: g ? X.sciaga(g.S, scen.sciaga) : k?.sciaga || scen.sciaga, poziomy: Object.entries(scen.poziomy).map(([id, p]) => ({ id, nazwa: p.nazwa, opis: p.opis, na_start: p.na_start, sceny: p.sceny, rozmowy: p.rozmowy, zostalo: ileZostalo(gracz, id) })) } };
  if (!g) return { ...baza, gra: k?.gra || null };
  if (!g.S.koniec) X.przesun(g.S, teraz(g.meta));
  return { ...baza, gra: widokGry(g) };
}
const widokGry = g => ({ ...X.widok(g.S), zegar: Math.min(teraz(g.meta), X.LIMIT), start: g.meta.t0, sprawa: g.meta.sprawa, naZywo: naZywo(g.S), opoznienie: Object.entries(g.blad || {}).filter(([, b]) => b).map(([k]) => k) });

const TRASY = {
  'POST /lo/api/login': async (req, res) => {
    const { nick, haslo } = await cialo(req);
    if (typeof nick !== 'string' || typeof haslo !== 'string' || haslo.length > 200) throw X.odmowa('podaj nazwę i hasło', 400);
    const { token, admin, czeka, trwa } = await zaloguj(nick.trim().toLowerCase(), haslo, req.headers['x-real-ip'] || '');
    if (czeka) return { czeka, trwa };
    res.setHeader('set-cookie', `lo_sesja=${token}; Path=/lo/; HttpOnly; Secure; SameSite=Strict; Max-Age=${CZAS_SESJI / 1000}`);
    return { ok: true, admin };
  },
  'POST /lo/api/logout': async (req, res) => { const m = /lo_sesja=([\w-]+)/.exec(req.headers.cookie || ''); if (m) sesje.delete(sha(m[1])); res.setHeader('set-cookie', 'lo_sesja=; Path=/lo/; Max-Age=0'); return { ok: true }; },
  'POST /lo/api/rejestracja': async req => {
    const ip = req.headers['x-real-ip'] || '', ost = (rejestracje.get(ip) || []).filter(t => t > Date.now() - 3600e3);
    if (ost.length >= 100) throw X.odmowa('Za dużo rejestracji z tego adresu. Spróbuj za godzinę.', 429);
    const { nick: n, haslo } = await cialo(req), nick = typeof n === 'string' ? n.trim().toLowerCase() : n;
    rejestr.zglos(nick, haslo);
    rejestracje.set(ip, [...ost, Date.now()]);
    if (AUTO_ZGODA) rejestr.zatwierdz(nick);
    return { czeka: AUTO_ZGODA ? 'zakladam' : 'czeka', trwa: 0 };
  },
  // Bez logowania, bo wisi na ekranie w sali: tylko nazwy, wyniki i czas, nic o przebiegu trwających gier.
  'GET /lo/api/ranking': async () => {
    const w = rejestr.wyniki();
    return { teraz: Date.now(), poziomy: Object.entries(scen.poziomy).map(([id, p]) => ({ id, nazwa: p.nazwa, lista: REJ.ranking(w, id) })),
      dyzur: [...gry.values()].filter(g => !g.S.koniec && g.meta.poziom !== 'samouczek').map(g => ({ nick: g.meta.gracz, poziom: scen.poziomy[g.meta.poziom].nazwa, zegar: Math.min(teraz(g.meta), X.LIMIT), limit: X.LIMIT })).sort((a, b) => b.zegar - a.zegar) };
  },
  'GET /lo/api/admin': async req => { ktoTo(req, true); return panel(); },
  'POST /lo/api/admin/zatwierdz': async req => { ktoTo(req, true); for (const n of lista((await cialo(req)).nicki)) rejestr.zatwierdz(n); return panel(); },
  'POST /lo/api/admin/odrzuc': async req => { ktoTo(req, true); for (const n of lista((await cialo(req)).nicki)) rejestr.odrzuc(n); return panel(); },
  'POST /lo/api/admin/gra': async req => { ktoTo(req, true); const { nicki, poziom } = await cialo(req); if (!X.POZIOMY.includes(poziom)) throw X.odmowa('wybierz poziom', 400); for (const n of lista(nicki)) { if (!Object.hasOwn(gracze(), n)) throw X.odmowa('nie ma takiego gracza', 404); rejestr.dodajGre(n, poziom); } return panel(); },
  'POST /lo/api/siem': async req => {
    const gracz = ktoTo(req), { q, minuty, zrodlo = null } = await cialo(req);
    if (typeof q !== 'string' || q.length > 1000 || ![0, 60, 1440].includes(minuty)) throw X.odmowa('złe zapytanie', 400);
    const { poziom = 'samouczek', indeksy: osobne } = gry.get(gracz)?.meta || skonczone.get(gracz) || {}, indeksy = !!osobne;
    if (indeksy && zrodlo === null) throw X.odmowa('Wybierz wzorzec indeksu.');
    if (zrodlo !== null && ![...(indeksy ? SIEM.INDEKSY : SIEM.ZRODLA), 'alerty'].includes(zrodlo)) throw X.odmowa('nie ma takiego źródła', 400);
    const r = await SIEM.szukaj(es, { gracz, poziom, indeksy }, q.trim(), minuty, zrodlo);
    if (!r) throw X.odmowa('SIEM nie rozumie tego zapytania. Sprawdź cudzysłowy i nawiasy.', 400);
    return { ...r, indeksy };
  },
  // Dla okna SIEM-u: sam telefon, bo cały stan gry byłby tam niepotrzebny.
  'GET /lo/api/telefon': async req => { const g = gry.get(ktoTo(req)); if (g && !g.S.koniec) X.przesun(g.S, teraz(g.meta)); return { telefon: g ? X.telefon(g.S) : null }; },
  'GET /lo/api/stan': async req => stan(ktoTo(req)),
  'POST /lo/api/start': async req => {
    const gracz = ktoTo(req), { poziom } = await cialo(req);
    if (!['samouczek', ...X.POZIOMY].includes(poziom)) throw X.odmowa('wybierz poziom', 400);
    if (startuje.has(gracz)) throw X.odmowa('gra już się przygotowuje');
    czyMoze(gracz, poziom);
    startuje.add(gracz);
    // Partiami: start to kilka tysięcy logów i kilkanaście żądań do SOAR-a, a na zajęciach wszyscy klikają naraz.
    try { await wPartii(() => nowaGra(gracz, poziom)); } finally { startuje.delete(gracz); }
    return stan(gracz);
  },
  'POST /lo/api/ruch': async req => {
    const gracz = ktoTo(req), { op, id, odpowiedz } = await cialo(req);
    // Playbooków stąd nie ma: akcje techniczne robi się w SOAR-ze.
    if (!['decyzja', 'ustalenie', 'podpowiedz', 'zapytanie', 'odbierz', 'odrzuc', 'oddzwon', 'sztab', 'wskazowka', 'przygotuj', 'uruchom', 'pomin', 'koniec'].includes(op)) throw X.odmowa('nieznany ruch', 400);
    const r = operacja(gracz, { op, ...(id !== undefined ? { id: String(id) } : {}), ...(odpowiedz !== undefined ? { odpowiedz } : {}) });
    return { ...r, stan: stan(gracz) };
  },
};
const wPartii = bramka(8);
const startuje = new Set(), rejestracje = new Map();
const lista = n => { if (!Array.isArray(n) || !n.length || n.length > 60 || !n.every(x => typeof x === 'string' && REJ.NICK.test(x))) throw X.odmowa('podaj zgłoszenia', 400); return n; };
const panel = () => ({
  zgloszenia: rejestr.zgloszenia().map(z => ({ nick: z.nick, kiedy: z.kiedy, stan: rejestr.stanKonta(z) })),
  gracze: Object.keys(gracze()).map(nick => { const g = gry.get(nick), s = skonczone.get(nick); return { nick, zostalo: Object.fromEntries(X.POZIOMY.map(p => [p, ileZostalo(nick, p)])), gra: s && !g ? { poziom: s.poziom, t: Math.floor(s.t), koniec: true, wynik: s.wynik } : g ? { poziom: g.meta.poziom, t: Math.floor(g.S.t), koniec: !!g.S.koniec, wynik: g.S.koniec?.wynik ?? null } : null }; }),
});

async function zSoara(req, id) {
  const klucz = /^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1];
  const wpis = klucz && Object.entries(gracze()).find(([, G]) => rowne(sha(klucz), G.klucz_playbookow));
  if (!wpis) throw X.odmowa('nieznany klucz', 401);
  const [gracz, G] = wpis, { zadanie, sprawa } = await cialo(req);
  if (!/^~\d+$/.test(zadanie || '') || !/^~\d+$/.test(sprawa || '')) throw X.odmowa('brak zadania albo sprawy', 400);
  const zbior = scenDla((gry.get(gracz)?.meta || skonczone.get(gracz))?.poziom).playbooki, pb = Object.hasOwn(zbior, id) && zbior[id];
  if (!pb) throw X.odmowa('nieznany playbook', 404);
  const cele = await SOAR.cele(soar(G.org), sprawa, pb);
  try { return operacja(gracz, { op: 'playbook', id, cele, zrodlo: zadanie }); }
  catch (e) { if (!e.odmowa) throw e; await SOAR.wpis(soar(G.org), zadanie, `⚠️ ${e.message}`); return { ok: false, tekst: e.message }; }
}

http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-lo-wersja', WERSJA);
  try {
    if (req.method === 'GET' && PLIKI[url]) {
      const [f, typ] = PLIKI[url];
      res.setHeader('content-type', `${typ}; charset=utf-8`);
      res.setHeader('content-security-policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      const tresc = fs.readFileSync(path.join(PUBLIC, f));
      return res.end(f === 'index.html' ? tresc.toString().replace('__WERSJA__', WERSJA) : tresc);
    }
    const pb = /^\/soar\/playbook\/([a-z-]+)$/.exec(url);
    const f = pb && req.method === 'POST' ? () => zSoara(req, pb[1]) : TRASY[`${req.method} ${url}`];
    if (!f) throw X.odmowa('nie ma takiej strony', 404);
    const r = await f(req, res);
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(r));
  } catch (e) {
    if (!e.odmowa) console.error(new Date().toISOString(), req.method, url, e);
    res.statusCode = e.odmowa ? e.kod : 502;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ blad: e.odmowa ? e.message : 'SIEM albo SOAR nie odpowiada. Spróbuj za chwilę.' }));
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Reżyser słucha na 127.0.0.1:${PORT}, gier: ${gry.size}`));
