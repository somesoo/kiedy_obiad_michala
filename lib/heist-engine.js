'use strict';

const { createHash } = require('node:crypto');
const { warsawWallTimeToMs, isPlayOpen } = require('./time');

// Trzy darmowe skoki dziennie (decyzja ekipy z grudnia 2026; wcześniej był jeden).
// Czwarty można dokupić za coins — jeden dziennie, więc MAX_RUNS = DAILY_RUNS + 1.
// Cena jest powyżej średniego łupu z jednego skoku (~60–110), żeby dokupienie było
// zamianą coins na szansę w rankingu, a nie maszynką do coins.
const DAILY_RUNS = 3;
const MAX_RUNS = 4;
const EXTRA_RUN_PRICE = 100;
const ROOMS = 5;
const BONUS_COINS = 10;
const TICKET_EXCHANGE = 10;
const SMOKE_RECOVERY = 0.6;
// Cel sejfu na osobę (n = aktywni w 7 dniach, także tylko z Wordle). Dane z produkcji
// 1–3.12.2026: ~7 graczy dziennie, średnio 69 zabezpieczonego łupu na skok; przy jednym
// skoku tydzień dawał ~2300 przy celu n×400 = 3200, czyli sejf był nieosiągalny. Przy trzech
// skokach (nie każdy wykorzysta wszystkie) to ~5–7 tys., stąd n×750 (n=8 → 6000): do
// zdobycia, ale wymaga gry całej ekipy. Tydzień zaczęty przed zmianą zachowuje swój cel.
const VAULT_PER_PLAYER = 750;
const GADGETS = ['scanner', 'smoke', 'prank'];
const POWERUPS = [
  { id: 'freeze', icon: '❄️', pl: 'Mróz', en: 'Freeze', price: 30, targeted: true },
  { id: 'curse', icon: '💀', pl: 'Klątwa', en: 'Curse', price: 20, targeted: true },
  { id: 'shield', icon: '🛡️', pl: 'Tarcza', en: 'Shield', price: 55, targeted: false },
];
const OFFICE = [
  { id: 0, name: 'Recepcja', name_en: 'Reception', icon: '🛎️', x: 0, y: 2, safe: true, links: [1, 5] },
  { id: 1, name: 'Kuchnia', name_en: 'Kitchen', icon: '☕', x: 0, y: 1, links: [0, 2, 4] },
  { id: 2, name: 'Archiwum', name_en: 'Archive', icon: '🗄️', x: 0, y: 0, links: [1, 3] },
  { id: 3, name: 'Gabinet Prezesa', name_en: 'CEO’s office', icon: '🪑', x: 1, y: 0, links: [2, 4, 6] },
  { id: 4, name: 'Korytarz', name_en: 'Hallway', icon: '🚪', x: 1, y: 1, links: [1, 3, 5, 7] },
  { id: 5, name: 'Drukarnia', name_en: 'Print room', icon: '🖨️', x: 1, y: 2, links: [0, 4, 8] },
  { id: 6, name: 'Serwerownia', name_en: 'Server room', icon: '🖥️', x: 2, y: 0, links: [3, 7] },
  { id: 7, name: 'Skarbiec', name_en: 'Vault', icon: '💎', x: 2, y: 1, links: [4, 6, 8] },
  { id: 8, name: 'Magazyn', name_en: 'Storage', icon: '📦', x: 2, y: 2, links: [5, 7] },
];
const COSMETICS = [
  { id: 'rookie', icon: '🔑', pl: 'Włamywacz po godzinach', en: 'After-hours burglar', price: 250 },
  { id: 'ghost', icon: '👤', pl: 'Cień korytarza', en: 'Corridor ghost', price: 500 },
  { id: 'master', icon: '💎', pl: 'Mistrz skoku', en: 'Master thief', price: 900 },
];

// Mapa to prawdziwe biuro na trzech poziomach (rysunek w public/heist-office.js).
// Od v6 z każdego pokoju przechodzi się jednym krokiem do każdego innego: wybór celu
// to decyzja o ryzyku i łupie, a nie szukanie drogi po korytarzach. Jedyny warunek,
// który został, to Biuro prezesa dopiero jako CEO_MIN_ENTRY-te wejście skoku (`roomOpenAt`).
// Zasięg ataków (mróz, klątwa, fałszywy trop) został jednak przy budynku: `near` to stare
// połączenia korytarzem i schodami. Bez tego pełny graf ruchu dałby atak z każdego miejsca
// na każde. Biuro prezesa ma `near` niesymetryczne jak dawniej: z niego sięgasz wszędzie,
// a do niego tylko z Sekretariatu. Zbicie zostaje przy `links`, bo dzieje się przy wejściu.
// floor: -1 piwnica, 0 parter, 1 piętro. Id pokoi są te same co w v4/v5, więc pozycje
// graczy i historia kroków nie wymagają przenumerowania.
const TACTICAL_ROOMS = [
  { id:0, name:'Lobby', name_en:'Lobby', icon:'🛎️', art:0, col:0, row:2, floor:0, links:[1,2,3,4,5], near:[2,4], risk:0, min:0, max:0, role:'safe' },
  { id:1, name:'Kuchnia', name_en:'Kitchen', icon:'☕', art:1, col:1, row:2, floor:-1, links:[0,2,3,4,5], near:[2,4], risk:8, min:20, max:34, role:'quiet' },
  { id:2, name:'Sala Konferencyjna', name_en:'Conference Room', icon:'📋', art:2, col:0, row:1, floor:-1, links:[0,1,3,4,5], near:[0,1,4], risk:16, min:36, max:60, role:'balanced' },
  { id:3, name:'Sekretariat', name_en:'Front Desk', icon:'🗂️', art:3, col:1, row:1, floor:1, links:[0,1,2,4,5], near:[4,5], risk:12, min:14, max:26, role:'crossroads' },
  { id:4, name:'Serwerownia', name_en:'Server Room', icon:'🖥️', art:6, col:0, row:0, floor:0, links:[0,1,2,3,5], near:[0,1,2,3], risk:30, min:65, max:100, role:'risky' },
  { id:5, name:'Biuro prezesa', name_en:'CEO’s Office', icon:'💼', art:3, col:1, row:0, floor:1, links:[0,1,2,3,4], near:[0,1,2,3,4], risk:40, min:95, max:140, role:'jackpot' },
];
const CEO_ROOM = 5;
const CEO_MIN_ENTRY = 3;
// Czy wejście numer `entry` (1–5) może prowadzić do tego pokoju.
const roomOpenAt = (room, entry) => room !== CEO_ROOM || entry >= CEO_MIN_ENTRY;
// Niespodzianki schowane w rysunku biura (widać je dopiero po przybliżeniu). Każda daje
// punkty raz na tydzień rankingu — tylko pkt, nigdy coins: biorą się z niczego.
const EGGS = ['poster', 'rat', 'snail'];
const EGG_POINTS = 5;
function buildOffice(activePlayers) {
  const n = Math.max(0, Math.floor(Number(activePlayers) || 0)), size = n + 5;
  const lobbyCapacity = n ? 1 : 0, extra = Math.max(0, size - lobbyCapacity - 5);
  const quota = [4,3,2,1,0].map(w => extra*w/10), widths = quota.map(q=>1+Math.floor(q));
  const remainder=quota.map((q,i)=>({i,fraction:q%1})).sort((a,b)=>b.fraction-a.fraction||a.i-b.i);
  const left=size-lobbyCapacity-widths.reduce((a,b)=>a+b,0);
  for(let i=0;i<left;i++)widths[remainder[i].i]++;
  widths.sort((a,b)=>b-a);
  const capacities=[lobbyCapacity,...widths];
  const nodes=TACTICAL_ROOMS.map(room=>({...room,links:[...room.links],near:[...room.near],safe:room.id===0,level:room.id,lane:0,capacity:capacities[room.id],cx:25+room.col*50,cy:(room.row+.5)*100/3}));
  return {version:6,active_players:n,size,layer_sizes:widths,layers:nodes.map(n=>[n.id]),nodes,width:1000,height:600};
}
// Zagrożenie i łup zależą od celu. Każde kolejne wejście zwiększa czujność o 3 pp.
function roomPlan(day, destination, entries=0) {
  const room=TACTICAL_ROOMS[typeof destination==='object'?destination.id:destination];
  if(!room)throw new Error('Nie ma takiego pokoju.');
  if(room.id===0)return {...room,safe:true};
  const seed=createHash('sha256').update(`office-tactics-v1:${day}`).digest();
  const modifier=['sleepy','normal','alert'].indexOf(dailyPlan(day).condition)-1, extra=seed[room.id]%5;
  return {...room,risk:room.risk+modifier*3+Math.min(4,Math.max(0,entries))*3,min:room.min+extra,max:room.max+extra};
}

function addDays(day, count) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

function weekOf(day) {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDays(day, -(dow === 0 ? 6 : dow - 1));
}

function wallMs(day, hour) {
  return warsawWallTimeToMs(...day.split('-').map(Number), hour);
}

function weekCloses(week, hours) {
  return wallMs(addDays(week, hours.weekends ? 6 : 4), hours.end);
}

function isOpen(now, hours) {
  return isPlayOpen(now, hours);
}

function dailyPlan(day) {
  const seed = createHash('sha256').update(`biurowy-skok-v1:${day}`).digest();
  const names = ['Recepcja', 'Archiwum', 'Gabinet Prezesa', 'Serwerownia', 'Skarbiec'];
  const namesEn = ['Reception', 'Archive', 'CEO’s office', 'Server room', 'Vault'];
  const modifier = (seed[0] % 3) - 1;
  return {
    day,
    condition: ['sleepy', 'normal', 'alert'][modifier + 1],
    rooms: names.map((name, i) => {
      const min = 25 + i * 19 + seed[i + 1] % 12;
      return { index: i, name, name_en: namesEn[i], risk: [6, 15, 26, 38, 50][i] + modifier * 3, min, max: min + 20 + i * 6 };
    }),
  };
}

function options(room, { scan = 0, prank = 0 } = {}) {
  if(room.safe)return [{style:'careful',risk:0,min:0,max:0}];
  return ['careful', 'bold'].map(style => {
    const multiplier = style === 'careful' ? 0.75 : 1.5;
    const risk = Math.max(0, Math.min(85, room.risk + (style === 'careful' ? -7 : 12) - (scan ? 15 : 0) + (prank ? 8 : 0)));
    return { style, risk, min: Math.floor(room.min * multiplier), max: Math.floor(room.max * multiplier) };
  });
}

module.exports = { CEO_ROOM, CEO_MIN_ENTRY, roomOpenAt, EGGS, EGG_POINTS, DAILY_RUNS, MAX_RUNS, EXTRA_RUN_PRICE, ROOMS, GADGETS, POWERUPS, OFFICE, COSMETICS, TACTICAL_ROOMS, roomPlan, BONUS_COINS, TICKET_EXCHANGE, SMOKE_RECOVERY, VAULT_PER_PLAYER, buildOffice, addDays, weekOf, wallMs, weekCloses, isOpen, dailyPlan, options };
