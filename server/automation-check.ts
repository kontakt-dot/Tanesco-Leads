/**
 * v441 – Regel-Check am Server: lädt, was checkRule braucht (Kategorien, Fachfelder, neue Leads der letzten 14 Tage, Stichprobe der Felder,
 * Auslieferungen, Tags, „Freigeben & verkaufen“ und die Läufe der Regel) und sagt je Regel, was sie aufhält. Nur lesen – ändert nichts.
 */
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { automationExecutionLogs, automationRules, callQaConfigs, categoryFields, leadCategories, leads, orderOperationalConfigs, orders, tags } from "../drizzle/schema";
import { checkRule, leadFieldFilled, type CheckRuns, type RuleCheck } from "../shared/automation-check";
import { LEAD_STATUSES } from "../shared/lead-status";
import { orderCategoryIds, orderHasBuyer } from "../shared/order-chain";
import type { Db } from "./lead-pipeline";

/** So viele der letzten Leads einer Kategorie zählen für „Feld ausgefüllt?“ */
const SAMPLE = 30;

export async function automationRuleChecks(db: Db, tenantId: number, now = new Date()): Promise<Record<number, RuleCheck>> {
  const rules = await db.select().from(automationRules).where(eq(automationRules.tenantId, tenantId));
  if (!rules.length) return {};
  const since = new Date(now.getTime() - 14 * 86_400_000);
  const [categoryRows, fieldRows, leadCounts, orderRows, tagRows, qaRows, logRows] = await Promise.all([
    db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)),
    db.select({ categoryId: categoryFields.categoryId, key: categoryFields.fieldKey, label: categoryFields.label }).from(categoryFields).where(eq(categoryFields.tenantId, tenantId)),
    db.select({ categoryId: leads.categoryId, count: sql<number>`count(*)` }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "verkauf"), gte(leads.createdAt, since))).groupBy(leads.categoryId),
    db.select({ order: orders, config: orderOperationalConfigs }).from(orders).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id)).where(eq(orders.tenantId, tenantId)),
    db.select({ id: tags.id }).from(tags).where(eq(tags.tenantId, tenantId)),
    db.select({ enabled: callQaConfigs.enabled, autoDeliver: callQaConfigs.autoDeliver }).from(callQaConfigs).where(eq(callQaConfigs.tenantId, tenantId)).limit(1),
    db.select({ ruleId: automationExecutionLogs.ruleId, result: automationExecutionLogs.result, summary: automationExecutionLogs.summary }).from(automationExecutionLogs).where(and(eq(automationExecutionLogs.tenantId, tenantId), gte(automationExecutionLogs.occurredAt, since), inArray(automationExecutionLogs.ruleId, rules.map((rule) => rule.id)))).orderBy(desc(automationExecutionLogs.id)).limit(5000),
  ]);
  // Stichprobe: die letzten Leads der Kategorien, deren Regeln Bedingungen haben
  const sampled = Array.from(new Set(rules.filter((rule) => Array.isArray(rule.conditions) && rule.conditions.length).map((rule) => rule.sourceCategoryId)));
  const samples = new Map<number, Array<Parameters<typeof leadFieldFilled>[0]>>();
  for (const categoryId of sampled) samples.set(categoryId, await db.select({ metadata: leads.metadata, firstName: leads.firstName, lastName: leads.lastName, email: leads.email, phone: leads.phone, postcode: leads.postcode, city: leads.city, status: leads.status, supplierName: leads.supplierName }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "verkauf"), eq(leads.categoryId, categoryId))).orderBy(desc(leads.id)).limit(SAMPLE));
  const runsOf = (ruleId: number): CheckRuns => {
    const own = logRows.filter((row) => row.ruleId === ruleId);
    return { executed: own.filter((row) => row.result === "ausgeführt").length, skipped: own.filter((row) => row.result === "übersprungen").length, lastSkipped: own.find((row) => row.result === "übersprungen")?.summary ?? null };
  };
  const base = {
    categories: categoryRows,
    fieldsOf: (categoryId: number) => fieldRows.filter((row) => row.categoryId === categoryId && row.key).map((row) => ({ key: row.key, label: row.label })),
    leadsIn14Days: new Map(leadCounts.map((row) => [row.categoryId, Number(row.count) || 0])),
    filled: (categoryId: number, key: string) => { const rows = samples.get(categoryId); return rows ? { filled: rows.filter((row) => leadFieldFilled(row, key)).length, of: rows.length } : null; },
    orders: orderRows.map(({ order, config }) => ({ id: order.id, orderNumber: order.orderNumber, status: order.status, categoryIds: orderCategoryIds(order, config ?? null), active: config?.active !== false, hasBuyer: orderHasBuyer(order, config) })),
    tagIds: new Set(tagRows.map((row) => row.id)),
    statuses: LEAD_STATUSES,
    callsRunRules: !qaRows[0] || !qaRows[0].enabled || qaRows[0].autoDeliver !== false,
  };
  return Object.fromEntries(rules.map((rule) => [rule.id, checkRule(rule, { ...base, runs: runsOf(rule.id) })]));
}
