-- v441 (04.12.): Gespräche – wann entschieden wurde (decidedAt; auch bei der KI) und „Freigabe planen“: Tag und Uhrzeit, zu der das Gespräch
-- freigegeben wird (plannedReleaseAt, von wem, Notiz, und falls es nicht klappte, der Grund). Bestehende Gespräche bleiben unverändert –
-- bei ihnen steht die Zeit einer Entscheidung von Hand (reviewedAt) wie bisher.
ALTER TABLE `callRecords` ADD `decidedAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `callRecords` ADD `plannedReleaseAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `callRecords` ADD `plannedReleaseBy` int;
--> statement-breakpoint
ALTER TABLE `callRecords` ADD `plannedReleaseNote` varchar(500);
--> statement-breakpoint
ALTER TABLE `callRecords` ADD `plannedReleaseError` varchar(300);
