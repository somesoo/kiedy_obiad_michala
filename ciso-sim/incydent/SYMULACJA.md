# Próba wydajności: 50 graczy naraz

Sprawdza, czy SOAR, Cortex, n8n i SIEM nadążą za całą salą. [`symulacja.js`](symulacja.js) wpuszcza testowych graczy (domyślnie 30 łatwych
i 20 trudnych), którzy szukają śladów w logach, dzwonią i uruchamiają zadania przez SOAR na swoich kontach. Obciążają więc całą drogę
SOAR → Cortex → n8n → gra. Próba trwa 25 minut.

## 1. Środowisko (maszyna z grą, root)

1. Usuń stare konta, **zanim** podłączysz nowy SIEM: `lo-gra lista`, potem `lo-gra usun <gracz>` dla każdego. Kasuje to też ich wyniki.
2. Utwórz `/etc/lo-gra/siem.env` (właściciel root, prawa 600). Ostatnia linia tylko przy własnym certyfikacie.

   ```ini
   LO_SIEM_URL=https://<siem>:9200
   LO_SIEM_ADMIN=<administrator>
   LO_SIEM_ADMIN_HASLO=<hasło>
   LO_SIEM_PUBLICZNY=https://<siem>:9200
   LO_SIEM_GUI=https://<siem>/
   NODE_EXTRA_CA_CERTS=/etc/lo-gra/siem-ca.pem
   ```
3. Wdróż kod ze swojego komputera (Git Bash, katalog `ciso-sim`): `incydent/wdrozenie/wdroz.sh root@<maszyna>`
4. Połącz grę z SIEM-em. Przy własnym certyfikacie najpierw `export NODE_EXTRA_CA_CERTS=/etc/lo-gra/siem-ca.pem`.

   ```bash
   lo-gra instaluj
   systemctl restart lo-gra
   lo-gra admin szef        # hasło prowadzącego pokaże się raz
   ```

   `instaluj` tworzy `/etc/lo-gra/lo-gra.env` od nowa. Własne ustawienia (`LO_AUTO_ZGODA`, `LO_LIMIT_GIER`) dopisz ponownie i zrestartuj usługę.
5. Zagraj sam jedną łatwą grę do końca i wejdź w trudną.

Licencje SIEM-u i SOAR-a muszą pozwalać na tyle jednoczesnych zalogowań, ilu jest graczy. Konta testowe też się liczą.

## 2. Symulacja (inna maszyna niż gra, Node 22 lub nowszy)

Hasło testowe: 8–64 znaki, bez spacji, dwukropka i polskich liter. Haseł nie podawaj w argumentach, tylko w zmiennych.

PowerShell, z katalogu `ciso-sim`:

```powershell
$env:LO_SYM_GRA = "https://<maszyna>"
$env:LO_SYM_HASLO = "<hasło testowe>"
$env:LO_SYM_ADMIN = "szef"                             # zatwierdza konta i dodaje gry przy powtórce
$env:LO_SYM_ADMIN_HASLO = "<hasło prowadzącego>"
$env:LO_SYM_SIEM = "https://<siem>:9200"               # opcjonalnie: zapytania wprost do SIEM-u
$env:NODE_EXTRA_CA_CERTS = "C:\sciezka\ca.pem"         # tylko przy własnym certyfikacie
```

Bash: to samo jako `export LO_SYM_GRA=https://<maszyna>` i tak dalej. Potem w tym samym oknie:

```bash
node incydent/symulacja.js konta                       # raz, kilkanaście minut
node incydent/symulacja.js graj --latwe=5 --trudne=5   # najpierw mała próba
node incydent/symulacja.js graj                        # 50 graczy, dopiero gdy mała się udała
```

| Opcja | Domyślnie | Znaczenie |
|---|---|---|
| `--latwe`, `--trudne` | 30, 20 | ilu graczy na poziomie |
| `--rozrzut` | 5 | w ciągu ilu minut wszyscy zaczynają |
| `--minuty` | 25 | kiedy koniec próby |
| `--szturm` | 20 | ile osób klika „Odetnij komputer od sieci" w tej samej chwili, 4 minuty przed końcem |

`Ctrl+C` przerywa próbę i pokazuje raport z tego, co już zmierzono. W trakcie patrz na maszynie z grą na `top` i `journalctl -u lo-gra -f`:
najciężej jest między 8. a 20. minutą i w czasie szturmu.

## 3. Raport

Liczy się kolumna „95%", w sekundach.

| Pomiar | Dobrze | Źle |
|---|---|---|
| kliknięcie w SOAR-ze → gra | do 15 | ponad 60 albo choć jedno zgubione |
| szturm: kliknięcie → gra | do 15 | ponad 60 albo choć jedno zgubione |
| świeżość logów w SIEM-ie | do 30 | ponad 60 |
| start gry | do 30 | ponad 60 |
| logowanie do SOAR-a | do 5 | ponad 15 |
| zapytanie w SIEM-ie | do 3 | ponad 10 |
| ekran gry | do 1 | ponad 3 |

„SOAR tylko do odczytu po grze" mówi, czy po końcu gry konto gracza naprawdę straciło prawo do zmian. Wszystkie pomiary z minutami są
w pliku `symulacja-<data>.json`.

## 4. Po próbie

`node incydent/symulacja.js usun` wypisze polecenie. Uruchom je na maszynie z grą: zwolni miejsca w licencji i wyczyści ranking.

## Gdy coś nie działa

| Objaw | Co sprawdzić |
|---|---|
| `fetch failed` | adres albo certyfikat (`NODE_EXTRA_CA_CERTS`) |
| konta się nie zakładają | na maszynie: `journalctl -u lo-gra-konta -n 50` |
| błędy przy logowaniu do SOAR-a | licencja: ilu osobom naraz pozwala się zalogować |
| „ZGUBIONE" w raporcie | Cortex i n8n: ile zadań naraz wykonują |
| „konta mają już grę za sobą" | podaj `LO_SYM_ADMIN` albo dodaj im gry w `/lo/admin` |

Skrypt jest sprawdzony na atrapie SOAR-a i SIEM-u (`test/symulacja.test.js`), a zakładania kont test nie obejmuje. Dlatego mała próba idzie pierwsza.
