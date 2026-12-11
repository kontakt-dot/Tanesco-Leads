-- v492 (Wunsch vom 11.12.: „Dass man hier auch die Verträge wieder löschen kann oder archivieren“): Archiv und Löschen bei den Verträgen.
-- archivedAt: liegt im Reiter „Archiv“ und bleibt gültig (Link beim Kunden geht weiter). deletedAt: gelöscht – 30 Tage zurückholbar.
-- purgedAt: danach endgültig geleert (Inhalt, Unterschrift, Verlauf weg); die Zeile mit der Nummer bleibt, damit keine Nummer zweimal vergeben wird.
ALTER TABLE `contracts` ADD `archivedAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `contracts` ADD `deletedAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `contracts` ADD `purgedAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `contractEvents` MODIFY COLUMN `kind` enum('erstellt','gesendet','erinnert','angesehen','unterschrieben','abgelehnt','storniert','geaendert','mail_geoeffnet','pdf_geladen','archiviert','zurueckgeholt','geloescht','wiederhergestellt') NOT NULL;
