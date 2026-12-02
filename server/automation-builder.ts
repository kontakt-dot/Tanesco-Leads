/**
 * v430 – Automatisierungsbuilder am Server: die echten Felder der Ausgangs-Kategorie, offenen Auslieferungen, Tags, Status und Kategorien laden,
 * der KI mitgeben und ihren Entwurf prüfen (shared/automation-builder.ts). Wunsch vom 02.12.: „Liefer alle Leads, die über 140 kg wiegen, an Around[home],
 * wenn nicht, dann an Wattfox – und er wählt nichts aus.“ Bis v429 durfte der Builder keine Auslieferung eintragen und kannte keinen Sonst-Zweig.
 */
import { and, asc, eq, or } from "drizzle-orm";
import { categoryFields, leadCategories, orderOperationalConfigs, orders, tags } from "../drizzle/schema";
import { LEAD_STATUSES } from "../shared/lead-status";
import { orderCategoryIds } from "../shared/order-chain";
import { STANDARD_RULE_FIELDS, type BuilderContext } from "../shared/automation-builder";
import type { Db } from "./lead-pipeline";

export async function builderContextFor(db: Db, tenantId: number, sourceCategoryId: number): Promise<BuilderContext> {
  const [fieldRows, orderRows, categoryRows, tagRows] = await Promise.all([
    db.select({ key: categoryFields.fieldKey, label: categoryFields.label, options: categoryFields.options }).from(categoryFields).where(and(eq(categoryFields.tenantId, tenantId), eq(categoryFields.categoryId, sourceCategoryId))).orderBy(asc(categoryFields.sortOrder), asc(categoryFields.id)),
    db.select({ order: orders, config: orderOperationalConfigs }).from(orders).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id)).where(and(eq(orders.tenantId, tenantId), or(eq(orders.status, "offen"), eq(orders.status, "aktiv")))).orderBy(asc(orders.id)),
    db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)).orderBy(asc(leadCategories.name)),
    db.select({ id: tags.id, name: tags.name }).from(tags).where(eq(tags.tenantId, tenantId)).orderBy(asc(tags.name)),
  ]);
  const categoryName = new Map(categoryRows.map((row) => [row.id, row.name]));
  const options = (value: unknown) => (Array.isArray(value) ? value.map((item) => (typeof item === "string" ? item : item && typeof item === "object" && "label" in item ? String((item as { label: unknown }).label) : String(item))).filter(Boolean) : undefined);
  const own = fieldRows.filter((row) => row.key && !STANDARD_RULE_FIELDS.some((field) => field.key === row.key)).map((row) => ({ key: row.key, label: row.label, options: options(row.options) }));
  return {
    fields: [...STANDARD_RULE_FIELDS, ...own],
    orders: orderRows.map(({ order, config }) => ({ id: order.id, orderNumber: order.orderNumber, name: order.name ?? null, buyerName: order.buyerName ?? null, categories: orderCategoryIds(order, config ?? null).map((id) => categoryName.get(id)).filter((name): name is string => Boolean(name)) })),
    tags: tagRows,
    statuses: LEAD_STATUSES,
    categories: categoryRows,
  };
}
