'use strict';

const $ = id => document.getElementById(id);
const pick = (pl, en) => I18N.pick(pl, en);
function esc(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
const fmt = n => Number(n || 0).toLocaleString(pick('pl-PL', 'en-GB'));
const medal = { 1: '🥇', 2: '🥈', 3: '🥉' };
let token = localStorage.getItem('wordle_token');
let game = null, busy = false, requestSequence = 0, lastResult = null, crown = null, toastTimer;
let selectedArchive = 'live', archiveRows = null, renderKey = '', archiveLoad = 0;
let selectedNode = null, selectedTarget = null, armedPowerup = null, selectedFrom = null;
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
  // Jak w wężach: 3,5 s, a długi komunikat (np. wpadka z dwiema liczbami) dłużej.
  toastTimer = setTimeout(() => { $('heist-toast').hidden = true; }, Math.max(3500, String(message).length * 60));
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
  $('my-runs').textContent = `${g.daily.used}/${g.daily.allowed}`;
  $('operation-date').textContent = `${pick('OPERACJA', 'OPERATION')} ${dateText(`${g.server_date}T12:00:00Z`).toUpperCase()} / ${pick('BIURO', 'OFFICE')}`;
  $('office-hours').textContent = g.open ? pick('GRA OTWARTA', 'OPEN FOR HEISTS') : `${pick('GRA ZAMKNIĘTA', 'HEISTS CLOSED')} · ${hours.start}:00–${hours.end}:00`;
  $('office-hours').classList.toggle('closed', !g.open);
  $('bag-amount').textContent = fmt(run ? run.loot : 0);
  const neighbors = g.board.nodes[g.me.position || 0].links;
  // Domyślny wybór nigdy nie jest Lobby: wejście tam kończy skok, a gracz łatwo
  // kliknąłby „wyjście" myśląc, że idzie dalej.
  // Wybrać można każdy pokój (karta pokazuje wtedy, co w nim jest), ale po ruchu wybór
  // wraca do najlepszego sąsiada — inaczej karta pokazywałaby pokój, w którym już stoisz.
  if (selectedFrom !== (g.me.position || 0) || !g.board.nodes[selectedNode]) {
    selectedFrom = g.me.position || 0;
    const open = neighbors.filter(id => id !== 0 && g.board.nodes[id].can_enter && !g.board.nodes[id].locked);
    selectedNode = open.find(id => g.board.players.some(p => p.position === id && p.can_bump)) ?? open[0] ?? neighbors.find(id => id !== 0) ?? neighbors[0];
  }
  if (!g.targets.some(p => p.player_id === selectedTarget)) selectedTarget = null;
  const steps = run?.steps || g.daily.runs.at(-1)?.steps || [];
  $('route').innerHTML = Array.from({ length: 5 }, (_, i) => {
    const step = steps.find(s => s.step === i + 1), current = run && i === run.room;
    const icon = !step ? '🚪' : step.kind === 'frozen' ? '❄️' : step.kind === 'curse_backtrack' ? '🌀' : step.kind === 'caught' ? '🚨' : '✓';
    return `<div class="route-stop${step ? ' complete' : ''}${current ? ' current' : ''}" ${current ? 'aria-current="step"' : ''}><span aria-hidden="true">${icon}</span><b>${step ? esc(pick(g.board.nodes[step.node].name, g.board.nodes[step.node].name_en)) : `${i + 1}/5`}</b>${step?.amount ? `<small>+${step.amount}</small>` : ''}</div>`;
  }).join('');
  HEIST_BOARD.render(g, selectedNode, selectedTarget, armedPowerup);
  const nextKey = JSON.stringify([g.me.revision, g.server_date, g.open, g.daily.gadget, run && run.prank, selectedNode, selectedTarget, armedPowerup,
    g.board.players.map(p => [p.player_id, p.position, p.loot, p.can_bump, p.can_attack]), lastResult,
    g.me.coins, g.shop, g.gift, g.wordle && g.wordle.status, g.office_bonus && g.office_bonus.available, g.daily.used]);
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
    : !g.open ? pick('Bonus dostępny w godzinach gry', 'Bonus available during playing hours')
    : ob && ob.available ? pick('Jesteś w biurze. Odbierz 10 coins!', 'You’re in the office. Claim 10 coins!')
    : pick('10 coins odbierzesz z sieci biura', 'Claim 10 coins from the office network');
  renderMobileBar();
  renderGift();
  if ($('wardrobe-dialog').open) renderWardrobe();
}

// Prezent od Mikołaja: baner nad mapą i jednorazowe okienko, gdy spadnie. Przed zrzutem
// serwer nie zdradza ani pokoju, ani godziny, więc baner mówi tylko o oknie 9–15.
function renderGift() {
  const g = game, gift = g.gift || { status: 'none' }, banner = $('gift-banner');
  const roomName = gift.room != null && g.board.nodes[gift.room] ? pick(g.board.nodes[gift.room].name, g.board.nodes[gift.room].name_en) : '';
  const html = gift.status === 'pending'
    ? pick(`🎁 Dziś między ${gift.window.from} a ${gift.window.to} Mikołaj zostawi w biurze prezent. Pierwsza osoba, która wejdzie do tego pokoju bez wpadki, dostaje dodatkowe pkt.`,
      `🎁 Today between ${gift.window.from} and ${gift.window.to} Santa will drop a gift somewhere in the office. The first person to enter that room without getting caught gets bonus pts.`)
    : gift.status === 'dropped'
      ? pick(`🎁 Prezent czeka w pokoju: <strong>${esc(roomName)}</strong>! <b>+${gift.points} pkt</b> dla pierwszej osoby, która tam wejdzie bez wpadki.`,
        `🎁 A gift is waiting in: <strong>${esc(roomName)}</strong>! <b>+${gift.points} pts</b> for the first person to get in without being caught.`)
      : gift.status === 'claimed'
        ? (gift.claimed_by === g.me.player_id
          ? pick(`🎁 Dzisiejszy prezent jest Twój: <b>+${gift.points} pkt</b>. Jutro Mikołaj przyjdzie znowu.`, `🎁 Today’s gift is yours: <b>+${gift.points} pts</b>. Santa comes back tomorrow.`)
          : pick(`🎁 Dzisiejszy prezent (${esc(roomName)}, +${gift.points} pkt) zgarnia: <strong>${esc(gift.claimed_by_name || '')}</strong>. Jutro kolejny.`, `🎁 Today’s gift (${esc(roomName)}, +${gift.points} pts) went to <strong>${esc(gift.claimed_by_name || '')}</strong>. Another one tomorrow.`))
        : '';
  banner.hidden = !html;
  banner.className = `gift-banner gift-${gift.status}`;
  if (banner.innerHTML !== html) banner.innerHTML = html;
  // Okienko raz na dzień i urządzenie, tylko w godzinach gry (wtedy da się po niego pójść).
  const seenKey = 'heist_gift_flash';
  if (gift.status === 'dropped' && g.open && localStorage.getItem(seenKey) !== g.server_date && !document.querySelector('dialog[open]')) {
    localStorage.setItem(seenKey, g.server_date);
    document.querySelector('.heist-action-flash')?.remove();
    const overlay = document.createElement('div');
    overlay.className = 'heist-action-flash flash-gift';
    overlay.setAttribute('role', 'status');
    overlay.innerHTML = `<div class="flash-actors"><span class="flash-icon">🎁</span></div><strong>${pick('Prezent spadł!', 'A gift has dropped!')}</strong><span>${pick(`Czeka w pokoju: ${esc(roomName)}. +${gift.points} pkt dla pierwszej osoby, która tam wejdzie bez wpadki.`, `It’s waiting in: ${esc(roomName)}. +${gift.points} pts for the first person to get in without being caught.`)}</span>`;
    document.body.appendChild(overlay);
    setTimeout(() => overlay.remove(), 4200);
  }
}

// Na telefonie mapa zajmuje cały ekran, więc start i ucieczka jadą w przyklejonym pasku
// na dole (dawniej pływający „Twój ruch ↓" zasłaniał miejsca w pokojach).
function renderMobileBar() {
  const g = game, r = g.run, bar = $('mobile-actionbar');
  const canStart = !r && g.open && g.daily.used < g.daily.allowed;
  const canBuy = !r && g.open && g.daily.can_buy_extra && g.me.coins >= g.daily.extra_price;
  const button = r ? `<button class="h-button primary" data-action="bank" ${r.room && !busy ? '' : 'disabled'}>${r.room ? pick('Uciekaj z łupem', 'Escape with the loot') : pick('Wybierz pokój na mapie', 'Pick a room on the map')}</button>`
    : canStart ? `<button class="h-button primary" data-action="start" ${busy ? 'disabled' : ''}>${pick('Rozpocznij skok', 'Start a heist')}</button>`
    : canBuy ? `<button class="h-button primary" data-buy-run ${busy ? 'disabled' : ''}>${pick(`Kup skok · ${g.daily.extra_price} coins`, `Buy a heist · ${g.daily.extra_price} coins`)}</button>` : '';
  bar.hidden = !button;
  bar.innerHTML = button ? `<div class="mobile-bag"><small>${pick('W torbie', 'In bag')}</small><strong>${fmt(r ? r.loot : 0)}</strong></div>${button}` : '';
}

// Prowadzenie nowej osoby: trzy kroki, dopóki nie skończy pierwszego skoku. Pamięć
// w localStorage wystarczy — ktoś, kto ma już punkty w tygodniu, i tak go nie zobaczy.
function tutorialActive() {
  const g = game;
  if (localStorage.getItem('heist_tutorial_done')) return false;
  if (g.me.points > 0 || (g.daily.runs || []).some(r => r.status !== 'active')) {
    localStorage.setItem('heist_tutorial_done', '1');
    return false;
  }
  return true;
}

function tutorialSteps(current) {
  const steps = [
    pick('Kliknij <strong>Rozpocznij skok</strong>.', 'Click <strong>Start a heist</strong>.'),
    pick('Kliknij na mapie pokój z zieloną trasą, a w jego karcie pod mapą <strong>🤫 Po cichu</strong> (mniej łupu, mniejsze ryzyko) albo <strong>🔥 Na całość</strong>.', 'Click a room with a green route on the map, then in its card below the map click <strong>🤫 Quiet</strong> (less loot, less risk) or <strong>🔥 Go big</strong>.'),
    pick('Gdy masz dość, kliknij <strong>Uciekaj z łupem</strong>. Łup zamienia się na tyle samo pkt i coins.', 'When you’ve had enough, click <strong>Escape with the loot</strong>. Loot turns into the same amount of pts and coins.'),
  ];
  return `<ol class="tutorial-steps">${steps.map((text, i) => `<li class="${i < current ? 'done' : i === current ? 'current' : ''}">${text}</li>`).join('')}</ol>`;
}

// Czwarty skok za coins: przycisk pokazuje się dopiero po trzech darmowych. Zakup
// i start idą jednym żądaniem, więc brak coins albo limit nic nie pobierają.
function extraRunOffer() {
  const g = game, d = g.daily;
  if (!g.open || !d.can_buy_extra) return '';
  const short = g.me.coins < d.extra_price;
  return `<div class="extra-run"><p>${pick(`Darmowe skoki na dziś wykorzystane. Jeszcze jeden możesz kupić za <strong>${d.extra_price} coins</strong>.`, `Free heists used up for today. You can buy one more for <strong>${d.extra_price} coins</strong>.`)}</p>
    <button class="h-button primary" data-buy-run ${busy || short ? 'disabled' : ''}>${pick(`Kup ${d.max_runs}. skok i zaczynaj`, `Buy heist #${d.max_runs} and go`)}</button>
    ${short ? `<small class="extra-run-short">${pick(`Masz ${fmt(g.me.coins)} coins — brakuje ${fmt(d.extra_price - g.me.coins)}.`, `You have ${fmt(g.me.coins)} coins — ${fmt(d.extra_price - g.me.coins)} short.`)}</small>` : ''}</div>`;
}

function nextHeistText() {
  const g = game, hours = g.hours, weekday = new Date(`${g.server_date}T12:00:00Z`).getUTCDay();
  const monday = !hours.weekends && (weekday === 5 || weekday === 6);
  return monday ? pick(`Następny skok w poniedziałek od ${hours.start}:00.`, `Next heist on Monday from ${hours.start}:00.`)
    : pick(`Następny skok jutro od ${hours.start}:00.`, `Next heist tomorrow from ${hours.start}:00.`);
}

// Po skoku gra się dalej: ataki, psikus, Wordle i biuro. Dawniej zostawał tu tekst
// „Pięć wejść. Wybierz trasę…", choć na dziś nie było już czego wybierać.
function afterHeistIdeas() {
  const g = game, ideas = [];
  const cheapest = Math.min(...g.shop.items.filter(i => i.targeted).map(i => i.price));
  const hasItem = g.shop.items.some(i => i.targeted && i.qty);
  if (g.open && (hasItem || g.me.coins >= cheapest)) ideas.push(pick('❄️ Rzuć mróz albo 💀 klątwę na rywala w pokoju obok (przyciski nad mapą).', '❄️ Cast Freeze or 💀 Curse on a rival in a neighboring room (buttons above the map).'));
  if (g.open && !g.daily.gadget) ideas.push(pick('🃏 Zostaw komuś darmowy fałszywy trop.', '🃏 Leave someone a free false trail.'));
  if (g.wordle && ['todo', 'playing'].includes(g.wordle.status)) ideas.push(pick('🟩 Rozwiąż <a href="/wordle">Wordle</a>: +10 coins.', '🟩 Solve <a href="/wordle">Wordle</a>: +10 coins.'));
  if (g.office_bonus && g.office_bonus.available) ideas.push(pick('☕ Odbierz 10 coins od Prezesa za biuro.', '☕ Claim 10 coins from the CEO for coming to the office.'));
  return ideas.length ? `<p class="after-title">${pick('Co jeszcze możesz dziś zrobić:', 'What else you can do today:')}</p><ul class="after-ideas">${ideas.map(i => `<li>${i}</li>`).join('')}</ul>` : '';
}

function renderDecision() {
  const g = game, r = g.run, used = g.daily.used, tutorial = tutorialActive();
  const count = `<span class="runs-count">${pick('Skoki dziś', 'Heists today')}: ${used}/${g.daily.allowed}</span>`;
  if (!r) {
    const canStart = g.open && used < g.daily.allowed;
    const latest = lastResult && ['bank', 'caught', 'smoke_escape', 'jackpot'].includes(lastResult.kind) ? lastResult : null;
    const lastRun = g.daily.runs[g.daily.runs.length - 1];
    const amount = latest ? latest.amount : lastRun && lastRun.banked;
    const caught = latest ? latest.kind === 'caught' : lastRun && lastRun.status === 'caught';
    const summary = `${amount > 0 ? `<p class="prompt"><strong class="result-amount">+${fmt(amount)}</strong> ${pick('pkt i tyle samo coins zabezpieczone.', 'pts and the same amount of coins secured.')}</p>` : ''}
        ${caught ? `<p>${pick('Zostaje Ci część torby. Następnym razem możesz uciec wcześniej.', 'You keep part of your bag. Next time you can escape earlier.')}</p>` : ''}`;
    if (!canStart && used >= g.daily.allowed) {
      const offer = extraRunOffer();
      $('decision').innerHTML = `<div class="decision-top"><h2>${caught ? pick('Alarm! Skok skończony.', 'Alarm! Heist over.') : offer ? pick('Darmowe skoki zaliczone.', 'Free heists done.') : pick('Dzisiejsze skoki zaliczone.', 'Today’s heists are done.')}</h2>${count}</div>
        ${summary}
        ${offer}
        ${afterHeistIdeas()}
        ${offer ? '' : `<p class="security-note">${nextHeistText()}</p>`}`;
      return;
    }
    const headline = !g.open ? pick('Biuro jest zamknięte.', 'The office is closed.')
      : g.week.closed_at ? pick('Tydzień zamknięty.', 'Week closed.')
      : tutorial ? pick('Pierwszy skok? To proste.', 'First heist? It’s easy.')
      : caught && used ? pick('Alarm! Spróbujesz jeszcze raz?', 'Alarm! Try again?')
      : used ? pick('Idziesz na kolejny skok?', 'Up for another heist?')
      : pick('Gotowy na mały skok?', 'Ready for a little heist?');
    $('decision').innerHTML = `<div class="decision-top"><h2>${headline}</h2>${count}</div>
      ${used && g.open ? summary : ''}
      ${tutorial && g.open ? tutorialSteps(0) : `<p class="prompt">${!g.open ? pick(`Gramy ${g.hours.weekends ? 'codziennie' : 'pon–pt'}, ${g.hours.start}:00–${g.hours.end}:00 (czas Warszawy).`, `Play ${g.hours.weekends ? 'every day' : 'Mon–Fri'}, ${g.hours.start}:00–${g.hours.end}:00 (Warsaw time).`) : pick('Do 5 wejść. Im dalej od Lobby, tym większy łup i większe ryzyko.', 'Up to 5 entries. The further from Lobby, the bigger the loot and the risk.')}</p>`}
      <div class="start-row"><button class="h-button primary" data-action="start" ${canStart && !busy ? '' : 'disabled'}>${!g.open ? pick('Wracamy w godzinach gry', 'Back during playing hours') : pick('Rozpocznij skok', 'Start a heist')}</button><span class="security-note">${pick('Warunki dnia:', 'Today’s security:')} ${conditionText(g.plan.condition)}</span></div>`;
    return;
  }
  const room = g.board.nodes[selectedNode];
  const victim = room && !room.safe ? (g.board.players.filter(p => p.position === selectedNode && p.can_bump).find(p => p.player_id === selectedTarget)
    || g.board.players.filter(p => p.position === selectedNode && p.can_bump).sort((a, b) => b.loot - a.loot)[0]) : null;
  const rivals = room ? g.board.players.filter(p => p.position === selectedNode && p.can_bump).length : 0;
  const hint = tutorial ? tutorialSteps(r.room ? 2 : 1)
    : `<p>${r.room ? pick('Idziesz dalej czy uciekasz? Kolejny pokój wybierasz na mapie, a wejście klikasz w jego karcie pod mapą.', 'Keep going or escape? Pick the next room on the map and click the entry in its card below the map.') : pick('Wybierz pierwszy pokój na mapie i kliknij <strong>Po cichu</strong> albo <strong>Na całość</strong> w jego karcie pod mapą.', 'Pick your first room on the map and click <strong>Quiet</strong> or <strong>Go big</strong> in its card below the map.')}</p>`;
  $('decision').innerHTML = `<div class="decision-top"><div><p class="eyebrow">${pick('SKOK W TOKU', 'HEIST IN PROGRESS')} · ${pick('wejście', 'entry')} ${Math.min(5, r.room + 1)}/5</p><h2 class="bag-headline">${pick('W torbie', 'In your bag')}: <strong>${fmt(r.loot)}</strong> <small>${pick('łupu', 'loot')}</small></h2></div>${count}</div>
    ${hint}
    ${r.prank || r.scan || r.insured ? `<div class="run-flags">${[r.prank ? pick('🃏 Fałszywy trop: +8% ryzyka przy następnym wejściu', '🃏 False trail: +8% risk on your next entry') : '', r.scan ? pick('📡 Skaner: −15% ryzyka przy następnym wejściu', '📡 Scanner: −15% risk on your next entry') : '', r.insured ? pick('💨 Dym: przy wpadce zostaje 60% torby', '💨 Smoke: keep 60% of your bag if caught') : ''].filter(Boolean).join('<br>')}</div>` : ''}
    ${victim ? `<div class="collision-preview">💥 ${pick(`${esc(room.name)}: pełny pokój. Zbijesz: <strong>${esc(victim.nickname)}</strong> (+10 pkt i ${victim.loot ? 'do 20 łupu z torby' : 'do 10 coins'}).`, `${esc(room.name_en)}: full room. You bump: <strong>${esc(victim.nickname)}</strong> (+10 pts and ${victim.loot ? 'up to 20 of their loot' : 'up to 10 coins'}).`)}${rivals > 1 ? ` ${pick('Kliknij inny pionek w tym pokoju, żeby zmienić cel.', 'Click another pawn in that room to change the target.')}` : ''}</div>` : ''}
    <button class="h-button primary escape-button" data-action="bank" ${r.room && !busy ? '' : 'disabled'}><span class="choice-label">${pick('Uciekaj z łupem', 'Escape with the loot')}</span><small>${r.room ? pick(`+${fmt(r.loot)} pkt i +${fmt(r.loot)} coins · pionek zostaje w pokoju`, `+${fmt(r.loot)} pts and +${fmt(r.loot)} coins · pawn stays in the room`) : pick('Najpierw wejdź do pierwszego pokoju', 'Enter your first room first')}</small></button>`;
}

function conditionText(condition) { return ({ sleepy: pick('ochrona przysypia', 'sleepy guards'), normal: pick('zwykły dzień w biurze', 'a normal office day'), alert: pick('wzmożona ochrona', 'guards on alert') })[condition]; }

function renderGadgets() {
  const g = game, used = g.daily.gadget, active = !!g.run, neighbors = g.board.players.some(p => p.can_attack);
  const gadgets = [
    ['scanner', '📡', pick('Skaner', 'Scanner'), pick('Następne wejście: −15% ryzyka.', 'Next entry: −15% risk.')],
    ['smoke', '💨', pick('Zasłona dymna', 'Smoke screen'), pick('Przy wpadce zostaje 60% torby zamiast 25%.', 'Keep 60% of your bag instead of 25% if caught.')],
    ['prank', '🃏', pick('Fałszywy trop', 'False trail'), pick('Rywal w pokoju obok: +8% ryzyka przy jego wejściu.', 'A rival next door: +8% risk on their entry.')],
  ];
  // Wyszarzony przycisk zawsze mówi, DLACZEGO nie działa — zamiast opisu pokazuje powód.
  const reason = id => used === id ? pick('Wykorzystany dzisiaj', 'Used today')
    : used ? pick('Dziś masz już inny gadżet', 'You picked another gadget today')
    : !g.open ? pick('Gra jest zamknięta', 'The game is closed')
    : id !== 'prank' && !active ? pick('Użyjesz w trakcie skoku', 'Use it during a heist')
    : id === 'prank' && !neighbors ? pick('Nikogo nie ma w pokoju obok', 'Nobody in a neighboring room')
    : '';
  $('gadgets').innerHTML = gadgets.map(([id, icon, name, desc]) => {
    const why = reason(id);
    return `<button class="gadget${used === id ? ' used' : ''}${armedPowerup === id ? ' armed' : ''}" data-gadget="${id}" ${busy || why ? 'disabled' : ''} title="${esc(why || desc)}"><span class="gadget-icon" aria-hidden="true">${icon}</span><strong>${name}</strong><small>${why || desc}</small></button>`;
  }).join('');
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
  const why = item => !g.open ? pick('gra zamknięta', 'game closed')
    : !item.targeted && g.shop.shield ? pick('już aktywna', 'already active')
    : !item.qty && g.me.coins < item.price ? pick(`brakuje ${item.price - g.me.coins} coins`, `${item.price - g.me.coins} coins short`)
    : '';
  $('attack-controls').innerHTML = g.shop.items.map(item => {
    const blocked = why(item);
    const tip = item.targeted ? pick(`${item.pl}: kliknij, potem rywala w pokoju obok.`, `${item.en}: click, then a rival in a neighboring room.`) : pick('Tarcza: chroni Cię przed jednym atakiem albo zbiciem.', 'Shield: protects you from one attack or bump.');
    return `<button class="attack-slot${armedPowerup === item.id ? ' armed' : ''}${blocked ? ' is-blocked' : ''}" ${item.targeted ? `data-arm="${item.id}" aria-pressed="${armedPowerup === item.id}"` : 'data-quick-shield'} ${busy || blocked ? 'disabled' : ''} title="${esc(blocked ? `${pick(item.pl, item.en)}: ${blocked}` : tip)}"><span>${item.icon}</span><strong>${esc(pick(item.pl, item.en))}</strong><small>${blocked || (item.qty ? `×${item.qty}` : `${item.price} coins`)}</small></button>`;
  }).join('') + (armedPowerup ? `<button class="cancel-attack" data-cancel-attack>${pick('Anuluj (Esc)', 'Cancel (Esc)')}</button>` : '');
  const cheapest = Math.min(...g.shop.items.filter(i => i.targeted).map(i => i.price));
  const canAttack = g.shop.items.some(i => i.targeted && (i.qty || g.me.coins >= i.price));
  $('attack-hint').textContent = armedPowerup
    ? inRange ? pick('Kliknij podświetlonego rywala w pokoju obok, żeby rzucić atak.', 'Click a highlighted rival in a neighboring room to cast.')
      : pick('Nikogo nie ma w pokoju obok. Anuluj i podejdź bliżej.', 'No rivals next door. Cancel and move closer.')
    : !canAttack ? pick(`Ataki kosztują od ${cheapest} coins. Coins dostajesz za ucieczkę z łupem, Wordle i przyjście do biura.`, `Attacks cost from ${cheapest} coins. You earn coins by escaping with loot, Wordle and coming to the office.`)
    : !inRange ? pick('Mróz i klątwa sięgają tylko pokoi obok Ciebie — teraz nikogo tam nie ma.', 'Freeze and Curse only reach neighboring rooms — nobody is there right now.')
    : pick('Wybierz mróz lub klątwę, potem kliknij rywala w pokoju obok.', 'Choose Freeze or Curse, then click a rival in a neighboring room.');
  const descriptions = {
    freeze: pick('Rywal traci jedno z pięciu wejść przy następnym ruchu.', 'The rival loses one of their five entries on their next move.'),
    curse: pick('Losowo: alarm, dziurawa torba, cofnięcie albo kieszonkowiec.', 'Random: alarm, leaky bag, backtrack or pickpocket.'),
    shield: pick('Odbija jedno zbicie, mróz albo klątwę.', 'Blocks one bump, freeze or curse.'),
  };
  $('combat-shop').innerHTML = g.shop.items.map(item => {
    const label = item.qty >= 2 ? pick('Masz już 2 — to limit', 'You have 2 — that’s the limit')
      : g.me.coins < item.price ? pick(`Brakuje ${item.price - g.me.coins} coins`, `${item.price - g.me.coins} coins short`)
      : `${pick('Kup na zapas', 'Buy a spare')} · ${item.price} coins`;
    return `<article class="combat-item"><div class="combat-item-head"><span>${item.icon}</span><strong>${esc(pick(item.pl, item.en))}</strong><small>×${item.qty}</small></div><p>${descriptions[item.id]}</p><div class="combat-actions"><button class="h-button secondary" data-buy="${item.id}" ${busy || !g.open || g.me.coins < item.price || item.qty >= 2 ? 'disabled' : ''}>${label}</button></div></article>`;
  }).join('');
}

// Dziennik jak w wężach: jeden skok to jeden blok (start → zbicia i klątwy w trakcie →
// ucieczka albo wpadka), domyślnie zwinięty, z awatarami osób, których dotyczy.
// Skok nie ma klucza tury w bazie, więc blok składamy z kolejności zdarzeń gracza.
const activityOpen = new Set();
const ACTIVITY_END = ['bank', 'auto_bank', 'caught', 'smoke_escape', 'jackpot'];
function activityTime(value) {
  return Date.parse(String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`) || 0;
}
function activityPeople() {
  const people = new Map();
  for (const p of [...game.leaderboard, ...game.board.players]) if (p.player_id != null) people.set(p.player_id, p);
  return people;
}
function miniPawn(id, people, fallbackName) {
  const p = people.get(id) || { player_id: id, nickname: fallbackName || '?' };
  return `<span class="act-mini" title="${esc(p.nickname)}">${slPawnHtml(p, { noTip: true })}</span>`;
}
function renderActivity() {
  const texts = {
    launch: () => pick('Nowa robota! Biurowy Skok otwarty.', 'New job! Office Heist is open.'),
    start: () => pick('rozpoczyna skok.', 'starts a heist.'),
    bank: a => pick(`ucieka z łupem: +${fmt(a)} pkt i coins.`, `escapes with the loot: +${fmt(a)} pts and coins.`),
    auto_bank: a => pick(`kończy dzień z ${fmt(a)} zabezpieczonego łupu.`, `ends the day with ${fmt(a)} loot secured.`),
    caught: a => pick(`wpada! Ratuje ${fmt(a)} łupu.`, `gets caught! Saves ${fmt(a)} loot.`),
    smoke_escape: a => pick(`wpada, ale ratuje w dymie ${fmt(a)} łupu.`, `gets caught but saves ${fmt(a)} loot with smoke.`),
    jackpot: a => pick(`przechodzi całą trasę! +${fmt(a)} pkt.`, `completes the whole route! +${fmt(a)} pts.`),
    gift: a => pick(`zgarnia prezent od Mikołaja: +${fmt(a)} pkt!`, `grabs Santa’s gift: +${fmt(a)} pts!`),
    prank: () => pick('zostawia komuś fałszywy trop.', 'leaves someone a false trail.'),
    wordle: () => pick('rozwiązuje Wordle i dostaje 10 coins.', 'solves Wordle and earns 10 coins.'),
    office: () => pick('odbiera 10 coins za biuro.', 'claims 10 coins for office attendance.'),
    extra_run: a => pick(`kupuje dodatkowy skok za ${fmt(a)} coins.`, `buys an extra heist for ${fmt(a)} coins.`),
    costume: () => pick('kupuje nowy kostium w garderobie.', 'buys a new costume in the wardrobe.'),
    egg: a => pick(`znajduje niespodziankę w biurze: +${fmt(a)} pkt.`, `finds a surprise in the office: +${fmt(a)} pts.`),
    ticket_exchange: amount => pick(`wymienia stare bilety na ${amount} coins.`, `exchanges old tickets for ${amount} coins.`),
    vault: () => pick('Wspólny sejf otwarty! Po 50 coins dla ekipy.', 'Shared vault open! 50 coins for the crew.'),
    week_closed: () => pick('Tydzień zamknięty. Podium czeka na całą ekipę.', 'Week closed. The podium awaits the whole crew.'),
  };
  // Ikona stoi na początku wiersza, przed nickiem — „Ala 💰 ucieka" czytało się źle.
  const icons = { gift: '🎁', start: '🎒', bank: '💰', auto_bank: '💰', caught: '🚨', smoke_escape: '💨', jackpot: '💎', prank: '🃏', wordle: '🟩', office: '☕', vault: '🔐', week_closed: '🏆', launch: '📣', ticket_exchange: '🎟️', extra_run: '🎟️', costume: '🪞', egg: '✨' };
  const me = game.me.player_id, people = activityPeople();
  const entries = [
    ...game.activity.map(a => ({ ...a, key: `a${a.id}`, actor: a.player_id, others: [], html: `${icons[a.kind] ? `${icons[a.kind]} ` : ''}${a.nickname ? `<strong>${esc(a.nickname)}</strong> ` : ''}${esc((texts[a.kind] || (() => ''))(a.amount))}` })),
    // Ruchy, starty i ucieczki z mapy dublują wpisy dziennika, więc zostają tylko interakcje.
    ...game.board.events.filter(e => !['move', 'start', 'bank', 'caught', 'gift', 'egg'].includes(e.kind)).map(e => ({
      ...e, key: `s${e.id}`, social: true, actor: e.kind.endsWith('_fired') ? e.target : e.source,
      others: [e.source, e.target].filter(id => id != null), html: esc(HEIST_BOARD.describe(e)) })),
  // Dziennik ma czas z dokładnością do sekundy, a zdarzenia mapy do milisekundy. W tej
  // samej sekundzie start musi stać przed zbiciem, a ucieczka po nim — inaczej blok
  // skoku zamykał się przed własnym zbiciem.
  ].filter(e => e.html).map(e => ({ ...e, ms: activityTime(e.created_at) + (e.social ? 0 : e.kind === 'start' ? 0 : 999) }))
    .sort((a, b) => a.ms - b.ms || (a.social === b.social ? 0 : a.social ? 1 : -1) || a.id - b.id);
  const blocks = [], openRun = new Map();
  for (const e of entries) {
    const run = e.actor != null ? openRun.get(e.actor) : null;
    if (!e.social && e.kind === 'start') {
      const block = { key: e.key, owner: e.actor, items: [e] };
      blocks.push(block); openRun.set(e.actor, block);
    } else if (run) {
      run.items.push(e);
      if (!e.social && ACTIVITY_END.includes(e.kind)) { run.closed = true; openRun.delete(e.actor); }
    } else blocks.push({ key: e.key, owner: e.actor, items: [e] });
  }
  for (const b of blocks) b.ms = b.items.at(-1).ms;
  const shown = blocks.sort((a, b) => b.ms - a.ms).slice(0, 30);
  const time = ms => `<time datetime="${new Date(ms).toISOString()}">${dateText(new Date(ms).toISOString(), true)}</time>`;
  $('activity').innerHTML = shown.map(b => {
    const mine = b.items.some(e => e.actor === me || e.others.includes(me));
    if (b.items.length === 1) return `<div class="activity-row${mine ? ' is-me' : ''}"><span>${b.items[0].html}</span>${time(b.ms)}</div>`;
    const last = b.items.at(-1), open = activityOpen.has(b.key);
    // Nagłówek mówi, jak skok się skończył; w trakcie — że trwa.
    const owner = b.items[0].nickname ? `<strong>${esc(b.items[0].nickname)}</strong> ` : '';
    const head = b.closed ? last.html : `${owner}${pick('jest na skoku', 'is on a heist')} <em class="act-live">${pick('w trakcie', 'in progress')}</em>`;
    const others = [...new Set(b.items.flatMap(e => e.others))].filter(id => id !== b.owner);
    const extra = b.items.filter(e => e.social).length;
    return `<div class="activity-block${mine ? ' is-me' : ''}${open ? ' is-open' : ''}">
      <button class="activity-row activity-head" data-activity-toggle="${b.key}" aria-expanded="${open}"><span>${head}${extra ? ` <span class="act-count">+${extra} ${pick('akcji', 'actions')}</span>` : ''}</span>${time(b.ms)}${others.length ? `<span class="act-people">${others.map(id => miniPawn(id, people)).join('')}</span>` : ''}</button>
      ${open ? `<div class="activity-sub">${b.items.map(e => `<div class="activity-row">${e.html}${time(e.ms)}</div>`).join('')}</div>` : ''}
    </div>`;
  }).join('') || `<p class="empty-note">${pick('Jeszcze cicho. Pierwszy skok zapisze się tutaj.', 'Quiet so far. The first heist will show up here.')}</p>`;
}

function resultText(result) {
  // Prezent dopisujemy przed zwykłym komunikatem wejścia, żeby nie zginął w toaście.
  if (result.gift) return pick(`🎁 Prezent jest Twój! +${result.gift} pkt. `, `🎁 The gift is yours! +${result.gift} pts. `) + resultBase(result);
  return resultBase(result);
}

function resultBase(result) {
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
  if (result.kind === 'costume') return pick('Nowy kostium jest już założony!', 'Your new costume is equipped!');
  if (result.kind === 'egg') {
    const total = (game && game.eggs && game.eggs.total) || 3, name = HEIST_OFFICE.eggName(result.egg);
    if (!result.points) return pick(`Tę niespodziankę (${name}) masz już w tym tygodniu.`, `You already found this surprise (${name}) this week.`);
    return result.found >= total ? pick(`🎉 Wszystkie niespodzianki znalezione! Ostatnia: ${name}. +${result.points} pkt.`, `🎉 All surprises found! The last one: ${name}. +${result.points} pts.`)
      : pick(`✨ Znalezione: ${name}! +${result.points} pkt (${result.found}/${total} w tym tygodniu).`, `✨ Found: ${name}! +${result.points} pts (${result.found}/${total} this week).`);
  }
  if (result.kind === 'start' && result.bought) return pick(`Dodatkowy skok kupiony (−${result.bought} coins). Powodzenia!`, `Extra heist bought (−${result.bought} coins). Good luck!`);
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
  // Sklep: kostiumy aktywnego sezonu Skoku (serwer filtruje katalog), bez skinów wsparcia
  // i nagród. Podgląd to MÓJ pionek z tym kostiumem w swoim slocie — reszta stroju zostaje.
  const forSale = g.wardrobe.items.filter(item => item.season_active && !item.supporter && !item.award && item.price);
  const slotName = id => I18N.t((g.wardrobe.slots.find(s => s.id === id) || {}).label || '');
  $('wardrobe-shop').innerHTML = forSale.map(item => {
    const preview = slPawnHtml({ ...g.me, is_me: false, costume: { ...g.me.costume, [item.slot]: item.id } }, { noTip: true });
    const short = !item.owned && g.me.coins < item.price;
    const button = item.owned
      ? `<button class="h-button secondary" data-wear="${esc(item.id)}" data-slot="${item.slot}" data-worn="${item.worn}" ${busy ? 'disabled' : ''}>${item.worn ? pick('Zdejmij', 'Unequip') : pick('Załóż', 'Equip')}</button>`
      : `<button class="h-button primary" data-buy-costume="${esc(item.id)}" ${busy || short ? 'disabled' : ''}>${item.price} coins</button>`;
    return `<div class="heist-costume-card${item.owned ? ' is-owned' : ''}"><div class="heist-costume-preview">${preview}</div><span class="slot-name">${esc(slotName(item.slot))}</span><strong>${item.icon} ${esc(I18N.t(item.name))}</strong>${button}${short ? `<small class="short">${pick(`brakuje ${fmt(item.price - g.me.coins)}`, `${fmt(item.price - g.me.coins)} short`)}</small>` : ''}</div>`;
  }).join('') || `<p>${pick('Kolekcja wkrótce.', 'Collection coming soon.')}</p>`;
  $('wardrobe-items').innerHTML = g.wardrobe.slots.map(slot => {
    const items = g.wardrobe.items.filter(item => item.owned && item.slot === slot.id);
    return !items.length ? '' : `<h3 class="wardrobe-slot">${esc(I18N.t(slot.label))}</h3>${items.map(item => `<div class="wardrobe-row"><span>${item.icon} ${esc(I18N.t(item.name))}</span><button class="h-button secondary" data-wear="${esc(item.id)}" data-slot="${slot.id}" data-worn="${item.worn}" ${busy ? 'disabled' : ''}>${item.worn ? pick('Zdejmij', 'Unequip') : pick('Załóż', 'Equip')}</button></div>`).join('')}`;
  }).join('') || `<p>${pick('Dotychczasowe kostiumy pojawią się tutaj. Pierwszy skok możesz zrobić w swoim stylu.', 'Your existing costumes appear here. Your first heist needs no special outfit.')}</p>`;
  $('cosmetic-items').innerHTML = g.cosmetics.map(item => `<div class="wardrobe-row"><span>${item.icon} ${esc(pick(item.pl, item.en))}</span><button class="h-button secondary" ${busy || (!item.owned && g.me.coins < item.price) ? 'disabled' : ''} data-cosmetic="${item.id}" data-owned="${item.owned}" data-worn="${item.worn}">${item.owned ? item.worn ? pick('Zdejmij', 'Unequip') : pick('Załóż', 'Equip') : `${item.price} coins`}</button></div>`).join('');
}

document.addEventListener('click', async e => {
  const toggle = e.target.closest('[data-activity-toggle]');
  if (toggle) {
    const key = toggle.dataset.activityToggle;
    if (activityOpen.has(key)) activityOpen.delete(key); else activityOpen.add(key);
    renderActivity(); return;
  }
  const egg = e.target.closest('[data-egg]');
  if (egg && !busy && game) {
    if (egg.classList.contains('found')) { toast(pick(`Tę niespodziankę (${HEIST_OFFICE.eggName(egg.dataset.egg)}) masz już w tym tygodniu.`, `You already found this surprise (${HEIST_OFFICE.eggName(egg.dataset.egg)}) this week.`)); return; }
    await act('egg', { egg: egg.dataset.egg }); return;
  }
  // Wejście odpala się prosto z karty pokoju pod mapą — wybór celu i ruch w jednym kliknięciu.
  const enter = e.target.closest('[data-enter]');
  if (enter && !enter.disabled && !busy) {
    selectedNode = Number(enter.dataset.enter);
    await act('explore', { style: enter.dataset.style }); return;
  }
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
  const buyRun = e.target.closest('[data-buy-run]');
  if (buyRun && !buyRun.disabled) { await act('start', { buy_extra: true }); return; }
  const buyCostume = e.target.closest('[data-buy-costume]');
  if (buyCostume && !buyCostume.disabled) { await act('costume', { item: buyCostume.dataset.buyCostume }); return; }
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
  selectedNode = null; selectedTarget = null; armedPowerup = null; selectedFrom = null; HEIST_BOARD.reset();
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
  mapResizeFrame = requestAnimationFrame(() => { HEIST_OFFICE.resize(); if (game) HEIST_BOARD.render(game, selectedNode, selectedTarget, armedPowerup); });
});

document.addEventListener('keydown', e => { if (e.key === 'Escape' && armedPowerup) { armedPowerup = null; renderKey = ''; if (game) render(); } });
