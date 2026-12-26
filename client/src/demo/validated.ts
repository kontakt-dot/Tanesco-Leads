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
type Input = { from?: Date | string; until?: Date | string; categoryIds?: number[]; buyer?: string; figure?: string; rowKey?: string | null; customers?: unknown; suppliers?: unknown; orderId?: number } | null | undefined;

const euro = (value: number) => value.toLocaleString("de-DE", { style: "currency", currency: "EUR" });

export function registerValidatedLeads(env: Env): void {
  const base = env.procedures["leadops.orderDistributionLeads"]; const report = env.procedures["leadops.partnerReport"]; const contacts = env.procedures["leadops.partnerContacts"];
  if (!base || !report || !contacts) return;
  /** Alle validierten Leads der Plattformen im Zeitraum (Karten unter „Plattformen“ → „Gesendete Leads“ → „Nur validiert“) */
  const validatedAll = async (input: NonNullable<Input>): Promise<Array<{ row: ContactRow; platform: string }>> => {
    const query = { from: input.from ? berlinDay(input.from) : null, to: input.until ? berlinDay(input.until) : null, basis: "delivery" as const, categoryIds: input.categoryIds?.length ? input.categoryIds : null };
    const cards = ((await report(query)) as { cards?: ReportCard[] } | null)?.cards ?? [];
    const found: Array<{ row: ContactRow; platform: string }> = [];
    for (const card of cards) {
      if (!isPaidPlatform(card.account)) continue; const platform = providerName(card.account.provider);
      const list = (await contacts({ accountId: card.account.id, ...query, status: "validated", limit: 5000 })) as { rows?: ContactRow[] } | null;
      for (const row of list?.rows ?? []) found.push({ row, platform });
    }
    return found;
  };
  /** v561: die Leads hinter „Ausgeliefert“ einer Zeile – dieselbe Zuordnung wie am Server (Lead und Kunde der Lieferung) */
  const acceptedOf = async (input: NonNullable<Input>, rowKey: string) => new Set((((await base({ from: input.from, until: input.until, categoryIds: input.categoryIds, customers: input.customers, suppliers: input.suppliers, orderId: input.orderId, rowKey, figure: "accepted" })) as { items?: Array<{ leadId: number }> } | null)?.items ?? []).map((item) => item.leadId));
  const stats = env.procedures["leadops.orderDeliveryStatistics"];
  type Found = { row: ContactRow; platform: string };
  /**
   * v561: Welche validierten Leads gehören zu welcher Zeile? Wie am Server über den Lead und den Kunden der Lieferung. Die erfundenen Rückmeldungen der Vorschau
   * gehören oft zu keiner Lieferung der Tabelle – dann bekommt sie eine Zeile desselben Kunden (gleiche Kategorie vor), immer dieselbe.
   */
  const assignRows = async (input: NonNullable<Input>, known?: Array<{ key: string; buyerName: string; categoryId: number | null }>): Promise<Map<string, Found[]>> => {
    const out = new Map<string, Found[]>(); const found = await validatedAll(input); if (!found.length) return out;
    const rows = known ?? ((((stats ? await stats(input) : null) as { rows?: Array<{ key: string; buyerName: string; categoryId: number | null }> } | null)?.rows) ?? []);
    const byBuyer = new Map<string, Array<{ key: string; categoryId: number | null; leads: Set<number> }>>();
    for (const row of rows) { const key = buyerGroupKey(row.buyerName); if (!found.some((entry) => buyerGroupKey(entry.row.buyerName) === key)) continue; const list = byBuyer.get(key) ?? []; list.push({ key: row.key, categoryId: row.categoryId, leads: await acceptedOf(input, row.key) }); byBuyer.set(key, list); }
    for (const entry of found) {
      const candidates = byBuyer.get(buyerGroupKey(entry.row.buyerName)); if (!candidates?.length) continue;
      const exact = candidates.find((row) => row.leads.has(entry.row.leadId)); const sameCategory = candidates.filter((row) => row.categoryId === entry.row.categoryId); const pool = sameCategory.length ? sameCategory : candidates;
      const target = exact ?? pool[entry.row.leadId % pool.length]; out.set(target.key, [...(out.get(target.key) ?? []), entry]);
    }
    return out;
  };
  env.procedures["leadops.orderDistributionLeads"] = async (input: Input) => {
    if (input?.figure !== "validated") return base(input);
    const wanted = input.buyer ? buyerGroupKey(input.buyer) : null;
    const all = input.rowKey ? (await assignRows(input)).get(input.rowKey) ?? [] : await validatedAll(input);
    const found = all.filter(({ row, platform }) => !wanted || buyerGroupKey(row.buyerName) === wanted || buyerGroupKey(platform) === wanted);
    found.sort((a, b) => new Date(b.row.deliveredAt).getTime() - new Date(a.row.deliveredAt).getTime());
    const sum = Math.round(found.reduce((total, entry) => total + (entry.row.commission ?? 0), 0) * 100) / 100;
    return {
      total: found.length, sum,
      items: found.slice(0, 500).map(({ row, platform }) => ({ key: `validiert-${row.key}`, leadId: row.leadId, publicId: row.publicId, name: row.name, place: row.city, status: null, categoryName: null, at: new Date(row.deliveredAt), buyerName: row.buyerName, note: `validiert von ${platform}${row.commission !== null ? ` · ${euro(row.commission)}` : ""}${row.status === "paid" ? " · ausgezahlt" : ""}` })),
    };
  };
  // v561: die Auslieferungsverteilung bekommt je Zeile einer Plattform ihr validiertes Geld (wie orderDeliveryStatistics am Server)
  if (stats) env.procedures["leadops.orderDeliveryStatistics"] = async (input: Input) => {
    const out = await stats(input) as { rows?: Array<{ key: string; buyerName: string } & Record<string, unknown>> } & Record<string, unknown>;
    if (!out?.rows?.length) return out;
    const assigned = await assignRows(input ?? {}, out.rows as never); if (!assigned.size) return out;
    return { ...out, rows: out.rows.map((row) => { const here = assigned.get(row.key); return here?.length ? { ...row, validated: { amount: Math.round(here.reduce((total, entry) => total + (entry.row.commission ?? 0), 0) * 100) / 100, leads: here.length } } : row; }) };
  };
}
