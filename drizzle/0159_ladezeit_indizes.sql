CREATE INDEX `lead_tenant_created_idx` ON `leads` (`tenantId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `lead_delivery_tenant_occurred_idx` ON `leadDeliveries` (`tenantId`,`occurredAt`);--> statement-breakpoint
CREATE INDEX `lead_delivery_order_idx` ON `leadDeliveries` (`orderId`);
