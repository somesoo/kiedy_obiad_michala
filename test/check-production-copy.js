'use strict';

// Uruchamiaj wyłącznie przeciw lokalnemu serwerowi na ROBOCZEJ kopii bazy.
// Tokeny i hasła Wordle nigdy nie trafiają do wyjścia tego narzędzia.
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

async function main() {
  const [sourceDir, workDir, address = 'http://127.0.0.1:31536'] = process.argv.slice(2);
  assert.ok(sourceDir && workDir && sourceDir !== workDir, 'Wskaż osobne katalogi źródła i roboczej kopii.');
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(address).hostname), 'Test przyjmuje wyłącznie lokalny adres.');
  const password = process.env.HEIST_TEST_ADMIN;
  assert.ok(password, 'Ustaw HEIST_TEST_ADMIN lokalnego podglądu.');
  const oldMain = new DatabaseSync(path.join(sourceDir, 'michal.db'), { readOnly: true });
  const oldSnake = new DatabaseSync(path.join(sourceDir, 'snakes.db'), { readOnly: true });
  const newMain = new DatabaseSync(path.join(workDir, 'michal.db'), { readOnly: true });
  const newSnake = new DatabaseSync(path.join(workDir, 'snakes.db'), { readOnly: true });
  let passed = 0;
  function check(name, fn) { fn(); passed++; console.log(`OK ${name}`); }
  async function api(route, body, token) {
    const response = await fetch(address + route, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Token': token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  }
  try {
    const players = oldMain.prepare('SELECT id, nickname, token FROM players ORDER BY id').all();
    check('Konta i tokeny zachowane', () => {
      const current = newMain.prepare('SELECT id, nickname, token FROM players ORDER BY id').all();
      for (const p of players) assert.deepEqual(current.find(c => c.id === p.id), p);
    });
    const previousStates = oldSnake.prepare('SELECT * FROM sl_state ORDER BY player_id').all();
    check('Stan i wyniki istniejących graczy nie zostały wyzerowane', () => {
      for (const p of previousStates) {
        const current = newSnake.prepare('SELECT * FROM sl_state WHERE player_id = ?').get(p.player_id);
        for (const k of Object.keys(p).filter(k => k !== 'crowned_seen')) assert.deepEqual(current[k], p[k]);
        assert.equal(newSnake.prepare('SELECT coins FROM heist_profiles WHERE player_id = ?').get(p.player_id).coins, (oldSnake.prepare("SELECT qty FROM sl_inventory WHERE player_id=? AND type='double_move'").get(p.player_id)?.qty || 0) * 10);
      }
    });
    assert.equal((await api('/api/snakes/admin/play-hours', { password, start: 0, end: 24, weekends: true })).status, 200);
    const board = (await api('/api/heist/state', undefined, players[0].token)).data.board;
    check('Plansza n+5 z aktywności siedmiu dni, zwężająca się do sejfu', () => {
      const ids = new Set(oldSnake.prepare('SELECT player_id FROM sl_moves WHERE move_date BETWEEN ? AND ?').all(board.activity_from, board.activity_to).map(p => p.player_id));
      for (const p of oldMain.prepare("SELECT player_id FROM games WHERE played_on BETWEEN ? AND ? AND COALESCE(guesses,'[]')<>'[]'").all(board.activity_from, board.activity_to)) ids.add(p.player_id);
      assert.equal(board.active_players, ids.size);
      assert.equal(board.nodes.reduce((sum,n)=>sum+n.capacity,0), ids.size + 5);
      assert.equal(board.layer_sizes.at(-1), 1);
      board.layer_sizes.forEach((width, i) => { if (i) assert.ok(width <= board.layer_sizes[i - 1]); });
    });
    const closure = newSnake.prepare('SELECT * FROM sl_season_closures ORDER BY id DESC LIMIT 1').get();
    check('Jedno zamknięcie aktualnego sezonu, z wynikiem każdego konta', () => {
      assert.equal(newSnake.prepare('SELECT COUNT(*) n FROM sl_season_closures').get().n, oldSnake.prepare('SELECT COUNT(*) n FROM sl_season_closures').get().n + 1);
      assert.equal(closure.board, oldSnake.prepare("SELECT value FROM sl_meta WHERE key = 'active_board'").get().value);
      assert.equal(closure.players, players.length);
      const archived = newSnake.prepare('SELECT * FROM sl_season_results WHERE closure_id = ?').all(closure.id);
      for (const p of players) assert.equal(archived.find(r => r.player_id === p.id).total_points, previousStates.find(s => s.player_id === p.id)?.total_points || 0);
    });
    check('Garderoba, zdjęcia i wcześniejsze medale zachowane', () => {
      for (const table of ['sl_costume_owned', 'sl_costume_worn', 'sl_season_results']) {
        const old = oldSnake.prepare(`SELECT * FROM ${table}`).all();
        const current = newSnake.prepare(`SELECT * FROM ${table}`).all();
        for (const row of old) assert.ok(current.some(r => JSON.stringify(r) === JSON.stringify(row)));
      }
    });
    check('Integralność obu roboczych baz', () => {
      assert.equal(newMain.prepare('PRAGMA quick_check').get().quick_check, 'ok');
      assert.equal(newSnake.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    });
    for (const p of players) {
      let state = (await api('/api/heist/state', undefined, p.token)).data;
      const receipts = [];
      while (state.crowning) {
        const c = state.crowning;
        assert.equal(c.source, 'snakes');
        assert.ok(!receipts.includes(c.closure_id));
        receipts.push(c.closure_id);
        const ack = await api('/api/heist/crowning/seen', { source: c.source, key: c.key }, p.token);
        assert.equal(ack.status, 200); state = ack.data.state;
      }
      assert.ok(receipts.includes(closure.id), 'Każde stare konto musi zobaczyć finał węży.');
      assert.equal((await api('/api/heist/state', undefined, p.token)).data.crowning, null);
    }
    passed++; console.log(`OK Koronacja dla wszystkich ${players.length} kont, kolejka i zapis po ponownym wejściu`);
    const token = players[0].token;
    for (const route of ['/api/snakes/roll', '/api/snakes/shop/buy', '/api/snakes/coop/contribute', '/api/snakes/admin/reset', '/api/snakes/admin/season']) assert.equal((await api(route, { password }, token)).status, 410);
    passed++; console.log('OK Stare karty i narzędzia admina nie zmieniają zamkniętego sezonu');
    const newcomer = await api('/api/register', { nickname: 'QA Biurowy Skok' });
    assert.equal(newcomer.status, 200);
    let qa = newcomer.data.token;
    let state = (await api('/api/heist/state', undefined, qa)).data;
    assert.equal(state.crowning, null);
    const request = { action: 'start', revision: state.me.revision, request_id: `production_copy_${Date.now()}` };
    const first = await api('/api/heist/action', request, qa);
    assert.equal(first.status, 200);
    const repeat = await api('/api/heist/action', request, qa);
    assert.equal(repeat.status, 200);
    assert.equal(repeat.data.state.daily.used, first.data.state.daily.used);
    state = repeat.data.state;
    const enter = await api('/api/heist/action', { action: 'explore', style: 'careful', run_id: state.run.id, revision: state.me.revision, request_id: `production_enter_${Date.now()}` }, qa);
    assert.equal(enter.status, 200);
    if (enter.data.state.run) {
      state = enter.data.state;
      const bank = await api('/api/heist/action', { action: 'bank', run_id: state.run.id, revision: state.me.revision, request_id: `production_bank_${Date.now()}` }, qa);
      assert.equal(bank.status, 200);
      assert.equal(bank.data.state.me.points, bank.data.result.amount);
    }
    passed++; console.log('OK Nowe konto, skok, naliczenie łupu i ponowienie żądania przez prawdziwe HTTP');
    const outsideOffice = await api('/api/snakes/admin/office', { password, ips: '192.0.2.1', trust_hops: 0 });
    assert.equal(outsideOffice.status, 200);
    assert.equal((await api('/api/heist/office-bonus/claim', {}, qa)).status, 403);
    await api('/api/snakes/admin/office', { password, ips: '127.0.0.1 ::1', trust_hops: 0 });
    const beforeOffice = (await api('/api/heist/state', undefined, qa)).data.me.coins;
    const office = await api('/api/heist/office-bonus/claim', {}, qa);
    assert.equal(office.status, 200);
    assert.equal(office.data.state.me.tickets, 0);
    assert.equal(office.data.state.me.coins, beforeOffice + 10);
    assert.equal((await api('/api/heist/office-bonus/claim', {}, qa)).status, 403);
    passed++; console.log('OK +10 coins za biuro, bez biletu: kontrola adresu i tylko jeden odbiór');
    // Trzy darmowe skoki dziennie: wyczerpujemy resztę, a kolejny start bez zakupu ma odmówić.
    let limitState = office.data.state, limitStep = 0;
    while (limitState.daily.used < limitState.daily.allowed) {
      const step = async body => {
        const res = await api('/api/heist/action', { ...body, revision: limitState.me.revision, request_id: `daily_limit_${Date.now()}_${++limitStep}` }, qa);
        assert.equal(res.status, 200); limitState = res.data.state;
      };
      await step({ action: 'start' });
      await step({ action: 'explore', style: 'careful', run_id: limitState.run.id });
      if (limitState.run) await step({ action: 'bank', run_id: limitState.run.id });
    }
    assert.equal((await api('/api/heist/action', {action:'start',revision:limitState.me.revision,request_id:'daily_heist_limit_12345'},qa)).status,400);
    assert.equal(limitState.daily.can_buy_extra, true);
    const fighter = await api('/api/register', {nickname:'QA Walka Skok'});
    assert.equal(fighter.status,200); qa=fighter.data.token;
    let interactionId = 0;
    async function move(playerToken, action, extra = {}) {
      const s = (await api('/api/heist/state', undefined, playerToken)).data;
      const result = await api('/api/heist/action', { action, revision: s.me.revision,
        run_id: s.run && s.run.id, request_id: `social_http_${Date.now()}_${++interactionId}`, ...extra }, playerToken);
      assert.equal(result.status, 200, result.data.error);
      return result.data;
    }
    state = (await api('/api/heist/state', undefined, qa)).data;
    const funding=new DatabaseSync(path.join(workDir,'snakes.db'));
    try {funding.prepare('UPDATE heist_profiles SET coins=200 WHERE player_id=?').run(state.me.player_id);}finally{funding.close();}
    state = (await api('/api/heist/state', undefined, qa)).data;
    const rival = state.targets.find(t => players.some(p => p.id === t.player_id));
    assert.ok(rival);
    const rivalToken = players.find(p => p.id === rival.player_id).token;
    await move(rivalToken, 'start');
    const setup = new DatabaseSync(path.join(workDir, 'snakes.db'));
    try {
      setup.prepare('UPDATE heist_profiles SET position=0, previous_position=0, revision=revision+1 WHERE player_id=?').run(state.me.player_id);
      setup.prepare('UPDATE heist_profiles SET position=?, previous_position=0, revision=revision+1 WHERE player_id=?').run(state.board.nodes.length - 1, rival.player_id);
    } finally { setup.close(); }
    const beforeCast = (await api('/api/heist/state', undefined, qa)).data;
    const invalid = await api('/api/heist/action', { action: 'attack', item: 'freeze', target_id: rival.player_id,
      revision: beforeCast.me.revision, request_id: `out_of_range_${Date.now()}` }, qa);
    assert.equal(invalid.status, 403);
    assert.equal((await api('/api/heist/state', undefined, qa)).data.me.coins, beforeCast.me.coins);
    const adjacent = new DatabaseSync(path.join(workDir, 'snakes.db'));
    // Sekretariat (3) to jedyny pokój z przejściem do Biura prezesa (5).
    try { adjacent.prepare('UPDATE heist_profiles SET position=3, revision=revision+1 WHERE player_id=?').run(beforeCast.me.player_id); }
    finally { adjacent.close(); }
    const cast = await move(qa, 'attack', { item: 'freeze', target_id: rival.player_id });
    assert.equal(cast.state.me.coins, beforeCast.me.coins - 30);
    assert.equal(cast.result.kind, 'attack_cast');
    const hidden = (await api('/api/heist/state', undefined, rivalToken)).data.board.events.find(e => e.kind === 'cast_freeze');
    assert.equal(hidden.target, null);
    const frozen = await move(rivalToken, 'explore', { style: 'careful', to_node: 4 });
    assert.equal(frozen.result.kind, 'frozen');
    assert.equal(frozen.state.run.room, 1);
    // Rozstawienie dwóch pionków dotyczy wyłącznie wskazanej roboczej kopii.
    // Pozwala sprawdzić kontakt niezależnie od wcześniejszych losowań wejścia.
    const staging = new DatabaseSync(path.join(workDir, 'snakes.db'));
    try {
      const qaId = (await api('/api/heist/state', undefined, qa)).data.me.player_id;
      staging.prepare('UPDATE heist_profiles SET position=3, previous_position=4, revision=revision+1 WHERE player_id=?').run(qaId);
      staging.prepare('UPDATE heist_profiles SET position=5, previous_position=4, revision=revision+1 WHERE player_id=?').run(rival.player_id);
    } finally { staging.close(); }
    await move(qa, 'start');
    // Do prezesa wchodzi się dopiero jako trzecie wejście skoku.
    const third = new DatabaseSync(path.join(workDir, 'snakes.db'));
    try { third.prepare("UPDATE heist_runs SET room=2 WHERE player_id=? AND status='active'").run((await api('/api/heist/state', undefined, qa)).data.me.player_id); }
    finally { third.close(); }
    const collision = await move(qa, 'explore', { style: 'careful', to_node: 5, bump_target: rival.player_id });
    if (collision.result.kind !== 'caught') {
      assert.equal(collision.result.bump.kind, 'bump');
      assert.equal(collision.state.board.players.find(p => p.player_id === rival.player_id).position, 0);
      assert.equal(collision.result.bump.to_node, 0);
    }
    passed++; console.log('OK Zasięg bez kosztu błędu, zakup i rzut mrozu, zużyte wejście i zbicie przez HTTP');
    for (const route of ['/skok', '/wordle', '/skok/admin', '/heist.js', '/heist.css', '/sl/pawn.js', '/i18n/en-heist.js']) assert.equal((await fetch(address + route)).status, 200);
    for (const page of ['/skok', '/skok/', '/skok/admin']) {
      const html = await (await fetch(address + page)).text();
      for (const asset of html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+)"/g)) {
        assert.equal((await fetch(new URL(asset[1], address + page))).status, 200, `Zasób strony ${page}`);
      }
    }
    assert.ok((await api('/api/content/heist?lang=en')).data.sections['heist.rules'].includes('heist'));
    const words = (await api('/api/content/wordle?lang=pl')).data.sections;
    assert.ok(words['wordle.rules'].includes('/skok'));
    passed++; console.log('OK Strony, wersjonowane zasoby, zasady PL/EN i powiązanie z Wordle');
    console.log(`Wynik: ${passed} kontroli na kopii produkcji.`);
  } finally { oldMain.close(); oldSnake.close(); newMain.close(); newSnake.close(); }
}
main().catch(e => { console.error('Kontrola nie przeszła:', e.message); process.exitCode = 1; });
