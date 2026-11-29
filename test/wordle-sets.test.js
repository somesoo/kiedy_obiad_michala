'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const fixture = require('./helpers/wordle-fixture');

test('both December sets cover every weekday with distinct playable words', () => {
  let days=0;
  for(let d=1;d<=31;d++)if(![0,6].includes(new Date(Date.UTC(2026,11,d)).getUTCDay()))days++;
  assert.equal(days,23);
  for(const [file,language,autoload] of [['2026-12.json','pl',true],['2026-12-en.json','en',false]]){
    const set=JSON.parse(readFileSync(path.join(__dirname,'..','sets',file),'utf8'));
    const words=set.words.map(w=>w.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/Ł/g,'L'));
    assert.equal(set.language,language);
    assert.equal(set.autoload,autoload);
    assert.equal(set.starts_on,'2026-12-01');
    assert.equal(words.length,days);
    assert.equal(new Set(words).size,days,'words remain unique after ASCII normalization');
    assert.ok(words.every(w=>/^[A-Z]{3,12}$/.test(w)),'all answers fit the existing keyboard and board');
  }
});

test('December defaults to Polish, English can replace it and restarts preserve the selection and results', t => {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-11-29T10:00:00+01:00')});
  const f=fixture(t);
  const sets=()=>f.call('get','/api/wordle/admin/sets').data.sets;
  const pl=sets().find(s=>s.id==='2026-12-pl'),en=sets().find(s=>s.id==='2026-12-en');
  assert.ok(pl&&en,'both sets are available in the admin panel');
  assert.equal(pl.word_count,23);
  assert.equal(en.word_count,23);
  assert.equal(pl.from_date,'2026-12-01');
  assert.equal(pl.to_date,'2026-12-31');
  assert.equal(pl.is_loaded,true,'the default must not depend on filename sorting');
  assert.equal(en.is_loaded,false);
  const digest = rows=>createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  const before=digest(f.db.prepare('SELECT * FROM words WHERE order_index < ? ORDER BY id').all(pl.from_index));
  assert.equal(f.call('post','/api/wordle/admin/sets/:id/load',{params:{id:en.id}}).status,200);
  assert.equal(digest(f.db.prepare('SELECT * FROM words WHERE order_index < ? ORDER BY id').all(pl.from_index)),before);
  assert.equal(sets().find(s=>s.id===en.id).is_loaded,true);
  const selected=digest(f.db.prepare('SELECT * FROM words ORDER BY id').all());
  f.restart();
  assert.equal(digest(f.db.prepare('SELECT * FROM words ORDER BY id').all()),selected,'restart must not overwrite English with Polish');
  t.mock.timers.setTime(Date.parse('2026-12-01T08:00:00+01:00'));
  const live=f.call('get','/api/wordle/today').data;
  assert.equal(live.playable,true);
  const answer=f.db.prepare('SELECT word FROM words WHERE order_index=?').get(live.day_number).word;
  const win=f.call('post','/api/wordle/guess',{body:{guess:answer}});
  assert.equal(win.status,200);
  assert.equal(win.data.status,'won');
  const saved=digest(f.db.prepare('SELECT * FROM games').all());
  assert.equal(f.call('post','/api/wordle/admin/sets/:id/load',{params:{id:pl.id}}).status,200);
  assert.equal(digest(f.db.prepare('SELECT * FROM games').all()),saved,'loading another set preserves played games');
  assert.equal(f.call('get','/api/wordle/today').data.status,'won');
});
