'use strict';

const HEIST_BOARD = (() => {
  let lastEvent = null;
  let lastMarkup = '';
  let lastPosition = null;
  const seen = new Set();
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const center = node => {
    const root = document.getElementById('office-board');
    const room = root?.querySelector(`[data-office-node="${node.id}"]`);
    if (!room) return { x: 50, y: 50 };
    const box = room.getBoundingClientRect(), map = root.getBoundingClientRect();
    return { x: (box.left - map.left + box.width / 2) / map.width * 100,
      y: (box.top - map.top + box.height / 2) / map.height * 100 };
  };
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
    })[e.kind]?.() || '';
  }
  function curseName(kind) {
    return ({ alarm: pick('Głośny alarm', 'Loud alarm'), half_loot: pick('Dziurawa torba', 'Leaky bag'), backtrack: pick('Wsteczny bieg', 'Reverse gear'), pickpocket: pick('Kieszonkowiec', 'Pickpocket') })[kind] || pick('klątwa', 'curse');
  }
  function render(g, selected, target, armed = null) {
    const root = document.getElementById('office-board');
    if (!root || !g.board) return;
    const signature = JSON.stringify([g.server_date, g.board.week, g.board.version, g.board.size, g.me.revision, g.board.players, g.me.position, !!g.run, g.open, g.daily.used, busy, g.gift && g.gift.status, g.gift && g.gift.room, selected, target, armed, matchMedia('(max-width:850px)').matches, matchMedia('(max-width:600px)').matches]);
    if (signature !== lastMarkup) {
      lastPosition = g.me.position;
      lastMarkup = signature;
      const previous = new Map([...root.querySelectorAll('.room-crew [data-map-player]')].map(el => [el.dataset.mapPlayer, el.getBoundingClientRect()]));
      const current = g.board.nodes[g.me.position || 0];
      root.classList.toggle('attack-armed', !!armed);
      root.style.setProperty('--room-count', g.board.nodes.length);
      const lobbyColumns = Math.max(1, Math.min(16, Math.floor((root.clientWidth - 75) / 47)));
      const paths = g.board.nodes.flatMap(n => n.links.filter(id=>id>n.id).map(id=>`<path d="M${n.cx} ${n.cy}L${g.board.nodes[id].cx} ${g.board.nodes[id].cy}"/>`)).join('');
      // Kogo zbije wejście do pełnego pokoju: wybrany pionek albo, bez wyboru, najbogatsza
      // torba — tak samo jak rozstrzyga serwer, żeby karta nie obiecywała innej ofiary.
      const victimIn = id => {
        const rivals = g.board.players.filter(p => p.position === id && p.can_bump);
        return rivals.find(p => p.player_id === target) || [...rivals].sort((a, b) => b.loot - a.loot)[0] || null;
      };
      const pctClass = risk => risk >= 25 ? 'high' : risk >= 10 ? 'medium' : 'low';
      root.innerHTML = `<svg class="tactical-connections" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>` + [...g.board.nodes].reverse().map(n => {
        const players = g.board.players.filter(p => p.position === n.id);
        const mine = n.id === current.id, reachable = current.links.includes(n.id);
        const ordered = [...players].sort((a, b) => Number(b.is_me) - Number(a.is_me)
          || Number(b.player_id === target) - Number(a.player_id === target) || b.loot - a.loot);
        const shown = n.safe ? ordered : ordered.slice(0, n.capacity), slotCount = n.safe ? Math.max(1, shown.length) : n.capacity;
        const full = !n.safe && players.filter(p => !p.is_me).length >= n.capacity;
        const giftHere = g.gift && g.gift.status === 'dropped' && g.gift.room === n.id;
        const victim = reachable && full ? victimIn(n.id) : null;
        const canChoose = !armed && g.run && g.open && reachable && n.can_enter;
        // Stan pokoju pokazujemy tylko wtedy, gdy coś znaczy. „Jest wolne miejsce" na
        // każdej karcie było szumem, który zagłuszał ważne komunikaty.
        const roomState = mine ? pick('Jesteś tutaj', 'You are here')
          : armed ? reachable ? pick('W zasięgu ataku', 'In attack range') : pick('Poza zasięgiem', 'Out of range')
          : reachable && !n.can_enter ? pick('Pełny · gracze chronieni', 'Full · players protected')
          : victim ? pick(`Pełny · zbijesz: ${victim.nickname}`, `Full · you bump: ${victim.nickname}`)
          : n.safe ? pick('Bezpieczna poczekalnia', 'Safe waiting room')
          : full ? pick('Pełny pokój', 'Full room')
          : reachable && !g.run && g.open && g.daily.used < g.daily.max_runs ? pick('Rozpocznij skok, żeby tu wejść', 'Start a heist to enter')
          : '';
        const mobile = matchMedia('(max-width:600px)').matches;
        const columns = Math.min(n.safe ? (mobile ? 3 : lobbyColumns) : (mobile ? 2 : 4), slotCount);
        const direction = n.col > current.col ? '→' : n.col < current.col ? '←' : n.row < current.row ? '↑' : '↓';
        const [quiet, bold] = n.entry_options;
        // Wejście odpala się z karty pokoju: wybór celu i ruch są w jednym miejscu.
        const tactics = n.safe
          ? (canChoose
            ? `<button class="room-go go-lobby" data-enter="${n.id}" data-style="careful" ${busy ? 'disabled' : ''}><span>🏁 ${pick('Wróć do Lobby i zakończ skok', 'Return to Lobby and end the heist')}</span><small>${pick('0% ryzyka · łup bezpieczny · pionek poza zasięgiem zbić', '0% risk · loot secured · pawn safe from bumps')}</small></button>`
            : `<span class="room-note">${pick('Bez łupu i bez ryzyka. Tu nikt Cię nie zbije.', 'No loot, no risk. Nobody can bump you here.')}</span>`)
          : canChoose
            ? [quiet, bold].map(o => `<button class="room-go go-${o.style}" data-enter="${n.id}" data-style="${o.style}" ${busy ? 'disabled' : ''}><span>${o.style === 'careful' ? pick('🤫 Po cichu', '🤫 Quiet') : pick('🔥 Na całość', '🔥 Go big')}</span><small><b>+${o.min}–${o.max}</b> ${pick('łupu', 'loot')} · <b class="risk-${pctClass(o.risk)}">${o.risk}%</b> ${pick('wpadki', 'caught')}</small></button>`).join('')
            : [quiet, bold].map(o => `<span class="room-odds"><em>${o.style === 'careful' ? pick('Po cichu', 'Quiet') : pick('Na całość', 'Go big')}</em> <b>${o.min}–${o.max}</b> · <b class="risk-${pctClass(o.risk)}">${o.risk}%</b></span>`).join('');
        return `<div class="winter-floor" style="grid-column:${n.col + 1};grid-row:${n.row + 1};--slot-columns:${columns};--extra-rows:${Math.max(0, Math.ceil(slotCount / columns) - 1)}">
          <section class="office-room winter-room room-${n.level}${mine ? ' my-room' : ''}${selected === n.id ? ' selected-room' : ''}${reachable ? ' reachable' : ''}${canChoose ? ' can-enter' : ''}${full ? ' full-room' : ''}${n.safe ? ' safe-room' : ''}${armed && reachable ? ' attack-room' : ''}${giftHere ? ' has-gift' : ''}" data-office-node="${n.id}" aria-label="${esc(pick(n.name, n.name_en))}">
            ${HEIST_WINTER.scene(n.winterTheme ?? n.level)}
            <button class="office-door" data-destination="${n.id}" ${reachable && !armed ? '' : 'disabled'} aria-pressed="${selected === n.id}" title="${esc(pick(n.name, n.name_en))}"><span>${reachable && !mine ? `<i class="route-arrow" aria-hidden="true">${direction}</i>` : ''}${esc(pick(n.name, n.name_en))}</span>${roomState ? `<small>${esc(roomState)}</small>` : ''}<b class="room-occupancy" title="${pick('Zajęte miejsca', 'Occupied spots')}">${n.safe ? players.length : `${players.length}<i>/</i>${n.capacity}`}</b></button>
            <div class="room-tactics${canChoose ? ' is-actionable' : ''}">${tactics}</div>
            ${giftHere ? `<div class="room-gift" title="${pick('Prezent od Mikołaja: pierwsza osoba, która tu wejdzie bez wpadki, dostaje punkty.', 'Santa’s gift: the first person to enter without getting caught gets the points.')}"><span aria-hidden="true">🎁</span><b>+${g.gift.points} ${pick('pkt', 'pts')}</b></div>` : ''}
            <div class="room-crew">${shown.map(p => `<button class="map-player${p.is_me ? ' is-me' : ''}${target === p.player_id ? ' is-target' : ''}${victim && victim.player_id === p.player_id && !armed ? ' is-victim' : ''}${armed && p.can_attack ? ' attack-target' : ''}${armed && !p.can_attack ? ' out-of-range' : ''}" data-map-player="${p.player_id}" ${p.is_me || (armed && !p.can_attack) ? 'disabled' : ''} title="${esc(p.nickname)} · ${p.loot} ${pick('łupu w torbie', 'loot in bag')}" aria-label="${esc(armed ? pick('Rzuć na', 'Cast on') : pick('Wybierz gracza', 'Select player'))} ${esc(p.nickname)}">${slPawnHtml(p, { noTip: true })}<span class="map-player-name">${esc(p.nickname)}</span>${p.loot ? `<span class="map-bag">${p.loot}</span>` : ''}${p.is_me ? `<span class="pawn-you">${pick('TY', 'YOU')}</span>` : ''}</button>`).join('')}${!n.safe ? Array.from({ length: Math.max(0, n.capacity - shown.length) }, () => `<span class="room-vacancy" aria-label="${pick('Wolne miejsce w pokoju', 'Free spot in')} ${esc(pick(n.name, n.name_en))}"><small>${pick('wolne', 'free')}</small></span>`).join('') : ''}${players.length > shown.length ? `<button class="crew-overflow" data-room-players="${n.id}" aria-label="${esc(pick('Wszyscy gracze w pokoju', 'All players in room'))} ${esc(pick(n.name, n.name_en))}">+${players.length - shown.length}</button>` : ''}</div>
          </section>
                </div>`;
      }).join('') + '<div class="office-fx" aria-hidden="true"></div>';
      if (!reduced()) for (const el of root.querySelectorAll('.room-crew [data-map-player]')) {
        const before = previous.get(el.dataset.mapPlayer);
        if (!before) continue;
        const after = el.getBoundingClientRect(), x = before.x - after.x, y = before.y - after.y;
        if (Math.abs(x) + Math.abs(y) > 5) el.animate([{ transform: `translate(${x}px,${y}px)`, zIndex: 8 }, { transform: 'translate(0,0)', zIndex: 8 }], { duration: 320, easing: 'ease-out' });
      }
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
  function animate(e, g, local = false) {
    if (!local && seen.has(e.id)) return;
    if (!local) seen.add(e.id);
    if (seen.size > 200) seen.delete(seen.values().next().value);
    const root = document.getElementById('office-board'), fx = root?.querySelector('.office-fx');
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
      impact.animate([{ transform: `translate(${(start.x - point.x) * root.clientWidth / 100}px,${(start.y - point.y) * root.clientHeight / 100}px) scale(.5)` }, { transform: 'translate(-50%,-50%) scale(1.4)' }], { duration: 250, easing: 'ease-in' });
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
  function reset() { lastEvent = null; lastMarkup = ''; lastPosition = null; seen.clear(); }
  return { render, describe, localAttack, curseName, reset };
})();
