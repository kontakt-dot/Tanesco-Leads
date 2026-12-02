import { and, eq, inArray, or } from "drizzle-orm";
import { automationRules, deliveryChains } from "../drizzle/schema";
import type { Db } from "./lead-pipeline";

/**
 * v429 (Wunsch vom 02.12.: „hier nochmal updaten – Lieferketten gibt es ja nicht mehr“): Regeln mit der Aktion „Lieferkette zuordnen“ ordnen
 * jetzt die Auslieferung zu, zu der die Kette gehört („Auslieferung zuordnen“). Läuft einmal beim Start und ändert nur die Einstellung der Regel –
 * was die Regel schon getan hat (Lead-Log, Lieferungen), bleibt, wie es ist. Ketten ohne Auslieferung (aus der Zeit vor den Bestellungen)
 * bleiben unverändert stehen – dafür gibt es keine Auslieferung, auf die sie zeigen könnten.
 */
type Config = Record<string, unknown> | null;
const chainIdOf = (config: unknown) => { const value = Number((config as Config)?.chainId); return Number.isInteger(value) && value > 0 ? value : null; };

export async function convertChainRules(db: Db): Promise<{ converted: number; kept: number }> {
  const rules = await db.select({ id: automationRules.id, tenantId: automationRules.tenantId, actionType: automationRules.actionType, actionConfig: automationRules.actionConfig, falseActionType: automationRules.falseActionType, falseActionConfig: automationRules.falseActionConfig })
    .from(automationRules).where(or(eq(automationRules.actionType, "lead_lieferkette_zuordnen"), eq(automationRules.falseActionType, "lead_lieferkette_zuordnen")));
  if (!rules.length) return { converted: 0, kept: 0 };
  const chainIds = Array.from(new Set(rules.flatMap((rule) => [rule.actionType === "lead_lieferkette_zuordnen" ? chainIdOf(rule.actionConfig) : null, rule.falseActionType === "lead_lieferkette_zuordnen" ? chainIdOf(rule.falseActionConfig) : null]).filter((id): id is number => id !== null)));
  const chains = chainIds.length ? await db.select({ id: deliveryChains.id, tenantId: deliveryChains.tenantId, orderId: deliveryChains.orderId }).from(deliveryChains).where(inArray(deliveryChains.id, chainIds)) : [];
  const orderOf = (tenantId: number, config: unknown) => { const chainId = chainIdOf(config); const chain = chains.find((row) => row.id === chainId && row.tenantId === tenantId); return chain?.orderId ?? null; };
  let converted = 0; let kept = 0;
  for (const rule of rules) {
    const patch: Partial<typeof automationRules.$inferInsert> = {};
    if (rule.actionType === "lead_lieferkette_zuordnen") { const orderId = orderOf(rule.tenantId, rule.actionConfig); if (orderId) { patch.actionType = "lead_bestellung_zuordnen"; patch.actionConfig = { orderId: String(orderId) }; } }
    if (rule.falseActionType === "lead_lieferkette_zuordnen") { const orderId = orderOf(rule.tenantId, rule.falseActionConfig); if (orderId) { patch.falseActionType = "lead_bestellung_zuordnen"; patch.falseActionConfig = { orderId: String(orderId) }; } }
    if (Object.keys(patch).length) { await db.update(automationRules).set(patch).where(and(eq(automationRules.id, rule.id), eq(automationRules.tenantId, rule.tenantId))); converted += 1; } else kept += 1;
  }
  return { converted, kept };
}
