'use strict';

const $ = id => document.getElementById(id);
const pick = (pl, en) => I18N.pick(pl, en);
function esc(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
const fmt = n => Number(n || 0).toLocaleString(pick('pl-PL', 'en-GB'));
const medal = { 1: '🥇', 2: '🥈', 3: '🥉' };
let token = localStorage.getItem('wordle_token');
let game = null, busy = false, requestSequence = 0, lastResult = null, crown = null, toastTimer;
let selectedArchive = 'live', archiveRows = null, renderKey = '', archiveLoad = 0;
let selectedNode = null, selectedTarget = null, armedPowerup = null;
const clientVersion = new URL(document.currentScript.src).searchParams.get('v');
document.addEventListener('error', event => {
  const img = event.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains('sl-pawn-avatar')) return;
  const fallback = document.createElement('span');
  fallback.className = 'sl-pawn-avatar sl-pawn-avatar-empty';
  fallback.textContent = (img.alt || '?').charAt(0).toUpperCase();
  img.replaceWith(fallback);
}, true);

async function api(path, body, raw = false) {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { 'X-Token': token } : {}), ...(raw ? { 'Content-Type': 'application/octet-stream' } : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  const version = response.headers.get('X-App-Version');
  if (version && clientVersion && version !== clientVersion && !busy && !document.querySelector('dialog[open]')) location.reload();
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(I18N.t(data.error || 'Błąd serwera'));
    error.status = response.status;
    throw error;
  }
  return data;
}

function toast(message) {
  clearTimeout(toastTimer);
  $('heist-toast').textContent = message;
  $('heist-toast').hidden = false;
  toastTimer = setTimeout(() => { $('heist-toast').hidden = true; }, 1800);
}

function dateText(iso, time = false) {
  return new Date(iso).toLocaleString(pick('pl-PL', 'en-GB'), { timeZone: 'Europe/Warsaw', day: 'numeric', month: 'short', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}) });
}

function titleText(id) {
  const item = game && game.cosmetics.find(c => c.id === id);
  return item ? `${item.icon} ${pick(item.pl, item.en)}` : pick('Członek ekipy', 'Crew member');
}

function accept(next) {
  if (game && game.server_date !== next.server_date) lastResult = null;
  next.board.nodes = next.board.nodes.map(node => {
    const winterTheme = node.id === next.board.nodes.at(-1).id ? 5 : node.level;
    const room = HEIST_WINTER.rooms[winterTheme] || HEIST_WINTER.rooms.at(-1);
    return { ...node, name: room.pl, name_en: room.en, winterTheme };
  });
  game = next;
  $('game').hidden = false;
  $('logout').hidden = false;
  $('connection').hidden = true;
  if ($('login-dialog').open) $('login-dialog').close();
  render();
  maybeCrown();
}

async function refresh() {
  if (!token || busy) return;
  try { accept(await api('/api/heist/state')); }
  catch (e) {
    if (e.status === 401) { logout(); return; }
    $('connection').textContent = pick('Brak połączenia. Próbujemy ponownie — postęp jest zapisany na serwerze.', 'Connection lost. Retrying — your progress is saved on the server.');
    $('connection').hidden = false;
  }
}

function render() {
  const g = game, run = g.run, hours = g.hours;
  $('nickname').textContent = g.me.nickname;
  $('agent-avatar').innerHTML = slPawnHtml({ ...g.me, is_me: true }, { noTip: true });
  $('agent-title').textContent = titleText(g.me.title);
  $('my-points').innerHTML = `${fmt(g.me.points)} <small>${pick('pkt', 'pts')}</small>`;
  $('my-coins').innerHTML = `${fmt(g.me.coins)} <small>coins</small>`;
  $('my-runs').textContent = `${g.daily.used}/${g.daily.max_runs}`;
  $('operation-date').textContent = `${pick('OPERACJA', 'OPERATION')} ${dateText(`${g.server_date}T12:00:00Z`).toUpperCase()} / ${pick('BIURO', 'OFFICE')}`;
  $('office-hours').textContent = g.open ? pick('GRA OTWARTA', 'OPEN FOR HEISTS') : `${pick('GRA ZAMKNIĘTA', 'HEISTS CLOSED')} · ${hours.start}:00–${hours.end}:00`;
  $('office-hours').classList.toggle('closed', !g.open);
  $('bag-amount').textContent = fmt(run ? run.loot : 0);
  const neighbors = g.board.nodes[g.me.position || 0].links;
  if (!neighbors.includes(selectedNode)) selectedNode = neighbors.filter(id => g.board.nodes[id].can_enter).find(id => g.board.players.some(p => !p.is_me && p.position === id && p.can_bump)) ?? neighbors[0];
  if (!g.targets.some(p => p.player_id === selectedTarget)) selectedTarget = null;
  const steps = run?.steps || g.daily.runs.at(-1)?.steps || [];
  $('route').innerHTML = Array.from({ length: 5 }, (_, i) => {
    const step = steps.find(s => s.step === i + 1), current = run && i === run.room;
    const icon = !step ? '·' : step.kind === 'frozen' ? '❄️' : step.kind === 'curse_backtrack' ? '🌀' : step.kind === 'caught' ? '🚨' : '✓';
    return `<div class="route-stop${step ? ' complete' : ''}${current ? ' current' : ''}" ${current ? 'aria-current="step"' : ''}><span aria-hidden="true">${icon}</span>${step ? esc(pick(g.board.nodes[step.node].name, g.board.nodes[step.node].name_en)) : pick(`Wejście ${i + 1}`, `Entry ${i + 1}`)}${step?.amount ? ` · +${step.amount}` : ''}</div>`;
  }).join('');
  HEIST_BOARD.render(g, selectedNode, selectedTarget, armedPowerup);
  const nextKey = JSON.stringify([g.me.revision, g.server_date, g.open, g.daily.gadget, run && run.prank, selectedNode, selectedTarget, armedPowerup,
    g.board.players.map(p => [p.player_id, p.position, p.loot, p.can_bump]), lastResult]);
  if (nextKey !== renderKey) {
    renderDecision(); renderGadgets(); renderCombat();
    renderKey = nextKey;
  }
  $('vault-total').textContent = fmt(g.week.total);
  $('vault-goal').textContent = `/ ${fmt(g.week.goal)}`;
  $('vault-progress').max = g.week.goal;
  $('vault-progress').value = Math.min(g.week.total, g.week.goal);
  $('vault-reward').textContent = g.week.unlocked_at
    ? pick('Sejf otwarty! Każdy uczestnik tygodnia dostaje 50 coins.', 'Vault open! Every weekly participant receives 50 coins.')
    : pick('Nagroda dla każdego uczestnika: 50 coins', 'Reward for every weekly participant: 50 coins');
  const opts = $('ranking-season');
  const old = opts.value;
  const optionsHtml = `<option value="live">${pick('Ten tydzień', 'This week')}</option>` + g.archives.map(a => `<option value="${esc(a.key)}">${esc(a.name)}</option>`).join('');
  if (opts.innerHTML !== optionsHtml) { opts.innerHTML = optionsHtml; opts.value = old || 'live'; }
  renderRanking();
  $('week-finale').textContent = `${g.week.closed_at ? pick('Tydzień zakończony. Nowe skoki w poniedziałek.', 'Week closed. New heists on Monday.') : `${pick('Finał tygodnia:', 'Weekly finale:')} ${dateText(g.week.closes_at, true)}.`} ${pick('Medale zostają na zawsze.', 'Medals stay forever.')}`;
  renderActivity();
  const ws = g.wordle && g.wordle.status;
  $('wordle-status').textContent = ws === 'won'
    ? pick('Odgadnięte! +10 coins jest już w Twoim portfelu.', 'Solved! +10 coins is already in your wallet.')
    : pick('Odgadnięte hasło = 10 coins', 'A solved word = 10 coins');
  const ob = g.office_bonus;
  $('office-claim').disabled = busy || !ob || !ob.available;
  $('office-status').textContent = ob && ob.claimed_today ? pick('Dzisiejsze 10 coins odebrane', 'Today’s 10 coins claimed')
    : ob && ob.available ? pick('Jesteś w biurze. Odbierz 10 coins!', 'You’re in the office. Claim 10 coins!')
    : pick('10 coins odbierzesz z sieci biura', 'Claim 10 coins from the office network');
  if ($('wardrobe-dialog').open) renderWardrobe();
}

function renderDecision() {
  const g = game, r = g.run, used = g.daily.used;
  const count = `<span class="runs-count">${pick('Dziś', 'Today')}: ${used}/${g.daily.base_runs}</span>`;
  if (!r) {
    const canStart = g.open && used < g.daily.max_runs;
    const latest = lastResult && ['bank', 'caught', 'smoke_escape', 'jackpot'].includes(lastResult.kind) ? lastResult : null;
    const lastRun = g.daily.runs[g.daily.runs.length - 1];
    const amount = latest ? latest.amount : lastRun && lastRun.banked;
    const headline = latest && latest.kind === 'caught' ? pick('Alarm! Pora się ewakuować.', 'Alarm! Time to get out.')
      : amount > 0 ? pick('Łup jest bezpieczny.', 'Your loot is safe.')
      : g.week.closed_at ? pick('Dobra robota, ekipo.', 'Good work, crew.')
      : pick('Gotowy na mały skok?', 'Ready for a little heist?');
    $('decision').innerHTML = `<div class="decision-top"><h2>${headline}</h2>${count}</div>
      <p class="prompt">${amount > 0 ? `<strong class="result-amount">+${fmt(amount)}</strong> ${pick('pkt i coins zabezpieczone.', 'pts and coins secured.')} ` : ''}${latest && latest.kind === 'caught' ? pick('Zachowujesz ćwierć torby. Następnym razem możesz wyjść wcześniej.', 'You keep a quarter of your bag. Next time you can leave earlier.') : pick('Pięć wejść. Wybierz trasę po biurze i moment ucieczki.', 'Five entries. Choose your route through the office and when to escape.')}</p>
      <div class="start-row"><button class="h-button primary" data-action="start" ${canStart && !busy ? '' : 'disabled'}>${!g.open ? pick('Wracamy w godzinach gry', 'Back during playing hours') : canStart ? pick('Rozpocznij skok', 'Start a heist') : pick('Na dziś wystarczy — dobra robota!', 'That’s today done — good work!')}</button><span class="security-note">${used >= g.daily.max_runs ? pick('Jeden skok dziennie. Kolejny będzie jutro.', 'One heist per day. Come back tomorrow.') : pick('Warunki dnia:', 'Today’s security:') + ' ' + conditionText(g.plan.condition)}</span></div>`;
    return;
  }
  const room = g.board.nodes[selectedNode];
  const rivals = g.board.players.filter(p => p.position === selectedNode && !p.is_me && p.can_bump);
  $('decision').innerHTML = `<div class="decision-top"><div><p class="eyebrow">${pick('NASTĘPNY POKÓJ', 'NEXT ROOM')} · ${r.room + 1}/5</p><h2>${esc(pick(room.name, room.name_en))}</h2></div>${count}</div>
    <p>${r.loot ? pick(`W torbie masz ${fmt(r.loot)}. Zabezpieczasz ją czy sprawdzasz kolejne drzwi?`, `You’re carrying ${fmt(r.loot)}. Secure it or try the next door?`) : pick('Pierwsze drzwi. Wybierz sposób wejścia i zgarnij pierwszy łup.', 'The first door. Choose your approach and grab your first loot.')}</p>
    ${r.prank || r.scan || r.insured ? `<div class="run-flags">${[r.prank ? pick('Fałszywy trop: +8 pp ryzyka przy następnych drzwiach', 'False trail: +8 pp risk at the next door') : '', r.scan ? pick('Skaner aktywny: −15 pp ryzyka', 'Scanner active: −15 pp risk') : '', r.insured ? pick('Dym chroni 60% torby', 'Smoke protects 60% of your bag') : ''].filter(Boolean).join(' · ')}</div>` : ''}
    <label class="sr-only" for="destination-select">${pick('Następny pokój', 'Next room')}</label><select id="destination-select" class="prank-target">${g.board.nodes[g.me.position || 0].links.map(id => `<option value="${id}" ${id === selectedNode ? 'selected' : ''}>${esc(pick(g.board.nodes[id].name, g.board.nodes[id].name_en))}${g.board.players.some(p => p.position === id && !p.is_me && p.can_bump) ? ' · 💥' : ''}</option>`).join('')}</select>
    ${rivals.length ? `<div class="collision-preview">💥 ${pick('W tym pokoju możesz zbić:', 'In this room you can bump:')} <strong>${esc(rivals.map(p => p.nickname).join(', '))}</strong> · +10 ${pick('pkt i przejęty łup', 'pts and stolen loot')}</div>` : ''}
    <div class="action-choices">${room.entry_options.map(o => `<button class="h-button ${o.style === 'careful' ? 'secondary' : 'gold'} choice" data-action="explore" data-style="${o.style}" ${g.open && !busy && !armedPowerup && room.can_enter ? '' : 'disabled'}><span class="choice-label">${room.safe ? pick('Wyjdź przez Lobby', 'Leave through the Lobby') : o.style === 'careful' ? pick('Po cichu', 'Quiet entry') : pick('Na całość', 'Go big')}</span><small>+${o.min}–${o.max} ${pick('łupu', 'loot')}</small><span class="choice-stat">${o.risk}% ${pick('ryzyka wpadki', 'chance of getting caught')}</span></button>`).join('')}
    <button class="h-button primary choice bank-choice" data-action="bank" ${r.room && !busy ? '' : 'disabled'}><span class="choice-label">${pick('Zabezpiecz torbę', 'Secure your bag')}</span><span class="choice-stat">${fmt(r.loot)} ${pick('pewnych pkt', 'guaranteed pts')}</span></button></div>`;
}

function conditionText(condition) { return ({ sleepy: pick('ochrona przysypia', 'sleepy guards'), normal: pick('zwykły dzień w biurze', 'a normal office day'), alert: pick('wzmożona ochrona', 'guards on alert') })[condition]; }

function renderGadgets() {
  const g = game, used = g.daily.gadget, active = !!g.run;
  const gadgets = [
    ['scanner', '📡', pick('Skaner', 'Scanner'), pick('Następne drzwi: −15 pp ryzyka.', 'Next door: −15 pp risk.')],
    ['smoke', '💨', pick('Zasłona dymna', 'Smoke screen'), pick('Przy wpadce zachowujesz 60% torby.', 'Keep 60% of your bag if caught.')],
    ['prank', '🃏', pick('Fałszywy trop', 'False trail'), pick('Wybierz i kliknij sąsiedniego rywala.', 'Choose, then click a neighboring opponent.')],
  ];
  $('gadgets').innerHTML = gadgets.map(([id, icon, name, desc]) => `<button class="gadget${used === id ? ' used' : ''}${armedPowerup === id ? ' armed' : ''}" data-gadget="${id}" ${busy || used || !g.open || (id !== 'prank' && !active) || (id === 'prank' && !g.targets.length) ? 'disabled' : ''}><span class="gadget-icon" aria-hidden="true">${icon}</span><strong>${name}</strong><small>${used === id ? pick('Wykorzystany dzisiaj', 'Used today') : desc}</small></button>`).join('');
}

function renderRanking() {
  const rows = selectedArchive === 'live' ? game.leaderboard : archiveRows;
  $('ranking-count').textContent = rows ? `${rows.length} ${pick(rows.length === 1 ? 'osoba' : 'osób', rows.length === 1 ? 'person' : 'people')}` : '';
  $('leaderboard').innerHTML = !rows ? `<p class="empty-note">${pick('Wczytuję ranking…', 'Loading leaderboard…')}</p>` : !rows.length ? `<p class="empty-note">${pick('Ekipa jeszcze się zbiera. Otwórz pierwszy skok!', 'The crew is gathering. Start the first heist!')}</p>` : rows.map(p => `<div class="heist-rank-row${p.is_me ? ' is-me' : ''}"><span class="rank">${medal[p.rank] || p.rank}</span><span>${slPawnHtml(p, { noTip: true })}</span><span class="rank-name">${esc(p.nickname)}${p.is_me ? ` <span class="you-label">${pick('(Ty)', '(you)')}</span>` : ''}<small title="${esc((p.medals || []).map(m => `${medal[m.place]} ${m.season}`).join(' · '))}">${(p.medals || []).map(m => medal[m.place]).join('')}${p.title ? ' · ' + esc(titleText(p.title)) : ''}</small></span><strong class="rank-points">${fmt(p.total_points)} <small>${pick('pkt', 'pts')}</small></strong></div>`).join('');
}

function renderCombat() {
  const g = game;
  const inRange = g.board.players.filter(p => p.can_attack).length;
  $('my-shield-status').textContent = g.shop.shield ? pick('🛡️ Twoja tarcza jest aktywna', '🛡️ Your shield is active') : '';
  $('board-size-label').textContent = pick(`${g.board.active_players} aktywnych w ostatnim tygodniu · ${g.board.size} miejsc`, `${g.board.active_players} active in the last week · ${g.board.size} spots`);
  $('attack-controls').innerHTML = g.shop.items.map(item => `<button class="attack-slot${armedPowerup === item.id ? ' armed' : ''}" ${item.targeted ? `data-arm="${item.id}" aria-pressed="${armedPowerup === item.id}"` : 'data-quick-shield'} ${busy || !g.open || (!item.qty && g.me.coins < item.price) || (!item.targeted && g.shop.shield) ? 'disabled' : ''}><span>${item.icon}</span><strong>${esc(pick(item.pl, item.en))}</strong><small>${item.qty ? `×${item.qty}` : `${item.price} coins`}</small></button>`).join('') + (armedPowerup ? `<button class="cancel-attack" data-cancel-attack>${pick('Anuluj', 'Cancel')}</button>` : '');
  $('attack-hint').textContent = armedPowerup
    ? inRange ? pick('Kliknij podświetlonego rywala w sąsiednim pokoju, żeby rzucić atak.', 'Click a highlighted opponent in a connected room to cast.')
      : pick('Brak rywali w zasięgu. Anuluj wybór i podejdź bliżej.', 'No opponents in range. Cancel and move closer.')
    : pick('Wybierz mróz lub klątwę, potem kliknij pionek w sąsiednim pokoju.', 'Choose Freeze or Curse, then click a pawn in a connected room.');
  const descriptions = {
    freeze: pick('Zabiera jedno z pięciu wejść następnego skoku rywala.', 'Consumes one of the opponent’s five room entries.'),
    curse: pick('Alarm, dziurawa torba, cofnięcie albo kieszonkowiec.', 'Alarm, leaky bag, backtrack or pickpocket.'),
    shield: pick('Odbija jedno zbicie, mróz albo klątwę.', 'Blocks one bump, freeze or curse.'),
  };
  $('combat-shop').innerHTML = g.shop.items.map(item => `<article class="combat-item"><div class="combat-item-head"><span>${item.icon}</span><strong>${esc(pick(item.pl, item.en))}</strong><small>×${item.qty}</small></div><p>${descriptions[item.id]}</p><div class="combat-actions"><button class="h-button secondary" data-buy="${item.id}" ${busy || !g.open || g.me.coins < item.price || item.qty >= 2 ? 'disabled' : ''}>${pick('Kup na zapas', 'Buy a spare')} · ${item.price} coins</button></div></article>`).join('');
}

function renderActivity() {
  const texts = {
    launch: () => pick('Nowa robota! Biurowy Skok otwarty.', 'New job! Office Heist is open.'),
    start: () => pick('rozpoczyna skok.', 'starts a heist.'),
    bank: a => pick(`zabezpiecza ${fmt(a)} łupu.`, `secures ${fmt(a)} loot.`),
    auto_bank: a => pick(`kończy dzień z ${fmt(a)} zabezpieczonego łupu.`, `ends the day with ${fmt(a)} loot secured.`),
    caught: a => pick(`wpada! Ratuje ${fmt(a)} łupu.`, `gets caught! Saves ${fmt(a)} loot.`),
    smoke_escape: a => pick(`ratuje w dymie ${fmt(a)} łupu.`, `saves ${fmt(a)} loot with smoke.`),
    jackpot: a => pick(`czyści cały skarbiec! +${fmt(a)} pkt.`, `clears the vault! +${fmt(a)} pts.`),
    prank: () => pick('zostawia komuś fałszywy trop.', 'leaves someone a false trail.'),
    wordle: () => pick('rozwiązuje Wordle i dostaje 10 coins.', 'solves Wordle and earns 10 coins.'),
    office: () => pick('odbiera 10 coins za biuro.', 'claims 10 coins for office attendance.'),
    ticket_exchange: amount => pick(`wymienia stare bilety na ${amount} coins.`, `exchanges old tickets for ${amount} coins.`),
    vault: () => pick('Wspólny sejf otwarty! Po 50 coins dla ekipy.', 'Shared vault open! 50 coins for the crew.'),
    week_closed: () => pick('Tydzień zamknięty. Podium czeka na całą ekipę.', 'Week closed. The podium awaits the whole crew.'),
  };
  const social = game.board.events.filter(e => !['move', 'start', 'bank', 'caught'].includes(e.kind)).map(e => ({
    ...e, social: true, player_id: e.source ?? e.target,
  }));
  const rows = [...game.activity, ...social].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 35);
  $('activity').innerHTML = rows.map(a => `<div class="activity-row${a.player_id === game.me.player_id ? ' is-me' : ''}">${a.social ? esc(HEIST_BOARD.describe(a)) : `${a.nickname ? `<strong>${esc(a.nickname)}</strong> ` : ''}${esc((texts[a.kind] || (() => ''))(a.amount))}`}<time datetime="${esc(a.created_at)}">${dateText(a.created_at.replace(' ', 'T') + (a.created_at.includes('Z') ? '' : 'Z'), true)}</time></div>`).join('');
}

function resultText(result) {
  if (result.kind === 'frozen') return pick('❄️ Mróz! Jedno z pięciu wejść zużyte bez łupu.', '❄️ Frozen! One of your five entries used without loot.');
  if (result.kind === 'curse_backtrack') return pick('🌀 Klątwa cofa Cię do poprzedniego pokoju. Wejście zużyte.', '🌀 A curse returns you to the previous room. Entry used.');
  if (result.kind === 'attack_cast') return pick('Atak rzucony. Cel pozna efekt przy swoim ruchu.', 'Attack cast. The target discovers it on their move.');
  if (result.kind === 'shield_block') return pick('🛡️ Tarcza rywala odbiła Twój atak!', '🛡️ Your opponent’s shield blocked your attack!');
  if (result.kind === 'shield_equipped') return pick('🛡️ Tarcza chroni przed jednym atakiem albo zbiciem.', '🛡️ Shield protects against one attack or bump.');
  if (result.kind === 'buy') return pick('Przedmiot czeka w ekwipunku.', 'The item is in your inventory.');
  if (result.bump && !result.bump.blocked) return pick(`💥 Rywal wraca do Lobby! +10 pkt i ${result.bump.amount} ${result.bump.detail === 'loot' ? 'łupu do torby' : 'coins'}.`, `💥 Your opponent returns to Lobby! +10 pts and ${result.bump.amount} ${result.bump.detail === 'loot' ? 'loot in your bag' : 'coins'}.`);
  if (result.kind === 'loot') return pick(`Czysto! +${result.amount} łupu. W torbie: ${result.loot}.`, `All clear! +${result.amount} loot. Bag: ${result.loot}.`);
  if (result.kind === 'bank') return pick(`Bezpieczna ucieczka! +${result.amount} pkt i coins.`, `Safe escape! +${result.amount} pts and coins.`);
  if (result.kind === 'jackpot') return pick(`Cały skarbiec Twój! +${result.amount} pkt i coins.`, `The vault is yours! +${result.amount} pts and coins.`);
  if (result.kind === 'caught') return pick(`Alarm! Ratujesz ${result.amount}, tracisz ${result.lost} niezabezpieczonego łupu.`, `Alarm! Saved ${result.amount}, lost ${result.lost} unsecured loot.`);
  if (result.kind === 'smoke_escape') return pick(`Zasłona zadziałała! Ratujesz 60% torby: ${result.amount}.`, `Smoke worked! Saved 60% of your bag: ${result.amount}.`);
  if (result.kind === 'gadget') return pick('Gadżet wykorzystany.', 'Gadget used.');
  if (result.kind === 'cosmetic') return pick('Nowy tytuł jest już założony!', 'Your new title is equipped!');
  return '';
}

function setBusy(value) {
  busy = value;
  if (!game) return;
  renderKey = '';
  render();
  $('logout').disabled = value;
}

async function act(action, extra = {}) {
  if (busy || !game) return;
  const request = { action, revision: game.me.revision, run_id: game.run && game.run.id,
    to_node: selectedNode, bump_target: game.board.players.find(p => p.player_id === selectedTarget && p.position === selectedNode && p.can_bump)?.player_id,
    request_id: `${Date.now()}_${++requestSequence}_${Math.random().toString(36).slice(2)}`, ...extra };
  setBusy(true);
  try {
    const data = await api('/api/heist/action', request);
    lastResult = data.result;
    if (action === 'attack' || (action === 'gadget' && extra.gadget === 'prank')) armedPowerup = null;
    accept(data.state);
    HEIST_BOARD.localAttack(data.result, data.state);
    const text = resultText(data.result);
    if (text) toast(text);
  } catch (e) { toast(e.message); }
  finally { setBusy(false); await refresh(); }
}

function maybeCrown() {
  if (!game || !game.crowning || crown || $('rules-dialog').open || $('wardrobe-dialog').open) return;
  crown = game.crowning;
  $('crown-title').textContent = crown.season_name;
  const podium = Object.fromEntries(crown.podium.map(p => [p.place, p]));
  $('crown-podium').innerHTML = [2, 1, 3].map(place => {
    const p = podium[place];
    return `<div class="podium-person${p && p.is_me ? ' is-me' : ''}" data-place="${place}">${p ? `${place === 1 ? '<span class="crown-king" aria-hidden="true">👑</span>' : ''}${slPawnHtml(p, { noTip: true })}<strong>${esc(p.nickname)}</strong><small>${fmt(p.total_points)} ${pick('pkt', 'pts')}</small>` : ''}<div class="podium-step">${medal[place]}</div></div>`;
  }).join('');
  $('crown-mine').textContent = pick(`Twoje miejsce: ${crown.me.place}. z ${crown.players} · ${fmt(crown.me.total_points)} pkt.`, `Your place: ${crown.me.place} of ${crown.players} · ${fmt(crown.me.total_points)} pts.`);
  $('crown-error').textContent = '';
  $('crown-dialog').showModal();
}

$('crown-dialog').addEventListener('cancel', e => e.preventDefault());
$('crown-continue').addEventListener('click', async () => {
  if (!crown || busy) return;
  const current = crown;
  setBusy(true); $('crown-continue').disabled = true;
  try {
    const data = await api('/api/heist/crowning/seen', { source: current.source, key: current.key });
    // Dopiero potwierdzenie zapisu zamyka podium. Nieudane połączenie nie może
    // oznaczyć koronacji jako obejrzanej wyłącznie na tym urządzeniu.
    $('crown-dialog').close(); crown = null;
    accept(data.state);
  } catch (e) { $('crown-error').textContent = e.message; }
  finally { setBusy(false); $('crown-continue').disabled = false; }
});

function renderWardrobe() {
  const g = game;
  $('wardrobe-items').innerHTML = g.wardrobe.slots.map(slot => {
    const items = g.wardrobe.items.filter(item => item.owned && item.slot === slot.id);
    return !items.length ? '' : `<h3 class="wardrobe-slot">${esc(I18N.t(slot.label))}</h3>${items.map(item => `<div class="wardrobe-row"><span>${item.icon} ${esc(I18N.t(item.name))}</span><button class="h-button secondary" data-wear="${esc(item.id)}" data-slot="${slot.id}" data-worn="${item.worn}" ${busy ? 'disabled' : ''}>${item.worn ? pick('Zdejmij', 'Unequip') : pick('Załóż', 'Equip')}</button></div>`).join('')}`;
  }).join('') || `<p>${pick('Dotychczasowe kostiumy pojawią się tutaj. Pierwszy skok możesz zrobić w swoim stylu.', 'Your existing costumes appear here. Your first heist needs no special outfit.')}</p>`;
  $('cosmetic-items').innerHTML = g.cosmetics.map(item => `<div class="wardrobe-row"><span>${item.icon} ${esc(pick(item.pl, item.en))}</span><button class="h-button secondary" ${busy || (!item.owned && g.me.coins < item.price) ? 'disabled' : ''} data-cosmetic="${item.id}" data-owned="${item.owned}" data-worn="${item.worn}">${item.owned ? item.worn ? pick('Zdejmij', 'Unequip') : pick('Załóż', 'Equip') : `${item.price} coins`}</button></div>`).join('');
}

document.addEventListener('click', async e => {
  const destination = e.target.closest('[data-destination]');
  if (destination && !destination.disabled && !busy) { selectedNode = Number(destination.dataset.destination); renderKey = ''; render(); return; }
  const arm = e.target.closest('[data-arm]');
  if (arm && !arm.disabled && !busy) { armedPowerup = armedPowerup === arm.dataset.arm ? null : arm.dataset.arm; renderKey = ''; render(); return; }
  if (e.target.closest('[data-cancel-attack]') && !busy) { armedPowerup = null; renderKey = ''; render(); return; }
  const quickShield = e.target.closest('[data-quick-shield]');
  if (quickShield && !quickShield.disabled) { await act('attack', { item: 'shield' }); return; }
  const roster = e.target.closest('[data-room-players]');
  if (roster && game) {
    const node = Number(roster.dataset.roomPlayers), room = game.board.nodes[node];
    $('room-players-title').textContent = pick(room.name, room.name_en);
    $('room-players-list').innerHTML = game.board.players.filter(p => p.position === node).map(p => `<button class="room-person${armedPowerup && p.can_attack ? ' attack-target' : ''}" data-map-player="${p.player_id}" ${p.is_me || (armedPowerup && !p.can_attack) ? 'disabled' : ''}>${slPawnHtml(p, { noTip: true })}<strong>${esc(p.nickname)}</strong><span>💰 ${p.loot}</span></button>`).join('');
    $('room-players-dialog').showModal(); return;
  }
  const player = e.target.closest('[data-map-player]');
  if (player && !player.disabled && !busy) {
    selectedTarget = Number(player.dataset.mapPlayer);
    const target = game.board.players.find(p => p.player_id === selectedTarget);
    if ($('room-players-dialog').open) $('room-players-dialog').close();
    if (armedPowerup) {
      if (!target.can_attack) { toast(pick('Ten gracz jest poza zasięgiem.', 'This player is out of range.')); return; }
      if (armedPowerup === 'prank') await act('gadget', { gadget: 'prank', target_id: selectedTarget });
      else await act('attack', { item: armedPowerup, target_id: selectedTarget });
      return;
    }
    if (game.board.nodes[game.me.position || 0].links.includes(target.position)) selectedNode = target.position;
    renderKey = ''; render();
    return;
  }
  const buy = e.target.closest('[data-buy]');
  if (buy && !buy.disabled) { await act('buy', { item: buy.dataset.buy }); return; }
  const close = e.target.closest('[data-close]');
  if (close) { $(close.dataset.close).close(); maybeCrown(); }
  const button = e.target.closest('[data-action]');
  if (button && !button.disabled) { await act(button.dataset.action, { style: button.dataset.style }); return; }
  const gadget = e.target.closest('[data-gadget]');
  if (gadget && !gadget.disabled) {
    if (gadget.dataset.gadget === 'prank') { armedPowerup = armedPowerup === 'prank' ? null : 'prank'; renderKey = ''; render(); return; }
    await act('gadget', { gadget: gadget.dataset.gadget }); return;
  }
  const cosmetic = e.target.closest('[data-cosmetic]');
  if (cosmetic && !cosmetic.disabled) {
    await act(cosmetic.dataset.owned === 'true' ? 'title' : 'cosmetic', { item: cosmetic.dataset.worn === 'true' ? null : cosmetic.dataset.cosmetic }); return;
  }
  const wear = e.target.closest('[data-wear]');
  if (wear && !busy) {
    setBusy(true);
    try { const data = await api('/api/heist/wardrobe', { slot: wear.dataset.slot, item: wear.dataset.worn === 'true' ? null : wear.dataset.wear }); accept(data.state); }
    catch (error) { toast(error.message); } finally { setBusy(false); }
  }
});

$('ranking-season').addEventListener('change', async e => {
  selectedArchive = e.target.value; archiveRows = null; renderRanking();
  const loadId = ++archiveLoad;
  if (selectedArchive === 'live') return;
  const [source, key] = selectedArchive.split(':');
  try {
    const data = await api(source === 'snakes' ? `/api/snakes/seasons/${key}` : `/api/heist/archive/${key}`);
    if (loadId !== archiveLoad) return;
    archiveRows = data.leaderboard; renderRanking();
  } catch (error) { toast(error.message); selectedArchive = 'live'; $('ranking-season').value = 'live'; renderRanking(); }
});

document.addEventListener('change', e => {
  if (e.target.id === 'destination-select') {
    selectedNode = Number(e.target.value);
    renderKey = ''; render();
  }
});

$('rules-open').addEventListener('click', () => $('rules-dialog').showModal());
$('wardrobe-open').addEventListener('click', () => {
  if (!game) return;
  renderWardrobe(); $('wardrobe-dialog').showModal();
});
for (const id of ['rules-dialog', 'wardrobe-dialog']) $(id).addEventListener('close', () => setTimeout(maybeCrown, 0));
$('language').textContent = pick('EN', 'PL');
$('language').addEventListener('click', () => I18N.setLang(pick('en', 'pl')));

$('office-claim').addEventListener('click', async () => {
  if (busy || !game) return;
  setBusy(true);
  try { const data = await api('/api/heist/office-bonus/claim', {}); accept(data.state); toast(pick('+10 coins za obecność w biurze!', '+10 coins for office attendance!')); }
  catch (e) { toast(e.message); } finally { setBusy(false); await refresh(); }
});

$('avatar-file').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file || busy) return;
  setBusy(true);
  try {
    const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
    const side = Math.min(image.width, image.height);
    canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 256, 256);
    image.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .88));
    if (!blob) throw new Error(pick('Nie udało się odczytać zdjęcia.', 'Could not read the photo.'));
    await api('/api/snakes/avatar', blob, true);
    toast(pick('Zdjęcie zaktualizowane.', 'Photo updated.'));
  } catch (error) { toast(error.message); } finally { e.target.value = ''; setBusy(false); await refresh(); }
});

function logout() {
  selectedNode = null; selectedTarget = null; armedPowerup = null; HEIST_BOARD.reset();
  token = null; game = null; lastResult = null; crown = null; renderKey = ''; selectedArchive = 'live'; archiveRows = null; archiveLoad++;
  ['wordle_player_id', 'wordle_token', 'wordle_nickname'].forEach(k => localStorage.removeItem(k));
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  $('game').hidden = true; $('logout').hidden = true;
  $('login-dialog').showModal();
}
$('logout').addEventListener('click', logout);
$('login-dialog').addEventListener('cancel', e => e.preventDefault());
$('login-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (busy) return;
  busy = true;
  const button = e.target.querySelector('button'); button.disabled = true;
  $('login-error').textContent = '';
  try {
    const nick = $('login-nick').value.trim();
    const data = await api('/api/register', { nickname: nick });
    token = data.token;
    localStorage.setItem('wordle_token', token); localStorage.setItem('wordle_player_id', data.player_id); localStorage.setItem('wordle_nickname', nick);
    accept(await api('/api/heist/state'));
  } catch (error) { $('login-error').textContent = error.message; }
  finally { busy = false; button.disabled = false; renderKey = ''; if (game) render(); }
});

I18N.loadContent('heist');
if (token) refresh(); else $('login-dialog').showModal();
setInterval(refresh, 10_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
let mapResizeFrame;
window.addEventListener('resize', () => {
  cancelAnimationFrame(mapResizeFrame);
  mapResizeFrame = requestAnimationFrame(() => { if (game) HEIST_BOARD.render(game, selectedNode, selectedTarget, armedPowerup); });
});

document.addEventListener('keydown', e => { if (e.key === 'Escape' && armedPowerup) { armedPowerup = null; renderKey = ''; if (game) render(); } });
