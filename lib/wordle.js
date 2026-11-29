// ══════════════════════════════════════════════════════════════════════════
// ── OFFICE WORDLE ──
// ══════════════════════════════════════════════════════════════════════════
// Pierwsza gra tej apki. Skończyła się 2026-08-31 (GAME_END_AT) i po przerwie wróciła
// 2026-10-26 (GAME_RESUME_AT) — już jako dodatek do Snakes: odgadnięte hasło dnia daje
// Extra Move na planszy (deps.onWin, logika nagrody w server.js → lib/office.js). Strona
// pod /wordle, panel pod /wordle/admin, API pod /api/wordle/*. Moduł jest fabryką jak
// lib/boss.js — dostaje uchwyt bazy i helpery z server.js zamiast importować je z powrotem.
//
// Co zostało w rdzeniu (server.js), bo korzysta z tego także Snakes: tabela `players`,
// logowanie (/api/register, /api/me, authPlayer), checkAdmin, transaction, ensureColumn.
// Czas Warszawy i dni robocze są w lib/time.js.
//
// Wywołanie fabryki robi wszystko naraz, w tej kolejności co dawniej przy starcie
// serwera: migracja z czasów bukmacherki, schemat, seed haseł, słownik, trasy.
// Scheduler Discorda odpala start() z app.listen.

const path = require('path');
const fs = require('fs');
const {
  warsawParts, todayWaw, isWeekendStr, isoFromUTC, previousBusinessDay, firstBusinessDayOnOrAfter,
  DEFAULT_PLAY_HOURS, isPlayOpen, warsawWallTimeToMs
} = require('./time');

// Katalog projektu — moduł leży w lib/, a słownik, zestawy i slowa.json w korzeniu.
const ROOT = path.join(__dirname, '..');

module.exports = function createWordleModule(deps) {
  const { app, db, transaction, ensureColumn, authPlayer, checkAdmin, sendPage, APP_URL } = deps;
  // Nagroda w Snakes za odgadnięcie hasła. Woła ją trasa zgadywania WEWNĄTRZ swojej
  // transakcji (wygrana i nagroda zapisują się razem albo wcale), więc nie może otwierać
  // własnej. Zwraca 'roll' (ruch na dziś) albo 'item' (Extra Move do ekwipunku).
  const onWin = deps.onWin || (() => null);

  // Pierwszy dzień gry (hasło o order_index = 1). Hasła lecą tylko w dni robocze (pon–pt),
  // więc numer hasła = ile dni roboczych minęło od WORD_START (włącznie), a weekendy pomijamy.
  // Hasła lecą w sposób ciągły, niezależnie od miesięcznego resetu sezonu.
  const WORD_START = process.env.WORDLE_WORD_START || process.env.WORDLE_SEASON_START || '2026-07-27';

  // Sezon = miesiąc kalendarzowy. Leaderboard/streak/punkty liczą się per sezon i zerują 1. dnia
  // miesiąca. Do końca lipca trwa okres testowy; konkurs startuje od tego sezonu:
  const CONTEST_START = process.env.WORDLE_CONTEST_START || '2026-08'; // 'YYYY-MM'

  const MONTHS_PL = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec',
    'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];

  // ── PUNKTACJA ──
  const POINTS_PER_ATTEMPT_STEP = 10;   // baza = (max_prób - N + 1) * 10
  const LENGTH_BONUS_PER_LETTER = 2;    // +2 * długość hasła za trafienie
  const STREAK_BONUS_PER_DAY = 5;       // +5 * streak
  const STREAK_BONUS_CAP = 25;          // ...ale nie więcej niż +25
  const SPEED_BONUS_PLACES = 5;         // bonus za szybkość dla pierwszych 5 osób dnia: +5/+4/+3/+2/+1

  // Miejsce liczymy w kolejności ukończenia (kto pierwszy trafił hasło dnia), nie po liczbie prób.
  function speedBonusFor(place) {
    return place >= 1 && place <= SPEED_BONUS_PLACES ? SPEED_BONUS_PLACES - place + 1 : 0;
  }

  // Liczba prób na hasło = długość + 1
  function maxAttemptsFor(wordLength) {
    return wordLength + 1;
  }

  // ── MIGRACJA ──
  // Poprzedni rozdział to biurowa bukmacherka mundialowa. Office Wordle to nowy tryb —
  // zachowujemy graczy i logowanie, ale usuwamy tabele zakładów i budujemy schemat Wordle.
  const hasWordsTable = db.prepare(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='words'`
  ).get();
  if (!hasWordsTable) {
    db.exec(`
      DROP TABLE IF EXISTS bets;
      DROP TABLE IF EXISTS bet_withdrawals;
      DROP TABLE IF EXISTS results;
      DROP TABLE IF EXISTS matches;
      DROP TABLE IF EXISTS bank;
    `);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS words (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      word TEXT NOT NULL,
      order_index INTEGER UNIQUE NOT NULL
    );

    CREATE TABLE IF NOT EXISTS games (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      player_id INTEGER REFERENCES players(id),
      word_id INTEGER REFERENCES words(id),
      word_index INTEGER NOT NULL,
      guesses TEXT DEFAULT '[]',
      status TEXT DEFAULT 'in_progress',
      attempts_used INTEGER DEFAULT 0,
      points INTEGER DEFAULT 0,
      win_place INTEGER,
      speed_bonus INTEGER DEFAULT 0,
      played_on TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      finished_at DATETIME,
      UNIQUE(player_id, word_id)
    );
  `);

  ensureColumn('players', 'total_points', 'INTEGER DEFAULT 0');
  ensureColumn('players', 'last_word_index', 'INTEGER DEFAULT 0');
  ensureColumn('players', 'season', 'TEXT'); // sezon (YYYY-MM), w którym gracz ostatnio grał — do resetu streaka
  // Bonus za szybkość doszedł później niż tabela games — dokładamy kolumny do istniejącej bazy.
  ensureColumn('games', 'win_place', 'INTEGER');      // które to było trafienie danego dnia (1, 2, 3…)
  ensureColumn('games', 'speed_bonus', 'INTEGER DEFAULT 0');
  // Co dostał w Snakes za to hasło ('roll' | 'item', NULL = nic) — żeby ekran wyniku pokazał
  // to także po odświeżeniu strony, a nie tylko w odpowiedzi na zwycięską próbę.
  ensureColumn('games', 'snakes_bonus', 'TEXT');

  // Zamiana polskich znaków na ASCII — hasła muszą być grywalne na klawiaturze A–Z.
  const PL_ASCII = { Ą: 'A', Ć: 'C', Ę: 'E', Ł: 'L', Ń: 'N', Ó: 'O', Ś: 'S', Ź: 'Z', Ż: 'Z' };
  function toAsciiUpper(s) {
    return String(s).toUpperCase().replace(/[ĄĆĘŁŃÓŚŹŻ]/g, ch => PL_ASCII[ch]);
  }

  // Tasowanie Fisher-Yates
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Normalizacja hasła do postaci grywalnej (A–Z). Zwraca '' gdy nic nie zostaje.
  function normalizeWord(raw) {
    return toAsciiUpper(raw == null ? '' : raw).replace(/[^A-Z]/g, '');
  }

  // ── SEED HASEŁ ──
  // Hasła wczytujemy z slowa.json (jeśli istnieje), zamieniamy polskie znaki na ASCII
  // i TASUJEMY — order_index przydzielany losowo, więc hasła dnia lecą w losowej kolejności.
  const FALLBACK_WORDS = ['KAWA', 'BIURO', 'LAPTOP', 'PROJEKT', 'ZEBRANIE'];

  // Akceptuje zarówno listę stringów, jak i listę obiektów { word: ... } (stary format).
  function parseWordList(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .map(w => normalizeWord(typeof w === 'string' ? w : w && w.word))
      .filter(w => w.length >= 3 && w.length <= 12);
  }

  function loadSeedWords() {
    const file = path.join(ROOT, 'slowa.json');
    if (fs.existsSync(file)) {
      try {
        const words = parseWordList(JSON.parse(fs.readFileSync(file, 'utf8')));
        if (words.length) return words;
      } catch (e) {
        console.error('Nie udało się wczytać slowa.json:', e.message);
      }
    }
    return FALLBACK_WORDS.map(normalizeWord);
  }

  const seedCount = db.prepare('SELECT COUNT(*) AS c FROM words').get().c;
  if (seedCount === 0) {
    const insertWord = db.prepare('INSERT INTO words (word, order_index) VALUES (?, ?)');
    shuffle(loadSeedWords()).forEach((w, i) => insertWord.run(w, i + 1));
  }

  // ── WALIDACJA SŁOWNIKOWA (hybryda) ──
  // Zgadywane słowo musi być prawdziwe: albo jest w bundlowanym słowniku polskim (data/pl-words.txt,
  // zwinięty do ASCII), albo — jeśli go tam nie ma (rzadkie/odmienione słowo) — przechodzi test
  // fonotaktyczny. Blokuje to strzelanie samymi samogłoskami i "matematyczne" nie-słowa,
  // nie odrzucając przy tym normalnie zbudowanych, realnych słów. Hasła gry są zawsze dozwolone.
  const VOWELS = new Set(['A', 'E', 'I', 'O', 'U', 'Y']);
  const DICTIONARY = new Set();
  (function loadDictionary() {
    try {
      const file = path.join(ROOT, 'data', 'pl-words.txt');
      if (fs.existsSync(file)) {
        for (const w of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
          if (w) DICTIONARY.add(w);
        }
      } else {
        console.warn('Brak data/pl-words.txt — walidacja opiera się tylko na heurystyce.');
      }
    } catch (e) {
      console.error('Nie udało się wczytać słownika:', e.message);
    }
    for (const r of db.prepare('SELECT word FROM words').all()) DICTIONARY.add(r.word);
    console.log('Słownik zgadywanej:', DICTIONARY.size, 'słów');
  })();

  // Heurystyka fonotaktyczna — odsiewa nie-słowa (same samogłoski, mash spółgłosek, powtórki liter).
  function looksLikeWord(w) {
    const len = w.length;
    let vowels = 0;
    const counts = {};
    for (const c of w) {
      if (VOWELS.has(c)) vowels++;
      counts[c] = (counts[c] || 0) + 1;
      if (counts[c] > 3) return false;               // ta sama litera 4+ razy
    }
    if (vowels === 0) return false;                   // brak samogłoski
    if (vowels === len) return false;                 // same samogłoski (np. AEIOU)
    if (/(.)\1\1/.test(w)) return false;              // 3 identyczne litery pod rząd
    const ratio = vowels / len;
    if (ratio < 0.15 || ratio > 0.80) return false;   // nienaturalny udział samogłosek
    return true;
  }

  function isAllowedGuess(guess) {
    return DICTIONARY.has(guess) || looksLikeWord(guess);
  }

  // ── ZESTAWY HASEŁ ──
  // Gotowe paczki haseł na dany miesiąc leżą w sets/*.json:
  //   { "id": "2026-08", "label": "Sierpień 2026", "starts_on": "2026-08-01", "words": ["ALERT", ...] }
  // Admin ładuje taki zestaw jednym przyciskiem — hasła trafiają do puli od pierwszego dnia
  // roboczego miesiąca, w losowej kolejności, a wcześniejsze (rozegrane) dni zostają nietknięte.
  const SETS_DIR = path.join(ROOT, 'sets');

  function loadWordSets() {
    if (!fs.existsSync(SETS_DIR)) return [];
    return fs.readdirSync(SETS_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => {
        try {
          const raw = JSON.parse(fs.readFileSync(path.join(SETS_DIR, f), 'utf8'));
          const words = parseWordList(raw.words);
          if (!words.length) return null;
          const startsOn = /^\d{4}-\d{2}-\d{2}$/.test(raw.starts_on || '') ? raw.starts_on : null;
          if (!startsOn) return null;
          return {
            id: raw.id || path.basename(f, '.json'),
            label: raw.label || path.basename(f, '.json'),
            starts_on: startsOn,
            language: ['pl', 'en'].includes(raw.language) ? raw.language : null,
            autoload: raw.autoload !== false,
            words: [...new Set(words)]
          };
        } catch (e) {
          console.error(`Nie udało się wczytać zestawu ${f}:`, e.message);
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  }

  // Numer hasła, od którego zestaw wchodzi do puli
  function setStartIndex(set) {
    return businessDaysElapsed(firstBusinessDayOnOrAfter(set.starts_on));
  }

  // Granica nietykalna: do tego numeru hasła włącznie nie ruszamy niczego — to dni, które
  // ktoś już rozegrał, plus hasło aktualnie wiszące (ktoś może być w trakcie zgadywania).
  // Wyjątek: gdy na dzień bieżący NIE MA hasła, nikt go nie gra, więc ten dzień też wolno
  // obsadzić — inaczej zestaw wczytany w dniu, który stoi pusty (po przerwie, pierwszy zestaw
  // miesiąca wgrany w trakcie dnia), zaczynałby się od jutra, a dziś zostałoby bez hasła.
  function frozenThroughIndex() {
    const lastPlayed = db.prepare(`
      SELECT MAX(w.order_index) AS n FROM words w JOIN games g ON g.word_id = w.id
    `).get().n || 0;
    let current = supplyIndex();
    if (current >= 1 && !db.prepare('SELECT 1 FROM words WHERE order_index = ?').get(current)) current -= 1;
    return Math.max(Number(lastPlayed), current);
  }

  // Plan podmiany zestawu: [from..to] to jego zakres dni, ale nadpisujemy dopiero od write_from.
  function setPlan(set) {
    const from = setStartIndex(set);
    const to = from + set.words.length - 1;
    const writeFrom = Math.max(from, frozenThroughIndex() + 1);
    return { from, to, writeFrom, slots: to - writeFrom + 1 };
  }

  // Zestaw uznajemy za wczytany, gdy w podmienialnej części zakresu siedzą wyłącznie jego hasła.
  // Dni zamrożone (rozegrane) celowo pomijamy — po podmianie w trakcie miesiąca zostają tam
  // hasła z poprzedniej wersji zestawu i to jest w porządku.
  function isSetLoaded(set) {
    const { to, writeFrom, slots } = setPlan(set);
    if (slots <= 0) return true; // cały zakres już rozegrany — nie ma czego wczytywać
    const rows = db.prepare(
      'SELECT word FROM words WHERE order_index >= ? AND order_index <= ?'
    ).all(writeFrom, to);
    if (rows.length !== slots) return false;
    const inSet = new Set(set.words);
    return rows.every(r => inSet.has(r.word));
  }

  function setSummary(set) {
    const { from, to, writeFrom, slots } = setPlan(set);
    return {
      id: set.id,
      label: set.label,
      starts_on: set.starts_on,
      language: set.language,
      autoload: set.autoload,
      word_count: set.words.length,
      from_index: from,
      to_index: to,
      from_date: dateForIndex(from),
      to_date: dateForIndex(to),
      write_from_index: writeFrom,
      write_from_date: dateForIndex(writeFrom),
      frozen_days: Math.max(0, writeFrom - from),
      replaceable_days: Math.max(0, slots),
      is_loaded: isSetLoaded(set)
    };
  }

  // Ile dni roboczych (pon–pt) minęło od WORD_START do dateStr włącznie
  function businessDaysElapsed(dateStr) {
    const [sy, sm, sd] = WORD_START.split('-').map(Number);
    const [ey, em, ed] = dateStr.split('-').map(Number);
    let cur = Date.UTC(sy, sm - 1, sd);
    const end = Date.UTC(ey, em - 1, ed);
    if (end < cur) return 0;
    let n = 0;
    while (cur <= end) {
      const dow = new Date(cur).getUTCDay();
      if (dow !== 0 && dow !== 6) n++;
      cur += 86400000;
    }
    return n;
  }

  // Data (YYYY-MM-DD), w którą wypadnie hasło o danym numerze — odwrotność businessDaysElapsed.
  function dateForIndex(n) {
    if (!Number.isInteger(n) || n < 1) return null;
    const [y, m, d] = WORD_START.split('-').map(Number);
    let t = Date.UTC(y, m - 1, d);
    let count = 0;
    for (let i = 0; i < 20000; i++) {
      const dow = new Date(t).getUTCDay();
      if (dow !== 0 && dow !== 6) {
        count++;
        if (count === n) return isoFromUTC(t);
      }
      t += 86400000;
    }
    return null;
  }

  // Godzina, o której pojawia się nowe hasło (czasu Warszawy). Do tej godziny wisi wczorajsze.
  const playHours = deps.slPlayHours || (() => DEFAULT_PLAY_HOURS);

  // PRZERWA w grze: od GAME_END_AT do GAME_RESUME_AT wpisywanie jest zablokowane (faza
  // 'ended'), a UI pokazuje ranking końcowy i datę powrotu. Gra skończyła się 2026-08-31
  // 16:00 (CEST, +02:00) i wróciła 2026-10-26 o 8:00 (CET, +01:00 — od 25.10 czas zimowy).
  // Pierwotnie powrót był na 2.11; decyzja właściciela: od razu, z zestawem sets/2026-10.json.
  // Nadpisanie w .env: WORDLE_GAME_END_AT (puste = przerwy nie ma), WORDLE_RESUME_AT
  // (puste = gra nie wraca, jak dawniej). Hasła po powrocie lecą dalej tą samą numeracją dni
  // roboczych od WORD_START — dni przerwy po prostu nie mają rozegranych gier.
  const GAME_END_AT = process.env.WORDLE_GAME_END_AT != null ? process.env.WORDLE_GAME_END_AT : '2026-08-31T16:00:00+02:00';
  const GAME_RESUME_AT = process.env.WORDLE_RESUME_AT != null ? process.env.WORDLE_RESUME_AT : '2026-10-26T08:00:00+01:00';
  function gameHasEnded() {
    const now = Date.now();
    if (!GAME_END_AT || now < Date.parse(GAME_END_AT)) return false;
    return !GAME_RESUME_AT || now < Date.parse(GAME_RESUME_AT);
  }
  // Kiedy gra wraca (ISO) — tylko w czasie przerwy, do napisu „Wordle wraca …" na froncie.
  function resumesAt() {
    return gameHasEnded() && GAME_RESUME_AT ? new Date(Date.parse(GAME_RESUME_AT)).toISOString() : null;
  }
  function resumeLabel() {
    const d = new Date(Date.parse(GAME_RESUME_AT));
    const opt = { timeZone: 'Europe/Warsaw' };
    return `${d.toLocaleDateString('pl-PL', { ...opt, day: 'numeric', month: 'long' })} o ${d.toLocaleTimeString('pl-PL', { ...opt, hour: '2-digit', minute: '2-digit' })}`;
  }

  // Które hasło jest teraz aktualne i w jakiej fazie:
  //  - 'live'    : hasło dnia w godzinach gry, wspólnych ze Skokiem
  //  - 'expired' : po zamknięciu dzisiejsze hasło, przed otwarciem poprzednie
  //  - 'weekend' : sobota/niedziela — przerwa
  //  - 'ended'   : gra zakończona na stałe (patrz GAME_END_AT) — wpisywanie zablokowane na zawsze
  // Zwraca { phase, index, date } (index/date = null poza dniami z hasłem).
  function activePuzzle() {
    if (gameHasEnded()) {
      return { phase: 'ended', index: null, date: null };
    }
    const p = warsawParts();
    const today = `${p.y}-${p.mo}-${p.d}`;
    const hour = Number(p.h);
    const hours = playHours();

    if (isWeekendStr(today) && !hours.weekends) {
      return { phase: 'weekend', index: null, date: null };
    }
    if (hour >= hours.start) {
      const n = businessDaysElapsed(today);
      return { phase: isPlayOpen(Date.now(), hours) ? 'live' : 'expired', index: n >= 1 ? n : null, date: today };
    }
    // 00:00–08:00 w dzień roboczy: wisi jeszcze hasło poprzedniego dnia roboczego, ale zamknięte
    const prev = previousBusinessDay(today);
    const n = businessDaysElapsed(prev);
    return { phase: 'expired', index: n >= 1 ? n : null, date: prev };
  }

  // Numer aktualnie pokazywanego hasła (do rankingu dnia / panelu admina). null gdy brak.
  function currentPuzzleIndex() {
    return activePuzzle().index;
  }

  // Najwyższy zużyty indeks hasła — do liczenia zapasu w puli
  function supplyIndex() {
    const idx = currentPuzzleIndex();
    return idx !== null ? idx : businessDaysElapsed(todayWaw());
  }

  // Aktualnie pokazywane hasło (żywe LUB wygasłe — do wyświetlenia; null w weekend/przerwie)
  function currentWord() {
    const idx = currentPuzzleIndex();
    if (!idx) return null;
    return db.prepare('SELECT * FROM words WHERE order_index = ?').get(idx) || null;
  }

  // ── SEZON (miesiąc kalendarzowy) ──
  // W czasie przerwy (GAME_END_AT → GAME_RESUME_AT) sezon zamraża się na miesiącu, w którym gra
  // się skończyła — ranking końcowy zostaje. Po powrocie sezon to znów bieżący miesiąc.
  function currentSeasonId() {
    const p = gameHasEnded() ? warsawParts(new Date(Date.parse(GAME_END_AT))) : warsawParts();
    return `${p.y}-${p.mo}`; // 'YYYY-MM'
  }
  function seasonMonthLabel(id) {
    const [y, m] = id.split('-').map(Number);
    return `${MONTHS_PL[m - 1]} ${y}`;
  }
  function seasonLabel() {
    return seasonMonthLabel(currentSeasonId());
  }
  function isTestPeriod() {
    return currentSeasonId() < CONTEST_START;
  }
  // Granice bieżącego sezonu jako daty 'YYYY-MM-DD' [first, nextFirst)
  function seasonBounds() {
    const id = currentSeasonId();
    const [y, m] = id.split('-').map(Number);
    const first = `${id}-01`;
    let ny = y, nm = m + 1;
    if (nm > 12) { nm = 1; ny++; }
    const nextFirst = `${ny}-${String(nm).padStart(2, '0')}-01`;
    return { first, nextFirst };
  }

  function seasonInfo() {
    const ap = activePuzzle();
    const idx = ap.index;
    const supply = supplyIndex();
    const maxIndex = db.prepare('SELECT MAX(order_index) AS m FROM words').get().m || 0;
    const hasWord = idx !== null && !!db.prepare('SELECT 1 FROM words WHERE order_index = ?').get(idx);
    return {
      season_id: currentSeasonId(),
      season_label: seasonLabel(),
      is_test: isTestPeriod(),
      contest_start: CONTEST_START,
      phase: ap.phase,
      day_number: idx,
      is_weekend: ap.phase === 'weekend',
      is_ended: ap.phase === 'ended',
      resumes_at: resumesAt(),
      new_word_hour: playHours().start,
      play_hours: playHours(),
      play_closes_at: ap.date ? new Date(warsawWallTimeToMs(...ap.date.split('-').map(Number), playHours().end)).toISOString() : null,
      remaining_words: db.prepare('SELECT COUNT(*) AS c FROM words WHERE order_index > ?').get(supply).c,
      total_words: db.prepare('SELECT COUNT(*) AS c FROM words').get().c,
      max_index: maxIndex,
      supply_exhausted: idx !== null && idx > maxIndex,
      has_word_today: hasWord,
      speed_bonus_places: SPEED_BONUS_PLACES // publiczny znacznik: brak pola = działa stara wersja serwera
    };
  }

  // Streak/rekord ograniczone do bieżącego sezonu (0, jeśli gracz nie grał jeszcze w tym miesiącu)
  function effectiveStreaks(player) {
    return player.season === currentSeasonId()
      ? { current: player.current_streak, best: player.best_streak }
      : { current: 0, best: 0 };
  }

  // Punkty gracza w bieżącym sezonie (suma z gier tego miesiąca)
  function seasonPoints(playerId) {
    const { first, nextFirst } = seasonBounds();
    return Number(db.prepare(
      'SELECT COALESCE(SUM(points), 0) AS p FROM games WHERE player_id = ? AND played_on >= ? AND played_on < ?'
    ).get(playerId, first, nextFirst).p);
  }

  // Ilu graczy odgadło już dzisiejsze hasło (do liczenia wolnych miejsc premiowanych)
  function winnersToday(wordId) {
    return Number(db.prepare(
      `SELECT COUNT(*) AS c FROM games WHERE word_id = ? AND status = 'won'`
    ).get(wordId).c);
  }

  // ── OCENA ZGADYWANIA (standard Wordle, obsługa powtórzeń) ──
  function evaluateGuess(guess, answer) {
    const n = answer.length;
    const res = new Array(n).fill('gray');
    const counts = {};
    for (const ch of answer) counts[ch] = (counts[ch] || 0) + 1;
    for (let i = 0; i < n; i++) {
      if (guess[i] === answer[i]) { res[i] = 'green'; counts[guess[i]]--; }
    }
    for (let i = 0; i < n; i++) {
      if (res[i] === 'green') continue;
      const c = guess[i];
      if (counts[c] > 0) { res[i] = 'yellow'; counts[c]--; }
    }
    return res;
  }

  // Zbiorczy status każdej litery na klawiaturze (green > yellow > gray)
  function keyboardStatuses(guesses, answer) {
    const rank = { gray: 0, yellow: 1, green: 2 };
    const map = {};
    guesses.forEach(g => {
      const statuses = evaluateGuess(g, answer);
      for (let i = 0; i < g.length; i++) {
        const c = g[i], s = statuses[i];
        if (!map[c] || rank[s] > rank[map[c]]) map[c] = s;
      }
    });
    return map;
  }

  // Buduje pełny stan gry dla gracza na dziś (bez zdradzania hasła, dopóki gra trwa)
  function buildGameState(player) {
    const info = seasonInfo();
    const word = currentWord();

    const eff = effectiveStreaks(player);
    const base = {
      season_id: info.season_id,
      season_label: info.season_label,
      is_test: info.is_test,
      phase: info.phase,
      day_number: info.day_number,
      is_weekend: info.is_weekend,
      is_ended: info.is_ended,
      resumes_at: info.resumes_at,
      supply_exhausted: info.supply_exhausted,
      new_word_hour: info.new_word_hour,
      play_hours: info.play_hours,
      play_closes_at: info.play_closes_at,
      remaining_words: info.remaining_words,
      total_words: info.total_words,
      stats: {
        current_streak: eff.current,
        best_streak: eff.best,
        season_points: seasonPoints(player.id)
      }
    };

    if (!word) {
      return { ...base, has_word: false };
    }

    const live = info.phase === 'live';
    const maxAttempts = maxAttemptsFor(word.word.length);
    const game = db.prepare(
      'SELECT * FROM games WHERE player_id = ? AND word_id = ?'
    ).get(player.id, word.id);

    const guessList = game ? JSON.parse(game.guesses) : [];
    const rows = guessList.map(g => ({
      guess: g,
      statuses: evaluateGuess(g, word.word)
    }));
    const rawStatus = game ? game.status : 'not_started';
    const finished = rawStatus === 'won' || rawStatus === 'lost';
    // Po zamknięciu okna gry (faza 'expired') wpisywanie jest zamknięte — niedokończoną grę
    // pokazujemy jako 'expired' i odsłaniamy hasło. Na żywo działa normalnie.
    const status = (!live && !finished) ? 'expired' : rawStatus;
    const playable = live && (rawStatus === 'not_started' || rawStatus === 'in_progress');

    return {
      ...base,
      has_word: true,
      playable,
      word_length: word.word.length,
      max_attempts: maxAttempts,
      guesses: rows,
      attempts_used: guessList.length,
      status,
      keyboard: keyboardStatuses(guessList, word.word),
      points_today: game ? game.points : 0,
      // Bonus za szybkość: moje miejsce (jeśli wygrałem) i ile premiowanych miejsc jeszcze wolnych.
      win_place: game && game.status === 'won' ? game.win_place : null,
      speed_bonus: game ? Number(game.speed_bonus || 0) : 0,
      speed_bonus_places: SPEED_BONUS_PLACES,
      speed_spots_left: Math.max(0, SPEED_BONUS_PLACES - winnersToday(word.id)),
      // Nagroda w Snakes za to hasło: 'roll' = +1 ruch na dziś, 'item' = Extra Move w ekwipunku.
      snakes_bonus: game && game.status === 'won' ? (game.snakes_bonus || null) : null,
      answer: (finished || !live) ? word.word : null
    };
  }

  // GET /api/wordle/today — stan dzisiejszej rozgrywki gracza
  app.get('/api/wordle/today', authPlayer, (req, res) => {
    const player = db.prepare('SELECT * FROM players WHERE id = ?').get(req.player.id);
    res.json(buildGameState(player));
  });

  // POST /api/wordle/guess — dopisz próbę { guess }
  app.post('/api/wordle/guess', authPlayer, (req, res) => {
    const ap = activePuzzle();
    if (ap.phase !== 'live') {
      const msg = ap.phase === 'ended'
        ? (resumesAt() ? `Wordle ma przerwę — wracamy ${resumeLabel()}.` : 'Gra zakończona — dziękujemy za udział! Zobacz ranking końcowy.')
        : ap.phase === 'weekend'
        ? 'Weekend — hasła gramy od poniedziałku do piątku'
        : `Wordle gramy w godzinach ${playHours().start}:00–${playHours().end}:00 (czasu Warszawy).`;
      return res.status(400).json({ error: msg });
    }
    const word = currentWord();
    if (!word) return res.status(400).json({ error: 'Brak hasła w puli na dziś' });

    const answer = word.word;
    const maxAttempts = maxAttemptsFor(answer.length);
    const guess = String(req.body.guess || '').trim().toUpperCase();

    if (guess.length !== answer.length) {
      return res.status(400).json({ error: `Hasło ma ${answer.length} liter` });
    }
    if (!/^[A-Z]+$/.test(guess)) {
      return res.status(400).json({ error: 'Dozwolone są tylko litery A–Z' });
    }
    // Nie-słowa odrzucamy zanim policzymy próbę — nieudana walidacja nie zużywa podejścia.
    if (guess !== answer && !isAllowedGuess(guess)) {
      return res.status(400).json({ error: 'Nie ma takiego słowa — wpisz istniejące słowo', invalid_word: true });
    }

    const result = transaction(() => {
      let game = db.prepare('SELECT * FROM games WHERE player_id = ? AND word_id = ?').get(req.player.id, word.id);

      if (!game) {
        db.prepare(`
          INSERT INTO games (player_id, word_id, word_index, guesses, status, played_on)
          VALUES (?, ?, ?, '[]', 'in_progress', ?)
        `).run(req.player.id, word.id, word.order_index, todayWaw());
        game = db.prepare('SELECT * FROM games WHERE player_id = ? AND word_id = ?').get(req.player.id, word.id);
      }

      if (game.status !== 'in_progress') {
        return { locked: true };
      }

      const guesses = JSON.parse(game.guesses);
      if (guesses.length >= maxAttempts) {
        return { locked: true };
      }

      guesses.push(guess);
      const attemptsUsed = guesses.length;
      const won = guess === answer;
      const lost = !won && attemptsUsed >= maxAttempts;
      let status = 'in_progress';
      let points = 0;
      let winPlace = null;
      let speedBonus = 0;

      const player = db.prepare('SELECT * FROM players WHERE id = ?').get(req.player.id);
      // Streak jest liczony w obrębie sezonu (miesiąca). Jeśli gracz nie grał jeszcze w tym
      // sezonie, startuje od zera — to daje automatyczny reset 1. dnia miesiąca.
      const season = currentSeasonId();
      const sameSeason = player.season === season;
      const prevStreak = sameSeason ? player.current_streak : 0;
      const prevBest = sameSeason ? player.best_streak : 0;
      const prevLastIdx = sameSeason ? player.last_word_index : 0;

      if (won || lost) {
        status = won ? 'won' : 'lost';

        let newStreak;
        if (won) {
          // Indeksy haseł pomijają weekendy, więc pt→pn to wciąż kolejne numery — seria trwa.
          newStreak = (prevLastIdx === word.order_index - 1) ? prevStreak + 1 : 1;
          const base = (maxAttempts - attemptsUsed + 1) * POINTS_PER_ATTEMPT_STEP;
          const lengthBonus = LENGTH_BONUS_PER_LETTER * answer.length;
          const streakBonus = Math.min(newStreak * STREAK_BONUS_PER_DAY, STREAK_BONUS_CAP);
          // Bonus za szybkość — liczymy, ilu graczy trafiło hasło przede mną (jesteśmy
          // w transakcji, a baza jest jednowątkowa, więc miejsca nie zdublują się).
          const winnersBefore = db.prepare(
            `SELECT COUNT(*) AS c FROM games WHERE word_id = ? AND status = 'won'`
          ).get(word.id).c;
          winPlace = Number(winnersBefore) + 1;
          speedBonus = speedBonusFor(winPlace);
          points = base + lengthBonus + streakBonus + speedBonus;
        } else {
          newStreak = 0;
        }

        const bestStreak = Math.max(prevBest, newStreak);
        db.prepare(`
          UPDATE players
          SET current_streak = ?, best_streak = ?, last_word_index = ?, season = ?,
              total_points = total_points + ?, total_wins = total_wins + ?
          WHERE id = ?
        `).run(newStreak, bestStreak, word.order_index, season, points, won ? 1 : 0, player.id);

        // Odgadnięte hasło = Extra Move w Snakes. Raz na hasło: gra (player, word) jest
        // unikalna, a do tej gałęzi wchodzi się tylko raz, przy kończącej próbie.
        const snakesBonus = won ? onWin(player.id, player.nickname) : null;
        db.prepare(`
          UPDATE games SET guesses = ?, status = ?, attempts_used = ?, points = ?,
                 win_place = ?, speed_bonus = ?, snakes_bonus = ?, finished_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(JSON.stringify(guesses), status, attemptsUsed, points, winPlace, speedBonus, snakesBonus, game.id);
      } else {
        db.prepare('UPDATE games SET guesses = ?, attempts_used = ? WHERE id = ?')
          .run(JSON.stringify(guesses), attemptsUsed, game.id);
      }

      return { locked: false };
    });

    if (result.locked) {
      return res.status(400).json({ error: 'Dzisiejsza gra jest już zakończona' });
    }

    const player = db.prepare('SELECT * FROM players WHERE id = ?').get(req.player.id);
    res.json(buildGameState(player));
  });

  // GET /api/wordle/season — publiczny status sezonu (do nagłówka)
  app.get('/api/wordle/season', (req, res) => {
    res.json(seasonInfo());
  });

  // GET /api/wordle/leaderboard?season=YYYY-MM|all&highlight=ID
  // Domyślnie bieżący sezon (miesiąc). Konkretny 'YYYY-MM' = historyczny leaderboard danego
  // miesiąca; 'all' = wszystkie sezony razem. Zwraca też listę dostępnych miesięcy (do wyboru).
  app.get('/api/wordle/leaderboard', (req, res) => {
    const highlightId = parseInt(req.query.highlight, 10) || null;
    const curSeason = currentSeasonId();
    const q = req.query.season;
    let target;
    if (q === 'all') target = 'all';
    else if (/^\d{4}-\d{2}$/.test(q || '')) target = q;
    else target = curSeason;

    let dateFilter = '';
    if (target !== 'all') {
      const [y, m] = target.split('-').map(Number);
      let ny = y, nm = m + 1;
      if (nm > 12) { nm = 1; ny++; }
      const first = `${target}-01`;
      const nextFirst = `${ny}-${String(nm).padStart(2, '0')}-01`;
      dateFilter = `AND g.played_on >= '${first}' AND g.played_on < '${nextFirst}'`;
    }

    // Streak pokazujemy tylko dla bieżącego sezonu (dla miesięcy historycznych go nie
    // przechowujemy) — w innych widokach kolumna serii jest pusta.
    const isCurrent = target === curSeason;
    const streakSelect = isCurrent ? 'CASE WHEN p.season = ? THEN p.current_streak ELSE 0 END' : 'NULL';
    const params = isCurrent ? [curSeason] : [];

    const rows = db.prepare(`
      SELECT
        p.id, p.nickname,
        ${streakSelect} AS streak,
        COALESCE(SUM(g.points), 0) AS points,
        COUNT(g.id) AS games_played,
        SUM(CASE WHEN g.status = 'won' THEN 1 ELSE 0 END) AS wins,
        SUM(CASE WHEN g.status = 'won' THEN g.attempts_used ELSE 0 END) AS won_attempts
      FROM players p
      LEFT JOIN games g ON g.player_id = p.id ${dateFilter}
      GROUP BY p.id
      HAVING games_played > 0
      ORDER BY points DESC, wins DESC, games_played ASC
    `).all(...params);

    const list = rows.map((r, i) => ({
      rank: i + 1,
      id: r.id,
      nickname: r.nickname,
      total_points: Number(r.points),
      streak: r.streak === null ? null : Number(r.streak),
      games_played: Number(r.games_played),
      wins: Number(r.wins),
      avg_attempts: r.wins > 0 ? Math.round((Number(r.won_attempts) / Number(r.wins)) * 10) / 10 : null,
      is_me: highlightId ? r.id === highlightId : false
    }));

    // Lista miesięcy, w których cokolwiek rozegrano (+ zawsze bieżący sezon), do selektora historii
    const seasons = db.prepare(`SELECT DISTINCT substr(played_on, 1, 7) AS s FROM games ORDER BY s DESC`).all().map(r => r.s);
    if (!seasons.includes(curSeason)) seasons.unshift(curSeason);
    seasons.sort().reverse();
    const availableSeasons = seasons.map(s => ({ id: s, label: seasonMonthLabel(s), is_current: s === curSeason }));

    res.json({
      leaderboard: list,
      total_players: list.length,
      season: target,
      season_label: target === 'all' ? 'Wszystkie sezony' : seasonMonthLabel(target),
      current_season: curSeason,
      available_seasons: availableSeasons
    });
  });

  // GET /api/wordle/daily — ranking dzisiejszego hasła (kto najlepiej trafił dziś)
  app.get('/api/wordle/daily', (req, res) => {
    const highlightId = parseInt(req.query.highlight, 10) || null;
    const day = currentPuzzleIndex();
    const word = currentWord();

    if (!word) {
      return res.json({
        day_number: day, has_word: false,
        is_weekend: isWeekendStr(todayWaw()),
        is_ended: activePuzzle().phase === 'ended',
        resumes_at: resumesAt(),
        entries: [], total: 0
      });
    }

    // Zwycięzcy najpierw (mniej prób = wyżej), potem przegrani. Punkty jako rozstrzygnięcie remisu.
    const rows = db.prepare(`
      SELECT g.status, g.attempts_used, g.points, g.win_place, g.speed_bonus, p.id AS player_id, p.nickname
      FROM games g
      JOIN players p ON p.id = g.player_id
      WHERE g.word_index = ? AND g.status IN ('won', 'lost')
      ORDER BY
        (g.status = 'won') DESC,
        CASE WHEN g.status = 'won' THEN g.attempts_used ELSE 999 END ASC,
        g.points DESC
    `).all(word.order_index);

    const entries = rows.map((r, i) => ({
      rank: i + 1,
      nickname: r.nickname,
      status: r.status,
      attempts_used: Number(r.attempts_used),
      points: Number(r.points),
      win_place: r.status === 'won' && r.win_place ? Number(r.win_place) : null,
      speed_bonus: Number(r.speed_bonus || 0),
      is_me: highlightId ? r.player_id === highlightId : false
    }));

    const inProgress = db.prepare(`
      SELECT COUNT(*) AS c FROM games WHERE word_index = ? AND status = 'in_progress'
    `).get(word.order_index).c;

    res.json({
      day_number: day,
      has_word: true,
      entries,
      total: entries.length,
      in_progress: Number(inProgress),
      speed_bonus_places: SPEED_BONUS_PLACES,
      speed_spots_left: Math.max(0, SPEED_BONUS_PLACES - winnersToday(word.id))
    });
  });

  // GET /api/wordle/admin/words — lista haseł + status sezonu.
  // UWAGA: treść przyszłych i dzisiejszego hasła NIE jest wysyłana — admin też gra, więc
  // nie może ich przypadkiem zobaczyć (ani w tabeli, ani w devtools). Odsłonić można
  // pojedyncze hasło świadomie: GET /api/wordle/admin/word/:id/reveal.
  app.get('/api/wordle/admin/words', (req, res) => {
    if (!checkAdmin(req, res)) return;
    const words = db.prepare('SELECT id, word, order_index FROM words ORDER BY order_index ASC').all();
    const ap = activePuzzle();
    const idx = ap.index;
    // Po zamknięciu okna hasło jest już odsłonięte graczom, więc i tu jest jawne.
    const pastThreshold = idx === null ? supplyIndex() + 1 : (ap.phase === 'expired' ? idx + 1 : idx);
    const withStatus = words.map(w => {
      const played = db.prepare('SELECT COUNT(*) AS c FROM games WHERE word_id = ?').get(w.id).c;
      const isPast = w.order_index < pastThreshold;
      return {
        id: w.id,
        order_index: w.order_index,
        date: dateForIndex(w.order_index),
        word: isPast ? w.word : null, // rozegrane hasła są już jawne
        hidden: !isPast,
        length: w.word.length,
        max_attempts: maxAttemptsFor(w.word.length),
        is_current: idx !== null && w.order_index === idx,
        is_past: isPast,
        games_played: Number(played)
      };
    });
    res.json({ words: withStatus, season: seasonInfo(), word_start: WORD_START });
  });

  // GET /api/wordle/admin/word/:id/reveal — świadome odsłonięcie jednego ukrytego hasła
  app.get('/api/wordle/admin/word/:id/reveal', (req, res) => {
    if (!checkAdmin(req, res)) return;
    const word = db.prepare('SELECT word FROM words WHERE id = ?').get(parseInt(req.params.id, 10));
    if (!word) return res.status(404).json({ error: 'Hasło nie istnieje' });
    res.json({ word: word.word });
  });

  // POST /api/wordle/admin/word — dodaj lub zaktualizuj hasło { id?, word, order_index }
  app.post('/api/wordle/admin/word', (req, res) => {
    if (!checkAdmin(req, res)) return;
    const { id } = req.body;
    const word = toAsciiUpper(String(req.body.word || '').trim());
    const orderIndex = parseInt(req.body.order_index, 10);

    if (!/^[A-Z]{3,12}$/.test(word)) {
      return res.status(400).json({ error: 'Hasło: 3–12 liter A–Z (bez polskich znaków i spacji)' });
    }
    if (!Number.isInteger(orderIndex) || orderIndex < 1) {
      return res.status(400).json({ error: 'Podaj poprawny numer dnia (order_index ≥ 1)' });
    }

    const clash = db.prepare('SELECT id FROM words WHERE order_index = ? AND id IS NOT ?').get(orderIndex, id || null);
    if (clash) {
      return res.status(400).json({ error: `Numer dnia ${orderIndex} jest już zajęty przez inne hasło` });
    }

    try {
      if (id) {
        const existing = db.prepare('SELECT * FROM words WHERE id = ?').get(id);
        if (!existing) return res.status(404).json({ error: 'Hasło nie istnieje' });
        db.prepare('UPDATE words SET word = ?, order_index = ? WHERE id = ?')
          .run(word, orderIndex, id);
      } else {
        db.prepare('INSERT INTO words (word, order_index) VALUES (?, ?)')
          .run(word, orderIndex);
      }
    } catch (e) {
      if (e.message && e.message.includes('UNIQUE')) {
        return res.status(400).json({ error: 'Ten numer dnia jest już zajęty' });
      }
      throw e;
    }

    DICTIONARY.add(word); // nowe hasło ma być zawsze dozwolone jako zgadywane słowo
    res.json({ success: true });
  });

  // DELETE /api/wordle/admin/word/:id
  app.delete('/api/wordle/admin/word/:id', (req, res) => {
    if (!checkAdmin(req, res)) return;
    const wordId = parseInt(req.params.id, 10);
    const word = db.prepare('SELECT * FROM words WHERE id = ?').get(wordId);
    if (!word) return res.status(404).json({ error: 'Hasło nie istnieje' });

    const played = db.prepare('SELECT COUNT(*) AS c FROM games WHERE word_id = ?').get(wordId).c;
    if (played > 0) {
      return res.status(400).json({ error: 'Nie można usunąć — to hasło ma już rozegrane gry' });
    }

    db.prepare('DELETE FROM words WHERE id = ?').run(wordId);
    res.json({ success: true });
  });

  // GET /api/wordle/admin/sets — gotowe zestawy haseł do wczytania jednym kliknięciem
  app.get('/api/wordle/admin/sets', (req, res) => {
    if (!checkAdmin(req, res)) return;
    res.json({ sets: loadWordSets().map(setSummary) });
  });

  // POST /api/wordle/admin/sets/:id/load — wczytaj zestaw do puli od jego pierwszego dnia roboczego.
  // Podmiana jest bezpieczna także w trakcie miesiąca: dni już rozegrane oraz hasło dnia
  // bieżącego zostają nietknięte, nadpisywane są wyłącznie przyszłe, jeszcze niezagrane sloty.
  // Dzięki temu można poprawić zestaw po starcie sezonu, nie psując wyników z rozegranych dni.
  app.post('/api/wordle/admin/sets/:id/load', (req, res) => {
    if (!checkAdmin(req, res)) return;
    const set = loadWordSets().find(s => s.id === req.params.id);
    if (!set) return res.status(404).json({ error: 'Nie ma takiego zestawu' });
    const out = loadSet(set);
    if (out.error) return res.status(400).json({ error: out.error });
    res.json({ success: true, ...out });
  });

  // Wczytanie zestawu (trasa wyżej i autoloadResumeSet niżej). Zwraca { error } albo podsumowanie.
  function loadSet(set) {
    const { from, to, writeFrom, slots } = setPlan(set);
    if (slots <= 0) {
      return { error: `Nie ma czego podmieniać — cały zestaw (dni #${from}–#${to}) jest już rozegrany` };
    }

    // Hasła, które zostają na zamrożonych dniach — nie chcemy ich powtórzyć w nowej części.
    const kept = db.prepare(
      'SELECT word FROM words WHERE order_index >= ? AND order_index < ?'
    ).all(from, writeFrom).map(r => r.word);
    const keptSet = new Set(kept);

    const candidates = set.words.filter(w => !keptSet.has(w));
    if (candidates.length < slots) {
      return { error: `Za mało nowych haseł — ${candidates.length} do obsadzenia ${slots} dni` };
    }
    const chosen = shuffle(candidates).slice(0, slots);

    const replaced = transaction(() => {
      // Kasujemy tylko to, czego nikt nie tknął — gry trzymają referencję do words.id.
      const removed = db.prepare(`
        DELETE FROM words
        WHERE order_index >= ?
          AND id NOT IN (SELECT word_id FROM games WHERE word_id IS NOT NULL)
      `).run(writeFrom).changes;
      const insert = db.prepare('INSERT INTO words (word, order_index) VALUES (?, ?)');
      chosen.forEach((w, i) => insert.run(w, writeFrom + i));
      return Number(removed);
    });

    for (const w of set.words) DICTIONARY.add(w); // hasła zawsze dozwolone jako zgadywane słowa

    return {
      loaded: chosen.length,
      unused: set.words.length - chosen.length,
      replaced,
      kept: kept.length,
      kept_from_index: kept.length ? from : null,
      kept_to_index: kept.length ? writeFrom - 1 : null,
      kept_from_date: kept.length ? dateForIndex(from) : null,
      kept_to_date: kept.length ? dateForIndex(writeFrom - 1) : null,
      from_index: writeFrom,
      to_index: to,
      from_date: dateForIndex(writeFrom),
      to_date: dateForIndex(to)
    };
  }

  // ── ZESTAWY WCZYTYWANE SAME PRZY STARCIE ──
  // Zestawy z autoload:false są alternatywami do ręcznego wyboru w panelu.
  // Każdy pozostały zestaw z sets/, który ma jeszcze przyszłe dni, a te dni są w bazie
  // PUSTE, wczytuje się przy starcie serwera — po kolei, od najwcześniejszego. Dzięki temu
  // jeden restart przy wdrożeniu obsadza bieżący miesiąc (od dziś, patrz wyjątek
  // w frozenThroughIndex) i kolejne, na które są już pliki, bez pamiętania o przycisku
  // w panelu (ten w dniu startu po 8:00 omijał dzień bieżący).
  // „Puste" zamiast „niewczytane" (isSetLoaded), żeby restart nigdy nie nadpisał haseł
  // poprawionych ręcznie w panelu ani nie przetasował raz wczytanego zestawu. Kolejność ma
  // znaczenie: loadSet kasuje niezagrane hasła od początku swojego zakresu w górę.
  // W przerwie nic się nie wczytuje (dni przerwy przepadłyby bez gry) — dopiero po powrocie.
  (function autoloadSets() {
    if (gameHasEnded()) return;
    for (const set of loadWordSets()) {
      if (!set.autoload) continue;
      const { to, writeFrom, slots } = setPlan(set);
      if (slots <= 0) continue;
      const taken = db.prepare('SELECT COUNT(*) AS c FROM words WHERE order_index >= ? AND order_index <= ?').get(writeFrom, to).c;
      if (Number(taken) > 0) continue;
      const out = loadSet(set);
      if (out.error) console.warn(`Wordle: nie wczytano zestawu ${set.id}: ${out.error}`);
      else console.log(`Wordle: zestaw ${set.id} wczytany przy starcie — ${out.loaded} haseł, ${out.from_date} → ${out.to_date}`);
    }
    if (!currentWord() && activePuzzle().phase === 'live') {
      console.warn('Wordle: na dziś nie ma hasła — dodaj zestaw na ten miesiąc do sets/ albo wczytaj w panelu');
    }
  })();

  // GET /api/wordle/admin/players
  app.get('/api/wordle/admin/players', (req, res) => {
    if (!checkAdmin(req, res)) return;
    const players = db.prepare(`
      SELECT id, nickname, total_points, total_wins, current_streak, best_streak, created_at, last_seen
      FROM players
      ORDER BY total_points DESC
    `).all();
    res.json({ players });
  });

  // DELETE /api/wordle/admin/player/:id
  app.delete('/api/wordle/admin/player/:id', (req, res) => {
    if (!checkAdmin(req, res)) return;
    const playerId = parseInt(req.params.id, 10);
    const player = db.prepare('SELECT id, nickname FROM players WHERE id = ?').get(playerId);
    if (!player) return res.status(404).json({ error: 'Gracz nie istnieje' });

    transaction(() => {
      db.prepare('DELETE FROM games WHERE player_id = ?').run(playerId);
      db.prepare('DELETE FROM players WHERE id = ?').run(playerId);
    });

    res.json({ success: true, deleted: player.nickname });
  });

  // Strony Wordle żyją pod /wordle — korzeń serwisu należy do Snakes (patrz server.js).
  app.get(['/wordle', '/wordle/'], (req, res) => sendPage(res, 'wordle.html'));
  app.get(['/wordle/admin', '/wordle/admin/'], (req, res) => sendPage(res, 'wordle-admin.html'));

  // ── CODZIENNE POWIADOMIENIE NA DISCORDA ──
  // O NOTIFY_HOUR (domyślnie 8:00 czasu Warszawy) leci webhook z linkiem do gry.
  // Weekendy pomijamy — wtedy nie ma hasła. Webhook trzymamy w .env (repo jest publiczne).
  const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || '';
  const NOTIFY_HOUR = parseInt(process.env.DISCORD_NOTIFY_HOUR, 10) || DEFAULT_PLAY_HOURS.start;

  // Ostatni dzień (YYYY-MM-DD), za który powiadomienie już poszło — chroni przed dublem
  // przy restarcie serwera w ciągu dnia.
  let lastNotifiedDate = null;

  async function sendDiscordNotification() {
    if (!DISCORD_WEBHOOK_URL) return { skipped: 'brak DISCORD_WEBHOOK_URL' };

    const idx = businessDaysElapsed(todayWaw());
    const payload = {
      content: '🟩 **Office Wordle** — nowe hasło dnia jest już dostępne!',
      embeds: [{
        title: idx >= 1 ? `Hasło #${idx}` : 'Zagraj teraz',
        url: APP_URL,
        description: `Masz czas do ${playHours().end}:00. ⚡ Pierwsze ${SPEED_BONUS_PLACES} osób, które dziś trafią, dostaje bonus (+${SPEED_BONUS_PLACES}…+1 pkt). Powodzenia!\n${APP_URL}`,
        color: 0x6aaa64,
        footer: { text: `Sezon: ${seasonLabel()}` }
      }]
    };

    const res = await fetch(DISCORD_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`Discord ${res.status}: ${await res.text()}`);
    return { sent: true, index: idx };
  }

  // Tykamy co minutę zamiast liczyć setTimeout do 8:00 — odporne na DST i na drift.
  function startDiscordScheduler() {
    if (!DISCORD_WEBHOOK_URL) {
      console.log('Discord: brak DISCORD_WEBHOOK_URL — powiadomienia wyłączone');
      return;
    }

    // Start po godzinie powiadomienia = dzisiejsze uznajemy za wysłane (nie spamujemy przy restarcie).
    if (Number(warsawParts().h) >= NOTIFY_HOUR) lastNotifiedDate = todayWaw();

    setInterval(async () => {
      const today = todayWaw();
      if (today === lastNotifiedDate) return;
      if (Number(warsawParts().h) < NOTIFY_HOUR) return;
      if (isWeekendStr(today)) { lastNotifiedDate = today; return; }

      lastNotifiedDate = today; // ustawiamy przed wysyłką — błąd sieci nie ma powtarzać się co minutę
      try {
  //      await sendDiscordNotification();
        console.log(`Discord: powiadomienie wysłane (${today})`);
      } catch (err) {
        console.error('Discord: nie udało się wysłać powiadomienia —', err.message);
      }
    }, 60_000);

    console.log(`Discord: powiadomienia włączone, codziennie o ${String(NOTIFY_HOUR).padStart(2, '0')}:00 (pon–pt, Europe/Warsaw)`);
  }

  // POST /api/wordle/admin/discord-test — ręczne wysłanie powiadomienia (do sprawdzenia webhooka)
  app.post('/api/wordle/admin/discord-test', async (req, res) => {
    if (!checkAdmin(req, res)) return;
    try {
      const result = await sendDiscordNotification();
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  // Status dzisiejszego Wordle dla stanu Snakes (przycisk „🟩 Wordle" przy kostce i okienko
  // po wygranej). Bez treści hasła — stan Snakes widzą też inne karty i odświeża się co 10 s.
  //   'paused' — przerwa, z datą powrotu; 'off' — dziś nie ma czego grać (weekend, noc,
  //   brak hasła); 'todo' / 'playing' — hasło czeka; 'won' (+ bonus) / 'lost' — już po grze.
  function todayStatus(playerId) {
    const ap = activePuzzle();
    if (ap.phase === 'ended') return resumesAt() ? { state: 'paused', resumes_at: resumesAt() } : null;
    const word = ap.phase === 'live' ? currentWord() : null;
    if (!word) return { state: 'off' };
    const game = db.prepare('SELECT status, snakes_bonus FROM games WHERE player_id = ? AND word_id = ?').get(playerId, word.id);
    if (!game) return { state: 'todo' };
    if (game.status === 'won') return { state: 'won', bonus: game.snakes_bonus || null };
    if (game.status === 'lost') return { state: 'lost' };
    return { state: 'playing' };
  }

  return {
    todayStatus,
    // Do zmiennych w zasadach Wordle (lib/content.js).
    get NEW_WORD_HOUR() { return playHours().start; },
    SPEED_BONUS_PLACES,
    start() {
      console.log(`Wordle (pod /wordle, wygrana = Extra Move w Snakes): bonus za szybkość dla pierwszych ${SPEED_BONUS_PLACES} osób dnia (+${SPEED_BONUS_PLACES}…+1 pkt)`);
      startDiscordScheduler();
    }
  };
};
