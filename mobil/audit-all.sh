#!/bin/sh
# Alle Seiten bei 393 px (dunkel und hell) auf Überlauf prüfen. Aufruf: audit-all.sh <html> <ausgabe>
HTML="$1"; OUT="$2"; cd "$(dirname "$0")"
PAGES="page=Dashboard page=Dashboard&tab=plattformen page=Dashboard&tab=firmenkunden page=Leads page=API-Fehler page=Gespr%C3%A4che page=Gespr%C3%A4che&view=Einstellungen page=Gespr%C3%A4che&view=agenten page=Bestellungen page=Bestellungen&orderId=1 page=Kunden page=Lieferanten page=Reklamationen page=Rechnungen page=Vertr%C3%A4ge page=E-Mail-Kampagnen page=E-Mails page=Vertriebspipeline page=Automatisierung page=Produkte page=Shop page=Team page=Benutzer page=Einstellungen page=Lead-Kategorien page=Tags page=Statistik page=Kooperationen page=Rohdaten page=Telefonie page=Integrationen page=Gebietskarte page=Haust%C3%BCr-Erfassung page=Lieferkette page=Sperrliste page=Bestenliste"
: > "$OUT"
for THEME in dark light; do echo "##### $THEME" >> "$OUT"; THEME=$THEME WIDTH=393 timeout 900 node overflow.mjs "$HTML" $PAGES >> "$OUT" 2>&1; done
echo fertig >> "$OUT"
