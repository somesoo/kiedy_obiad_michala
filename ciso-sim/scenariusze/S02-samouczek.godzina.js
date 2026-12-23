// ── SAMOUCZEK incydentu na godzinę (docs/22-…, 22.3) ──
// Próbny alarm na prawdziwych narzędziach: ten sam silnik, SIEM, SOAR i n8n co w grze, ale bez
// napastnika i bez oceny. Uczy RĘKI (gdzie kliknąć, jak zapytać), nie głowy: nic z tego, co tu
// widać, nie podpowiada, jak wygląda atak w S02.
//
// Kroki i ich treść są w public/samouczek.js, bo to opis ekranu. Tutaj jest tylko świat, w którym
// da się je wykonać, więc krok zalicza prawdziwy skutek, a nie kliknięcie „rozumiem".
const X = require('../incydent/silnik');
const { log, alert, wiadomosc, wynik, wybierz } = X;
const S02 = require('./S02-piatek.godzina');

const KOMPUTER = 'ZAL-SZK-01', IP = '10.20.13.11';
const OSOBY = ['m.wrona', 'k.sikora', 'e.pawlak', 'j.lis', 'a.gajda', 'b.maj'];
const logowanie = (S, t, h, ip, user) => log(S, t, { event: { module: 'windows', dataset: 'windows.security', code: '4624', action: 'logon', outcome: 'success' },
  host: { name: h, ip }, user: { name: user, domain: 'ZALESIE' }, source: { ip: S.dane.ip }, winlog: { logon: { type: 3 } }, message: `Logowanie konta ZALESIE\\${user} na ${h}, typ 3, źródło ${S.dane.ip}` });

module.exports = {
  id: 'S02-samouczek', tytul: 'Samouczek', firma: S02.firma,
  poziomy: { samouczek: { nazwa: 'Samouczek', opis: '', sprawa: true, szablon: 'LO-samouczek', tytul_sprawy: 'Ćwiczenie: obce logowanie na komputer w sali szkoleń', cena_podpowiedzi: [0.25, 0.25] } },
  dane: r => ({ konto: wybierz(r, OSOBY), ip: `10.20.10.${21 + Math.floor(r() * 8)}` }),
  normalizuj: (typ, x) => String(x).trim().toUpperCase().split('.')[0],
  start(S) {
    for (let i = 0; i < 40; i++) {
      const h = wybierz(S.rnd.szum, ['ZAL-FS01', 'ZAL-HIS01', 'ZAL-LAB01']);
      logowanie(S, -40 + i, h, S02.hosty[h].ip, wybierz(S.rnd.szum, OSOBY));
    }
    logowanie(S, -2, KOMPUTER, IP, S.dane.konto);
    alert(S, { id: 'C1', tytul: 'Ćwiczenie: logowanie po godzinach', waga: 1, opis: `Ktoś zalogował się na ${KOMPUTER} w sali szkoleń, choć o tej porze jest pusta. To próbny alarm.`,
      obs: [['hostname', KOMPUTER, 'komputer w sali szkoleń']], szukaj: `host.name:"${KOMPUTER}" AND event.code:"4624"` });
    wiadomosc(S, 'SIEM', `Próbny alarm: logowanie po godzinach na ${KOMPUTER}. Szczegóły w SOAR-ze.`, 'alarm');
  },
  tik(S) { if (S.k % 8 === 0) logowanie(S, S.t, 'ZAL-HIS01', S02.hosty['ZAL-HIS01'].ip, wybierz(S.rnd.szum, OSOBY)); },
  uslugi: S => [...['ZAL-SOR-01', 'ZAL-HIS01', 'ZAL-LAB01', 'ZAL-PACS01', 'ZAL-FS01', 'ZAL-DC01', 'ZAL-BCK01'].map(host => ({ host, nazwa: S02.hosty[host].rola, stan: 'działa' })),
    { host: KOMPUTER, nazwa: 'sala szkoleń', stan: S.izolowane.has(KOMPUTER) ? 'odcięty' : 'działa' }],
  playbooki: {
    'izolacja-hosta': { nazwa: S02.playbooki['izolacja-hosta'].nazwa, typ: 'hostname', przyklad: KOMPUTER, min: 0.25,
      powod: (S, h) => (h === KOMPUTER ? null : `W samouczku odcinamy tylko ${KOMPUTER}, a zaznaczono ${h}.`),
      skutek(S, h, z) {
        S.izolowane.set(h, S.t);
        log(S, S.t, { event: { module: 'edr', dataset: 'edr.response', action: 'host-isolated', outcome: 'success' }, host: { name: h, ip: IP }, message: `EDR: ${h} odizolowany od sieci` });
        wynik(S, z.id, `${h} odcięty od sieci. Tak samo zadziała to w grze.`, true, z.zrodlo);
      } },
  },
  decyzje: { informatyk: { nazwa: 'Zadzwoń do informatyka', opis: 'Zapytaj, czy ktoś teraz używa komputera w sali szkoleń.', min: 0.5, kto: 'Informatyk', po: 'Wiesz już, że nikomu nie zaszkodzisz. W grze też najpierw pytaj, potem odcinaj.',
    skutek: () => 'Sala jest zamknięta od szesnastej, nikogo tam nie ma. Możesz go odciąć, nikomu nie zaszkodzisz.' } },
  ustalenia: { konto: { pytanie: `Jakie konto zalogowało się na ${KOMPUTER}?`, sprawdz: (S, o) => o.toLowerCase().split('\\').pop() === S.dane.konto, po: 'Zgadza się. W grze odpowiadasz dokładnie tak samo.',
    podpowiedzi: ['Wklej w SIEM-ie zapytanie z przewodnika. Wynik będzie jeden.', S => `W polu user.name stoi ${S.dane.konto}.`] } },
  poPlaybooku: (S, id, cele) => ({ tytul: 'Dobrze zrobione!', co: [`${cele[0]} jest odcięty od sieci. Takie okienko zobaczysz w grze po każdym wykonanym zadaniu.`] }),
  zasady: [], skutki: () => ({}), debrief: () => ({ prawda: [], pytania: [] }),
  KOMPUTER,
};
