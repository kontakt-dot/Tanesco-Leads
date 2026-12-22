-- v538 (Wunsch vom 22.12., 09:00: „… eine neue Lead-Sparte anlegen, und zwar PV und Wärmepumpe. Das nennen wir Kombi-Leads …“): Einstellungen der
-- Kombi-Leads je Mandant (Kategorie, eingeschaltet, Wartezeit in Tagen, ab wann). Leer bei allen bestehenden Mandanten – eingerichtet wird unter
-- Lead-Kategorien → „Kombi-Leads einrichten“. Nichts wird nachträglich gesetzt.
ALTER TABLE `tenantSettings` ADD `kombiLeads` json NULL;
