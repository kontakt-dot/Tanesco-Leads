import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 506 – Wunsch vom 14.12., 11:28: „ich will, dass dann bei Abgelehnt im Dashboard die Zahl runtergeht, wenn wir das korrigieren und ausliefern“.
 * Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const all = { from: new Date(0), until: new Date() };
const refusedOf = (totals: Row) => totals.rejected - totals.duplicates;

describe("Version 506 – „Abgelehnt“ geht runter nach Korrektur und Auslieferung", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("ein abgelehnter Lead, der danach (auch bei einem anderen Kunden) ausgeliefert wird, zählt nur noch bei „Ausgeliefert“ – Zahl, Liste hinter der Zahl und Tabelle", async () => {
    const before = (await call("leadops.orderDeliveryStatistics", all)).totals;
    const pickedBefore = (await call("leadops.orderDistributionLeads", { ...all, rowKey: null, figure: "refused" })).items as Row[];
    expect(refusedOf(before)).toBeGreaterThan(0); expect(pickedBefore.length).toBe(refusedOf(before));
    // ein Lead hinter „Abgelehnt“: korrigiert und an einen anderen Kunden ausgeliefert (so, wie „Speichern und ausliefern“ eine neue Auslieferung schreibt)
    const target = pickedBefore[0]; const refusal = table("leadDeliveries").filter((row) => row.leadId === target.leadId && row.result === "abgelehnt").sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())[0];
    const later = new Date(Math.min(Date.now() - 60_000, new Date(refusal.occurredAt).getTime() + 3_600_000));
    table("leadDeliveries").push({ ...refusal, id: 996_001, orderId: null, chainId: null, stopId: null, buyerName: "Wärmekraft GmbH", unitPrice: "40.00", result: "angenommen", skipReason: null, claimId: null, acceptedAt: later, occurredAt: later });
    const after = (await call("leadops.orderDeliveryStatistics", all)).totals;
    expect(refusedOf(after)).toBe(refusedOf(before) - 1); // runter
    expect(after.accepted).toBe(before.accepted + 1); expect(after.duplicates).toBe(before.duplicates);
    const pickedAfter = (await call("leadops.orderDistributionLeads", { ...all, rowKey: null, figure: "refused" })).items as Row[];
    expect(pickedAfter.map((item) => item.leadId)).not.toContain(target.leadId); expect(pickedAfter.length).toBe(refusedOf(after));
    // die gestrichelte Linie im Lead-Verlauf zählt genauso
    const series = await call("leadops.deliverySeries", { ...all, unit: "month" }) as Row[];
    expect(series.reduce((sum, bucket) => sum + bucket.rejected, 0)).toBe(after.rejected);
    // die Tabelle im Dashboard zeigt die neue Zahl (Summe „Gesamt“ unten)
    const root = await open("page=Dashboard&period=all", 3000); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot")));
    const foot = root.querySelector("#dashboard-bestellverteilung tfoot")!;
    // v509: Absagen von Leads, die nicht mehr offen sind, zählen nicht mehr – in der Vorschau bleibt danach oft keine; bei 0 steht in der Tabelle „–“
    expect(clean(foot.querySelector(".db-refused")?.textContent) || "0").toBe(String(refusedOf(after)));
  }, 60_000);
});
