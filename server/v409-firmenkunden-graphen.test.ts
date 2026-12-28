import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { platformPriceByLead, platformPriceView } from "../shared/platform-price";
import { graphScale, smoothPath } from "../client/src/components/LineGraph";
import { companyBuckets, computeCompanyReport, type CompanyBuyerRow, type CompanyDeliveryRow, type CompanyOrderRow } from "./company-report";
import { computeRevenueSplit, type RevenueDeliveryEvent } from "./statistics";

/**
 * Version 409 (Wünsche vom 30.11.):
 *  1. Dashboard: neuer Reiter „Firmenkunden“ – alle KPIs zu den Firmenkunden: was rausging, welche Menge, was an wen.
 *  2. Stundenverlauf und der kleine Verlauf in „Ausgelieferte Leads“ als Graph statt Balken.
 *  3. Leads: Was WattFox (oder Aroundhome) für einen Lead zahlt, steht in der Spalte „Preis“ – getrennt gespeichert.
 * Alle Namen und Zahlen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const noonBerlin = (day: string) => new Date(`${day}T11:00:00Z`); // 12 Uhr deutscher Zeit (Winter)
const range = { from: new Date("2026-11-15T23:00:00Z"), until: new Date("2026-11-29T22:59:59Z") }; // 16.–29.11. (14 Tage)
const row = (leadId: number, day: string, buyerName: string, buyerUserId: number | null, result: string, price: number, categoryId: number | null, extra: Partial<CompanyDeliveryRow> = {}): CompanyDeliveryRow => ({ leadId, occurredAt: noonBerlin(day), buyerName, buyerUserId, result, unitPrice: price.toFixed(2), categoryId, firstName: `Vorname${leadId}`, lastName: "Muster", postcode: "60311", city: "Frankfurt", publicId: `L${leadId}`, ...extra });
const deliveries: CompanyDeliveryRow[] = [
  row(1, "2026-11-17", "Nordlicht Energie", 5, "angenommen", 40, 1), row(2, "2026-11-18", "Nordlicht Energie", 5, "angenommen", 40, 1),
  row(3, "2026-11-18", "Nordlicht Energie", 5, "reklamiert", 55, 2), // reklamiert ohne Verweis: zählt als Reklamation, bringt keinen Umsatz
  row(4, "2026-11-19", "Nordlicht Energie", 5, "abgelehnt", 40, 2), // vorab abgelehnt: gesendet, aber nicht ausgeliefert
  row(5, "2026-11-20", "Nordlicht Energie", 5, "angeboten", 30, 1, { claimId: 99, claimStatus: "abgelehnt" }), // Reklamation abgelehnt → zählt nicht
  row(6, "2026-11-05", "Nordlicht Energie", 5, "angenommen", 40, 1), // Zeitraum davor
  row(7, "2026-10-01", "Nordlicht Energie", 5, "angenommen", 40, 1), // erste Lieferung überhaupt
  row(8, "2026-11-21", "Aurora Home", 6, "angenommen", 25, 3), row(1, "2026-11-22", "AURORA HOME", 6, "angenommen", 20, 1), // derselbe Lead an einen zweiten Kunden
  row(9, "2026-11-20", "Plattform Käufer", 7, "angenommen", 50, 1), row(10, "2026-11-20", "WattFox Käufer", null, "angenommen", 50, 1), // Plattformen: am Konto bzw. am Namen erkannt
  row(11, "2026-11-23", "Handkunde", null, "angeboten", 33, 4, { firstName: null, lastName: null, company: "Muster GbR" }),
  row(12, "2026-11-30", "Nordlicht Energie", 5, "angenommen", 10, 1), // nach dem Zeitraum: zählt nirgends
  row(13, "2026-10-20", "Kalt GmbH", 8, "angenommen", 30, 1),
];
const buyers: CompanyBuyerRow[] = [
  { userId: 5, membershipId: 50, name: "Sabine Muster", status: "aktiv" }, // Konto mit Personenname – die Firma heißt in den Auslieferungen „Nordlicht Energie“
  { userId: 6, membershipId: 60, name: "Aurora Home", status: "aktiv" }, { userId: 7, membershipId: 70, name: "Plattform Käufer", status: "aktiv" },
  { userId: 8, membershipId: 80, name: "Kalt GmbH", status: "aktiv" }, { userId: 9, membershipId: 90, name: "Alt GmbH", status: "deaktiviert" },
];
const order = (id: number, buyerUserId: number | null, buyerName: string, status: string, active: boolean | null, quantity: number | null, deliveredCount: number, categoryId = 1): CompanyOrderRow => ({ id, buyerUserId, buyerName, status, active, quantity, deliveredCount, categoryId });
const orders = [
  order(1, 5, "Sabine Muster", "aktiv", true, 50, 12), order(2, 5, "Sabine Muster", "offen", true, null, 0, 2), order(3, 5, "Sabine Muster", "erfüllt", true, 10, 10),
  order(4, 6, "Aurora Home", "aktiv", false, 30, 0), order(5, 8, "Kalt GmbH", "aktiv", true, 20, 5), order(6, 7, "Plattform Käufer", "aktiv", true, 99, 0), order(7, null, "Neu AG", "offen", null, 10, 0),
];
const platforms = { buyerUserIds: [7], buyerNames: ["WattFox Käufer"] };

describe("Version 409 – Reiter „Firmenkunden“", () => {
  const report = computeCompanyReport({ deliveries, buyers, orders, platforms }, { ...range, now: new Date("2026-11-30T15:00:00Z") });

  it("Kennzahlen: ohne Plattformen, jeder Lead einmal, Umsatz ohne reklamierte, vorab abgelehnte nur bei „gesendet“ – mit Zeitraum davor", () => {
    expect(report.totals).toEqual({ customers: 3, known: 5, newCustomers: 2, leads: 6, deliveries: 7, pushed: 8, rejected: 1, claims: 1, revenue: 188, avgPrice: 31.33, openOrders: 4, remaining: 63, unlimitedOrders: 1, waiting: 2 });
    expect(report.previous).toEqual({ leads: 1, revenue: 40, customers: 1, claims: 0 });
    // dieselbe Rechnung wie „Umsatz aus Firmenkunden“ in der Übersicht
    const events: RevenueDeliveryEvent[] = deliveries.map((item) => ({ leadId: item.leadId, result: item.result, unitPrice: item.unitPrice, occurredAt: item.occurredAt as Date, categoryId: item.categoryId, supplierId: null, buyerName: item.buyerName ?? "", buyerUserId: item.buyerUserId }));
    const split = computeRevenueSplit(events, { confirmed: 0, confirmedLeads: 0, open: 0, openLeads: 0, byPlatform: [], ...platforms }, range);
    expect([split.companies, split.companyLeads]).toEqual([report.totals.revenue, report.totals.leads]);
  });

  it("je Firmenkunde eine Zeile: der Name aus den Auslieferungen, das Konto (auch mit anderem Namen) und seine Bestellungen dazu", () => {
    expect(report.customers.map((item) => [item.name, item.membershipId, item.leads, item.pushed, item.rejected, item.claims, item.revenue, item.avgPrice, item.previousLeads, item.isNew])).toEqual([
      ["Nordlicht Energie", 50, 4, 5, 1, 1, 110, 27.5, 1, false],
      ["Aurora Home", 60, 2, 2, 0, 0, 45, 22.5, 0, true], // „AURORA HOME“ ist derselbe Kunde
      ["Handkunde", null, 1, 1, 0, 0, 33, 33, 0, true],
    ]);
    const nordlicht = report.customers[0];
    expect(nordlicht.categories).toEqual([{ categoryId: 1, leads: 3 }, { categoryId: 2, leads: 1 }]);
    expect(nordlicht.orders).toEqual({ open: 2, remaining: 38, unlimited: 1 }); // erfüllte Bestellung zählt nicht
    expect(nordlicht.firstAt).toEqual(noonBerlin("2026-10-01")); expect(nordlicht.lastAt).toEqual(noonBerlin("2026-11-20")); // nach dem Zeitraum zählt nichts
    expect(nordlicht.share).toBeCloseTo(4 / 6, 5); expect(nordlicht.series.reduce((sum, value) => sum + value, 0)).toBe(4);
    expect(nordlicht.series.slice(0, 5)).toEqual([0, 1, 2, 0, 1]); // 16.–20.11.: der vorab abgelehnte am 19. fehlt
    expect(report.customers[1].orders).toEqual({ open: 0, remaining: 0, unlimited: 0 }); // ausgeschaltete Bestellung
  });

  it("wer mit offener Bestellung nichts bekommen hat, wartet – der am längsten wartende zuerst; Kategorien, Zeitleiste und letzte Auslieferungen", () => {
    expect(report.waiting).toEqual([
      { key: "neu ag", name: "Neu AG", membershipId: null, orders: 1, remaining: 10, unlimited: 0, lastAt: null },
      { key: "kalt gmbh", name: "Kalt GmbH", membershipId: 80, orders: 1, remaining: 15, unlimited: 0, lastAt: noonBerlin("2026-10-20") },
    ]);
    expect(report.categories).toEqual([{ categoryId: 1, leads: 3, revenue: 130, customers: 2 }, { categoryId: 2, leads: 1, revenue: 0, customers: 1 }, { categoryId: 3, leads: 1, revenue: 25, customers: 1 }, { categoryId: 4, leads: 1, revenue: 33, customers: 1 }]);
    expect(report.unit).toBe("day"); expect(report.timeline).toHaveLength(14);
    expect(report.timeline[0]).toMatchObject({ key: "2026-11-16", label: "16.11.", title: "Mo. 16.11.2026", leads: 0 });
    expect(report.timeline[2]).toMatchObject({ key: "2026-11-18", leads: 2, revenue: 40, top: [{ name: "Nordlicht Energie", leads: 2 }] });
    expect(report.recent.map((item) => [item.publicId, item.buyerName, item.price, item.result, item.claimed])).toEqual([["L11", "Handkunde", 33, "angeboten", false], ["L1", "Aurora Home", 20, "angenommen", false], ["L8", "Aurora Home", 25, "angenommen", false], ["L5", "Nordlicht Energie", 30, "angeboten", false], ["L2", "Nordlicht Energie", 40, "angenommen", false], ["L3", "Nordlicht Energie", 0, "reklamiert", true], ["L1", "Nordlicht Energie", 40, "angenommen", false]]);
    expect(report.recent[0]).toMatchObject({ name: "Muster GbR", place: "60311 Frankfurt" });
  });

  it("„Gesamt“ (ab 1970) hat keinen Vorzeitraum und keine „neuen“ Kunden – die Zeitleiste beginnt mit der ersten Lieferung; Kategorien filtern auch die Bestellungen", () => {
    const all = computeCompanyReport({ deliveries, buyers, orders, platforms }, { from: new Date(0), until: range.until, now: new Date("2026-11-30T15:00:00Z") });
    expect(all.previous).toBeNull(); expect(all.totals.newCustomers).toBe(0); expect(all.timeline[0].key).toBe("2026-10-01"); expect(all.unit).toBe("day");
    expect(all.waiting.map((item) => item.name)).toEqual(["Neu AG"]); // Kalt GmbH hat jetzt Leads
    const pv = computeCompanyReport({ deliveries, buyers, orders, platforms }, { ...range, categoryIds: [2] });
    expect(pv.totals).toMatchObject({ leads: 1, pushed: 2, rejected: 1, claims: 1, revenue: 0, openOrders: 1, unlimitedOrders: 1, remaining: 0 });
    expect(computeCompanyReport({ deliveries: [], buyers: [], orders: [], platforms: { buyerUserIds: [], buyerNames: [] } }, range).totals).toMatchObject({ customers: 0, leads: 0, revenue: 0, avgPrice: null });
  });

  it("Zeitleiste: bis 62 Tage je Tag, bis 70 Wochen je Woche (ab Montag), sonst je Monat – lückenlos", () => {
    const weeks = companyBuckets(new Date("2026-01-01T12:00:00Z"), new Date("2026-11-30T12:00:00Z"));
    expect(weeks.unit).toBe("week"); expect(weeks.buckets).toHaveLength(49); expect(weeks.buckets[0]).toEqual({ key: "2025-12-29", label: "ab 29.12.", title: "Woche ab Mo. 29.12.2025" }); expect(weeks.buckets[48].key).toBe("2026-11-30");
    const months = companyBuckets(new Date("2024-01-15T12:00:00Z"), new Date("2026-11-30T12:00:00Z"));
    expect(months.unit).toBe("month"); expect(months.buckets).toHaveLength(35); expect(months.buckets[0]).toEqual({ key: "2024-01", label: "Jan 24", title: "Januar 2024" });
    expect(companyBuckets(range.from, range.until).buckets).toHaveLength(14);
  });

  it("Server und Dashboard: nur für interne Zugänge, drei Reiter, Adresse ?tab=firmenkunden", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain('companyReport: leadopsProcedure.input(z.object({ from: z.coerce.date().optional(), until: z.coerce.date().optional(), categoryIds: z.array(z.number().int().positive()).max(200).optional(), /** v432 */ customers: customerScopeInput, /** v445 */ suppliers: supplierScopeInput }))'); // seit v432 mit dem Kunden-Filter, seit v445 mit dem Lieferanten-Filter
    expect(routers).toMatch(/const INTERNAL_QUERIES = new Set\(\["partnerReport", "partnerContacts", "revenueSplit", "companyReport"/);
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain('type DashboardTab = "uebersicht" | "firmenkunden" | "statistik";');
    expect(dashboard).toContain('if (next === "firmenkunden") url.searchParams.set("tab", "firmenkunden"); else url.searchParams.delete("tab");');
    expect(dashboard).toContain("<CompanyCustomers range={range} categoryIds={scopeIds} customers={firmScope} ready={firmsReady && suppliersReady} suppliers={suppliers} days={days}"); // seit v432 mit dem Kunden-Filter, seit v436 dem eigenen des Reiters, seit v445 mit den Lieferanten
    expect(read("../client/src/components/CompanyCustomers.tsx")).toContain("trpc.leadops.companyReport.useQuery({ from: range.from, until: range.until, categoryIds, customers: customers ?? undefined, suppliers: suppliers ?? undefined }"); // seit v432 mit dem Kunden-Filter, seit v445 mit dem Lieferanten-Filter
    expect(read("../client/src/demo/" + "back" + "end.ts")).toContain("return computeCompanyReport({ deliveries, buyers, orders, platforms: platform }, { from, until, categoryIds });");
  });
});

describe("Version 409 – Graphen statt Balken", () => {
  it("die Linie ist glatt, schießt aber nie über einen Wert hinaus (monoton) – und taucht nicht unter die Null", () => {
    const path = smoothPath([[0, 100], [100, 0], [200, 0], [300, 100]]);
    expect(path.startsWith("M0,100C")).toBe(true);
    const ys = Array.from(path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)).map((match) => Number(match[2]));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0); expect(Math.max(...ys)).toBeLessThanOrEqual(100);
    expect(smoothPath([])).toBe(""); expect(smoothPath([[5, 6]])).toBe("M5,6");
  });

  it("runde Hilfslinien: höchstens vier, nur ganze Zahlen", () => {
    expect([0, 3, 7, 10, 12, 46, 100].map((max) => graphScale(max))).toEqual([{ top: 1, step: 1 }, { top: 3, step: 1 }, { top: 8, step: 2 }, { top: 12, step: 3 }, { top: 15, step: 5 }, { top: 60, step: 20 }, { top: 100, step: 25 }]);
  });

  it("Stundenverlauf und „Ausgelieferte Leads“ zeichnen Graphen – die Balken sind weg; die Fläche unter der Linie seit v430 auch im hellen Design", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    // v503: der große Graph steht im Lead-Verlauf (LeadTimeline.tsx) – je Stunde, Tag oder Monat; der kleine folgt dem Zeitraum oben
    expect(read("../client/src/components/LeadTimeline.tsx")).toContain('<LineGraph className="hourly-graph mt-5" label={frame.unit === "hour" ? "Stündliche Auslieferungsereignisse" : frame.unit === "day" ? "Auslieferungen je Tag" : "Auslieferungen je Monat"} mainName="geliefert" secondName="vorab abgelehnt"');
    expect(dashboard).toContain('<TrendSpark values={hours} labels={sparkLabels} title={sparkTitle} average={sparkAverage} className="db-spark" />'); // v570: mit Durchschnitt, Zahl am stärksten Punkt und Zeitpunkten expect(dashboard).toContain('"Verteilung über den Tag (0–23 Uhr)"');
    expect(dashboard).not.toContain("hourly-col"); expect(dashboard).not.toContain("hourly-stack");
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 409"));
    expect(block).not.toContain(".lg-area{display:none}"); expect(block).toContain("html:not(.dark) .lg-area-top{stop-opacity:.2}"); // v430: „Schatten nach unten“ auch im hellen Design
    expect(block).toContain(".lg-line{fill:none;stroke:var(--lt-accent);stroke-width:2.5;");
    expect(block).not.toMatch(/pink|rosa|#ec4899|#f9a8d4|var\(--lt-chip\)/i); // keine rosa und keine grauen Flächen
  });
});

describe("Version 409 – was die Plattform zahlt, steht unter Leads in „Preis“", () => {
  const nbsp = (text: string) => text.replace(/ /g, " ");
  it("je Lead die zuletzt geänderte Meldung; anerkannt mit Provision, ausgezahlt, offen, storniert", () => {
    const prices = platformPriceByLead([
      { id: 1, leadId: 41, provider: "wattfox", status: "open", commission: "0.00", transactionAt: "2026-11-27T10:47:00Z", updatedAt: "2026-11-27T10:47:00Z" },
      { id: 2, leadId: 41, provider: "wattfox", status: "confirmed", commission: "92.504", processedAt: "2026-11-30T09:00:00Z", updatedAt: "2026-11-30T09:00:00Z" },
      { id: 3, leadId: 42, provider: "aroundhome", status: "confirmed", commission: "81.04", processedAt: "2026-11-20T09:00:00Z", paidAt: "2026-11-25T08:00:00Z" },
      { id: 4, leadId: 43, provider: "wattfox", status: "cancelled", commission: "70.00", processedAt: "2026-11-28T09:00:00Z" },
      { id: 5, leadId: null, provider: "wattfox", status: "confirmed", commission: "10.00" }, { id: 6, leadId: 44, provider: "wattfox", status: "irgendwas", commission: "1.00" },
    ]);
    expect(Array.from(prices.keys()).sort()).toEqual([41, 42, 43]);
    expect(prices.get(41)).toMatchObject({ partner: "WattFox", status: "confirmed", commission: 92.5, paid: false });
    expect(prices.get(42)).toMatchObject({ partner: "Aroundhome", paid: true, at: new Date("2026-11-25T08:00:00Z") });
    expect(prices.get(43)).toMatchObject({ status: "cancelled", commission: 0 });
    const view = (leadId: number) => { const result = platformPriceView(prices.get(leadId)!, 0); return { ...result, title: nbsp(result.title) }; };
    expect(view(41)).toEqual({ amount: 92.5, note: "von WattFox", title: "Provision von WattFox: 92,50 € – validiert am 30.11.2026, noch nicht ausgezahlt. Der Preis beim Lead (0,00 €) bleibt unverändert." });
    expect(view(42)).toMatchObject({ amount: 81.04, note: "ausgezahlt" }); expect(view(43)).toMatchObject({ amount: 0, note: "storniert" });
    expect(platformPriceView({ provider: "wattfox", partner: "WattFox", status: "open", commission: 0, paid: false, at: null }, 0)).toMatchObject({ amount: null, note: "WattFox prüft" });
  });

  it("Server und Liste: getrennt gelesen, der Preis beim Lead bleibt; die Spalte zeigt Betrag und Stand", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain("const platformPrice = platformPriceByLead(platformRows);");
    expect(routers).toContain("deliveryResult: delivery?.result ?? null, platform: platformPrice.get(lead.id) ?? null");
    const table = read("../client/src/components/LeadTable.tsx");
    expect(table).toContain("if (lead.platform) { const view = platformPriceView(lead.platform, lead.price);");
    expect(read("../client/src/components/LiveLeads.tsx")).toContain("platform: lead.platform ?? null");
  });

  it("die Hilfe erklärt den Reiter, die Graphen und den Preis der Plattform", () => {
    const dashboard = HELP_TOPICS.find((topic) => topic.id === "dashboard")!.answer;
    expect(dashboard).toContain("Reiter „Firmenkunden“ (seit Version 409"); expect(dashboard).toContain("Lead-Verlauf (bis Version 502 „Stundenverlauf“; seit Version 409 ein Graph statt Balken)");
    expect(helpAnswer("Was zeigt der Reiter Firmenkunden im Dashboard?")).toContain("Offene Leadmengen");
    expect(helpAnswer("Warum steht in der Spalte Preis bei einem Lead jetzt der Betrag von WattFox?")).toContain("Ging der Lead an eine Plattform (WattFox, Aroundhome), steht hier, was sie dafür zahlt");
  });
});
