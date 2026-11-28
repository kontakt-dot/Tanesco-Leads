-- Rechnungen (v393): Positionen, Empfänger-Angaben, Netto/Steuer/Brutto, Leistungszeitraum, Zahlungen, Mahnstufe, Storno und die Anbindung an lexoffice.
ALTER TABLE `invoices` MODIFY COLUMN `status` enum('entwurf','offen','teilbezahlt','bezahlt','überfällig','storniert') NOT NULL DEFAULT 'entwurf';
--> statement-breakpoint
ALTER TABLE `invoices` ADD `kind` enum('rechnung','gutschrift','storno') NOT NULL DEFAULT 'rechnung';
--> statement-breakpoint
ALTER TABLE `invoices` ADD `membershipId` int;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `recipientCompany` varchar(160);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `recipientStreet` varchar(200);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `recipientPostalCode` varchar(16);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `recipientCity` varchar(120);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `recipientCountry` varchar(2);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `recipientEmail` varchar(320);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `recipientVatId` varchar(32);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `invoiceDate` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `periodStart` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `periodEnd` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `netAmount` decimal(12,2) NOT NULL DEFAULT '0.00';
--> statement-breakpoint
ALTER TABLE `invoices` ADD `taxRate` decimal(5,2) NOT NULL DEFAULT '19.00';
--> statement-breakpoint
ALTER TABLE `invoices` ADD `taxAmount` decimal(12,2) NOT NULL DEFAULT '0.00';
--> statement-breakpoint
ALTER TABLE `invoices` ADD `taxMode` enum('standard','reverse_charge','kleinunternehmer','steuerfrei') NOT NULL DEFAULT 'standard';
--> statement-breakpoint
ALTER TABLE `invoices` ADD `paymentTermsDays` int NOT NULL DEFAULT 14;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `paidAmount` decimal(12,2) NOT NULL DEFAULT '0.00';
--> statement-breakpoint
ALTER TABLE `invoices` ADD `paidAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `intro` text;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `remark` text;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `relatedInvoiceId` int;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `source` enum('manuell','abrechnungslauf','shop') NOT NULL DEFAULT 'manuell';
--> statement-breakpoint
ALTER TABLE `invoices` ADD `finalizedAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `sentAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `cancelledAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `dunningLevel` int NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `lastDunningAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `lexofficeId` varchar(64);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `lexofficeNumber` varchar(64);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `lexofficeStatus` varchar(32);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `lexofficeSyncedAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `lexofficeError` varchar(500);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE now();
--> statement-breakpoint
-- Bestehende Rechnungen: Betrag war brutto – Netto und Steuer mit 19 % zurückrechnen, Rechnungsdatum = Anlage, Entwürfe ohne Datum
UPDATE `invoices` SET `netAmount` = ROUND(`amount` / 1.19, 2), `taxAmount` = `amount` - ROUND(`amount` / 1.19, 2), `invoiceDate` = IF(`status` = 'entwurf', NULL, `createdAt`), `finalizedAt` = IF(`status` = 'entwurf', NULL, `createdAt`);
--> statement-breakpoint
CREATE INDEX `invoice_tenant_membership_idx` ON `invoices` (`tenantId`,`membershipId`);
--> statement-breakpoint
CREATE TABLE `invoiceItems` (
  `id` int AUTO_INCREMENT NOT NULL,
  `tenantId` int NOT NULL,
  `invoiceId` int NOT NULL,
  `position` int NOT NULL DEFAULT 1,
  `kind` enum('leistung','gutschrift','text') NOT NULL DEFAULT 'leistung',
  `title` varchar(200) NOT NULL,
  `description` varchar(500),
  `quantity` decimal(12,3) NOT NULL DEFAULT '1.000',
  `unitName` varchar(32),
  `unitPrice` decimal(12,2) NOT NULL DEFAULT '0.00',
  `lineNet` decimal(12,2) NOT NULL DEFAULT '0.00',
  `categoryId` int,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `invoiceItems_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `invoice_item_invoice_idx` ON `invoiceItems` (`invoiceId`);
--> statement-breakpoint
CREATE TABLE `invoicePayments` (
  `id` int AUTO_INCREMENT NOT NULL,
  `tenantId` int NOT NULL,
  `invoiceId` int NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `paidAt` timestamp NOT NULL,
  `method` varchar(40) NOT NULL DEFAULT 'Überweisung',
  `note` varchar(200),
  `source` enum('manuell','lexoffice','guthaben') NOT NULL DEFAULT 'manuell',
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `invoicePayments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `invoice_payment_invoice_idx` ON `invoicePayments` (`invoiceId`);
--> statement-breakpoint
CREATE TABLE `invoiceEvents` (
  `id` int AUTO_INCREMENT NOT NULL,
  `tenantId` int NOT NULL,
  `invoiceId` int NOT NULL,
  `kind` varchar(40) NOT NULL,
  `title` varchar(240) NOT NULL,
  `actorUserId` int,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `invoiceEvents_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `invoice_event_invoice_idx` ON `invoiceEvents` (`invoiceId`);
--> statement-breakpoint
ALTER TABLE `leadDeliveries` ADD `invoiceId` int;
--> statement-breakpoint
ALTER TABLE `leadDeliveries` ADD `creditInvoiceId` int;
--> statement-breakpoint
CREATE INDEX `lead_delivery_invoice_idx` ON `leadDeliveries` (`tenantId`,`invoiceId`);
--> statement-breakpoint
ALTER TABLE `tenantSettings` ADD `invoiceProfile` json;
--> statement-breakpoint
ALTER TABLE `tenantSettings` ADD `lexofficeApiKey` text;
--> statement-breakpoint
ALTER TABLE `tenantSettings` ADD `lexofficeCompany` varchar(160);
--> statement-breakpoint
ALTER TABLE `tenantSettings` ADD `lexofficeConnectedAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `tenantSettings` ADD `lexofficeAutoSync` boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE `tenantSettings` ADD `lexofficeFinalize` boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE `tenantSettings` ADD `lexofficeLastSyncAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `tenantSettings` ADD `lexofficeLastError` varchar(500);
--> statement-breakpoint
ALTER TABLE `memberOperationalSettings` ADD `lexofficeContactId` varchar(64);
--> statement-breakpoint
ALTER TABLE `users` ADD `billingVatId` varchar(32);
