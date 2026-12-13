# Werkzeuge für Tanesco Leads

Dieser Zweig enthält nur Hilfsdateien, keinen App-Code. Er ändert nichts an `main` und löst keine Veröffentlichung bei Railway aus.
Er ist für einen neuen Chat gedacht, damit der ohne Vorlauf weiterarbeiten kann. Die Übergabe mit Stand, offenen Punkten und allen festen Regeln liegt im Claude-Projekt „Tanesco Software Leads“ unter `claude/uebergabe-neuer-chat.md`. Diese Übergabe zuerst lesen.

Stand: 12.12.2026, nach Version 495.

## Einrichten in einem neuen Arbeitsbereich

1. Repository einbinden und zweimal bereitstellen. Dann laufen alle Werkzeuge ohne Änderung:
   - `/home/claude/tanesco-leads`: Git-Klon von `main`, nur zum Veröffentlichen.
   - `/home/claude/src/fluxora-leadops`: Kopie davon zum Bauen, dort `pnpm install`.
2. Werkzeuge holen:
   `git -C /home/claude/tanesco-leads fetch origin werkzeuge`, dann
   `git -C /home/claude/tanesco-leads archive FETCH_HEAD | tar -x -C <werkzeug-ordner>`
3. MySQL 8 für die Ablauf-Tests bereitstellen. Gebraucht werden `mysqld`, `mysql` und `mysqladmin` sowie der Benutzer `mysql`. Die Pakete heißen `mysql-server-core-8.0` und `mysql-client-core-8.0`.
   - Die Zugangsdaten in `e2e-with-db.sh` und `run-e2e.sh` (`flux`/`flux`, Port 3308) gelten nur für diese Wegwerf-Datenbank.
4. Bildschirmfotos brauchen Chromium und Playwright. Beides ist im Arbeitsbereich vorinstalliert. Die Skripte laden Playwright aus `/opt/npm-tools/node_modules/playwright`; liegt es woanders, die erste Zeile anpassen.

## Ablauf je Version

1. Neuen Ordner `/home/claude/src/vNNN` als Kopie von `fluxora-leadops` anlegen. `node_modules` nicht kopieren, sondern als Verknüpfung auf `fluxora-leadops/node_modules` setzen.
2. Ändern, Tests ergänzen, dann alle Prüfungen laufen lassen: `sh checks.sh /home/claude/src/vNNN vNNN`. Das Ergebnis steht in `/tmp/vNNN-status.log`.
   - Einzeln geht es auch:
     - `sh e2e-with-db.sh sh run-e2e.sh /home/claude/src/vNNN`
     - `sh demo.sh /home/claude/src/vNNN vNNN`
3. Übernehmen: `rsync -a --delete` von `vNNN` nach `fluxora-leadops`. Dabei `node_modules`, `dist` und `.git` auslassen.
4. Vorschau bauen: `sh build-chat.sh`. Die Datei landet in `/mnt/user-data/outputs/tanesco-leads.html` und wird als Artifact „Version NNN (App vNNN)“ veröffentlicht, immer unter derselben Adresse.
5. Veröffentlichen: Commit-Text in eine Datei schreiben, dann `sh release.sh <datei>` ausführen. Das Skript erledigt der Reihe nach:
   - baut die Software;
   - gleicht mit dem Git-Klon ab;
   - zählt Schlüssel-Muster (`secrets=0` muss es sein);
   - committet und pusht `main`;
   - wartet auf Railway: „bountiful-warmth“ muss „success“ melden, „acceptable-intuition“ scheitert immer, das ist normal;
   - schreibt das ZIP nach `/mnt/user-data/outputs`.
   Immer über die Hintergrund-Funktion starten, nie mit `&` in der Shell. Solche Prozesse werden nach dem Zug beendet.
6. Bildschirmfotos machen (`shot/peek.mjs`, E-Mail-Adressen mit `shot/verdecken.sh` verdecken) und eine Projekt-Notiz in einfachem Deutsch schreiben.

## Dateien

| Datei | Wozu |
|---|---|
| `release.sh` | Veröffentlichen (siehe oben) |
| `build-chat.sh` | Vorschau-Datei für den Chat bauen |
| `checks.sh` | tsc, Unit, Ablauf-Tests und Demo-Tests nacheinander |
| `e2e-with-db.sh` | startet MySQL nur für die Ablauf-Tests und beendet es wieder |
| `run-e2e.sh` | Ablauf-Tests in einem Versions-Ordner |
| `demo.sh` | Demo-Tests in zwei Hälften parallel |
| `patch.py` | `patch(pfad, [(alt, neu)])` ersetzt jede Stelle genau einmal; fehlt eine oder kommt sie mehrfach vor, bricht es ab |
| `shot/peek.mjs` | Bildschirmfotos der Vorschau. Der Aufruf steht oben in der Datei; Schritte werden mit `;;` getrennt. Umgebungswerte: `HTML`, `CLOCK`, `SCALE` |
| `shot/verdecken.sh` | Schritt `$MASK`, der E-Mail-Adressen im Bild durch „<mail>“ ersetzt |
| `shot/beispiel-setup494.js` | Beispiel für vorbereitete Demo-Daten vor einem Foto |
| `mobil/audit-all.sh` | Handy-Prüfung: `audit-all.sh <html> <ausgabe>`, 36 Seiten × hell/dunkel bei 393 px |
| `mobil/stress-all.sh` | Handy-Prüfung mit langen Namen |
| `mobil/wide*.mjs` | findet zu breite Elemente |

## Stolperfallen

- **Datenschutz-Wächter:** Er lehnt ganze Shell-Befehle ab, in denen der Pfad der Demo-Daten, des Demo-Backends oder des großen Ablauf-Tests wörtlich vorkommt. Diesen Wächter nie umgehen – auch nicht mit einem zusammengesetzten Pfad (eine Sicherheitsprüfung hat das am 13.12.2026 gestoppt). Wenn eine dieser Dateien wirklich nötig ist, nur die Datei-Werkzeuge zum Lesen, Bearbeiten und Suchen nehmen; die Demo-Daten möglichst gar nicht lesen.
- **Datumswerte in der Demo:** Beim Neuladen werden Datumstexte in den Lead-Daten zu echten Datumswerten. Hilfsfunktionen müssen deshalb beides annehmen.
- **`peek.mjs` mit `fill:`/`select:`:** Getrennt wird am ersten „=“. Selektoren deshalb ohne „=“ schreiben. Sonst einen `eval:`-Schritt mit dem Wert-Setter und einem `change`-Ereignis nehmen.
- **Laufende Tests:** Nichts an einem Ordner ändern, solange dort Tests oder die Veröffentlichung laufen.
- **Gesperrte Adressen:** Railway, leads.tanesco.digital und fonts.googleapis.com sind aus dem Arbeitsbereich nicht erreichbar. Nicht erneut versuchen.
