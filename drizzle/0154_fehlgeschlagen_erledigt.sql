-- v525 (Wunsch vom 17.12., 15:30: „die werden als fehlgeschlagen angezeigt, ich will dass man das erledigen kann“): Fehlgeschlagene Gespräche lassen sich in der
-- Zentrale als erledigt markieren (z. B. wenn der Dialer die Aufnahme nicht mehr hat). failedDoneAt: wann, failedDoneBy: wer. Leer = offen.
-- Leer bei allen bestehenden Gesprächen – nichts wird nachträglich gesetzt.
ALTER TABLE `callRecords` ADD `failedDoneAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `callRecords` ADD `failedDoneBy` int NULL;
