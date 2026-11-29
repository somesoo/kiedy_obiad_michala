from pathlib import Path
import json, html, re
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

out = Path('docs/balance')
r=json.loads((out/'results.json').read_text()); c=json.loads((out/'candidate.json').read_text()); v=json.loads((out/'validation.json').read_text())
def aggregate(data, scenario):
    rows=[x for x in data['results'] if x['scenario']==scenario and x['month']=='2026-11']
    total=lambda k: sum(x[k] for x in rows)
    return dict(bank=total('banked')/total('runs'), bumps=100*total('runs_with_bump')/total('runs'),vault=100*total('vault_open')/total('weeks'),wallet=total('ending_coins')/total('player_weeks'),casts=total('casts')/total('runs'),pending=100*total('pending')/max(1,total('casts')))
f=lambda n: f'{n:.1f}'.replace('.',',')
baseline=aggregate(r['teams'],'conflict');candidate=aggregate(c['teams'],'conflict')
nov=next(x for x in r['solo']['exact'] if x['month']=='2026-11')
plt.rcParams.update({'font.family':'DejaVu Sans','font.size':11,'axes.spines.top':False,'axes.spines.right':False,'svg.fonttype':'none'})
fig,axs=plt.subplots(1,3,figsize=(15,4.7));fig.patch.set_facecolor('#fafaf7')
for ax in axs: ax.set_facecolor('#fafaf7')
a=axs[0]; vals=[x['players_per_workday'] for x in r['history']['summaries']];a.bar(['Wrzesień','Październik','Listopad*'],vals,color=['#829b9c','#547879','#225c5d']);a.set_title('Maleje liczba grających osób',loc='left',weight='bold',pad=18);a.set_ylabel('Gracze na dzień roboczy');a.set_ylim(0,14)
for i,x in enumerate(vals):a.text(i,x+.25,f(x),ha='center',weight='bold')
a=axs[1];vals=[nov['adaptive'],nov['scanner'],nov['smoke']];a.bar(['Bez gadżetu','Skaner','Dym'],vals,color=['#829b9c','#547879','#bd6a40']);a.set_title('Dym daje zbyt dużą przewagę',loc='left',weight='bold',pad=18);a.set_ylabel('Średni łup / skok, solver dokładny');a.set_ylim(0,250)
for i,x in enumerate(vals):a.text(i,x+4,f(x),ha='center',weight='bold')
a=axs[2];labels=['Skoki ze zbiciem','Otwarcie sejfu'];x=[0,1];a.bar([i-.18 for i in x],[baseline['bumps'],baseline['vault']],width=.36,color='#bd6a40',label='Obecne parametry');a.bar([i+.18 for i in x],[candidate['bumps'],candidate['vault']],width=.36,color='#225c5d',label='Dym 60%, sejf n×450');a.set_xticks(x,labels);a.set_ylim(0,65);a.set_ylabel('% przypadków');a.set_title('Wariant z większą interakcją',loc='left',weight='bold',pad=18)
for i,(b,z) in enumerate(zip([baseline['bumps'],baseline['vault']],[candidate['bumps'],candidate['vault']])):a.text(i-.18,b+1,f(b)+'%',ha='center',fontsize=10);a.text(i+.18,z+1,f(z)+'%',ha='center',fontsize=10)
a.legend(frameon=False,fontsize=9,loc='upper left')
fig.text(.02,.015,'* Listopad do 27.11; po prawej model z atakami, wizyty kolejno po sobie. Wyniki zależą od przyjętych zachowań graczy.',fontsize=9,color='#526164')
fig.tight_layout(rect=(0,.065,1,1),w_pad=2.3);fig.savefig(out/'balance.png',dpi=170);fig.savefig(out/'balance.svg');plt.close(fig)

months='\n'.join(f"| {m['month']} | {m['workdays']} | {m['players']} | {m['moves']} | {f(m['moves_per_workday'])} | {f(m['players_per_workday'])} |" for m in r['history']['summaries'])
labels={'Q':'Cicho, wyjście po 1','QQQ':'Cicho, wyjście po 3','QQQQ':'Cicho, wyjście po 4','QQQQQ':'Cicho do 5','BBB':'Odważnie do 3','BBBBB':'Odważnie do 5','optimal_none':'Najlepsze decyzje bez gadżetu','optimal_gadget':'Najlepsze decyzje z gadżetem'}
strats='\n'.join(f"| {labels[x['policy']]} | {f(x['mean'])} ± {f(x['ci95'])} | {f(x['caught_pct'])}% | {x['p10']}–{x['p90']} |" for x in r['solo']['results'] if x['month']=='2026-11' and x['policy'] in labels)
scenarios={'quiet':'Wszyscy cicho, wyjście po 4','mixed':'Mieszane umiejętności i ataki','rational':'Wszyscy optymalnie, bez ataków','conflict':'Optymalnie, ataki, osobne wizyty','conflict_interleaved':'Ataki, ruchy graczy na przemian','reduced_attendance':'Tylko 35% dawnych dni aktywności','hunter':'Jeden agresor przeciw pozostałym'}
team='\n'.join(f"| {label} | {f(a['bank'])} | {f(a['bumps'])}% | {f(a['vault'])}% | {f(a['wallet'])} |" for name,label in scenarios.items() for a in [aggregate(r['teams'],name)])
combined=r['solo']['total_solo_runs']+r['solo']['total_effect_comparison_runs']+r['teams']['total_runs']+c['teams']['total_runs']+v['solver_crosscheck_runs']
text=f'''# Biurowy Skok — analiza balansu

**Wniosek: jeden skok dziennie i pojemności pokoi są spójne z celem gry, ale obecny balans wymaga korekty dymu i celu sejfu.** Najlepiej wypadł wariant: dym zabezpiecza 60% torby przy wpadce, sejf wymaga n×450. To rekomendacja z symulacji; tych dwóch parametrów nie zmieniono w grze.

![Wyniki analizy](balance.png)

## Co zostało uwzględnione

Jeden skok dziennie, do pięciu wejść. Saldo bazowe 0; Wordle i biuro po 10 coins bez punktów rankingowych. Mapa ma n+5 miejsc podzielonych między pokoje, dla n=9 pojemności 4/3/3/2/1 plus start. Zbicie dopiero po wejściu do pełnego pokoju. Rzuty tylko do sąsiedniego pokoju. Tarcze, dzienne limity zbić i ataków, kolejki efektów, wszystkie cztery klątwy, mróz, skaner, dym, psikus, bankowanie i wspólny sejf.

Recepcja jest bezpieczną poczekalnią i mieści wszystkich oczekujących. Jedno miejsce startowe w n+5 nie blokuje dołączania. Tarcza odsyła atakującego do poprzedniego pokoju; zajętość nie przekracza pojemności. Jeśli cofnięcie przez klątwę prowadzi do pełnego pokoju, gracz wraca do recepcji.

Stary sezon zachowuje wynik i saldo. Użytkownik wybrał wymianę starych biletów po 10 coins: źródło ma 5 takich biletów u 3 osób, maksymalnie 20 coins na osobę. To jawny wyjątek ponad zerowe saldo bazowe. Główna symulacja zaczyna się bez tego zwrotu i bez starej broni. W źródle została jedna stara klątwa u jednej osoby. Jej wpływ początkowy nie jest częścią średnich symulacji.

## Historia aktywności

| Miesiąc | Dni robocze w oknie | Różni gracze | Ruchy | Ruchy / dzień roboczy | Grający / dzień roboczy |
| --- | ---: | ---: | ---: | ---: | ---: |
{months}

Listopad obejmuje 1–27.11. Dni robocze to dni pon–pt, także bez ruchów; nie odjęto świąt ani urlopów. Liczba osób grających dziennie spadła o około 40% od września. Ci, którzy zostali, wykonywali więcej ruchów podczas aktywnego dnia (4,05 → 4,72). To wskazuje przede wszystkim na spadek frekwencji, a nie liczby kliknięć pozostałych graczy. Nie dowodzi, że sam event albo jego brak był przyczyną.

Po podziale na wizyty z przerwą >30 min wychodzi 1,05–1,10 wizyty na aktywny dzień. Odtworzono historyczne dni obecności, ale nie zakładano, że każdy stary ruch stanie się osobnym nowym skokiem. Ostatnie siedem dni kończące się 28.11 daje 9 różnych osób w unii Wordle i węży. Brak rekordów Wordle za wrzesień i październik nie jest dowodem, że wtedy nikt nie grał; nie dopisano fikcyjnych bonusów.

## Skala i kontrola modelu

Łącznie **{combined:,} przypadków**: {r['solo']['total_solo_runs']:,} skoków indywidualnych, {r['solo']['total_effect_comparison_runs']:,} przebiegów porównań efektów, {r['teams']['total_runs']:,} skoków biura, {c['teams']['total_runs']:,} skoków wariantu porównawczego i {v['solver_crosscheck_runs']:,} losowań sprawdzających solver. To **228 000 tygodni biura**, odtwarzających 12 historycznych tygodni od 7.09 do 23.11; nie są to niezależne pomiary ludzkiego zachowania.

Poza Monte Carlo użyto dokładnego programowania dynamicznego: wszystkie sposoby wejścia, możliwe całkowite wartości torby, moment bankowania i użycia gadżetu. Sprawdzono też wszystkie 62 stałe sekwencje cicho/odważnie z wyjściem po 1–5 wejściach na każdy z 63 historycznych dni z ruchem.

Szybki model porównano z rzeczywistym silnikiem SQLite: **{v['real_sqlite_traces']} losowych przebiegów, {v['real_sqlite_actions']} akcji**, po każdej sprawdzając saldo, punkty, pozycję, tarczę, torbę, wejścia i gadżety. Kontrolowano pojemności, limit jednego skoku oraz bilans waluty. Solver dał {v['solver_exact']:.3f}, niezależny Monte Carlo {v['solver_monte_carlo']:.3f} ± {1.96*v['solver_standard_error']:.3f}.

Ziarna losowania są stałe i zapisane w JSON. Bazy źródłowe otwierano tylko do odczytu; SHA256 pozostały zgodne. Raport nie zawiera nicków, tokenów ani rozwiązań Wordle.

## Ryzyko i opłacalność skoku

Wyniki dla warunków z listopada, bez innych graczy. Przedział ± to 95% przedział błędu średniej Monte Carlo; zakres 10–90% opisuje rozrzut wyników pojedynczych skoków.

| Strategia | Średni łup ± błąd | Wpadki | Wynik 10–90% |
| --- | ---: | ---: | ---: |
{strats}

Bez gadżetu najlepsza strategia zwykle kończy się po 3–4 wejściach. Gra nie nagradza stale jednego przycisku: na większości dni najlepsze jest kilka ostrożnych wejść i jedno odważne przed wyjściem. Natomiast obowiązkowe pchanie się do piątego pokoju obniża wynik. Jest to sensowny wybór ryzyka, o ile interfejs jasno mówi, że pięć wejść jest limitem, a nie obowiązkiem.

**Dym dominuje.** Dokładna średnia w listopadzie: bez gadżetu {f(nov['adaptive'])}, skaner {f(nov['scanner'])}, dym {f(nov['smoke'])}. To +64% wobec gry bez gadżetu i +34% wobec skanera. Optymalny gracz z dymem często celowo gra do alarmu, bo zachowuje całą dotychczasową torbę. Niemal 89% takich skoków kończy się wpadką, co odsyła pionki do recepcji i ogranicza dalsze kontakty na mapie. Darmowy psikus odbierający innym kilkanaście oczekiwanych punktów jest słabą alternatywą wobec około 83 punktów własnej korzyści z dymu.

## Zbicia, ataki i gospodarka

Wyniki tygodni zaczynających się w listopadzie. Osobne wizyty oznaczają dokończenie skoku przez jednego gracza przed kolejną wizytą; wariant naprzemienny przeplata wejścia graczy. Rzeczywista gra może leżeć pomiędzy nimi. Portfel dotyczy uczestników tygodnia i startu od zera, bez kupowania kosmetyki.

| Scenariusz | Łup / skok | Skoki ze zbiciem | Tygodnie z otwartym sejfem | Średni portfel na koniec |
| --- | ---: | ---: | ---: | ---: |
{team}

Sama mapa n+5 nie gwarantuje częstych zbić. Przy bezpieczniejszej grze cicho występują w prawie połowie skoków; przy dominacji pełnego dymu tylko w około 8%. To interakcja zasad, a nie wada liczby losowań. Ataki za coins mogą być rzucane także po zakończeniu skoku. W modelu konfliktowym wychodzi około {f(baseline['casts'])} płatnego ataku na skok; około {f(baseline['pending'])}% płatnych ataków zostaje w kolejce na koniec tygodnia. Oczekujące efekty nie znikają w prawdziwej grze, więc to opóźnienie, nie zmarnowany przedmiot.

Przy pierwszym ruchu mróz obniża średni łup strategii bez gadżetu o około 15, a losowa klątwa o około 11 punktów łupu. Kieszonkowiec oddzielnie przelewa 25 coins, nie zmienia rankingu. Późniejsze efekty mają inny wynik, a część nie uruchamia się, jeśli gracz wcześniej bankuje. Model indywidualny cofnięcia obejmuje utratę wejścia, model biura także zmianę pokoju. Porównania pojedynczych efektów nie obejmują przyszłych skoków ani wartości zajętej pozycji.

Ceny 20/30/55 pozwalają zacząć atakowanie już po pierwszym zabezpieczeniu torby. Wordle i biuro razem finansują jedną klątwę bez dodatkowego skoku. Po kilku aktywnych dniach waluta się kumuluje; w kolejnych tygodniach może przestać ograniczać ataki. Obecne dzienne limity celu nadal ograniczają skupianie ataków. Na start nie podnosiłbym cen bez krótkiego testu z ludźmi; trzeba obserwować liczbę rzutów i salda przez 2–4 tygodnie.

Dni obecności mocno wpływają na ranking: w listopadowym scenariuszu konfliktowym zwycięzca gra średnio 4,52 dnia, przeciętny uczestnik 3,50. Jeden skok dziennie wyrównuje liczbę prób w danym dniu, ale nie wyrównuje tygodniowej obecności. Nie przenosiłbym bonusów Wordle do punktów rankingu.

## Zalecany wariant porównawczy

**Dym chroni 60% torby przy wpadce, sejf wymaga n×450 zamiast n×900.** Skaner i dym dają wtedy bardzo podobny wynik: odpowiednio {f(c['exact_november']['scanner'])} i {f(c['exact_november']['smoke'])}. Bankowanie znowu ma znaczenie również po użyciu dymu.

| Model z atakami, osobne wizyty | Obecnie | Wariant |
| --- | ---: | ---: |
| Średni łup / skok | {f(baseline['bank'])} | {f(candidate['bank'])} |
| Skoki ze zbiciem | {f(baseline['bumps'])}% | {f(candidate['bumps'])}% |
| Otwarcie sejfu w tygodniu | {f(baseline['vault'])}% | {f(candidate['vault'])}% |
| Portfel na koniec tygodnia | {f(baseline['wallet'])} | {f(candidate['wallet'])} |

To sensowniejszy punkt startowy do testu w biurze: więcej zbić i realna szansa wspólnego sukcesu. Przy niskiej frekwencji lub wielu pochopnych decyzjach nawet ten cel może być za trudny: w scenariuszu mieszanym wariant otwiera sejf tylko w około 8% tygodni. Warto więc ustalić docelową częstość sukcesu dla faktycznej grupy; n×450 nie jest uniwersalnie „dobrą” wartością.

Nie zmieniono w kodzie dymu ani celu na podstawie samego modelu. Wprowadzono zatwierdzone zasady: jeden skok dziennie, coins za bonusy, zerowy bazowy start i wymianę biletów, miejsca w pokojach oraz zbicie wyłącznie przy pełnym pokoju.

## Granice wniosków

Symulacja szacuje skutki reguł przy zadanych zachowaniach, nie przewiduje powrotu znudzonych graczy. Nie modeluje zmów, kupowania kosmetyki, manualnych grantów administratora, wielotygodniowej inflacji ani psychologii przegranej. Większość tygodni zaczyna z pionkami w recepcji; faktyczna gra zachowuje pozycje i efekty między tygodniami. Analiza tygodni jest więc porównaniem pierwszych tygodni sezonu, nie pełnym modelem długoterminowym. Wznowienie po przerwie, strefa czasu i koronacje są dodatkowo objęte testami produkcyjnego silnika.

Próg 30 minut odtwarza wizyty ze starych ruchów; nie ma danych o samym otwieraniu strony. Kolejność graczy w scenariuszu biura jest losowana, nie odtwarza ich godzin pracy. Nie wyciągano brakujących wygranych Wordle z dawnych biletów. Wysoka liczba przebiegów zmniejsza szum losowy, ale nie usuwa tych założeń.

## Reprodukcja

W katalogu repozytorium:

```sh
node scripts/balance/run.js /ścieżka/do/nietkniętej-kopii
node scripts/balance/candidate.js /ścieżka/do/nietkniętej-kopii
node scripts/balance/verify.js
MPLCONFIGDIR=/tmp/skok-mpl python3 scripts/balance/report.py
npm test
```

Szczegóły: `results.json`, `candidate.json`, `validation.json`. Bieżące ceny, rozkłady łupu i ryzyka są pobierane z `lib/heist-engine.js`. Po zmianie transakcji należy ponownie zweryfikować szybki model `team.js` przeciw silnikowi SQLite.
'''.replace(f'{combined:,}',f'{combined:,}'.replace(',',' '))
(out/'report.md').write_text(text)
# Samodzielny HTML: tabele i wykres są osadzone, brak sieci i zewnętrznych skryptów.
parts=[];in_table=False;in_code=False
for line in text.splitlines():
    if line.startswith('```'):
        if in_table:parts.append('</tbody></table></div>');in_table=False
        parts.append('</code></pre>' if in_code else '<pre><code>');in_code=not in_code;continue
    if in_code:parts.append(html.escape(line)+'\n');continue
    if line.startswith('|'):
        if re.match(r'^\|[ :|\-]+$',line):continue
        cells=[x.strip() for x in line.strip('|').split('|')]
        if not in_table:parts.append('<div class="scroll"><table><tbody>');in_table=True;tag='th'
        else:tag='td'
        parts.append('<tr>'+''.join(f'<{tag}>{html.escape(x)}</{tag}>' for x in cells)+'</tr>');continue
    if in_table:parts.append('</tbody></table></div>');in_table=False
    if not line:continue
    if line.startswith('!['):parts.append((out/'balance.svg').read_text().split('?>')[-1]);continue
    escaped=html.escape(line);escaped=re.sub(r'\*\*(.+?)\*\*',r'<strong>\1</strong>',escaped);escaped=re.sub(r'`(.+?)`',r'<code>\1</code>',escaped)
    if line.startswith('#'):
        count=len(line)-len(line.lstrip('#'));parts.append(f'<h{count}>{escaped[count:].strip()}</h{count}>')
    else:parts.append('<p>'+escaped+'</p>')
style='''body{font:16px/1.65 system-ui,sans-serif;color:#1d3036;background:#fafaf7;margin:0}main{max-width:1100px;padding:48px 28px 90px;margin:auto}h1{font-size:38px;line-height:1.15;letter-spacing:-1px}h2{font-size:25px;margin-top:45px;line-height:1.3}p{max-width:940px}strong{color:#174f50}svg{width:100%;height:auto}table{border-collapse:collapse;font-size:14px;width:100%;margin:15px 0}th{text-align:left;background:#e6eeeb}th,td{padding:11px 12px;border-bottom:1px solid #cad8d4}td:not(:first-child){text-align:right;font-variant-numeric:tabular-nums}.scroll{overflow:auto}pre{background:#e9efec;padding:20px;border-radius:8px;overflow:auto;font-size:13px}code{font-size:.9em}@media(max-width:650px){main{padding:24px 16px}h1{font-size:30px}table{min-width:650px}}'''
(out/'report.html').write_text('<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Biurowy Skok — analiza balansu</title><style>'+style+'</style><main>'+''.join(parts)+'</main></html>')
print('Zapisano report.md, report.html, balance.svg i balance.png')
