// ── SOAR: organizacja gracza w Energy SOAR (API v1 modułu Base) ──
// Reżyser działa jednym kontem-botem, które należy do organizacji każdego gracza; organizację
// wybiera nagłówek X-Organisation. Bot nie ma dostępu do organizacji spoza gry.

function klient({ url, klucz }) {
  return org => async (metoda, sciezka, cialo, { wolno = [] } = {}) => {
    const plik = cialo instanceof FormData;
    const r = await fetch(url + sciezka, { method: metoda, signal: AbortSignal.timeout(30000), headers: { authorization: `Bearer ${klucz}`, ...(org ? { 'x-organisation': org } : {}), ...(plik ? {} : { 'content-type': 'application/json' }) }, body: cialo === undefined ? undefined : plik ? cialo : JSON.stringify(cialo) });
    const tekst = await r.text();
    if (!r.ok && !wolno.includes(r.status)) throw new Error(`SOAR ${metoda} ${sciezka}: ${r.status} ${tekst.slice(0, 250)}`);
    try { return JSON.parse(tekst); } catch { return tekst; }
  };
}
const zapytanie = (api, ...query) => api('POST', '/api/v1/query', { query });
const zeSprawy = (api, sprawa, co) => zapytanie(api, { _name: 'getCase', idOrName: sprawa }, { _name: co });

const szablon = poziom => `LO-ransomware-${poziom}`;
const { TYP_SOAR } = require('./silnik');
// Gra pokazuje tylko TYP_SOAR. Pozostałe przyjmujemy po cichu: są na wspólnej liście SOAR-a, której gra nie może
// skrócić, a cel dodany pod podobnym typem nie ma być pułapką.
const TYPY = { hostname: ['hostname', 'fqdn'], konto: ['account', 'other'], ip: ['ip', 'source-ip', 'destination-ip'] };
// Nazwa, którą gracz klika przy zadaniu. Domyślna to nazwa skryptu Corteksa (RunWorkflow_1_1) i nic nikomu nie mówi.
const DEFINICJA = 'RunWorkflow_1_1', RESPONDER = '▶ Wykonaj zadanie';

// Alert z SIEM-a. Poziom podstawowy: observables gotowe, podpowiedziane zapytanie i jedna wspólna sprawa.
// Zaawansowany: sam alert — wskaźniki gracz wyciąga z logów, a sprawę zakłada z szablonu.
async function alert(api, sesja, a, pz) {
  const opis = [a.opis, '', `**Czas:** T+${Math.round(a.t)} min od początku dyżuru`, ...(pz.sprawa ? ['', '**Od czego zacząć w SIEM-ie:**', '```', a.szukaj, '```'] : [])].join('\n');
  // API v0, nie v1: w SOAR-ze 2.3.0 `POST /api/v1/alert` ignoruje X-Organisation i przy koncie w kilku
  // organizacjach zakłada alert w pierwszej z nich. v0 robi to dobrze i zapisuje observables od razu.
  const obs = pz.sprawa ? a.obs.map(([dataType, data, message]) => ({ dataType, data, message, tags: [] })) : [];
  const ref = `${sesja.id}-${a.id}`;
  const r = await api('POST', '/api/alert', { type: 'siem', source: 'Energy Logserver', sourceRef: ref, title: a.tytul, description: opis, severity: a.waga, date: sesja.t0 + Math.round(a.t * 60000), tags: ['linia-obrony', `sesja:${sesja.id}`], tlp: 2, pap: 2, artifacts: obs }, { wolno: [400] });
  let id = r._id;
  if (!id) {
    // Ponowiona wysyłka: alert już jest, ale dalsze kroki mogły się wtedy nie udać.
    const [jest] = await zapytanie(api, { _name: 'listAlert' }, { _name: 'filter', _field: 'sourceRef', _value: ref });
    if (!jest) throw new Error(`SOAR alert ${a.id}: ${JSON.stringify(r).slice(0, 250)}`);
    if (jest.caseId) return;
    id = jest._id;
  }
  if (!pz.sprawa) return;
  if (!sesja.sprawa) {
    const c = await api('POST', `/api/v1/alert/${id}/case`, { caseTemplate: pz.szablon });
    sesja.sprawa = c._id;
    await api('PATCH', `/api/v1/case/${c._id}`, { title: pz.tytul_sprawy || 'Szpital w Zalesiu: podejrzana aktywność na serwerze plików', assignee: sesja.login });
  } else await api('POST', `/api/alert/${id}/merge/${sesja.sprawa}`, {});
}

// Zadanie dołożone w trakcie gry. Sprawdzamy tytuł, bo przerwana wysyłka mogła je już założyć.
// Ścieżka v0, bo `POST /api/v1/task` w SOAR 2.3.0 odrzuca każde zadanie (AttributeCheckingError).
async function zadanie(api, sprawa, z) {
  if (!(await zeSprawy(api, sprawa, 'tasks')).some(x => x.title === z.title)) await api('POST', `/api/case/${sprawa}/task`, z);
}

// Szablon sprawy: nowy albo podmieniony. Samo zakładanie zostawiało dawnym graczom stare nazwy zadań. Podmiana idzie
// przez API v0, bo v1 po cichu pomija zadania.
async function szablonSprawy(api, s) {
  const r = await api('POST', '/api/v1/caseTemplate', s, { wolno: [400] });
  if (r._id) return;
  const jest = (await zapytanie(api, { _name: 'listCaseTemplate' })).find(x => x.name === s.name);
  if (!jest) throw new Error(`SOAR szablon ${s.name}: ${JSON.stringify(r).slice(0, 250)}`);
  const { name, ...zmiany } = s;
  await api('PATCH', `/api/case/template/${jest._id}`, zmiany);
}

// Cel ze wskazówki „zaznacz za mnie": jest w sprawie, więc tylko oznaczamy jako IOC, albo dodajemy.
async function oznacz(api, sprawa, { typ, cel }) {
  const jest = (await zeSprawy(api, sprawa, 'observables')).find(x => x.data === cel && TYPY[typ].includes(x.dataType));
  if (!jest) await api('POST', `/api/v1/case/${sprawa}/observable`, { dataType: TYP_SOAR[typ], data: [cel], ioc: true, tags: [], message: 'cel z przewodnika' });
  else if (!jest.ioc) await api('PATCH', `/api/v1/observable/${jest._id}`, { ioc: true });
}

// „Uruchom to za mnie": ten sam responder na tym samym zadaniu, który kliknąłby gracz.
async function uruchom(api, sprawa, tytul) {
  const z = (await zeSprawy(api, sprawa, 'tasks')).find(x => x.title === tytul);
  if (!z) throw new Error(`SOAR: brak zadania „${tytul}"`);
  const r = (await api('GET', `/api/connector/cortex/responder/case_task/${z._id}`)).find(x => x.name === RESPONDER || x.name === DEFINICJA);
  if (!r) throw new Error(`SOAR: brak respondera „${RESPONDER}"`);
  await api('POST', '/api/connector/cortex/action', { responderId: r.id, objectType: 'case_task', objectId: z._id });
}

// Cele playbooka: observables sprawy oznaczone przez gracza jako IOC, właściwego typu.
// Playbook cofający (`cofa`) działa odwrotnie: na to, z czego gracz znacznik IOC zdjął.
async function cele(api, sprawa, { typ, cofa }) {
  if (cofa) {
    const o = (await zeSprawy(api, sprawa, 'observables')).filter(x => typeof x.data === 'string'), zle = new Set(o.filter(x => x.ioc).map(x => x.data));
    return o.filter(x => !zle.has(x.data) && Object.values(TYPY).flat().includes(x.dataType)).map(x => x.data);
  }
  if (!typ) return [];
  const o = await zeSprawy(api, sprawa, 'observables');
  return o.filter(x => x.ioc && TYPY[typ].includes(x.dataType) && typeof x.data === 'string').map(x => x.data);
}
const wpis = (api, zadanie, tekst) => api('POST', `/api/v1/task/${zadanie}/log`, { message: tekst });

// Nowa gra: poprzednie sprawy zamykamy (to notatki gracza, nie kasujemy ich), a niepodjęte alerty
// poprzednich sesji oznaczamy jako przeczytane, żeby nie mieszały się z nowymi.
async function archiwizuj(api, summary = 'Poprzednia gra') {
  const sprawy = await zapytanie(api, { _name: 'listCase' }, { _name: 'filter', _field: 'status', _value: 'Open' });
  for (const c of sprawy) await api('PATCH', `/api/v1/case/${c._id}`, { status: 'Resolved', resolutionStatus: 'Other', impactStatus: 'NotApplicable', summary, tags: [...new Set([...(c.tags || []), 'lo-archiwum'])] });
  const alerty = await zapytanie(api, { _name: 'listAlert' }, { _name: 'filter', _field: 'read', _value: false });
  for (const a of alerty) await api('POST', `/api/v1/alert/${a._id}/read`, {});
}

// Po grze gracz dostaje w swojej organizacji profil tylko do odczytu, a przy następnej znów analityka.
const dostep = (api, G, profile) => api('PATCH', `/api/v1/user/${G.login}`, { organisation: G.org, profile });
async function tylkoOdczyt(api, G, podsumowanie) { await archiwizuj(api, podsumowanie); await dostep(api, G, 'read-only'); }

module.exports = { szablonSprawy, DEFINICJA, RESPONDER, dostep, tylkoOdczyt, klient, zapytanie, zeSprawy, alert, zadanie, oznacz, uruchom, cele, wpis, archiwizuj, szablon };
