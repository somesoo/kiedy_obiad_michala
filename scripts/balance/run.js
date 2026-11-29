// Archiwalna analiza reguł sprzed planszy taktycznej.
'use strict';
if(require('../../lib/heist-engine').buildOffice(9).version>=4)throw Error('Reguły taktyczne: użyj scripts/balance/tactics.js. Ten skrypt odtwarza poprzedni model.');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {loadHistory}=require('./history'),{analyzeSolo}=require('./solo'),{analyzeTeams}=require('./team');
const source=process.argv[2];if(!source)throw Error('Podaj katalog nietkniętej kopii źródłowej.');
const hashes=Object.fromEntries(['michal.db','snakes.db'].map(name=>[name,crypto.createHash('sha256').update(fs.readFileSync(path.join(source,name))).digest('hex')]));
const history=loadHistory(source);console.log('Historia: '+history.summaries.map(m=>m.month+': '+m.moves+' ruchów').join(', '));
const solo=analyzeSolo(history,{trials:250000});console.log('Zakończono '+(solo.total_solo_runs+solo.total_effect_comparison_runs).toLocaleString('pl-PL')+' indywidualnych przypadków.');
const teams=analyzeTeams(history,solo,{repeats:2000});console.log('Zakończono '+teams.total_team_weeks+' tygodni biura / '+teams.total_runs+' skoków / '+teams.total_entries+' wejść.');
const {solutions,plans,...soloReport}=solo;
const report={schema:1,rules:{daily_heists:1,entries:5,start_coins:0,wordle_coins:10,office_coins:10,map:'n+5 slots across narrowing rooms; start is a safe waiting lobby',bumps:'only full rooms'},source_sha256:hashes,history:{summaries:history.summaries,last7:history.last7,legacy:history.legacy},solo:soloReport,teams};
for(const name of Object.keys(hashes))if(hashes[name]!==crypto.createHash('sha256').update(fs.readFileSync(path.join(source,name))).digest('hex'))throw Error('Źródło zostało zmienione.');
fs.mkdirSync('docs/balance',{recursive:true});fs.writeFileSync('docs/balance/results.json',JSON.stringify(report,null,2));console.log('Zapisano docs/balance/results.json. Źródło bez zmian.');
