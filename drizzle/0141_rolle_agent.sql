-- v438 (04.12.): Rolle „Agent“ für die Agenten im Callcenter – sie sehen nur ihre eigenen Gespräche (anhören, Bewertung) und die Bestenliste.
-- Welche Abfragen die Rolle darf, steht in shared/agent-role.ts – der Server sperrt alles andere. Der Name im Dialer verbindet den Zugang mit
-- den Gesprächen des Agenten. Bestehende Zugänge bleiben unverändert.
ALTER TABLE `memberships` MODIFY COLUMN `role` enum('inhaber','admin','manager','vertrieb','support','viewer','qualitaet','agent') NOT NULL DEFAULT 'viewer';
--> statement-breakpoint
ALTER TABLE `memberOperationalSettings` ADD `agentName` varchar(160);
