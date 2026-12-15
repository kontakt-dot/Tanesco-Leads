-- v513 (Auswertung der KI-Abweichungen vom 14.12., Punkt 10 und Entscheidung B des Nutzers): Stimmt der Grund der KI? „stimmt_nicht“ = die KI hat sich
-- geirrt („war im Gespräch“), „stimmt“ = die KI hatte recht, es wurde bewusst anders entschieden (z. B. trotz fehlendem HausKompass freigegeben –
-- dann mit Begründung und als „gegen die Regel freigegeben“ gezählt). Leer bei allen älteren Zeilen – nichts wird nachträglich gesetzt.
ALTER TABLE `callAiFeedback` ADD `aiCheck` varchar(16) NULL;
