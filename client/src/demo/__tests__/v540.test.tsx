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
/** Ein Kombi-Lead, der geplant wartet (v538): einrichten, dann ein freigegebener PV-Lead mit „Wärmepumpe: Ja“. */
async function waitingKombi() {
  await callProcedure("leadops.kombiSetup", undefined);
  const pv = tables().leadCategories.find((row) => row.shortcode === "PV")!; const at = new Date(Date.now() + 1000);
  insert(getStore(), "leads", { tenantId: tables().tenants[0].id, publicId: "KOMBI540A", categoryId: pv.id, kind: "verkauf", firstName: "Kai", lastName: "Beispiel", country: "DE", status: "genehmigt", cost: "0.00", metadata: { waermepumpe: "Ja" }, createdAt: at, updatedAt: at });
  await callProcedure("leadops.kombiOverview", undefined);
  return tables().leads.find((row) => row.metadata?.kombi?.ofPublicId === "KOMBI540A")!;
}

describe("Version 540 – „Nicht ausgeliefert“ mit Warnzeichen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Leads: Kachel „Nicht ausgeliefert“ mit Warnzeichen; ein Klick zeigt genau diese Leads – ohne den Kombi-Lead, der geplant wartet; der Reiter „Freigegeben“ zeigt ihn", async () => {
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
    expect(all.total).toBe(overview.ready + 1); expect(all.rows.map((row) => row.publicId)).toContain(copy.publicId);
    expect(clean(view.container.textContent)).toContain(`${overview.ready.toLocaleString("de-DE")} ${overview.ready === 1 ? "Lead" : "Leads"} gefunden`);
  }, 40_000);

  it("Dashboard: Integrationsgesundheit gleich unter „Welche Auslieferung bekommt welche Leads?“ – Hinweise „API-Fehler“ und „Nicht ausgeliefert“ mit Warnzeichen; ein Klick führt zu genau diesen Leads", async () => {
    const api = await callProcedure("leadops.apiErrorCount", undefined) as { open: number }; const overview = await callProcedure("leadops.leadsOverview", undefined) as { ready: number };
    window.history.replaceState(null, "", "/?page=Dashboard");
    const view = renderApp();
    await until(() => Boolean(view.container.querySelector("#dashboard-gesundheit .db-alert, #dashboard-gesundheit .db-alert-none")) && Boolean(view.container.querySelector("#dashboard-bestellverteilung")));
    const ids = Array.from(view.container.querySelectorAll("section[id^='dashboard-']")).map((node) => node.id);
    expect(ids.indexOf("dashboard-gesundheit")).toBe(ids.indexOf("dashboard-bestellverteilung") + 1); expect(ids.indexOf("dashboard-stundenverlauf")).toBeGreaterThan(ids.indexOf("dashboard-gesundheit"));
    const section = view.container.querySelector("#dashboard-gesundheit") as HTMLElement;
    expect(clean(section.querySelector(".eyebrow")?.textContent)).toBe("INTEGRATIONSGESUNDHEIT");
    expect(view.container.querySelector("#dashboard-stundenverlauf .db-health")).toBeNull(); // nur noch an einer Stelle
    await until(() => section.querySelectorAll(".db-alert").length === [api.open, overview.ready].filter(Boolean).length);
    const alerts = Array.from(section.querySelectorAll<HTMLButtonElement>(".db-alert")).map((node) => clean(node.querySelector(".db-alert-text b")?.textContent));
    expect(alerts).toEqual([api.open ? `${api.open.toLocaleString("de-DE")} API-Fehler` : null, overview.ready ? `${overview.ready.toLocaleString("de-DE")} Nicht ausgeliefert` : null].filter(Boolean));
    for (const node of Array.from(section.querySelectorAll(".db-alert"))) expect(node.querySelector(".db-alert-icon")).toBeTruthy();
    const notDelivered = Array.from(section.querySelectorAll<HTMLButtonElement>(".db-alert")).find((node) => node.classList.contains("is-offen"))!; expect(notDelivered).toBeTruthy();
    await act(async () => { fireEvent.click(notDelivered); }); await settle(800);
    expect(window.location.search).toContain("page=Leads"); expect(window.location.search).toContain("nicht_ausgeliefert=1");
    await until(() => Boolean(view.container.querySelector(".lo-tile.is-ready.is-active")));
    expect(view.container.querySelector(".lo-tile.is-ready")!.classList.contains("is-active")).toBe(true);
  }, 40_000);
});
