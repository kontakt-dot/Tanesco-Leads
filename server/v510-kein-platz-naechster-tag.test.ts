import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildApiErrorOverview, refusalSettled, type ApiLeadRow } from "../shared/api-errors";
import { capacityPlanOf, capacityRetryNote, retryInfoOf } from "../shared/delivery-retry";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { nextDayWorkStart, nextWorkStart, readWorkHours } from "../shared/work-hours";

/**
 * Version 509 → 510 – Wunsch vom 14.12., 15:56 (zur Frage „versucht die Software es später nochmal von alleine?“ bei einem Lead mit „gerade kein Platz“):
 * „immer an den selben Kunden nochmal versuchen“. Bis v509 gab es den neuen Versuch nur, wenn das Nein außerhalb der Arbeitszeit des Kunden kam.
 * Seit v510 auch nach einem Nein am Tag – am nächsten Arbeitstag zu Beginn der Arbeitszeit, bei derselben Auslieferung, einmal. Alle Namen sind erfunden.
 */
const berlin = (iso: string) => new Date(iso);
const standard = readWorkHours(null); // Mo–Fr 08:00–18:00
const stampOf = (date: Date) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date);

describe("v510 – „gerade kein Platz“ am Tag: am nächsten Arbeitstag noch einmal beim selben Kunden", () => {
  it("nächster Arbeitstag zur Anfangszeit – auch wenn es gerade Arbeitszeit ist", () => {
    expect(stampOf(nextDayWorkStart(berlin("2026-12-14T12:52:00Z"), standard))).toBe("Di., 15.12., 08:00"); // Montag 13:52 → Dienstag 08:00
    expect(nextWorkStart(berlin("2026-12-14T12:52:00Z"), standard).toISOString()).toBe("2026-12-14T12:52:00.000Z"); // zum Vergleich: in der Arbeitszeit „jetzt“
    expect(stampOf(nextDayWorkStart(berlin("2026-12-11T14:00:00Z"), standard))).toBe("Mo., 14.12., 08:00"); // Freitag 15:00 → Montag
    expect(stampOf(nextDayWorkStart(berlin("2026-12-14T06:30:00Z"), standard))).toBe("Di., 15.12., 08:00"); // Montag 07:30 (vor Beginn) → trotzdem der nächste Tag
    const custom = readWorkHours({ workDays: ["Montag", "Mittwoch"], workFrom: "09:30", workTo: "16:00" });
    expect(stampOf(nextDayWorkStart(berlin("2026-12-14T10:00:00Z"), custom))).toBe("Mi., 16.12., 09:30");
    expect(stampOf(nextDayWorkStart(berlin("2026-12-14T22:59:30Z"), standard))).toBe("Di., 15.12., 08:00"); // kurz vor Mitternacht
  });

  it("Vermerk und Anzeige: Absage am Tag nennt den Kunden und „einmal“; die alte Meldung für die Nacht bleibt", () => {
    const day = { kind: "platz" as const, orderId: 7, at: "2026-12-15T07:00:00.000Z", refusedAt: "2026-12-14T12:52:00.000Z", buyerName: "Beispielkäufer GmbH", hours: "Mo–Fr 08:00–18:00", done: null, daytime: true };
    expect(capacityRetryNote(day)).toBe("Beispielkäufer GmbH hatte gerade keinen Platz. Die Software versucht es Di, 15.12., 08:00 Uhr noch einmal bei Beispielkäufer GmbH – einmal, zu Beginn seiner Arbeitszeit (Mo–Fr 08:00–18:00).");
    expect(capacityRetryNote({ ...day, daytime: undefined })).toBe("Beispielkäufer GmbH hatte gerade keinen Platz – außerhalb seiner Arbeitszeit (Mo–Fr 08:00–18:00). Die Software versucht es Di, 15.12., 08:00 Uhr noch einmal, einmal.");
    expect(retryInfoOf({ assignedOrderId: 7, deliveryRetry: day }, "vorab_abgelehnt")).toEqual({ kind: "platz", short: "neuer Versuch Di, 15.12., 08:00", long: capacityRetryNote(day) });
    expect(capacityPlanOf({ deliveryRetry: { ...day, done: "2026-12-15T07:01:00.000Z" } })).toMatchObject({ orderId: 7, done: "2026-12-15T07:01:00.000Z", daytime: true });
    expect(capacityPlanOf({})).toBeNull();
  });

  it("Auslieferung: Plan auch in der Arbeitszeit; keine Kette von Versuchen; der Zeitplaner bleibt bei derselben Auslieferung", () => {
    const pipeline = readFileSync(new URL("./lead-pipeline.ts", import.meta.url), "utf8"); const scheduler = readFileSync(new URL("./delivery-scheduler.ts", import.meta.url), "utf8");
    expect(pipeline).not.toContain("if (insideWorkHours(now, hours)) return;");
    expect(pipeline).toContain("const daytime = insideWorkHours(now, hours);");
    expect(pipeline).toContain("(daytime ? nextDayWorkStart(now, hours) : nextWorkStart(now, hours))");
    expect(pipeline).toContain("if (previous && previous.orderId === capacity.orderId && previous.done && now.getTime() - new Date(previous.done).getTime() < 30 * 60_000) return;");
    expect(scheduler).toContain("const result = await deliverLeadNow(db, { tenantId, actorUserId: null, lead: freshLead, preferOrderId: orderId, now, settings });");
  });

  it("Vorschau: „erledigt“ gilt auch, wenn der Zeitpunkt als Datum vorliegt (nach dem Neuladen)", () => {
    expect(refusalSettled({ occurredAt: "2026-12-14T12:00:00.000Z", leadStatus: "vorab_abgelehnt", dismissedAt: new Date("2026-12-14T13:00:00.000Z") })).toBe(true);
    const now = new Date("2026-12-14T15:00:00.000Z");
    const lead = (id: number, dismissed: unknown): ApiLeadRow => ({ id, publicId: `L${id}`, firstName: "Vor", lastName: `Nach${id}`, email: `lead${id}@example.de`, phone: "+4915112340071", postcode: "48249", city: "Dülmen", country: "DE", status: "vorab_abgelehnt", categoryId: 2, supplierName: "OnDialer", metadata: dismissed ? { apiErrorsDismissedAt: dismissed } : {}, createdAt: new Date("2026-12-14T08:00:00.000Z") });
    const event = (id: number, leadId: number) => ({ id, leadId, integrationId: null, endpointId: 10, eventType: "abgelehnt", responseStatus: 422, responseBody: '{"code":4,"error":"no partner available"}', externalReference: null, occurredAt: new Date("2026-12-14T12:00:00.000Z") });
    const overview = buildApiErrorOverview({ now, days: 30, leads: [lead(1, null), lead(2, new Date("2026-12-14T13:00:00.000Z")), lead(3, "2026-12-14T13:00:00.000Z")], events: [event(1, 1), event(2, 2), event(3, 3)], deliveries: [], notes: [], endpoints: [{ id: 10, url: "https://partner.example/api", enabled: true, buyerName: "Beispielkäufer GmbH", categoryName: "Wärmepumpe", membershipId: 70 }], integrations: [], categories: [{ id: 2, name: "Wärmepumpe" }] });
    expect(overview.problems.map((problem) => problem.leadId)).toEqual([1]);
  });

  it("Hilfe", () => {
    expect(HELP_TOPICS.find((topic) => topic.id === "neuer-versuch")?.answer).toContain("seit Version 510");
    expect(helpAnswer("Versucht die Software es später nochmal von alleine, wenn der Käufer gerade keinen Platz hat?")).toContain("immer an denselben Kunden");
  });
});
