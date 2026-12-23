// ── REJESTRACJA I WYNIKI: pliki w katalogu danych gry ──
// Dwa procesy dzielą te pliki: serwer gry (bez praw admina) i cli.js (root). Serwer zapisuje zgłoszenie
// i zgodę prowadzącego, a konta w SIEM-ie i SOAR-ze zakłada dopiero root (`lo-gra kolejka`, uruchamia go
// systemd). Hasło musi do niego dotrzeć jawne, więc leży zaszyfrowane kluczem, który odczyta tylko root.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const NICK = /^[a-z][a-z0-9]{1,15}$/;
const REGULA_NICKU = 'Nazwa: 2–16 znaków, małe litery bez polskich znaków i cyfry, na początku litera.';
// Hasło jedzie też w nagłówku HTTP do SIEM-u i SOAR-a, stąd tylko zwykłe znaki, a bez dwukropka, bo
// SOAR dzieli po nim nazwę i hasło, więc konto by powstało, ale API odrzucałoby logowanie.
const HASLO = /^[\x21-\x39\x3b-\x7e]{8,64}$/;
const REGULA_HASLA = 'Hasło: 8–64 znaki, bez spacji, dwukropka i polskich liter.';
const MAX_ZGLOSZEN = 60;
const blad = (tekst, kod = 400) => Object.assign(new Error(tekst), { odmowa: true, kod });

const czytaj = (plik, brak) => { try { return JSON.parse(fs.readFileSync(plik, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return brak; throw e; } };
// Nazwa tymczasowa jest losowa, a plik nowy (`wx`): root nie może dać się nabrać na podłożony dowiązaniem.
function zapisz(plik, dane, wlasciciel, surowe = false) {
  const tmp = `${plik}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, surowe ? dane : JSON.stringify(dane), { mode: 0o600, flag: 'wx' });
  if (wlasciciel) fs.lchownSync(tmp, wlasciciel.uid, wlasciciel.gid);
  fs.renameSync(tmp, plik);
}
const skrot = (haslo, sol) => crypto.scryptSync(haslo, sol, 32).toString('hex');

module.exports = dane => {
  const k = {}; for (const n of ['zgloszenia', 'kolejka', 'wyniki', 'dodatkowe']) k[n] = path.join(dane, n);
  const plik = nick => path.join(k.zgloszenia, `${nick}.json`);
  const wKatalogu = d => { try { return fs.readdirSync(d); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };
  const jsony = d => wKatalogu(d).filter(f => f.endsWith('.json')).map(f => czytaj(path.join(d, f), null)).filter(Boolean);
  const gracze = () => czytaj(path.join(dane, 'gracze.json'), {});
  const admini = () => czytaj(path.join(dane, 'admini.json'), {});
  const zgloszenie = nick => (NICK.test(nick) ? czytaj(plik(nick), null) : null);
  const ustaw = (nick, zmiany, wlasciciel) => { const z = zgloszenie(nick); if (z) zapisz(plik(nick), { ...z, ...zmiany }, wlasciciel); };

  function zglos(nick, haslo) {
    if (typeof nick !== 'string' || !NICK.test(nick)) throw blad(REGULA_NICKU);
    if (typeof haslo !== 'string' || !HASLO.test(haslo)) throw blad(REGULA_HASLA);
    if (nick === 'rezyser' || [gracze(), admini()].some(z => Object.hasOwn(z, nick)) || zgloszenie(nick)) throw blad('Ta nazwa jest już zajęta. Wybierz inną.', 409);
    if (wKatalogu(k.zgloszenia).length >= MAX_ZGLOSZEN) throw blad('Za dużo czekających zgłoszeń. Powiedz osobie prowadzącej.', 429);
    let klucz; try { klucz = fs.readFileSync(path.join(dane, 'rejestracja.pub'), 'utf8'); } catch { throw blad('Rejestracja jest wyłączona. Konto założy Ci osoba prowadząca.', 503); }
    fs.mkdirSync(k.zgloszenia, { recursive: true });
    const sol = crypto.randomBytes(16).toString('hex');
    zapisz(plik(nick), { nick, kiedy: Date.now(), stan: 'czeka', sol, skrot: skrot(haslo, sol), haslo: crypto.publicEncrypt({ key: klucz, oaepHash: 'sha256' }, Buffer.from(haslo)).toString('base64') });
  }
  // Po przerwanym zakładaniu (np. restart maszyny) zgłoszenie nie może utknąć na zawsze.
  const stanKonta = z => (z.stan === 'zakladam' && Date.now() - z.od >= 10 * 60e3 ? 'blad' : z.stan);
  function zatwierdz(nick) {
    const z = zgloszenie(nick);
    if (!z) throw blad('Nie ma takiego zgłoszenia.', 404);
    if (stanKonta(z) === 'zakladam') throw blad('To konto już się zakłada.', 409);
    ustaw(nick, { stan: 'zakladam', od: Date.now() });
    fs.mkdirSync(k.kolejka, { recursive: true });
    fs.writeFileSync(path.join(k.kolejka, nick), '');
  }
  function odrzuc(nick) {
    const z = zgloszenie(nick);
    if (!z) throw blad('Nie ma takiego zgłoszenia.', 404);
    if (z.stan === 'zakladam') throw blad('To konto już się zakłada.', 409);
    fs.rmSync(plik(nick), { force: true });
  }

  // Wynik zostaje po grze: następna nadpisuje sesję, a ranking pamięta każde podejście. Nazwa pliku to
  // id sesji, więc ponowny zapis (restart serwera) nie doliczy próby.
  function zanotuj(meta, S) {
    if (meta.poziom === 'samouczek') return;
    const f = path.join(k.wyniki, `${meta.id}.json`);
    if (fs.existsSync(f)) return;
    fs.mkdirSync(k.wyniki, { recursive: true });
    zapisz(f, { gracz: meta.gracz, poziom: meta.poziom, ...(meta.wersja ? { wersja: meta.wersja } : {}), start: meta.t0, kiedy: meta.t0 + (S.koniec ? S.koniec.t : S.t) * 60000, wynik: S.koniec ? S.koniec.wynik : null, gotowce: S.koniec?.gotowce ?? null });
  }
  const usunGracza = nick => {
    for (const f of wKatalogu(k.wyniki)) if (f.endsWith('.json') && czytaj(path.join(k.wyniki, f), {}).gracz === nick) fs.rmSync(path.join(k.wyniki, f), { force: true });
    for (const f of [plik(nick), path.join(k.kolejka, nick), path.join(k.dodatkowe, `${nick}.json`)]) fs.rmSync(f, { force: true });
  };
  // Plik wyniku nigdy się nie zmienia, więc czytamy go raz. Ranking na ekranie w sali odpytuje je bez przerwy.
  const znane = new Map();
  const wyniki = () => {
    const f = wKatalogu(k.wyniki).filter(x => x.endsWith('.json')), sa = new Set(f);
    for (const x of znane.keys()) if (!sa.has(x)) znane.delete(x);
    for (const x of f) if (!znane.has(x)) { const w = czytaj(path.join(k.wyniki, x), null); if (w) znane.set(x, w); }
    return [...znane.values()];
  };
  // Ile gier na danym poziomie zostało. Domyślnie `limit`, a więcej tylko z ręki prowadzącego. Liczą się te same podejścia co
  // w rankingu, więc przerwana gra też, a samouczek i pomyłka przy wyborze poziomu nie.
  const dodatkowe = nick => (NICK.test(nick) ? czytaj(path.join(k.dodatkowe, `${nick}.json`), {}) : {});
  const zostalo = (nick, poziom, limit) => Math.max(0, limit + (dodatkowe(nick)[poziom] || 0) - wyniki().filter(w => w.gracz === nick && w.poziom === poziom).length);
  function dodajGre(nick, poziom) { fs.mkdirSync(k.dodatkowe, { recursive: true }); const d = dodatkowe(nick); zapisz(path.join(k.dodatkowe, `${nick}.json`), { ...d, [poziom]: (d[poziom] || 0) + 1 }); }
  return { zostalo, dodajGre, gracze, admini, zgloszenie, stanKonta, zgloszenia: () => jsony(k.zgloszenia).sort((a, b) => a.kiedy - b.kiedy), ustaw, zglos, zatwierdz, odrzuc, zanotuj, usunGracza,
    wyniki, kolejka: () => wKatalogu(k.kolejka).filter(n => NICK.test(n)), zKolejki: nick => fs.rmSync(path.join(k.kolejka, nick), { force: true }) };
};

// Ranking jednego poziomu. Liczy się najlepszy wynik, a pierwsze podejście widać obok. Remis
// wygrywa ten, kto użył mniej gotowych rozwiązań, potem lepsze pierwsze podejście: za drugim razem gracz zna już fabułę. Gra przerwana (wynik null) liczy się jako próba.
function ranking(wyniki, poziom) {
  const wg = new Map();
  for (const w of [...wyniki].sort((a, b) => a.start - b.start)) if (w.poziom === poziom) wg.set(w.gracz, [...(wg.get(w.gracz) || []), w]);
  const lista = [...wg].map(([nick, w]) => {
    const pelne = w.filter(x => x.wynik !== null);
    if (!pelne.length) return null;
    const top = pelne.reduce((a, x) => (x.wynik > a.wynik || (x.wynik === a.wynik && (x.gotowce ?? 0) < (a.gotowce ?? 0)) ? x : a));
    return { nick, najlepszy: top.wynik, gotowce: top.gotowce ?? null, pierwszy: w[0].wynik, proby: w.length, kiedy: Math.max(...pelne.map(x => x.kiedy)) };
  }).filter(Boolean).sort((a, b) => b.najlepszy - a.najlepszy || (a.gotowce ?? 0) - (b.gotowce ?? 0) || (b.pierwszy ?? -1) - (a.pierwszy ?? -1) || a.kiedy - b.kiedy);
  lista.forEach((x, i) => { const p = lista[i - 1]; x.miejsce = p && p.najlepszy === x.najlepszy && p.gotowce === x.gotowce && p.pierwszy === x.pierwszy ? p.miejsce : i + 1; });
  return lista;
}
Object.assign(module.exports, { NICK, REGULA_NICKU, REGULA_HASLA, HASLO, skrot, ranking, zapisz });
