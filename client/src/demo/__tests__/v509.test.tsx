import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 509 – Frage vom 14.12., 15:35: „hier sitzt nur noch ein Fehler, es werden aber zwei angezeigt – wieso? korrigier das“.
 * „Abgelehnt“ im Dashboard zählt seit v509 nur noch die Absagen, die unter „API-Fehler“ offen sind: abgehakt oder Kontakt gesperrt → nicht mehr dabei.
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
const refusedLeads = async () => ((await call("leadops.orderDistributionLeads", { ...all, rowKey: null, figure: "refused" })).items as Row[]).map((item) => item.leadId as number);

describe("Version 509 – „Abgelehnt“ zählt nur, was unter „API-Fehler“ noch offen ist", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("als erledigt abhaken oder Kontakt sperren → die Zahl geht runter; Liste hinter der Zahl, „API-Fehler“, Lead-Verlauf und Tabelle passen zusammen", async () => {
    // zwei weitere Absagen beim selben Kunden wie die Absage der Vorschau – für Leads, die noch nirgends ausgeliefert wurden
    const leads = table("leads"); const deliveries = table("leadDeliveries");
    const template = deliveries.find((row) => row.result === "abgelehnt" && leads.find((lead) => lead.id === row.leadId)?.status === "genehmigt")!;
    expect(template).toBeTruthy();
    const fresh = leads.filter((lead) => lead.kind !== "einkauf" && lead.status === "genehmigt" && lead.phone && !deliveries.some((row) => row.leadId === lead.id)).slice(0, 2);
    expect(fresh).toHaveLength(2);
    const when = new Date(Date.now() - 2 * 3_600_000);
    fresh.forEach((lead, index) => { deliveries.push({ ...template, id: 997_000 + index, leadId: lead.id, occurredAt: when, acceptedAt: null, claimId: null }); lead.status = "vorab_abgelehnt"; });
    const before = (await call("leadops.orderDeliveryStatistics", all)).totals;
    const pickedBefore = await refusedLeads();
    expect(pickedBefore.length).toBe(refusedOf(before)); for (const lead of fresh) expect(pickedBefore).toContain(lead.id);
    // 1) unter „API-Fehler“ als erledigt abhaken
    expect((await call("leadops.dismissApiErrors", { publicIds: [fresh[0].publicId] })).dismissed).toBe(1);
    const afterDismiss = (await call("leadops.orderDeliveryStatistics", all)).totals;
    expect(refusedOf(afterDismiss)).toBe(refusedOf(before) - 1); expect(afterDismiss.duplicates).toBe(before.duplicates); expect(afterDismiss.accepted).toBe(before.accepted);
    expect(await refusedLeads()).not.toContain(fresh[0].id);
    // 2) Kontakt sperren – der Lead wird dabei deaktiviert
    await call("leadops.blockContacts", { publicIds: [fresh[1].publicId], reason: "kein_interesse", source: "API-Fehler" });
    expect(leads.find((lead) => lead.id === fresh[1].id)?.status).toBe("deaktiviert");
    const afterBlock = (await call("leadops.orderDeliveryStatistics", all)).totals;
    expect(refusedOf(afterBlock)).toBe(refusedOf(before) - 2);
    const pickedAfter = await refusedLeads();
    expect(pickedAfter).not.toContain(fresh[1].id); expect(pickedAfter.length).toBe(refusedOf(afterBlock));
    // was hinter „Abgelehnt“ steht, steht auch unter „API-Fehler“ als offen
    const overview = await call("leadops.apiErrorOverview", { days: 3650 }); const openIds = new Set((overview.problems as Row[]).map((problem) => problem.leadId));
    for (const id of pickedAfter) expect(openIds.has(id)).toBe(true);
    for (const lead of fresh) expect(openIds.has(lead.id)).toBe(false);
    // die gestrichelte Linie im Lead-Verlauf zählt genauso
    const series = await call("leadops.deliverySeries", { ...all, unit: "month" }) as Row[];
    expect(series.reduce((sum, bucket) => sum + bucket.rejected, 0)).toBe(afterBlock.rejected);
    // die Tabelle im Dashboard zeigt die neue Zahl (Summe „Gesamt“ unten; bei 0 steht „–“)
    const root = await open("page=Dashboard&period=all", 3000); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot")));
    const foot = root.querySelector("#dashboard-bestellverteilung tfoot")!;
    expect(clean(foot.querySelector(".db-refused")?.textContent) || "0").toBe(String(refusedOf(afterBlock)));
  }, 60_000);
});
