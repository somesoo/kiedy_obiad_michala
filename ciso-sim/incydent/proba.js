// Rozgrywka automatem w pamięci: node ciso-sim/incydent/proba.js [N] — szybkie strojenie bez SIEM-a i SOAR-a.
const X = require('./silnik');
const scen = require('../scenariusze/S02-piatek.godzina');

function zagraj(poziom, automat, seed) {
  const S = X.nowy({ poziom, seed }, scen);
  for (const [t, op] of scen.automaty[automat](S)) { X.przesun(S, t); try { X.wykonaj(S, op); } catch (e) { if (!e.odmowa) throw e; } }
  return X.przesun(S, X.LIMIT);
}
// Ktoś, kto na każdym kroku klika wskazówki do końca i robi gotową akcję, a krok zajmuje mu `co` minut.
function prowadz(seed, co = 1.5, poziom = 'podstawowy') {
  const S = X.nowy({ poziom, seed }, scen), kroki = [];
  for (let t = co; t < X.LIMIT && !S.koniec; t += co) {
    X.przesun(S, t);
    const k = X.krokTeraz(S);
    if (!k) continue;
    while ((S.wskazowki[k.id] || 0) < k.wskazowki.length) X.wykonaj(S, { op: 'wskazowka', id: k.id });
    const w = X.widok(S).krok.wskazowki.at(-1), a = w.akcja, r = { t, id: k.id };
    try {
      if (k.pole !== 'soar') X.wykonaj(S, { op: a.op, id: a.id, odpowiedz: a.odpowiedz });
      else {
        if (a && !a.zrobione) X.wykonaj(S, { op: 'przygotuj', id: k.id });
        const pb = Object.keys(scen.playbooki).find(id => w.tekst.includes(`„${scen.playbooki[id].nazwa}"`));
        // Jak w SOAR-ze: playbook bierze WSZYSTKIE zaznaczone obserwable swojego typu.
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
  for (const poziom of X.POZIOMY) for (const a of Object.keys(scen.automaty)) {
    const w = []; let S;
    for (let i = 0; i < N; i++) { S = zagraj(poziom, a, i + 1); w.push(S.koniec.wynik); }
    w.sort((x, y) => x - y);
    console.log(`${poziom.padEnd(13)} ${a.padEnd(12)} wynik ${w[0]}–${w[N - 1]} (mediana ${w[N >> 1]}) · logi ${S.logi.length} · alerty ${S.alerty.map(x => `${x.id}@${x.t}`).join(' ')}`);
    console.log('   ', Object.entries(S.koniec.skutki).map(([k, v]) => `${k}: ${v}`).join(' · '));
    console.log('   ', S.koniec.zasady.map(z => `${z.id}=${z.czesc === null ? '–' : z.czesc.toFixed(2)}`).join(' '));
  }
}
