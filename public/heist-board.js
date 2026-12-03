'use strict';

const HEIST_BOARD = (() => {
  let lastEvent = null;
  let lastMarkup = '';
  const seen = new Set();
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Środek pokoju w procentach sceny rysunku (warstwa efektów leży nad sceną).
  const center = node => HEIST_OFFICE.center(node.id);
  function describe(e) {
    const a = e.source_name || pick('Ktoś', 'Someone'), b = e.target_name || pick('gracza', 'a player');
    return ({
      // Nicków nie odmieniamy („zbija Ewa" brzmiało jak błąd), więc strzałka mówi, kto komu.
      bump: () => pick(`💥 ${a} → ${b}: zbicie do Lobby! +10 pkt, przejęte ${e.amount} ${e.detail === 'loot' ? 'łupu' : 'coins'}.`, `💥 ${a} → ${b}: bumped back to Lobby! +10 pts, ${e.amount} ${e.detail === 'loot' ? 'loot' : 'coins'} taken.`),
      cast_freeze: () => pick(`❄️ ${a} rzuca mróz. Cel dowie się przy swoim ruchu.`, `❄️ ${a} casts Freeze. The target finds out on their move.`),
      cast_curse: () => pick(`💀 ${a} rzuca klątwę. Kto ją odpali?`, `💀 ${a} casts a curse. Who will trigger it?`),
      freeze_fired: () => pick(`❄️ ${b} zamarza! Jedno wejście bez łupu.`, `❄️ ${b} freezes! One entry lost without loot.`),
      curse_fired: () => pick(`🌀 ${b} odpala klątwę: ${curseName(e.detail)}.`, `🌀 ${b} triggers a curse: ${curseName(e.detail)}.`),
      shield_block: () => pick(`🛡️ ${a} → ${b}: tarcza odbija atak!`, `🛡️ ${a} → ${b}: the shield blocks the attack!`),
      gift: () => pick(`🎁 ${a} zgarnia prezent od Mikołaja: +${e.amount} pkt!`, `🎁 ${a} grabs Santa’s gift: +${e.amount} pts!`),
      bank: () => pick(`💰 ${a} zabezpiecza ${e.amount} łupu.`, `💰 ${a} secures ${e.amount} loot.`),
      caught: () => pick(`🚨 Alarm! ${a} wraca do Lobby.`, `🚨 Alarm! ${a} returns to Lobby.`),
      start: () => pick(`${a} dołącza do skoku.`, `${a} joins the heist.`),
      move: () => pick(`${a} zmienia pokój.`, `${a} moves to another room.`),
      egg: () => pick(`✨ ${a} znajduje niespodziankę w biurze: +${e.amount} pkt.`, `✨ ${a} finds a surprise in the office: +${e.amount} pts.`),
    })[e.kind]?.() || '';
  }
  function curseName(kind) {
    return ({ alarm: pick('Głośny alarm', 'Loud alarm'), half_loot: pick('Dziurawa torba', 'Leaky bag'), backtrack: pick('Wsteczny bieg', 'Reverse gear'), pickpocket: pick('Kieszonkowiec', 'Pickpocket') })[kind] || pick('klątwa', 'curse');
  }
  // Mapa to rysunek biura (public/heist-office.js), a decyzja o wejściu siedzi w karcie
  // wybranego pokoju pod nią: na rysunku przyciski byłyby za małe, zwłaszcza na telefonie.
  function render(g, selected, target, armed = null) {
    const root = document.getElementById('office-board');
    if (!root || !g.board) return;
    if (!root.querySelector('.o-map')) {
      root.classList.add('office-3d');
      root.innerHTML = '<div class="o-map-host"></div><div class="o-card" id="office-room-card"></div>';
      HEIST_OFFICE.mount(root.querySelector('.o-map-host'), { roomName: id => pick(g.board.nodes[id].name, g.board.nodes[id].name_en) });
      lastMarkup = '';
    }
    const current = g.board.nodes[g.me.position || 0];
    // Kogo zbije wejście do pełnego pokoju: wybrany pionek albo, bez wyboru, najbogatsza
    // torba — tak samo jak rozstrzyga serwer, żeby karta nie obiecywała innej ofiary.
    const victimIn = id => {
      const rivals = g.board.players.filter(p => p.position === id && p.can_bump);
      return rivals.find(p => p.player_id === target) || [...rivals].sort((a, b) => b.loot - a.loot)[0] || null;
    };
    const sel = g.board.nodes[selected] || current;
    const selReach = current.links.includes(sel.id);
    const selFull = !sel.safe && g.board.players.filter(p => p.position === sel.id && !p.is_me).length >= sel.capacity;
    const selVictim = selReach && selFull ? victimIn(sel.id) : null;
    HEIST_OFFICE.update({ nodes: g.board.nodes, players: g.board.players, selected: sel.id, armed, target,
      victim: selVictim && selVictim.player_id, routes: g.open, gift: g.gift,
      eggsFound: g.me.eggs || [], eggTotal: (g.eggs && g.eggs.total) || 3 });
    root.classList.toggle('attack-armed', !!armed);
    const signature = JSON.stringify([g.server_date, g.board.week, g.board.version, g.board.size, g.me.revision, g.board.players, g.me.position, g.run && g.run.room, g.open, g.daily.used, busy, g.gift && g.gift.status, g.gift && g.gift.room, sel.id, target, armed]);
    if (signature !== lastMarkup) {
      lastMarkup = signature;
      root.querySelector('#office-room-card').innerHTML = roomCard(g, sel, current, target, armed, selVictim);
    }
    const events = [...g.board.events].sort((a, b) => a.id - b.id);
    if (lastEvent === null) {
      lastEvent = events.at(-1)?.id || 0;
      const recent = [...events].reverse().find(e => !['move', 'start'].includes(e.kind));
      if (recent) document.getElementById('board-commentary').textContent = describe(recent);
    } else {
      for (const e of events.filter(e => e.id > lastEvent)) { animate(e, g); lastEvent = Math.max(lastEvent, e.id); }
    }
    document.getElementById('board-crew-count').textContent = pick(`${g.board.players.length} osób na mapie`, `${g.board.players.length} people on the map`);
  }
  const FLOOR_NAME = { '-1': ['piwnica', 'basement'], 0: ['parter', 'ground floor'], 1: ['piętro', 'first floor'] };
  function roomCard(g, n, current, target, armed, victim) {
    const players = g.board.players.filter(p => p.position === n.id);
    const mine = n.id === current.id, reachable = current.links.includes(n.id);
    const full = !n.safe && players.filter(p => !p.is_me).length >= n.capacity;
    const giftHere = g.gift && g.gift.status === 'dropped' && g.gift.room === n.id;
    const canChoose = !armed && g.run && g.open && reachable && n.can_enter && !n.locked;
    const nextEntry = (g.run ? g.run.room : 0) + 1;
    const pctClass = risk => risk >= 25 ? 'high' : risk >= 10 ? 'medium' : 'low';
    // Stan pokoju pokazujemy tylko wtedy, gdy coś znaczy.
    const roomState = mine ? pick('Jesteś tutaj', 'You are here')
      : armed ? reachable ? pick('W zasięgu ataku', 'In attack range') : pick('Poza zasięgiem', 'Out of range')
      : reachable && n.locked ? pick(`Wejście dopiero jako ${n.min_entry}., 4. albo 5. (to byłoby ${nextEntry}.)`, `Only as entry ${n.min_entry}, 4 or 5 (this would be entry ${nextEntry})`)
      : reachable && !n.can_enter ? pick('Pełny · gracze chronieni', 'Full · players protected')
      : victim ? pick(`Pełny · zbijesz: ${victim.nickname}`, `Full · you bump: ${victim.nickname}`)
      : !reachable ? pick(`Nie ma przejścia z: ${current.name}`, `No way through from: ${current.name_en}`)
      : n.safe ? pick('Bezpieczna poczekalnia', 'Safe waiting room')
      : full ? pick('Pełny pokój', 'Full room')
      : !g.run && g.open && g.daily.used < g.daily.allowed ? pick('Rozpocznij skok, żeby tu wejść', 'Start a heist to enter')
      : '';
    const [quiet, bold] = n.entry_options;
    const tactics = n.safe
      ? (canChoose
        ? `<button class="room-go go-lobby" data-enter="${n.id}" data-style="careful" ${busy ? 'disabled' : ''}><span>🏁 ${pick('Wróć do Lobby i zakończ skok', 'Return to Lobby and end the heist')}</span><small>${pick('0% ryzyka · łup bezpieczny · pionek poza zasięgiem zbić', '0% risk · loot secured · pawn safe from bumps')}</small></button>`
        : `<span class="room-note">${pick('Bez łupu i bez ryzyka. Tu nikt Cię nie zbije.', 'No loot, no risk. Nobody can bump you here.')}</span>`)
      : canChoose
        ? [quiet, bold].map(o => `<button class="room-go go-${o.style}" data-enter="${n.id}" data-style="${o.style}" ${busy ? 'disabled' : ''}><span>${o.style === 'careful' ? pick('🤫 Po cichu', '🤫 Quiet') : pick('🔥 Na całość', '🔥 Go big')}</span><small><b>+${o.min}–${o.max}</b> ${pick('łupu', 'loot')} · <b class="risk-${pctClass(o.risk)}">${o.risk}%</b> ${pick('wpadki', 'caught')}</small></button>`).join('')
        : [quiet, bold].map(o => `<span class="room-odds"><em>${o.style === 'careful' ? pick('Po cichu', 'Quiet') : pick('Na całość', 'Go big')}</em> <b>${o.min}–${o.max}</b> · <b class="risk-${pctClass(o.risk)}">${o.risk}%</b></span>`).join('');
    // Szybki wybór pokoju bez celowania w rysunek (na telefonie pokoje są małe).
    const tabs = g.board.nodes.map(x => {
      const reach = current.links.includes(x.id);
      return `<button class="o-tab${x.id === n.id ? ' is-on' : ''}${x.id === current.id ? ' is-mine' : ''}${reach && !x.locked ? ' is-reach' : ''}${reach && x.locked ? ' is-locked' : ''}" data-destination="${x.id}" aria-pressed="${x.id === n.id}">${x.icon} ${esc(pick(x.name, x.name_en))}</button>`;
    }).join('');
    const ordered = [...players].sort((a, b) => Number(b.is_me) - Number(a.is_me) || b.loot - a.loot);
    const crew = ordered.length ? ordered.map(p => `<button class="o-person${p.is_me ? ' is-me' : ''}${target === p.player_id ? ' is-target' : ''}${armed && p.can_attack ? ' attack-target' : ''}" data-map-player="${p.player_id}" ${p.is_me || (armed && !p.can_attack) ? 'disabled' : ''}>${slPawnHtml(p, { noTip: true })}<span>${esc(p.nickname)}</span>${p.loot ? `<b>${p.loot}</b>` : ''}</button>`).join('')
      : `<span class="room-note">${pick('Pusto.', 'Empty.')}</span>`;
    const floor = FLOOR_NAME[n.floor] || ['', ''];
    return `<div class="o-tabs" role="group" aria-label="${pick('Pokoje', 'Rooms')}">${tabs}</div>
      <section class="o-room${mine ? ' my-room' : ''}${canChoose ? ' can-enter' : ''}${n.locked && reachable ? ' is-locked' : ''}" aria-live="polite">
        <div class="o-room-head"><h3>${n.icon} ${esc(pick(n.name, n.name_en))}</h3><small>${esc(pick(...floor))}</small><b class="room-occupancy" title="${pick('Zajęte miejsca', 'Occupied spots')}">${n.safe ? players.length : `${players.length}<i>/</i>${n.capacity}`}</b>
          ${giftHere ? `<span class="o-room-gift">🎁 +${g.gift.points} ${pick('pkt', 'pts')}</span>` : ''}</div>
        ${roomState ? `<p class="o-room-state">${esc(roomState)}</p>` : ''}
        <div class="o-room-tactics${canChoose ? ' is-actionable' : ''}">${tactics}</div>
        <div class="o-crew">${crew}</div>
      </section>`;
  }
  function animate(e, g, local = false) {
    if (!local && seen.has(e.id)) return;
    if (!local) seen.add(e.id);
    if (seen.size > 200) seen.delete(seen.values().next().value);
    const root = document.getElementById('office-board'), fx = root?.querySelector('.office-fx'), stage = HEIST_OFFICE.stageEl();
    if (!fx) return;
    const text = describe(e);
    if (text) document.getElementById('board-commentary').textContent = text;
    const icons = { gift: '🎁', bump: '💥', cast_freeze: '❄️', freeze_fired: '❄️', cast_curse: '💀', curse_fired: '🌀', shield_block: '🛡️', bank: '💰', caught: '🚨' };
    const icon = icons[e.kind];
    if (!icon) return;
    if (local || (['bump', 'freeze_fired', 'curse_fired', 'shield_block'].includes(e.kind) && [e.source, e.target].includes(g.me.player_id))) spotlight(e, g);
    const targetNode = g.board.nodes[(e.kind === 'bump' ? e.from_node : e.to_node) ?? e.from_node ?? 0];
    const point = center(targetNode), impact = document.createElement('span');
    impact.className = `office-impact effect-${e.kind}`;
    impact.textContent = icon; impact.style.left = `${point.x}%`; impact.style.top = `${point.y}%`;
    fx.appendChild(impact);
    const room = root.querySelector(`[data-office-node="${targetNode.id}"]`);
    room?.classList.add(`room-effect-${e.kind}`);
    if (e.kind !== 'bump' && e.from_node != null && e.to_node != null && e.from_node !== e.to_node && !reduced()) {
      const start = center(g.board.nodes[e.from_node]);
      impact.animate([{ transform: `translate(${(start.x - point.x) * stage.clientWidth / 100}px,${(start.y - point.y) * stage.clientHeight / 100}px) scale(.5)` }, { transform: 'translate(-50%,-50%) scale(1.4)' }], { duration: 250, easing: 'ease-in' });
    }
    setTimeout(() => { impact.remove(); room?.classList.remove(`room-effect-${e.kind}`); }, 850);
  }
  function spotlight(e, g) {
    document.querySelector('.heist-action-flash')?.remove();
    const source = g.board.players.find(p => p.player_id === e.source);
    const target = g.board.players.find(p => p.player_id === e.target);
    const freezing = ['freeze_fired', 'cast_freeze'].includes(e.kind);
    const cursed = ['curse_fired', 'cast_curse'].includes(e.kind);
    const icon = freezing ? '❄️' : cursed ? '💀' : e.kind === 'bump' ? '💥' : '🛡️';
    const title = freezing ? pick('Lód poszedł w ruch!', 'Ice in action!') : cursed ? (e.kind === 'cast_curse' ? pick('Klątwa rzucona!', 'Curse cast!') : pick('Klątwa odpalona!', 'A curse strikes!')) : e.kind === 'bump' ? pick('Zbicie!', 'Bumped!') : pick('Tarcza odbija atak!', 'Shield blocks the attack!');
    const overlay = document.createElement('div');
    overlay.className = `heist-action-flash ${freezing ? 'flash-ice' : cursed ? 'flash-curse' : 'flash-bump'}`;
    overlay.setAttribute('role', 'status');
    overlay.innerHTML = `<div class="flash-actors">${source ? `<span class="flash-source">${slPawnHtml(source, { noTip: true })}</span>` : ''}<span class="flash-icon">${icon}</span>${target ? `<span class="flash-target">${slPawnHtml(target, { noTip: true })}</span>` : ''}</div><strong>${title}</strong><span>${esc(describe(e))}</span>`;
    document.body.appendChild(overlay);
    setTimeout(() => overlay.remove(), 3200);
  }
  function localAttack(result, g) {
    if (result.kind !== 'attack_cast') return;
    const source = g.me.nickname, target = g.board.players.find(p => p.player_id === result.target_id);
    animate({ id: result.event_id, kind: `cast_${result.item}`, source: g.me.player_id, target: result.target_id, source_name: source, target_name: target?.nickname,
      from_node: result.from_node, to_node: result.to_node }, g, true);
    document.getElementById('board-commentary').textContent = pick(`Cel ataku: ${target?.nickname || ''}. Tylko Ty znasz ten wybór.`, `Attack target: ${target?.nickname || ''}. Only you know this choice.`);
  }
  function reset() { lastEvent = null; lastMarkup = ''; seen.clear(); }
  return { render, describe, localAttack, curseName, reset };
})();
