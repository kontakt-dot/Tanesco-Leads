-- v426 (02.12.): Leadmenge einer Bestellung einmalig (insgesamt, wie bisher), je Woche (Montag bis Sonntag) oder je Monat – ohne Menge unbegrenzt.
-- Bestehende Bestellungen bleiben „einmalig“: Nichts greift rückwirkend. Siehe shared/order-quantity.ts.
ALTER TABLE `orderOperationalConfigs` ADD `quantityPeriod` enum('einmalig','woche','monat') DEFAULT 'einmalig' NOT NULL;
