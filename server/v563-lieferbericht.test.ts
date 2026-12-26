import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { DELIVERY_REPORT_MENU_NOTE, buildDeliveryReport, deliveryReportTitle, reportArea, reportCsvCells, reportDuration, reportResult, type DeliveryReportLead } from "../shared/delivery-report";

/**
 * Version 563 – Lieferbericht zum Herunterladen. Wunsch vom 26.12., 16:05: „Lieferbericht download – Excel/CSV, Kunde, Leads, wann, Gebiete, Geld, KPIs, Kategorie,
 * Auslieferzeit“; 16:08: „Nimm das • A – Angekommen …“; 16:09: „Rest passt, let's go“. Alle Namen und Zahlen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const lead = (patch: Partial<DeliveryReportLead>): DeliveryReportLead => ({ leadId: 1, publicId: "AB12CD34", name: "Ina Beispiel", postcode: "60311", city: "Frankfurt am Main", categoryName: "Photovoltaik", supplierName: "Beispiel Ads", buyerName: "Sonnen Muster GmbH", orderName: "PV Muster", orderNumber: "ORD-MUSTER1", deliveredAt: "2026-12-22T10:30:00Z", createdAt: "2026-12-22T08:15:00Z", unitPrice: 40, claimed: false, cancelled: false, platform: false, money: null, ...patch });

describe("Version 563 – Lieferbericht", () => {
  it("Teile: Auslieferzeit, PLZ-Bereich, Ergebnis, Titel und Dateiname", () => {
    expect(reportDuration(45 * 60_000)).toBe("45 Min."); expect(reportDuration(135 * 60_000)).toBe("2 Std. 15 Min."); expect(reportDuration(120 * 60_000)).toBe("2 Std.");
    expect(reportDuration(26 * 3_600_000)).toBe("1 Tag 2 Std."); expect(reportDuration(76 * 3_600_000)).toBe("3 Tage 4 Std."); expect(reportDuration(-5)).toBe(""); expect(reportDuration(null)).toBe("");
    expect(reportArea("60311")).toBe("60…"); expect(reportArea("8001")).toBe("80…"); expect(reportArea(null)).toBe("ohne PLZ");
    expect(reportResult(lead({}))).toBe("angekommen"); expect(reportResult(lead({ claimed: true }))).toBe("reklamiert"); expect(reportResult(lead({ cancelled: true, platform: true }))).toBe("storniert");
    expect(reportResult(lead({ platform: true, money: { status: "confirmed", commission: 61.5 } }))).toBe("validiert"); expect(reportResult(lead({ platform: true, money: { status: "open", commission: 50 } }))).toBe("offen (noch nicht validiert)");
    expect(reportResult(lead({ platform: true }))).toBe("angekommen – noch keine Rückmeldung");
    expect(deliveryReportTitle("2026-11-30T23:00:00Z", "2026-12-26T22:59:59Z")).toEqual({ title: "Lieferbericht 01.12.2026 – 26.12.2026", fileName: "Lieferbericht 2026-12-01 bis 2026-12-26" });
    expect(deliveryReportTitle(new Date(0), "2026-12-26T12:00:00Z").title).toBe("Lieferbericht bis 26.12.2026"); // „Gesamt“: kein 01.01.1970
    expect(deliveryReportTitle(null, null)).toEqual({ title: "Lieferbericht gesamt", fileName: "Lieferbericht gesamt" });
  });

  it("nur angekommene Leads; je Kunde die Kennzahlen, „Gesamt“ = PPL + validiert (auch Plattform ohne Zeile); Leads mit Preis, Ergebnis und Auslieferzeit", () => {
    const firm = "Sonnen Muster GmbH"; const platform = "Beispiel Fox";
    const report = buildDeliveryReport({
      from: "2026-11-30T23:00:00Z", until: "2026-12-26T22:59:59Z",
      leads: [
        lead({ leadId: 1 }), lead({ leadId: 2, publicId: "AB12CD35", name: "Ole Muster", postcode: "63065", city: "Offenbach", deliveredAt: "2026-12-23T09:00:00Z", createdAt: "2026-12-23T08:00:00Z", unitPrice: 45, claimed: true }),
        lead({ leadId: 3, publicId: "AB12CD36", name: "Eva Probe", buyerName: platform, platform: true, unitPrice: 20, money: { status: "confirmed", commission: 61.5 }, deliveredAt: "2026-12-24T12:00:00Z", createdAt: "2026-12-24T11:00:00Z", orderName: null, orderNumber: null, categoryName: "Wärmepumpe", postcode: "60329" }),
        lead({ leadId: 4, publicId: "AB12CD37", name: "Max Test", buyerName: platform, platform: true, unitPrice: 20, money: null, deliveredAt: "2026-12-21T12:00:00Z", createdAt: "2026-12-21T11:30:00Z" }),
      ],
      customers: [
        { buyerName: firm, platform: false, accepted: 2, duplicates: 1, refused: 1, cancelled: 0, revenue: 40 },
        { buyerName: platform, platform: true, accepted: 2, duplicates: 0, refused: 0, cancelled: 0, revenue: 40 },
      ],
      platformMoney: [{ name: platform, confirmed: 61.5, confirmedLeads: 1 }, { name: "Plattform ohne Zeile", confirmed: 30, confirmedLeads: 1 }],
    });
    expect(report.title).toBe("Lieferbericht 01.12.2026 – 26.12.2026"); expect(report.shown).toBe(4); expect(report.notes).toEqual([]);
    expect(report.overview.columns.map((column) => column.label)).toEqual(["Kunde", "Art", "Leads angekommen", "Kategorien", "Gebiete (PLZ-Bereiche)", "Dubletten", "Abgelehnt", "Annahmequote", "Dublettenquote", "Storno", "Stornoquote", "Reklamiert", "Validiert", "Umsatz (€)", "Ø je Lead (€)", "Ø Auslieferzeit", "Erste Lieferung", "Letzte Lieferung"]);
    const [platformRow, firmRow, extraRow, totalRow] = report.overview.rows; // gleich viele Leads: nach dem Namen
    expect(firmRow).toEqual([firm, "Firmenkunde (PPL)", 2, "Photovoltaik 2", "60… 1 · 63… 1", 1, 1, 0.5, 0.25, 0, 0, 1, null, 40, 20, "1 Std. 38 Min.", "22.12.2026, 11:30", "23.12.2026, 10:00"]);
    expect(platformRow).toEqual([platform, "Plattform (validiert)", 2, "Photovoltaik 1 · Wärmepumpe 1", "60… 2", 0, 0, 1, 0, 0, 0, 0, 1, 61.5, 61.5, "45 Min.", "21.12.2026, 13:00", "24.12.2026, 13:00"]);
    expect(extraRow.slice(0, 3)).toEqual(["Plattform ohne Zeile", "Plattform (validiert)", 0]); expect(extraRow[13]).toBe(30);
    expect(totalRow.slice(0, 3)).toEqual(["Gesamt", "3 Kunden", 4]); expect(totalRow[13]).toBe(131.5); // 40 PPL + 61,50 + 30 validiert = Gesamtumsatz im Dashboard
    expect(report.leads.columns.map((column) => column.label)).toEqual(["Geliefert am", "Lead-Nummer", "Name", "Kunde", "Art", "Auslieferung", "Kategorie", "Lieferant", "PLZ", "Ort", "Gebiet", "Preis (€)", "Ergebnis", "Auslieferzeit", "Lead angelegt"]);
    expect(report.leads.rows.map((row) => [row[1], row[11], row[12]])).toEqual([["AB12CD36", 61.5, "validiert"], ["AB12CD35", 45, "reklamiert"], ["AB12CD34", 40, "angekommen"], ["AB12CD37", null, "angekommen – noch keine Rückmeldung"]]); // neueste zuerst
    expect(report.leads.rows[0][5]).toBe("Manuell ausgeliefert"); expect(report.leads.rows[2][5]).toBe("PV Muster (ORD-MUSTER1)"); expect(report.leads.rows[2][13]).toBe("2 Std. 15 Min.");
    // nie: Telefon, E-Mail, Straße, Agent, Aufnahme, Opt-in, Gespräch
    const everything = JSON.stringify(report).toLowerCase();
    for (const word of ["telefon", "e-mail", "straße", "agent", "aufnahme", "opt-in", "gespräch"]) expect(everything, word).not.toContain(word);
  });

  it("ohne Geld (Qualitätskontrolle): keine Beträge; gekappt: Hinweis; CSV deutsch geschrieben", () => {
    const report = buildDeliveryReport({ leads: [lead({})], customers: [{ buyerName: "Sonnen Muster GmbH", platform: false, accepted: 1, duplicates: 0, refused: 0, cancelled: 0, revenue: 40 }], platformMoney: [], hidesMoney: true, total: 25000 });
    expect(report.overview.columns.some((column) => column.kind === "money")).toBe(false); expect(report.leads.columns.some((column) => column.kind === "money")).toBe(false);
    expect(report.notes).toEqual(["Im Bericht stehen die neuesten 1 von 25.000 Leads – für alle bitte einen kürzeren Zeitraum wählen."]);
    const csv = reportCsvCells(buildDeliveryReport({ leads: [lead({ unitPrice: 1234.5 })], customers: [{ buyerName: "Sonnen Muster GmbH", platform: false, accepted: 1, duplicates: 1, refused: 0, cancelled: 0, revenue: 1234.5 }], platformMoney: [] }).overview);
    expect(csv.rows[0].slice(7, 9)).toEqual(["50 %", "50 %"]); expect(csv.rows[0][13]).toBe("1234,50");
  });

  it("Server: Abfrage „deliveryReport“ nur intern, dieselbe Zählung wie die Tabelle, vom Lead nur Nummer, Name, PLZ, Ort; Knopf im Dashboard; Vorschau wie am Server", () => {
    const routers = read("./routers.ts");
    expect(routers.slice(routers.indexOf("const INTERNAL_QUERIES = new Set(["), routers.indexOf("const INTERNAL_QUERIES = new Set([") + 400)).toContain('"deliveryReport" /* v563: Lieferbericht */');
    expect(routers).toContain("if (partnerScopeOf(tenant)) throw new TRPCError({ code: \"FORBIDDEN\", message: DELIVERY_REPORT_INTERNAL });");
    const helper = routers.slice(routers.indexOf("async function deliveryReportFor("), routers.indexOf("async function deliveryReportFor(") + 6000);
    expect(helper).toContain('computeOrderDistribution(events, { ...options, pick: { key: null, figure: "accepted" } }).picked');
    expect(helper).toContain("db.select({ id: leads.id, publicId: leads.publicId, firstName: leads.firstName, lastName: leads.lastName, company: leads.company, postcode: leads.postcode, city: leads.city, createdAt: leads.createdAt })");
    for (const field of ["leads.email", "leads.phone", "leads.metadata"]) expect(helper, field).not.toContain(field);
    expect(read("../client/src/components/LiveDashboard.tsx")).toContain("<DeliveryReportButton input={range.valid ? { from: range.from, until: range.until, categoryIds: scopeIds, customers: customerInput, suppliers: supplierInput } : null} />");
    expect(read("../client/src/components/DeliveryReportButton.tsx")).toContain("if (format === \"xlsx\") await downloadXlsxBook([report.overview, report.leads], report.fileName);");
    expect(read("../client/src/demo/delivery-report.ts")).toContain('env.procedures["leadops.deliveryReport"] = async');
    expect(DELIVERY_REPORT_MENU_NOTE).toContain("Ohne Telefon, E-Mail, Straße");
    for (const question of ["Wie lade ich einen Lieferbericht herunter?", "Kann ich die ausgelieferten Leads als Excel herunterladen?", "Lieferbericht als CSV"]) expect(helpAnswer(question), question).toContain("Seit Version 563");
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("/* ─────────────────────────── Version 563 ─────────────────────────── */"));
    expect(block).toContain(".db-orders-actions{"); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
