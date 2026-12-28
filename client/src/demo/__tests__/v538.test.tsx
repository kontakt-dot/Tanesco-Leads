import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";

/**
 * Version 538 – Kombi-Leads (PV + Wärmepumpe), Wunsch vom 22.12., 09:00: „… eine neue Lead-Sparte anlegen, und zwar PV und Wärmepumpe. Das nennen wir
 * Kombi-Leads … durch eine separate Auslieferung eine Woche später nochmal ausliefern.“ Alle Namen sind die erfundenen der Vorschau.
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
type Overview = { settings: { enabled: boolean; categoryId: number | null; waitDays: number }; category: { id: number; name: string } | null; sources: Array<{ id: number; name: string }>; counts: { total: number; waiting: number; due: number; out: number; stopped: number; next: string | null }; outlets: { orders: Array<{ buyerName: string }>; chains: number } };

describe("Version 538 – Kombi-Leads (PV + Wärmepumpe)", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("einrichten, Kopie eines PV-Leads mit „Kombi Lead: ja“ (seit v567 nur dieses Feld), wartet geplant (nicht „bereit“), ohne Auslieferung bleibt sie liegen, mit Auslieferung geht sie raus", async () => {
    expect(((await callProcedure("leadops.kombiOverview", undefined)) as Overview).category).toBeNull();
    const setup = await callProcedure("leadops.kombiSetup", undefined) as { categoryId: number; created: boolean }; expect(setup.created).toBe(true);
    expect(((await callProcedure("leadops.kombiSetup", undefined)) as { created: boolean }).created).toBe(false);
    const kombi = tables().leadCategories.find((row) => row.id === setup.categoryId)!; expect(kombi).toMatchObject({ name: "Kombi-Leads", shortcode: "KOMBI", marketplaceEnabled: false });
    const pv = tables().leadCategories.find((row) => row.shortcode === "PV")!; const wp = tables().leadCategories.find((row) => row.shortcode === "WP")!;
    // Felder von Photovoltaik und Wärmepumpe – jedes einmal
    const keys = tables().categoryFields.filter((row) => row.categoryId === kombi.id).map((row) => row.fieldKey);
    expect(keys.length).toBeGreaterThan(5); expect(new Set(keys).size).toBe(keys.length);
    for (const key of tables().categoryFields.filter((row) => row.categoryId === pv.id).map((row) => row.fieldKey)) expect(keys).toContain(key);
    let view = await callProcedure("leadops.kombiOverview", undefined) as Overview;
    expect(view.settings).toMatchObject({ enabled: true, categoryId: kombi.id, waitDays: 7 }); expect(view.sources.map((row) => row.id)).toContain(pv.id); expect(view.sources.map((row) => row.id)).not.toContain(wp.id); expect(view.counts.total).toBe(0);
    const readyBefore = ((await callProcedure("leadops.leadsOverview", undefined)) as { ready: number }).ready;
    // ein neuer, freigegebener PV-Lead, dessen Kunde auch eine Wärmepumpe will (nach dem Einrichten)
    const tenantId = tables().tenants[0].id; const at = new Date(Date.now() + 1000);
    const original = insert(getStore(), "leads", { tenantId, publicId: "KOMBI538A", categoryId: pv.id, kind: "verkauf", firstName: "Kai", lastName: "Beispiel", email: "kai.beispiel@beispiel.example", phone: "+49 171 5380001", postcode: "64283", city: "Darmstadt", country: "DE", status: "genehmigt", cost: "35.00", supplierName: "Signal Ads", metadata: { kombi_lead: "ja", waermepumpe: "Ja", dachart: "Satteldach", callRecordId: 4711, optInNumber: "OI-DEMO" }, createdAt: at, updatedAt: at });
    insert(getStore(), "leads", { tenantId, publicId: "KOMBI538B", categoryId: pv.id, kind: "verkauf", firstName: "Nina", lastName: "Beispiel", email: "nina.beispiel@beispiel.example", phone: "+49 171 5380002", country: "DE", status: "genehmigt", cost: "35.00", metadata: { waermepumpe: "Nein" }, createdAt: at, updatedAt: at });
    view = await callProcedure("leadops.kombiOverview", undefined) as Overview;
    expect(view.counts).toMatchObject({ total: 1, waiting: 1, due: 0, out: 0 }); expect(view.counts.next).toBeTruthy();
    const copy = tables().leads.find((row) => row.categoryId === kombi.id)!;
    expect(copy).toMatchObject({ status: "genehmigt", firstName: "Kai", email: "kai.beispiel@beispiel.example", cost: "0.00" });
    expect(copy.metadata.kombi).toMatchObject({ of: original.id, ofPublicId: "KOMBI538A", why: "Kombi Lead: ja", waitDays: 7 });
    expect(new Date(copy.metadata.kombi.releaseAt).getTime()).toBe(at.getTime() + 7 * 86_400_000);
    expect(copy.metadata).not.toHaveProperty("callRecordId"); expect(copy.metadata).not.toHaveProperty("optInNumber"); expect(copy.metadata.dachart).toBe("Satteldach");
    expect(tables().leads.find((row) => row.id === original.id)!.metadata.kombiLead).toMatchObject({ leadId: copy.id });
    // Leads: unter dem Status „Kombi · ab …“; die Zahl „bereit zum Ausliefern“ bleibt, wie sie war
    const page = await callProcedure("leadops.listLeadsPaged", { query: copy.publicId, page: 1, pageSize: 25 }) as { rows: Array<{ publicId: string; retry: { kind: string; short: string } | null }> };
    expect(page.rows.find((row) => row.publicId === copy.publicId)?.retry).toMatchObject({ kind: "kombi" }); expect(page.rows.find((row) => row.publicId === copy.publicId)?.retry?.short).toMatch(/^Kombi · ab /);
    const overview = await callProcedure("leadops.leadsOverview", undefined) as { ready: number; kombiWaiting: number };
    expect(overview.kombiWaiting).toBe(1); expect(overview.ready).toBe(readyBefore + 2); // die beiden PV-Leads ja, der wartende Kombi-Lead nicht
    // fällig ohne Auslieferung für Kombi-Leads: bleibt liegen
    copy.metadata = { ...copy.metadata, kombi: { ...copy.metadata.kombi, releaseAt: new Date(Date.now() - 60_000).toISOString() } };
    view = await callProcedure("leadops.kombiOverview", undefined) as Overview;
    expect(view.counts).toMatchObject({ due: 1, waiting: 0 }); expect(tables().leads.find((row) => row.id === copy.id)!.status).toBe("genehmigt"); expect(view.outlets.orders).toEqual([]);
    // Auslieferung für Kombi-Leads → geht raus
    const order = insert(getStore(), "orders", { tenantId, orderNumber: "B-KOMBI-538", name: "Kombi Beispiel", buyerName: "Aurora Home", supplierId: null, categoryId: kombi.id, quantity: null, deliveredCount: 0, unitPrice: "30.00", status: "aktiv" });
    insert(getStore(), "orderOperationalConfigs", { tenantId, orderId: order.id, buyerUserId: null, categoryIds: [kombi.id], active: true });
    view = await callProcedure("leadops.kombiOverview", undefined) as Overview;
    expect(view.counts).toMatchObject({ total: 1, out: 1, due: 0 });
    expect(tables().leads.find((row) => row.id === copy.id)!.status).toBe("zugewiesen");
    expect(tables().leadDeliveries.some((row) => row.leadId === copy.id && row.orderId === order.id && row.result === "angenommen")).toBe(true);
    expect(tables().leads.find((row) => row.id === original.id)!.status).toBe("genehmigt"); // der PV-Lead bleibt, wie er ist
    // pausiert: keine neuen
    await callProcedure("leadops.kombiSave", { enabled: false });
    insert(getStore(), "leads", { tenantId, publicId: "KOMBI538C", categoryId: pv.id, kind: "verkauf", firstName: "Ole", lastName: "Beispiel", country: "DE", status: "genehmigt", cost: "0.00", metadata: { kombi_lead: "ja" }, createdAt: new Date(Date.now() + 2000), updatedAt: new Date() });
    expect(((await callProcedure("leadops.kombiOverview", undefined)) as Overview).counts.total).toBe(1);
  });

  it("Lead-Kategorien: Karte „Kombi-Leads“ – einrichten mit einem Klick, danach „an“ und der Hinweis, dass die Auslieferung für Kombi-Leads fehlt", async () => {
    window.history.replaceState(null, "", "/?page=Lead-Kategorien");
    const view = renderApp();
    await until(() => Boolean(view.container.querySelector(".kb")));
    const card = () => view.container.querySelector(".kb") as HTMLElement;
    expect(clean(card().textContent)).toContain("Kombi-Leads (PV + Wärmepumpe)");
    const button = Array.from(card().querySelectorAll("button")).find((item) => /Kombi-Leads einrichten/.test(item.textContent ?? ""))!; expect(button).toBeTruthy();
    fireEvent.click(button);
    await until(() => card()?.classList.contains("is-set"));
    expect(card().classList.contains("is-set")).toBe(true);
    expect(clean(card().querySelector(".kb-state")?.textContent)).toBe("an");
    expect(clean(card().querySelector(".kb-warn")?.textContent)).toMatch(/noch keine Auslieferung für Kombi-Leads/);
    expect((card().querySelector(".kb-wait input") as HTMLInputElement).value).toBe("7");
    expect(Array.from(card().querySelectorAll("button")).map((item) => clean(item.textContent))).toEqual(expect.arrayContaining(["Kombi-Leads ansehen", "Auslieferung anlegen"]));
    // die Kategorie steht in der Liste an dritter Stelle der festen Reihenfolge? – in der Liste „Ihre Kategorien“ steht sie jedenfalls
    await until(() => Array.from(view.container.querySelectorAll(".lc-item strong")).some((item) => item.textContent === "Kombi-Leads"));
    expect(Array.from(view.container.querySelectorAll(".lc-item strong")).map((item) => item.textContent)).toContain("Kombi-Leads");
  }, 30000);
});
