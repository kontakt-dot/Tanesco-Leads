-- v444 (06.12.): Wo Mensch und KI nicht übereinstimmen – mit Notiz, warum. Entscheidung (anders als der Vorschlag der KI), Prüffrage (Antwort der KI
-- von Hand geändert) und Einspruch des Agenten zu seinem Gespräch. Gesammelt, um die Bewertung der Gespräche zu verbessern. Dazu der eigene Vorschlag
-- der KI (aiFirstDecision): Ihn verschiebt eine von Hand geänderte Prüffrage nicht mehr. Bestehende Gespräche bleiben unverändert.
-- Außerdem: „Freigeben & verkaufen“ auch geplant (plannedReleaseSell) und „Leads“ für die Qualitätskontrolle nur, wenn ein Admin es einschaltet (qualityLeads).
CREATE TABLE `callAiFeedback` (
  `id` int AUTO_INCREMENT NOT NULL,
  `tenantId` int NOT NULL,
  `callId` int NOT NULL,
  `kind` enum('entscheidung','prueffrage','agent') NOT NULL,
  `userId` int,
  `questionKey` varchar(80),
  `questionLabel` varchar(300),
  `aiValue` varchar(40),
  `humanValue` varchar(40),
  `reason` varchar(40),
  `note` text,
  `agentName` varchar(160),
  `campaign` varchar(160),
  `categoryId` int,
  `status` enum('offen','erledigt') NOT NULL DEFAULT 'offen',
  `handledByUserId` int,
  `handledAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE now(),
  CONSTRAINT `callAiFeedback_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `call_ai_feedback_tenant_idx` ON `callAiFeedback` (`tenantId`,`createdAt`);
--> statement-breakpoint
CREATE INDEX `call_ai_feedback_call_idx` ON `callAiFeedback` (`callId`,`kind`);
--> statement-breakpoint
ALTER TABLE `callRecords` ADD `aiFirstDecision` enum('freigegeben','pruefen','zurueckgewiesen');
--> statement-breakpoint
ALTER TABLE `callRecords` ADD `plannedReleaseSell` boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `memberOperationalSettings` ADD `qualityLeads` boolean DEFAULT false NOT NULL;
