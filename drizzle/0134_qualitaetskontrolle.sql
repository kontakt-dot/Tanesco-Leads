-- Qualitätskontrolle (v411): neue Rolle für Teammitglieder, die nur Gespräche anhören und entscheiden und die Leads ansehen (ohne Preise).
-- Welche Abfragen und Aktionen die Rolle darf, steht in shared/quality-role.ts – der Server sperrt alles andere.
ALTER TABLE `memberships` MODIFY COLUMN `role` enum('inhaber','admin','manager','vertrieb','support','viewer','qualitaet') NOT NULL DEFAULT 'viewer';
