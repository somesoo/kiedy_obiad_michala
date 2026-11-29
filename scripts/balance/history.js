'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const E = require('../../lib/heist-engine');
function loadHistory(source) {
  const db = new DatabaseSync(path.join(source, 'michal.db'), { readOnly: true });
  const snake = new DatabaseSync(path.join(source, 'snakes.db'), { readOnly: true });
  try {
    // Tylko aktywność. Nie pobieramy tokenów, nicków, słów ani treści prób Wordle.
    const moves = snake.prepare('SELECT player_id,move_date day,created_at FROM sl_moves ORDER BY move_date,created_at,id').all();
    const words = db.prepare("SELECT player_id,played_on day,status FROM games WHERE COALESCE(guesses,'[]')<>'[]'").all();
    const offices = snake.prepare("SELECT player_id,day FROM sl_activity WHERE type='office_bonus'").all();
    const allIds = [...new Set([...moves, ...words].map(r => r.player_id))].sort((a,b)=>a-b), idMap = new Map(allIds.map((id,i)=>[id,i]));
    const daily = new Map();
    for (const r of moves) {
      const key=r.day+':'+r.player_id;
      if(!daily.has(key))daily.set(key,{day:r.day,id:idMap.get(r.player_id),moves:0,sessions:0,times:[],wordle:false,office:false});
      const d=daily.get(key); d.moves++;
      const ms=Date.parse(r.created_at.replace(' ','T')+(r.created_at.endsWith('Z')?'':'Z'));
      d.times.push(ms);
    }
    for(const d of daily.values()) {d.times.sort((a,b)=>a-b);d.sessions=d.times.filter((v,i)=>!i||v-d.times[i-1]>30*60000).length;delete d.times;}
    const won=new Set(words.filter(w=>w.status==='won').map(w=>w.day+':'+w.player_id)), office=new Set(offices.map(r=>r.day+':'+r.player_id));
    for(const [key,d] of daily){d.wordle=won.has(key);d.office=office.has(key);}
    const months=[...new Set(moves.map(r=>r.day.slice(0,7)))];
    const summaries=months.map(month=>{
      const m=moves.filter(r=>r.day.startsWith(month)), days=[...new Set(m.map(r=>r.day))], last=days.sort().at(-1), ds=[...daily.values()].filter(r=>r.day.startsWith(month));
      let workdays=0; for(let day=month+'-01';day<=last;day=E.addDays(day,1)){const dow=new Date(day+'T12:00Z').getUTCDay();if(dow!==0&&dow!==6)workdays++;}
      const ws=words.filter(r=>r.day.startsWith(month));
      return {month,through:last,workdays,days_with_moves:days.length,players:new Set(m.map(r=>r.player_id)).size,moves:m.length,player_days:ds.length,moves_per_workday:m.length/workdays,players_per_workday:ds.length/workdays,moves_per_active_day:m.length/ds.length,sessions_per_active_day:ds.reduce((s,d)=>s+d.sessions,0)/ds.length,wordle_records:ws.length,wordle_wins:ws.filter(w=>w.status==='won').length,office_claims:offices.filter(o=>o.day.startsWith(month)).length};
    });
    const weeks=[...new Set(moves.map(r=>E.weekOf(r.day)))].map(week=>{
      const days=[...daily.values()].filter(d=>E.weekOf(d.day)===week);
      const activity=[...moves,...words].filter(r=>r.day>=E.addDays(week,-6)&&r.day<=week);
      return {week,month:week.slice(0,7),active_last7:new Set(activity.map(r=>r.player_id)).size,initial_visible:[...new Set(activity.map(r=>idMap.get(r.player_id)))],cohort:[...new Set(days.map(d=>d.id))],days};
    });
    const last=moves.map(r=>r.day).sort().at(-1),from=E.addDays(last,-5); // Sat28: seven calendar days start Sun22.
    const last7=[...moves,...words].filter(r=>r.day>=from&&r.day<=E.addDays(last,1));
    const legacy = {
      tickets: snake.prepare("SELECT COUNT(*) holders,COALESCE(SUM(qty),0) tickets,COALESCE(MAX(qty),0) max_tickets FROM sl_inventory WHERE type='double_move' AND qty>0").get(),
      weapons: snake.prepare("SELECT type,COUNT(*) holders,SUM(qty) qty,MAX(qty) max_qty FROM sl_inventory WHERE type IN ('freeze','curse','shield') AND qty>0 GROUP BY type").all(),
    };
    return {legacy,summaries,weeks,roster:allIds.length,last7:{from,to:E.addDays(last,1),players:new Set(last7.map(r=>r.player_id)).size},daily:[...daily.values()]};
  }finally{db.close();snake.close();}
}
module.exports={loadHistory};
