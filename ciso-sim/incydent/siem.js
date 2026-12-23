// ── SIEM: indeks gracza w Energy Logserverze (data node = API OpenSearcha + logserver-auth) ──
// Każdy gracz ma własne indeksy, osobne dla każdego poziomu (`lo-<gracz>-latwy-siem`, `lo-<gracz>-trudny-windows`…), a jego konto rolę tylko na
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

// Poziom w nazwie: logi obu gier zostają obok siebie, a wzorzec `lo-<gracz>-trudny-*` nie pokazuje tych z łatwej.
const POZIOM = { samouczek: 'cwiczenie', podstawowy: 'latwy', zaawansowany: 'trudny' };
const przedrostek = ({ gracz, poziom }) => `${PRZEDROSTEK}${gracz}-${POZIOM[poziom]}`;
const indeks = (sesja, co) => `${przedrostek(sesja)}-${co}`;
const dokument = (sesja, l) => {
  const { t, n, ...pola } = l;
  return { '@timestamp': new Date(sesja.t0 + Math.round(t * 60000)).toISOString(), ...pola, event: { ...pola.event, id: `${sesja.id}-${n}` }, organization: { id: sesja.gracz }, ecs: { version: '8.11.0' } };
};

// Na poziomie z `indeksy` każde źródło ma osobny indeks, jak w dużym SIEM-ie: gracz musi wiedzieć, gdzie szukać,
// i sam złożyć ślad z kilku miejsc. Na podstawowym wszystko jest w jednym `siem`.
const INDEKSY = ['windows', 'edr', 'vpn', 'zapora', 'poczta'];
const gdzie = l => (l.event.dataset === 'zapora.vpn' ? 'vpn' : l.event.module);
const WSZYSTKIE = ['siem', 'alerty', ...INDEKSY];
const zrodla = sesja => [...(sesja.indeksy ? INDEKSY : ['siem']), 'alerty'];
// Do usunięcia konta: wszystkie poziomy, a także nazwy bez poziomu, sprzed wersji 0.3.0.
const wszystkieGracza = gracz => [...Object.keys(POZIOM).flatMap(poziom => WSZYSTKIE.map(co => indeks({ gracz, poziom }, co))), ...WSZYSTKIE.map(co => `${PRZEDROSTEK}${gracz}-${co}`)];

// Nowa gra = czyste indeksy TEGO poziomu, a logi z drugiego zostają. Kasujemy po pełnych nazwach, nigdy wzorcem. Mapowanie podajemy wprost, bo szablon na maszynie zna tylko dwie pierwsze nazwy.
async function przygotuj(es, sesja) {
  await Promise.all(WSZYSTKIE.map(co => es('DELETE', `/${indeks(sesja, co)}`, undefined, { wolno: [404] })));
  await Promise.all(zrodla(sesja).map(co => es('PUT', `/${indeks(sesja, co)}`, SZABLON.template)));
}

// Koniec gry: gracz może przeglądać swoje logi, ale nikt, także gra, już w nich nic nie zmieni. Blokada dotyczy zapisu
// dokumentów, a nie samego indeksu, więc nowa gra nadal może go skasować. Odświeżanie przestaje być potrzebne.
async function tylkoOdczyt(es, sesja) {
  for (const co of zrodla(sesja)) {
    await es('POST', `/${indeks(sesja, co)}/_refresh`);
    await es('PUT', `/${indeks(sesja, co)}/_settings`, { index: { refresh_interval: '-1', blocks: { write: true } } });
  }
}

// `_id` wynika z sesji i numeru, więc ponowiona wysyłka (restart, zerwane połączenie) nie robi duplikatów.
async function wyslij(es, sesja, co, wpisy) {
  for (let i = 0; i < wpisy.length; i += 2000) {
    const cialo = wpisy.slice(i, i + 2000).map(l => `${JSON.stringify({ index: { _index: indeks(sesja, co === 'siem' && sesja.indeksy ? gdzie(l) : co), _id: `${sesja.id}-${l.n}` } })}\n${JSON.stringify(dokument(sesja, l))}\n`).join('');
    const r = await es('POST', '/_bulk', cialo, { ndjson: true });
    if (r.errors) throw new Error(`SIEM _bulk: ${JSON.stringify(r.items.find(x => x.index.error).index.error).slice(0, 300)}`);
  }
}
// Okno SIEM-u w grze (/lo/siem). Indeks wynika z gracza, nigdy z żądania, a składnia jest ta sama co
// w Logserverze, więc zapytanie przeniesione do prawdziwego GUI da te same wiersze.
const POLA = ['message', 'host.name', 'user.name', 'process.name', 'event.code'];
const ZRODLA = ['windows', 'edr', 'zapora', 'poczta'];   // event.module; „alerty" to osobny indeks
async function szukaj(es, sesja, q, minuty, zrodlo = null) {
  const osobne = !!sesja.indeksy;
  const cialo = {
    size: 200, timeout: '8s', track_total_hits: true, sort: [{ '@timestamp': 'desc' }],
    query: { bool: { must: q ? [{ query_string: { query: q, fields: POLA, default_operator: 'AND', lenient: true, allow_leading_wildcard: false } }] : [], filter: minuty ? [{ range: { '@timestamp': { gte: `now-${minuty}m` } } }] : [] } },
    // Liczniki źródeł mają pokazywać całość, więc wybrane źródło zawęża dopiero wiersze.
    aggs: { zrodla: { terms: { field: 'event.module', size: 10 } } }, ...(!osobne && ZRODLA.includes(zrodlo) ? { post_filter: { term: { 'event.module': zrodlo } } } : {}),
  };
  const r = await es('POST', `/${indeks(sesja, osobne || zrodlo === 'alerty' ? zrodlo : 'siem')}/_search`, cialo, { wolno: [400] });
  if (!r.hits) return null;
  return { ile: r.hits.total.value, wiersze: r.hits.hits.map(h => h._source), zrodla: osobne || zrodlo === 'alerty' ? null : Object.fromEntries((r.aggregations?.zrodla.buckets || []).map(b => [b.key, b.doc_count])) };
}
const alertDoSiem = a => ({ t: a.t, n: a.n, event: { kind: 'alert', module: 'reguly', dataset: 'reguly.alert', severity: a.waga }, rule: { name: a.tytul }, message: a.opis });

module.exports = { klient, przedrostek, wszystkieGracza, przygotuj, tylkoOdczyt, wyslij, szukaj, ZRODLA, INDEKSY, WSZYSTKIE, gdzie, alertDoSiem, indeks, dokument, SZABLON };
