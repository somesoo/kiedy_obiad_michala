'use strict';

// Prezent od Mikołaja: raz dziennie, o losowej porze między 9:00 a 15:00, w losowym
// pokoju (nigdy w Lobby) pojawia się prezent. Pierwsza osoba, która wejdzie do tego
// pokoju BEZ wpadki, dostaje punkty do tygodniowego rankingu.
//
// - Daje WYŁĄCZNIE punkty (heist_points, rodzaj 'gift'), nigdy coins — coins mogą z gry
//   tylko wypływać, a prezent bierze się z niczego.
// - Pora i pokój są losowane z góry (przy pierwszym żądaniu dnia), ale do chwili zrzutu
//   payload nie niesie ani pokoju, ani godziny — inaczej dałoby się czekać pod drzwiami.
// - Wartość rośnie z ryzykiem pokoju, żeby prezent w Biurze prezesa był pokusą, a nie
//   darmowym bonusem jak w Kuchni.
const WINDOW_START = 9 * 60;
const WINDOW_END = 15 * 60;
const POINTS = { 1: 25, 2: 35, 3: 30, 4: 45, 5: 60 };

module.exports = function createGift({ db, dateAt, now, random, E, slPlayHours }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS snakes.heist_gifts (
      day TEXT PRIMARY KEY, drop_at INTEGER, room INTEGER, points INTEGER NOT NULL DEFAULT 0,
      claimed_by INTEGER, claimed_at TEXT
    );
  `);

  // Okno zrzutu przycięte do godzin gry; dzień bez gry albo bez wspólnej części okna
  // dostaje wiersz bez prezentu (drop_at NULL), żeby nie losować go przy każdym żądaniu.
  function ensure(day = dateAt()) {
    if (db.prepare('SELECT 1 FROM snakes.heist_gifts WHERE day = ?').get(day)) return;
    const hours = slPlayHours();
    const weekend = [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());
    const lo = Math.max(WINDOW_START, hours.start * 60), hi = Math.min(WINDOW_END, hours.end * 60 - 30);
    if ((weekend && !hours.weekends) || hi <= lo) {
      db.prepare('INSERT OR IGNORE INTO snakes.heist_gifts (day) VALUES (?)').run(day);
      return;
    }
    const minute = random(lo, hi + 1);
    const room = random(1, 6);
    const dropAt = E.wallMs(day, Math.floor(minute / 60)) + (minute % 60) * 60_000;
    db.prepare('INSERT OR IGNORE INTO snakes.heist_gifts (day, drop_at, room, points) VALUES (?, ?, ?, ?)')
      .run(day, dropAt, room, POINTS[room]);
  }

  function today(day = dateAt()) {
    return db.prepare('SELECT * FROM snakes.heist_gifts WHERE day = ?').get(day);
  }

  // Wołane w transakcji akcji, po udanym wejściu (nie po wpadce, mrozie ani cofnięciu).
  // Warunek claimed_by IS NULL w UPDATE rozstrzyga wyścig dwóch osób w tej samej chwili.
  function claim(playerId, room, week, day = dateAt()) {
    const gift = today(day);
    if (!gift || gift.drop_at == null || gift.room !== room || gift.claimed_by != null || now() < gift.drop_at) return null;
    const won = db.prepare('UPDATE snakes.heist_gifts SET claimed_by = ?, claimed_at = ? WHERE day = ? AND claimed_by IS NULL')
      .run(playerId, new Date(now()).toISOString(), day);
    if (!won.changes) return null;
    db.prepare("INSERT INTO snakes.heist_points (player_id, week, kind, points) VALUES (?, ?, 'gift', ?)").run(playerId, week, gift.points);
    return { points: gift.points, room };
  }

  // Do chwili zrzutu tylko informacja, że prezent dziś będzie — bez pokoju i godziny.
  function payload(day = dateAt()) {
    const gift = today(day);
    if (!gift || gift.drop_at == null) return { status: 'none' };
    const window = { from: '9:00', to: '15:00' };
    if (now() < gift.drop_at) return { status: 'pending', window };
    const base = { room: gift.room, points: gift.points, dropped_at: new Date(gift.drop_at).toISOString(), window };
    if (gift.claimed_by == null) return { status: 'dropped', ...base };
    const who = db.prepare('SELECT nickname FROM players WHERE id = ?').get(gift.claimed_by);
    return { status: 'claimed', ...base, claimed_by: gift.claimed_by, claimed_by_name: who ? who.nickname : null };
  }

  return { ensure, claim, payload, POINTS };
};
