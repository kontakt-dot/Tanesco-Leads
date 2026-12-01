-- v416 (01.12.): zwei neue Lead-Status für Absagen bei der Übergabe – „dublette“ (der Käufer kennt den Kontakt schon) und
-- „vorab_abgelehnt“ (in der Oberfläche „PrePing abgelehnt“: der Käufer hat den Lead bei der Übergabe abgelehnt). Siehe shared/lead-status.ts.
ALTER TABLE `leads` MODIFY COLUMN `status` enum('neu','genehmigt','zugewiesen','reklamiert','fehlerhaft','deaktiviert','hängend','dublette','vorab_abgelehnt') NOT NULL DEFAULT 'neu';
