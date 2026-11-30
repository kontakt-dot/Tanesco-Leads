-- Kontingent mit Sparten (v407): Je Karte mehrere Kontingente, jedes mit Menge, Zeitraum und Sparten (leer = alle Sparten).
-- Bestehende Kontingente laufen ohne Umbau weiter: Ist die Liste leer (NULL), gilt quotaAmount/quotaPeriod wie bisher – für alle Sparten.
ALTER TABLE `partnerAccounts` ADD `quotas` json;
