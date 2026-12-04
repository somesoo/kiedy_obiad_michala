'use strict';

const E = require('./heist-engine');

module.exports = function createOfficeMap({ db, dateAt }) {
  db.exec(`CREATE TABLE IF NOT EXISTS snakes.heist_maps (
    week TEXT PRIMARY KEY, activity_from TEXT NOT NULL, activity_to TEXT NOT NULL,
    active_players INTEGER NOT NULL, layout TEXT NOT NULL
  )`);
  if (!db.prepare('PRAGMA snakes.table_info(heist_runs)').all().some(c => c.name === 'is_demo')) {
    db.exec('ALTER TABLE snakes.heist_runs ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0');
  }
  const hasWordle = !!db.prepare("SELECT 1 FROM main.sqlite_master WHERE type='table' AND name='games'").get();
  function activity(day) {
    const from = E.addDays(day, -6);
    const wordle = hasWordle ? "UNION SELECT player_id FROM main.games WHERE played_on BETWEEN ? AND ? AND COALESCE(guesses,'[]')<>'[]'" : '';
    const args = [from, day, from, day, ...(hasWordle ? [from, day] : [])];
    const n = Number(db.prepare(`SELECT COUNT(*) n FROM (
      SELECT player_id FROM sl_moves WHERE move_date BETWEEN ? AND ?
      UNION SELECT player_id FROM snakes.heist_runs WHERE day BETWEEN ? AND ? AND is_demo = 0 AND (room > 0 OR banked > 0 OR status = 'caught')
      ${wordle}
    )`).get(...args).n);
    return { n, from, to: day };
  }
  function get(day = dateAt()) {
    const week = E.weekOf(day);
    const existing = db.prepare('SELECT layout FROM snakes.heist_maps WHERE week = ?').get(week);
    const oldLayout = existing ? JSON.parse(existing.layout) : null;
    if (oldLayout && oldLayout.version >= 6) return oldLayout;
    // SAVEPOINT składa się zarówno z transakcją ruchu, jak i zwykłym odczytem.
    // Układ i przestawienie pionków muszą zapisać się razem, także po restarcie.
    db.exec('SAVEPOINT install_heist_map');
    try {
      const a = oldLayout ? { n: oldLayout.active_players, from: oldLayout.activity_from, to: oldLayout.activity_to } : activity(day), board = { ...E.buildOffice(a.n), week, activity_from: a.from, activity_to: a.to };
      // v3, v4 i v5 mają te same id i pojemności pokoi; zmieniają się tylko połączenia
      // i nazwy, więc wystarczy podmienić układ tygodnia bez przestawiania pionków.
      if (oldLayout && oldLayout.version >= 3 && oldLayout.version <= 5) {
        db.prepare('UPDATE snakes.heist_maps SET layout=? WHERE week=?').run(JSON.stringify(board),week);
        db.exec('UPDATE snakes.heist_profiles SET revision=revision+1');
        db.exec('RELEASE install_heist_map');
        return board;
      }
      const previous = existing || db.prepare('SELECT layout FROM snakes.heist_maps WHERE week < ? ORDER BY week DESC LIMIT 1').get(week);
      const legacyLevel = [0, 1, 2, 3, 2, 1, 4, 5, 2];
      const oldNodes = previous ? JSON.parse(previous.layout).nodes : E.OFFICE.map(n => ({ ...n, level: legacyLevel[n.id], lane: E.OFFICE.filter(m => legacyLevel[m.id] === legacyLevel[n.id] && m.id < n.id).length }));
      const remap = oldId => {
        const old = oldNodes[oldId] || oldNodes[0];
        return Math.min(old.level, board.nodes.length - 1);
      };
      for (const p of db.prepare('SELECT player_id, position, previous_position FROM snakes.heist_profiles').all()) {
        db.prepare('UPDATE snakes.heist_profiles SET position = ?, previous_position = ?, revision = revision + 1 WHERE player_id = ?')
          .run(remap(p.position), remap(p.previous_position), p.player_id);
      }
      for (const node of board.nodes.filter(n => !n.safe)) {
        const crowded = db.prepare('SELECT player_id FROM snakes.heist_profiles WHERE position = ? ORDER BY player_id').all(node.id);
        for (const p of crowded.slice(node.capacity)) db.prepare('UPDATE snakes.heist_profiles SET position = 0, previous_position = 0, revision = revision + 1 WHERE player_id = ?').run(p.player_id);
      }
      if (!previous || oldLayout) {
        for (const step of db.prepare('SELECT run_id, step, node FROM snakes.heist_steps').all()) {
          db.prepare('UPDATE snakes.heist_steps SET node = ? WHERE run_id = ? AND step = ?').run(remap(step.node), step.run_id, step.step);
        }
        for (const e of db.prepare('SELECT id, from_node, to_node FROM snakes.heist_social_events').all()) {
          db.prepare('UPDATE snakes.heist_social_events SET from_node = ?, to_node = ? WHERE id = ?')
            .run(e.from_node == null ? null : remap(e.from_node), e.to_node == null ? null : remap(e.to_node), e.id);
        }
      }
      db.prepare('INSERT INTO snakes.heist_maps (week, activity_from, activity_to, active_players, layout) VALUES (?, ?, ?, ?, ?) ON CONFLICT(week) DO UPDATE SET layout=excluded.layout')
        .run(week, a.from, a.to, a.n, JSON.stringify(board));
      db.exec('RELEASE install_heist_map');
      return board;
    } catch (e) { db.exec('ROLLBACK TO install_heist_map'); db.exec('RELEASE install_heist_map'); throw e; }
  }
  return { get, activity };
};
