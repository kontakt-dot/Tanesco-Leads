import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTACT_FILTERS, CONTACT_STATUS, computePlatformMoney, contactMatches, listPartnerContacts, platformMoneyEntries, type ReportAccount, type ReportDelivery, type ReportTransaction } from "../shared/partner-report";
import { WATTFOX_KIND } from "../shared/wattfox-webhook";
import { platformPriceView } from "../shared/platform-price";
import { formatIntegrationAuditEvent } from "./lead-audit-format";
import { ORDER_PICK_FIGURES, computeRevenueSplit } from "./statistics";

/**
 * Version 559 – Wunsch vom 26.12., 16:13: „Der Gesamtumsatz oben ist unten anders – aktualisier das“ und 16:17: „Du hast bei Plattformen das Wort anerkannt
 * für validiert benutzt – benutze nur das Wort validiert … bei Plattformen bei der Auslieferungsverteilung haben wir validiert aus den Affiliate-Programmen und
 * den Schnittstellen zu den Plattformen. Bei Firmenkunden haben wir Pay per Lead … einmal validiert und einmal PPL, damit man das klar sieht, wie viel Geld
 * woraus entstanden ist. Außerdem will ich, dass man die anerkannten auch anklicken kann, sodass man sieht, welche Leads ausbezahlt werden.“
 * Alle Namen und Zahlen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const account = (id: number, provider: string, buyerName: string): ReportAccount => ({ id, provider, label: null, buyerName, mode: provider === "wattfox" ? "push" : "pull", hasAccess: true, lastSyncAt: null, lastSyncNote: null });
const tx = (id: number, accountId: number, leadId: number, status: ReportTransaction["status"], commission: number, paidAt: string | null = null): ReportTransaction => ({ id, accountId, leadId, status, transactionAt: "2026-12-10T10:00:00Z", processedAt: "2026-12-11T10:00:00Z", paidAt, commission, campaignId: null, campaignName: null, partnerCategory: null, subId: null, cancelReason: null });
const delivery = (accountId: number, leadId: number, buyerName: string, at = "2026-12-09T09:00:00Z", result: ReportDelivery["result"] = "accepted"): ReportDelivery => ({ accountId, leadId, buyerName, categoryId: 1, deliveredAt: at, result });

const accounts = [account(1, "aroundhome", "Beispiel Haus GmbH"), account(2, "wattfox", "Sonnen Beispiel"), account(3, "api", "Firma Muster")];
const deliveries = [
  delivery(1, 101, "Beispiel Haus GmbH"), delivery(1, 102, "Beispiel Haus GmbH"), delivery(1, 103, "Beispiel Haus Regional"), delivery(1, 104, "Beispiel Haus GmbH"),
  delivery(2, 201, "Sonnen Beispiel"), delivery(2, 202, "Sonnen Beispiel"), delivery(2, 203, "Sonnen Beispiel", "2026-11-01T09:00:00Z" /* außerhalb */),
  delivery(1, 105, "Beispiel Haus GmbH", "2026-12-09T09:00:00Z", "rejected"),
];
const transactions = [
  tx(11, 1, 101, "confirmed", 80), tx(12, 1, 102, "confirmed", 95.5, "2026-12-20T08:00:00Z"), tx(13, 1, 103, "confirmed", 70.25), tx(14, 1, 104, "open", 60),
  tx(21, 2, 201, "confirmed", 120), tx(22, 2, 202, "cancelled", 0), tx(23, 2, 203, "confirmed", 999),
];
const range = { from: new Date("2026-12-01T00:00:00Z"), until: new Date("2026-12-31T23:59:59Z") };

describe("Version 559 – Geld der Plattformen je Kunde und je Lead", () => {
  it("die Summen bleiben, wie sie waren – dazu je Kunde (Name wie in der Auslieferung)", () => {
    const money = computePlatformMoney({ accounts, deliveries, transactions, ...range });
    expect(money.confirmed).toBe(365.75); expect(money.confirmedLeads).toBe(4); expect(money.open).toBe(60); expect(money.openLeads).toBe(1);
    expect(money.byPlatform).toEqual([{ name: "Aroundhome", confirmed: 245.75, confirmedLeads: 3, openLeads: 1 }, { name: "WattFox", confirmed: 120, confirmedLeads: 1, openLeads: 0 }]);
    expect(money.byBuyer).toEqual([
      { name: "Beispiel Haus GmbH", confirmed: 175.5, confirmedLeads: 2, open: 60, openLeads: 1 },
      { name: "Sonnen Beispiel", confirmed: 120, confirmedLeads: 1, open: 0, openLeads: 0 },
      { name: "Beispiel Haus Regional", confirmed: 70.25, confirmedLeads: 1, open: 0, openLeads: 0 },
    ]);
    // je Kunde zusammen = das Geld oben
    expect(Math.round(money.byBuyer!.reduce((sum, row) => sum + row.confirmed, 0) * 100) / 100).toBe(money.confirmed);
  });
  it("die einzelnen Leads dahinter: validiert (auch ausgezahlt) mit Betrag – storniert, außerhalb des Zeitraums und abgelehnt nicht", () => {
    const { entries } = platformMoneyEntries({ accounts, deliveries, transactions, ...range });
    const validated = entries.filter((entry) => entry.status === "confirmed");
    expect(validated.map((entry) => entry.leadId).sort()).toEqual([101, 102, 103, 201]);
    expect(validated.find((entry) => entry.leadId === 102)).toMatchObject({ platform: "Aroundhome", buyerName: "Beispiel Haus GmbH", commission: 95.5, paidAt: "2026-12-20T08:00:00Z" });
    expect(entries.find((entry) => entry.leadId === 104)?.status).toBe("open");
    expect(entries.some((entry) => entry.leadId === 202 || entry.leadId === 203 || entry.leadId === 105)).toBe(false);
  });
  it("„Gesamt“ der Auslieferungsverteilung = PPL der Firmenkunden + validiert der Plattformen = Gesamtumsatz oben", () => {
    const money = computePlatformMoney({ accounts, deliveries, transactions, ...range });
    const split = computeRevenueSplit([
      { leadId: 301, buyerUserId: null, buyerName: "Firma Muster", categoryId: 1, supplierId: null, result: "angenommen", occurredAt: new Date("2026-12-09T10:00:00Z"), unitPrice: 45 },
      { leadId: 302, buyerUserId: null, buyerName: "Firma Muster", categoryId: 1, supplierId: null, result: "angenommen", occurredAt: new Date("2026-12-09T11:00:00Z"), unitPrice: 45 },
      { leadId: 101, buyerUserId: null, buyerName: "Beispiel Haus GmbH", categoryId: 1, supplierId: null, result: "angenommen", occurredAt: new Date("2026-12-09T09:00:00Z"), unitPrice: 30 },
    ] as never, money, { from: range.from, until: range.until });
    expect(split.companies).toBe(90); // nur Firmenkunden – der Preis an die Plattform zählt nicht
    expect(split.platforms).toBe(365.75);
    expect(split.platformMoneyByBuyer.map((row) => row.name)).toEqual(["Beispiel Haus GmbH", "Sonnen Beispiel", "Beispiel Haus Regional"]);
    expect(split.total).toBe(455.75);
    // so rechnet die Tabelle: PPL (Firmenkunden) + validiert = Gesamtumsatz
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain("const pplTotal = orderGroups.filter((group) => !platformKeys.has(group.key)).reduce((sum, group) => sum + group.totals.revenue, 0);");
    expect(dashboard).toContain('const totalCash: CashView | null = split ? { kind: "total", amount: Math.round((pplTotal + split.platforms) * 100) / 100,');
  });
  it("„Nur validiert“ in „Gesendete Leads“ zählt wie die Kachel „Validiert“ – auch die schon ausgezahlten", () => {
    expect(contactMatches("confirmed", "validated")).toBe(true); expect(contactMatches("paid", "validated")).toBe(true);
    expect(contactMatches("open", "validated")).toBe(false); expect(contactMatches("cancelled", "validated")).toBe(false);
    expect(contactMatches("paid", "confirmed")).toBe(false); expect(contactMatches("open", "all")).toBe(true); expect(contactMatches("open", undefined)).toBe(true);
    expect(CONTACT_FILTERS.find((row) => row.key === "validated")?.label).toBe("Nur validiert");
    expect(CONTACT_FILTERS.find((row) => row.key === "confirmed")?.label).toBe("Validiert, nicht ausgezahlt");
    const leads = [101, 102, 103, 104].map((id) => ({ id, publicId: `T${id}`, name: `Test ${id}`, city: null, categoryId: 1 }));
    const list = listPartnerContacts({ accountId: 1, deliveries, transactions, leads, filter: { ...range, basis: "delivery" }, status: "validated" });
    expect(list.total).toBe(3); expect(list.rows.map((row) => row.leadId).sort()).toEqual([101, 102, 103]);
  });
  it("nur noch das Wort „validiert“ – Reklamationen bleiben „anerkannt“, gespeichert bleibt „anerkannt“", () => {
    expect(CONTACT_STATUS.confirmed.label).toBe("Validiert"); expect(WATTFOX_KIND.confirmed.label).toBe("Validiert");
    expect(platformPriceView({ provider: "wattfox", partner: "WattFox", status: "confirmed", commission: 50, paid: false, at: null }, 0).title).toContain("– validiert");
    expect(platformPriceView({ provider: "wattfox", partner: "WattFox", status: "open", commission: 0, paid: false, at: null }, 0).title).toContain("Sobald WattFox ihn validiert");
    expect(formatIntegrationAuditEvent({ eventType: "anerkannt", integrationName: "Muster", externalReference: null, responseStatus: null, responseBody: null }).title).toBe("API-Übergabe validiert");
    for (const file of ["../client/src/components/PartnerReport.tsx", "../client/src/components/StatisticsWorkspace.tsx", "../client/src/components/WattfoxConnect.tsx", "../client/src/components/BuyerFeedback.tsx"]) {
      const visible = read(file).split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line)).join("\n");
      expect(visible, file).not.toMatch(/[„"'>\s]anerkannt|Anerkannt[<"“\s]/);
    }
    const partner = read("../client/src/components/PartnerReport.tsx");
    expect(partner).toContain('<Tile label="Validiert" value={count(c.confirmed)} tone="good" onOpen={c.confirmed > 0 && c.delivered > 0 ? openValidated : undefined}');
    expect(partner).toContain('setContactsPreset({ status: "validated", at: Date.now() });');
    // die API bleibt, wie sie ist
    expect(read("./routers.ts")).toContain('eventType: z.enum([');
    expect(read("./statistics.ts")).toContain('genehmigt: "anerkannt"'); // Reklamation anerkannt
  });
  it("„… validiert“ anklicken – die Leads, die die Plattform zahlt (Dashboard, Tabelle, Kachel)", () => {
    expect(ORDER_PICK_FIGURES).toContain("validated");
    const routers = read("./routers.ts");
    expect(routers).toContain('if (input.figure === "validated") return validatedLeadItems(db, tenant, input);');
    expect(routers).toContain("const money = !hidesMoney(tenant); // Qualitätskontrolle sieht kein Geld");
    expect(routers).toContain('.filter((entry) => entry.status === "confirmed" && (!wanted || buyerGroupKey(entry.buyerName) === wanted || buyerGroupKey(entry.platform) === wanted)'); // v561: dazu je Zeile
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain('validated: "Validiert – diese Leads zahlt die Plattform"');
    expect(dashboard).toContain('return <span className="db-cash"><b>{money(cash.amount)}</b><small title={PPL_HINT}>PPL</small></span>;');
    expect(dashboard).toContain('onPick: () => openFigure({ rowKey: null, buyer: name, figure: "validated", context: name })');
  });
  it("Gestaltung: nur Farben der Bausteine", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 559 ─"));
    expect(block).toContain(".db .db-cash{"); expect(block).toContain(".pr-tile.is-open{");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
