-- Produkte und Lead-Shop (v396): Produkt mit Beschreibung, Menge, Abrechnung (Paket oder je Lead), Gebiet (fest oder vom Käufer gewählt
-- mit Preis je Gebietsart), freigeschaltete Käufer und die Buchungen aus dem Shop (je Buchung eine Bestellung, bei Paketen eine Rechnung).
ALTER TABLE `products` ADD `description` text;
--> statement-breakpoint
ALTER TABLE `products` ADD `minQuantity` int NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE `products` ADD `maxQuantity` int;
--> statement-breakpoint
ALTER TABLE `products` ADD `paymentModel` enum('prepaid','per_lead') NOT NULL DEFAULT 'prepaid';
--> statement-breakpoint
ALTER TABLE `products` ADD `allowOpenEnded` boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE `products` ADD `selfServiceGeo` boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE `products` ADD `geoCountry` varchar(2) NOT NULL DEFAULT 'DE';
--> statement-breakpoint
ALTER TABLE `products` ADD `geoScope` enum('nationwide','regional','state','multi_radius','zip_prefix') NOT NULL DEFAULT 'nationwide';
--> statement-breakpoint
ALTER TABLE `products` ADD `geoPostalCode` varchar(10);
--> statement-breakpoint
ALTER TABLE `products` ADD `geoRadiusKm` int;
--> statement-breakpoint
ALTER TABLE `products` ADD `geoZones` json;
--> statement-breakpoint
ALTER TABLE `products` ADD `geoPrices` json;
--> statement-breakpoint
ALTER TABLE `products` ADD `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE now();
--> statement-breakpoint
CREATE TABLE `productBuyers` (
  `id` int AUTO_INCREMENT NOT NULL,
  `tenantId` int NOT NULL,
  `productId` int NOT NULL,
  `membershipId` int NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `productBuyers_id` PRIMARY KEY(`id`),
  CONSTRAINT `product_buyer_unique` UNIQUE(`productId`,`membershipId`)
);
--> statement-breakpoint
CREATE INDEX `product_buyer_member_idx` ON `productBuyers` (`tenantId`,`membershipId`);
--> statement-breakpoint
CREATE TABLE `shopOrders` (
  `id` int AUTO_INCREMENT NOT NULL,
  `tenantId` int NOT NULL,
  `productId` int NOT NULL,
  `membershipId` int NOT NULL,
  `orderId` int,
  `invoiceId` int,
  `status` enum('wartet','aktiv','abgelehnt','storniert') NOT NULL DEFAULT 'wartet',
  `productName` varchar(160) NOT NULL,
  `categoryId` int NOT NULL,
  `quantity` int,
  `unitPrice` decimal(12,2) NOT NULL,
  `netAmount` decimal(12,2),
  `paymentModel` enum('prepaid','per_lead') NOT NULL DEFAULT 'prepaid',
  `paymentMethod` enum('guthaben','rechnung','karte','sepa') NOT NULL DEFAULT 'rechnung',
  `geoScope` enum('nationwide','regional','state','multi_radius','zip_prefix') NOT NULL DEFAULT 'nationwide',
  `geo` json,
  `geoLabel` varchar(300) NOT NULL DEFAULT 'Bundesweit',
  `note` varchar(500),
  `decidedAt` timestamp NULL,
  `decidedBy` int,
  `decisionNote` varchar(300),
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE now(),
  CONSTRAINT `shopOrders_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `shop_order_tenant_status_idx` ON `shopOrders` (`tenantId`,`status`);
--> statement-breakpoint
CREATE INDEX `shop_order_member_idx` ON `shopOrders` (`tenantId`,`membershipId`);
--> statement-breakpoint
CREATE INDEX `shop_order_product_idx` ON `shopOrders` (`productId`);
--> statement-breakpoint
ALTER TABLE `tenantSettings` ADD `shopManualApproval` boolean NOT NULL DEFAULT false;
--> statement-breakpoint
UPDATE `memberOperationalSettings` SET `visibleAreas` = JSON_ARRAY_APPEND(`visibleAreas`, '$', 'Shop') WHERE `visibleAreas` IS NOT NULL AND JSON_TYPE(`visibleAreas`) = 'ARRAY' AND NOT JSON_CONTAINS(`visibleAreas`, '"Shop"');
