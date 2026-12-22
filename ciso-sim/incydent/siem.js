// ── SIEM: indeks gracza w Energy Logserverze (data node = API OpenSearcha + logserver-auth) ──
// Każdy gracz ma własne indeksy `lo-<gracz>-siem` i `lo-<gracz>-alerty`, a jego konto rolę tylko na
// `lo-<gracz>-*` (model MSSP). GUI Logservera podłącza się do nich wzorcem indeksu `lo-<gracz>-*`,
// bez zmian po stronie gry.
const PRZEDROSTEK = 'lo-';

// ECS, jawnie typowane: adresy jako `ip` (działa CIDR w wyszukiwaniu), nazwy jako keyword (agregacje).
const kw = { type: 'keyword', ignore_above: 1024 };
const nazwa = { properties: { name: kw } };
const MAPOWANIE = {
  dynamic_templates: [{ napisy: { match_mapping_type: 'string', mapping: kw } }],
  properties: {
    '@timestamp': { type: 'date' }, message: { type: 'text' },
    host: { properties: { name: kw, ip: { type: 'ip' } } }, user: { properties: { name: kw, domain: kw, target: nazwa } },
    source: { properties: { ip: { type: 'ip' } } }, destination: { properties: { ip: { type: 'ip' }, port: { type: 'integer' } } },
    network: { properties: { bytes: { type: 'long' }, transport: kw } }, winlog: { properties: { logon: { properties: { type: { type: 'integer' } } } } },
    process: { properties: { name: kw, pid: { type: 'long' }, command_line: { type: 'keyword', ignore_above: 4096, fields: { text: { type: 'text' } } }, parent: nazwa } },
  },
};
const SZABLON = { index_patterns: ['lo-*-siem', 'lo-*-alerty'], priority: 600, template: { settings: { number_of_shards: 1, number_of_replicas: 0, refresh_interval: '2s' }, mappings: MAPOWANIE } };

function klient({ url, user, haslo }) {
  const auth = 'Basic ' + Buffer.from(`${user}:${haslo}`).toString('base64');
  return async (metoda, sciezka, cialo, { ndjson = false, wolno = [] } = {}) => {
    const r = await fetch(url + sciezka, { method: metoda, signal: AbortSignal.timeout(20000), headers: { authorization: auth, 'content-type': ndjson ? 'application/x-ndjson' : 'application/json' }, body: cialo === undefined ? undefined : ndjson ? cialo : JSON.stringify(cialo) });
    const tekst = await r.text();
    if (!r.ok && !wolno.includes(r.status)) throw new Error(`SIEM ${metoda} ${sciezka}: ${r.status} ${tekst.slice(0, 200)}`);
    try { return JSON.parse(tekst); } catch { return tekst; }
  };
}

const indeks = (gracz, co) => `${PRZEDROSTEK}${gracz}-${co}`;
const dokument = (sesja, l) => {
  const { t, n, ...pola } = l;
  return { '@timestamp': new Date(sesja.t0 + Math.round(t * 60000)).toISOString(), ...pola, event: { ...pola.event, id: `${sesja.id}-${n}` }, organization: { id: sesja.gracz }, ecs: { version: '8.11.0' } };
};

// Nowa gra = czyste indeksy. Kasujemy po pełnych nazwach, nigdy wzorcem.
async function przygotuj(es, gracz) {
  for (const co of ['siem', 'alerty']) {
    await es('DELETE', `/${indeks(gracz, co)}`, undefined, { wolno: [404] });
    await es('PUT', `/${indeks(gracz, co)}`, {});
  }
}

// `_id` wynika z sesji i numeru, więc ponowiona wysyłka (restart, zerwane połączenie) nie robi duplikatów.
async function wyslij(es, sesja, co, wpisy) {
  for (let i = 0; i < wpisy.length; i += 2000) {
    const cialo = wpisy.slice(i, i + 2000).map(l => `${JSON.stringify({ index: { _index: indeks(sesja.gracz, co), _id: `${sesja.id}-${l.n}` } })}\n${JSON.stringify(dokument(sesja, l))}\n`).join('');
    const r = await es('POST', '/_bulk', cialo, { ndjson: true });
    if (r.errors) throw new Error(`SIEM _bulk: ${JSON.stringify(r.items.find(x => x.index.error).index.error).slice(0, 300)}`);
  }
}
const alertDoSiem = a => ({ t: a.t, n: a.n, event: { kind: 'alert', module: 'reguly', dataset: 'reguly.alert', severity: a.waga }, rule: { name: a.tytul }, message: a.opis });

module.exports = { klient, przygotuj, wyslij, alertDoSiem, indeks, dokument, SZABLON };
