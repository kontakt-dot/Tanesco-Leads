#!/bin/sh
# Nur die Demo-Tests, in zwei Hälften parallel. Aufruf: sh demo.sh /home/claude/src/v496 v496
# Ergebnis: /tmp/<name>-demo-status.log (demo1=…, demo2=…, fertig) – Einzelheiten in /tmp/<name>-demo1.log und /tmp/<name>-demo2.log
DIR="${1:?Ordner fehlt}"; N="${2:?Name fehlt}"
cd "$DIR" || exit 4
rm -f "/tmp/$N-demo-status.log"
(TZ=UTC timeout 3600 npx vitest run -c vitest.demo.config.ts --shard=1/2 > "/tmp/$N-demo1.log" 2>&1; echo "demo1=$?" >> "/tmp/$N-demo-status.log") &
(TZ=UTC timeout 3600 npx vitest run -c vitest.demo.config.ts --shard=2/2 > "/tmp/$N-demo2.log" 2>&1; echo "demo2=$?" >> "/tmp/$N-demo-status.log") &
wait
echo fertig >> "/tmp/$N-demo-status.log"
