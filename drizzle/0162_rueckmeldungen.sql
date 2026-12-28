-- v565 (Wunsch vom 28.12., 14:44: „ok plan für ghl anbindung gebe der rest der fehlt setze es jetzt auf“ – offen war aus dem Plan vom 14.12. nur noch die
-- „Liste der Rückmeldungen“): Jede Meldung eines Käufers an /api/reclaim (z. B. Hyper über GoHighLevel: Karte in die Dubletten-Phase gezogen) mit Zeit,
-- Lead, Grund und Ergebnis. Ohne Kommentar, ohne Token, ohne Angaben aus dem Lead. Neue, leere Tabelle – an bestehenden Daten ändert sich nichts.
CREATE TABLE `reclaimLog` (
	`id` int AUTO_INCREMENT NOT NULL,
	`tenantId` int NOT NULL,
	`membershipId` int,
	`leadId` int,
	`leadRef` varchar(64),
	`reason` varchar(80),
	`httpStatus` int NOT NULL,
	`outcome` varchar(40) NOT NULL,
	`claimId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `reclaimLog_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `reclaim_log_member_idx` ON `reclaimLog` (`tenantId`,`membershipId`,`createdAt`);
