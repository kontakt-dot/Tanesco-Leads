/**
 * v563 – Lieferbericht in der Vorschau (Spiegel von deliveryReportFor in server/routers.ts): dieselben Zahlen wie die Auslieferungsverteilung der Vorschau –
 * „Ausgeliefert“ je Zeile Lead für Lead („leadops.orderDistributionLeads“), Preis der Lieferung aus dem Demo-Speicher, Plattformen und ihr Geld wie im Dashboard
 * („leadops.revenueSplit“, Karten unter „Plattformen“ → „Gesendete Leads“ → „Nur validiert“). Gebaut wird mit shared/delivery-report.ts wie am Server.
 */
import { buildDeliveryReport, type DeliveryReportLead } from "../../../shared/delivery-report";
import { buyerGroupKey } from "../../../shared/order-groups";
import { berlinDay, isPaidPlatform, type ContactRow, type ReportCard } from "../../../shared/partner-report";
import type { Store } from "./store";

type Handler = (input: any) => unknown;
type Env = { procedures: Record<string, Handler>; store: () => Store };
type Input = { from?: Date | string; until?: Date | string; categoryIds?: number[]; customers?: unknown; suppliers?: unknown } | null | undefined;
type Row = Record<string, any>;
type StatRow = { key: string; orderId: number | null; orderNumber: string; orderName: string; buyerName: string; supplierName: string; categoryName: string; accepted: number; rejected: number; duplicates?: number; cancelled: number; revenue: number };
type PickItem = { leadId: number; at: Date | string; buyerName: string };
const time = (value: unknown) => new Date(value as string | number | Date).getTime();

export function registerDeliveryReport(env: Env): void {
  const stats = env.procedures["leadops.orderDeliveryStatistics"]; const picks = env.procedures["leadops.orderDistributionLeads"]; const split = env.procedures["leadops.revenueSplit"];
  const report = env.procedures["leadops.partnerReport"]; const contacts = env.procedures["leadops.partnerContacts"];
  if (!stats || !picks || !split) return;
  /** Validierte Leads der Plattformen im Zeitraum – wie „… validiert“ in der Vorschau (./validated) */
  const validatedEntries = async (input: NonNullable<Input>): Promise<ContactRow[]> => {
    if (!report || !contacts) return [];
    const query = { from: input.from ? berlinDay(input.from) : null, to: input.until ? berlinDay(input.until) : null, basis: "delivery" as const, categoryIds: input.categoryIds?.length ? input.categoryIds : null };
    const cards = ((await report(query)) as { cards?: ReportCard[] } | null)?.cards ?? []; const found: ContactRow[] = [];
    for (const card of cards) { if (!isPaidPlatform(card.account)) continue; const list = (await contacts({ accountId: card.account.id, ...query, status: "validated", limit: 5000 })) as { rows?: ContactRow[] } | null; found.push(...(list?.rows ?? [])); }
    return found;
  };
  const leadsBehind = async (query: Record<string, unknown>, rowKey: string, figure: string): Promise<PickItem[]> => {
    try { return (((await picks({ ...query, rowKey, figure })) as { items?: PickItem[] } | null)?.items) ?? []; } catch { return []; }
  };
  env.procedures["leadops.deliveryReport"] = async (input: Input) => {
    const query = { from: input?.from, until: input?.until, categoryIds: input?.categoryIds, customers: input?.customers, suppliers: input?.suppliers };
    const rows = (((await stats(query)) as { rows?: StatRow[] } | null)?.rows) ?? [];
    const money = (await split(query)) as { platformByBuyer?: Array<{ name: string }>; platformMoneyByBuyer?: Array<{ name: string; confirmed: number; confirmedLeads: number }> } | null;
    const platformKeys = new Set([...(money?.platformByBuyer ?? []), ...(money?.platformMoneyByBuyer ?? [])].map((row) => buyerGroupKey(row.name)));
    const entries = await validatedEntries(query);
    const tables = env.store().tables as unknown as Record<string, Row[]>;
    const found: DeliveryReportLead[] = [];
    for (const row of rows) {
      if (!row.accepted) continue;
      const accepted = await leadsBehind(query, row.key, "accepted");
      const cancelled = new Set((row.cancelled ? await leadsBehind(query, row.key, "cancelled") : []).map((item) => item.leadId));
      const claimed = new Set((await leadsBehind(query, row.key, "claimed")).map((item) => item.leadId));
      for (const item of accepted) {
        const lead = (tables.leads ?? []).find((candidate) => candidate.id === item.leadId);
        const deliveries = (tables.leadDeliveries ?? []).filter((delivery) => delivery.leadId === item.leadId);
        const delivery = deliveries.find((candidate) => time(candidate.occurredAt) === time(item.at)) ?? deliveries[0];
        const entry = entries.find((candidate) => candidate.leadId === item.leadId && buyerGroupKey(candidate.buyerName) === buyerGroupKey(item.buyerName));
        found.push({
          leadId: item.leadId, publicId: lead ? String(lead.publicId) : null, name: lead ? [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim() || String(lead.company ?? "") || String(lead.publicId) : "Lead gelöscht",
          postcode: (lead?.postcode as string | null) ?? null, city: (lead?.city as string | null) ?? null, categoryName: row.categoryName ?? null, supplierName: row.supplierName ?? null, buyerName: item.buyerName,
          orderName: row.orderId ? row.orderName : null, orderNumber: row.orderId ? row.orderNumber : null, deliveredAt: item.at, createdAt: (lead?.createdAt as Date | string | null) ?? null,
          unitPrice: delivery?.unitPrice === null || delivery?.unitPrice === undefined ? null : Number(delivery.unitPrice), claimed: claimed.has(item.leadId), cancelled: cancelled.has(item.leadId),
          platform: platformKeys.has(buyerGroupKey(item.buyerName)), money: entry ? { status: "confirmed", commission: Number(entry.commission ?? 0) } : null,
        });
      }
    }
    const customers = rows.map((row) => { const duplicates = Math.min(row.rejected, row.duplicates ?? 0); return { buyerName: row.buyerName, platform: platformKeys.has(buyerGroupKey(row.buyerName)), accepted: row.accepted, duplicates, refused: Math.max(0, row.rejected - duplicates), cancelled: row.cancelled, revenue: row.revenue }; });
    return buildDeliveryReport({ leads: found, customers, platformMoney: money?.platformMoneyByBuyer ?? [], from: input?.from ?? null, until: input?.until ?? null, hidesMoney: false, total: found.length });
  };
}
