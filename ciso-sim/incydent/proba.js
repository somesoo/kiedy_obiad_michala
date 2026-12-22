// Rozgrywka automatem w pamięci: node ciso-sim/incydent/proba.js [N] — szybkie strojenie bez SIEM-a i SOAR-a.
const X = require('./silnik');
const scen = require('../scenariusze/S02-piatek.godzina');

function zagraj(poziom, automat, seed) {
  const S = X.nowy({ poziom, seed }, scen);
  for (const [t, op] of scen.automaty[automat](S)) { X.przesun(S, t); try { X.wykonaj(S, op); } catch (e) { if (!e.odmowa) throw e; } }
  return X.przesun(S, X.LIMIT);
}
module.exports = { zagraj };

if (require.main === module) {
  const N = Number(process.argv[2]) || 20;
  for (const poziom of X.POZIOMY) for (const a of Object.keys(scen.automaty)) {
    const w = []; let S;
    for (let i = 0; i < N; i++) { S = zagraj(poziom, a, i + 1); w.push(S.koniec.wynik); }
    w.sort((x, y) => x - y);
    console.log(`${poziom.padEnd(13)} ${a.padEnd(12)} wynik ${w[0]}–${w[N - 1]} (mediana ${w[N >> 1]}) · logi ${S.logi.length} · alerty ${S.alerty.map(x => `${x.id}@${x.t}`).join(' ')}`);
    console.log('   ', Object.entries(S.koniec.skutki).map(([k, v]) => `${k}: ${v}`).join(' · '));
    console.log('   ', S.koniec.zasady.map(z => `${z.id}=${z.czesc === null ? '–' : z.czesc.toFixed(2)}`).join(' '));
  }
}
