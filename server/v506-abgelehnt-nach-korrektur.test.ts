import { describe, expect, it } from "vitest";
import { buildPartnerReport, supersededRefusals, type ReportDelivery } from "../shared/partner-report";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { computeDeliverySeries, computeHourlyDeliverySeries, computeOrderDistribution, deliveredAfterRefusal, lastShippedByLead, type OrderDistributionEvent } from "./statistics";

/**
 * Version 505 → 506 – Wunsch vom 14.12., 11:28: „ich will, dass dann bei Abgelehnt im Dashboard die Zahl runtergeht, wenn wir das korrigieren und ausliefern“.
 * Eine Absage (keine Dublette) zählt nicht mehr bei „Abgelehnt“, wenn derselbe Lead danach doch noch ausgeliefert wurde – auch bei einem anderen Kunden
 * und auch nach dem gewählten Zeitraum. Alle Namen und Zahlen sind erfunden.
 */
const at = (hour: number, minute = 0) => new Date(Date.UTC(2026, 11, 14, hour, minute)); // 14.12.2026, Uhrzeit UTC
const yesterday = (hour: number) => new Date(Date.UTC(2026, 11, 13, hour, 0));
const event = (leadId: number, result: string, occurredAt: Date, values: Partial<OrderDistributionEvent> = {}): OrderDistributionEvent => ({
  leadId, orderId: 5, orderNumber: "B-5", orderName: "Wärmepumpe Nord", buyerName: "Aroundhome", supplierName: "OnDialer", categoryId: 2, categoryName: "Wärmepumpe", categoryColor: null, chainName: null,
  result, unitPrice: result === "abgelehnt" ? 0 : 40, occurredAt, ...values,
});
const today = { from: at(0), until: at(23, 59) };

describe("v506 – „Abgelehnt“ geht runter, wenn der Lead nach der Korrektur doch noch rausging", () => {
  it("Hilfen: letzte Auslieferung je Lead, und ob sie nach der Absage kam", () => {
    const shipped = lastShippedByLead([event(1, "abgelehnt", at(9)), event(1, "angenommen", at(11)), event(2, "angeboten", at(8)), event(3, "übersprungen", at(10))]);
    expect(Array.from(shipped.entries())).toEqual([[1, at(11).getTime()], [2, at(8).getTime()]]);
    expect(deliveredAfterRefusal(shipped, { leadId: 1, occurredAt: at(9) })).toBe(true);
    expect(deliveredAfterRefusal(shipped, { leadId: 2, occurredAt: at(9) })).toBe(false); // ausgeliefert VOR der Absage – die Absage zählt
    expect(deliveredAfterRefusal(shipped, { leadId: 3, occurredAt: at(9) })).toBe(false);
  });

  it("an denselben Kunden: abgelehnt, korrigiert, angenommen → nur noch „Ausgeliefert“ (wie bisher); an einen anderen Kunden: jetzt auch", () => {
    const events = [
      event(1, "abgelehnt", at(9)), event(1, "angenommen", at(11)), // derselbe Kunde
      event(2, "abgelehnt", at(9)), event(2, "angenommen", at(12), { orderId: 8, orderNumber: "B-8", orderName: "Wärmepumpe Süd", buyerName: "Wärmekraft GmbH" }), // korrigiert, an einen anderen Kunden
      event(3, "abgelehnt", at(10)), // noch offen
    ];
    const { rows, totals } = computeOrderDistribution(events, today);
    expect(totals).toMatchObject({ accepted: 2, rejected: 1, duplicates: 0 });
    const north = rows.find((row) => row.orderNumber === "B-5")!;
    expect(north).toMatchObject({ accepted: 1, rejected: 1, pushed: 3 }); // Lead 2 ging an Aroundhome – gepusht war er, abgelehnt zählt er nicht mehr
    const refused = computeOrderDistribution(events, { ...today, pick: { key: null, figure: "refused" } }).picked.map((pick) => pick.leadId);
    expect(refused).toEqual([3]); // dieselben Leads wie beim Klick auf „Abgelehnt“ (→ API-Fehler)
  });

  it("auch nach dem Zeitraum: gestern abgelehnt, heute korrigiert und ausgeliefert → „Gestern“ zeigt ihn nicht mehr bei „Abgelehnt“", () => {
    const events = [event(1, "abgelehnt", yesterday(15)), event(1, "angenommen", at(10)), event(2, "abgelehnt", yesterday(16))];
    const { totals } = computeOrderDistribution(events, { from: yesterday(0), until: new Date(at(0).getTime() - 1) });
    expect(totals).toMatchObject({ accepted: 0, rejected: 1 }); // nur Lead 2
  });

  it("Dubletten bleiben – der Käufer kannte den Kontakt, daran ändert eine spätere Auslieferung nichts; eine Auslieferung vor der Absage ändert nichts", () => {
    const events = [
      event(1, "abgelehnt", at(9), { skipReason: "Dublette bei Aroundhome" }), event(1, "angenommen", at(11), { orderId: 8, orderNumber: "B-8", buyerName: "Wärmekraft GmbH" }),
      event(2, "angenommen", at(8), { orderId: 8, orderNumber: "B-8", buyerName: "Wärmekraft GmbH" }), event(2, "abgelehnt", at(9)),
    ];
    const { totals } = computeOrderDistribution(events, today);
    expect(totals).toMatchObject({ accepted: 2, rejected: 2, duplicates: 1 });
  });

  it("Lead-Verlauf und Stundenverlauf zählen genauso (die gestrichelte Linie „vorab abgelehnt“)", () => {
    const events = [
      { ...event(1, "abgelehnt", at(9)) }, { ...event(1, "angenommen", at(12), { orderId: 8, orderNumber: "B-8", buyerName: "Wärmekraft GmbH" }) },
      { ...event(2, "abgelehnt", at(9)) }, { ...event(3, "abgelehnt", at(9), { skipReason: "Dublette bei Aroundhome" }) }, { ...event(3, "angenommen", at(12), { orderId: 8, buyerName: "Wärmekraft GmbH" }) },
    ];
    const hours = computeHourlyDeliverySeries(events, at(0), undefined, at(23, 59));
    expect(hours.reduce((sum, hour) => sum + hour.rejected, 0)).toBe(2); expect(hours.reduce((sum, hour) => sum + hour.duplicates, 0)).toBe(1);
    expect(hours.reduce((sum, hour) => sum + hour.delivered, 0)).toBe(2);
    const days = computeDeliverySeries(events, at(0), at(23, 59), "day");
    expect(days.reduce((sum, day) => sum + day.rejected, 0)).toBe(2);
    const { totals } = computeOrderDistribution(events, today);
    expect(totals.rejected).toBe(2); expect(totals.duplicates).toBe(1); // dieselben Zahlen wie in der Tabelle
  });

  it("Plattformen zählen genauso (eine Regel mit dem Dashboard)", () => {
    const row = (leadId: number, result: ReportDelivery["result"], when: Date, values: Partial<ReportDelivery> = {}): ReportDelivery => ({ accountId: 1, leadId, buyerName: "Aroundhome", categoryId: 2, deliveredAt: when, result, ...values });
    const deliveries = [row(1, "rejected", at(9)), row(1, "accepted", at(11), { accountId: 2, buyerName: "Wärmekraft GmbH" }), row(2, "rejected", at(9)), row(3, "rejected", at(9), { duplicate: true }), row(3, "accepted", at(12), { accountId: 2, buyerName: "Wärmekraft GmbH" })];
    const skip = supersededRefusals(deliveries, (item) => item.accountId === 1);
    expect(deliveries.filter((item) => item.result === "rejected" && !skip.has(item)).map((item) => item.leadId)).toEqual([2, 3]);
    expect(typeof buildPartnerReport).toBe("function");
  });

  it("Hilfe", () => {
    expect(HELP_TOPICS.some((topic) => topic.id === "abgelehnt-nach-korrektur-506")).toBe(true);
    const answer = helpAnswer("Warum geht Abgelehnt im Dashboard runter, wenn ich korrigiere und ausliefere?");
    expect(answer).toContain("„Abgelehnt“ nach der Korrektur (seit Version 506");
  });
});
