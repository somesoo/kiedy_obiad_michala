'use strict';

const { randomInt } = require('node:crypto');
const E = require('./heist-engine');
const { warsawParts, DEFAULT_PLAY_HOURS } = require('./time');

// Osobne tabele zachowują pełny stan węży. Ten sam uchwyt SQLite pozwala zamknąć
// stary sezon i uruchomić nową grę w jednej transakcji, bez przenoszenia kont.
module.exports = function createHeist(deps) {
  const { db, transaction, crowning, costumes, slEnsureState, slMetaGet, slMetaSet,
    slCurrentBoard, slSeasonLabel, slSeasonMoveFloor, slTileOf, seasonal,
    slAvatarUrl, slPlayHours, office, wordle, backups, slEmit = () => {}, gameUrl = '/skok', now = Date.now, random = randomInt } = deps;

  db.exec(`
    CREATE TABLE IF NOT EXISTS snakes.heist_profiles (
      player_id INTEGER PRIMARY KEY, coins INTEGER NOT NULL DEFAULT 0,
      tickets INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0,
      title TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS snakes.heist_weeks (
      week TEXT PRIMARY KEY, closes_at INTEGER NOT NULL, closed_at TEXT,
      goal INTEGER NOT NULL, unlocked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS snakes.heist_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL,
      day TEXT NOT NULL, week TEXT NOT NULL, sequence INTEGER NOT NULL,
      room INTEGER NOT NULL DEFAULT 0, loot INTEGER NOT NULL DEFAULT 0,
      banked INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active',
      scan INTEGER NOT NULL DEFAULT 0, insured INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, finished_at TEXT,
      UNIQUE(player_id, day, sequence)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS snakes.heist_one_active ON heist_runs(player_id) WHERE status = 'active';
    CREATE INDEX IF NOT EXISTS snakes.heist_runs_week ON heist_runs(week, player_id);
    CREATE TABLE IF NOT EXISTS snakes.heist_daily (
      player_id INTEGER NOT NULL, day TEXT NOT NULL, gadget TEXT,
      PRIMARY KEY(player_id, day)
    );
    CREATE TABLE IF NOT EXISTS snakes.heist_steps (
      run_id INTEGER NOT NULL, step INTEGER NOT NULL, kind TEXT NOT NULL,
      node INTEGER NOT NULL, amount INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(run_id, step)
    );
    CREATE TABLE IF NOT EXISTS snakes.heist_pranks (
      id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL,
      source INTEGER NOT NULL, target INTEGER NOT NULL, consumed INTEGER NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX IF NOT EXISTS snakes.heist_one_prank ON heist_pranks(day, target);
    CREATE TABLE IF NOT EXISTS snakes.heist_results (
      week TEXT NOT NULL, player_id INTEGER NOT NULL, nickname TEXT NOT NULL,
      place INTEGER NOT NULL, points INTEGER NOT NULL, runs INTEGER NOT NULL,
      seen INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(week, player_id)
    );
    CREATE TABLE IF NOT EXISTS snakes.heist_vault_rewards (
      week TEXT NOT NULL, player_id INTEGER NOT NULL, PRIMARY KEY(week, player_id)
    );
    CREATE TABLE IF NOT EXISTS snakes.heist_cosmetics (
      player_id INTEGER NOT NULL, item TEXT NOT NULL, PRIMARY KEY(player_id, item)
    );
    CREATE TABLE IF NOT EXISTS snakes.heist_activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER,
      kind TEXT NOT NULL, amount INTEGER NOT NULL DEFAULT 0,
      day TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS snakes.heist_requests (
      player_id INTEGER NOT NULL, request_id TEXT NOT NULL, result TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(player_id, request_id)
    );
    CREATE TABLE IF NOT EXISTS snakes.heist_eggs (
      player_id INTEGER NOT NULL, week TEXT NOT NULL, egg TEXT NOT NULL,
      found_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(player_id, week, egg)
    );
    CREATE TABLE IF NOT EXISTS snakes.heist_notices (
      kind TEXT NOT NULL, key TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(kind, key)
    );
  `);

  // Dokupiony skok liczy się per dzień, obok darmowego gadżetu: nowy dzień = nowy wiersz
  // i limit wraca do trzech darmowych bez osobnego sprzątania.
  if (!db.prepare('PRAGMA snakes.table_info(heist_daily)').all().some(c => c.name === 'extra_runs')) {
    db.exec('ALTER TABLE snakes.heist_daily ADD COLUMN extra_runs INTEGER NOT NULL DEFAULT 0');
  }

  // Krok pamięta cel, styl i pokazane ryzyko. Bez tego wpadka zapisywała się jako „Lobby"
  // (pozycja po odesłaniu na start), a po danych nie dało się sprawdzić losowania.
  const stepColumns = db.prepare('PRAGMA snakes.table_info(heist_steps)').all().map(c => c.name);
  if (!stepColumns.includes('style')) db.exec('ALTER TABLE snakes.heist_steps ADD COLUMN style TEXT');
  if (!stepColumns.includes('risk')) db.exec('ALTER TABLE snakes.heist_steps ADD COLUMN risk INTEGER');

  // Jeden zegar dla rozliczenia i akcji, także w testach przejścia między dniami.
  function dateAt(ms = now()) {
    const p = warsawParts(new Date(ms));
    return `${p.y}-${p.mo}-${p.d}`;
  }
  function profile(playerId) {
    slEnsureState(playerId);
    db.prepare(`INSERT OR IGNORE INTO snakes.heist_profiles (player_id, coins)
      SELECT player_id, 0 FROM sl_state WHERE player_id = ?`).run(playerId);
    return db.prepare('SELECT * FROM snakes.heist_profiles WHERE player_id = ?').get(playerId);
  }
  function log(playerId, kind, amount = 0, day = dateAt()) {
    db.prepare('INSERT INTO snakes.heist_activity (player_id, kind, amount, day) VALUES (?, ?, ?, ?)').run(playerId, kind, amount, day);
  }
  const officeMap = require('./heist-map')({ db, dateAt });
  const social = require('./heist-social')({ db, profile, dateAt, now, random, avatarUrl: slAvatarUrl, costumes, getOffice: () => officeMap.get() });
  const gift = require('./heist-gift')({ db, dateAt, now, random, E, slPlayHours });

  function migrateSocial() {
    if (slMetaGet('heist_social_v1')) return;
    for (const item of db.prepare("SELECT player_id, type, qty FROM sl_inventory WHERE type IN ('freeze', 'curse', 'shield') AND qty > 0").all()) {
      db.prepare('INSERT OR IGNORE INTO snakes.heist_inventory (player_id, kind, qty) VALUES (?, ?, ?)').run(item.player_id, item.type, item.qty);
    }
    slMetaSet('heist_social_v1', new Date(now()).toISOString());
  }

  function convertTickets() {
    if (slMetaGet('heist_coin_bonus_v1')) return;
    for (const p of db.prepare('SELECT player_id, tickets FROM snakes.heist_profiles WHERE tickets > 0').all()) {
      db.prepare('UPDATE snakes.heist_profiles SET coins = coins + ?, tickets = 0, revision = revision + 1 WHERE player_id = ?').run(p.tickets * E.TICKET_EXCHANGE, p.player_id);
      log(p.player_id, 'ticket_exchange', p.tickets * E.TICKET_EXCHANGE);
    }
    slMetaSet('heist_coin_bonus_v1', new Date(now()).toISOString());
  }
  function migrateHours() {
    if (slMetaGet('play_hours_weekdays_8_20_v1')) return;
    // Jednorazowo zastępujemy także stare okno 8–16 i testowe 0–24. Późniejsze
    // świadome ustawienia administratora mają przetrwać restart.
    slMetaSet('play_start_hour', DEFAULT_PLAY_HOURS.start);
    slMetaSet('play_end_hour', DEFAULT_PLAY_HOURS.end);
    slMetaSet('play_weekends', '0');
    for (const w of db.prepare('SELECT week FROM snakes.heist_weeks WHERE closed_at IS NULL AND week >= ?').all(E.weekOf(dateAt()))) {
      db.prepare('UPDATE snakes.heist_weeks SET closes_at = ? WHERE week = ?').run(E.weekCloses(w.week, DEFAULT_PLAY_HOURS), w.week);
    }
    slMetaSet('play_hours_weekdays_8_20_v1', new Date(now()).toISOString());
  }
  function migrate() {
    if (slMetaGet('heist_migration_v1')) { transaction(() => { migrateSocial(); convertTickets(); migrateHours(); }); officeMap.get(); return; }
    // VACUUM nie może działać w transakcji. Kopia jest warunkiem migracji: gdy się
    // nie uda, start przerywa się przed zamknięciem rankingu.
    backups.snapshot(`przed-skokiem-${new Date(now()).toISOString().replace(/[^0-9]/g, '')}`);
    transaction(() => {
      const players = db.prepare('SELECT id FROM players').all();
      for (const p of players) {
        profile(p.id);
        const extra = db.prepare("SELECT qty FROM sl_inventory WHERE player_id = ? AND type = 'double_move'").get(p.id);
        if (extra && extra.qty > 0) db.prepare('UPDATE snakes.heist_profiles SET tickets = ? WHERE player_id = ?').run(extra.qty, p.id);
      }
      const hunt = seasonal.candyPrizeWinners();
      if (hunt.prize) costumes.slGrantAward(hunt.winners, hunt.prize);
      // W przejściu między grami finał należy się KAŻDEMU istniejącemu kontu,
      // także osobie poza podium i tej, która ostatnio nie rzucała.
      const closure = players.length ? crowning.archiveSeason({
        board: slCurrentBoard().id, name: slSeasonLabel(slCurrentBoard().id),
        moveFloor: slSeasonMoveFloor(), candies: seasonal.candyMap(), tileOf: slTileOf,
        includeAll: true,
      }) : null;
      slMetaSet('heist_migration_v1', JSON.stringify({ at: new Date(now()).toISOString(), closure_id: closure && closure.id }));
      slMetaSet('active_game', 'heist');
      // Nie uruchamiamy nowej walki i nie rozliczamy starej na minus przy wdrożeniu.
      slMetaSet('boss_enabled', '0');
      migrateSocial(); convertTickets(); migrateHours();
      log(null, 'launch');
    });
    officeMap.get();
  }

  // Ile skoków wolno dziś zacząć: trzy darmowe plus kupione (najwyżej MAX_RUNS).
  function runAllowance(playerId, day) {
    const row = db.prepare('SELECT extra_runs FROM snakes.heist_daily WHERE player_id = ? AND day = ?').get(playerId, day);
    const extra = row ? Number(row.extra_runs) : 0;
    return { extra, allowed: Math.min(E.MAX_RUNS, E.DAILY_RUNS + extra) };
  }

  function ensureWeek(day = dateAt()) {
    const week = E.weekOf(day);
    // Nie liczymy wszystkich dawnych kont Wordle: nieaktywni nie mogą uczynić
    // wspólnego celu nieosiągalnym. Punkt odniesienia to aktywność z siedmiu dni przy ustaleniu planszy.
    const active = officeMap.get(day).active_players;
    const configured = Number(slMetaGet('heist_vault_goal'));
    const goal = Number.isSafeInteger(configured) && configured >= 100 ? configured : Math.max(1, active) * E.VAULT_PER_PLAYER;
    db.prepare('INSERT OR IGNORE INTO snakes.heist_weeks (week, closes_at, goal) VALUES (?, ?, ?)')
      .run(week, E.weekCloses(week, slPlayHours()), goal);
    return db.prepare('SELECT * FROM snakes.heist_weeks WHERE week = ?').get(week);
  }

  function ranking(week, archived = false) {
    const rows = archived
      ? db.prepare(`SELECT r.player_id, COALESCE(p.nickname, r.nickname) nickname, r.points, r.runs, r.place
          FROM snakes.heist_results r LEFT JOIN players p ON p.id = r.player_id WHERE r.week = ? ORDER BY r.place`).all(week)
      : db.prepare(`SELECT r.player_id, p.nickname, SUM(r.banked) + COALESCE((
          SELECT SUM(b.points) FROM snakes.heist_points b WHERE b.player_id = r.player_id AND b.week = r.week
        ), 0) points, COUNT(*) runs
          FROM snakes.heist_runs r JOIN players p ON p.id = r.player_id WHERE r.week = ?
          GROUP BY r.player_id ORDER BY points DESC, r.player_id ASC`).all(week);
    const legacyMedals = crowning.medalsMap();
    const medals = db.prepare('SELECT player_id, place, week FROM snakes.heist_results WHERE place <= 3 ORDER BY week').all();
    const worn = costumes.slWornMap();
    return rows.map((r, i) => {
      const s = db.prepare('SELECT avatar_updated_at FROM sl_state WHERE player_id = ?').get(r.player_id);
      const hp = db.prepare('SELECT title FROM snakes.heist_profiles WHERE player_id = ?').get(r.player_id);
      return {
        player_id: r.player_id, nickname: r.nickname, rank: r.place || i + 1,
        total_points: Number(r.points), runs: Number(r.runs),
        avatar_url: slAvatarUrl(r.player_id, s && s.avatar_updated_at), costume: worn.get(r.player_id) || {}, title: hp && hp.title,
        medals: [...(legacyMedals.get(r.player_id) || []), ...medals.filter(m => m.player_id === r.player_id).map(m => ({ place: m.place, season: `Biurowy Skok · ${m.week}` }))],
      };
    });
  }

  function rewardVault(week) {
    let w = db.prepare('SELECT * FROM snakes.heist_weeks WHERE week = ?').get(week);
    const total = Number(db.prepare('SELECT COALESCE(SUM(banked), 0) n FROM snakes.heist_runs WHERE week = ?').get(week).n);
    if (!w.unlocked_at && total >= w.goal) {
      db.prepare('UPDATE snakes.heist_weeks SET unlocked_at = ? WHERE week = ?').run(new Date(now()).toISOString(), week);
      log(null, 'vault', 50);
      db.prepare("INSERT OR IGNORE INTO snakes.heist_notices (kind, key) VALUES ('heist_vault', ?)").run(week);
      w = { ...w, unlocked_at: true };
    }
    if (!w.unlocked_at) return;
    const players = db.prepare('SELECT DISTINCT player_id FROM snakes.heist_runs WHERE week = ?').all(week);
    for (const p of players) {
      const ins = db.prepare('INSERT OR IGNORE INTO snakes.heist_vault_rewards (week, player_id) VALUES (?, ?)').run(week, p.player_id);
      if (ins.changes) db.prepare('UPDATE snakes.heist_profiles SET coins = coins + 50, revision = revision + 1 WHERE player_id = ?').run(p.player_id);
    }
  }

  function finish(run, amount, status, kind) {
    const updated = db.prepare(`UPDATE snakes.heist_runs SET banked = ?, status = ?, scan = 0, finished_at = ? WHERE id = ? AND status = 'active'`)
      .run(amount, status, new Date(now()).toISOString(), run.id);
    if (!updated.changes) return;
    db.prepare('UPDATE snakes.heist_profiles SET coins = coins + ?, revision = revision + 1 WHERE player_id = ?').run(amount, run.player_id);
    log(run.player_id, kind, amount, run.day);
    rewardVault(run.week);
  }

  // To samo rozliczenie wykonuje scheduler i każde API. Działa po wyłączeniu
  // procesu na weekend, bez otwartej karty i przed pierwszym ruchem nowego tygodnia.
  function settleInside() {
    const ms = now(), day = dateAt(ms), hours = slPlayHours();
    gift.ensure(day);
    for (const run of db.prepare("SELECT * FROM snakes.heist_runs WHERE status = 'active'").all()) {
      if (run.day < day || ms >= E.wallMs(run.day, hours.end)) finish(run, run.loot, 'escaped', 'auto_bank');
    }
    for (const w of db.prepare('SELECT * FROM snakes.heist_weeks WHERE closed_at IS NULL AND closes_at <= ?').all(ms)) {
      for (const run of db.prepare("SELECT * FROM snakes.heist_runs WHERE week = ? AND status = 'active'").all(w.week)) finish(run, run.loot, 'escaped', 'auto_bank');
      rewardVault(w.week);
      const rows = ranking(w.week);
      const insert = db.prepare('INSERT INTO snakes.heist_results (week, player_id, nickname, place, points, runs) VALUES (?, ?, ?, ?, ?, ?)');
      rows.forEach(r => insert.run(w.week, r.player_id, r.nickname, r.rank, r.total_points, r.runs));
      db.prepare('UPDATE snakes.heist_weeks SET closed_at = ? WHERE week = ?').run(new Date(ms).toISOString(), w.week);
      log(null, 'week_closed', rows.length);
      if (rows.length) db.prepare("INSERT OR IGNORE INTO snakes.heist_notices (kind, key) VALUES ('heist_weekly', ?)").run(w.week);
    }
  }
  function settle() { transaction(settleInside); }

  function pendingCrown(playerId) {
    const legacy = crowning.crowningFor(playerId);
    if (legacy) return { ...legacy, source: 'snakes', key: String(legacy.closure_id) };
    const mine = db.prepare(`SELECT r.*, w.closed_at FROM snakes.heist_results r JOIN snakes.heist_weeks w ON w.week = r.week
      WHERE r.player_id = ? AND r.seen = 0 AND w.closed_at IS NOT NULL ORDER BY r.week LIMIT 1`).get(playerId);
    if (!mine) return null;
    const rows = ranking(mine.week, true);
    return {
      source: 'heist', key: mine.week, season_name: `Biurowy Skok · ${mine.week}`, players: rows.length,
      podium: rows.slice(0, 3).map(p => ({ ...p, place: p.rank, is_me: p.player_id === playerId })),
      me: { place: mine.place, total_points: mine.points },
    };
  }

  function state(playerId, req) {
    settle();
    officeMap.get();
    const p = profile(playerId), day = dateAt(), w = ensureWeek(day);
    const person = db.prepare('SELECT nickname FROM players WHERE id = ?').get(playerId);
    const st = slEnsureState(playerId);
    const plan = E.dailyPlan(day);
    const runs = db.prepare('SELECT * FROM snakes.heist_runs WHERE player_id = ? AND day = ? ORDER BY sequence').all(playerId, day);
    const run = runs.find(r => r.status === 'active') || null;
    const gadget = db.prepare('SELECT gadget FROM snakes.heist_daily WHERE player_id = ? AND day = ?').get(playerId, day);
    const allowance = runAllowance(playerId, day);
    const prank = db.prepare('SELECT 1 FROM snakes.heist_pranks WHERE target = ? AND day = ? AND consumed = 0').get(playerId, day);
    const total = Number(db.prepare('SELECT COALESCE(SUM(banked), 0) n FROM snakes.heist_runs WHERE week = ?').get(w.week).n);
    const rows = ranking(w.week, !!w.closed_at);
    const officeStatus = req ? office.statusFor(req, playerId, person.nickname) : null;
    if (officeStatus) officeStatus.available = officeStatus.available && E.isOpen(now(), slPlayHours()) && !w.closed_at;
    if (officeStatus) officeStatus.available = officeStatus.available && E.isOpen(now(), slPlayHours()) && !w.closed_at;
    const board = social.board(playerId);
    // locked: do tego pokoju nie wolno wejść następnym wejściem (Biuro prezesa przed 3.).
    board.nodes = board.nodes.map(node => ({...node,
      entry_options: E.options(E.roomPlan(day,node,run ? run.room : 0),{scan:run && run.scan,prank:!!prank}),
      locked: !E.roomOpenAt(node.id, (run ? run.room : 0) + 1), min_entry: node.id === E.CEO_ROOM ? E.CEO_MIN_ENTRY : 1,
    }));
    return {
      game: 'heist', server_date: day, server_time: new Date(now()).toISOString(),
      hours: slPlayHours(), open: E.isOpen(now(), slPlayHours()) && !w.closed_at,
      me: { player_id: playerId, nickname: person.nickname, coins: p.coins, tickets: p.tickets, revision: p.revision,
        title: p.title, position: p.position, avatar_url: slAvatarUrl(playerId, st.avatar_updated_at), costume: costumes.slWornMap().get(playerId) || {},
        points: (rows.find(r => r.player_id === playerId) || {}).total_points || 0,
        eggs: db.prepare('SELECT egg FROM snakes.heist_eggs WHERE player_id = ? AND week = ?').all(playerId, w.week).map(r => r.egg) },
      eggs: { total: E.EGGS.length, points: E.EGG_POINTS },
      week: { ...w, total, reward: 50 }, plan,
      // `allowed` = ile skoków wolno dziś zacząć (darmowe + kupione); `max_runs` to sufit
      // z dokupionym. Dokupić można dopiero po wykorzystaniu darmowych.
      daily: { base_runs: E.DAILY_RUNS, max_runs: E.MAX_RUNS, allowed: allowance.allowed, used: runs.length,
        remaining: Math.max(0, allowance.allowed - runs.length), extra_bought: allowance.extra, extra_price: E.EXTRA_RUN_PRICE,
        can_buy_extra: runs.length >= allowance.allowed && allowance.allowed < E.MAX_RUNS,
        gadget: gadget ? gadget.gadget : null, runs: runs.map(r => ({ id: r.id, status: r.status, banked: r.banked, room: r.room,
          steps: db.prepare('SELECT * FROM snakes.heist_steps WHERE run_id = ? ORDER BY step').all(r.id) })) },
      run: run ? { ...run, steps: db.prepare('SELECT * FROM snakes.heist_steps WHERE run_id = ? ORDER BY step').all(run.id),
        options: board.nodes[board.nodes[p.position].links.find(id=>id!==0) ?? 0].entry_options, prank: !!prank } : null,
      leaderboard: rows.map(r => ({ ...r, is_me: r.player_id === playerId })),
      board, shop: social.shop(playerId),
      targets: board.players.filter(r => r.player_id !== playerId).map(r => ({ player_id: r.player_id, nickname: r.nickname, position: r.position })),
      activity: db.prepare(`SELECT a.id, a.player_id, a.kind, a.amount, a.day, a.created_at, p.nickname
        FROM snakes.heist_activity a LEFT JOIN players p ON p.id = a.player_id ORDER BY a.id DESC LIMIT 35`).all(),
      archives: [...crowning.closures().map(c => ({ key: `snakes:${c.id}`, name: c.name })),
        ...db.prepare('SELECT week FROM snakes.heist_weeks WHERE closed_at IS NOT NULL ORDER BY week DESC').all().map(c => ({ key: `heist:${c.week}`, name: `Biurowy Skok · ${c.week}` }))],
      crowning: pendingCrown(playerId),
      wardrobe: costumes.slCostumeShop(playerId),
      cosmetics: E.COSMETICS.map(c => ({ ...c, owned: !!db.prepare('SELECT 1 FROM snakes.heist_cosmetics WHERE player_id = ? AND item = ?').get(playerId, c.id), worn: p.title === c.id })),
      wordle: wordle.todayStatus(playerId), office_bonus: officeStatus,
      gift: gift.payload(day),
    };
  }

  function fail(message, status = 400) { const e = new Error(message); e.status = status; throw e; }

  function action(playerId, body) {
    if (!body || typeof body.request_id !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(body.request_id)) fail('Odśwież grę i spróbuj ponownie.');
    return transaction(() => {
      const previous = db.prepare('SELECT result FROM snakes.heist_requests WHERE player_id = ? AND request_id = ?').get(playerId, body.request_id);
      if (previous) return JSON.parse(previous.result);
      settleInside();
      officeMap.get();
      const p = profile(playerId), day = dateAt(), w = ensureWeek(day);
      if (body.revision !== p.revision) fail('Stan gry się zmienił. Sprawdź aktualny skok i spróbuj ponownie.', 409);
      const type = body.action;
      const run = db.prepare("SELECT * FROM snakes.heist_runs WHERE player_id = ? AND status = 'active'").get(playerId);
      let out = { kind: type }, attempt = null;
      // Ucieczka jest zawsze dostępna: nie każemy graczowi stracić torby przez
      // zamknięcie okna biura. Reszta działa wyłącznie w godzinach gry.
      if (!['bank', 'cosmetic', 'title', 'costume', 'egg'].includes(type) && (!E.isOpen(now(), slPlayHours()) || w.closed_at)) fail('Skoki są dostępne w godzinach gry.');
      if (type === 'start') {
        if (run) fail('Masz już rozpoczęty skok.', 409);
        const used = Number(db.prepare('SELECT COUNT(*) n FROM snakes.heist_runs WHERE player_id = ? AND day = ?').get(playerId, day).n);
        const { allowed } = runAllowance(playerId, day);
        if (body.buy_extra === true) {
          // Zakup i start w jednej transakcji: błąd (brak coins, limit) nie pobiera nic,
          // a kupionego skoku nie da się „zgubić" między dwoma kliknięciami.
          if (used < allowed) fail('Masz jeszcze darmowy skok na dziś.');
          if (allowed >= E.MAX_RUNS) fail('Dzisiejsze skoki wykorzystane. Wróć jutro.');
          // Ten sam warunek „stać cię?" co w sklepie, także przy długu po Kieszonkowcu.
          if (p.coins < E.EXTRA_RUN_PRICE) fail(`Za mało coins na dodatkowy skok (${E.EXTRA_RUN_PRICE}).`);
          db.prepare('UPDATE snakes.heist_profiles SET coins = coins - ? WHERE player_id = ?').run(E.EXTRA_RUN_PRICE, playerId);
          db.prepare(`INSERT INTO snakes.heist_daily (player_id, day, extra_runs) VALUES (?, ?, 1)
            ON CONFLICT(player_id, day) DO UPDATE SET extra_runs = extra_runs + 1`).run(playerId, day);
          log(playerId, 'extra_run', E.EXTRA_RUN_PRICE);
          out.bought = E.EXTRA_RUN_PRICE;
        } else if (used >= allowed) {
          fail(allowed < E.MAX_RUNS ? `Darmowe skoki wykorzystane. Kolejny możesz kupić za ${E.EXTRA_RUN_PRICE} coins.` : 'Dzisiejsze skoki wykorzystane. Wróć jutro.');
        }
        db.prepare('INSERT INTO snakes.heist_runs (player_id, day, week, sequence) VALUES (?, ?, ?, ?)').run(playerId, day, w.week, used + 1);
        rewardVault(w.week);
        log(playerId, 'start');
        social.emit('start', { source: playerId, to: p.position });
      } else if (type === 'explore' || type === 'bank') {
        if (!run || body.run_id !== run.id) fail('Ten skok już się zakończył. Odśwież widok.', 409);
        if (type === 'bank') {
          if (!run.room) fail('Najpierw zajrzyj do pierwszego pokoju.');
          finish(run, run.loot, 'escaped', 'bank'); out.amount = run.loot;
          social.emit('bank', { source: playerId, to: p.position, amount: run.loot });
        } else {
          const prank = db.prepare('SELECT id FROM snakes.heist_pranks WHERE target = ? AND day = ? AND consumed = 0').get(playerId, day);
          const destination = social.destination(playerId, body.to_node);
          if (!E.roomOpenAt(destination, run.room + 1)) fail(`Do Biura prezesa wchodzi się dopiero jako ${E.CEO_MIN_ENTRY}., 4. albo 5. wejście skoku.`, 403);
          const option = E.options(E.roomPlan(day,destination,run.room),{scan:run.scan,prank:!!prank}).find(o=>o.style===body.style);
          if (!option) fail('Wybierz sposób wejścia.');
          const effect = social.beforeMove(playerId);
          attempt = { to: destination, style: option.style, risk: Math.min(85, option.risk + (effect.risk || 0)) };
          if (effect.skip) {
            db.prepare('UPDATE snakes.heist_runs SET room = room + 1 WHERE id = ?').run(run.id);
            out = { kind: effect.kind, room: run.room + 1, curse: effect.curse };
            // Mróz i cofnięcie zużywają jedno z pięciu wejść, a nie tylko dodatkowy klik.
            if (run.room + 1 === E.ROOMS) { finish(run, run.loot, 'escaped', 'bank'); out.banked = run.loot; }
          } else if (destination !== 0 && random(0, 100) < Math.min(85, option.risk + (effect.risk || 0))) {
            if (prank) db.prepare('UPDATE snakes.heist_pranks SET consumed = 1 WHERE id = ?').run(prank.id);
            const saved = run.insured ? Math.floor(run.loot * E.SMOKE_RECOVERY) : Math.floor(run.loot / 4);
            finish(run, saved, 'caught', run.insured ? 'smoke_escape' : 'caught');
            db.prepare('UPDATE snakes.heist_profiles SET previous_position = position, position = 0 WHERE player_id = ?').run(playerId);
            social.emit('caught', { source: playerId, from: p.position, to: 0, amount: saved });
            out = { kind: run.insured ? 'smoke_escape' : 'caught', amount: saved, lost: run.loot - saved, curse: effect.curse };
          } else {
            if (prank) db.prepare('UPDATE snakes.heist_pranks SET consumed = 1 WHERE id = ?').run(prank.id);
            const amount = Math.floor(random(option.min, option.max + 1) * (effect.multiplier || 1)), loot = run.loot + amount;
            db.prepare('UPDATE snakes.heist_runs SET room = room + 1, loot = ?, scan = 0 WHERE id = ?').run(loot, run.id);
            const bump = social.arrive(playerId, destination, w.week, body.bump_target);
            // Prezent zgarnia tylko udane wejście: wpadka, mróz i cofnięcie tu nie dochodzą.
            const present = destination !== 0 ? gift.claim(playerId, destination, w.week, day) : null;
            if (present) {
              log(playerId, 'gift', present.points);
              social.emit('gift', { source: playerId, to: destination, amount: present.points });
            }
            const currentLoot = db.prepare('SELECT loot FROM snakes.heist_runs WHERE id = ?').get(run.id).loot;
            out = { kind: 'loot', amount, loot: currentLoot, room: run.room + 1, bump, curse: effect.curse, gift: present ? present.points : 0 };
            if (destination === 0 || run.room + 1 === E.ROOMS) {
              finish({ ...run, loot: currentLoot }, currentLoot, 'escaped', 'jackpot'); out.kind = destination === 0 ? 'bank' : 'jackpot'; out.amount = currentLoot;
              social.emit('bank', { source: playerId, to: destination, amount: currentLoot });
            }
          }
        }
      } else if (type === 'buy' || type === 'use' || type === 'attack') {
        out = social.itemAction(playerId, body);
      } else if (type === 'gadget') {
        if (!E.GADGETS.includes(body.gadget)) fail('Nie ma takiego gadżetu.');
        const daily = db.prepare('SELECT gadget FROM snakes.heist_daily WHERE player_id = ? AND day = ?').get(playerId, day);
        if (daily && daily.gadget) fail('Dzisiejszy gadżet jest już wykorzystany.');
        if (body.gadget === 'prank') {
          const target = body.target_id;
          social.validateTarget(playerId, target);
          if (db.prepare('SELECT 1 FROM snakes.heist_pranks WHERE day = ? AND target = ?').get(day, target)) fail('Ta osoba dostała już dziś psikus. Wybierz kogoś innego.');
          db.prepare('INSERT INTO snakes.heist_pranks (day, source, target) VALUES (?, ?, ?)').run(day, playerId, target);
          log(playerId, 'prank'); // Cel pozostaje prywatny także w publicznym dzienniku.
        } else {
          if (!run || body.run_id !== run.id) fail('Najpierw rozpocznij skok.');
          const column = body.gadget === 'scanner' ? 'scan' : 'insured';
          db.prepare(`UPDATE snakes.heist_runs SET ${column} = 1 WHERE id = ?`).run(run.id);
        }
        db.prepare('INSERT INTO snakes.heist_daily (player_id, day, gadget) VALUES (?, ?, ?) ON CONFLICT(player_id, day) DO UPDATE SET gadget = excluded.gadget').run(playerId, day, body.gadget);
        out.gadget = body.gadget;
      } else if (type === 'cosmetic') {
        const item = E.COSMETICS.find(c => c.id === body.item);
        if (!item) fail('Nie ma takiego tytułu.');
        if (db.prepare('SELECT 1 FROM snakes.heist_cosmetics WHERE player_id = ? AND item = ?').get(playerId, item.id)) fail('Ten tytuł już masz.');
        if (p.coins < item.price) fail('Za mało coins na ten tytuł.');
        db.prepare('UPDATE snakes.heist_profiles SET coins = coins - ?, title = ? WHERE player_id = ?').run(item.price, item.id, playerId);
        db.prepare('INSERT INTO snakes.heist_cosmetics (player_id, item) VALUES (?, ?)').run(playerId, item.id);
      } else if (type === 'costume') {
        // Garderoba Skoku: kostium płaci się coins Skoku. Kupiony od razu się zakłada.
        const bought = costumes.slBuyWith(playerId, body.item, price => {
          if (p.coins < price) fail(`Za mało coins — ten kostium kosztuje ${price}.`);
          db.prepare('UPDATE snakes.heist_profiles SET coins = coins - ? WHERE player_id = ?').run(price, playerId);
        });
        if (bought.error) fail(bought.error, bought.status || 400);
        log(playerId, 'costume', bought.price);
        out = { kind: 'costume', item: bought.item, price: bought.price };
      } else if (type === 'egg') {
        // Niespodzianka z rysunku biura: punkty raz na tydzień rankingu za każdą, tylko pkt.
        // Publiczne zdarzenie nie mówi, KTÓRA to była, żeby nie psuć szukania innym.
        if (!E.EGGS.includes(body.egg)) fail('Nie ma takiej niespodzianki.');
        if (w.closed_at) fail('Ten tydzień jest już zamknięty. Szukaj od poniedziałku.');
        const added = db.prepare('INSERT OR IGNORE INTO snakes.heist_eggs (player_id, week, egg) VALUES (?, ?, ?)').run(playerId, w.week, body.egg);
        out = { kind: 'egg', egg: body.egg, points: 0, found: 0 };
        if (added.changes) {
          db.prepare("INSERT INTO snakes.heist_points (player_id, week, kind, points) VALUES (?, ?, 'egg', ?)").run(playerId, w.week, E.EGG_POINTS);
          log(playerId, 'egg', E.EGG_POINTS);
          social.emit('egg', { source: playerId, amount: E.EGG_POINTS });
          out.points = E.EGG_POINTS;
        }
        out.found = Number(db.prepare('SELECT COUNT(*) n FROM snakes.heist_eggs WHERE player_id = ? AND week = ?').get(playerId, w.week).n);
      } else if (type === 'title') {
        if (body.item !== null && !db.prepare('SELECT 1 FROM snakes.heist_cosmetics WHERE player_id = ? AND item = ?').get(playerId, String(body.item))) fail('Najpierw zdobądź ten tytuł.');
        db.prepare('UPDATE snakes.heist_profiles SET title = ? WHERE player_id = ?').run(body.item, playerId);
      } else fail('Nieznana akcja.');
      if (type === 'explore') {
        // Wpadka: pokój, do którego się wchodziło (pionek stoi już w Lobby). Mróz: pokój,
        // w którym się zamarzło. Reszta: miejsce po ruchu (także po cofnięciu klątwą).
        const position = ['caught', 'smoke_escape'].includes(out.kind) && attempt ? attempt.to
          : out.kind === 'frozen' ? p.position : profile(playerId).position;
        db.prepare('INSERT INTO snakes.heist_steps (run_id, step, kind, node, amount, style, risk) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(run.id, run.room + 1, out.kind, position, out.kind === 'loot' ? out.amount : out.kind === 'jackpot' ? Math.max(0, out.amount - run.loot) : 0,
            attempt ? attempt.style : null, attempt ? attempt.risk : null);
      }
      db.prepare('UPDATE snakes.heist_profiles SET revision = revision + 1 WHERE player_id = ?').run(playerId);
      const serialized = JSON.stringify(out);
      db.prepare('INSERT INTO snakes.heist_requests (player_id, request_id, result) VALUES (?, ?, ?)').run(playerId, body.request_id, serialized);
      return JSON.parse(serialized);
    });
  }

  // Wordle wywołuje to WEWNĄTRZ własnej transakcji. Nie otwieramy drugiej.
  function grantWordle(playerId) {
    profile(playerId);
    db.prepare('UPDATE snakes.heist_profiles SET coins = coins + 10, revision = revision + 1 WHERE player_id = ?').run(playerId);
    log(playerId, 'wordle', E.BONUS_COINS);
    return 'heist';
  }

  function notify({ startup = false } = {}) {
    const day = dateAt(), hour = Number(warsawParts(new Date(now())).h);
    const summaryHour = Number(process.env.SNAKES_SUMMARY_HOUR) || 20;
    if (startup && hour >= summaryHour) slMetaSet('heist_last_summary', day);
    if (hour >= summaryHour && slMetaGet('heist_last_summary') !== day) {
      slMetaSet('heist_last_summary', day);
      if (db.prepare('SELECT 1 FROM snakes.heist_runs WHERE day = ?').get(day)) {
        db.prepare("INSERT OR IGNORE INTO snakes.heist_notices (kind, key) VALUES ('heist_daily', ?)").run(day);
      }
    }
    for (const notice of db.prepare('SELECT kind, key FROM snakes.heist_notices WHERE sent = 0').all()) {
      // Dostarczenie jest niezależne od rozliczenia: błąd webhooka nie cofa gry,
      // a restart nie publikuje tego samego podium ponownie.
      db.prepare('UPDATE snakes.heist_notices SET sent = 1 WHERE kind = ? AND key = ?').run(notice.kind, notice.key);
      slEmit(notice.kind, () => {
        if (['heist_bump', 'heist_spell'].includes(notice.kind)) {
          const e = db.prepare(`SELECT e.*, a.nickname source_name, b.nickname target_name FROM snakes.heist_social_events e
            LEFT JOIN players a ON a.id = e.source LEFT JOIN players b ON b.id = e.target WHERE e.id = ?`).get(Number(notice.key));
          if (!e) return null;
          const a = e.source_name || 'Gracz', b = e.target_name || 'Gracz';
          const variants = { alarm: 'Głośny alarm', half_loot: 'Dziurawa torba', backtrack: 'Wsteczny bieg', pickpocket: 'Kieszonkowiec' };
          const message = e.kind === 'bump' ? `💥 **${a}** → **${b}**: zbicie do Lobby! +10 pkt, przejęte ${e.amount} ${e.detail === 'loot' ? 'łupu' : 'coins'}.`
            : e.kind === 'shield_block' ? `🛡️ **${a}** → **${b}**: tarcza odbija atak!`
            : e.kind === 'cast_freeze' ? `❄️ **${a}** rzuca mróz. Cel dowie się przy swoim ruchu.`
            : e.kind === 'cast_curse' ? `💀 **${a}** rzuca klątwę. Cel i wariant pozostają ukryte.`
            : e.kind === 'freeze_fired' ? `❄️ **${b}** zamarza — jedno z pięciu wejść zużyte bez łupu.`
            : `🌀 **${b}** odpala klątwę: **${variants[e.detail] || 'klątwa'}**.`;
          return { content: `${message}\n${gameUrl}`, allowed_mentions: { parse: [] } };
        }
        if (notice.kind === 'heist_vault') return { content: `🔐 **Biurowy Skok — wspólny sejf otwarty!** Każdy uczestnik tygodnia ${notice.key} dostaje 50 coins.\n${gameUrl}`, allowed_mentions: { parse: [] } };
        const week = notice.kind === 'heist_weekly' ? notice.key : E.weekOf(notice.key);
        const closed = !!db.prepare('SELECT closed_at FROM snakes.heist_weeks WHERE week = ?').get(week)?.closed_at;
        const rows = ranking(week, closed).slice(0, 5);
        return { content: `💎 **Biurowy Skok — ${notice.kind === 'heist_weekly' ? 'finał tygodnia' : 'podsumowanie dnia'}**\n`
          + rows.map((r, i) => `${['🥇', '🥈', '🥉', '4.', '5.'][i]} **${r.nickname}** — ${r.total_points} pkt`).join('\n')
          + `\n${gameUrl}`, allowed_mentions: { parse: [] } };
      });
    }
  }

  function registerRoutes(app, { authPlayer, checkAdmin }) {
    const guarded = handler => (req, res, next) => {
      try { handler(req, res); } catch (e) {
        if (!e.status) return next(e);
        res.status(e.status).json({ error: e.message });
      }
    };
    app.get('/api/heist/state', authPlayer, guarded((req, res) => res.json(state(req.player.id, req))));
    app.post('/api/heist/action', authPlayer, guarded((req, res) => {
      const result = action(req.player.id, req.body);
      res.json({ result, state: state(req.player.id, req) });
    }));
    app.post('/api/heist/crowning/seen', authPlayer, guarded((req, res) => {
      profile(req.player.id);
      const c = pendingCrown(req.player.id);
      if (c && c.source === req.body.source && c.key === req.body.key) {
        if (c.source === 'snakes') crowning.markSeen(req.player.id, c.closure_id);
        else db.prepare('UPDATE snakes.heist_results SET seen = 1 WHERE week = ? AND player_id = ?').run(c.key, req.player.id);
      }
      res.json({ success: true, state: state(req.player.id, req) });
    }));
    app.post('/api/heist/office-bonus/claim', authPlayer, guarded((req, res) => {
      if (!E.isOpen(now(), slPlayHours()) || ensureWeek().closed_at) fail('Skoki są dostępne w godzinach gry.', 403);
      const p = profile(req.player.id), status = office.statusFor(req, p.player_id, req.player.nickname);
      if (!status || !status.available) fail('Bonus za biuro jest niedostępny lub już odebrany.', 403);
      transaction(() => {
        const st = slEnsureState(p.player_id);
        if (st.office_bonus_date === dateAt()) fail('Bonus za biuro już dziś odebrany.', 409);
        db.prepare('UPDATE sl_state SET office_bonus_date = ? WHERE player_id = ?').run(dateAt(), p.player_id);
        db.prepare('UPDATE snakes.heist_profiles SET coins = coins + 10, revision = revision + 1 WHERE player_id = ?').run(p.player_id);
        log(p.player_id, 'office', E.BONUS_COINS);
      });
      res.json({ success: true, state: state(p.player_id, req) });
    }));
    app.post('/api/heist/wardrobe', authPlayer, guarded((req, res) => {
      const out = costumes.slWearCostume(req.player.id, req.body.slot, req.body.item);
      if (out.error) fail(out.error, out.status || 400);
      res.json({ state: state(req.player.id, req) });
    }));
    app.get('/api/heist/archive/:week', authPlayer, guarded((req, res) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(req.params.week) || !db.prepare('SELECT 1 FROM snakes.heist_weeks WHERE week = ? AND closed_at IS NOT NULL').get(req.params.week)) fail('Nie ma takiego zakończonego tygodnia.', 404);
      res.json({ leaderboard: ranking(req.params.week, true).map(p => ({ ...p, is_me: p.player_id === req.player.id })) });
    }));
    app.get('/api/heist/admin', guarded((req, res) => {
      if (!checkAdmin(req, res)) return;
      settle();
      res.json({ migration: JSON.parse(slMetaGet('heist_migration_v1')), week: ensureWeek(), hours: slPlayHours(),
        weeks: db.prepare('SELECT * FROM snakes.heist_weeks ORDER BY week DESC').all(),
        profiles: Number(db.prepare('SELECT COUNT(*) n FROM snakes.heist_profiles').get().n),
        vault_goal: slMetaGet('heist_vault_goal') || '' });
    }));
    app.post('/api/heist/admin/goal', guarded((req, res) => {
      if (!checkAdmin(req, res)) return;
      const goal = Number(req.body.goal);
      if (!Number.isSafeInteger(goal) || goal < 100 || goal > 1000000) fail('Cel musi być liczbą od 100 do 1 000 000.');
      transaction(() => {
        slMetaSet('heist_vault_goal', goal);
        const w = ensureWeek();
        if (!w.closed_at && !w.unlocked_at) {
          db.prepare('UPDATE snakes.heist_weeks SET goal = ? WHERE week = ?').run(goal, w.week);
          rewardVault(w.week);
        }
      });
      res.json({ success: true });
    }));
  }

  return { migrate, state, action, settle, grantWordle, registerRoutes, pendingCrown, ranking, notify };
};
