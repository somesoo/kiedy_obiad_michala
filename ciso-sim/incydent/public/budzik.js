// Zegar w osobnym wątku. W karcie schowanej dłużej niż kilka minut przeglądarka budzi zwykły setInterval raz na minutę,
// a telefon w grze dzwoni 45 sekund: gracz pracujący w SOAR-ze by go przegapił, a tytuł karty przestałby migać.
setInterval(() => postMessage(0), 1000);
