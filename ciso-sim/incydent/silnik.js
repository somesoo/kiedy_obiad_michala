// ── INCYDENT NA GODZINĘ: silnik czasu rzeczywistego (docs/22-incydent-na-godzine.md) ──
// Jeden incydent, bez kampanii. Zegar płynie naprawdę: minuta gry = minuta na zegarku × tempo ataku.
// Napastnik działa sam, dopóki ma skąd (przyczółek) i na czym (konto) — a każde odcięcie zmienia
// to, co zrobi dalej, więc i logi, które gracz zobaczy w SIEM-ie za chwilę.
//
// Dlaczego osobny silnik, a nie proto/incydent.js: tamten przesuwa zegar AKCJAMI gracza (godziny),
// tu zegar idzie bez pytania. Wspólna zostaje zasada: akcje w dowolnej kolejności, zero punktów
// przy opcjach, praktykę oceniają zasady na końcu, na historii i stanie.
//
// Stan zmienia się wyłącznie na siatce co KROK minuty, a operacja gracza pamięta numer kroku.
// Dzięki temu sesja = parametry + lista operacji: po restarcie serwera odtwarza się co do logu.

const crypto = require('crypto');
const { mulberry32 } = require('../proto/silnik');

const KROK = 0.25;            // minuty
const LIMIT_CZEKANIA = 60;    // ile minut trwa dyżur
const POZIOMY = ['podstawowy', 'zaawansowany'];

const ziarno = (seed, nazwa) => parseInt(crypto.createHash('sha256').update(`${seed}:${nazwa}`).digest('hex').slice(0, 8), 16);
const strumien = (seed, nazwa) => mulberry32(ziarno(seed, nazwa));
const wybierz = (rnd, lista) => lista[Math.floor(rnd() * lista.length)];

// Identyfikatory przychodzą z sieci: „constructor" nie może trafić w prototyp obiektu.
const wez = (zbior, id) => (Object.hasOwn(zbior, id) ? zbior[id] : null);

const odmowa = (tekst, kod = 409) => Object.assign(new Error(tekst), { odmowa: true, kod });

function nowy(p, scen) {
  if (!wez(scen.poziomy, p.poziom)) throw odmowa(`poziom: ${Object.keys(scen.poziomy).join(' albo ')}`, 400);
  const S = {
    p, scen, k: 0, t: 0, koniec: null,
    dane: scen.dane(strumien(p.seed, 'dane')),
    // Czas ładowania wskazówki można nadpisać: testom i grom zaczętym, zanim powstał.
    pz: { ...scen.poziomy[p.poziom], ...(p.czas_wskazowki === undefined ? {} : { czas_wskazowki: p.czas_wskazowki }) },
    izolowane: new Map(), wylaczone: new Map(), zaszyfrowane: new Map(), konta: new Map(), adresy: new Map(),
    dowody: new Map(), odtworzone: new Map(),
    zadania: [], linia: null, wykonane: {}, playbooki: [],
    ustalenia: {}, podpowiedzi: {}, bledne: {}, blokadaOdp: 0,
    logi: [], alerty: [], wiadomosci: [], wyniki: [], relacje: [], ops: [], teraz: 0,
    odkryte: {}, zadaniaSoar: [], wskazowki: {}, laduje: null, przerobione: new Set(), pominiete: new Set(), celeSoar: [], uruchomSoar: [],
    szkody: { opieka: 0, gb: 0 }, kary: [], koszty: [], zapytania: new Set(),
    tel: { dzwoni: null, byly: {}, wroca: {}, nastepny: null, ile: 0, pilny: false }, sztab: null, czat: [], konczy: false,
    rnd: { szum: strumien(p.seed, 'szum'), atak: strumien(p.seed, 'atak'), tel: strumien(p.seed, 'telefon') },
  };
  scen.start(S);
  odkryj(S);
  return S;
}

// Dawkowanie: na starcie widać tylko to, co wynika z pierwszego alertu. Decyzja, pytanie i zadanie
// w SOAR-ze pojawiają się, gdy `gdy(S)` staje się prawdą (zdarzenie, wiedza gracza albo czas), i już
// zostają. Bez `gdy` są od początku. To podpowiedź, co jest na czasie, a nie zamek: decyzję spoza
// listy gracz znajdzie w książce telefonicznej (docs/22-…, 22.2).
function odkryj(S) {
  const nowe = (rodzaj, zbior, f) => { for (const [id, x] of Object.entries(zbior || {})) { const k = `${rodzaj}:${id}`; if (!(k in S.odkryte) && (!x.widoczna || x.widoczna(S)) && (!x.gdy || x.gdy(S))) { S.odkryte[k] = S.t; f?.(id); } } };
  nowe('pytanie', S.scen.ustalenia);
  nowe('decyzja', S.scen.decyzje);
  if (S.pz.sprawa) nowe('zadanie', S.scen.zadania, id => S.zadaniaSoar.push({ id, t: S.t }));
  // Przewodnik nie może odsyłać do zadania, którego jeszcze nie ma w sprawie.
  const k = S.pz.prowadzenie && krokTeraz(S);
  if (k?.pb && S.scen.zadania[k.pb] && odkryte(S, 'zadanie', k.pb) === null) { S.odkryte[`zadanie:${k.pb}`] = S.t; S.zadaniaSoar.push({ id: k.pb, t: S.t }); }
}
const odkryte = (S, rodzaj, id) => S.odkryte[`${rodzaj}:${id}`] ?? null;

// Relacja = okienko na środku ekranu: co się właśnie udało, co się zmieniło i (na podstawowym) co zauważył
// napastnik. To skutek, który już zaszedł, a nie ocena wyboru. Te same wpisy są historią kroków.
//   nazwa  co zrobiono (wiersz historii)      kroki  kroki przewodnika, które to zamyka
//   cicho  tylko historia, bez okienka        rodzaj dobrze | czesc | start (ruszyło, skutku jeszcze nie ma)
const relacja = (S, r, kroki = []) => { if (r) S.relacje.push({ n: S.relacje.length, t: S.t, rodzaj: 'dobrze', nazwa: r.tytul, co: [], napastnik: null, zostalo: null, dalej: null, cicho: false, ...r,
  kroki: kroki.map(k => ({ tytul: k.tytul, zostaje: zostaje(odsloniete(S, k), k.wskazowki.length) })) }); };
const krokiGdy = (S, f) => (S.pz.prowadzenie ? S.scen.prowadzenie.filter(f) : []);
// Krok SOAR-owy jest zlecony od razu, ale wykonany dopiero, gdy skończy się ostatni z jego celów.
const skonczoneKroki = (S, pb, cele) => krokiGdy(S, k => { const w = k.wskazowki.find(x => x.cele), c = w ? w.cele(S) : [null];
  return k.pb === pb && S.przerobione.has(k.id) && cele.some(x => c.includes(x)) && !S.zadania.some(z => z.skutek === 'playbook' && z.id === pb && c.includes(z.cel)); });

// Pomocnicy scenariusza: wszystko, co „wychodzi" z gry, idzie przez te cztery listy. Listy tylko
// rosną — kursor wysyłki (SIEM, SOAR) to po prostu indeks.
const log = (S, t, pola) => { S.logi.push({ t, n: S.logi.length, ...pola }); };
// Log wysłany do SIEM-a nie jest już grze potrzebny: ekran bierze ostatnie wpisy, a wskazówki tylko te z `pamietaj`.
// Zostają dziury, a nie krótsza lista, bo długość jest numerem następnego wpisu i kursorem wysyłki.
const OSTATNIE = 200;
function zapomnij(S, wyslane) {
  const f = S.pz.prowadzenie && !S.koniec ? S.scen.pamietaj : null, od = S.zapomniane || 0, doTad = Math.min(wyslane, S.logi.length) - OSTATNIE;
  for (let i = od; i < doTad; i++) if (!f?.(S, S.logi[i])) delete S.logi[i];
  S.zapomniane = Math.max(od, doTad);
}
const alert = (S, a) => { S.alerty.push({ t: S.t, n: S.alerty.length, ...a }); };
const wiadomosc = (S, od, tekst, rodzaj = 'info') => { S.wiadomosci.push({ t: S.t, od, tekst, rodzaj }); };
const wynik = (S, playbook, tekst, ok, zrodlo) => { S.wyniki.push({ t: S.t, n: S.wyniki.length, playbook, tekst, ok, zrodlo: zrodlo || null }); };

function krok(S) {
  S.k++; S.t = S.k * KROK;
  doladuj(S);   // wskazówka, która doszła między krokami, liczy się przed zmianą świata, tak samo na żywo i przy odtwarzaniu
  // Kończą się zadania rozpoczęte wcześniej (playbook trwa, rozmowa trwa).
  const gotowe = S.zadania.filter(z => z.do <= S.t + 1e-9);
  S.zadania = S.zadania.filter(z => z.do > S.t + 1e-9);
  for (const z of gotowe) z.skutek === 'playbook' ? S.scen.playbooki[z.id].skutek(S, z.cel, z) : z.skutek === 'dzwonek' ? zakonczDzwonek(S, z.id) : z.skutek === 'sztab' ? zakonczSztab(S) : zakonczDecyzje(S, z.id);
  if (S.linia && S.linia.do <= S.t + 1e-9) S.linia = null;
  S.scen.tik(S, KROK);
  tikTelefonu(S); tikCzatu(S);
  // Po tiku, bo dopiero w nim napastnik zauważa stratę. Cele skończone naraz to jedno działanie i jedno okienko.
  const skonczone = new Map();
  for (const z of gotowe) if (z.skutek === 'playbook') skonczone.set(z.id, [...(skonczone.get(z.id) || []), z.cel]);
  for (const [id, cele] of skonczone) { const r = S.scen.poPlaybooku?.(S, id, cele); relacja(S, r && { ...r, nazwa: S.scen.playbooki[id].nazwa }, skonczoneKroki(S, id, cele)); }
  doladuj(S);
  odkryj(S);
}

function przesun(S, t) {
  const cel = Math.min(t, LIMIT_CZEKANIA);
  while (!S.koniec && (S.k + 1) * KROK <= cel + 1e-9) krok(S);
  // Świat zmienia się co KROK, ale wskazówka ładująca się 10 s potrzebuje dokładniejszego zegara niż 15 s.
  S.teraz = Math.max(S.teraz, cel);
  if (!S.koniec) doladuj(S);
  if (!S.koniec && S.t >= LIMIT_CZEKANIA - 1e-9) zamknij(S, 'czas');
  return S;
}

// Koniec dyżuru. Kto kończy przed czasem, zostawia napastnika samego: reszta godziny toczy się
// bez gracza (jak niepodjęty incydent w kampanii), inaczej „kończę" byłoby hamulcem ręcznym.
function zamknij(S, powod) {
  const t = S.t, nLogi = S.logi.length, nAlerty = S.alerty.length;
  S.konczy = true; S.tel.dzwoni = null;   // dyżur się skończył, nikt już nie dzwoni
  while (S.t < LIMIT_CZEKANIA - 1e-9) krok(S);
  S.logi.length = nLogi; S.alerty.length = nAlerty;   // dalszy ciąg liczy się do wyniku, ale nie idzie do SIEM-a
  const o = ocen(S), samodzielnosc = S.pz.prowadzenie ? samodzielnie(S) : null;
  // `obrona` = jak wyszło szpitalowi, `wynik` = ile z tego jest zasługą gracza, a nie wskazówek.
  S.koniec = { powod, t, gotowce: gotowce(S), ...o, obrona: o.obrona ?? o.wynik, samodzielnosc, wynik: samodzielnosc === null || o.wynik === null ? o.wynik : Math.round(o.wynik * samodzielnosc) };
}

// Kara jest za szkodę, a nie za samo działanie, i liczy się tylko na poziomie z `kary`. Do końca dyżuru gracz jej nie
// widzi: inaczej blokowanie na próbę byłoby tanim sposobem sprawdzenia, co należy do napastnika.
const kara = (S, k) => { if (S.pz.kary) S.kary.push({ t: S.t, zwrot: 0, ...k }); };
const koszt = (S, co, pkt) => { if (pkt) S.koszty.push({ t: S.t, co, pkt }); };
const suma = (l, f) => l.reduce((a, x) => a + f(x), 0);

function ocen(S) {
  const zasady = S.scen.zasady.map(z => {
    const w = !z.gdy || z.gdy(S) ? z.sprawdz(S) : null;       // null = nie dotyczy tej rozgrywki
    return { id: z.id, tytul: z.tytul, waga: z.waga, czesc: w === null ? null : Math.max(0, Math.min(1, Number(w))), dlaczego: wartosc(S, z.dlaczego), grupa: z.grupa || 'obrona' };
  });
  const licza = zasady.filter(z => z.czesc !== null);
  const ulamek = l => { const max = suma(l, z => z.waga); return max ? suma(l, z => z.waga * z.czesc) / max : null; };
  const calosc = ulamek(licza), p = S.pz.podzial;
  let punkty = {};
  if (p) {
    // Uratowany szpital to nie wszystko: bez śledztwa (odpowiedzi, dowody, zawiadomienia) nie ma stu punktów.
    const obrona = p.obrona * ulamek(licza.filter(z => z.grupa === 'obrona')), sledztwo = p.sledztwo * ulamek(licza.filter(z => z.grupa === 'sledztwo'));
    const kary = Math.min(S.pz.kary.limit, suma(S.kary, k => k.pkt - k.zwrot)), podpowiedzi = suma(S.koszty, k => k.pkt);
    punkty = { obrona: Math.round(100 * obrona / p.obrona), wynik: Math.max(0, Math.round(obrona + sledztwo - kary - podpowiedzi)), punkty: { obrona, sledztwo, z: p, kary, podpowiedzi }, kary: S.kary.map(k => ({ ...k })) };
  }
  return { wynik: calosc === null ? null : Math.round(100 * calosc),   // samouczek nie ma zasad, więc i oceny
    ...punkty, zasady, skutki: S.scen.skutki(S), debrief: { ...S.scen.debrief(S), ...(S.czat.length ? { czat: S.czat.map(c => ({ ...c })) } : {}) } };
}

// ── OPERACJE GRACZA ──
function decyzja(S, id) {
  const d = wez(S.scen.decyzje, id);
  if (!d) throw odmowa('nie ma takiej decyzji', 404);
  const powod = powodDecyzji(S, id);
  if (powod) throw odmowa(powod);
  S.linia = { co: d.nazwa, od: S.t, do: S.t + d.min };
  S.zadania.push({ skutek: 'decyzja', id, do: S.t + d.min });
  S.wykonane[id] = { od: S.t, t: null };
  return { tekst: d.w_toku || `${d.nazwa}: to potrwa ok. ${d.min} min.` };
}
function powodDecyzji(S, id) {
  const d = S.scen.decyzje[id];
  if (d.widoczna && !d.widoczna(S)) return 'nie ma jeszcze o czym decydować';
  if (S.wykonane[id]) return S.wykonane[id].t === null ? 'w toku' : 'już zrobione';
  const p = d.powod?.(S);
  if (p) return p;
  // Jest jedna para rąk przy telefonie: to jest prawdziwe ograniczenie nocnego dyżuru.
  if (S.linia) return `trwa: ${S.linia.co}`;
  return null;
}
function zakonczDecyzje(S, id) {
  S.wykonane[id].t = S.t;
  const tekst = S.scen.decyzje[id].skutek(S);
  if (tekst) wiadomosc(S, S.scen.decyzje[id].kto || 'Ty', tekst, 'odpowiedz');
  const { po, nazwa } = S.scen.decyzje[id];
  relacja(S, { tytul: 'Załatwione', nazwa, co: [po || tekst].filter(Boolean), cicho: !po }, krokiGdy(S, k => k.pole === 'telefon' && k.id === id.split('_')[0]));
}
const zrobione = (S, id) => S.wykonane[id]?.t ?? null;

// ── LUDZIE PRZERYWAJĄ (poziom z `telefony`; treść: scenariusze/*-rozmowy.godzina.js) ──
// Telefon przychodzący dzwoni tylko przy wolnej linii, jeden naraz i z przerwami. Odebrany zajmuje linię jak każda rozmowa,
// a SIEM i SOAR działają dalej. Zignorowany wraca albo robi swoje: karą jest skutek, nie punkty.
const ktoDzwoni = (S, id) => wartosc(S, S.scen.dzwonki[id].kto);
const przerwa = S => { S.tel.dzwoni = null; S.tel.nastepny = S.t + S.pz.telefony.przerwa[0] + S.rnd.tel() * (S.pz.telefony.przerwa[1] - S.pz.telefony.przerwa[0]); };
function tikTelefonu(S) {
  const p = S.pz.telefony, T = S.tel, Z = S.scen.dzwonki;
  if (!p || S.konczy) return;
  T.nastepny ??= p.od + 2 * S.rnd.tel();
  if (T.dzwoni && S.t >= T.dzwoni.do - 1e-9) bezOdpowiedzi(S, 'Nieodebrane połączenie');
  if (S.sztab?.stan === 'zaproszenie' && S.t >= S.sztab.do - 1e-9) zastepca(S);
  if (T.dzwoni || S.linia || S.sztab?.stan === 'zaproszenie') return;
  if (!S.sztab && (S.t >= p.sztab || T.pilny)) { S.sztab = { stan: 'zaproszenie', t: S.t, do: S.t + p.decyzja }; return; }
  if (T.ile >= p.limit) return;
  // Kto miał wrócić, a sprawa się w tym czasie rozwiązała, już nie dzwoni.
  for (const [id, t] of Object.entries(T.wroca)) if (S.t >= t) { delete T.wroca[id]; if (Z[id].gdy(S)) return zadzwon(S, id); }
  if (S.t < T.nastepny) return;
  const l = Object.keys(Z).filter(id => !T.byly[id] && Z[id].gdy(S)), waga = Math.max(...l.map(id => Z[id].waga));
  if (l.length) zadzwon(S, wybierz(S.rnd.tel, l.filter(id => Z[id].waga === waga)));
}
function zadzwon(S, id) {
  S.tel.byly[id] = (S.tel.byly[id] || 0) + 1; S.tel.ile++;
  S.tel.dzwoni = { id, t: S.t, do: S.t + S.pz.telefony.dzwoni, oddzwon: S.tel.byly[id] === 1 };
}
function bezOdpowiedzi(S, tytul) {
  const { id } = S.tel.dzwoni, z = S.scen.dzwonki[id], kto = ktoDzwoni(S, id);
  przerwa(S);
  if (S.tel.byly[id] <= z.ponow) { S.tel.wroca[id] = S.t + 3; return wiadomosc(S, kto, `${tytul}. Nagrana wiadomość: „${wartosc(S, z.tekst)}"`); }
  wiadomosc(S, kto, z.ignoruj ? z.ignoruj(S) : `${tytul}. Nagrana wiadomość: „${wartosc(S, z.tekst)}"`, z.ignoruj ? 'alarm' : 'info');
}
const dzwoniTeraz = (S, id) => { if (S.tel.dzwoni?.id !== id) throw odmowa('Ta osoba już się rozłączyła.'); };
function odbierz(S, id) {
  dzwoniTeraz(S, id);
  if (S.linia) throw odmowa(`trwa: ${S.linia.co}`);
  const min = S.scen.dzwonki[id].min(S), kto = ktoDzwoni(S, id);
  S.tel.dzwoni = null;
  S.linia = { co: `rozmowa, ${kto[0].toLowerCase()}${kto.slice(1)}`, od: S.t, do: S.t + min };
  S.zadania.push({ skutek: 'dzwonek', id, do: S.t + min });
  wiadomosc(S, kto, wartosc(S, S.scen.dzwonki[id].tekst));
  return { tekst: null };
}
function zakonczDzwonek(S, id) {
  const tekst = S.scen.dzwonki[id].odbierz(S), kto = ktoDzwoni(S, id);
  przerwa(S);
  wiadomosc(S, kto, tekst, 'odpowiedz');
  relacja(S, { tytul: 'Rozmowa skończona', nazwa: `Telefon: ${kto}`, co: [tekst], cicho: true });
}
function oddzwon(S, id) {
  dzwoniTeraz(S, id);
  if (!S.tel.dzwoni.oddzwon) throw odmowa('Drugi raz nie będzie czekać. Odbierz albo odrzuć.');
  przerwa(S); S.tel.wroca[id] = S.t + 5;
  return { tekst: 'Umówione: następna próba za 5 minut.' };
}
// Zastępca bez wiedzy nic nie załatwi, więc opłaca się wysłać go dopiero, gdy śledztwo jest zaawansowane.
function zastepca(S) { S.sztab = { stan: 'zastepca', t: S.t, malo: S.scen.sztab.malo(S) }; wiadomosc(S, 'Sztab', S.scen.sztab.zastepca(S)); }
function sztab(S, id) {
  if (S.sztab?.stan !== 'zaproszenie') throw odmowa('Sztab już nie czeka.');
  if (id === 'zastepca') { zastepca(S); return { tekst: null }; }
  if (id !== 'ide') throw odmowa('idziesz albo wysyłasz zastępcę', 400);
  if (S.linia) throw odmowa(`trwa: ${S.linia.co}`);
  S.sztab = { stan: 'trwa', t: S.t };
  S.linia = { co: 'spotkanie sztabu', od: S.t, do: S.t + S.pz.telefony.spotkanie };
  S.zadania.push({ skutek: 'sztab', do: S.linia.do });
  return { tekst: null };
}
function zakonczSztab(S) {
  const tekst = S.scen.sztab.byl(S);
  S.sztab = { stan: 'byl', t: S.t }; S.scen.sztab.poByciu(S); przerwa(S);
  wiadomosc(S, 'Sztab', tekst, 'odpowiedz');
  relacja(S, { tytul: 'Spotkanie skończone', nazwa: 'Spotkanie sztabu', co: [tekst], cicho: true });
}
// Czat: jedna wiadomość naraz, nigdy częściej niż co półtorej minuty. Czy ktoś miał rację, widać dopiero w podsumowaniu.
function tikCzatu(S) {
  if (!S.pz.telefony || S.konczy || (S.czat.length && S.t < S.czat.at(-1).t + 1.5)) return;
  const i = S.scen.czat.findIndex((c, i) => !S.czat.some(x => x.i === i) && c.gdy(S));
  if (i >= 0) { const { od, tekst, racja } = S.scen.czat[i]; S.czat.push({ i, t: S.t, od, tekst, racja }); }
}
const telefon = S => (!S.pz.telefony || S.koniec ? null : { zajete: !!S.linia, dzwoni: S.tel.dzwoni && { ...S.tel.dzwoni, kto: ktoDzwoni(S, S.tel.dzwoni.id) },
  sztab: S.sztab?.stan === 'zaproszenie' ? { do: S.sztab.do, tekst: S.scen.sztab.zaproszenie } : null });

// Typ celu w scenariuszu → typ observable w SOAR-ze. Nazwy branżowe, po jednej na rodzaj celu: gracz ma nie zgadywać,
// który z kilku podobnych typów działa. „account" zakłada instalator, bo SOAR nie ma własnego typu na konto.
const TYP_SOAR = { hostname: 'hostname', konto: 'account', ip: 'ip' }, PO_LUDZKU = { hostname: 'komputer', konto: 'konto', ip: 'adres' };
// Playbook z SOAR-a. Cele to observables, które gracz SAM oznaczył w sprawie jako IOC — oznaczenie
// jest decyzją „to jest złe, działaj na tym". `zrodlo` (id zadania) wraca z wynikiem do SOAR-a.
function playbook(S, id, cele, zrodlo) {
  const pb = wez(S.scen.playbooki, id);
  if (!pb) throw odmowa(`nieznany playbook „${id}"`, 404);
  const lista = pb.cofa ? [...new Set((cele || []).map(c => pb.znajdz(S, c)).filter(Boolean))] : pb.typ ? [...new Set((cele || []).map(c => S.scen.normalizuj(pb.typ, c)).filter(Boolean))] : [null];
  // Playbook bez celu (np. cofnięcie zasad grup) wolno powtórzyć, gdy poprzedni już się skończył:
  // napastnik potrafi wprowadzić zmianę jeszcze raz.
  const nowe = lista.filter(c => (c === null || pb.cofa ? !S.zadania.some(x => x.skutek === 'playbook' && x.id === id && x.cel === c) : !S.playbooki.some(x => x.id === id && x.cel === c && !x.odrzucony)));
  S.playbooki.push(...nowe.map(cel => ({ id, cel, t: S.t })));
  if (!lista.length) {
    const tekst = pb.brak || `Brak celu. To zadanie działa na typ „${TYP_SOAR[pb.typ]}", czyli ${PO_LUDZKU[pb.typ]} (${pb.przyklad}). Dodaj cel w zakładce Observables, zaznacz przy nim „Jest IOC" i uruchom zadanie ponownie.`;
    wynik(S, id, tekst, false, zrodlo);
    return { ok: false, tekst };
  }
  if (!nowe.length) {
    const tekst = pb.typ ? 'Wszystkie cele oznaczone jako IOC są już obsłużone. Jeśli chodzi o nowy, najpierw oznacz go w sprawie.' : 'To już trwa. Poczekaj na wynik.';
    wynik(S, id, tekst, false, zrodlo);
    return { ok: false, tekst };
  }
  const start = [];
  for (const cel of nowe) {
    const powod = pb.powod?.(S, cel);
    if (powod) { S.playbooki.find(x => x.id === id && x.cel === cel && x.t === S.t).odrzucony = true; wynik(S, id, powod, false, zrodlo); continue; }
    S.zadania.push({ skutek: 'playbook', id, cel, od: S.t, do: S.t + pb.min, zrodlo });
    start.push(cel);
  }
  // Gracz kliknął to w innej karcie, więc po powrocie ma zobaczyć, że się udało, a nie tylko że przewodnik poszedł dalej.
  if (start.length) relacja(S, { rodzaj: 'start', tytul: 'Zadanie ruszyło', nazwa: pb.nazwa, playbook: id, co: [`${pb.nazwa}${start[0] ? `: ${start.join(', ')}` : ''}. Wynik za około ${String(pb.min).replace('.', ',')} min.`] });
  return { ok: start.length > 0, tekst: start.length ? `Uruchomiono: ${pb.nazwa}${start[0] ? ` → ${start.join(', ')}` : ''}. Wynik za ok. ${pb.min} min w dzienniku zadania.` : 'Nic nie uruchomiono, powody w dzienniku zadania.' };
}

function ustalenie(S, id, odpowiedz) {
  const u = wez(S.scen.ustalenia, id);
  if (!u) throw odmowa('nie ma takiego pytania', 404);
  if (odkryte(S, 'pytanie', id) === null) throw odmowa('to pytanie jeszcze się nie pojawiło');
  if (S.ustalenia[id]) throw odmowa('już ustalone');
  if (typeof odpowiedz !== 'string' || !odpowiedz.trim() || odpowiedz.length > 200) throw odmowa('odpowiedź: krótki tekst', 400);
  if (S.t < S.blokadaOdp) throw odmowa('Sprawdzasz jeszcze poprzedni, fałszywy trop. Spróbuj za chwilę.');
  if (u.sprawdz(S, odpowiedz.trim())) { S.ustalenia[id] = { t: S.t, odpowiedz: odpowiedz.trim(), podpowiedzi: S.podpowiedzi[id] || 0 }; relacja(S, { tytul: 'Zgadza się!', nazwa: wartosc(S, u.pytanie), co: [`${wartosc(S, u.pytanie)} ${odpowiedz.trim()}`, wartosc(S, u.po)].filter(Boolean) }, krokiGdy(S, k => k.pole === 'siem' && k.id === id)); return { zgadza: true, tekst: wartosc(S, u.po) || 'Zgadza się.' }; }
  // Zła odpowiedź kosztuje minutę: bez tego zgadywanie adresów byłoby darmowe.
  S.bledne[id] = (S.bledne[id] || 0) + 1;
  S.blokadaOdp = S.t + 1;
  return { zgadza: false, tekst: 'Nie zgadza się. Następną odpowiedź przyjmę za minutę.' };
}

// Podpowiedź to telefon do starszego analityka: zajmuje linię, więc w tym czasie nie zadzwonisz
// do dyrektora. Czas jest ceną, nie punkty (docs/21, 21.3).
function podpowiedz(S, id) {
  const u = wez(S.scen.ustalenia, id);
  if (!u) throw odmowa('nie ma takiego pytania', 404);
  if (odkryte(S, 'pytanie', id) === null) throw odmowa('to pytanie jeszcze się nie pojawiło');
  if (S.ustalenia[id]) throw odmowa('już ustalone');
  const n = S.podpowiedzi[id] || 0;
  if (n >= u.podpowiedzi.length) throw odmowa('więcej podpowiedzi nie ma');
  if (S.linia) throw odmowa(`trwa: ${S.linia.co}`);
  S.podpowiedzi[id] = n + 1;
  S.linia = { co: 'rozmowa ze starszym analitykiem', od: S.t, do: S.t + S.pz.cena_podpowiedzi[n] };
  if (n === u.podpowiedzi.length - 1) koszt(S, 'Ostatnia podpowiedź analityka', S.pz.cena_analityka);   // mówi już prawie wprost
  const x = u.podpowiedzi[n];
  const tekst = typeof x === 'function' ? x(S) : x;
  wiadomosc(S, 'Starszy analityk', tekst, 'odpowiedz');
  return { tekst };
}

// Gotowe zapytanie ze ściągi. Kupione zostaje: ściąga jest otwarta w dwóch kartach i drugie kliknięcie nie może kosztować.
function zapytanie(S, id) {
  const cena = S.pz.cena_zapytania, l = S.scen.sciaga?.zapytania || [], i = /^\d{1,2}$/.test(String(id)) ? Number(id) : -1;
  if (!cena || !l[i]) throw odmowa('nie ma takiego zapytania', 404);
  if (!S.zapytania.has(i)) { S.zapytania.add(i); koszt(S, `Gotowe zapytanie: ${l[i][0].toLowerCase()}`, cena); }
  return { tekst: null, zapytanie: l[i][1] };
}
const sciaga = (S, s = S.scen.sciaga) => ({ ...s, playbooki: s.playbooki.filter(p => !p.tylko || p.tylko === S.p.poziom).map(p => ({ ...p, soar: TYP_SOAR[p.typ] || null })),
  // Dyżur i kody z poziomu z karami są potrzebne tylko tam.
  ...(S.pz.kary ? { kody: [...s.kody, ...s.kody_trudne] } : { dyzur: null }),
  ...(S.pz.cena_zapytania && !S.koniec ? { cena: S.pz.cena_zapytania, zapytania: s.zapytania.map(([o, q], i) => [o, S.zapytania.has(i) ? q : null]) } : {}) });
// Ten sam gracz nie dostaje dwa razy z rzędu tej samej wersji ataku.
const losujWersje = (wersje, poprzednia, los = n => crypto.randomInt(n)) => { const l = wersje.filter(w => w !== poprzednia); return l[los(l.length)]; };

// ── PROWADZENIE ZA RĘKĘ (poziom z `prowadzenie`; treść: scenariusze/*-prowadzenie.godzina.js) ──
// Bieżący krok to pierwszy, który ma sens i nie jest zrobiony. Pominięte wracają na koniec.
const naTeraz = S => (S.pz.prowadzenie ? S.scen.prowadzenie.filter(k => (!k.kiedy || k.kiedy(S)) && (!k.wymaga || k.wymaga(S)) && !k.gotowe(S)) : []);
const krokTeraz = S => { const l = naTeraz(S); return l.find(k => !S.pominiete.has(k.id)) || l[0] || null; };
const wartosc = (S, x) => (typeof x === 'function' ? x(S) : x);
const biezacy = (S, id) => { const k = naTeraz(S).find(x => x.id === id); if (!k) throw odmowa('ten krok nie jest już aktualny'); return k; };
const gotowce = S => (S.pz.prowadzenie ? S.scen.prowadzenie.filter(k => S.wskazowki[k.id] >= k.wskazowki.length).length : null);
// Cena wskazówek rośnie wykładniczo: każda następna w kroku kosztuje dwa razy tyle co poprzednia, a wszystkie
// razem całą pulę kroku. Pierwszy kierunek jest prawie darmowy, gotowe rozwiązanie zabiera większość.
const zostaje = (n, ile) => 1 - (2 ** n - 1) / (2 ** ile - 1);
// Starszy analityk mówi to samo co wskazówki aż do zapytania włącznie, więc liczy się tak samo.
// Inaczej telefon do niego byłby darmowym obejściem.
const odsloniete = (S, k) => Math.max(S.wskazowki[k.id] || 0, k.pole === 'siem' ? Math.min(S.podpowiedzi[k.id] || 0, k.wskazowki.length - 2) : 0);
// Średnia z kroków, które gracz zrobił albo podejrzał. Kroków nietkniętych nie ma w mianowniku: karze za nie już
// obrona, a tu podnosiłyby wynik komuś, kto tylko klika wskazówki i kończy przed czasem.
function samodzielnie(S) {
  const l = S.scen.prowadzenie.filter(k => S.przerobione.has(k.id) || odsloniete(S, k));
  return l.length ? l.reduce((a, k) => a + zostaje(odsloniete(S, k), k.wskazowki.length), 0) / l.length : 1;
}
// Czas ładowania: jedna liczba albo lista na kolejne wskazówki (pierwsze szybko, mocniejsze dłużej).
const czasWskazowki = (S, n) => { const c = S.pz.czas_wskazowki; return (Array.isArray(c) ? c[Math.min(n, c.length - 1)] : c) || 0; };
const chwila = S => Math.max(S.t, S.teraz);
function wskazowka(S, id) {
  const k = biezacy(S, id), n = S.wskazowki[id] || 0;
  if (n >= k.wskazowki.length) throw odmowa('dokładniej już się nie da');
  const czas = czasWskazowki(S, n);
  if (!czas) { S.wskazowki[id] = n + 1; return { tekst: null }; }
  if (S.laduje?.krok === id) throw odmowa('Wskazówka jeszcze się ładuje.');
  S.laduje = { krok: id, od: chwila(S), do: chwila(S) + czas };
  return { tekst: null };
}
// Wskazówka się ładuje, żeby opłacało się w tym czasie szukać samemu: kto znajdzie wcześniej, nic nie płaci,
// bo liczy się dopiero pokazana. Bez tego klikanie do gotowca było najszybszą drogą przez cały incydent.
function doladuj(S) {
  const l = S.laduje;
  if (!l) return;
  if (S.pominiete.has(l.krok) || !naTeraz(S).some(k => k.id === l.krok)) S.laduje = null;
  else if (chwila(S) >= l.do - 1e-9) { S.wskazowki[l.krok] = (S.wskazowki[l.krok] || 0) + 1; S.laduje = null; }
}
function zaznacz(S, k) {
  const w = k.wskazowki.find(x => x.cele), nowe = w ? w.cele(S).filter(c => !S.celeSoar.some(x => x.krok === k.id && x.cel === c)) : [];
  S.celeSoar.push(...nowe.map(cel => ({ krok: k.id, typ: w.akcja(S).typ, cel })));
  return nowe.length;
}
// Ostatnia wskazówka przy SOAR-ze: bot zaznacza cele i uruchamia TO SAMO zadanie, które kliknąłby gracz.
// Akcja nadal idzie przez SOAR i jego playbook, silnik sam niczego nie odcina.
const swiezo = (S, id) => S.uruchomSoar.some(x => x.krok === id && S.t - x.t < 1.5);
function uruchom(S, id) {
  const k = biezacy(S, id);
  if (!k.pb || (S.wskazowki[id] || 0) < k.wskazowki.length) throw odmowa('najpierw odsłoń wskazówki do końca');
  if (swiezo(S, id)) throw odmowa('Zadanie już rusza w SOAR-ze. Wynik pojawi się za chwilę.');
  zaznacz(S, k);
  S.uruchomSoar.push({ krok: id, pb: k.pb, t: S.t });
  return { tekst: 'Uruchamiam zadanie w SOAR-ze. Wynik pojawi się tutaj za chwilę.' };
}
// Bot wpisze cele do sprawy i oznaczy je jako IOC. Uruchomienie zostaje graczowi, w SOAR-ze.
function przygotuj(S, id) {
  const k = biezacy(S, id), i = k.wskazowki.findIndex(x => x.cele);
  if (i < 0 || (S.wskazowki[id] || 0) <= i) throw odmowa('najpierw odsłoń kolejną wskazówkę');
  if (!zaznacz(S, k)) throw odmowa('Cele są już zaznaczone. Uruchom zadanie w SOAR-ze.');
  return { tekst: 'Zaznaczam cele w sprawie. Za kilka sekund możesz uruchomić zadanie.' };
}
function widokKroku(S) {
  if (!S.pz.prowadzenie) return null;
  const k = krokTeraz(S), zrobione = S.scen.prowadzenie.filter(x => (!x.kiedy || x.kiedy(S)) && x.gotowe(S)).map(x => x.tytul);
  // Nic na teraz: albo to już wszystko, albo następny krok dopiero nadejdzie.
  if (!k) return { id: null, zrobione, wszystko: S.scen.prowadzenie.every(x => (x.kiedy && !x.kiedy(S)) || x.gotowe(S)) };
  const n = S.wskazowki[k.id] || 0, m = odsloniete(S, k), ile = k.wskazowki.length;
  return { id: k.id, zostaje: zostaje(m, ile), po_nastepnej: n < ile ? zostaje(Math.max(m, n + 1), ile) : null, tytul: k.tytul, po_co: k.po_co, pole: k.pole, ile: k.wskazowki.length, czas_nastepnej: czasWskazowki(S, n), laduje: S.laduje?.krok === k.id ? { od: S.laduje.od, do: S.laduje.do } : null, zrobione, mozna_pominac: naTeraz(S).length > 1,
    wskazowki: k.wskazowki.slice(0, n).map(w => { const a = w.akcja?.(S); return { tekst: wartosc(S, w.tekst), soar: w.soar ?? null, zapytanie: wartosc(S, w.zapytanie) ?? null, logi: (w.logi?.(S) || []).map(l => ({ t: l.t, tekst: l.message })),
      akcja: a ? { ...a, zrobione: a.op === 'uruchom' ? swiezo(S, k.id) : a.op === 'przygotuj' && w.cele(S).every(c => S.celeSoar.some(x => x.krok === k.id && x.cel === c)) } : null }; }) };
}

const OP = {
  wskazowka: (S, o) => wskazowka(S, o.id),
  przygotuj: (S, o) => przygotuj(S, o.id),
  uruchom: (S, o) => uruchom(S, o.id),
  pomin: (S, o) => { S.pominiete.delete(biezacy(S, o.id).id); S.pominiete.add(o.id); doladuj(S); return { tekst: 'Krok wróci na końcu.' }; },
  decyzja: (S, o) => decyzja(S, o.id),
  playbook: (S, o) => playbook(S, o.id, o.cele, o.zrodlo),
  ustalenie: (S, o) => ustalenie(S, o.id, o.odpowiedz),
  podpowiedz: (S, o) => podpowiedz(S, o.id),
  zapytanie: (S, o) => zapytanie(S, o.id),
  odbierz: (S, o) => odbierz(S, o.id),
  odrzuc: (S, o) => { dzwoniTeraz(S, o.id); bezOdpowiedzi(S, 'Odrzucone połączenie'); return { tekst: null }; },
  oddzwon: (S, o) => oddzwon(S, o.id),
  sztab: (S, o) => sztab(S, o.id),
  koniec: S => { zamknij(S, 'gracz'); return { tekst: 'Koniec dyżuru.' }; },
};
function wykonaj(S, op) {
  if (S.koniec) throw odmowa('incydent jest już zakończony');
  if (!wez(OP, op.op)) throw odmowa(`nieznana operacja ${op.op}`, 400);
  const teraz = S.teraz, k = S.k;   // przed ruchem: „koniec" przewija zegar do końca godziny, a odtworzenie musi zacząć go w tym samym miejscu
  const r = OP[op.op](S, op);
  S.ops.push({ ...op, k, chwila: teraz });
  // Od razu, nie na końcu: warunek `kiedy` potrafi po zrobieniu kroku zgasnąć (cofnięta zmiana w zasadach grup).
  if (S.pz.prowadzenie) for (const x of S.scen.prowadzenie) if ((!x.kiedy || x.kiedy(S)) && x.gotowe(S)) S.przerobione.add(x.id);
  doladuj(S);
  if (!S.koniec) odkryj(S);
  return r;
}

function odtworz(p, scen, ops, t) {
  const S = nowy(p, scen);
  for (const o of ops) { przesun(S, o.chwila ?? o.k * KROK); const { k, chwila, ...op } = o;   // zapisy sprzed zmiany znają tylko numer kroku
    wykonaj(S, op); }
  return przesun(S, t);
}

// Co właśnie trwa i do kiedy: z tego ekran rysuje paski postępu.
const trwa = S => [
  ...(S.linia ? [{ rodzaj: 'telefon', co: S.linia.co, od: S.linia.od, do: S.linia.do }] : []),
  ...S.zadania.filter(z => z.skutek === 'playbook').map(z => ({ rodzaj: 'playbook', co: S.scen.playbooki[z.id].nazwa + (z.cel ? `: ${z.cel}` : ''), od: z.od, do: z.do })),
  ...(S.t < S.blokadaOdp ? [{ rodzaj: 'trop', co: 'Sprawdzasz fałszywy trop', od: S.blokadaOdp - 1, do: S.blokadaOdp }] : []),
];

// Widok gracza: tylko to, co wie (mgła wojny). Prawda o napastniku i odpowiedzi — dopiero w debriefie.
function widok(S) {
  return {
    t: S.t, limit: LIMIT_CZEKANIA, poziom: S.p.poziom,
    uslugi: S.scen.uslugi(S), wiadomosci: S.wiadomosci.map(w => ({ ...w })),
    telefon: telefon(S), czat: S.czat.map(({ t, od, tekst }) => ({ t, od, tekst })),
    linia: S.linia && { co: S.linia.co, zostalo: Math.max(0, S.linia.do - S.t) }, trwa: trwa(S),
    decyzje: Object.entries(S.scen.decyzje).filter(([, d]) => !d.widoczna || d.widoczna(S))
      .map(([id, d]) => ({ id, nazwa: d.nazwa, opis: d.opis, min: d.min, powod: powodDecyzji(S, id), t: zrobione(S, id), od: odkryte(S, 'decyzja', id) })),
    ustalenia: Object.entries(S.scen.ustalenia).filter(([id]) => odkryte(S, 'pytanie', id) !== null).map(([id, u]) => ({ id, pytanie: wartosc(S, u.pytanie), od: odkryte(S, 'pytanie', id), ustalone: !!S.ustalenia[id], odpowiedz: S.ustalenia[id]?.odpowiedz ?? null, podpowiedzi: S.podpowiedzi[id] || 0,
      cena: S.pz.cena_podpowiedzi[S.podpowiedzi[id] || 0] ?? null, pkt: (S.podpowiedzi[id] || 0) === u.podpowiedzi.length - 1 ? S.pz.cena_analityka || 0 : 0 })),
    playbooki: S.wyniki.map(({ t, playbook: id, tekst, ok }) => ({ t, nazwa: S.scen.playbooki[id].nazwa, tekst, ok })),
    zadania: S.zadaniaSoar.map(z => ({ t: z.t, nazwa: S.scen.zadania[z.id].nazwa || S.scen.playbooki[z.id].nazwa })),
    relacje: S.koniec ? S.relacje.filter(r => r.t <= S.koniec.t) : S.relacje,   // reszta godziny toczyła się już bez gracza
    odlozone: S.koniec ? [] : naTeraz(S).filter(k => S.pominiete.has(k.id) && k !== krokTeraz(S)).map(k => k.tytul),
    mapa: S.scen.mapa?.(S) ?? null,
    liczniki: { logi: S.logi.length, alerty: S.alerty.length },
    koniec: S.koniec, krok: S.koniec ? null : widokKroku(S),
  };
}

module.exports = { TYP_SOAR, PO_LUDZKU, zapomnij, krokTeraz, KROK, LIMIT: LIMIT_CZEKANIA, POZIOMY, nowy, przesun, wykonaj, odtworz, widok, log, alert, wiadomosc, wynik, zrobione, kara, telefon, sciaga, losujWersje, strumien, wybierz, odmowa };
