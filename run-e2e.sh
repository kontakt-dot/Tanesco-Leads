#!/bin/sh
# Ablauf-Tests (e2e) in einem Versions-Ordner. Läuft nur über e2e-with-db.sh, das vorher MySQL startet und danach beendet:
#   sh e2e-with-db.sh sh run-e2e.sh /home/claude/src/v496
# Die Zugangsdaten unten gehören nur zu dieser Wegwerf-Datenbank (Port 3308) – keine echten Daten.
DIR="${1:?Ordner fehlt}"
mysql --socket=/run/mysqld/mysql8.sock -uroot -e "DROP DATABASE IF EXISTS fluxora_e2e; CREATE DATABASE fluxora_e2e" || exit 3
cd "$DIR" || exit 4
export TZ=UTC DATABASE_URL="mysql://127.0.0.1:3308/fluxora_e2e?user=flux&password=flux" JWT_SECRET=e2e-test-secret
pnpm exec drizzle-kit migrate > /tmp/e2e-migrate.log 2>&1 || { echo "migrate failed"; tail -20 /tmp/e2e-migrate.log; exit 5; }
pnpm exec vitest run e2e-flow
