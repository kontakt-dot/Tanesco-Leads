import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildApiErrorOverview, refusalSettled, type ApiEventRow, type ApiLeadRow } from "../shared/api-errors";
import { assembleReport, buildPartnerReport, supersededRefusals, type ReportDelivery } from "../shared/partner-report";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { computeDeliverySeries, computeHourlyDeliverySeries, computeOrderDistribution, type OrderDistributionEvent } from "./statistics";

/**
 * Version 508 → 509 – Frage vom 14.12., 15:35 (mit zwei Bildern: „API-Fehler“ zeigt einen offenen Lead, das Dashboard bei Aroundhome Wärmepumpe „Abgelehnt 2“):
 * „hier sitzt nur noch ein Fehler, es werden aber zwei angezeigt – wieso? korrigier das“.
 * Grund: Unter „API-Fehler“ verschwindet eine Absage, sobald sie als erledigt abgehakt ist oder der Lead nicht mehr offen ist (z. B. Kontakt gesperrt). Das Dashboard
 * zählte sie bis v508 weiter. Seit v509 zählt „Abgelehnt“ genau die offenen Absagen – im Dashboard, im Lead-Verlauf und auf den Karten unter „Plattformen“.
 * Alle Namen und Zahlen sind erfunden.
 */
const at = (hour: number, minute = 0) => new Date(Date.UTC(2026, 11, 14, hour, minute)); // 14.12.2026, Uhrzeit UTC
const iso = (hour: number, minute = 0) => at(hour, minute).toISOString();
const today = { from: at(0), until: at(23, 59) };
const event = (leadId: number, result: string, occurredAt: Date, values: Partial<OrderDistributionEvent> = {}): OrderDistributionEvent => ({
  leadId, orderId: 5, orderNumber: "B-5", orderName: "Around Home", buyerName: "Around Home GmbH", supplierName: "OnDialer", categoryId: 2, categoryName: "Wärmepumpe", categoryColor: null, chainName: null,
  result, unitPrice: result === "abgelehnt" ? 0 : 40, occurredAt, leadStatus: result === "abgelehnt" ? "vorab_abgelehnt" : "zugewiesen", dismissedAt: null, ...values,
});
const refusedOf = (totals: { rejected: number; duplicates: number }) => totals.rejected - totals.duplicates;

describe("v509 – „Abgelehnt“ im Dashboard zählt nur, was unter „API-Fehler“ noch offen ist", () => {
  it("Regel: abgehakt (nach der Absage) oder Lead nicht mehr offen → erledigt; danach wieder gescheitert → wieder offen", () => {
    expect(refusalSettled({ occurredAt: at(9), leadStatus: "vorab_abgelehnt", dismissedAt: null })).toBe(false);
    expect(refusalSettled({ occurredAt: at(9), leadStatus: "vorab_abgelehnt", dismissedAt: iso(10) })).toBe(true); // abgehakt
    expect(refusalSettled({ occurredAt: at(11), leadStatus: "vorab_abgelehnt", dismissedAt: iso(10) })).toBe(false); // nach dem Abhaken noch einmal abgelehnt
    expect(refusalSettled({ occurredAt: at(9), leadStatus: "deaktiviert" })).toBe(true); // Kontakt gesperrt
    expect(refusalSettled({ occurredAt: at(9), leadStatus: "zugewiesen" })).toBe(true);
    for (const status of ["neu", "genehmigt", "hängend", "reklamiert", "fehlerhaft", "dublette", "vorab_abgelehnt"]) expect(refusalSettled({ occurredAt: at(9), leadStatus: status })).toBe(false);
    expect(refusalSettled({ occurredAt: at(9) })).toBe(false); // ohne Angaben: wie bisher
    expect(refusalSettled({ occurredAt: at(9), leadStatus: null, dismissedAt: "null" })).toBe(false); // leerer Wert aus der Datenbank
  });

  it("der Fall vom 14.12.: zwei Absagen bei Aroundhome Wärmepumpe, eine davon abgehakt → „Abgelehnt“ 1, die Liste hinter der Zahl nennt genau den offenen Lead", () => {
    const events = [
      event(1, "abgelehnt", at(9)), event(1, "abgelehnt", at(13, 30)), // „gerade kein Platz“ – noch offen (morgen neu ausliefern)
      event(2, "abgelehnt", at(12, 10), { dismissedAt: iso(14, 5) }), // Eigentumswohnung – unter „API-Fehler“ als erledigt abgehakt
      event(3, "angenommen", at(10)),
    ];
    const { rows, totals } = computeOrderDistribution(events, today);
    expect(refusedOf(totals)).toBe(1); expect(totals.accepted).toBe(1);
    expect(rows[0]).toMatchObject({ pushed: 3, accepted: 1, rejected: 1 }); // gepusht waren alle drei
    const picked = computeOrderDistribution(events, { ...today, pick: { key: null, figure: "refused" } }).picked.map((pick) => pick.leadId);
    expect(picked).toEqual([1]);
    const pushed = computeOrderDistribution(events, { ...today, pick: { key: null, figure: "pushed" } }).picked.map((pick) => pick.leadId).sort();
    expect(pushed).toEqual([1, 2, 3]);
  });

  it("Kontakt gesperrt (Lead deaktiviert) zählt nicht mehr; Dubletten bleiben, auch abgehakt; nach dem Abhaken erneut abgelehnt zählt wieder", () => {
    const events = [
      event(1, "abgelehnt", at(9), { leadStatus: "deaktiviert" }),
      event(2, "abgelehnt", at(9), { skipReason: "Dublette bei Around Home GmbH", leadStatus: "dublette", dismissedAt: iso(10) }),
      event(3, "abgelehnt", at(9), { dismissedAt: iso(10) }), event(3, "abgelehnt", at(11), { dismissedAt: iso(10) }),
    ];
    const { totals } = computeOrderDistribution(events, today);
    expect(totals).toMatchObject({ rejected: 2, duplicates: 1 }); expect(refusedOf(totals)).toBe(1);
    expect(computeOrderDistribution(events, { ...today, pick: { key: null, figure: "refused" } }).picked.map((pick) => pick.leadId)).toEqual([3]);
  });

  it("dieselbe Zahl wie „API-Fehler“ – aus denselben Leads gerechnet", () => {
    const now = at(15, 35); const endpoint = { id: 10, url: "https://partner.aroundhome.example/api/leads", enabled: true, buyerName: "Around Home GmbH", categoryName: "Wärmepumpe", membershipId: 70 };
    const lead = (id: number, status: string, metadata: Record<string, unknown> = {}): ApiLeadRow => ({ id, publicId: `L${id}`, firstName: "Vor", lastName: `Nach${id}`, email: `lead${id}@example.de`, phone: "+4915112340071", postcode: "48249", city: "Dülmen", country: "DE", status, categoryId: 2, supplierName: "OnDialer", metadata, createdAt: at(8) });
    let id = 0; const refusal = (leadId: number, when: Date, body = '{"code":4,"error":"no partner due to response criteria"}'): ApiEventRow => ({ id: (id += 1), leadId, integrationId: null, endpointId: 10, eventType: "abgelehnt", responseStatus: 422, responseBody: body, externalReference: null, occurredAt: when });
    const leads = [
      lead(1, "vorab_abgelehnt"), // offen: „gerade kein Platz“
      lead(2, "vorab_abgelehnt", { apiErrorsDismissedAt: iso(14, 5) }), // abgehakt
      lead(3, "deaktiviert"), // Kontakt gesperrt
      lead(4, "zugewiesen"), // korrigiert und bei einem anderen Kunden angekommen
      lead(5, "vorab_abgelehnt", { apiErrorsDismissedAt: iso(11) }), // abgehakt, danach noch einmal abgelehnt
    ];
    const apiEvents = [refusal(1, at(13, 30), '{"code":4,"error":"no partner available"}'), refusal(2, at(12, 10)), refusal(3, at(12)), refusal(4, at(10)), refusal(5, at(10)), refusal(5, at(12, 30))];
    const overview = buildApiErrorOverview({ now, days: 30, leads, events: apiEvents, deliveries: [{ leadId: 4, buyerName: "Wärmekraft GmbH", result: "angenommen", occurredAt: at(11) }], notes: [], endpoints: [endpoint], integrations: [], categories: [{ id: 2, name: "Wärmepumpe" }] });
    const openIds = overview.problems.map((problem) => problem.leadId).sort();
    expect(openIds).toEqual([1, 5]);
    const meta = (row: ApiLeadRow) => (row.metadata as Record<string, unknown>).apiErrorsDismissedAt as string | undefined;
    const events: OrderDistributionEvent[] = [
      ...apiEvents.map((row) => { const owner = leads.find((item) => item.id === row.leadId)!; return event(owner.id, "abgelehnt", new Date(row.occurredAt), { leadStatus: owner.status, dismissedAt: meta(owner) ?? null }); }),
      event(4, "angenommen", at(11), { orderId: 8, orderNumber: "B-8", orderName: "Wärmekraft", buyerName: "Wärmekraft GmbH", leadStatus: "zugewiesen" }),
    ];
    const { totals } = computeOrderDistribution(events, today);
    expect(refusedOf(totals)).toBe(openIds.length);
    expect(computeOrderDistribution(events, { ...today, pick: { key: null, figure: "refused" } }).picked.map((pick) => pick.leadId).sort()).toEqual(openIds);
  });

  it("Lead-Verlauf und Stundenverlauf zählen genauso (gestrichelte Linie)", () => {
    const events = [event(1, "abgelehnt", at(9)), event(2, "abgelehnt", at(9), { dismissedAt: iso(10) }), event(3, "abgelehnt", at(9), { leadStatus: "deaktiviert" })];
    expect(computeHourlyDeliverySeries(events, at(0), undefined, at(23, 59)).reduce((sum, hour) => sum + hour.rejected, 0)).toBe(1);
    expect(computeDeliverySeries(events, at(0), at(23, 59), "day").reduce((sum, day) => sum + day.rejected, 0)).toBe(1);
    expect(computeOrderDistribution(events, today).totals.rejected).toBe(1);
  });

  it("Plattformen: die Karte zählt dieselben Absagen (abgehakt oder gesperrt zählt nicht, Dubletten schon)", () => {
    const rows = [
      { id: 1, leadId: 1, orderId: null, buyerName: "Around Home GmbH", categoryId: 2, result: "abgelehnt", occurredAt: at(13, 30), stopBuyerUserId: 7, leadStatus: "vorab_abgelehnt", dismissedAt: null },
      { id: 2, leadId: 2, orderId: null, buyerName: "Around Home GmbH", categoryId: 2, result: "abgelehnt", occurredAt: at(12, 10), stopBuyerUserId: 7, leadStatus: "vorab_abgelehnt", dismissedAt: iso(14, 5) },
      { id: 3, leadId: 3, orderId: null, buyerName: "Around Home GmbH", categoryId: 2, result: "abgelehnt", occurredAt: at(12), stopBuyerUserId: 7, leadStatus: "deaktiviert", dismissedAt: null },
      { id: 4, leadId: 4, orderId: null, buyerName: "Around Home GmbH", categoryId: 2, result: "abgelehnt", occurredAt: at(12), stopBuyerUserId: 7, skipReason: "Dublette bei Around Home GmbH", leadStatus: "dublette", dismissedAt: iso(14, 5) },
      { id: 5, leadId: 5, orderId: null, buyerName: "Around Home GmbH", categoryId: 2, result: "angenommen", occurredAt: at(10), stopBuyerUserId: 7, leadStatus: "zugewiesen", dismissedAt: null },
    ];
    const report = assembleReport({ accounts: [{ id: 1, provider: "aroundhome", label: null, buyerUserId: 7, hasAccess: true, lastSyncAt: null, lastSyncNote: null }], endpoints: [], events: [], buyers: [{ userId: 7, membershipId: 70, name: "Around Home GmbH" }], rows });
    expect(report.deliveries.filter((row) => row.settled).map((row) => row.leadId)).toEqual([2, 3]); // die Dublette bleibt eine Dublette
    const card = buildPartnerReport({ accounts: report.accounts, deliveries: report.deliveries, transactions: [], filter: { from: at(0), until: at(23, 59), basis: "delivery" }, today: "2026-12-14" }).find((item) => item.account.id === 1)!;
    expect(card.counts).toMatchObject({ rejected: 2, duplicates: 1, accepted: 1 }); // abgelehnt ohne Dubletten: 1 – wie im Dashboard
    const plain = (leadId: number, values: Partial<ReportDelivery> = {}): ReportDelivery => ({ accountId: 1, leadId, buyerName: "Around Home GmbH", categoryId: 2, deliveredAt: at(9), result: "rejected", ...values });
    const deliveries = [plain(1), plain(2, { settled: true }), plain(3, { duplicate: true, settled: true })];
    const skip = supersededRefusals(deliveries, () => true);
    expect(deliveries.filter((row) => !skip.has(row)).map((row) => row.leadId)).toEqual([1, 3]);
  });

  it("Server: Dashboard und Plattformen laden Status und „erledigt am“ des Leads", () => {
    const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8"); const partner = readFileSync(new URL("./partner-report.ts", import.meta.url), "utf8");
    for (const source of [routers, partner]) { expect(source).toContain("leadStatus: leads.status, dismissedAt: sql<string | null>`JSON_UNQUOTE(JSON_EXTRACT(${leads.metadata}, '$.apiErrorsDismissedAt'))`"); }
    const dashboard = readFileSync(new URL("../client/src/components/LiveDashboard.tsx", import.meta.url), "utf8");
    expect(dashboard).toContain("die Zahl zeigt also genau die Absagen, die unter „API-Fehler“ noch offen sind");
  });

  it("Hilfe", () => {
    expect(HELP_TOPICS.some((topic) => topic.id === "abgelehnt-wie-api-fehler-509")).toBe(true);
    expect(helpAnswer("Im Dashboard stehen bei Abgelehnt zwei, unter API-Fehler sitzt aber nur noch ein Fehler – wieso?")).toContain("„Abgelehnt“ im Dashboard (seit Version 509");
    expect(helpAnswer("Zählt ein abgehakter Lead noch bei Abgelehnt?")).toContain("seit Version 509");
    expect(helpAnswer("Warum geht Abgelehnt im Dashboard runter, wenn ich korrigiere und ausliefere?")).toContain("„Abgelehnt“ nach der Korrektur (seit Version 506"); // die Antwort von v506 bleibt
  });
});
