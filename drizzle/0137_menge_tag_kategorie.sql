-- v428 (02.12.): Leadmenge auch je Tag – und je Kategorie der Bestellung (z. B. Wärmepumpe 100 am Tag, Photovoltaik 30 am Tag).
-- Bestehende Bestellungen bleiben, wie sie sind (Zeitraum unverändert, keine Mengen je Kategorie). Siehe shared/order-quantity.ts.
ALTER TABLE `orderOperationalConfigs` MODIFY COLUMN `quantityPeriod` enum('einmalig','tag','woche','monat') NOT NULL DEFAULT 'einmalig';
--> statement-breakpoint
ALTER TABLE `orderOperationalConfigs` ADD `categoryQuantities` json;
