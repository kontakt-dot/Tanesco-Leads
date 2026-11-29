-- Zahlungsrhythmus (v397): Bei „Je Lead“ bezahlt der Käufer monatlich, alle 2 Wochen oder wöchentlich – das Produkt sagt, was er wählen darf,
-- die Buchung merkt sich, was er gewählt hat. Bestehende Buchungen „Je Lead“ laufen monatlich weiter (wie bisher über den Abrechnungslauf).
ALTER TABLE `products` ADD `billingIntervals` json;
--> statement-breakpoint
ALTER TABLE `shopOrders` ADD `billingInterval` enum('monthly','biweekly','weekly');
--> statement-breakpoint
UPDATE `shopOrders` SET `billingInterval` = 'monthly' WHERE `paymentModel` = 'per_lead' AND `billingInterval` IS NULL;
--> statement-breakpoint
CREATE INDEX `shop_order_rhythm_idx` ON `shopOrders` (`paymentModel`,`billingInterval`);
