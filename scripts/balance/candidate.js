// Archiwalna analiza reguł sprzed planszy taktycznej.
'use strict';
if(require('../../lib/heist-engine').buildOffice(9).version>=4)throw Error('Reguły taktyczne: użyj scripts/balance/tactics.js. Ten skrypt odtwarza poprzedni model.');
const fs=require('node:fs');
const {loadHistory}=require('./history'),{solve}=require('./solo'),{analyzeTeams}=require('./team');
const E=require('../../lib/heist-engine');
const source=process.argv[2];if(!source)throw Error('Podaj źródłową kopię.');
const history=loadHistory(source),dates=[...new Set(history.daily.map(d=>d.day))],solutions=new Map();
const recovery=.6,goalPerPlayer=450;
for(const day of dates){const plan=E.dailyPlan(day);solutions.set(day,{none:solve(plan),gadget:solve(plan,'both',{smokeRecovery:recovery}),smoke:solve(plan,'smoke',{smokeRecovery:recovery}),scanner:solve(plan,'scanner')});}
const teams=analyzeTeams(history,{solutions},{repeats:1000,smokeRecovery:recovery,goalPerPlayer,scenarios:['quiet','mixed','rational','conflict','conflict_interleaved']});
const days=dates.filter(d=>d.startsWith('2026-11')),avg=key=>days.reduce((s,d)=>s+solutions.get(d)[key].value,0)/days.length;
const result={applied:false,smoke_recovery:recovery,goal_per_active_player:goalPerPlayer,exact_november:{smoke:avg('smoke'),scanner:avg('scanner'),best_gadget:avg('gadget')},teams};fs.writeFileSync('docs/balance/candidate.json',JSON.stringify(result,null,2));console.log('Wariant porównawczy: '+teams.total_team_weeks+' tygodni i '+teams.total_runs+' skoków.');
