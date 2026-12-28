-- v573 (Auswertung der KI-Abweichungen vom 28.12., Punkt A9): Der erste Grund der KI bleibt erhalten – auch wenn danach eine Prüffrage von Hand geändert wird
-- (dann schreibt die Software einen neuen Grund in nextStep, z. B. „Alle 9 entscheidenden Fragen erfüllt“). Die Excel „KI-Abweichungen“ zeigt den ersten Grund.
-- Neue, leere Spalte – bestehende Gespräche bleiben unverändert (dort gilt weiter nextStep).
ALTER TABLE `callRecords` ADD `aiFirstNextStep` varchar(320);
