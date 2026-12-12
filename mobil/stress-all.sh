#!/bin/sh
# Lange Namen auf den wichtigsten Seiten bei 393 px. Aufruf: stress-all.sh <html> <ausgabe>
HTML="$1"; OUT="$2"; cd "$(dirname "$0")"; : > "$OUT"
for Q in "page=Dashboard" "page=Dashboard&tab=plattformen" "page=Dashboard&tab=firmenkunden" "page=Leads" "page=API-Fehler" "page=Gespr%C3%A4che" "page=Gespr%C3%A4che&view=agenten" "page=Bestellungen" "page=Kunden" "page=Lieferanten" "page=Reklamationen" "page=Rechnungen" "page=Vertr%C3%A4ge" "page=E-Mail-Kampagnen" "page=E-Mails" "page=Vertriebspipeline" "page=Produkte" "page=Team" "page=Lieferkette" "page=Sperrliste"; do
  echo "== $Q" >> "$OUT"; WIDTH=393 timeout 300 node stress.mjs "$HTML" "$Q" >> "$OUT" 2>&1
done
echo fertig >> "$OUT"
