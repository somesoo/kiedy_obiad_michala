// ── PLAYBOOKI: workflow n8n i szablony spraw dla organizacji gracza ──
// Zadanie w sprawie → responder „▶ Wykonaj zadanie" (RunWorkflow) → router (webhook) → workflow playbooka → reżyser.
// Tożsamość gracza niesie klucz w nagłówku: każda organizacja ma własny, wpisany w konfiguracji
// respondera, więc playbook jednego gracza nie ruszy incydentu drugiego.
const crypto = require('crypto');
const scen = require('../scenariusze/S02-piatek.godzina');
const { szablon, RESPONDER } = require('./soar');
const { TYP_SOAR, PO_LUDZKU } = require('./silnik');

const idWf = (gracz, co) => 'lo' + crypto.createHash('sha256').update(`${gracz}:${co}`).digest('hex').slice(0, 14);
const sciezkaRoutera = gracz => `lo-${gracz}-playbook`;
const wezel = (id, name, type, typeVersion, x, parameters, y = 0) => ({ id, name, type, typeVersion, position: [x, y], parameters });
const lacz = (...nazwy) => Object.fromEntries(nazwy.slice(0, -1).map((n, i) => [n, { main: [[{ node: nazwy[i + 1], type: 'main', index: 0 }]] }]));

function workflowy(gracz, urlGry) {
  const pb = Object.entries(scen.playbooki).map(([id, p]) => ({
    id: idWf(gracz, id), name: `LO ${p.nazwa}`,
    nodes: [
      wezel('a0', 'Opis', 'n8n-nodes-base.stickyNote', 1, -40, { content: `## ${p.nazwa}\n${p.opis}\n\n**Cel:** ${p.cofa ? 'zablokowane observables, z których zdjęto znacznik IOC' : p.typ ? `observables typu ${TYP_SOAR[p.typ]} (${PO_LUDZKU[p.typ]}) oznaczone jako IOC` : 'bez celu'}\n**Czas:** ok. ${p.min} min`, width: 520, height: 190 }, -230),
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

// Opis zadania mówi wprost, na jaki typ działa: to jedyne miejsce, które gracz widzi w samym SOAR-ze.
const KLIK = `kliknij zębatkę przy tym zadaniu i wybierz **${RESPONDER}**. Wynik pojawi się tu jako wpis.`;
const jak = typ => `**Działa na:** \`${TYP_SOAR[typ]}\` (${PO_LUDZKU[typ]}) z zaznaczonym „Jest IOC”.\n\n1. W zakładce Observables otwórz cel i zaznacz „Jest IOC”. Jeśli go tam nie ma, dodaj go jako typ \`${TYP_SOAR[typ]}\`.\n2. Wróć do zadań, ${KLIK}`;
const wspolne = { titlePrefix: '', severity: 3, tlp: 2, pap: 2, tags: ['linia-obrony', 'ransomware'] };
const zPlaybooka = (gracz, id, group, uwaga) => { const p = scen.playbooki[id]; return { title: p.nazwa, group, workflowId: idWf(gracz, id), description: [p.opis, p.typ ? jak(p.typ) : p.cofa ? `Potem ${KLIK}` : `**Bez celu:** nic nie zaznaczaj, tylko ${KLIK}`, uwaga].filter(Boolean).join('\n\n') }; };

// Poziom podstawowy: zadania w kolejności, w jakiej powinny się czytać. `start` = są w szablonie sprawy,
// pozostałe dokłada reżyser w chwili z `zadania` scenariusza.
function zadaniaPodstawowe(gracz) {
  const pb = (id, grupa, uwaga) => ({ id, ...zPlaybooka(gracz, id, grupa, uwaga) });
  const reczne = (id, group, description, title = scen.zadania[id].nazwa) => ({ id, title, group, description });
  return [
    { start: true, ...reczne('alert', '1. Rozpoznanie', 'Otwórz w SIEM-ie zapytanie z opisu alertu. Co się stało, na jakim komputerze i na jakim koncie?', 'Obejrzyj alert i potwierdź, że to nie pomyłka') },
    reczne('slady', '1. Rozpoznanie', 'Z jakiego adresu przyszło logowanie? Czyj to komputer i co działo się na nim wcześniej? Zapisuj w zakładce Observables komputery (`hostname`), konta (`account`) i adresy (`ip`).'),
    reczne('zakres', '2. Zakres', 'Czy te same konto, nazwa usługi albo adres występują gdzieś indziej? Kto wchodził dziś z zewnątrz? Ustalenia wpisz w Centrum incydentu.'),
    reczne('ludzie', '2. Zakres', 'Kto powinien wiedzieć już teraz? Te rozmowy prowadzisz w Centrum incydentu.'),
    { start: true, ...pb('blokada-konta', '3. Powstrzymanie', 'Zablokowane hasło przestaje działać wszędzie, a nie tylko na jednym komputerze.') },
    { start: true, ...pb('izolacja-hosta', '3. Powstrzymanie', 'Zanim odetniesz pierwszy komputer, sprawdź, czy znasz wszystkie. Napastnik zauważy, że go widać.') },
    pb('blokada-adresu', '3. Powstrzymanie'), pb('odlacz-kopie', '3. Powstrzymanie', 'Kopie są celem napastnika przed szyfrowaniem.'), pb('usun-gpo', '3. Powstrzymanie'),
    pb('zabezpiecz-dowody', '4. Dowody'), pb('odtworz-z-kopii', '5. Odtwarzanie', 'Dopiero gdy napastnik nie ma już wejścia. Inaczej zaszyfruje serwer drugi raz.'),
  ].map((z, order) => ({ ...z, order }));
}
const bezZnacznikow = ({ id, start, ...z }) => z;
const zadanie = (gracz, id) => bezZnacznikow(zadaniaPodstawowe(gracz).find(z => z.id === id));

const szablonPodstawowy = gracz => ({ ...wspolne, name: scen.poziomy.podstawowy.szablon, displayName: 'LO Dyżur (podstawowy)', description: 'Pierwsze zadania. Kolejne dochodzą w trakcie incydentu.', tasks: zadaniaPodstawowe(gracz).filter(z => z.start).map(bezZnacznikow) });
// Jedyny szablon, który gracz wybiera sam, więc zakłada go instalator.
const szablony = gracz => [{ ...wspolne, name: szablon('zaawansowany'), displayName: 'LO Reagowanie (zaawansowany)', description: 'Same narzędzia. Co, kiedy i na czym: Twoja decyzja.',
  tasks: [['blokada-konta', 3], ['izolacja-hosta', 3], ['blokada-adresu', 3], ['odlacz-kopie', 3], ['usun-gpo', 3], ['cofnij-blokade', 3], ['zabezpiecz-dowody', 4], ['odtworz-z-kopii', 5]].map(([id, n], order) => ({ ...zPlaybooka(gracz, id, { 3: '3. Powstrzymanie', 4: '4. Dowody', 5: '5. Odtwarzanie' }[n]), order })) }];

// Ten i podstawowy zakłada reżyser przy starcie gry, a nie instalator: dzięki temu mają je też
// gracze dodani, zanim powstały. Zadanie wskazuje ten sam workflow, którego gracz użyje w grze.
const szablonSamouczka = gracz => ({ titlePrefix: '', severity: 1, tlp: 2, pap: 2, tags: ['linia-obrony', 'samouczek'], name: 'LO-samouczek', displayName: 'LO Samouczek', description: 'Próbny alarm.',
  tasks: [{ title: scen.playbooki['izolacja-hosta'].nazwa, group: 'Ćwiczenie', order: 0, workflowId: idWf(gracz, 'izolacja-hosta'), description: `Odcina komputer od sieci.\n\n${jak('hostname')}` }] });

module.exports = { workflowy, szablony, szablonPodstawowy, szablonSamouczka, zadanie, sciezkaRoutera, idWf };
