'use strict';
const {DatabaseSync} = require('node:sqlite');
const {DEFAULT_PLAY_HOURS} = require('../../lib/time');

module.exports = function wordleFixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE players (id INTEGER PRIMARY KEY, nickname TEXT, token TEXT,
    current_streak INTEGER DEFAULT 0, best_streak INTEGER DEFAULT 0, total_points INTEGER DEFAULT 0,
    total_wins INTEGER DEFAULT 0, last_word_index INTEGER DEFAULT 0);
    INSERT INTO players (id,nickname,token) VALUES (1,'Test','test-token');`);
  const routes = new Map();
  const app = Object.fromEntries(['get','post','delete'].map(method=>[method,(url,...handlers)=>routes.set(`${method} ${url}`,handlers.at(-1))]));
  const deps = {app,db,
    transaction: fn=>{db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}},
    ensureColumn: (table,column,definition)=>{if(!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===column))db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);},
    authPlayer:()=>{},checkAdmin:()=>true,sendPage:()=>{},APP_URL:'http://localhost',
    slPlayHours:()=>DEFAULT_PLAY_HOURS,onWin:()=> 'heist',
  };
  const restart = ()=>require('../../lib/wordle')(deps);
  restart();
  function call(method,url,{body={},params={}}={}) {
    let data,status=200;
    const res={status:n=>{status=n;return res;},json:v=>{data=v;}};
    routes.get(`${method} ${url}`)({player:{id:1},body,params},res);
    return {status,data};
  }
  return {db,call,restart};
};
