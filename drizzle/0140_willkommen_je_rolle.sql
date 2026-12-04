-- v437 (04.12.): Willkommensmails je Rolle. Jede Vorlage sagt, für wen sie ist: leer = Kunden (wie bisher, „Sie“),
-- „vertrieb“, „admin“, „qualitaet“ = Willkommensmail dieser Rolle, „team“ = Erinnerungen fürs Team (alle „du“).
-- Bestehende Vorlagen bleiben unverändert (für Kunden); die neuen legt die Software beim nächsten Öffnen von „E-Mails“ an.
ALTER TABLE `emailTemplates` ADD `audience` varchar(32);
