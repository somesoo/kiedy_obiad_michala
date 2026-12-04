'use strict';

const E = require('./heist-engine');

// Wszystkie metody zmieniające stan wywołuje transakcja tury w heist.js.
// Łup jest przelewem między torbami/portfelami; punkty za zbicie mają osobny rejestr.
module.exports = function createSocial({ db, profile, dateAt, now, random, avatarUrl, costumes, getOffice }) {
  const addColumn = (table, name, definition) => {
    if (!db.prepare(`PRAGMA snakes.table_info(${table})`).all().some(c => c.name === name)) db.exec(`ALTER TABLE snakes.${table} ADD COLUMN ${name} ${definition}`);
  };
  addColumn('heist_profiles', 'position', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('heist_profiles', 'previous_position', 'INTEGER NOT NULL DEFAULT 0');
  db.exec(`
    CREATE TABLE IF NOT EXISTS snakes.heist_inventory (player_id INTEGER NOT NULL, kind TEXT NOT NULL, qty INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(player_id, kind));
    CREATE TABLE IF NOT EXISTS snakes.heist_shields (player_id INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS snakes.heist_effects (
      id INTEGER PRIMARY KEY AUTOINCREMENT, source INTEGER NOT NULL, target INTEGER NOT NULL,
      kind TEXT NOT NULL, variant TEXT, status TEXT NOT NULL DEFAULT 'pending', day TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS snakes.heist_pending_effects ON heist_effects(target, status, id);
    CREATE TABLE IF NOT EXISTS snakes.heist_bumps (
      day TEXT NOT NULL, source INTEGER NOT NULL, target INTEGER NOT NULL, PRIMARY KEY(day, source, target)
    );
    CREATE TABLE IF NOT EXISTS snakes.heist_points (
      id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, week TEXT NOT NULL, kind TEXT NOT NULL, points INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snakes.heist_social_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, source INTEGER, target INTEGER,
      from_node INTEGER, to_node INTEGER, amount INTEGER NOT NULL DEFAULT 0, detail TEXT,
      day TEXT NOT NULL, created_at TEXT NOT NULL
    );
  `);
  function fail(message, status = 400) { const e = new Error(message); e.status = status; throw e; }
  function emit(kind, { source = null, target = null, from = null, to = null, amount = 0, detail = null } = {}) {
    const id = Number(db.prepare(`INSERT INTO snakes.heist_social_events
      (kind, source, target, from_node, to_node, amount, detail, day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(kind, source, target, from, to, amount, detail, dateAt(), new Date(now()).toISOString()).lastInsertRowid);
    const notice = ['bump', 'shield_block'].includes(kind) ? 'heist_bump'
      : ['cast_freeze', 'cast_curse', 'freeze_fired', 'curse_fired'].includes(kind) ? 'heist_spell' : null;
    if (notice) db.prepare('INSERT OR IGNORE INTO snakes.heist_notices (kind, key) VALUES (?, ?)').run(notice, String(id));
    return { id, kind, source, target, from_node: from, to_node: to, amount, detail };
  }
  function active(playerId) { return db.prepare("SELECT * FROM snakes.heist_runs WHERE player_id = ? AND status = 'active'").get(playerId); }
  function move(playerId, destination) {
    const p = profile(playerId);
    db.prepare('UPDATE snakes.heist_profiles SET previous_position = position, position = ? WHERE player_id = ?').run(destination, playerId);
    return p.position;
  }
  const hasWordle = !!db.prepare("SELECT 1 FROM main.sqlite_master WHERE type='table' AND name='games'").get();
  function eligible() {
    const wordle = hasWordle ? "OR EXISTS (SELECT 1 FROM main.games g WHERE g.player_id = h.player_id AND g.played_on BETWEEN ? AND ? AND COALESCE(g.guesses,'[]')<>'[]')" : '';
    const bounds = [E.addDays(dateAt(), -6), dateAt()];
    const recent = [E.addDays(dateAt(), -2), dateAt()];
    const recentWordle = hasWordle ? "UNION SELECT player_id FROM main.games WHERE played_on BETWEEN ? AND ? AND COALESCE(guesses,'[]')<>'[]'" : '';
    const lobbyPlayers = new Set(db.prepare(`SELECT player_id FROM sl_moves WHERE move_date BETWEEN ? AND ?
      UNION SELECT player_id FROM snakes.heist_runs WHERE day BETWEEN ? AND ? ${recentWordle}`)
      .all(...recent, ...recent, ...(hasWordle ? recent : [])).map(p => p.player_id));
    return db.prepare(`SELECT h.*, p.nickname, s.avatar_updated_at,
      r.id run_id, r.loot, r.room, r.insured
      FROM snakes.heist_profiles h JOIN players p ON p.id = h.player_id
      LEFT JOIN sl_state s ON s.player_id = h.player_id
      LEFT JOIN snakes.heist_runs r ON r.player_id = h.player_id AND r.status = 'active'
      WHERE EXISTS (SELECT 1 FROM sl_moves m WHERE m.player_id = h.player_id AND m.move_date BETWEEN ? AND ?)
         OR EXISTS (SELECT 1 FROM snakes.heist_runs played WHERE played.player_id = h.player_id AND played.day BETWEEN ? AND ?)
      ${wordle}
      ORDER BY h.player_id`).all(...bounds, ...bounds, ...(hasWordle ? bounds : [])).filter(p => p.position !== 0 || lobbyPlayers.has(p.player_id));
  }
  function bumpAvailable(source, target) {
    return !db.prepare('SELECT 1 FROM snakes.heist_bumps WHERE day = ? AND source = ? AND target = ?').get(dateAt(), source, target)
      && db.prepare('SELECT COUNT(*) n FROM snakes.heist_bumps WHERE day = ? AND target = ?').get(dateAt(), target).n < 3;
  }
  function board(meId) {
    const worn = costumes.slWornMap();
    const office = getOffice();
    const here = office.nodes[profile(meId).position], neighbors = here.links, inRange = here.near;
    const players = eligible();
    if (!players.some(p => p.player_id === meId)) {
      const me = profile(meId), person = db.prepare('SELECT nickname FROM players WHERE id = ?').get(meId);
      const st = db.prepare('SELECT avatar_updated_at FROM sl_state WHERE player_id = ?').get(meId);
      players.push({ ...me, nickname: person.nickname, avatar_updated_at: st && st.avatar_updated_at });
    }
    return {
      ...office,
      nodes: office.nodes.map(n => {
        const occupants = players.filter(p => p.position === n.id && p.player_id !== meId);
        const full = !n.safe && occupants.length >= n.capacity;
        return { ...n, occupants: players.filter(p => p.position === n.id).length, full,
          can_enter: !full || occupants.some(p => bumpAvailable(meId, p.player_id)) };
      }),
      players: players.map(p => ({ player_id: p.player_id, nickname: p.nickname, position: p.position,
        loot: p.loot || 0, active: !!p.run_id, room: p.room || 0, is_me: p.player_id === meId,
        can_attack: p.player_id !== meId && inRange.includes(p.position),
        can_bump: p.player_id !== meId && p.position !== 0 && neighbors.includes(p.position)
          && players.filter(other => other.position === p.position && other.player_id !== meId).length >= office.nodes[p.position].capacity
          && bumpAvailable(meId, p.player_id),
        avatar_url: avatarUrl(p.player_id, p.avatar_updated_at), costume: worn.get(p.player_id) || {} })),
      events: db.prepare(`SELECT e.*, a.nickname source_name, b.nickname target_name
        FROM snakes.heist_social_events e LEFT JOIN players a ON a.id = e.source LEFT JOIN players b ON b.id = e.target
        WHERE e.day >= ? ORDER BY e.id DESC LIMIT 35`).all(E.weekOf(dateAt())),
    };
  }
  function shop(playerId) {
    return {
      items: E.POWERUPS.map(item => ({ ...item, qty: db.prepare('SELECT qty FROM snakes.heist_inventory WHERE player_id = ? AND kind = ?').get(playerId, item.id)?.qty || 0 })),
      shield: !!db.prepare('SELECT 1 FROM snakes.heist_shields WHERE player_id = ?').get(playerId),
    };
  }
  function consumeShield(playerId) { return db.prepare('DELETE FROM snakes.heist_shields WHERE player_id = ?').run(playerId).changes > 0; }
  function validateTarget(playerId, target) {
    if (!Number.isSafeInteger(target) || target === playerId || !eligible().some(p => p.player_id === target)) fail('Wybierz innego gracza z mapy.');
    const from = profile(playerId).position, to = profile(target).position;
    if (!getOffice().nodes[from].near.includes(to)) fail('Ten gracz jest poza zasięgiem. Możesz atakować tylko w bezpośrednio sąsiednim pokoju.', 403);
    return profile(target);
  }
  function itemAction(playerId, body) {
    const item = E.POWERUPS.find(i => i.id === body.item);
    if (!item) fail('Nie ma takiego przedmiotu.');
    const p = profile(playerId);
    const qty = db.prepare('SELECT qty FROM snakes.heist_inventory WHERE player_id = ? AND kind = ?').get(playerId, item.id)?.qty || 0;
    if (body.action === 'buy') {
      if (qty >= 2) fail('Możesz trzymać najwyżej dwie sztuki tego przedmiotu.');
      if (p.coins < item.price) fail('Za mało coins na ten przedmiot.');
      db.prepare('UPDATE snakes.heist_profiles SET coins = coins - ? WHERE player_id = ?').run(item.price, playerId);
      db.prepare(`INSERT INTO snakes.heist_inventory (player_id, kind, qty) VALUES (?, ?, 1)
        ON CONFLICT(player_id, kind) DO UPDATE SET qty = qty + 1`).run(playerId, item.id);
      return { kind: 'buy', item: item.id };
    }
    if (body.action === 'attack' && !qty) {
      // Zakup i rzut to jedna transakcja. Zmiana pozycji rywala lub brak zasięgu
      // cofa również zakup, więc kliknięcie nieaktualnego pionka nic nie kosztuje.
      if (p.coins < item.price) fail('Za mało coins na ten przedmiot.');
      db.prepare('UPDATE snakes.heist_profiles SET coins = coins - ? WHERE player_id = ?').run(item.price, playerId);
      db.prepare(`INSERT INTO snakes.heist_inventory (player_id, kind, qty) VALUES (?, ?, 1)
        ON CONFLICT(player_id, kind) DO UPDATE SET qty = qty + 1`).run(playerId, item.id);
      return { ...itemAction(playerId, { ...body, action: 'use' }), cost: item.price };
    }
    if (!qty) fail('Najpierw kup ten przedmiot.');
    if (item.id === 'shield') {
      if (db.prepare('SELECT 1 FROM snakes.heist_shields WHERE player_id = ?').get(playerId)) fail('Masz już aktywną tarczę.');
      db.prepare('INSERT INTO snakes.heist_shields (player_id) VALUES (?)').run(playerId);
    } else {
      const target = body.target_id;
      const targetProfile = validateTarget(playerId, target);
      const already = db.prepare('SELECT COUNT(*) n FROM snakes.heist_effects WHERE target = ? AND kind = ? AND day = ?').get(target, item.id, dateAt()).n;
      if (already >= (item.id === 'freeze' ? 1 : 2)) fail('Ten gracz osiągnął dzisiejszy limit takich ataków.');
      if (db.prepare('SELECT 1 FROM snakes.heist_effects WHERE source = ? AND target = ? AND kind = ? AND day = ?').get(playerId, target, item.id, dateAt())) fail('Tego ataku użyłeś już dziś na tej osobie.');
      const pending = db.prepare("SELECT COUNT(*) n FROM snakes.heist_effects WHERE target = ? AND status = 'pending'").get(target).n;
      if (pending >= 2) fail('Na tego gracza czekają już dwa efekty.');
      const blocked = consumeShield(target);
      if (blocked) db.prepare('UPDATE snakes.heist_profiles SET revision = revision + 1 WHERE player_id = ?').run(target);
      const variant = item.id === 'curse' ? ['alarm', 'half_loot', 'backtrack', 'pickpocket'][random(0, 4)] : null;
      db.prepare('INSERT INTO snakes.heist_effects (source, target, kind, variant, status, day) VALUES (?, ?, ?, ?, ?, ?)')
        .run(playerId, target, item.id, variant, blocked ? 'blocked' : 'pending', dateAt());
      // Cel i wariant oczekującego efektu nie wychodzą w publicznym payloadzie.
      const event = emit(blocked ? 'shield_block' : `cast_${item.id}`, {
        source: playerId, target: blocked ? target : null, from: p.position, to: blocked ? targetProfile.position : null,
      });
      db.prepare('UPDATE snakes.heist_inventory SET qty = qty - 1 WHERE player_id = ? AND kind = ?').run(playerId, item.id);
      return { kind: blocked ? 'shield_block' : 'attack_cast', item: item.id, target_id: target, event_id: event.id,
        from_node: p.position, to_node: targetProfile.position };
    }
    db.prepare('UPDATE snakes.heist_inventory SET qty = qty - 1 WHERE player_id = ? AND kind = ?').run(playerId, item.id);
    return { kind: 'shield_equipped' };
  }
  function destination(playerId, node) {
    const from = profile(playerId).position;
    const neighbors = getOffice().nodes[from].links;
    const to = node == null ? (neighbors.find(id => id !== 0) ?? 0) : node;
    if (!Number.isInteger(to) || !neighbors.includes(to)) fail('Wybierz pokój połączony z Twoim obecnym pokojem.');
    const room = getOffice().nodes[to], occupants = eligible().filter(p => p.player_id !== playerId && p.position === to);
    if (!room.safe && occupants.length >= room.capacity && !occupants.some(p => bumpAvailable(playerId, p.player_id))) fail('Pokój jest pełny, a gracze są chronieni przed kolejnym zbiciem. Wybierz inne przejście.', 403);
    return to;
  }
  function beforeMove(playerId) {
    const effect = db.prepare("SELECT * FROM snakes.heist_effects WHERE target = ? AND status = 'pending' ORDER BY id LIMIT 1").get(playerId);
    if (!effect) return {};
    db.prepare("UPDATE snakes.heist_effects SET status = 'consumed' WHERE id = ?").run(effect.id);
    const p = profile(playerId);
    if (effect.kind === 'freeze') {
      emit('freeze_fired', { target: playerId, to: p.position });
      return { skip: true, kind: 'frozen' };
    }
    let amount = 0, to = p.position;
    if (effect.variant === 'backtrack') {
      to = p.previous_position;
      const room = getOffice().nodes[to];
      if (!room.safe && eligible().filter(v => v.player_id !== playerId && v.position === to).length >= room.capacity) to = 0;
      move(playerId, to);
    }
    if (effect.variant === 'pickpocket') {
      // To przelew, także przy długu ofiary. Nie tworzy coins i nie rusza punktów.
      amount = 25; profile(effect.source);
      db.prepare('UPDATE snakes.heist_profiles SET coins = coins - ?, revision = revision + 1 WHERE player_id = ?').run(amount, playerId);
      db.prepare('UPDATE snakes.heist_profiles SET coins = coins + ?, revision = revision + 1 WHERE player_id = ?').run(amount, effect.source);
    }
    emit('curse_fired', { target: playerId, from: p.position, to, amount, detail: effect.variant });
    return { skip: effect.variant === 'backtrack', kind: 'curse_backtrack', curse: effect.variant,
      risk: effect.variant === 'alarm' ? 15 : 0, multiplier: effect.variant === 'half_loot' ? .5 : 1 };
  }
  function arrive(playerId, to, week, preferredTarget) {
    const before = profile(playerId), from = move(playerId, to);
    emit('move', { source: playerId, from, to });
    if (getOffice().nodes[to].safe) return null;
    const occupants = eligible().filter(v => v.player_id !== playerId && v.position === to);
    if (occupants.length < getOffice().nodes[to].capacity) return null;
    let victims = occupants.filter(v => bumpAvailable(playerId, v.player_id))
      .sort((a, b) => (b.loot || 0) - (a.loot || 0) || a.player_id - b.player_id);
    if (preferredTarget != null) {
      if (!victims.some(v => v.player_id === preferredTarget)) fail('Wybrany rywal nie czeka już w tym pokoju. Sprawdź mapę.', 409);
      victims = victims.filter(v => v.player_id === preferredTarget);
    }
    const victim = victims[0];
    if (!victim) fail('Pokój jest pełny, a gracze są chronieni przed kolejnym zbiciem. Wybierz inne przejście.', 403);
    db.prepare('INSERT INTO snakes.heist_bumps (day, source, target) VALUES (?, ?, ?)').run(dateAt(), playerId, victim.player_id);
    if (consumeShield(victim.player_id)) {
      db.prepare('UPDATE snakes.heist_profiles SET position = ?, previous_position = ? WHERE player_id = ?').run(from, before.previous_position, playerId);
      const event = emit('shield_block', { source: playerId, target: victim.player_id, from, to });
      db.prepare('UPDATE snakes.heist_profiles SET revision = revision + 1 WHERE player_id = ?').run(victim.player_id);
      return { ...event, blocked: true };
    }
    const victimRun = active(victim.player_id);
    const loose = victimRun && victimRun.loot > 0;
    const amount = loose ? Math.min(20, victimRun.loot) : Math.min(10, Math.max(0, victim.coins));
    if (loose) {
      db.prepare('UPDATE snakes.heist_runs SET loot = loot - ? WHERE id = ?').run(amount, victimRun.id);
      const attackerRun = active(playerId);
      db.prepare('UPDATE snakes.heist_runs SET loot = loot + ? WHERE id = ?').run(amount, attackerRun.id);
    } else {
      db.prepare('UPDATE snakes.heist_profiles SET coins = coins - ? WHERE player_id = ?').run(amount, victim.player_id);
      db.prepare('UPDATE snakes.heist_profiles SET coins = coins + ? WHERE player_id = ?').run(amount, playerId);
    }
    db.prepare('UPDATE snakes.heist_profiles SET previous_position = position, position = 0, revision = revision + 1 WHERE player_id = ?').run(victim.player_id);
    db.prepare("INSERT INTO snakes.heist_points (player_id, week, kind, points) VALUES (?, ?, 'bump', 10)").run(playerId, week);
    return emit('bump', { source: playerId, target: victim.player_id, from: to, to: 0, amount, detail: loose ? 'loot' : 'coins' });
  }
  return { board, shop, itemAction, destination, beforeMove, arrive, emit, validateTarget };
};
