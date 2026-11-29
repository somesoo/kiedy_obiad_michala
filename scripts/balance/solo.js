'use strict';
const E=require('../../lib/heist-engine');
function rng(seed){let x=seed>>>0;return()=>{x+=0x6D2B79F5;let t=x;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};}
const mean=a=>a.reduce((s,x)=>s+x,0)/Math.max(1,a.length);
function solve(plan,mode='none',{smokeRecovery=1}={}){
  const V=Array.from({length:3},()=>Array(6)),P=Array.from({length:3},()=>Array(5));
  for(let state=0;state<3;state++)V[state][5]=Float64Array.from({length:2001},(_,i)=>i);
  for(let k=4;k>=0;k--){
    const prefix=V.map(states=>{const a=states[k+1],p=new Float64Array(a.length+1);for(let i=0;i<a.length;i++)p[i+1]=p[i]+a[i];return p;});
    for(let state=0;state<3;state++){
      const a=V[state][k]=new Float64Array(k*400+1),policy=P[state][k]=new Uint8Array(a.length);
      const actions=[{scan:false,insured:state===2,next:state,code:1},{scan:false,insured:state===2,next:state,code:2}];
      if(state===0&&mode!=='none'){
        if(mode!=='smoke')actions.push({scan:true,insured:false,next:1,code:3},{scan:true,insured:false,next:1,code:4});
        if(mode!=='scanner')actions.push({scan:false,insured:true,next:2,code:5},{scan:false,insured:true,next:2,code:6});
      }
      for(let bag=0;bag<a.length;bag++){
        let best=k?bag:-Infinity,code=0;
        for(const action of actions){const o=E.options(plan.rooms[k],{scan:action.scan})[(action.code-1)%2],p=o.risk/100;
          const success=(prefix[action.next][bag+o.max+1]-prefix[action.next][bag+o.min])/(o.max-o.min+1);
          const value=p*(action.insured?Math.floor(bag*smokeRecovery):Math.floor(bag/4))+(1-p)*success;
          if(value>best+1e-10){best=value;code=action.code;}
        }
        a[bag]=best;policy[bag]=code;
      }
    }
  }
  return {value:V[mode==='none'?1:0][0][0],P};
}
function fixedValue(plan,seq){
  let next=Float64Array.from({length:seq.length*400+1},(_,i)=>i);
  for(let k=seq.length-1;k>=0;k--){const o=E.options(plan.rooms[k])[seq[k]==='Q'?0:1],p=o.risk/100,prefix=new Float64Array(next.length+1);for(let i=0;i<next.length;i++)prefix[i+1]=prefix[i]+next[i];
    const cur=new Float64Array(k*400+1);for(let bag=0;bag<cur.length;bag++)cur[bag]=p*Math.floor(bag/4)+(1-p)*(prefix[bag+o.max+1]-prefix[bag+o.min])/(o.max-o.min+1);next=cur;
  }return next[0];
}
function bestFixed(plan){let best={value:-Infinity};for(let len=1;len<=5;len++)for(let mask=0;mask<2**len;mask++){let seq='';for(let k=0;k<len;k++)seq+=(mask>>k)&1?'B':'Q';const value=fixedValue(plan,seq);if(value>best.value)best={seq,value};}return best;}
function play(plan,policy,random,solution,effect=null){
  let bag=0,state=policy==='optimal_gadget'?0:1,caught=false,steps=0,spentGadget=false,prank=false;
  for(let k=0;k<5;k++){
    let code=policy.startsWith('optimal')?solution.P[state][k][bag]:0;
    if(!policy.startsWith('optimal')){if(k>=policy.length)break;code=policy[k]==='Q'?1:2;}
    if(!code)break;
    const riskDraw=random(),lootDraw=random();steps++;
    let scan=code===3||code===4;
    if(scan){state=1;spentGadget=true;}if(code===5||code===6){state=2;spentGadget=true;}
    const currentEffect=effect&&effect.at===k?effect.kind:null;
    if(currentEffect==='freeze'||currentEffect==='backtrack')continue;
    const o=E.options(plan.rooms[k],{scan,prank})[(code-1)%2];
    if(riskDraw*100<Math.min(85,o.risk+(currentEffect==='alarm'?15:currentEffect==='prank'?8:0))){bag=state===2?bag:Math.floor(bag/4);caught=true;break;}
    let reward=o.min+Math.floor(lootDraw*(o.max-o.min+1));if(currentEffect==='half_loot')reward=Math.floor(reward/2);bag+=reward;
  }
  return {bag,caught,steps,spentGadget};
}
function summarize(hist,n,sum,sq,caught,steps){const avg=sum/n,sd=Math.sqrt(Math.max(0,sq/n-avg*avg));const quant=q=>{let c=0;for(let i=0;i<hist.length;i++){c+=hist[i];if(c>=n*q)return i;}return hist.length-1;};return{runs:n,mean:avg,ci95:1.96*sd/Math.sqrt(n),p10:quant(.1),median:quant(.5),p90:quant(.9),zero_pct:100*hist[0]/n,caught_pct:100*caught/n,entries_per_run:steps/n,first_run_can_afford:Object.fromEntries([20,30,55].map(cost=>[cost,100*hist.slice(cost).reduce((s,x)=>s+x,0)/n]))};}
function analyzeSolo(history,{trials=200000,seed=284211}={}){
  const random=rng(seed),policies=[...Array.from({length:5},(_,i)=>'Q'.repeat(i+1)),...Array.from({length:5},(_,i)=>'B'.repeat(i+1)),'best_fixed','optimal_none','optimal_gadget'];
  const dates=[...new Set(history.daily.map(d=>d.day))],plans=new Map(dates.map(d=>[d,E.dailyPlan(d)]));
  const solutions=new Map(dates.map(d=>[d,{none:solve(plans.get(d)),gadget:solve(plans.get(d),'both'),smoke:solve(plans.get(d),'smoke'),scanner:solve(plans.get(d),'scanner'),fixed:bestFixed(plans.get(d))}]));
  const exact=history.summaries.map(m=>{const days=dates.filter(d=>d.startsWith(m.month));return{month:m.month,days:days.length,adaptive:mean(days.map(d=>solutions.get(d).none.value)),gadget:mean(days.map(d=>solutions.get(d).gadget.value)),smoke:mean(days.map(d=>solutions.get(d).smoke.value)),scanner:mean(days.map(d=>solutions.get(d).scanner.value)),best_fixed:mean(days.map(d=>solutions.get(d).fixed.value)),fixed_choices:days.reduce((a,d)=>{const s=solutions.get(d).fixed.seq;a[s]=(a[s]||0)+1;return a;},{})};});
  const results=[];
  for(const m of history.summaries){const days=dates.filter(d=>d.startsWith(m.month));for(const policy of policies){const hist=new Uint32Array(2001);let sum=0,sq=0,caught=0,steps=0;
    for(let i=0;i<trials;i++){const d=days[i%days.length],sol=solutions.get(d),pol=policy==='best_fixed'?sol.fixed.seq:policy;const r=play(plans.get(d),pol,random,policy==='optimal_gadget'?sol.gadget:sol.none);hist[r.bag]++;sum+=r.bag;sq+=r.bag*r.bag;caught+=r.caught;steps+=r.steps;}
    results.push({month:m.month,policy,...summarize(hist,trials,sum,sq,caught,steps)});
  }}
  const effects=[];const damageTrials=Math.max(20000,Math.floor(trials/2));
  for(const kind of ['freeze','alarm','half_loot','backtrack','pickpocket','prank'])for(let at=0;at<5;at++){
    let diff=0,sq=0,triggered=0;for(let i=0;i<damageTrials;i++){const d=dates[i%dates.length],localSeed=Math.floor(random()*4294967296),sol=solutions.get(d).none;const a=play(plans.get(d),'optimal_none',rng(localSeed),sol),b=play(plans.get(d),'optimal_none',rng(localSeed),sol,{at,kind});let delta=a.bag-b.bag;diff+=delta;sq+=delta*delta;triggered+=a.steps>at;}
    const avg=diff/damageTrials;effects.push({kind,entry:at+1,runs:damageTrials,banked_damage_mean:avg,ci95:1.96*Math.sqrt(Math.max(0,sq/damageTrials-avg*avg)/damageTrials),reached_pct:triggered/damageTrials*100});
  }
  return {seed,trials_per_policy_month:trials,total_solo_runs:results.reduce((s,r)=>s+r.runs,0),total_effect_comparison_runs:effects.length*damageTrials*2,exact,results,effects,solutions,plans};
}
module.exports={rng,mean,solve,bestFixed,fixedValue,play,analyzeSolo};
