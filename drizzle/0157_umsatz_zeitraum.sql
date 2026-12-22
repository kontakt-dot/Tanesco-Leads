-- v543 (Wunsch vom 22.12., 15:16: „… bei WattFox soll man einstellen können, in welchem Zeitraum der Umsatz entstanden ist“): Zeitraum des Umsatzes je
-- Wochenstand (von–bis, Tage JJJJ-MM-TT). Leer bei allen bisherigen Einträgen – dort zeigt die Karte keinen Zeitraum. Nichts wird nachträglich gesetzt.
ALTER TABLE `partnerWeekNotes` ADD `revenueFrom` varchar(10);
--> statement-breakpoint
ALTER TABLE `partnerWeekNotes` ADD `revenueTo` varchar(10);
