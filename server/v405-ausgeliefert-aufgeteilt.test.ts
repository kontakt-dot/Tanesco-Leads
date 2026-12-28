import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeDeliveryFigures, computeRevenueSplit, type RevenueDeliveryEvent } from "./statistics";

/**
 * Version 405 – Dashboard: Die Kachel „Ausgelieferte Leads“ zeigt, wie viele an Firmenkunden und wie viele an Plattformen gingen
 * (Wunsch 30.11.: „ausgelieferte Leads auch aufzählen – welche gingen an Firmenkunden und welche an Plattformen“). Dieselbe Zählung wie die
 * Kachel: jeder Lead je Seite einmal, nach dem Zeitpunkt der Auslieferung, ohne abgelehnte und übersprungene Versuche. Ging ein Lead an
 * beide, steht er auf beiden Seiten (bothLeads). Alle Namen sind erfunden.
 */
const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 10, day, hour));
const range = { from: at(1, 0), until: at(30, 23) };
const none = { confirmed: 0, confirmedLeads: 0, open: 0, openLeads: 0, byPlatform: [], buyerUserIds: [7], buyerNames: ["Plattform Nord GmbH"] };
const row = (leadId: number, result: string, day: number, buyerName: string, buyerUserId: number | null, categoryId = 1): RevenueDeliveryEvent => ({ leadId, result, unitPrice: 40, occurredAt: at(day), categoryId, supplierId: null, buyerName, buyerUserId });

describe("Version 405 – „Ausgelieferte Leads“: an Firmenkunden und an Plattformen", () => {
  const rows = [
    row(1, "angenommen", 3, "Firma Alpha", 3), row(2, "angenommen", 4, "Firma Alpha", 3), row(3, "reklamiert", 5, "Firma Beta", 4), // Firmenkunden – auch reklamierte waren ausgeliefert
    row(4, "angenommen", 6, "Plattform Süd", 7), row(5, "angeboten", 7, "Plattform Süd", 7), row(6, "angenommen", 8, " plattform nord gmbh ", null), // Plattformen: am Käufer-Konto oder am Namen
    row(7, "angenommen", 9, "Firma Alpha", 3), row(7, "angenommen", 9, "Plattform Süd", 7), // ein Lead an beide
    row(8, "abgelehnt", 10, "Firma Alpha", 3), row(9, "übersprungen", 10, "Plattform Süd", 7), // nicht ausgeliefert
    row(10, "angenommen", 2, "Firma Alpha", 3, 2), row(11, "angenommen", 31, "Plattform Süd", 7), // andere Sparte bzw. außerhalb des Zeitraums (31. = 1.12.)
  ];

  it("zählt jeden Lead je Seite einmal – die Plattform-Käufer mit ihrer Zahl, die meisten zuerst; „an beide“ extra", () => {
    const split = computeRevenueSplit(rows, none, range);
    expect(split).toMatchObject({ companyLeads: 5, platformDelivered: 4, bothLeads: 1 });
    expect(split.platformByBuyer.map((item) => ({ name: item.name, leads: item.leads }))).toEqual([{ name: "Plattform Süd", leads: 3 }, { name: "plattform nord gmbh", leads: 1 }]); // v481: dazu je Kunde seine Sparten (byCategory)
    expect(split.byCompany.map((item) => [item.name, item.leads])).toEqual([["Firma Alpha", 4], ["Firma Beta", 1]]);
    // Firmenkunden + Plattformen − an beide = die Zahl der Kachel
    expect(split.companyLeads + split.platformDelivered - split.bothLeads).toBe(computeDeliveryFigures(rows, [], range).delivered);
  });

  it("mit Kategorien: nur Leads dieser Kategorien – die Summe passt weiter zur Kachel", () => {
    const filter = { ...range, categoryIds: [2] };
    const split = computeRevenueSplit(rows, none, filter);
    expect(split).toMatchObject({ companyLeads: 1, platformDelivered: 0, bothLeads: 0, platformByBuyer: [] });
    expect(split.companyLeads + split.platformDelivered - split.bothLeads).toBe(computeDeliveryFigures(rows, [], filter).delivered);
  });

  it("die Kachel: zwei Hälften mit Zahl und stärkstem Käufer, Anteil als Balken, Erklärung per ⓘ – nur wenn etwas ausgeliefert wurde", () => {
    const dashboard = readFileSync(new URL("../client/src/components/LiveDashboard.tsx", import.meta.url), "utf8");
    expect(dashboard).toContain("const shippedTo = split && delivered ? { firms: split.companyLeads, platforms: split.platformDelivered, both: split.bothLeads ?? 0,");
    expect(dashboard).toContain('<span className="db-split-label"><Building2 aria-hidden="true" />an Firmenkunden</span>'); expect(dashboard).toContain('<span className="db-split-label"><Handshake aria-hidden="true" />an Plattformen</span>');
    expect(dashboard).toContain('label="Ausgelieferte Leads" hint={REVENUE_HINTS.delivered} foot={<>{trend}{deliveredSplit}</>}'); // v570: davor der Verlauf // seit v408 ohne die Sparten-Liste für alle – die stehen je Seite
    expect(dashboard).toContain("gingen an beide – sie stehen auf beiden Seiten.");
    const css = readFileSync(new URL("../client/src/bausteine.css", import.meta.url), "utf8"); const block = css.slice(css.indexOf("Version 405"));
    expect(block).toContain(".db-split-bar i.is-firms{background:var(--lt-accent)}"); expect(block).not.toMatch(/pink|rosa|#ec4899|#f9a8d4/i);
  });
});
