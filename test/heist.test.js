'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const E = require('../lib/heist-engine');

const { fixture } = require('./helpers/heist-fixture');

test('new game starts from zero, exchanges old tickets once, preserves the old season and every coronation', t => {
  const f = fixture(t, { legacyTickets: 2 });
  const before = f.db.prepare('SELECT * FROM sl_state').all();
  assert.equal(f.heist.state(1).me.coins, 20);
  assert.equal(f.heist.state(1).me.tickets, 0);
  assert.equal(f.heist.state(2).me.coins, 0);
  assert.equal(f.heist.state(3).crowning.me.place, 4);
  assert.equal(f.heist.state(2).crowning.source, 'snakes');
  assert.equal(f.db.prepare('SELECT token FROM players WHERE id = 1').get().token, 'same-token');
  f.heist.migrate();
  assert.equal(f.snapshots, 1);
  assert.equal(f.heist.state(1).me.coins, 20);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM sl_season_closures').get().n, 1);
  assert.deepEqual(f.db.prepare('SELECT * FROM sl_state').all(), before);
});

test('unseen coronations form a queue and a future acknowledgement cannot skip it', t => {
  const f = fixture(t);
  const second = f.crowning.archiveSeason({ board: 'test', name: 'Kolejny sezon', moveFloor: 0, tileOf: x => x, includeAll: true });
  f.crowning.markSeen(2, second.id);
  assert.equal(f.heist.pendingCrown(2).closure_id, 1);
  f.crowning.markSeen(2, 1);
  assert.equal(f.heist.pendingCrown(2).closure_id, second.id);
  f.crowning.markSeen(2, second.id);
  assert.equal(f.heist.pendingCrown(2), null);
  assert.ok(f.heist.pendingCrown(1));
});

test('duplicate requests, old revisions and old run IDs cannot duplicate loot', t => {
  const f = fixture(t);
  f.act(1, 'start');
  const g = f.heist.state(1);
  const request = { action: 'explore', style: 'careful', run_id: g.run.id, revision: g.me.revision, request_id: 'repeat_request_123' };
  const result = f.heist.action(1, request);
  assert.deepEqual(f.heist.action(1, request), result);
  assert.equal(f.heist.state(1).run.room, 1);
  assert.throws(() => f.heist.action(1, { ...request, request_id: 'new_request_456' }), /Stan gry/);
  f.act(1, 'bank');
  assert.equal(f.heist.state(1).me.coins, result.amount);
  assert.equal(f.heist.state(1).me.points, result.amount);
  f.clock('2026-11-24T10:00:00+01:00');
  f.act(1, 'start');
  assert.throws(() => f.act(1, 'explore', { style: 'careful', run_id: g.run.id }), /zakończył/);
});

test('getting caught saves a quarter; smoke saves sixty percent of the carried bag; fifth room banks automatically', t => {
  const f = fixture(t);
  f.act(1, 'start'); f.act(1, 'explore', { style: 'careful' });
  const loot = f.heist.state(1).run.loot;
  f.random(0);
  const caught = f.act(1, 'explore', { style: 'bold' });
  assert.equal(caught.amount, Math.floor(loot / 4));
  assert.equal(f.heist.state(1).run, null);
  f.random(99); f.act(2, 'start'); f.act(2, 'explore', { style: 'careful' });
  const protectedLoot = f.heist.state(2).run.loot;
  f.act(2, 'gadget', { gadget: 'smoke' }); f.random(0);
  assert.equal(f.act(2, 'explore', { style: 'bold' }).amount, Math.floor(protectedLoot * .6));
  f.random(99); f.act(3, 'start');
  let last;
  for (let i = 0; i < 5; i++) last = f.act(3, 'explore', { style: 'bold' });
  assert.equal(last.kind, 'jackpot');
  assert.equal(f.heist.state(3).me.points, last.amount);
  assert.equal(f.heist.state(3).run, null);
});

const playRun = (f, id) => { f.act(id, 'start'); f.act(id, 'explore', { style: 'careful' }); f.act(id, 'bank'); };

test('three free heists a day; Wordle gives coins without points or an extra heist', t => {
  const f = fixture(t);
  f.transaction(() => f.heist.grantWordle(1));
  assert.equal(f.heist.state(1).me.coins, 10);
  assert.equal(f.heist.state(1).me.points, 0);
  assert.equal(f.heist.state(1).me.tickets, 0);
  for (let i = 0; i < E.DAILY_RUNS; i++) playRun(f, 1);
  const g = f.heist.state(1);
  assert.equal(g.daily.used, 3);
  assert.equal(g.daily.remaining, 0);
  assert.equal(g.daily.can_buy_extra, true);
  const coins = g.me.coins;
  assert.throws(() => f.act(1, 'start'), /Darmowe skoki wykorzystane/);
  f.transaction(() => f.heist.grantWordle(1));
  assert.throws(() => f.act(1, 'start'), /Darmowe skoki wykorzystane/);
  f.clock('2026-11-24T10:00:00+01:00');
  assert.equal(f.heist.state(1).daily.remaining, E.DAILY_RUNS);
  assert.equal(f.heist.state(1).daily.can_buy_extra, false);
  f.act(1, 'start');
  f.clock('2026-11-30T10:00:00+01:00');
  assert.equal(f.heist.state(1).me.coins, coins + 10);
  assert.equal(f.heist.state(1).me.points, 0);
});

test('a fourth heist costs coins, starts at once, only once a day and never on credit', t => {
  const f = fixture(t);
  assert.throws(() => f.act(1, 'start', { buy_extra: true }), /darmowy skok/);
  for (let i = 0; i < E.DAILY_RUNS; i++) playRun(f, 1);
  // Brak coins: nic nie pobrane, wejście nie kupione.
  f.db.prepare('UPDATE heist_profiles SET coins = ? WHERE player_id = 1').run(E.EXTRA_RUN_PRICE - 1);
  assert.throws(() => f.act(1, 'start', { buy_extra: true }), /Za mało coins/);
  assert.equal(f.heist.state(1).me.coins, E.EXTRA_RUN_PRICE - 1);
  assert.equal(f.heist.state(1).daily.allowed, E.DAILY_RUNS);
  f.db.prepare('UPDATE heist_profiles SET coins = ? WHERE player_id = 1').run(E.EXTRA_RUN_PRICE + 5);
  const bought = f.act(1, 'start', { buy_extra: true });
  assert.equal(bought.bought, E.EXTRA_RUN_PRICE);
  const g = f.heist.state(1);
  assert.equal(g.me.coins, 5);
  assert.ok(g.run, 'the bought heist starts immediately');
  assert.equal(g.daily.allowed, E.MAX_RUNS);
  assert.equal(g.daily.can_buy_extra, false);
  // Zakup nie daje punktów — punkty przychodzą tylko z łupu.
  const points = g.me.points;
  f.act(1, 'explore', { style: 'careful' }); f.act(1, 'bank');
  assert.ok(f.heist.state(1).me.points > points);
  f.db.prepare('UPDATE heist_profiles SET coins = 500 WHERE player_id = 1').run();
  assert.throws(() => f.act(1, 'start', { buy_extra: true }), /Wróć jutro/);
  assert.throws(() => f.act(1, 'start'), /Wróć jutro/);
  assert.equal(f.heist.state(1).me.coins, 500);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM heist_activity WHERE kind = 'extra_run'").get().n, 1);
  // Nowy dzień: znów trzy darmowe, dokupienie od zera.
  f.clock('2026-11-24T10:00:00+01:00');
  const next = f.heist.state(1).daily;
  assert.equal(next.allowed, E.DAILY_RUNS);
  assert.equal(next.extra_bought, 0);
});

test('the Heist wardrobe sells only Heist costumes for Heist coins and wears them at once', t => {
  const f = fixture(t);
  const shop = f.heist.state(1).wardrobe.items;
  const forSale = shop.filter(i => i.season === 'heist');
  assert.ok(forSale.length >= 8);
  assert.ok(!shop.some(i => i.season === 'klasyka' && !i.owned), 'old season costumes are not for sale');
  const hat = forSale.find(i => i.id === 'santa_hat');
  // Saldo węży (sl_state.balance = 150 u gracza 1) nie płaci za garderobę Skoku.
  assert.throws(() => f.act(1, 'costume', { item: 'santa_hat' }), /Za mało coins/);
  assert.equal(f.db.prepare('SELECT balance FROM sl_state WHERE player_id = 1').get().balance, 150);
  f.db.prepare('UPDATE heist_profiles SET coins = ? WHERE player_id = 1').run(hat.price + 7);
  const points = f.heist.state(1).me.points;
  assert.equal(f.act(1, 'costume', { item: 'santa_hat' }).kind, 'costume');
  const g = f.heist.state(1);
  assert.equal(g.me.coins, 7);
  assert.equal(g.me.points, points);
  assert.equal(g.me.costume.hat, 'santa_hat');
  assert.equal(f.db.prepare('SELECT balance FROM sl_state WHERE player_id = 1').get().balance, 150);
  assert.throws(() => f.act(1, 'costume', { item: 'santa_hat' }), /już masz/);
  for (const item of ['golden_laurel', 'candy_hunter_prize', 'beret', 'nope']) {
    f.db.prepare('UPDATE heist_profiles SET coins = 1000 WHERE player_id = 1').run();
    assert.throws(() => f.act(1, 'costume', { item }));
    assert.equal(f.heist.state(1).me.coins, 1000, `${item} must not cost anything`);
  }
  // Garderoba działa też poza godzinami gry, jak tytuły.
  f.clock('2026-11-23T21:00:00+01:00');
  f.act(1, 'costume', { item: 'loot_bag' });
  assert.equal(f.heist.state(1).me.costume.gadget, 'loot_bag');
});

test('after downtime, auto-banking belongs to the original week and every participant keeps an unseen finale', t => {
  const f = fixture(t);
  f.crowning.markSeen(1, 1); f.crowning.markSeen(2, 1);
  f.act(1, 'start'); f.act(1, 'explore', { style: 'careful' });
  const loot = f.heist.state(1).run.loot;
  f.act(2, 'start');
  f.clock('2026-12-07T10:00:00+01:00');
  f.heist.settle(); f.heist.settle();
  const g = f.heist.state(1);
  assert.equal(g.me.coins, loot);
  assert.equal(g.me.points, 0);
  assert.equal(g.crowning.source, 'heist');
  assert.equal(g.crowning.key, '2026-11-23');
  assert.equal(g.crowning.me.total_points, loot);
  assert.equal(f.heist.pendingCrown(2).me.place, 2);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM snakes.heist_results').get().n, 2);
});

test('a shared-vault reward is granted once, including to someone who joins after opening', t => {
  const f = fixture(t);
  f.slMetaSet('heist_vault_goal', 100);
  f.act(1, 'start');
  for (let i = 0; i < 5; i++) f.act(1, 'explore', { style: 'bold' });
  let g = f.heist.state(1);
  assert.ok(g.week.unlocked_at);
  assert.equal(g.me.coins, g.me.points + 50);
  f.act(2, 'start');
  assert.equal(f.heist.state(2).me.coins, 50);
  f.heist.settle(); g = f.heist.state(1);
  assert.equal(g.me.coins, g.me.points + 50);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM snakes.heist_vault_rewards').get().n, 2);
});

test('one gadget and one prank per target per day; public activity never contains the target', t => {
  const f = fixture(t);
  f.act(1, 'start'); f.act(2, 'start'); f.act(3, 'start');
  f.db.exec('UPDATE snakes.heist_profiles SET position = 2 WHERE player_id = 2');
  f.act(1, 'gadget', { gadget: 'prank', target_id: 2 });
  const target = f.heist.state(2);
  assert.equal(target.run.prank, true);
  const normal = E.options(E.roomPlan(target.server_date,1,0));
  assert.equal(target.run.options[1].risk, normal[1].risk + 8);
  assert.throws(() => f.act(1, 'gadget', { gadget: 'scanner' }), /wykorzystany/);
  assert.throws(() => f.act(3, 'gadget', { gadget: 'prank', target_id: 2 }), /już dziś/);
  f.act(2, 'explore', { style: 'careful', to_node: 1 });
  assert.equal(f.heist.state(2).run.prank, false);
  f.db.exec('UPDATE snakes.heist_profiles SET position = 2 WHERE player_id = 2');
  assert.throws(() => f.act(3, 'gadget', { gadget: 'prank', target_id: 2 }), /już dziś/);
  const event = f.heist.state(1).activity.find(a => a.kind === 'prank');
  assert.deepEqual(Object.keys(event).sort(), ['amount', 'created_at', 'day', 'id', 'kind', 'nickname', 'player_id'].sort());
});

test('scanner advertises its real risk, spent coins do not affect points, and closed hours reject play', t => {
  const f = fixture(t);
  f.act(1, 'start');
  const old = f.heist.state(1).run.options[1].risk;
  f.act(1, 'gadget', { gadget: 'scanner' });
  assert.equal(f.heist.state(1).run.options[1].risk, Math.max(0, old - 15));
  f.act(1, 'explore', { style: 'bold' });
  assert.equal(f.heist.state(1).run.scan, 0);
  f.act(1, 'bank');
  f.db.prepare('UPDATE snakes.heist_profiles SET coins = 1000 WHERE player_id = 1').run();
  const points = f.heist.state(1).me.points;
  f.act(1, 'cosmetic', { item: 'master' });
  assert.equal(f.heist.state(1).me.coins, 100);
  assert.equal(f.heist.state(1).me.points, points);
  f.clock('2026-11-24T07:59:00+01:00');
  assert.throws(() => f.act(1, 'start'), /godzinach/);
  f.clock('2026-11-28T10:00:00+01:00');
  assert.throws(() => f.act(1, 'start'), /godzinach/);
});

test('Warsaw weeks and closing times are correct across year and DST boundaries', () => {
  assert.equal(E.weekOf('2027-01-01'), '2026-12-28');
  assert.equal(E.weekOf('2026-11-29'), '2026-11-23');
  assert.equal(new Date(E.weekCloses('2026-10-19', { end: 16, weekends: false })).toISOString(), '2026-10-23T14:00:00.000Z');
  assert.equal(new Date(E.weekCloses('2026-10-26', { end: 16, weekends: false })).toISOString(), '2026-10-30T15:00:00.000Z');
  assert.equal(E.isOpen(Date.parse('2026-11-23T16:00:00+01:00'), { start: 8, end: 16, weekends: false }), false);
  assert.deepEqual(E.dailyPlan('2026-11-23'), E.dailyPlan('2026-11-23'));
});

test('8–20 weekdays gates heists and attacks and banks unfinished loot at closing', t => {
  const f = fixture(t);
  f.clock('2026-11-23T07:59:59+01:00');
  assert.equal(f.heist.state(1).open, false);
  assert.throws(() => f.act(1, 'start'), /godzinach/);
  f.clock('2026-11-23T08:00:00+01:00');
  assert.equal(f.heist.state(1).open, true);
  f.act(1, 'start');
  f.act(1, 'explore', {style:'careful',to_node:2});
  const loot = f.heist.state(1).run.loot;
  f.clock('2026-11-23T19:59:59+01:00');
  assert.ok(f.heist.state(1).run);
  assert.equal(f.heist.state(1).open, true);
  f.clock('2026-11-23T20:00:00+01:00');
  const closed = f.heist.state(1);
  assert.equal(closed.open, false);
  assert.equal(closed.run, null);
  assert.equal(closed.me.coins, loot);
  for (const [action, extra] of [['start',{}],['explore',{style:'careful',to_node:3}],['attack',{item:'curse',target_id:2}],['buy',{item:'freeze'}],['gadget',{gadget:'prank',target_id:2}]]) {
    assert.throws(() => f.act(1, action, extra), /godzinach/);
  }
  for (const day of ['2026-11-28','2026-11-29']) {
    f.clock(`${day}T12:00:00+01:00`);
    assert.equal(f.heist.state(2).open, false);
    assert.throws(() => f.act(2, 'start'), /godzinach/);
  }
});

test('hours migration replaces old overrides once and preserves settled weeks', t => {
  const f = fixture(t);
  f.heist.state(1);
  f.hours({start:0,end:24,weekends:true});
  f.db.prepare('DELETE FROM sl_meta WHERE key=?').run('play_hours_weekdays_8_20_v1');
  f.db.prepare('UPDATE snakes.heist_weeks SET closes_at=?').run(E.wallMs('2026-11-29',24));
  f.db.prepare('INSERT INTO snakes.heist_weeks(week,closes_at,closed_at,goal) VALUES (?,?,?,?)').run('2026-11-16',123,'2026-11-20T15:00:00Z',400);
  f.heist.migrate();
  const s = f.heist.state(1);
  assert.deepEqual(s.hours, {start:8,end:20,weekends:false});
  assert.equal(s.week.closes_at, E.wallMs('2026-11-27',20));
  assert.equal(f.db.prepare('SELECT closes_at FROM snakes.heist_weeks WHERE week=?').get('2026-11-16').closes_at,123);
  f.hours({start:9,end:18,weekends:false});
  f.heist.migrate();
  assert.equal(f.heist.state(1).hours.end,18,'restart preserves later administrator settings');
});

test('inactive historical accounts do not inflate the shared goal', t => {
  const f = fixture(t,{recentMoves:[[1,'2026-11-20'],[2,'2026-11-21'],[3,'2026-08-01']]});
  assert.equal(f.heist.state(1).week.goal, 2 * E.VAULT_PER_PLAYER);
});

test('shared-vault and weekly Discord events are emitted once after settlement', t => {
  const f = fixture(t);
  f.slMetaSet('heist_vault_goal', 100);
  f.act(1, 'start');
  for (let i = 0; i < 5; i++) f.act(1, 'explore', { style: 'bold' });
  f.heist.notify(); f.heist.notify();
  assert.equal(f.emitted.filter(e => e.type === 'heist_vault').length, 1);
  f.clock('2026-11-30T10:00:00+01:00');
  f.heist.settle(); f.heist.notify(); f.heist.notify();
  assert.equal(f.emitted.filter(e => e.type === 'heist_weekly').length, 1);
  assert.deepEqual(f.emitted[0].payload.allowed_mentions, { parse: [] });
});

test('a collision sends the opponent to Lobby, transfers carried loot and awards points exactly once', t => {
  const f = fixture(t);
  f.act(1, 'start'); f.act(1, 'explore', { style: 'careful', to_node: 2 });
  const victim = f.heist.state(1), initialLoot = victim.run.loot;
  f.act(2, 'start');
  const attacker = f.heist.state(2);
  const request = { action: 'explore', style: 'careful', to_node: 2, bump_target: 1,
    revision: attacker.me.revision, run_id: attacker.run.id, request_id: 'collision_request_123' };
  const result = f.heist.action(2, request);
  assert.equal(result.bump.kind, 'bump');
  assert.equal(f.heist.state(1).me.position, 0);
  assert.equal(f.heist.state(1).run.loot, initialLoot - 20);
  assert.equal(f.heist.state(2).run.loot, result.amount + 20);
  assert.equal(f.heist.state(2).me.points, 10);
  assert.deepEqual(f.heist.action(2, request), result);
  assert.equal(f.heist.state(2).me.points, 10);
  assert.equal(f.heist.state(1).run.loot + f.heist.state(2).run.loot, initialLoot + result.amount);
  assert.throws(() => f.heist.action(1, { action: 'explore', style: 'careful', to_node: 2,
    revision: victim.me.revision, run_id: victim.run.id, request_id: 'stale_victim_123' }), /Stan gry/);
  f.act(2, 'bank');
  assert.equal(f.heist.state(2).me.points, result.amount + 20 + 10);
  assert.equal(f.heist.state(2).me.coins, result.amount + 20);
});

test('freezing is hidden until activation and consumes a real room entry without loot', t => {
  const f = fixture(t);
  f.act(1, 'start'); f.act(2, 'start');
  f.db.exec('UPDATE snakes.heist_profiles SET coins = 100 WHERE player_id = 1');
  f.act(1, 'buy', { item: 'freeze' });
  f.db.exec('UPDATE snakes.heist_profiles SET position = 2, previous_position = 0 WHERE player_id = 2');
  const revision = f.heist.state(2).me.revision;
  const cast = f.act(1, 'use', { item: 'freeze', target_id: 2 });
  assert.equal(cast.kind, 'attack_cast');
  const before = f.heist.state(2);
  assert.equal(before.me.revision, revision);
  assert.equal(before.board.events.find(e => e.kind === 'cast_freeze').target, null);
  assert.equal(before.board.events.find(e => e.kind === 'cast_freeze').detail, null);
  const frozen = f.act(2, 'explore', { style: 'careful', to_node: 1 });
  assert.equal(frozen.kind, 'frozen');
  assert.equal(f.heist.state(2).run.room, 1);
  assert.equal(f.heist.state(2).run.loot, 0);
  assert.equal(f.heist.state(2).me.position, 2);
  assert.equal(f.heist.state(2).run.steps[0].kind, 'frozen');
  assert.equal(f.heist.state(2).board.events.find(e => e.kind === 'freeze_fired').target, 2);
  f.act(2, 'explore', { style: 'careful', to_node: 1 });
  assert.equal(f.heist.state(2).run.room, 2);
  f.db.exec('UPDATE snakes.heist_profiles SET position = 2 WHERE player_id = 2');
  f.act(1, 'buy', { item: 'freeze' });
  assert.throws(() => f.act(1, 'use', { item: 'freeze', target_id: 2 }), /limit/);
});

test('a private shield blocks one spell without a pending effect and also blocks collisions', t => {
  const f = fixture(t);
  f.db.exec('UPDATE snakes.heist_profiles SET coins = 200');
  f.act(1, 'start'); f.act(2, 'start');
  f.act(2, 'explore', { style: 'careful', to_node: 2 });
  f.act(2, 'buy', { item: 'shield' }); f.act(2, 'use', { item: 'shield' });
  assert.equal(f.heist.state(2).shop.shield, true);
  assert.equal(f.heist.state(1).board.players.find(p => p.player_id === 2).has_shield, undefined);
  f.act(1, 'buy', { item: 'curse' });
  assert.equal(f.act(1, 'use', { item: 'curse', target_id: 2 }).kind, 'shield_block');
  assert.equal(f.heist.state(2).shop.shield, false);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM snakes.heist_effects WHERE status = 'pending'").get().n, 0);
  f.act(2, 'buy', { item: 'shield' }); f.act(2, 'use', { item: 'shield' });
  const loot = f.heist.state(2).run.loot;
  const result = f.act(1, 'explore', { style: 'careful', to_node: 2, bump_target: 2 });
  assert.equal(result.bump.blocked, true);
  assert.equal(f.heist.state(2).run.loot, loot);
  assert.equal(f.heist.state(1).me.points, 0);
  assert.equal(f.heist.state(2).shop.shield, false);
});

for (const [index, variant] of ['alarm', 'half_loot', 'backtrack', 'pickpocket'].entries()) {
  test(`curse ${variant} has its actual effect and does not reveal its variant before firing`, t => {
    const f = fixture(t);
    f.db.exec('UPDATE snakes.heist_profiles SET coins = 100');
    f.act(1, 'start'); f.act(2, 'start'); f.act(2, 'explore', { style: 'careful', to_node: 2 });
    f.act(1, 'buy', { item: 'curse' });
    f.random(index); f.act(1, 'use', { item: 'curse', target_id: 2 }); f.random(99);
    const before = f.heist.state(2);
    const hidden = before.board.events.find(e => e.kind === 'cast_curse');
    assert.equal(hidden.target, null); assert.equal(hidden.detail, null);
    const result = f.act(2, 'explore', { style: 'careful', to_node: 1 });
    assert.equal(result.curse, variant);
    assert.equal(f.heist.state(2).board.events.find(e => e.kind === 'curse_fired').detail, variant);
    if (variant === 'half_loot') assert.equal(result.amount, Math.floor(Math.min(99, before.run.options[0].max) / 2));
    if (variant === 'backtrack') {
      assert.equal(result.kind, 'curse_backtrack'); assert.equal(f.heist.state(2).me.position, 0);
      assert.equal(f.heist.state(2).run.loot, before.run.loot);
    }
    if (variant === 'pickpocket') {
      assert.equal(f.heist.state(2).me.coins, 75);
      assert.equal(f.heist.state(1).me.coins, 105);
    }
  });
}

test('old inventory migrates once; invalid destinations do not consume entry or scanner', t => {
  const f = fixture(t, { legacyPowerups: [[1, 'freeze', 2], [1, 'curse', 1], [1, 'shield', 1]] });
  assert.equal(f.heist.state(1).shop.items.find(i => i.id === 'freeze').qty, 2);
  f.heist.migrate();
  assert.equal(f.heist.state(1).shop.items.find(i => i.id === 'freeze').qty, 2);
  f.act(1, 'start'); f.act(1, 'gadget', { gadget: 'scanner' });
  assert.throws(() => f.act(1, 'explore', { style: 'careful', to_node: 7 }), /połączony/);
  assert.equal(f.heist.state(1).run.room, 0);
  assert.equal(f.heist.state(1).run.scan, 1);
  assert.equal(f.heist.state(1).me.position, 0);
});

test('Discord announces a cast without its target and never repeats it', t => {
  const f = fixture(t);
  f.act(1, 'start'); f.act(2, 'start'); f.act(2, 'explore', { style: 'careful', to_node: 2 }); f.db.exec('UPDATE snakes.heist_profiles SET coins = 100 WHERE player_id = 1'); f.act(1, 'buy', { item: 'freeze' });
  f.act(1, 'use', { item: 'freeze', target_id: 2 });
  f.heist.notify(); f.heist.notify();
  const events = f.emitted.filter(e => e.type === 'heist_spell');
  assert.equal(events.length, 1);
  assert.ok(events[0].payload.content.includes('Ala'));
  assert.ok(!events[0].payload.content.includes('Bartek'));
  assert.deepEqual(events[0].payload.allowed_mentions, { parse: [] });
});


test('map has exactly n+5 connected places and narrows toward the vault', () => {
  for (let n = 0; n <= 100; n++) {
    const b = E.buildOffice(n), seen = new Set([0]), queue = [0];
    assert.equal(b.nodes.reduce((sum, node) => sum + node.capacity, 0), n + 5);
    assert.equal(b.layer_sizes.at(-1), 1);
    b.layer_sizes.forEach((width, i) => { if (i) assert.ok(width <= b.layer_sizes[i - 1]); });
    // Połączenia są obustronne poza Biurem prezesa: z niego wychodzi się wszędzie,
    // a wchodzi tylko z Sekretariatu.
    for (const node of b.nodes) for (const next of node.links) {
      if (node.id !== E.CEO_ROOM) assert.ok(b.nodes[next].links.includes(node.id));
    }
    assert.deepEqual(b.nodes.filter(n => n.links.includes(E.CEO_ROOM)).map(n => n.id), [3]);
    assert.deepEqual(b.nodes[E.CEO_ROOM].links, [0, 1, 2, 3, 4]);
    while (queue.length) for (const next of b.nodes[queue.shift()].links) if (!seen.has(next)) { seen.add(next); queue.push(next); }
    assert.equal(seen.size, b.nodes.length);
  }
  assert.deepEqual(E.buildOffice(9).layer_sizes, [4, 3, 3, 2, 1]);
});

test('weekly map counts distinct real players over seven days, includes Wordle, and remains stable', t => {
  const f = fixture(t, { recentMoves: [[1, '2026-11-17'], [2, '2026-11-20'], [3, '2026-11-16'], [4, '2026-11-24']],
    wordleGames: [[2, '2026-11-23', '["test"]'], [3, '2026-11-22', '["test"]'], [4, '2026-11-23', '[]']] });
  let b = f.heist.state(1).board;
  assert.equal(b.active_players, 3); assert.equal(b.size, 8);
  assert.equal(b.activity_from, '2026-11-17'); assert.equal(b.activity_to, '2026-11-23');
  assert.ok(b.players.some(p => p.player_id === 3), 'Wordle-only player is visible');
  f.act(4, 'start'); f.act(4, 'explore', { style: 'careful' });
  f.db.exec('UPDATE snakes.heist_runs SET is_demo = 1 WHERE player_id = 4');
  assert.deepEqual(f.heist.state(1).board.nodes.map(n=>[n.id,n.capacity,n.links]), b.nodes.map(n=>[n.id,n.capacity,n.links]));
  f.db.exec("INSERT INTO sl_moves (player_id,move_date) VALUES (1,'2026-11-24')");
  f.db.exec('UPDATE snakes.heist_profiles SET position = 5, previous_position = 4 WHERE player_id = 1');
  f.clock('2026-11-30T10:00:00+01:00');
  b = f.heist.state(1).board;
  assert.equal(b.active_players, 2); assert.equal(b.size, 7);
  assert.ok(b.nodes[f.heist.state(1).me.position]);
  assert.equal(f.heist.state(1).me.coins, 0);
});

test('armed attacks require a connected neighboring room and invalid casts spend nothing', t => {
  const f = fixture(t, { recentMoves: [[1, '2026-11-23'], [2, '2026-11-23'], [3, '2026-11-23'], [4, '2026-11-23']] });
  f.db.exec('UPDATE snakes.heist_profiles SET coins = 200');
  f.db.exec('INSERT INTO snakes.heist_shields VALUES (2)');
  const before = f.heist.state(1);
  for (const position of [0, 5]) {
    f.db.prepare('UPDATE snakes.heist_profiles SET position = ? WHERE player_id = 2').run(position);
    assert.throws(() => f.act(1, 'attack', { item: 'freeze', target_id: 2 }), /poza zasięgiem/);
    assert.equal(f.heist.state(1).me.coins, before.me.coins);
    assert.equal(f.heist.state(1).me.revision, before.me.revision);
    assert.equal(f.heist.state(1).shop.items.find(i => i.id === 'freeze').qty, 0);
    assert.equal(f.heist.state(2).shop.shield, true);
  }
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM snakes.heist_effects').get().n, 0);
  f.db.prepare('UPDATE snakes.heist_profiles SET position = 2 WHERE player_id = 2').run();
  const request = { action: 'attack', item: 'freeze', target_id: 2, revision: before.me.revision, request_id: 'atomic_cast_12345' };
  const result = f.heist.action(1, request);
  assert.equal(result.kind, 'shield_block'); assert.equal(result.cost, 30);
  assert.deepEqual(f.heist.action(1, request), result);
  assert.equal(f.heist.state(1).me.coins, 170);
  assert.equal(f.heist.state(2).shop.shield, false);
  // Sekretariat nie ma przejścia do Sali konferencyjnej.
  f.db.prepare('UPDATE snakes.heist_profiles SET position = 3 WHERE player_id = 1').run();
  assert.throws(() => f.act(1, 'attack', { item: 'curse', target_id: 2 }), /poza zasięgiem/);
});


test('tier two with capacity three: two occupants leave room; only a full room causes a bump', t => {
  const f = fixture(t, { recentMoves: Array.from({length:9}, (_,i)=>[i+1,'2026-11-23']) });
  for (const id of [1,2,3,4]) f.act(id, 'start');
  f.db.exec('UPDATE snakes.heist_profiles SET position=2 WHERE player_id IN (2,3)');
  f.db.exec('UPDATE snakes.heist_profiles SET position=4 WHERE player_id=1');
  assert.equal(f.heist.state(1).board.nodes[2].capacity, 3);
  assert.equal(f.heist.state(1).board.nodes[2].full, false);
  const entry = f.act(1, 'explore', {style:'careful',to_node:2,bump_target:2});
  assert.equal(entry.bump, null);
  assert.equal(f.heist.state(2).me.position, 2);
  assert.equal(f.heist.state(3).me.position, 2);
  f.db.exec('UPDATE snakes.heist_profiles SET position=4 WHERE player_id=1');
  f.db.exec('UPDATE snakes.heist_profiles SET position=2 WHERE player_id=4');
  assert.equal(f.heist.state(1).board.nodes[2].full, true);
  const collision = f.act(1, 'explore', {style:'careful',to_node:2,bump_target:2});
  assert.equal(collision.bump.kind, 'bump');
  assert.equal(f.heist.state(2).me.position, 0);
  assert.equal(collision.bump.from_node, 2);
  assert.equal(collision.bump.to_node, 0);
  for (const id of [1,2,3,4]) {
    assert.equal(f.heist.state(id).board.players.find(p=>p.player_id===2).position, 0);
  }
  assert.equal(f.heist.state(2).run.room, 0, 'being bumped does not spend an entry or end the victim’s heist');
  f.act(2, 'explore', {style:'careful',to_node:4});
  assert.equal(f.heist.state(2).me.position, 4, 'the victim can continue from Lobby with their remaining entries');
  assert.equal(f.heist.state(1).board.players.filter(p=>p.position===2).length, 3);
});

test('bumping a banked opponent sends them to Lobby without reopening their heist or losing banked points', t => {
  const f = fixture(t);
  f.act(2, 'start');
  f.act(2, 'explore', {style:'careful',to_node:2});
  f.act(2, 'bank');
  f.act(1, 'start');
  // Do prezesa: z Sekretariatu i dopiero jako trzecie wejście.
  f.db.exec('UPDATE snakes.heist_profiles SET position=3 WHERE player_id=1');
  f.db.exec("UPDATE snakes.heist_runs SET room=2 WHERE player_id=1 AND status='active'");
  f.db.exec('UPDATE snakes.heist_profiles SET position=5 WHERE player_id=2');
  const before = f.heist.state(2);
  const result = f.act(1, 'explore', {style:'careful',to_node:5,bump_target:2});
  const after = f.heist.state(2);
  assert.equal(result.bump.to_node, 0);
  assert.equal(after.me.position, 0);
  assert.equal(after.run, null);
  assert.equal(after.me.points, before.me.points);
  assert.equal(after.me.coins, before.me.coins - result.bump.amount);
  assert.equal(result.bump.detail, 'coins');
  assert.deepEqual(after.runs, before.runs);
});

test('a shield never overfills a room, and protected occupants cannot be bumped past daily limits', t => {
  const f = fixture(t);
  f.act(1,'start'); f.act(2,'start');
  f.db.exec('UPDATE snakes.heist_profiles SET position=2 WHERE player_id=2');
  f.db.exec('INSERT INTO snakes.heist_shields VALUES (2)');
  const result=f.act(1,'explore',{style:'careful',to_node:2});
  assert.equal(result.bump.blocked,true);
  assert.equal(f.heist.state(1).me.position,0);
  assert.equal(f.heist.state(2).me.position,2);
  const before=f.heist.state(1);
  assert.equal(before.board.nodes[2].can_enter,false);
  assert.throws(()=>f.act(1,'explore',{style:'careful',to_node:2}),/Pokój jest pełny/);
  assert.equal(f.heist.state(1).run.room,before.run.room);
});


test('lobby shows all players active in the last three calendar days, without duplicating higher-room players', t => {
  const f = fixture(t, {
    recentMoves: [[2,'2026-11-20'],[3,'2026-11-21']],
    wordleGames: [[4,'2026-11-22','["test"]'],[2,'2026-11-24','["future"]']],
  });
  let board=f.heist.state(1).board;
  assert.ok(!board.players.some(p=>p.player_id===2), 'four days ago or a future game does not qualify');
  assert.ok(board.players.some(p=>p.player_id===3&&p.position===0), 'the day before yesterday qualifies');
  assert.ok(board.players.some(p=>p.player_id===4&&p.position===0), 'Wordle activity qualifies');
  f.act(2,'start');
  assert.ok(f.heist.state(1).board.players.some(p=>p.player_id===2), 'a new heist makes the player visible');
  f.db.exec('UPDATE snakes.heist_profiles SET position=2 WHERE player_id=3');
  board=f.heist.state(1).board;
  assert.equal(board.players.filter(p=>p.player_id===3).length,1);
  assert.equal(board.players.find(p=>p.player_id===3).position,2);
  f.clock('2026-11-27T10:00:00+01:00');
  assert.ok(!f.heist.state(1).board.players.some(p=>p.player_id===2), 'lobby presence expires with the three-day window');
});


test('tactical rooms offer branching routes and destination-specific rewards and risks', t => {
  const f=fixture(t);f.act(1,'start');const state=f.heist.state(1);
  assert.deepEqual(state.board.nodes[0].links,[2,4]);
  const kitchen=state.board.nodes[1].entry_options[0],meeting=state.board.nodes[2].entry_options[0];
  assert.ok(meeting.min>kitchen.min);assert.ok(meeting.risk>kitchen.risk);
  const first=f.act(1,'explore',{style:'careful',to_node:2});
  assert.ok(first.amount>=meeting.min&&first.amount<=meeting.max);
  assert.equal(f.heist.state(1).me.position,2);
  assert.throws(()=>f.act(1,'explore',{style:'careful',to_node:3}),/połączony/);
  const before=f.heist.state(1);assert.deepEqual(before.board.nodes[2].links,[0,1,4]);
  const retreat=f.act(1,'explore',{style:'careful',to_node:0});
  assert.equal(retreat.kind,'bank');assert.equal(retreat.amount,first.amount);
  assert.equal(f.heist.state(1).run,null);assert.equal(f.heist.state(1).me.position,0);
});

for (const version of [3, 4]) test(`tactical upgrade from v${version} preserves room IDs, coins, pending effects and crowns`, t => {
 const f=fixture(t);const g=f.heist.state(1);const old={...g.board,version,nodes:g.board.nodes.map(n=>({...n,links:[]}))};
 f.db.prepare('UPDATE snakes.heist_maps SET layout=?').run(JSON.stringify(old));
 f.db.exec('UPDATE snakes.heist_profiles SET position=4,coins=123 WHERE player_id=1');
 const next=f.heist.state(1);assert.equal(next.board.version,5);assert.equal(next.me.position,4);assert.equal(next.me.coins,123);
 assert.equal(next.crowning.key,g.crowning.key);assert.deepEqual(next.board.nodes[4].links,[0,1,2,3]);
 assert.equal(next.board.nodes[3].name,'Sekretariat');
});

test('the CEO office opens only as the 3rd–5th entry, from the front desk, and leads anywhere in one step', t => {
  const f = fixture(t);
  f.act(1, 'start');
  assert.equal(f.heist.state(1).board.nodes[5].locked, true);
  f.db.exec('UPDATE snakes.heist_profiles SET position=3 WHERE player_id=1');
  assert.throws(() => f.act(1, 'explore', { style: 'careful', to_node: 5 }), /dopiero jako 3/);
  assert.equal(f.heist.state(1).run.room, 0, 'a refused entry does not spend anything');
  f.db.exec("UPDATE snakes.heist_runs SET room=2 WHERE player_id=1 AND status='active'");
  const g = f.heist.state(1);
  assert.equal(g.board.nodes[5].locked, false);
  assert.equal(f.act(1, 'explore', { style: 'careful', to_node: 5 }).kind, 'loot');
  assert.equal(f.heist.state(1).me.position, 5);
  assert.equal(f.act(1, 'explore', { style: 'careful', to_node: 1 }).kind, 'loot', 'from the CEO office to the basement kitchen in one step');
});

test('hidden office surprises give points once per week each, never coins, without revealing which one', t => {
  const f = fixture(t);
  const first = f.act(1, 'egg', { egg: 'rat' });
  assert.deepEqual([first.points, first.found], [E.EGG_POINTS, 1]);
  assert.equal(f.act(1, 'egg', { egg: 'rat' }).points, 0);
  assert.throws(() => f.act(1, 'egg', { egg: 'unicorn' }), /Nie ma takiej/);
  f.act(1, 'egg', { egg: 'snail' });
  const g = f.heist.state(1);
  assert.deepEqual(g.me.eggs.sort(), ['rat', 'snail']);
  assert.equal(g.me.coins, 0);
  assert.equal(f.db.prepare("SELECT SUM(points) n FROM snakes.heist_points WHERE kind = 'egg'").get().n, 2 * E.EGG_POINTS);
  const event = g.board.events.find(e => e.kind === 'egg');
  assert.equal(event.detail, null); assert.equal(event.to_node, null);
  f.clock('2026-11-30T10:00:00+01:00');
  assert.deepEqual(f.heist.state(1).me.eggs, [], 'a new ranking week starts a new hunt');
  assert.equal(f.act(1, 'egg', { egg: 'rat' }).points, E.EGG_POINTS);
});

test('a daily gift stays hidden until it drops, then goes to the first successful entry only, as points without coins', t => {
  const f = fixture(t);
  let caught = false;
  // 10:00 (minuta 600), pokój 2 (Sala konferencyjna); rzut ryzyka sterowany flagą.
  f.random((min, max) => min === 540 ? 600 : min === 1 && max === 6 ? 2 : min === 0 && max === 100 ? (caught ? 0 : 99) : Math.min(max - 1, Math.max(min, 99)));
  f.clock('2026-11-24T09:30:00+01:00');
  const early = f.heist.state(1).gift;
  assert.equal(early.status, 'pending');
  assert.equal(early.room, undefined);
  assert.equal(early.dropped_at, undefined);
  f.act(1, 'start');
  assert.equal(f.act(1, 'explore', { style: 'careful', to_node: 4 }).gift, 0);

  f.clock('2026-11-24T10:01:00+01:00');
  const dropped = f.heist.state(2).gift;
  assert.deepEqual([dropped.status, dropped.room, dropped.points], ['dropped', 2, 35]);

  caught = true;
  f.act(2, 'start');
  assert.equal(f.act(2, 'explore', { style: 'careful', to_node: 2 }).kind, 'caught');
  assert.equal(f.heist.state(2).gift.status, 'dropped');

  caught = false;
  f.act(3, 'start');
  const g = f.heist.state(3);
  const request = { action: 'explore', style: 'careful', to_node: 2, revision: g.me.revision, run_id: g.run.id, request_id: 'gift_claim_request_1' };
  const win = f.heist.action(3, request);
  assert.equal(win.gift, 35);
  assert.deepEqual(f.heist.action(3, request), win);
  const after = f.heist.state(3);
  assert.equal(after.me.points, 35);
  assert.equal(after.me.coins, 0);
  assert.equal(after.gift.status, 'claimed');
  assert.equal(after.gift.claimed_by_name, 'Celina');
  assert.ok(after.activity.some(a => a.kind === 'gift' && a.player_id === 3 && a.amount === 35));
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM snakes.heist_points WHERE kind = 'gift'").get().n, 1);
});

test('no gift on a weekend without weekend play', t => {
  const f = fixture(t);
  f.clock('2026-11-28T10:00:00+01:00');
  assert.equal(f.heist.state(1).gift.status, 'none');
});

test('a caught step records the room that was entered, with its style and shown risk', t => {
  const f = fixture(t);
  f.act(1, 'start');
  const g = f.heist.state(1);
  const room = g.board.nodes[0].links.find(id => id !== 0);
  const shown = g.board.nodes[room].entry_options.find(o => o.style === 'bold').risk;
  f.random(0);
  assert.equal(f.act(1, 'explore', { style: 'bold', to_node: room }).kind, 'caught');
  const step = f.db.prepare('SELECT * FROM heist_steps ORDER BY rowid DESC LIMIT 1').get();
  assert.equal(step.node, room);
  assert.equal(step.style, 'bold');
  assert.equal(step.risk, shown);
  assert.equal(f.heist.state(1).me.position, 0);
});
