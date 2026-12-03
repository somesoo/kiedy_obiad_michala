'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const E=require('../../lib/heist-engine');
const {rng}=require('./solo');
function solve(day,allowGadget){
  const board=E.buildOffice(9),V=Array.from({length:6},()=>Array.from({length:3},()=>Array(6))),P=Array.from({length:6},()=>Array.from({length:3},()=>Array(5)));
  for(let node=0;node<6;node++)for(let state=0;state<3;state++)V[node][state][5]=Float64Array.from({length:2001},(_,i)=>i);
  for(let k=4;k>=0;k--){
    const prefix=V.map(states=>states.map(turns=>{const a=turns[k+1],p=new Float64Array(a.length+1);for(let i=0;i<a.length;i++)p[i+1]=p[i]+a[i];return p;}));
    for(let node=0;node<6;node++)for(let state=0;state<3;state++){
      const values=V[node][state][k]=new Float64Array(k*400+1),policy=P[node][state][k]=new Int16Array(values.length),actions=[];
      for(const to of board.nodes[node].links){if(!E.roomOpenAt(to,k+1))continue;
        const variants=[{scan:false,insured:state===2,next:state,gear:0}];
        if(allowGadget&&state===0&&to!==0)variants.push({scan:true,insured:false,next:1,gear:1},{scan:false,insured:true,next:2,gear:2});
        for(const variant of variants)for(const [style,o]of E.options(E.roomPlan(day,to,k),{scan:variant.scan}).entries())actions.push({to,style,o,...variant,code:1+to*6+variant.gear*2+style});
      }
      for(let bag=0;bag<values.length;bag++){
        let best=k?bag:-Infinity,code=0;
        for(const a of actions){let ev;if(a.to===0)ev=bag;else{const p=a.o.risk/100,mean=(prefix[a.to][a.next][bag+a.o.max+1]-prefix[a.to][a.next][bag+a.o.min])/(a.o.max-a.o.min+1);ev=p*(a.insured?Math.floor(bag*E.SMOKE_RECOVERY):Math.floor(bag/4))+(1-p)*mean;}
          if(ev>best+1e-9){best=ev;code=a.code;}
        }values[bag]=best;policy[bag]=code;
      }
    }
  }
  return {P,value:V[0][allowGadget?0:1][0][0]};
}
function simulate(day,policy,solution,random){let bag=0,pos=0,state=policy==='optimal_gadget'?0:1,steps=0,caught=false,route=[];
 const fixed={kitchen_loop:[1,2,1,2,1],upper_rush:[4,3,5,4,3],bank_after_server:[4]};
 for(let k=0;k<5;k++){
  let to,style=0,gear=0;
  if(fixed[policy]){if(k>=fixed[policy].length)break;to=fixed[policy][k];style=policy==='upper_rush'?1:0;}
  else{const code=solution.P[pos][state][k][bag];if(!code)break;const n=code-1;to=Math.floor(n/6);gear=Math.floor(n%6/2);style=n%2;}
  steps++;route.push(to);if(to===0){pos=0;break;}
  const o=E.options(E.roomPlan(day,to,k),{scan:gear===1})[style];if(gear===1)state=1;if(gear===2)state=2;
  if(Math.floor(random()*100)<o.risk){caught=true;bag=state===2?Math.floor(bag*E.SMOKE_RECOVERY):Math.floor(bag/4);pos=0;break;}
  bag+=o.min+Math.floor(random()*(o.max-o.min+1));pos=to;
 }return{bag,pos,steps,caught,route:route.join('→')};
}
function main(){const N=100000,results=[],exact=[];for(const day of ['2026-11-29','2026-12-01']){
 const none=solve(day,false),gadget=solve(day,true);exact.push({day,no_gadget:none.value,with_gadget:gadget.value});
 for(const policy of ['kitchen_loop','upper_rush','bank_after_server','optimal_none','optimal_gadget']){const random=rng(49129+results.length*1009),sol=policy==='optimal_gadget'?gadget:none;let sum=0,sq=0,steps=0,caught=0;const routes={};
  for(let i=0;i<N;i++){const r=simulate(day,policy,sol,random);sum+=r.bag;sq+=r.bag*r.bag;steps+=r.steps;caught+=r.caught;routes[r.route]=(routes[r.route]||0)+1;}
  const mean=sum/N,se=Math.sqrt(Math.max(0,sq/N-mean*mean)/N);if(policy.startsWith('optimal'))assert.ok(Math.abs(mean-sol.value)<5*se);
  results.push({day,policy,runs:N,mean,ci95:1.96*se,caught_pct:caught/N*100,entries:steps/N,top_routes:Object.entries(routes).sort((a,b)=>b[1]-a[1]).slice(0,5)});
 }
 }
 const result={model:'tactical-v5',total_runs:results.reduce((s,r)=>s+r.runs,0),assumptions:'Isolated player starting in Lobby; current prices and rules; no collisions, shields or attacks from other players. Exact solver includes position, carried loot, retreat, both entry styles and one free gadget.',exact,results};
 fs.mkdirSync('docs/balance',{recursive:true});fs.writeFileSync('docs/balance/tactics.json',JSON.stringify(result,null,2));
 console.log(JSON.stringify({runs:result.total_runs,exact,results:results.map(({day,policy,mean,caught_pct})=>({day,policy,mean,caught_pct}))},null,2));return result;
}
module.exports={solve,simulate};if(require.main===module)main();
