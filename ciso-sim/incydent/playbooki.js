// ── PLAYBOOKI: workflow n8n i szablony spraw dla organizacji gracza ──
// Zadanie w sprawie → responder RunWorkflow → router (webhook) → workflow playbooka → reżyser.
// Tożsamość gracza niesie klucz w nagłówku: każda organizacja ma własny, wpisany w konfiguracji
// respondera, więc playbook jednego gracza nie ruszy incydentu drugiego.
const crypto = require('crypto');
const scen = require('../scenariusze/S02-piatek.godzina');
const { szablon } = require('./soar');

const idWf = (gracz, co) => 'lo' + crypto.createHash('sha256').update(`${gracz}:${co}`).digest('hex').slice(0, 14);
const sciezkaRoutera = gracz => `lo-${gracz}-playbook`;
const wezel = (id, name, type, typeVersion, x, parameters, y = 0) => ({ id, name, type, typeVersion, position: [x, y], parameters });
const lacz = (...nazwy) => Object.fromEntries(nazwy.slice(0, -1).map((n, i) => [n, { main: [[{ node: nazwy[i + 1], type: 'main', index: 0 }]] }]));

function workflowy(gracz, urlGry) {
  const pb = Object.entries(scen.playbooki).map(([id, p]) => ({
    id: idWf(gracz, id), name: `LO ${p.nazwa}`,
    nodes: [
      wezel('a0', 'Opis', 'n8n-nodes-base.stickyNote', 1, -40, { content: `## ${p.nazwa}\n${p.opis}\n\n**Cel:** ${p.typ ? 'obserwable sprawy oznaczone jako IOC' : 'bez celu'}\n**Czas:** ok. ${p.min} min`, width: 520, height: 190 }, -230),
      wezel('a1', 'Zadanie ze sprawy', 'n8n-nodes-base.executeWorkflowTrigger', 1.1, 0, { inputSource: 'passthrough' }),
      wezel('a2', p.nazwa, 'n8n-nodes-base.httpRequest', 4.2, 260, {
        method: 'POST', url: `${urlGry}/soar/playbook/${id}`, sendHeaders: true, headerParameters: { parameters: [{ name: 'Authorization', value: '={{ $json.headers.authorization }}' }] },
        sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify({ zadanie: $json.body._id, sprawa: $json.body.case._id }) }}', options: { timeout: 20000 } }),
    ],
    connections: lacz('Zadanie ze sprawy', p.nazwa), settings: { executionOrder: 'v1' },
  }));
  const router = {
    id: idWf(gracz, 'router'), name: 'LO Router playbooków',
    nodes: [
      { ...wezel('b1', 'Responder', 'n8n-nodes-base.webhook', 2, 0, { httpMethod: 'POST', path: sciezkaRoutera(gracz), responseMode: 'lastNode', options: {} }), webhookId: sciezkaRoutera(gracz) },
      wezel('b2', 'Playbook z zadania', 'n8n-nodes-base.executeWorkflow', 1.2, 260, { workflowId: { __rl: true, mode: 'id', value: '={{ $json.query.workflow_id }}' }, workflowInputs: { mappingMode: 'defineBelow', value: {}, matchingColumns: [], schema: [] }, options: {} }),
    ],
    connections: lacz('Responder', 'Playbook z zadania'), settings: { executionOrder: 'v1' },
  };
  return [...pb, router];   // router na końcu: przy aktywacji playbooki muszą już istnieć
}

const JAK = 'Oznacz cel w zakładce Observables jako **IOC**, a potem w tym zadaniu uruchom responder **RunWorkflow**. Wynik pojawi się tu jako wpis.';
function szablony(gracz) {
  const pb = (id, grupa, uwaga) => { const p = scen.playbooki[id]; return { title: p.nazwa, group: grupa, workflowId: idWf(gracz, id), description: [p.opis, p.typ ? `Cel: obserwabla typu \`${p.typ === 'konto' ? 'other' : p.typ}\`. ${JAK}` : 'Bez celu: uruchom responder **RunWorkflow** w tym zadaniu.', uwaga].filter(Boolean).join('\n\n') }; };
  const zad = (title, group, description) => ({ title, group, description });
  const akcje = uw => [
    pb('blokada-konta', '3. Powstrzymanie', uw && 'Zablokowane hasło przestaje działać wszędzie, a nie tylko na jednym komputerze.'),
    pb('izolacja-hosta', '3. Powstrzymanie', uw && 'Zanim odetniesz pierwszy komputer, sprawdź, czy znasz wszystkie. Napastnik zauważy, że go widać.'),
    pb('blokada-adresu', '3. Powstrzymanie'), pb('odlacz-kopie', '3. Powstrzymanie', uw && 'Kopie są celem napastnika przed szyfrowaniem.'), pb('usun-gpo', '3. Powstrzymanie'),
    pb('zabezpiecz-dowody', '4. Dowody'), pb('odtworz-z-kopii', '5. Odtwarzanie', uw && 'Dopiero gdy napastnik nie ma już wejścia. Inaczej zaszyfruje serwer drugi raz.'),
  ];
  const wspolne = { titlePrefix: '', severity: 3, tlp: 2, pap: 2, tags: ['linia-obrony', 'ransomware'] };
  return [
    { ...wspolne, name: szablon('podstawowy'), displayName: 'LO Ransomware (podstawowy)', description: 'Obsługa incydentu krok po kroku. Kolejność grup to wskazówka, nie obowiązek.', tasks: [
      zad('Obejrzyj alert i potwierdź, że to nie pomyłka', '1. Rozpoznanie', 'Otwórz w SIEM-ie zapytanie z opisu alertu. Co się stało, na jakim komputerze i na jakim koncie?'),
      zad('Cofnij się po śladach do początku', '1. Rozpoznanie', 'Z jakiego adresu przyszło logowanie? Czyj to komputer i co działo się na nim wcześniej? Zapisuj komputery, konta i adresy jako obserwable.'),
      zad('Sprawdź, gdzie jeszcze jest napastnik', '2. Zakres', 'Czy te same konto, nazwa usługi albo adres występują gdzieś indziej? Kto wchodził dziś z zewnątrz? Ustalenia wpisz w Centrum incydentu.'),
      zad('Powiadom ludzi', '2. Zakres', 'Dyrektor, oddziały, CSIRT CeZ, inspektor ochrony danych. Te rozmowy prowadzisz w Centrum incydentu.'),
      ...akcje(true)] },
    { ...wspolne, name: szablon('zaawansowany'), displayName: 'LO Reagowanie (zaawansowany)', description: 'Same narzędzia. Co, kiedy i na czym: Twoja decyzja.', tasks: akcje(false) },
  ].map(s => ({ ...s, tasks: s.tasks.map((t, order) => ({ ...t, order })) }));
}

// Zakłada go reżyser przy starcie samouczka, a nie instalator: dzięki temu mają go też gracze
// dodani, zanim samouczek powstał. Zadanie wskazuje ten sam workflow, którego gracz użyje w grze.
const szablonSamouczka = gracz => ({ titlePrefix: '', severity: 1, tlp: 2, pap: 2, tags: ['linia-obrony', 'samouczek'], name: 'LO-samouczek', displayName: 'LO Samouczek', description: 'Próbny alarm.',
  tasks: [{ title: scen.playbooki['izolacja-hosta'].nazwa, group: 'Ćwiczenie', order: 0, workflowId: idWf(gracz, 'izolacja-hosta'), description: `Odcina komputer od sieci. ${JAK}` }] });

module.exports = { workflowy, szablony, szablonSamouczka, sciezkaRoutera, idWf };
