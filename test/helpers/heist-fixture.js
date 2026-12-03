'use strict';
const { DatabaseSync } = require('node:sqlite');
function fixture(t, { legacyPowerups = [], legacyTickets = 0, recentMoves = [], wordleGames = [] } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`ATTACH DATABASE ':memory:' AS snakes;
    CREATE TABLE players (id INTEGER PRIMARY KEY, nickname TEXT, token TEXT);
    CREATE TABLE snakes.sl_state (player_id INTEGER PRIMARY KEY, balance INTEGER DEFAULT 0, total_points INTEGER DEFAULT 0, laps INTEGER DEFAULT 0, abs_pos INTEGER DEFAULT 0, avatar_updated_at TEXT, office_bonus_date TEXT);
    CREATE TABLE snakes.sl_moves (id INTEGER PRIMARY KEY, player_id INTEGER, move_date TEXT);
    CREATE TABLE snakes.sl_inventory (player_id INTEGER, type TEXT, qty INTEGER);
    CREATE TABLE snakes.sl_meta (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO players VALUES (1, 'Ala', 'same-token'), (2, 'Bartek', 'token-2'), (3, 'Celina', 'token-3'), (4, 'Darek', 'token-4');
    INSERT INTO sl_state (player_id, balance, total_points, laps, abs_pos) VALUES (1, 150, 400, 2, 95), (2, -25, 80, 0, 19), (3, 0, 0, 0, 0), (4, 10, 10, 0, 1);
    INSERT INTO sl_inventory VALUES (1, 'double_move', 0);`);
  db.prepare("UPDATE sl_inventory SET qty=? WHERE player_id=1 AND type='double_move'").run(legacyTickets);
  for (const [player, kind, qty] of legacyPowerups) db.prepare('INSERT INTO sl_inventory VALUES (?, ?, ?)').run(player, kind, qty);
  for (const [player, day] of recentMoves) db.prepare('INSERT INTO sl_moves (player_id, move_date) VALUES (?, ?)').run(player, day);
  db.exec('CREATE TABLE games (player_id INTEGER, played_on TEXT, guesses TEXT)');
  for (const [player, day, guesses] of wordleGames) db.prepare('INSERT INTO games VALUES (?, ?, ?)').run(player, day, guesses);
  t.after(() => db.close());
  const transaction = fn => { db.exec('BEGIN'); try { const result = fn(); db.exec('COMMIT'); return result; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const ensureColumn = (table, column, definition) => {
    if (!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  };
  const slEnsureState = id => { db.prepare('INSERT OR IGNORE INTO sl_state (player_id) VALUES (?)').run(id); return db.prepare('SELECT * FROM sl_state WHERE player_id = ?').get(id); };
  const slMetaGet = key => (db.prepare('SELECT value FROM sl_meta WHERE key = ?').get(key) || {}).value;
  const slMetaSet = (key, value) => db.prepare('INSERT INTO sl_meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
  const crowning = require('../../lib/crowning')({ db, ensureColumn, slAvatarUrl: () => null });
  crowning.initSchema();
  // Prawdziwy katalog kostiumów: garderoba Skoku płaci coins Skoku przez costumes.slBuyWith.
  const costumes = require('../../lib/costumes')({ db, transaction: fn => fn(), slLogActivity: () => {}, slEnsureState: id => slEnsureState(id),
    slMetaGet: key => slMetaGet(key), slMetaSet: (key, value) => slMetaSet(key, value), activeSeasonId: () => 'heist', seasonLabel: id => id });
  costumes.initSchema();
  let ms = Date.parse('2026-11-23T10:00:00+01:00'), randomValue = 99, snapshots = 0;
  const emitted = [];
  let hours = { ...require('../../lib/time').DEFAULT_PLAY_HOURS };
  const heist = require('../../lib/heist')({
    db, transaction, crowning, slEnsureState, slMetaGet, slMetaSet,
    slCurrentBoard: () => ({ id: 'klasyka' }), slSeasonLabel: () => 'Klasyka', slSeasonMoveFloor: () => 0, slTileOf: abs => abs % 49,
    seasonal: { candyMap: () => null, candyPrizeWinners: () => ({ prize: null }) },
    costumes,
    slAvatarUrl: () => null, slPlayHours: () => ({
      start: Number(slMetaGet('play_start_hour') ?? hours.start),
      end: Number(slMetaGet('play_end_hour') ?? hours.end),
      weekends: slMetaGet('play_weekends') == null ? hours.weekends : slMetaGet('play_weekends') === '1',
    }),
    office: { statusFor: () => null }, wordle: { todayStatus: () => ({ status: 'todo' }) },
    backups: { snapshot: () => { snapshots++; } },
    slEmit: (type, build) => emitted.push({ type, payload: build() }),
    now: () => ms, random: (min, max) => typeof randomValue === 'function' ? randomValue(min, max) : Math.min(max - 1, Math.max(min, randomValue)),
  });
  heist.migrate();
  let seq = 0;
  const act = (id, action, data = {}) => {
    const g = heist.state(id);
    return heist.action(id, { request_id: `test_action_${++seq}`, revision: g.me.revision, run_id: g.run && g.run.id, action, ...data });
  };
  return { db, heist, crowning, costumes, transaction, act, slMetaSet, emitted, get snapshots() { return snapshots; },
    clock: iso => { ms = Date.parse(iso); }, random: n => { randomValue = n; }, hours: h => {
      hours = h;
      slMetaSet('play_start_hour', h.start); slMetaSet('play_end_hour', h.end); slMetaSet('play_weekends', h.weekends ? '1' : '0');
    } };
}

module.exports = { fixture };
