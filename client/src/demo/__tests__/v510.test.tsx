import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 510 – Vorschau: Nach dem Neuladen liest die Vorschau gespeicherte Zeitpunkte als Datum ein. „Erledigt“ (API-Fehler) und „Abgelehnt“ im Dashboard
 * (v509) müssen das Datum genauso verstehen wie den Text – sonst zählte ein abgehakter Lead nach dem Neuladen wieder mit. Alle Werte sind erfunden.
 */
type Row = Record<string, any>;
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const all = { from: new Date(0), until: new Date() };
const refusedOf = (totals: Row) => totals.rejected - totals.duplicates;

describe("Version 510 – „erledigt“ gilt in der Vorschau auch nach dem Neuladen", () => {
  beforeEach(() => { resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); resetStore(); });

  it("ein abgehakter Lead (Zeitpunkt als Datum) zählt nicht bei „Abgelehnt“ und steht nicht unter „API-Fehler“", async () => {
    const leads = table("leads"); const deliveries = table("leadDeliveries");
    const template = deliveries.find((row) => row.result === "abgelehnt" && leads.find((lead) => lead.id === row.leadId)?.status === "genehmigt")!;
    const fresh = leads.find((lead) => lead.status === "genehmigt" && !deliveries.some((row) => row.leadId === lead.id))!;
    deliveries.push({ ...template, id: 998_001, leadId: fresh.id, occurredAt: new Date(Date.now() - 3_600_000), acceptedAt: null, claimId: null }); fresh.status = "vorab_abgelehnt";
    const before = (await call("leadops.orderDeliveryStatistics", all)).totals;
    fresh.metadata = { ...(fresh.metadata ?? {}), apiErrorsDismissedAt: new Date() }; // so liegt es nach dem Neuladen im Speicher
    const after = (await call("leadops.orderDeliveryStatistics", all)).totals;
    expect(refusedOf(after)).toBe(refusedOf(before) - 1);
    const overview = await call("leadops.apiErrorOverview", { days: 3650 });
    expect((overview.problems as Row[]).some((problem) => problem.leadId === fresh.id)).toBe(false);
  });
});
