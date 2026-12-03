'use strict';
const assert = require('node:assert/strict');
const E = require('../../lib/heist-engine');
const { rng } = require('./solo');

// Szybki model transakcji. verify.js porównuje go z rzeczywistym silnikiem SQLite.
class Table {
  constructor(ids, n, random, { initialVisible = ids, startCoins = 0, goal = Math.max(3,n)*900, smokeRecovery = E.SMOKE_RECOVERY } = {}) {
    this.board=E.buildOffice(n); this.random=random; this.day=''; this.goal=goal; this.unlocked=false; this.smokeRecovery=smokeRecovery;
    this.ps=ids.map(id=>({id,coins:startCoins,pos:0,prev:0,points:0,banked:0,runs:0,visible:initialVisible.includes(id),shield:false,run:null,gadget:false,plays:new Set(),received:0,casts:0}));
    this.effects=[];this.bumps=[];this.pranks=[];
    this.stats={runs:0,entries:0,caught:0,bumps:0,shield_blocks:0,casts:0,consumed:0,pending:0,spending:0,bonuses:0,vault_coins:0,banked:0,initial_coins:startCoins*ids.length,blocked_attempts:0,locked_at_start:0,runs_with_bump:0,forward_moves:0,backward_moves:0,first_afford:null};
  }
  player(id){const p=this.ps.find(p=>p.id===id);if(!p)throw Error('player');return p;}
  occupants(to,id){return this.ps.filter(p=>p.visible&&p.id!==id&&p.pos===to);}
  bumpable(id,v){return !this.bumps.some(b=>b.day===this.day&&b.source===id&&b.target===v.id)&&this.bumps.filter(b=>b.day===this.day&&b.target===v.id).length<3;}
  canEnter(id,to){const p=this.player(id),room=this.board.nodes[to];if(!room||!this.board.nodes[p.pos].links.includes(to))return false;if(!E.roomOpenAt(to,(p.run?p.run.room:0)+1))return false;const occ=this.occupants(to,id);return room.safe||occ.length<room.capacity||occ.some(v=>this.bumpable(id,v));}
  pending(id){return this.effects.filter(e=>e.target===id&&e.status==='pending');}
  newDay(day){this.day=day;for(const p of this.ps){if(p.run)this.finish(p,p.run.bag);p.gadget=false;}this.plan=E.dailyPlan(day);}
  finish(p,amount){if(!p.run)throw Error('no run');p.coins+=amount;p.points+=amount;p.banked+=amount;this.stats.banked+=amount;if(p.run.bumps)this.stats.runs_with_bump++;p.run=null;this.reward();}
  reward(){if(!this.unlocked&&this.stats.banked>=this.goal)this.unlocked=true;if(this.unlocked)for(const p of this.ps)if(p.runs&&!p.reward){p.reward=true;p.coins+=50;this.stats.vault_coins+=50;}}
  bonus(id,amount){this.player(id).coins+=amount;this.stats.bonuses+=amount;}
  cast(id,kind,target){
    const p=this.player(id),price=E.POWERUPS.find(x=>x.id===kind).price;
    if(p.coins<price)return false;
    if(kind==='shield'){if(p.shield)return false;p.coins-=price;p.shield=true;this.stats.spending+=price;return true;}
    const v=this.player(target);if(!v.visible||id===target||!this.board.nodes[p.pos].links.includes(v.pos))return false;
    if(this.effects.filter(e=>e.target===target&&e.kind===kind&&e.day===this.day).length>=(kind==='freeze'?1:2))return false;
    if(this.effects.some(e=>e.target===target&&e.source===id&&e.kind===kind&&e.day===this.day)||this.pending(target).length>=2)return false;
    p.coins-=price;this.stats.spending+=price;
    const blocked=v.shield;v.shield=false;
    const effect={source:id,target,kind,day:this.day,status:blocked?'blocked':'pending',variant:kind==='curse'?['alarm','half_loot','backtrack','pickpocket'][Math.floor(this.random()*4)]:null};
    this.effects.push(effect);this.stats.casts++;p.casts++;v.received++;if(blocked)this.stats.shield_blocks++;return true;
  }
  action(id,action,data={}){
    const p=this.player(id);
    if(action==='start'){if(p.run||p.plays.has(this.day))throw Error('daily limit');p.run={room:0,bag:0,scan:false,smoke:false,bumps:0};p.visible=true;p.plays.add(this.day);p.runs++;this.stats.runs++;this.reward();return;}
    if(action==='attack'){if(!this.cast(id,data.item,data.target_id))throw Error('invalid attack');return;}
    if(action==='gadget'&&data.gadget==='prank'&&!p.run){const v=this.player(data.target_id);if(p.gadget||v.id===id||!v.visible||!this.board.nodes[p.pos].links.includes(v.pos)||this.pranks.some(e=>e.target===v.id&&e.day===this.day))throw Error('invalid prank');this.pranks.push({source:id,target:v.id,day:this.day,consumed:false});p.gadget=true;return;}
    const r=p.run;if(!r)throw Error('no run');
    if(action==='bank'){if(!r.room)throw Error('empty run');this.finish(p,r.bag);return;}
    if(action==='gadget'){if(p.gadget)throw Error('used gadget');if(data.gadget==='prank'){const v=this.player(data.target_id);if(v.id===id||!v.visible||!this.board.nodes[p.pos].links.includes(v.pos)||this.pranks.some(e=>e.target===v.id&&e.day===this.day))throw Error('invalid prank');this.pranks.push({source:id,target:v.id,day:this.day,consumed:false});}else if(data.gadget==='scanner')r.scan=true;else if(data.gadget==='smoke')r.smoke=true;else throw Error('unsupported gadget');p.gadget=true;return;}
    if(action!=='explore'||!this.canEnter(id,data.to_node))throw Error('invalid room');
    const prank=this.pranks.find(e=>e.target===id&&e.day===this.day&&!e.consumed);
    const to=data.to_node,option=E.options(E.roomPlan(this.day,to,r.room),{scan:r.scan,prank:!!prank})[data.style==='careful'?0:1];
    const effect=this.pending(id)[0];let risk=0,multiplier=1,skip=false;
    if(effect){effect.status='consumed';this.stats.consumed++;
      if(effect.kind==='freeze')skip=true;
      else if(effect.variant==='backtrack'){let back=p.prev;const room=this.board.nodes[back];if(!room.safe&&this.occupants(back,id).length>=room.capacity)back=0;p.prev=p.pos;p.pos=back;skip=true;}
      else if(effect.variant==='alarm')risk=15;
      else if(effect.variant==='half_loot')multiplier=.5;
      else if(effect.variant==='pickpocket'){p.coins-=25;this.player(effect.source).coins+=25;}
    }
    this.stats.entries++;r.room++;
    if(skip){if(r.room===5)this.finish(p,r.bag);return;}
    if(prank)prank.consumed=true;
    if(to!==0&&Math.floor(this.random()*100)<Math.min(85,option.risk+risk)){this.stats.caught++;const saved=r.smoke?Math.floor(r.bag*this.smokeRecovery):Math.floor(r.bag/4);p.prev=p.pos;p.pos=0;this.finish(p,saved);return;}
    const reward=Math.floor((option.min+Math.floor(this.random()*(option.max-option.min+1)))*multiplier);r.bag+=reward;r.scan=false;
    const from=p.pos,oldPrevious=p.prev,occ=this.occupants(to,id);p.prev=from;p.pos=to;
    if(to>from)this.stats.forward_moves++;else this.stats.backward_moves++;
    if(!this.board.nodes[to].safe&&occ.length>=this.board.nodes[to].capacity){
      let victims=occ.filter(v=>this.bumpable(id,v)).sort((a,b)=>(b.run?.bag||0)-(a.run?.bag||0)||a.id-b.id);
      if(data.bump_target!=null)victims=victims.filter(v=>v.id===data.bump_target);const v=victims[0];if(!v)throw Error('full room');
      this.bumps.push({day:this.day,source:id,target:v.id});
      if(v.shield){v.shield=false;p.pos=from;p.prev=oldPrevious;this.stats.shield_blocks++;}
      else{if(v.run&&v.run.bag>0){const amount=Math.min(20,v.run.bag);v.run.bag-=amount;r.bag+=amount;}else{const amount=Math.min(10,Math.max(0,v.coins));v.coins-=amount;p.coins+=amount;}v.prev=v.pos;v.pos=0;p.points+=10;r.bumps++;this.stats.bumps++;}
    }
    if(to===0||r.room===5)this.finish(p,r.bag);
  }
  invariants(){
    for(const n of this.board.nodes)if(!n.safe)assert.ok(this.ps.filter(p=>p.visible&&p.pos===n.id).length<=n.capacity,'room overflow');
    for(const p of this.ps){assert.ok(!p.run||p.run.room<=5);assert.equal(p.runs,p.plays.size);}
    assert.equal(this.ps.reduce((s,p)=>s+p.coins,0),this.stats.initial_coins+this.stats.bonuses+this.stats.banked+this.stats.vault_coins-this.stats.spending,'coins ledger');
  }
}
function chooseMove(table,p,random,hunt=false){const choices=table.board.nodes[p.pos].links.filter(to=>table.canEnter(p.id,to));if(!choices.length)return null;
  if(hunt){const full=choices.filter(to=>!table.board.nodes[to].safe&&table.occupants(to,p.id).length>=table.board.nodes[to].capacity);if(full.length)return full[Math.floor(random()*full.length)];}
  return choices.find(to=>to>p.pos)??choices[Math.floor(random()*choices.length)];
}
function analyzeTeams(history,solo,{repeats=1000,seed=935713,smokeRecovery=1,goalPerPlayer=900,scenarios=null}={}){
  const policies=scenarios||['quiet','mixed','rational','conflict','conflict_interleaved','reduced_attendance','hunter'];
  const weeks=history.weeks.filter(w=>w.week>='2026-09-07');const results=[];let totalWeeks=0,totalRuns=0,totalEntries=0;
  for(const scenario of policies)for(const source of weeks){
    let aggregate={weeks:0,runs:0,entries:0,bumps:0,casts:0,consumed:0,pending:0,shield_blocks:0,spending:0,bonuses:0,banked:0,vault_open:0,ending_coins:0,negative_wallets:0,player_weeks:0,blocked_attempts:0,locked_at_start:0,runs_with_bump:0,forward_moves:0,backward_moves:0,winner_days:0,total_days:0,winner_late:0,hunter_wins:0};
    const points=[],wallets=[],rankByAttendance={};
    for(let trial=0;trial<repeats;trial++){
      const random=rng(seed+trial*997+source.week.split('-').join('')*17),gameRandom=rng(seed+trial*991+source.week.split('-').join('')*23);
      const ids=[...new Set([...source.initial_visible,...source.cohort])],table=new Table(ids,source.active_last7,gameRandom,{initialVisible:source.initial_visible,smokeRecovery,goal:Math.max(3,source.active_last7)*goalPerPlayer});
      const daily=[...new Set(source.days.map(d=>d.day))].sort();let orderLast=[];
      for(const day of daily){table.newDay(day);let attending=source.days.filter(d=>d.day===day);if(scenario==='reduced_attendance')attending=attending.filter(()=>random()<.35);
        const order=[...attending];for(let i=order.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[order[i],order[j]]=[order[j],order[i]];}orderLast=order.map(d=>d.id);
        for(const record of attending){if(record.wordle)table.bonus(record.id,10);if(record.office)table.bonus(record.id,10);}
        const starts=new Set();
        const turn=record=>{const p=table.player(record.id),gadget=scenario!=='quiet'&&scenario!=='mixed'||scenario==='mixed'&&p.id%6===5,sol=solo.solutions.get(day),solution=gadget?sol.gadget:sol.none;
          if(!starts.has(p.id)){table.action(p.id,'start');starts.add(p.id);}
          if(!p.run)return false;
          const fighter=scenario.startsWith('conflict')||scenario==='mixed'&&p.id%3===0||scenario==='hunter'&&p.id===ids[0];
          if(fighter){if(p.coins>=100&&random()<.6)table.cast(p.id,'shield');const targets=table.ps.filter(v=>v.visible&&v.id!==p.id&&table.board.nodes[p.pos].links.includes(v.pos)).sort((a,b)=>b.points-a.points||a.id-b.id);if(!p.gadget&&targets.length&&random()<.2&&!table.pranks.some(e=>e.target===targets[0].id&&e.day===day))table.action(p.id,'gadget',{gadget:'prank',target_id:targets[0].id});for(const v of targets){if(table.cast(p.id,random()<.5?'freeze':'curse',v.id))break;}}
          const r=p.run;let code;
          if(scenario==='quiet')code=r.room<4?1:0;
          else if(scenario==='mixed'&&p.id%6<4){const types=['QQQ','QQQQQ','BBB','BBBBB'],policy=types[p.id%6];code=r.room>=policy.length?0:policy[r.room]==='Q'?1:2;}
          else code=solution.P[r.smoke?2:p.gadget?1:0][r.room][Math.min(r.bag,r.room*400)];
          if(code===0){table.action(p.id,'bank');return false;}
          if(code>=3){if(!p.gadget)table.action(p.id,'gadget',{gadget:code>=5?'smoke':'scanner'});}
          const to=chooseMove(table,p,random,fighter);if(to==null){table.stats.blocked_attempts++;if(r.room)table.action(p.id,'bank');else{table.stats.locked_at_start++;table.finish(p,0);}return false;}
          table.action(p.id,'explore',{style:code%2?'careful':'bold',to_node:to});return !!p.run;
        };
        if(scenario==='conflict_interleaved'){let todo=order;while(todo.length)todo=todo.filter(turn);}
        else for(const record of order)while(turn(record)){}
        // Po ukończeniu skoku nadal wolno rzucać z pozycji pozostałej na mapie.
        if(scenario.startsWith('conflict'))for(const record of order){const p=table.player(record.id);for(const v of table.ps.filter(v=>v.visible&&table.board.nodes[p.pos].links.includes(v.pos)))if(table.cast(p.id,'curse',v.id))break;}
        table.invariants();
      }
      for(const p of table.ps)if(p.run)table.finish(p,p.run.bag);table.invariants();
      const participants=table.ps.filter(p=>p.runs),winner=[...participants].sort((a,b)=>b.points-a.points||a.id-b.id)[0];
      if(winner){aggregate.winner_days+=winner.runs;aggregate.winner_late+=orderLast.indexOf(winner.id)>=orderLast.length/2;aggregate.hunter_wins+=winner.id===ids[0];}
      for(const p of participants){points.push(p.points);wallets.push(p.coins);aggregate.player_weeks++;aggregate.ending_coins+=p.coins;aggregate.negative_wallets+=p.coins<0;aggregate.total_days+=p.runs;
        const bucket=rankByAttendance[p.runs]||(rankByAttendance[p.runs]={players:0,points:0,wins:0});bucket.players++;bucket.points+=p.points;bucket.wins+=p===winner;}
      table.stats.pending=table.effects.filter(e=>e.status==='pending').length;
      for(const key of Object.keys(aggregate))if(key in table.stats)aggregate[key]+=table.stats[key];aggregate.weeks++;aggregate.vault_open+=table.unlocked;
      totalWeeks++;totalRuns+=table.stats.runs;totalEntries+=table.stats.entries;
    }
    points.sort((a,b)=>a-b);wallets.sort((a,b)=>a-b);
    results.push({scenario,week:source.week,month:source.week.slice(0,7),n:source.active_last7,capacity: E.buildOffice(source.active_last7).layer_sizes,...aggregate,points_p10:points[Math.floor(points.length*.1)]||0,points_median:points[Math.floor(points.length*.5)]||0,points_p90:points[Math.floor(points.length*.9)]||0,wallet_p10:wallets[Math.floor(wallets.length*.1)]||0,wallet_median:wallets[Math.floor(wallets.length*.5)]||0,wallet_p90:wallets[Math.floor(wallets.length*.9)]||0,rankByAttendance});
  }
  return {seed,repeats_per_historical_week:repeats,total_team_weeks:totalWeeks,total_runs:totalRuns,total_entries:totalEntries,results};
}
module.exports={Table,chooseMove,analyzeTeams};
