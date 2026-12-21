/**
 * v527 (Wunsch vom 21.12.: Wochenkontingente in der Tabelle „Lead-Auslieferung“ – eingetragen unter „Plattformen“, „die sollen aber hier übernommen
 * werden“): die Kontingente aller Karten mit derselben Zählung wie unter „Plattformen“ (laufender Tag, Montag bis Sonntag oder Kalendermonat –
 * unabhängig vom Zeitraum des Dashboards) und je Karte die Namen ihres Kunden, damit die Tabelle sie zuordnen kann (shared/order-quota.ts).
 */
import { quotaItems } from "../shared/order-quota";
import { customerContext } from "./customer-scope";
import type { Db } from "./lead-pipeline";
import { partnerReport } from "./partner-report";

export async function dashboardQuotas(db: Db, tenantId: number) {
  const [report, context] = await Promise.all([partnerReport(db, tenantId, {}), customerContext(db, tenantId)]);
  return { today: report.today as string | null, items: quotaItems(report.cards, context.options) };
}
