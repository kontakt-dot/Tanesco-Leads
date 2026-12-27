-- v564 (Wunsch vom 26.12., 16:30: „Alarm aufs Handy oder per E-Mail, wenn etwas stockt“): je Mandant die Einstellungen des Alarms (alarm), die offenen
-- Alarme und der Verlauf (alarmState) und wann zuletzt geprüft wurde (alarmCheckedAt – damit bei mehreren laufenden Servern nur einer prüft).
-- Leer bei allen bestehenden Mandanten – dann gilt der Standard (an, an den Inhaber). Nichts wird nachträglich gesetzt.
ALTER TABLE `tenantSettings` ADD `alarm` json NULL;--> statement-breakpoint
ALTER TABLE `tenantSettings` ADD `alarmState` json NULL;--> statement-breakpoint
ALTER TABLE `tenantSettings` ADD `alarmCheckedAt` timestamp NULL;
