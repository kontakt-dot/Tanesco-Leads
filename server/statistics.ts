import { deliveryCustomerName, isDuplicateDelivery, type PlatformMoney } from "../shared/partner-report";
import type { LeadStatus } from "../shared/lead-status";
import { buyerGroupKey } from "../shared/order-groups";
import { berlinDayKey, berlinHour } from "../shared/berlin-time";
import { refusalSettled } from "../shared/api-errors"; // v509: eine Absage, die unter „API-Fehler“ erledigt ist, zählt nicht bei „Abgelehnt“

export type StatisticsLead = {
  status: LeadStatus;
  cost: number;
  createdAt: Date;
  categoryId: number;
  supplierId: number | null;
  email?: string | null;
  phone?: string | null;
};

export type StatisticsFilter = {
  from?: Date;
  until?: Date;
  categoryId?: number;
  /** v396: mehrere Sparten (leer = alle) – hat Vorrang vor categoryId */
  categoryIds?: number[];
  supplierId?: number;
};
/** Passt die Sparte? Mehrere gewählt (categoryIds) oder eine (categoryId) – sonst alle. */
export const inCategories = (categoryId: number | null | undefined, filter: { categoryId?: number | null; categoryIds?: number[] | null }) => filter.categoryIds?.length ? categoryId !== null && categoryId !== undefined && filter.categoryIds.includes(categoryId) : !filter.categoryId || categoryId === filter.categoryId;

export function filterStatisticsLeads(leads: StatisticsLead[], filter: StatisticsFilter) {
  return leads.filter((lead) => {
    if (filter.from && lead.createdAt < filter.from) return false;
    if (filter.until && lead.createdAt > filter.until) return false;
    if (!inCategories(lead.categoryId, filter)) return false;
    if (filter.supplierId && lead.supplierId !== filter.supplierId) return false;
    return true;
  });
}

export function computeStatistics(leads: StatisticsLead[]) {
  const assigned = leads.filter((lead) => lead.status === "zugewiesen" || lead.status === "reklamiert");
  const accepted = leads.filter((lead) => lead.status === "zugewiesen");
  const claimed = leads.filter((lead) => lead.status === "reklamiert");
  const pending = leads.filter((lead) => lead.status === "neu" || lead.status === "genehmigt" || lead.status === "hängend");
  const rejected = leads.filter((lead) => lead.status === "fehlerhaft" || lead.status === "reklamiert");
  const revenue = accepted.reduce((sum, lead) => sum + lead.cost, 0);
  const fingerprints = new Map<string, number>();
  for (const lead of leads) {
    const email = lead.email?.trim().toLowerCase();
    const phone = lead.phone?.replace(/\D/g, "");
    const fingerprint = email ? `email:${email}` : phone ? `phone:${phone}` : undefined;
    if (fingerprint) fingerprints.set(fingerprint, (fingerprints.get(fingerprint) ?? 0) + 1);
  }
  const duplicates = leads.filter((lead) => {
    const email = lead.email?.trim().toLowerCase();
    const phone = lead.phone?.replace(/\D/g, "");
    const fingerprint = email ? `email:${email}` : phone ? `phone:${phone}` : undefined;
    return Boolean(fingerprint && (fingerprints.get(fingerprint) ?? 0) > 1);
  }).length;
  return {
    /** Leads, die im Zeitraum eingegangen sind (nicht: ausgeliefert – das zählt computeDeliveryFigures nach dem Zeitpunkt der Auslieferung) */
    leads: leads.length,
    assigned: assigned.length,
    accepted: accepted.length,
    claimed: claimed.length,
    pending: pending.length,
    rejected: rejected.length,
    /** Summe der Lead-Preise der angenommenen Leads, die im Zeitraum eingegangen sind */
    acceptedValue: revenue,
    duplicates,
    acceptanceRate: assigned.length ? accepted.length / assigned.length : 0,
    claimRate: assigned.length ? claimed.length / assigned.length : 0,
  };
}

export type StatisticsDeliveryEvent = { leadId: number; result: string; unitPrice: string | number | null; occurredAt: Date; categoryId: number | null; supplierId: number | null };
export type StatisticsClaimEvent = { leadId: number; createdAt: Date; categoryId: number | null; supplierId: number | null };
/** Ergebnisse, bei denen ein Lead tatsächlich bei einem Käufer gelandet ist (auch wenn er später reklamiert wurde). */
const SHIPPED_RESULTS = new Set(["angeboten", "angenommen", "reklamiert"]);
/**
 * v506 (Wunsch vom 14.12., 11:28: „ich will, dass dann bei Abgelehnt im Dashboard die Zahl runtergeht, wenn wir das korrigieren und ausliefern“):
 * je Lead der Zeitpunkt seiner letzten Auslieferung (angeboten, angenommen, reklamiert) – über alle Zeilen und Zeiträume. Eine Absage, nach der derselbe
 * Lead doch noch ausgeliefert wurde, zählt nicht mehr bei „Abgelehnt“ – egal an welchen Kunden und auch, wenn das erst nach dem gewählten Zeitraum war
 * (gestern abgelehnt, heute korrigiert und ausgeliefert). Bis v505 nur, wenn er im Zeitraum bei derselben Zeile ankam. Dubletten zählen weiter:
 * Der Käufer kannte den Kontakt – daran ändert eine spätere Auslieferung nichts.
 */
export function lastShippedByLead(events: ReadonlyArray<{ leadId?: number | null; result: string; occurredAt: Date }>): Map<number, number> {
  const out = new Map<number, number>();
  for (const event of events) { if (typeof event.leadId !== "number" || !SHIPPED_RESULTS.has(event.result)) continue; const at = event.occurredAt.getTime(); if ((out.get(event.leadId) ?? Number.NEGATIVE_INFINITY) < at) out.set(event.leadId, at); }
  return out;
}
/** v506: Wurde der Lead nach dieser Absage (gleichzeitig oder später) doch noch ausgeliefert? */
export const deliveredAfterRefusal = (shipped: ReadonlyMap<number, number>, event: { leadId?: number | null; occurredAt: Date }): boolean => typeof event.leadId === "number" && (shipped.get(event.leadId) ?? Number.NEGATIVE_INFINITY) >= event.occurredAt.getTime();
/**
 * Was im Zeitraum wirklich passiert ist – nach dem Zeitpunkt der Auslieferung bzw. Reklamation, nicht nach dem Eingang des Leads:
 *  - delivered: ausgelieferte Leads (je Lead einmal; abgelehnte und übersprungene Versuche zählen nicht)
 *  - revenue: Preise dieser Auslieferungen – ohne Abgelehnte, Übersprungene und Reklamierte
 *  - claims: Reklamationen, die im Zeitraum eingegangen sind
 */
export function computeDeliveryFigures(deliveries: StatisticsDeliveryEvent[], claims: StatisticsClaimEvent[], filter: StatisticsFilter = {}) {
  const inRange = (at: Date) => (!filter.from || at >= filter.from) && (!filter.until || at <= filter.until);
  const matches = (row: { categoryId: number | null; supplierId: number | null }) => inCategories(row.categoryId, filter) && (!filter.supplierId || row.supplierId === filter.supplierId);
  const shipped = deliveries.filter((row) => SHIPPED_RESULTS.has(row.result) && inRange(row.occurredAt) && matches(row));
  const revenue = shipped.filter((row) => row.result === "angeboten" || row.result === "angenommen").reduce((sum, row) => sum + (Number(row.unitPrice ?? 0) || 0), 0);
  return { delivered: new Set(shipped.map((row) => row.leadId)).size, revenue: Math.round(revenue * 100) / 100, claims: claims.filter((row) => inRange(row.createdAt) && matches(row)).length };
}
/**
 * v399: „Ausgelieferte Leads“ je Lead-Kategorie – dieselbe Zählung wie computeDeliveryFigures (jeder Lead einmal, nach dem Zeitpunkt
 * der Auslieferung, Umsatz ohne Reklamierte); die stärkste Kategorie zuerst. Die Summe der Zahlen ist „delivered“.
 */
export function computeDeliveredByCategory(deliveries: StatisticsDeliveryEvent[], filter: StatisticsFilter = {}): Array<{ categoryId: number | null; delivered: number; revenue: number }> {
  const inRange = (at: Date) => (!filter.from || at >= filter.from) && (!filter.until || at <= filter.until);
  const perCategory = new Map<number | null, { leads: Set<number>; revenue: number }>();
  for (const row of deliveries) {
    if (!SHIPPED_RESULTS.has(row.result) || !inRange(row.occurredAt) || !inCategories(row.categoryId, filter) || (filter.supplierId && row.supplierId !== filter.supplierId)) continue;
    const entry = perCategory.get(row.categoryId) ?? { leads: new Set<number>(), revenue: 0 };
    entry.leads.add(row.leadId); if (row.result === "angeboten" || row.result === "angenommen") entry.revenue += Number(row.unitPrice ?? 0) || 0;
    perCategory.set(row.categoryId, entry);
  }
  return Array.from(perCategory.entries()).map(([categoryId, entry]) => ({ categoryId, delivered: entry.leads.size, revenue: Math.round(entry.revenue * 100) / 100 }))
    .sort((a, b) => b.delivered - a.delivered || b.revenue - a.revenue || (a.categoryId ?? Number.MAX_SAFE_INTEGER) - (b.categoryId ?? Number.MAX_SAFE_INTEGER));
}

/** v400: eine Auslieferung mit ihrem Käufer – für die Aufteilung des Umsatzes in Firmenkunden und Plattformen */
export type RevenueDeliveryEvent = StatisticsDeliveryEvent & { buyerName: string; buyerUserId: number | null };
export type RevenueSplit = {
  /** Firmenkunden: Lead-Preise der Auslieferungen an Käufer, die keine Plattform sind – ohne Reklamierte (wie bisher „Umsatz Leads“) · Leads dazu */
  companies: number; companyLeads: number;
  /** von welchen Firmenkunden der Umsatz kommt (Name wie in der Auslieferung) – der mit dem meisten Umsatz zuerst */
  byCompany: Array<{ name: string; revenue: number; leads: number; /** v481: je Sparte jeder Lead einmal – die meisten zuerst */ byCategory?: Array<{ categoryId: number | null; leads: number }> }>;
  /** Plattformen: das Geld, das sie zahlen (anerkannte Leads mit Provision) – dazu offene Leads und wie viele Leads an sie gingen */
  platforms: number; platformConfirmedLeads: number; platformOpen: number; platformOpenLeads: number; platformDelivered: number;
  byPlatform: PlatformMoney["byPlatform"];
  /** v559: das validierte Geld der Plattformen je Käufer (Name wie in der Auslieferung) – „validiert“ in der Auslieferungsverteilung */
  platformMoneyByBuyer: NonNullable<PlatformMoney["byBuyer"]>;
  /** v405: an welche Plattform-Käufer die Leads gingen (Name wie in der Auslieferung) – für die Kachel „Ausgelieferte Leads“; die meisten zuerst */
  platformByBuyer: Array<{ name: string; leads: number; /** v481 (Wunsch vom 10.12.: „Schreib hinter 245 Leads und hinter 127 Leads, wie viele PV und wie viele WP es sind – nicht unten alles zusammen“) */ byCategory?: Array<{ categoryId: number | null; leads: number }> }>;
  /** v405: Leads, die im Zeitraum an einen Firmenkunden UND an eine Plattform gingen – sie stehen auf beiden Seiten */
  bothLeads: number;
  /** v408: welche Sparten an Firmenkunden bzw. an Plattformen gingen – je Sparte jeder Lead einmal, die meisten zuerst (null = ohne Sparte) */
  companyByCategory: Array<{ categoryId: number | null; leads: number }>;
  platformByCategory: Array<{ categoryId: number | null; leads: number }>;
  /** Firmenkunden + Plattformen */
  total: number;
};
const buyerKey = (name: string | null | undefined) => (name ?? "").trim().toLowerCase();
/**
 * v400: Umsatz in zwei Teilen. Firmenkunden zahlen den Lead-Preis der Auslieferung; bei Plattformen (Aroundhome, WattFox) zählt das Geld,
 * das sie für die Leads wirklich zahlen – ihre Lieferungen tauchen beim Lead-Preis deshalb nicht auf. Plattform-Käufer erkennt man an der
 * Nummer ihres Käufer-Kontos oder an ihrem Namen (Lieferungen ohne Bestellung und Station).
 */
export function computeRevenueSplit(deliveries: RevenueDeliveryEvent[], platform: PlatformMoney, filter: StatisticsFilter = {}): RevenueSplit {
  const inRange = (at: Date) => (!filter.from || at >= filter.from) && (!filter.until || at <= filter.until);
  const ids = new Set(platform.buyerUserIds); const names = new Set(platform.buyerNames.map(buyerKey).filter(Boolean));
  const isPlatform = (row: RevenueDeliveryEvent) => (row.buyerUserId !== null && ids.has(row.buyerUserId)) || names.has(buyerKey(row.buyerName));
  let companies = 0; const companyLeads = new Set<number>(); const platformLeads = new Set<number>(); const perCompany = new Map<string, { name: string; revenue: number; leads: Set<number>; sparten: Map<number | null, Set<number>> }>();
  const perPlatformBuyer = new Map<string, { name: string; leads: Set<number>; sparten: Map<number | null, Set<number>> }>();
  // v408: Sparten je Seite – je Sparte jeder Lead einmal
  const sparten = { company: new Map<number | null, Set<number>>(), platform: new Map<number | null, Set<number>>() };
  const note = (side: Map<number | null, Set<number>>, row: RevenueDeliveryEvent) => { const key = row.categoryId ?? null; const leads = side.get(key) ?? new Set<number>(); leads.add(row.leadId); side.set(key, leads); };
  for (const row of deliveries) {
    if (!SHIPPED_RESULTS.has(row.result) || !inRange(row.occurredAt) || !inCategories(row.categoryId, filter) || (filter.supplierId && row.supplierId !== filter.supplierId)) continue;
    if (isPlatform(row)) { platformLeads.add(row.leadId); note(sparten.platform, row); const name = (row.buyerName ?? "").trim() || "Ohne Namen"; const buyer = perPlatformBuyer.get(buyerKey(name)) ?? { name, leads: new Set<number>(), sparten: new Map<number | null, Set<number>>() }; buyer.leads.add(row.leadId); note(buyer.sparten, row); perPlatformBuyer.set(buyerKey(name), buyer); continue; }
    const price = row.result === "angeboten" || row.result === "angenommen" ? Number(row.unitPrice ?? 0) || 0 : 0;
    companyLeads.add(row.leadId); companies += price; note(sparten.company, row);
    const name = (row.buyerName ?? "").trim() || "Ohne Namen"; const company = perCompany.get(buyerKey(name)) ?? { name, revenue: 0, leads: new Set<number>(), sparten: new Map<number | null, Set<number>>() }; company.revenue += price; company.leads.add(row.leadId); note(company.sparten, row); perCompany.set(buyerKey(name), company);
  }
  const round = (value: number) => Math.round(value * 100) / 100;
  const bySparte = (side: Map<number | null, Set<number>>) => Array.from(side.entries()).map(([categoryId, leads]) => ({ categoryId, leads: leads.size })).sort((a, b) => b.leads - a.leads || (a.categoryId ?? Number.MAX_SAFE_INTEGER) - (b.categoryId ?? Number.MAX_SAFE_INTEGER));
  const byCompany = Array.from(perCompany.values()).map((row) => ({ name: row.name, revenue: round(row.revenue), leads: row.leads.size, byCategory: bySparte(row.sparten) })).sort((a, b) => b.revenue - a.revenue || b.leads - a.leads || a.name.localeCompare(b.name, "de"));
  const platformByBuyer = Array.from(perPlatformBuyer.values()).map((row) => ({ name: row.name, leads: row.leads.size, byCategory: bySparte(row.sparten) })).sort((a, b) => b.leads - a.leads || a.name.localeCompare(b.name, "de"));
  const bothLeads = Array.from(companyLeads).filter((leadId) => platformLeads.has(leadId)).length;
  return { companies: round(companies), companyLeads: companyLeads.size, byCompany, platforms: platform.confirmed, platformConfirmedLeads: platform.confirmedLeads, platformOpen: platform.open, platformOpenLeads: platform.openLeads, platformDelivered: platformLeads.size, byPlatform: platform.byPlatform, platformMoneyByBuyer: platform.byBuyer ?? [], platformByBuyer, bothLeads, companyByCategory: bySparte(sparten.company), platformByCategory: bySparte(sparten.platform), total: round(companies + platform.confirmed) };
}

export type StatisticsDelivery = { leadId: number; buyerName: string; supplierName: string | null; chainName: string | null; stopName: string | null; result: "angeboten" | "angenommen" | "abgelehnt" | "übersprungen" | "reklamiert"; unitPrice: number };

type StatisticsRow = { name: string; assigned: number; accepted: number; claimed: number; revenue: number; delivered?: number; sold?: number; offered?: number; open?: number; rejected?: number; skipped?: number };

const row = (name: string): StatisticsRow => ({ name, assigned: 0, accepted: 0, claimed: 0, revenue: 0 });

export function computeOperationsStatistics(deliveries: StatisticsDelivery[], claimedLeadIds: Set<number>) {
  const buyers = new Map<string, StatisticsRow>();
  const suppliers = new Map<string, StatisticsRow>();
  const chains = new Map<string, StatisticsRow>();
  const seenClaimByBuyer = new Set<string>();
  const seenClaimBySupplier = new Set<string>();
  const seenClaimByChain = new Set<string>();
  for (const delivery of deliveries) {
    const buyer = buyers.get(delivery.buyerName) ?? row(delivery.buyerName); buyer.assigned++; if (delivery.result === "angenommen") { buyer.accepted++; buyer.revenue += delivery.unitPrice; } if (claimedLeadIds.has(delivery.leadId) && !seenClaimByBuyer.has(`${buyer.name}:${delivery.leadId}`)) { buyer.claimed++; seenClaimByBuyer.add(`${buyer.name}:${delivery.leadId}`); } buyers.set(buyer.name, buyer);
    const supplierName = delivery.supplierName ?? "Ohne Lieferant"; const supplier = suppliers.get(supplierName) ?? { ...row(supplierName), delivered: 0, sold: 0 }; supplier.delivered = (supplier.delivered ?? 0) + 1; if (delivery.result === "angenommen") { supplier.sold = (supplier.sold ?? 0) + 1; supplier.revenue += delivery.unitPrice; } if (claimedLeadIds.has(delivery.leadId) && !seenClaimBySupplier.has(`${supplier.name}:${delivery.leadId}`)) { supplier.claimed++; seenClaimBySupplier.add(`${supplier.name}:${delivery.leadId}`); } suppliers.set(supplier.name, supplier);
    const chainName = delivery.chainName ? `${delivery.chainName}${delivery.stopName ? ` · ${delivery.stopName}` : ""}` : "Direkte Auslieferung"; const chain = chains.get(chainName) ?? { ...row(chainName), offered: 0, open: 0, rejected: 0, skipped: 0 }; chain.offered = (chain.offered ?? 0) + 1; if (delivery.result === "angenommen") { chain.accepted++; chain.revenue += delivery.unitPrice; } if (delivery.result === "angeboten") chain.open = (chain.open ?? 0) + 1; if (delivery.result === "abgelehnt") chain.rejected = (chain.rejected ?? 0) + 1; if (delivery.result === "übersprungen") chain.skipped = (chain.skipped ?? 0) + 1; if (claimedLeadIds.has(delivery.leadId) && !seenClaimByChain.has(`${chain.name}:${delivery.leadId}`)) { chain.claimed++; seenClaimByChain.add(`${chain.name}:${delivery.leadId}`); } chains.set(chain.name, chain);
  }
  return { buyers: Array.from(buyers.values()), suppliers: Array.from(suppliers.values()), chains: Array.from(chains.values()) };
}

export type StatisticsIntegrationEvent = { integrationId: number; eventType: "geliefert" | "abgelehnt" | "angenommen" | "offen" | "anerkannt" | "storniert" };
export function computeIntegrationStatistics(events: StatisticsIntegrationEvent[]) {
  const grouped: Record<number, { integrationId: number; delivered: number; rejected: number; accepted: number; open: number; approved: number; cancelled: number }> = {};
  for (const event of events) { const row = grouped[event.integrationId] ?? { integrationId: event.integrationId, delivered: 0, rejected: 0, accepted: 0, open: 0, approved: 0, cancelled: 0 }; if (event.eventType === "geliefert") row.delivered++; if (event.eventType === "abgelehnt") row.rejected++; if (event.eventType === "angenommen") row.accepted++; if (event.eventType === "offen") row.open++; if (event.eventType === "anerkannt") row.approved++; if (event.eventType === "storniert") row.cancelled++; grouped[event.integrationId] = row; }
  return Object.values(grouped);
}

export type HourlyDeliveryEvent = { occurredAt: Date; result: string; categoryId: number | null };
/** v476: „dublette“ – der Käufer kannte den Kontakt schon (wie die Spalte „Dublette“ der Auslieferungsverteilung); „abgelehnt“ – alle anderen Gründe */
export type HourlyBreakdown = { category: string; buyer: string; count: number; result: "geliefert" | "abgelehnt" | "dublette" };
export type HourlyBucket = {
  hour: number;
  /** v476: an den Käufer gegangen – angeboten, angenommen oder später reklamiert; dieselbe Zählung wie „Ausgeliefert“ in der Auslieferungsverteilung */ delivered: number;
  offered: number; accepted: number; /** v476: später reklamiert (zählt bei „geliefert“ mit – ausgeliefert wurde er ja) */ claimed: number;
  /** vorab abgelehnt (alle Gründe) = „Dublette“ + „Abgelehnt“ der Auslieferungsverteilung */ rejected: number; /** v476: davon Dubletten */ duplicates: number;
  breakdown: HourlyBreakdown[];
};
/**
 * Stundenverlauf: je Stunde, was an Käufer ging – plus Aufschlüsselung „welche Sparte an welchen Kunden“.
 * v476 (Wunsch vom 10.12.: „der Stundenverlauf ist auch nicht akkurat mit dem, was wir tatsächlich ausliefern“):
 *  - Stunden in deutscher Zeit (berlinHour) – bis v475 in der Zeit des Servers (UTC), also eine Stunde zu früh;
 *  - gezählt wie die Auslieferungsverteilung: später reklamierte Lieferungen zählen bei „geliefert“ mit (bis v475 fehlten sie), Käufer wie in der
 *    Zeile der Tabelle (der Käufer laut Bestellung), Dubletten getrennt – die Summe aller Stunden ist „Ausgeliefert“ bzw. „Dublette“ + „Abgelehnt“.
 */
type SeriesEvent = HourlyDeliveryEvent & { categoryName?: string | null; buyerName?: string | null; orderId?: number | null; orderBuyerName?: string | null; skipReason?: string | null; duplicateBuyer?: string | null; /** v493 */ leadId?: number | null; supplierName?: string | null; chainName?: string | null; /** v509 */ leadStatus?: string | null; dismissedAt?: string | null };
type SeriesCounts = Omit<HourlyBucket, "hour">;
export function computeHourlyDeliverySeries(events: SeriesEvent[], from: Date, categoryId?: number, until?: Date): HourlyBucket[] {
  const buckets: HourlyBucket[] = Array.from({ length: 24 }, (_, hour) => ({ hour, delivered: 0, offered: 0, accepted: 0, claimed: 0, rejected: 0, duplicates: 0, breakdown: [] as HourlyBreakdown[] }));
  fillDeliveryBuckets(events, from, until, categoryId, (event) => buckets[berlinHour(event.occurredAt)]);
  return buckets;
}

/**
 * v503 (Wunsch vom 13.12.: „die Stunden der einzelnen Tage … aber auch die gesamte Woche, den gesamten Monat, das gesamte Jahr … filtern und entsprechend die Graphen
 * sehen“): der „Lead-Verlauf“ (bis v502 „Stundenverlauf“) – je Stunde eines Tages, je Tag einer Woche oder eines Monats, je Monat eines Jahres. Gezählt genau wie
 * der Stundenverlauf (und damit wie „Ausgeliefert“, „Dublette“ und „Abgelehnt“ der Auslieferungsverteilung), Tage und Monate in deutscher Zeit.
 * Schlüssel: Stunde „00“–„23“, Tag „JJJJ-MM-TT“, Monat „JJJJ-MM“ – jeder Schlüssel des Zeitraums steht da, auch ohne Leads.
 */
export type SeriesUnit = "hour" | "day" | "month";
export type SeriesBucket = SeriesCounts & { key: string };
const nextDayKey = (day: string) => { const [year, month, date] = day.split("-").map(Number); return new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10); };
const nextMonthKey = (key: string) => { const [year, month] = key.split("-").map(Number); return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`; };
export function seriesKeys(from: Date, until: Date, unit: SeriesUnit): string[] {
  if (unit === "hour") return Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0"));
  const first = berlinDayKey(from); const last = berlinDayKey(until); const keys: string[] = [];
  if (unit === "day") { for (let day = first; day <= last && keys.length < 400; day = nextDayKey(day)) keys.push(day); return keys; }
  for (let month = first.slice(0, 7); month <= last.slice(0, 7) && keys.length < 120; month = nextMonthKey(month)) keys.push(month);
  return keys;
}
export const seriesKeyOf = (at: Date, unit: SeriesUnit) => (unit === "hour" ? String(berlinHour(at)).padStart(2, "0") : unit === "day" ? berlinDayKey(at) : berlinDayKey(at).slice(0, 7));
export function computeDeliverySeries(events: SeriesEvent[], from: Date, until: Date, wanted: SeriesUnit | "auto", categoryId?: number): SeriesBucket[] {
  const unit = wanted === "auto" ? autoSeriesUnit(events, from, until) : wanted;
  // „Gesamt“ beginnt 1970: dann fangen die Tage bzw. Monate beim ersten Lead an (sonst stünden Jahrzehnte leerer Monate da) – höchstens 400 Tage bzw. 120 Monate, die neuesten
  let start = from; const unitMs = unit === "day" ? 86_400_000 : 30 * 86_400_000; const cap = unit === "day" ? 400 : 120;
  if (unit !== "hour" && (until.getTime() - from.getTime()) / unitMs > cap) {
    const first = events.reduce<Date | null>((min, event) => (event.occurredAt >= from && event.occurredAt <= until && (!min || event.occurredAt < min) ? event.occurredAt : min), null);
    const floor = new Date(until.getTime() - (cap - 1) * unitMs); start = first && first > floor ? first : floor;
  }
  const keys = seriesKeys(start, until, unit); const buckets = new Map(keys.map((key): [string, SeriesBucket] => [key, { key, delivered: 0, offered: 0, accepted: 0, claimed: 0, rejected: 0, duplicates: 0, breakdown: [] }]));
  fillDeliveryBuckets(events, from, until, categoryId, (event) => buckets.get(seriesKeyOf(event.occurredAt, unit)));
  return keys.map((key) => buckets.get(key)!);
}

/** v503: Einheit für den kleinen Graphen – ein Tag je Stunde, bis 62 Tage je Tag, länger je Monat; bei sehr langen Zeiträumen („Gesamt“) ab dem ersten Lead gemessen. */
export function autoSeriesUnit(events: SeriesEvent[], from: Date, until: Date): SeriesUnit {
  const day = 86_400_000; const span = until.getTime() - from.getTime(); if (span <= 1.01 * day) return "hour";
  let start = from.getTime();
  if (span > 62 * day) for (const event of events) { const at = event.occurredAt.getTime(); if (at >= from.getTime() && at <= until.getTime() && (start === from.getTime() || at < start)) start = at; }
  return until.getTime() - start <= 62 * day ? "day" : "month";
}
/** Zählt die Auslieferungen in ihre Eimer (Stunde, Tag oder Monat) – eine Regel für Stundenverlauf und Lead-Verlauf. */
function fillDeliveryBuckets(events: SeriesEvent[], from: Date, until: Date | undefined, categoryId: number | undefined, bucketOf: (event: SeriesEvent) => SeriesCounts | undefined) {
  const inWindow = (event: (typeof events)[number]) => !(event.occurredAt < from || (until && event.occurredAt > until) || (categoryId && event.categoryId !== categoryId)); // „Bis“ zählt für eigene Zeiträume und abgeschlossene Wochen
  // v493: wie die Auslieferungsverteilung – je Zeile und Lead nur die letzte Absage im Zeitraum, keine, wenn der Lead bei dieser Zeile doch noch ankam
  const lastRefusal = new Map<string, (typeof events)[number]>(); const shippedKeys = new Set<string>(); const shippedLast = lastShippedByLead(events); // v506
  const leadRowKey = (event: (typeof events)[number]) => (typeof event.leadId === "number" ? `${distributionRowKey({ ...event, buyerName: event.buyerName ?? "" })}|${event.leadId}` : null);
  for (const event of events) {
    const key = inWindow(event) ? leadRowKey(event) : null; if (!key) continue;
    if (SHIPPED_RESULTS.has(event.result)) shippedKeys.add(key);
    else if (event.result === "abgelehnt") { const before = lastRefusal.get(key); if (!before || before.occurredAt.getTime() <= event.occurredAt.getTime()) lastRefusal.set(key, event); }
  }
  const used = new Set<SeriesCounts>();
  for (const event of events) {
    if (!inWindow(event)) continue;
    const bucket = bucketOf(event);
    if (!bucket) continue; used.add(bucket);
    const shipped = SHIPPED_RESULTS.has(event.result); const refused = event.result === "abgelehnt"; // PrePing / Käufer-Ablehnung
    if (!shipped && !refused) continue; // übersprungen: nicht an den Käufer gegangen
    if (refused) { const key = leadRowKey(event); if (key && (shippedKeys.has(key) || lastRefusal.get(key) !== event)) continue; } // v493: frühere Absage desselben Leads oder doch noch angekommen
    const duplicate = refused && isDuplicateRefusal({ result: event.result, buyerName: event.buyerName ?? "", skipReason: event.skipReason ?? null, duplicateBuyer: event.duplicateBuyer ?? null });
    if (refused && !duplicate && (deliveredAfterRefusal(shippedLast, event) || refusalSettled(event))) continue; // v506: danach doch noch ausgeliefert – keine Absage mehr; v509: unter „API-Fehler“ erledigt (abgehakt, Lead nicht mehr offen)
    if (shipped) bucket.delivered += 1;
    if (event.result === "angeboten") bucket.offered += 1;
    if (event.result === "angenommen") bucket.accepted += 1;
    if (event.result === "reklamiert") bucket.claimed += 1;
    if (refused) { bucket.rejected += 1; if (duplicate) bucket.duplicates += 1; }
    const orderBuyer = event.orderId && event.orderBuyerName?.trim() && event.orderBuyerName.trim() !== "Noch nicht gewählt" ? event.orderBuyerName.trim() : null; // wie die Zeile der Auslieferungsverteilung
    const category = event.categoryName ?? "Ohne Kategorie"; const buyer = orderBuyer ?? (event.buyerName?.trim() || "Unbekannt"); const result = shipped ? "geliefert" : duplicate ? "dublette" : "abgelehnt";
    const entry = bucket.breakdown.find((item) => item.category === category && item.buyer === buyer && item.result === result);
    if (entry) entry.count += 1; else bucket.breakdown.push({ category, buyer, count: 1, result });
  }
  const rank = { geliefert: 0, dublette: 1, abgelehnt: 2 } as const;
  for (const bucket of Array.from(used)) bucket.breakdown.sort((a, b) => rank[a.result] - rank[b.result] || b.count - a.count);
}

export type DistributionEvent = { occurredAt: Date; result: string; unitPrice: string | number | null; categoryId: number | null; categoryName: string | null; categoryColor?: string | null; supplierName: string | null; buyerName: string };
/** Verteilung Lieferant → Käufer je Sparte: wie viele Leads wurden angenommen (und angeboten), welcher Umsatz. */
/** v399: Bestellverteilung – ein Auslieferungs-Ereignis mit Bestellung, Käufer, Lieferant, Kette, Kategorie und (falls reklamiert) der Reklamation. */
export type OrderDistributionEvent = {
  leadId: number; orderId: number | null; orderNumber: string | null; orderName: string | null; buyerName: string; supplierName: string | null;
  categoryId: number | null; categoryName: string | null; categoryColor: string | null; chainName: string | null;
  result: string; unitPrice: string | number | null; occurredAt: Date; claimId?: number | null; claimStatus?: string | null; claimCreatedAt?: Date | null;
  /** v422: Grund der Lieferung („Dublette bei …“ bei direkt gesendeten Leads) */ skipReason?: string | null;
  /** v422: bei welchem Käufer der Lead als Dublette vermerkt ist (metadata.partnerDuplicate) */ duplicateBuyer?: string | null;
  /** v424: Käufer laut Bestellung (seit v423 der Firmenname) – die Zeile der Bestellung nennt ihn, auch wenn ältere Lieferungen den Namen der Person tragen */ orderBuyerName?: string | null;
  /** v509: Status des Leads und wann er unter „API-Fehler“ als erledigt abgehakt wurde (metadata.apiErrorsDismissedAt) – siehe refusalSettled */ leadStatus?: string | null; dismissedAt?: string | null;
};
/**
 * v422 (Wunsch vom 01.12.: „Splitte das mit PrePing abgelehnt – Dubletten direkt anzeigen und Abgelehnt dann die restlichen Gründe“):
 * Eine Absage zählt als Dublette, wenn der Käufer den Kontakt schon kannte – am Lead für genau diesen Käufer vermerkt oder als Grund der
 * Lieferung („Dublette bei …“). Alle anderen Absagen (Gebiet, Angaben, Sperrliste …) bleiben „Abgelehnt“.
 */
/** v493: Schlüssel der Zeile der Auslieferungsverteilung für ein Ereignis – derselbe wie in computeOrderDistribution (Kunde wie auf den Karten). */
export function distributionRowKey(event: { orderId?: number | null; orderBuyerName?: string | null; buyerName: string; supplierName?: string | null; chainName?: string | null; categoryId: number | null }): string {
  const buyerName = deliveryCustomerName({ orderId: event.orderId ?? null, orderBuyerName: event.orderBuyerName ?? null, buyerName: event.buyerName }) || event.buyerName;
  return `${event.orderId ?? "none"}|${buyerName}|${event.supplierName ?? "Ohne Lieferant"}|${event.chainName ?? ""}|${event.categoryId ?? "x"}`;
}
export function isDuplicateRefusal(event: Pick<OrderDistributionEvent, "result" | "buyerName" | "skipReason" | "duplicateBuyer">): boolean {
  return isDuplicateDelivery(event); // v481: dieselbe Regel wie auf den Karten unter „Plattformen“ (shared/partner-report.ts)
}
export type OrderDistributionRow = {
  /** v430: Schlüssel der Zeile (Auslieferung, Käufer, Lieferant, Kette, Sparte) – damit lassen sich die Leads hinter einer Zahl abfragen */ key: string;
  orderId: number | null; orderNumber: string; orderName: string; buyerName: string; supplierName: string; categoryId: number | null; categoryName: string; categoryColor: string | null; chainName: string | null; hasChain: boolean;
  /** an den Käufer geschickt: angenommen oder vorab abgelehnt */ pushed: number; /** vorab abgelehnt (alle Gründe) */ rejected: number; /** v422: davon Dubletten – „Abgelehnt“ in der Tabelle ist rejected − duplicates */ duplicates: number; /** beim Käufer angekommen (auch wenn später reklamiert) */ accepted: number;
  /** Reklamationen, die im Zeitraum eingegangen sind */ claims: number; /** davon zu Leads, die vor dem Zeitraum ausgeliefert wurden */ claimsOlder: number;
  /** angenommene Leads, die der Käufer storniert hat (Rückmeldung des Käufers) */ cancelled: number; /** angenommen ohne (nicht abgelehnte) Reklamation */ remaining: number; revenue: number;
  /** v561: validiertes Geld der Plattform für die Leads dieser Zeile (setzt die Abfrage „orderDeliveryStatistics“) */ validated?: { amount: number; leads: number };
  /** bis v398: alle Ereignisse bzw. alles außer angenommen/abgelehnt */ delivered: number; open: number;
};
const SENT_RESULTS = new Set(["angeboten", "angenommen", "abgelehnt", "reklamiert"]);
/** v430: Schlüssel einer Zeile der Auslieferungsverteilung – genau der, nach dem gezählt wird. */
export const orderRowKey = (row: { orderId: number | null; buyerName: string; supplierName: string; chainName: string | null; categoryId: number | null }) => `${row.orderId ?? "none"}|${row.buyerName}|${row.supplierName}|${row.chainName ?? ""}|${row.categoryId ?? "x"}`;
/**
 * v430 (Wunsch vom 02.12.: „ich will, dass man hier die gepushten Leads, die Dubletten – also alle Szenarien, die hier auftreten – anklicken kann, damit ich sehe,
 * um welche Leads es sich handelt“): die Zahlen der Auslieferungsverteilung, hinter denen Leads stehen. „Abgelehnt“ heißt hier ohne Dubletten (wie in der Tabelle).
 */
export const ORDER_PICK_FIGURES = ["pushed", "duplicates", "refused", "accepted", "claims", /* v480: die ausgelieferten Leads des Zeitraums mit Reklamation (Ausgeliefert − Übrig) */ "claimed", "remaining", "cancelled", /* v559: von der Plattform validiert (bezahlt) – Liste aus dem Geld der Plattformen */ "validated"] as const;
export type OrderPickFigure = (typeof ORDER_PICK_FIGURES)[number];
/** Ein Lead hinter einer Zahl: die Auslieferung (bzw. Reklamation), die mitgezählt wurde. */
export type OrderPick = { leadId: number; at: Date; result: string; buyerName: string; skipReason: string | null; claimStatus: string | null; duplicate: boolean; rowKey: string };
/**
 * v561 (Bild vom 26.12., 21:09: bei Wattfox stand in den Auslieferungen „– (validiert je Kunde)“ – „Meine das hier ist leer“): das validierte Geld der Plattformen
 * je Zeile der Auslieferungsverteilung. Jeder validierte Lead gehört zu der Zeile, über die er bei diesem Kunden angekommen ist („Ausgeliefert“ der Tabelle,
 * `accepted` = die Leads hinter „Ausgeliefert“ aller Zeilen) – erkannt am Lead und am Kunden der Lieferung; kam er mehrmals an, zählt die letzte Lieferung.
 */
/** Zu welcher Zeile gehört ein Lead bei diesem Kunden? (die letzte Lieferung, über die er ankam) */
export function validatedRowOf(accepted: Array<Pick<OrderPick, "leadId" | "buyerName" | "rowKey" | "at">>): (leadId: number, buyerName: string) => string | null {
  const rowOfLead = new Map<string, { rowKey: string; at: number }>();
  for (const pick of accepted) { const key = `${pick.leadId}|${buyerGroupKey(pick.buyerName)}`; const at = new Date(pick.at).getTime(); const known = rowOfLead.get(key); if (!known || at >= known.at) rowOfLead.set(key, { rowKey: pick.rowKey, at }); }
  return (leadId, buyerName) => rowOfLead.get(`${leadId}|${buyerGroupKey(buyerName)}`)?.rowKey ?? null;
}
export function validatedByRow(accepted: Array<Pick<OrderPick, "leadId" | "buyerName" | "rowKey" | "at">>, entries: Array<{ leadId: number; buyerName: string; commission: number; status: string }>): Map<string, { amount: number; leads: number }> {
  const rowOf = validatedRowOf(accepted);
  const out = new Map<string, { amount: number; leads: number }>();
  for (const entry of entries) {
    if (entry.status !== "confirmed") continue; const rowKey = rowOf(entry.leadId, entry.buyerName); if (!rowKey) continue;
    const sum = out.get(rowKey) ?? { amount: 0, leads: 0 }; sum.amount += entry.commission; sum.leads += 1; out.set(rowKey, sum);
  }
  for (const sum of Array.from(out.values())) sum.amount = Math.round(sum.amount * 100) / 100;
  return out;
}
const CLAIM_STATUS_WORD: Record<string, string> = { offen: "offen", "in_prüfung": "in Prüfung", genehmigt: "anerkannt", abgelehnt: "abgelehnt" };
/** Kurzer Grund je Lead in der Liste: Dublette bei …, Grund der Absage, Stand der Reklamation, Ergebnis. */
export function orderPickNote(pick: OrderPick, figure: OrderPickFigure): string {
  if (figure === "claims" || figure === "claimed") return `Reklamation ${CLAIM_STATUS_WORD[pick.claimStatus ?? ""] ?? pick.claimStatus ?? "eingegangen"}`;
  if (figure === "cancelled") return "vom Käufer storniert";
  if (pick.result === "abgelehnt") return pick.duplicate ? (pick.skipReason?.trim() && /^dublette\b/i.test(pick.skipReason.trim()) ? pick.skipReason.trim() : `Dublette bei ${pick.buyerName}`) : pick.skipReason?.trim() ? `abgelehnt: ${pick.skipReason.trim()}` : "abgelehnt";
  if (pick.result === "reklamiert") return pick.claimStatus === "abgelehnt" ? "angenommen (Reklamation abgelehnt)" : "angenommen, reklamiert";
  return pick.result === "angeboten" ? "angeboten" : "angenommen";
}
/** v428 (Wunsch vom 02.12.: „änder hier noch dieses ‚Nicht zugeordnet‘ um in ‚Manuell ausgeliefert‘“): Name der Zeile ohne Bestellung – darunter bleibt „Ohne Bestellung · Käufer“. */
export const UNORDERED_NAME = "Manuell ausgeliefert";
/**
 * v399: Bestellverteilung mit den Kennzahlen wie in der Auswertung der Käufer – Gepusht, vorab abgelehnt, angenommen, Reklamationen (davon ältere),
 * übrig nach Reklamationen, storniert, Umsatz – je Bestellung, Käufer, Lieferant, Kette und Kategorie; dazu die Summe.
 * Auslieferungen zählen nach ihrem Zeitpunkt, Reklamationen nach ihrem Eingang (auch zu älteren Leads); „übrig“ betrachtet alle Reklamationen
 * zu den angenommenen Leads des Zeitraums, abgelehnte Reklamationen zählen nicht. Stärkste Bestellung (meiste gepusht) zuerst.
 */
export function computeOrderDistribution(events: OrderDistributionEvent[], options: { from?: Date; until?: Date; categoryId?: number; categoryIds?: number[]; orderId?: number; cancelledLeadIds?: ReadonlySet<number>; /** Reklamation je Lead – für reklamierte Auslieferungen ohne Verweis (ältere Daten) */ claimsByLead?: ReadonlyMap<number, { id: number; status: string; createdAt: Date }>; /** v430: die Leads hinter einer Zahl mitschreiben – eine Zeile (key) oder alle (null = „Gesamt“); v469: `buyer` = alle Zeilen dieses Kunden (die Summe des Kunden) */ pick?: { key: string | null; figure: OrderPickFigure; buyer?: string | null } } = {}) {
  const inRange = (at: Date | null | undefined) => Boolean(at) && (!options.from || at! >= options.from) && (!options.until || at! <= options.until);
  const inScope = (event: OrderDistributionEvent) => (options.categoryIds?.length ? event.categoryId !== null && options.categoryIds.includes(event.categoryId) : !options.categoryId || event.categoryId === options.categoryId) && (!options.orderId || event.orderId === options.orderId);
  const grouped = new Map<string, OrderDistributionRow & { claimIds: Set<number> }>();
  // v493 (Frage vom 11.12.: „Hier steht, dass wir 84 Leads abgelehnt haben, aber wenn ich auf API-Fehler gehe, steht da 26 – wo ist der Bruch?“):
  // „Dublette“ und „Abgelehnt“ zählen jeden Lead einmal je Zeile – mit seiner letzten Absage im Zeitraum. Kam er bei dieser Zeile doch noch an, zählt er
  // nur bei „Ausgeliefert“. Bis v492 zählte jeder Versuch: Ging ein Lead dreimal an denselben Käufer, stand er dreimal bei „Abgelehnt“ – „API-Fehler“
  // (und die Leads hinter der Zahl) zeigen ihn einmal. „Gepusht“ ist damit Ausgeliefert + Dublette + Abgelehnt.
  const refusals = new Map<string, { row: OrderDistributionRow & { claimIds: Set<number> }; event: OrderDistributionEvent; duplicate: boolean; picking: boolean }>();
  const shippedInRow = new Set<string>(); const shippedLast = lastShippedByLead(events); // v506
  const picked: OrderPick[] = []; const pickFigure = options.pick?.figure ?? null; const pickBuyer = options.pick?.buyer ? buyerGroupKey(options.pick.buyer) : null; // v469
  const rowOf = (event: OrderDistributionEvent) => {
    const buyerName = deliveryCustomerName(event) || event.buyerName; // v481: derselbe Kunde wie auf den Karten unter „Plattformen“
    const key = distributionRowKey(event); // v493: derselbe Schlüssel im Stundenverlauf
    let row = grouped.get(key);
    if (!row) { row = { key, orderId: event.orderId, orderNumber: event.orderNumber ?? "Ohne Nummer", orderName: event.orderName ?? UNORDERED_NAME, buyerName, supplierName: event.supplierName ?? "Ohne Lieferant", categoryId: event.categoryId ?? null, categoryName: event.categoryName ?? "Ohne Kategorie", categoryColor: event.categoryColor ?? null, chainName: event.chainName ?? null, hasChain: Boolean(event.chainName), pushed: 0, rejected: 0, duplicates: 0, accepted: 0, claims: 0, claimsOlder: 0, cancelled: 0, remaining: 0, revenue: 0, delivered: 0, open: 0, claimIds: new Set() }; grouped.set(key, row); }
    return row;
  };
  for (const raw of events) {
    if (!inScope(raw)) continue;
    // reklamiert, aber ohne Verweis auf die Reklamation (ältere Daten): die Reklamation des Leads nehmen – sonst fehlte sie bei „Reklamationen“, „übrig“ zöge sie aber ab
    const fallback = !raw.claimId && raw.result === "reklamiert" ? options.claimsByLead?.get(raw.leadId) : undefined;
    const event: OrderDistributionEvent = fallback ? { ...raw, claimId: fallback.id, claimStatus: fallback.status, claimCreatedAt: fallback.createdAt } : raw;
    const delivered = inRange(event.occurredAt);
    const claimIn = Boolean(event.claimId) && inRange(event.claimCreatedAt);
    if (!delivered && !claimIn) continue;
    const row = rowOf(event);
    const picking = pickFigure !== null && (pickBuyer !== null ? buyerGroupKey(row.buyerName) === pickBuyer : options.pick!.key === null || options.pick!.key === row.key); const duplicate = isDuplicateRefusal(event);
    const take = (at: Date) => { picked.push({ leadId: event.leadId, at, result: event.result, buyerName: row.buyerName, skipReason: event.skipReason ?? null, claimStatus: event.claimStatus ?? null, duplicate, rowKey: row.key }); };
    if (picking && delivered) {
      const shipped = SHIPPED_RESULTS.has(event.result); const claimed = event.claimId ? event.claimStatus !== "abgelehnt" : event.result === "reklamiert";
      if ((pickFigure === "pushed" && shipped) // v493: Absagen kommen unten dazu – je Lead einmal
        || (pickFigure === "accepted" && shipped) || (pickFigure === "remaining" && shipped && !claimed) || (pickFigure === "claimed" && shipped && claimed) || (pickFigure === "cancelled" && shipped && Boolean(options.cancelledLeadIds?.has(event.leadId)))) take(event.occurredAt);
    }
    if (picking && pickFigure === "claims") { if (claimIn && !row.claimIds.has(event.claimId!)) take(event.claimCreatedAt ?? event.occurredAt); else if (delivered && !event.claimId && event.result === "reklamiert") take(event.occurredAt); }
    if (delivered) {
      row.delivered += 1; if (event.result === "angenommen") { /* wie bisher */ } else if (event.result !== "abgelehnt") row.open += 1;
      if (SENT_RESULTS.has(event.result) && event.result !== "abgelehnt") row.pushed += 1; // v493: Absagen zählen unten – je Lead einmal
      if (event.result === "abgelehnt") { const refusalKey = `${row.key}|${event.leadId}`; const before = refusals.get(refusalKey); if (!before || before.event.occurredAt.getTime() <= event.occurredAt.getTime()) refusals.set(refusalKey, { row, event, duplicate, picking }); }
      if (SHIPPED_RESULTS.has(event.result)) {
        shippedInRow.add(`${row.key}|${event.leadId}`);
        row.accepted += 1;
        if (event.result !== "reklamiert") row.revenue += Number(event.unitPrice ?? 0) || 0;
        const claimed = event.claimId ? event.claimStatus !== "abgelehnt" : event.result === "reklamiert";
        if (!claimed) row.remaining += 1;
        if (options.cancelledLeadIds?.has(event.leadId)) row.cancelled += 1;
      }
    }
    if (claimIn && !row.claimIds.has(event.claimId!)) { row.claimIds.add(event.claimId!); row.claims += 1; if (!delivered && options.from && event.occurredAt < options.from) row.claimsOlder += 1; }
    else if (delivered && !event.claimId && event.result === "reklamiert") row.claims += 1; // reklamiert ohne gespeicherte Reklamation (ältere Daten): zählt zum Zeitpunkt der Auslieferung – so passen „Reklamationen“ und „übrig“ zusammen
  }
  // v493: je Zeile und Lead die letzte Absage – nicht, wenn der Lead bei dieser Zeile doch noch ankam
  for (const [refusalKey, refusal] of Array.from(refusals.entries())) {
    if (shippedInRow.has(refusalKey)) continue;
    const { row, event, duplicate } = refusal; row.pushed += 1; // gepusht war er – auch wenn er danach woanders ankam
    // v506: nach der Absage doch noch ausgeliefert (korrigiert und neu gesendet, auch an einen anderen Kunden oder nach dem Zeitraum) – zählt nicht mehr bei „Abgelehnt“
    // v509: ebenso, wenn die Absage unter „API-Fehler“ erledigt ist – abgehakt oder der Lead ist nicht mehr offen (z. B. Kontakt gesperrt). „Abgelehnt“ sind damit
    // genau die Leads, die unter „API-Fehler“ noch stehen; gepusht waren sie trotzdem.
    const later = !duplicate && (deliveredAfterRefusal(shippedLast, event) || refusalSettled(event));
    if (!later) { row.rejected += 1; if (duplicate) row.duplicates += 1; }
    if (refusal.picking && (pickFigure === "pushed" || (!later && ((pickFigure === "duplicates" && duplicate) || (pickFigure === "refused" && !duplicate))))) picked.push({ leadId: event.leadId, at: event.occurredAt, result: event.result, buyerName: row.buyerName, skipReason: event.skipReason ?? null, claimStatus: event.claimStatus ?? null, duplicate, rowKey: row.key });
  }
  const rows: OrderDistributionRow[] = Array.from(grouped.values()).map(({ claimIds: _claimIds, ...row }) => ({ ...row, revenue: Math.round(row.revenue * 100) / 100 }))
    .sort((a, b) => b.pushed - a.pushed || b.accepted - a.accepted || b.claims - a.claims || a.orderName.localeCompare(b.orderName, "de"));
  const sum = (key: "pushed" | "rejected" | "duplicates" | "accepted" | "claims" | "claimsOlder" | "cancelled" | "remaining" | "revenue") => rows.reduce((total, row) => total + row[key], 0);
  return { rows, totals: { pushed: sum("pushed"), rejected: sum("rejected"), duplicates: sum("duplicates"), accepted: sum("accepted"), claims: sum("claims"), claimsOlder: sum("claimsOlder"), cancelled: sum("cancelled"), remaining: sum("remaining"), revenue: Math.round(sum("revenue") * 100) / 100 }, picked: picked.sort((a, b) => b.at.getTime() - a.at.getTime()) };
}

export function computeDeliveryDistribution(events: DistributionEvent[], options: { from?: Date; until?: Date; categoryId?: number } = {}) {
  const grouped = new Map<string, { supplierName: string; buyerName: string; categoryId: number | null; categoryName: string; categoryColor: string | null; delivered: number; offered: number; revenue: number }>();
  for (const event of events) {
    if (options.from && event.occurredAt < options.from) continue; if (options.until && event.occurredAt > options.until) continue; if (options.categoryId && event.categoryId !== options.categoryId) continue;
    if (event.result !== "angenommen" && event.result !== "angeboten") continue;
    const supplierName = event.supplierName ?? "Ohne Lieferant"; const categoryName = event.categoryName ?? "Ohne Kategorie";
    const key = `${supplierName}|${event.buyerName}|${event.categoryId ?? "x"}`;
    const current = grouped.get(key) ?? { supplierName, buyerName: event.buyerName, categoryId: event.categoryId, categoryName, categoryColor: event.categoryColor ?? null, delivered: 0, offered: 0, revenue: 0 };
    if (event.result === "angenommen") { current.delivered += 1; current.revenue += Number(event.unitPrice ?? 0); } else current.offered += 1;
    grouped.set(key, current);
  }
  const rows = Array.from(grouped.values()).sort((a, b) => b.delivered - a.delivered || b.offered - a.offered || a.supplierName.localeCompare(b.supplierName));
  return { rows, totals: { delivered: rows.reduce((sum, row) => sum + row.delivered, 0), offered: rows.reduce((sum, row) => sum + row.offered, 0), revenue: rows.reduce((sum, row) => sum + row.revenue, 0), suppliers: new Set(rows.map((row) => row.supplierName)).size, buyers: new Set(rows.map((row) => row.buyerName)).size } };
}
