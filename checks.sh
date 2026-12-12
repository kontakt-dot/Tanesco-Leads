#!/bin/sh
# Alle Prüfungen für eine Version nacheinander: tsc, Unit, Ablauf-Tests (mit Wegwerf-MySQL), Demo-Tests (zwei Hälften parallel).
# Aufruf: sh checks.sh /home/claude/src/v496 v496   – im Hintergrund laufen lassen, nie mit „&“ in der Shell starten.
# Ergebnis: /tmp/<name>-status.log mit tsc=…, unit=…, e2e=…, demo1=…, demo2=…, fertig – Einzelheiten in /tmp/<name>-*.log
# Hinweis: „unit“ endet hier mit 1 – die Ablauf-Test-Datei scheitert ohne Datenbank im beforeAll. Das ist erwartet;
# im Unit-Log zählen nur die übrigen Dateien. Die Ablauf-Tests selbst laufen unter „e2e“.
DIR="${1:?Ordner fehlt}"; N="${2:?Name fehlt}"; W="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR" || exit 1
rm -f "/tmp/$N-status.log"
timeout 900 npx tsc --noEmit -p . > "/tmp/$N-tsc.log" 2>&1; echo "tsc=$?" >> "/tmp/$N-status.log"
TZ=UTC timeout 1800 npx vitest run > "/tmp/$N-unit.log" 2>&1; echo "unit=$?" >> "/tmp/$N-status.log"
sh "$W/e2e-with-db.sh" sh "$W/run-e2e.sh" "$DIR" > "/tmp/$N-e2e.log" 2>&1; echo "e2e=$?" >> "/tmp/$N-status.log"
(TZ=UTC timeout 3600 npx vitest run -c vitest.demo.config.ts --shard=1/2 > "/tmp/$N-demo1.log" 2>&1; echo "demo1=$?" >> "/tmp/$N-status.log") &
(TZ=UTC timeout 3600 npx vitest run -c vitest.demo.config.ts --shard=2/2 > "/tmp/$N-demo2.log" 2>&1; echo "demo2=$?" >> "/tmp/$N-status.log") &
wait
echo "fertig" >> "/tmp/$N-status.log"
