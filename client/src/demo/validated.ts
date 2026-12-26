/**
 * v559 (Wunsch vom 26.12., 16:17: „ich will, dass man die anerkannten auch anklicken kann, sodass man sieht, welche Leads ausbezahlt werden“) – Spiegel des
 * Servers in der Vorschau: „… validiert“ in der Auslieferungsverteilung bzw. in der Kachel „Umsatz aus Plattformen“ zeigt die Leads, die die Plattformen
 * validiert haben (validatedLeadItems in server/routers.ts). Die Vorschau nimmt dafür ihre eigenen Karten unter „Plattformen“ („leadops.partnerReport“)
 * und deren „Gesendete Leads“ mit „Nur validiert“ („leadops.partnerContacts“) – dieselben erfundenen Leads und Beträge wie dort.
 */
import { buyerGroupKey } from "../../../shared/order-groups";
import { berlinDay, isPaidPlatform, providerName, type ContactRow, type ReportCard } from "../../../shared/partner-report";

type Handler = (input: any) => unknown;
type Env = { procedures: Record<string, Handler> };
type Input = { from?: Date | string; until?: Date | string; categoryIds?: number[]; buyer?: string; figure?: string } | null | undefined;

const euro = (value: number) => value.toLocaleString("de-DE", { style: "currency", currency: "EUR" });

export function registerValidatedLeads(env: Env): void {
  const base = env.procedures["leadops.orderDistributionLeads"]; const report = env.procedures["leadops.partnerReport"]; const contacts = env.procedures["leadops.partnerContacts"];
  if (!base || !report || !contacts) return;
  env.procedures["leadops.orderDistributionLeads"] = async (input: Input) => {
    if (input?.figure !== "validated") return base(input);
    const query = { from: input.from ? berlinDay(input.from) : null, to: input.until ? berlinDay(input.until) : null, basis: "delivery" as const, categoryIds: input.categoryIds?.length ? input.categoryIds : null };
    const cards = ((await report(query)) as { cards?: ReportCard[] } | null)?.cards ?? [];
    const wanted = input.buyer ? buyerGroupKey(input.buyer) : null;
    const found: Array<{ row: ContactRow; platform: string }> = [];
    for (const card of cards) {
      if (!isPaidPlatform(card.account)) continue; const platform = providerName(card.account.provider);
      const list = (await contacts({ accountId: card.account.id, ...query, status: "validated", limit: 5000 })) as { rows?: ContactRow[] } | null;
      for (const row of list?.rows ?? []) if (!wanted || buyerGroupKey(row.buyerName) === wanted || buyerGroupKey(platform) === wanted) found.push({ row, platform });
    }
    found.sort((a, b) => new Date(b.row.deliveredAt).getTime() - new Date(a.row.deliveredAt).getTime());
    const sum = Math.round(found.reduce((total, entry) => total + (entry.row.commission ?? 0), 0) * 100) / 100;
    return {
      total: found.length, sum,
      items: found.slice(0, 500).map(({ row, platform }) => ({ key: `validiert-${row.key}`, leadId: row.leadId, publicId: row.publicId, name: row.name, place: row.city, status: null, categoryName: null, at: new Date(row.deliveredAt), buyerName: row.buyerName, note: `validiert von ${platform}${row.commission !== null ? ` · ${euro(row.commission)}` : ""}${row.status === "paid" ? " · ausgezahlt" : ""}` })),
    };
  };
}
