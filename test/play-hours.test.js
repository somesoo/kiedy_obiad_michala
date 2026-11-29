'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {DatabaseSync} = require('node:sqlite');
const {DEFAULT_PLAY_HOURS, isPlayOpen} = require('../lib/time');

test('Warsaw playing hours include 08:00, exclude 20:00 and weekends, in winter and summer', () => {
  assert.deepEqual(DEFAULT_PLAY_HOURS, {start:8,end:20,weekends:false});
  for (const [date,offset] of [['2026-11-23','+01:00'],['2026-06-22','+02:00']]) {
    for (const [hour,open] of [['07:59:59',false],['08:00:00',true],['19:59:59',true],['20:00:00',false],['23:59:59',false]]) {
      assert.equal(isPlayOpen(Date.parse(`${date}T${hour}${offset}`)),open,`${date} ${hour}`);
    }
  }
  for (const day of ['2026-11-28','2026-11-29']) assert.equal(isPlayOpen(Date.parse(`${day}T12:00:00+01:00`)),false);
});

test('Wordle closes guesses at 20:00, keeps results visible and follows the shared window', t => {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-11-23T07:59:59+01:00')});
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE players (id INTEGER PRIMARY KEY, nickname TEXT, token TEXT,
    current_streak INTEGER DEFAULT 0, best_streak INTEGER DEFAULT 0, total_points INTEGER DEFAULT 0,
    total_wins INTEGER DEFAULT 0, last_word_index INTEGER DEFAULT 0);
    INSERT INTO players (id,nickname,token) VALUES (1,'Test','test-token');`);
  const routes = new Map();
  const app = Object.fromEntries(['get','post','delete'].map(method=>[method,(url,...handlers)=>routes.set(`${method} ${url}`,handlers.at(-1))]));
  let hours = {...DEFAULT_PLAY_HOURS}, wins = 0;
  const wordle = require('../lib/wordle')({app,db,
    transaction: fn=>{db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}},
    ensureColumn: (table,column,definition)=>{if(!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===column))db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);},
    authPlayer:()=>{},checkAdmin:()=>true,sendPage:()=>{},APP_URL:'http://localhost',
    slPlayHours:()=>hours,onWin:()=>{wins++;return 'heist';},
  });
  const call = (method,url,body={})=>{
    let data,status=200;
    const res={status:n=>{status=n;return res;},json:v=>{data=v;}};
    routes.get(`${method} ${url}`)({player:{id:1},body},res);
    return {status,data};
  };
  const clock = iso=>t.mock.timers.setTime(Date.parse(iso));
  assert.equal(call('get','/api/wordle/today').data.phase,'expired');
  assert.equal(call('post','/api/wordle/guess',{guess:'KAWA'}).status,400);
  clock('2026-11-23T08:00:00+01:00');
  assert.equal(call('get','/api/wordle/today').data.phase,'live');
  clock('2026-11-23T19:59:59+01:00');
  const live = call('get','/api/wordle/today').data;
  assert.equal(live.playable,true);
  assert.equal(live.play_closes_at,'2026-11-23T19:00:00.000Z');
  assert.equal(live.play_closes_at,'2026-11-23T19:00:00.000Z');
  const answer=db.prepare('SELECT word FROM words WHERE order_index=?').get(live.day_number).word;
  assert.equal(call('post','/api/wordle/guess',{guess:answer}).status,200);
  assert.equal(wins,1);
  clock('2026-11-23T20:00:00+01:00');
  const closed=call('get','/api/wordle/today').data;
  assert.equal(closed.phase,'expired');
  assert.equal(closed.playable,false);
  assert.equal(closed.status,'won');
  assert.equal(closed.play_hours.end,20);
  const count=db.prepare('SELECT COUNT(*) n FROM games').get().n;
  assert.equal(call('post','/api/wordle/guess',{guess:answer}).status,400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM games').get().n,count);
  for(const day of ['2026-11-28','2026-11-29']){
    clock(`${day}T12:00:00+01:00`);
    assert.equal(call('get','/api/wordle/today').data.phase,'weekend');
    assert.equal(call('post','/api/wordle/guess',{guess:answer}).status,400);
  }
  clock('2026-11-30T08:00:00+01:00');
  assert.equal(call('get','/api/wordle/today').data.playable,true);
  hours={start:9,end:18,weekends:false};
  assert.equal(wordle.NEW_WORD_HOUR,9);
  assert.equal(call('get','/api/wordle/today').data.playable,false);
  clock('2026-11-30T09:00:00+01:00');
  assert.equal(call('get','/api/wordle/today').data.playable,true);
  clock('2026-11-30T18:00:00+01:00');
  assert.equal(call('get','/api/wordle/today').data.playable,false);
});
