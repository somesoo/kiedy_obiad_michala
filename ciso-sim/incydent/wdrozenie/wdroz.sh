#!/bin/bash
# Wdrożenie reżysera na maszynę z Energy SOAR. Uruchom z repo: ciso-sim/incydent/wdrozenie/wdroz.sh root@host
# Można powtarzać: podmienia kod i restartuje usługę. Trwających gier nie rusza, a pozostałym
# graczom odświeża zadania w SOAR-ze, gdy się zmieniły.
set -euo pipefail
CEL=${1:?podaj root@host}
cd "$(dirname "$0")/../.."
node --test test/godzina.test.js >/dev/null || { echo "Testy nie przechodzą, nie wdrażam."; exit 1; }
tar czf - incydent/*.js incydent/public incydent/wdrozenie scenariusze/*.godzina.js proto/silnik.js data/*.js | ssh -o BatchMode=yes "$CEL" '
set -e
id lo-gra >/dev/null 2>&1 || useradd --system --home /var/lib/lo-gra --shell /sbin/nologin lo-gra
install -d -m 755 /opt/lo-gra; install -d -m 700 -o lo-gra -g lo-gra /var/lib/lo-gra
tar xzf - -C /opt/lo-gra --no-same-owner
ln -sf /opt/lo-gra/incydent/cli.js /usr/local/bin/lo-gra; chmod 755 /opt/lo-gra/incydent/cli.js
[ -f /etc/lo-gra/lo-gra.env ] || lo-gra instaluj
install -m 644 /opt/lo-gra/incydent/wdrozenie/lo-gra.service /etc/systemd/system/lo-gra.service
install -m 644 /opt/lo-gra/incydent/wdrozenie/lo-gra-konta.{service,path} /etc/systemd/system/
systemctl daemon-reload; systemctl enable -q lo-gra lo-gra-konta.path; systemctl restart lo-gra lo-gra-konta.path
K=/etc/nginx/conf.d/automation-sites/lo-gra.conf
if ! cmp -s /opt/lo-gra/incydent/wdrozenie/lo-gra.nginx.conf $K; then
  install -m 644 /opt/lo-gra/incydent/wdrozenie/lo-gra.nginx.conf $K
  nginx -t -q || { rm -f $K; echo "nginx odrzucil konfiguracje, cofnieta"; exit 1; }
  systemctl reload nginx
fi
# Odpowiedź strony, a nie sam stan usługi: przy pętli awarii systemd przez większość czasu mówi "activating".
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -skf -o /dev/null https://127.0.0.1/lo/; then echo "Dziala: /lo/ odpowiada."; lo-gra odswiez; exit; fi; sleep 1
done
echo "Usluga nie wstala:"; journalctl -u lo-gra -n 15 --no-pager -o cat; exit 1'
