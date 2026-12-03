'use strict';
const assert=require('node:assert/strict');
const { fixture }=require('../../test/helpers/heist-fixture');
const { Table }=require('./team');
const { rng,solve,play }=require('./solo');
const E=require('../../lib/heist-engine');
function verify({trials=200,seed=49312}={}){
  let actions=0;
  for(let trial=0;trial<trials;trial++){
    let cleanup;
    const f=fixture({after:fn=>{cleanup=fn;}},{recentMoves:Array.from({length:9},(_,i)=>[i+1,'2026-11-23'])});
    try{
      f.db.exec('UPDATE snakes.heist_profiles SET coins=200');f.slMetaSet('heist_vault_goal',1000000);
      const engineRng=rng(seed+trial),modelRng=rng(seed+trial),policy=rng(seed+trial+100000);
      f.random((min,max)=>min+Math.floor(engineRng()*(max-min)));
      const table=new Table([1,2,3,4],9,modelRng,{startCoins:200,goal:1000000});table.newDay('2026-11-23');
      const call=(id,action,extra={})=>{table.action(id,action,extra);f.act(id,action,extra);actions++;
        for(const p of table.ps){const actual=f.heist.state(p.id);assert.deepEqual([actual.me.coins,actual.me.points,actual.me.position,actual.shop.shield,actual.run?.room??null,actual.run?.loot??null,!!actual.run?.scan,!!actual.run?.insured],[p.coins,p.points,p.pos,p.shield,p.run?.room??null,p.run?.bag??null,!!p.run?.scan,!!p.run?.smoke],`trial ${trial}: ${action}, player ${p.id}`);}table.invariants();};
      for(const id of [1,2,3,4])call(id,'start');
      for(let round=0;round<5;round++)for(const id of [1,2,3,4]){
        const p=table.player(id);if(!p.run)continue;
        if(!p.gadget&&policy()<.3)call(id,'gadget',{gadget:policy()<.5?'scanner':'smoke'});
        const targets=table.ps.filter(v=>v.id!==id&&table.board.nodes[p.pos].links.includes(v.pos));
        if(targets.length&&!p.gadget&&policy()<.2&&!table.pranks.some(e=>e.target===targets[0].id&&e.day===table.day))call(id,'gadget',{gadget:'prank',target_id:targets[0].id});
        if(targets.length&&policy()<.6){const kind=policy()<.5?'freeze':'curse',v=targets[0];const can=table.player(id).coins>=(kind==='freeze'?30:20)&&table.effects.filter(e=>e.target===v.id&&e.kind===kind&&e.day===table.day).length<(kind==='freeze'?1:2)&&!table.effects.some(e=>e.target===v.id&&e.source===id&&e.kind===kind&&e.day===table.day)&&table.pending(v.id).length<2;if(can)call(id,'attack',{item:kind,target_id:v.id});}
        if(policy()<.15&&!p.shield&&p.coins>=55)call(id,'attack',{item:'shield'});
        if(p.run.room&&policy()<.15){call(id,'bank');continue;}
        const choices=table.board.nodes[p.pos].links.filter(to=>table.canEnter(id,to));if(!choices.length){if(p.run.room)call(id,'bank');continue;}
        const to=choices[Math.floor(policy()*choices.length)];call(id,'explore',{style:to===0||policy()<.5?'careful':'bold',to_node:to});
      }
    }finally{cleanup();}
  }
  if(E.buildOffice(9).version>=4)return {model:`tactical-v${E.buildOffice(9).version}`,real_sqlite_traces:trials,real_sqlite_actions:actions};
  // Dokładny solver i niezależne losowania muszą dawać zgodne średnie.
  const plan=E.dailyPlan('2026-11-23'),solution=solve(plan),random=rng(seed);let sum=0,sq=0;const runs=200000;
  for(let i=0;i<runs;i++){const r=play(plan,'optimal_none',random,solution);sum+=r.bag;sq+=r.bag*r.bag;}
  const avg=sum/runs,se=Math.sqrt((sq/runs-avg*avg)/runs);assert.ok(Math.abs(avg-solution.value)<5*se);
  return {real_sqlite_traces:trials,real_sqlite_actions:actions,solver_crosscheck_runs:runs,solver_exact:solution.value,solver_monte_carlo:avg,solver_standard_error:se};
}
module.exports={verify};
if(require.main===module)console.log(verify());
