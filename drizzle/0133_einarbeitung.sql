-- Einarbeitung (v410): Die KI bewertet jedes Gespräch weiter, entscheidet aber nichts selbst – jedes neue Gespräch wartet „Zur Prüfung“,
-- bis jemand es angehört und von Hand entschieden hat. Der Vorschlag der KI steht in `aiDecision`. Wer welches Gespräch wie weit angehört
-- hat, steht in `callListens` (abgespielte Stellen; angehört ab 80 % der Aufnahme) – daraus kommen auch die Erfolgsmeldungen (10, 25, 50, 100 …).
ALTER TABLE `callQaConfigs` ADD `trainingMode` boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `callQaConfigs` ADD `trainingSince` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `callRecords` ADD `aiDecision` enum('freigegeben','pruefen','zurueckgewiesen');
--> statement-breakpoint
UPDATE `callRecords` SET `aiDecision` = `decision` WHERE `decidedBy` = 'automatisch' AND `decision` IN ('freigegeben','pruefen','zurueckgewiesen');
--> statement-breakpoint
CREATE TABLE `callListens` (
  `id` int AUTO_INCREMENT NOT NULL,
  `tenantId` int NOT NULL,
  `callId` int NOT NULL,
  `userId` int NOT NULL,
  `ranges` json,
  `heardSeconds` int NOT NULL DEFAULT 0,
  `durationSeconds` int,
  `heardAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE now(),
  CONSTRAINT `callListens_id` PRIMARY KEY(`id`),
  CONSTRAINT `call_listens_call_user_unique` UNIQUE(`callId`,`userId`)
);
--> statement-breakpoint
CREATE INDEX `call_listens_user_idx` ON `callListens` (`tenantId`,`userId`,`heardAt`);
