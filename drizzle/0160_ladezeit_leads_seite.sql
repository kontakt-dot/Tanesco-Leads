CREATE INDEX `lead_tenant_kind_created_idx` ON `leads` (`tenantId`,`kind`,`createdAt`,`status`,`assignedUserId`,`country`,`postcode`);--> statement-breakpoint
CREATE INDEX `lead_tenant_kind_supplier_idx` ON `leads` (`tenantId`,`kind`,`supplierId`,`supplierName`);--> statement-breakpoint
CREATE INDEX `call_records_tenant_campaign_idx` ON `callRecords` (`tenantId`,`campaign`,`leadId`);
