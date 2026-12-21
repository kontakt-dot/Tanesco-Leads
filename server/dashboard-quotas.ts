/**
 * v527 (Wunsch vom 21.12.: Wochenkontingente in der Tabelle „Lead-Auslieferung“ – eingetragen unter „Plattformen“, „die sollen aber hier übernommen
 * werden“): die Kontingente aller Karten mit derselben Zählung wie unter „Plattformen“ (laufender Tag, Montag bis Sonntag oder Kalendermonat –
 * unabhängig vom Zeitraum des Dashboards) und je Karte die Namen ihres Kunden, damit die Tabelle sie zuordnen kann (shared/order-quota.ts).
 */
import { accountItems, firmQuotaTargets, platformQuotaTargets, quotaItems } from "../shared/order-quota";
import { customerContext } from "./customer-scope";
import type { Db } from "./lead-pipeline";
import { partnerReport } from "./partner-report";

export async function dashboardQuotas(db: Db, tenantId: number) {
  const [report, context] = await Promise.all([partnerReport(db, tenantId, {}), customerContext(db, tenantId)]);
  return { today: report.today as string | null, items: quotaItems(report.cards, context.options) };
}

/**
 * v528 (Wunsch vom 21.12., 15:47: „Ich will, dass man bei Firmenkunden auch Wochenkontingente einstellen kann“): jeder Firmenkunde mit seinen Kontingenten
 * und dem Platz, an dem sie gespeichert werden (Karte oder −Nummer des Käufers) – für „Firmenkunden“ und „eintragen“ in der Tabelle.
 */
export async function firmQuotas(db: Db, tenantId: number) {
  const [report, context] = await Promise.all([partnerReport(db, tenantId, {}), customerContext(db, tenantId)]);
  // v530: dazu die Plattformen – „eintragen“ öffnet auch bei ihnen das Fenster gleich in der Tabelle (ihre Karte unter „Plattformen“)
  return { today: report.today as string | null, firms: firmQuotaTargets(context.options, quotaItems(report.cards, context.options)), platforms: platformQuotaTargets(context.options, accountItems(report.cards, context.options)) };
}
