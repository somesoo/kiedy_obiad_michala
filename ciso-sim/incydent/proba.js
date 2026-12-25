// Rozgrywka automatem w pamięci: node ciso-sim/incydent/proba.js [N] — szybkie strojenie bez SIEM-a i SOAR-a.
const X = require('./silnik');
const scen = require('../scenariusze/S02-piatek.godzina');

function zagraj(poziom, automat, seed, wersja) {
  const S = X.nowy({ poziom, seed, wersja }, scen);
  for (const [t, op] of scen.automaty[automat](S)) { X.przesun(S, t); try { X.wykonaj(S, op); } catch (e) { if (!e.odmowa) throw e; } }
  return X.przesun(S, X.LIMIT);
}
// Ktoś, kto na każdym kroku klika wskazówki do końca i robi gotową akcję, a krok zajmuje mu `co` minut.
// Z `czekaj` wskazówki ładują się jak w grze, więc `co` to czas na samą akcję po ostatniej z nich.
function prowadz(seed, co = 1.5, poziom = 'podstawowy', czekaj = false) {
  const S = X.nowy({ poziom, seed, ...(czekaj ? {} : { czas_wskazowki: 0 }) }, scen), kroki = [];
  for (let t = co; t < X.LIMIT && !S.koniec; t += co) {
    X.przesun(S, t);
    const k = X.krokTeraz(S);
    if (!k) continue;
    if ((S.wskazowki[k.id] || 0) < k.wskazowki.length) {
      while (!czekaj && (S.wskazowki[k.id] || 0) < k.wskazowki.length) X.wykonaj(S, { op: 'wskazowka', id: k.id });
      if (czekaj) { if (S.laduje?.krok !== k.id) X.wykonaj(S, { op: 'wskazowka', id: k.id }); t += X.KROK - co; continue; }
    }
    const w = X.widok(S).krok.wskazowki.at(-1), a = w.akcja, r = { t, id: k.id };
    try {
      if (k.pole !== 'soar') X.wykonaj(S, { op: a.op, id: a.id, odpowiedz: a.odpowiedz });
      else {
        X.wykonaj(S, { op: a.op, id: k.id });
        const pb = k.pb;
        // Jak w SOAR-ze: playbook bierze WSZYSTKIE zaznaczone observables swojego typu.
        X.wykonaj(S, { op: 'playbook', id: pb, cele: S.celeSoar.filter(c => c.typ === scen.playbooki[pb].typ).map(c => c.cel) });
      }
    } catch (e) { if (!e.odmowa) throw e; r.odmowa = e.message; }
    kroki.push(r);
  }
  X.przesun(S, X.LIMIT);
  return { S, kroki };
}
module.exports = { zagraj, prowadz };

if (require.main === module) {
  const N = Number(process.argv[2]) || 20;
  for (const co of [1, 1.5, 2, 2.5, 3, 4]) { const w = Array.from({ length: N }, (_, i) => prowadz(i + 1, co).S.koniec.obrona).sort((x, y) => x - y); console.log(`za przewodnikiem, krok co ${co} min: obrona ${w[0]}–${w[N - 1]} (mediana ${w[N >> 1]})`); }
  for (const co of [0.5, 1]) { const w = Array.from({ length: N }, (_, i) => prowadz(i + 1, co, 'podstawowy', true)), o = w.map(x => x.S.koniec.obrona).sort((x, y) => x - y), n = w.map(x => x.kroki.filter(k => !k.odmowa).length); console.log(`same wskazówki z ładowaniem, akcja ${co} min: obrona ${o[0]}–${o[N - 1]} (mediana ${o[N >> 1]}), kroków ${Math.min(...n)}–${Math.max(...n)}`); }
  for (const poziom of X.POZIOMY) for (const wersja of scen.poziomy[poziom].wersje || [undefined]) for (const a of Object.keys(scen.automaty)) {
    const w = []; let S;
    for (let i = 0; i < N; i++) { S = zagraj(poziom, a, i + 1, wersja); w.push(S.koniec.wynik); }
    w.sort((x, y) => x - y);
    console.log(`${poziom.padEnd(13)} ${wersja ? `${wersja.padEnd(10)} ` : ''}${a.padEnd(12)} wynik ${w[0]}–${w[N - 1]} (mediana ${w[N >> 1]}) · logi ${S.logi.length} · alerty ${S.alerty.map(x => `${x.id}@${x.t}`).join(' ')}`);
    console.log('   ', Object.entries(S.koniec.skutki).map(([k, v]) => `${k}: ${v}`).join(' · '));
    console.log('   ', S.koniec.zasady.map(z => `${z.id}=${z.czesc === null ? '–' : z.czesc.toFixed(2)}`).join(' '));
  }
}
