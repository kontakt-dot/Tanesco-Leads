import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";

/**
 * Version 540 – Wünsche vom 22.12., 09:13 und 09:16: „Bereit zum Ausliefern“ heißt „Nicht ausgeliefert“ und bekommt ein Warnzeichen; im Dashboard steht die
 * Integrationsgesundheit gleich unter der Lead-Auslieferung, mit den Hinweisen „API-Fehler“ und „Nicht ausgeliefert“. Alle Namen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Tables = Record<string, Array<Record<string, any>>>;
const tables = () => getStore().tables as unknown as Tables;
/** Ein Kombi-Lead, der geplant wartet (v538): einrichten, dann ein freigegebener PV-Lead mit „Kombi Lead: ja“ (seit v567 zählt nur dieses Feld). */
async function waitingKombi() {
  await callProcedure("leadops.kombiSetup", undefined);
  const pv = tables().leadCategories.find((row) => row.shortcode === "PV")!; const at = new Date(Date.now() + 1000);
  insert(getStore(), "leads", { tenantId: tables().tenants[0].id, publicId: "KOMBI540A", categoryId: pv.id, kind: "verkauf", firstName: "Kai", lastName: "Beispiel", country: "DE", status: "genehmigt", cost: "0.00", metadata: { kombi_lead: "ja" }, createdAt: at, updatedAt: at });
  await callProcedure("leadops.kombiOverview", undefined);
  return tables().leads.find((row) => row.metadata?.kombi?.ofPublicId === "KOMBI540A")!;
}

describe("Version 540 – „Nicht ausgeliefert“ mit Warnzeichen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Leads: Kachel „Nicht ausgeliefert“ mit Warnzeichen; ein Klick zeigt genau diese Leads – ohne den Kombi-Lead, der geplant wartet; seit v585 steht er im Reiter „Kombi-Leads“, nicht unter „Freigegeben“", async () => {
    const copy = await waitingKombi(); expect(copy).toBeTruthy();
    const overview = await callProcedure("leadops.leadsOverview", undefined) as { ready: number; kombiWaiting: number }; expect(overview.ready).toBeGreaterThan(0); expect(overview.kombiWaiting).toBe(1);
    window.history.replaceState(null, "", "/?page=Leads");
    const view = renderApp();
    await until(() => Boolean(view.container.querySelector(".lo-tile.is-ready.is-alert .lo-insight.is-achtung")));
    const tile = () => view.container.querySelector(".lo-tile.is-ready") as HTMLElement;
    expect(clean(tile().querySelector(".lo-label")?.textContent)).toBe("Nicht ausgeliefert");
    expect(tile().classList.contains("is-alert")).toBe(true); expect(tile().querySelector(".lo-alert-icon")).toBeTruthy();
    expect(clean(tile().querySelector("strong")?.textContent)).toBe(overview.ready.toLocaleString("de-DE"));
    expect(tile().querySelector(".lo-insight")!.classList.contains("is-achtung")).toBe(true); expect(tile().getAttribute("title")).toContain("bitte prüfen");
    expect(tile().getAttribute("title")).toContain("1 Kombi-Lead wartet geplant");
    await act(async () => { fireEvent.click(tile()); }); await settle(600);
    await until(() => /Leads? gefunden/.test(clean(view.container.textContent)) && tile().classList.contains("is-active"));
    const filtered = await callProcedure("leadops.listLeadsPaged", { status: "genehmigt", withoutKombiWaiting: true, page: 1, pageSize: 25 }) as { total: number; rows: Array<{ publicId: string }> };
    expect(filtered.total).toBe(overview.ready); expect(filtered.rows.map((row) => row.publicId)).not.toContain(copy.publicId);
    const all = await callProcedure("leadops.listLeadsPaged", { status: "genehmigt", page: 1, pageSize: 200 }) as { total: number; rows: Array<{ publicId: string }> };
    expect(all.total).toBe(overview.ready); expect(all.rows.map((row) => row.publicId)).not.toContain(copy.publicId); // v585: nicht mehr unter „Freigegeben“ …
    const kombi = await callProcedure("leadops.listLeadsPaged", { kombiWaitingOnly: true, page: 1, pageSize: 200 }) as { total: number; rows: Array<{ publicId: string }> };
    expect(kombi.total).toBe(1); expect(kombi.rows.map((row) => row.publicId)).toContain(copy.publicId); // … sondern im Reiter „Kombi-Leads“
    expect(clean(view.container.textContent)).toContain(`${overview.ready.toLocaleString("de-DE")} ${overview.ready === 1 ? "Lead" : "Leads"} gefunden`);
  }, 40_000);

  // v542 (Wunsch vom 22.12., 15:10: „bau das Dashboard bzgl. Integrationsgesundheit und API-Fehler wieder um, wie es vorher war“): die Hinweise von Version 540 sind weg,
  // die Integrationsgesundheit steht wieder neben dem Lead-Verlauf. Die nicht ausgelieferten Leads stehen unter „API Controlling“ (Test v542).
  it("Dashboard: wieder wie vor Version 540 – Integrationsgesundheit neben dem Lead-Verlauf, ohne Hinweis-Block", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard");
    const view = renderApp();
    await until(() => Boolean(view.container.querySelector("#dashboard-stundenverlauf .db-health")) && Boolean(view.container.querySelector("#dashboard-bestellverteilung")));
    expect(view.container.querySelector("#dashboard-gesundheit")).toBeNull(); expect(view.container.querySelector(".db-alert")).toBeNull();
    const grid = view.container.querySelector("#dashboard-stundenverlauf") as HTMLElement; expect(grid.className).toBe("analytics-grid mt-4");
    expect(clean(grid.querySelector(".focus-panel .eyebrow")?.textContent)).toBe("INTEGRATIONSGESUNDHEIT");
  }, 40_000);
});
