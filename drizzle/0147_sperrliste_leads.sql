-- v474 (Wunsch vom 09.12.: „Bau eine Sperrliste ein – bei API-Fehler und bei Leads soll es möglich sein und auch bei Gespräche“):
-- Sperrliste für Leads. Gesperrt wird der Kontakt – seine Rufnummer und seine E-Mail-Adresse, beide in einheitlicher Schreibweise.
-- Ein gesperrter Kontakt geht an keinen Käufer mehr. Bestehende Leads und Gespräche bleiben unverändert – gesperrt ist nur, was jemand sperrt.
CREATE TABLE `leadContactBlocks` (
  `id` int AUTO_INCREMENT NOT NULL,
  `tenantId` int NOT NULL,
  `phone` varchar(40),
  `email` varchar(320),
  `reason` varchar(40) NOT NULL,
  `note` varchar(300),
  `source` varchar(40),
  `leadId` int,
  `callId` int,
  `name` varchar(200),
  `createdByUserId` int,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `leadContactBlocks_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `lead_contact_blocks_phone_idx` ON `leadContactBlocks` (`tenantId`,`phone`);
--> statement-breakpoint
CREATE INDEX `lead_contact_blocks_email_idx` ON `leadContactBlocks` (`tenantId`,`email`);
