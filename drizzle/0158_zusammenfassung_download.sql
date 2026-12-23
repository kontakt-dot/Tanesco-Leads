-- v549 (Wunsch vom 23.12., 11:00: Zusammenfassung eines Gesprächs zum Herunterladen – ohne Aufnahme, Agent und Bewertung): zwischengespeicherter
-- Text (worum es ging, besprochen, vereinbart), Quelle (KI oder Kurzfassung) und Schlüssel der Abschrift. Leer bei allen bisherigen Gesprächen –
-- der Text entsteht beim ersten Herunterladen. Nichts wird nachträglich gesetzt.
ALTER TABLE `callRecords` ADD `downloadSummary` json;
