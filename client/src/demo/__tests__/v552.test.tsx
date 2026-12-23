import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";

/**
 * Version 552 – Kombi-Leads nach Wochentagen verteilen. Plan vom 22.12., 19:58 (Dienstag 40, Mittwoch 40, Donnerstag der Rest), gebaut am 23.12., 19:40:
 * „ja bau die Verteilung aber noch nicht starten“ → eingebaut, aber aus. Alle Namen sind erfundene der Vorschau.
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
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const at = (day: string, hour: number) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+01:00`);
const kombiOf = (publicId: string) => tables().leads.find((row) => row.publicId === publicId)!.metadata.kombi as Record<string, any>;

/** Kombi-Lead (mit PV-Lead) aus der Woche 04.01.–10.01.2027 – wie ihn der Zeitplaner anlegt */
function kombiLead(kombiId: number, index: number, ofAt: Date) {
  const tenantId = tables().leads[0].tenantId;
  const origin = insert(getStore(), "leads", { tenantId, publicId: `KV552P${index}`, categoryId: kombiId, kind: "verkauf", firstName: "Pia", lastName: `Beispiel${index}`, country: "DE", status: "zugewiesen", cost: "0.00", metadata: { street: `Sonnenweg ${index}` }, createdAt: ofAt, updatedAt: ofAt });
  insert(getStore(), "leads", { tenantId, publicId: `KV552K${index}`, categoryId: kombiId, kind: "verkauf", firstName: "Pia", lastName: `Beispiel${index}`, country: "DE", status: "genehmigt", cost: "0.00", createdAt: new Date(ofAt.getTime() + 3_600_000), updatedAt: ofAt,
    metadata: { street: `Sonnenweg ${index}`, kombi: { of: origin.id, ofPublicId: `KV552P${index}`, ofCategory: "Photovoltaik", why: "Kombi Lead: ja", createdAt: new Date(ofAt.getTime() + 3_600_000).toISOString(), releaseAt: new Date(ofAt.getTime() + 7 * 86_400_000).toISOString(), waitDays: 7, releasedAt: null, stoppedAt: null, stopReason: null, ofAt: ofAt.toISOString(), plannedAt: null } } });
}

describe("Version 552 – Kombi-Leads nach Wochentagen verteilen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Standard aus; an: die Kombi-Leads einer Woche in der Woche darauf – je ab 8 Uhr, der älteste zuerst, voller Tag → nächster Tag, Donnerstag der Rest; aus → wie bisher", async () => {
    await call("auth.me");
    const kombiId = (await call("leadops.kombiSetup")).categoryId as number;
    expect((await call("leadops.kombiOverview")).settings.plan).toEqual({ enabled: false, days: [{ weekday: 2, amount: 40 }, { weekday: 3, amount: 40 }, { weekday: 4, amount: null }] });
    const order = insert(getStore(), "orders", { tenantId: tables().leads[0].tenantId, orderNumber: "B-KOMBI-552", name: "Kombi Beispiel", buyerName: "Aurora Home", supplierId: null, categoryId: kombiId, quantity: null, deliveredCount: 0, unitPrice: "30.00", status: "aktiv" });
    insert(getStore(), "orderOperationalConfigs", { tenantId: order.tenantId, orderId: order.id, buyerUserId: null, categoryIds: [kombiId], active: true });
    ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"].forEach((day, index) => kombiLead(kombiId, index + 1, at(day, 10)));
    kombiLead(kombiId, 6, at("2027-01-12", 10));
    vi.useFakeTimers({ toFake: ["Date"] });
    // aus: nichts fällig, kein Tag der Verteilung
    vi.setSystemTime(at("2027-01-05", 12)); await call("leadops.kombiOverview");
    expect(kombiOf("KV552K1")).toMatchObject({ releasedAt: null, plannedAt: null });
    // an – mit kleinen Mengen: Dienstag 2, Mittwoch 1, Donnerstag der Rest
    const saved = await call("leadops.kombiSave", { plan: { enabled: true, days: [{ weekday: 2, amount: 2 }, { weekday: 3, amount: 1 }, { weekday: 4, amount: null }] } });
    expect(saved.settings.plan.enabled).toBe(true);
    for (const index of [1, 2, 3, 4, 5]) expect(kombiOf(`KV552K${index}`).plannedAt).toBe("2027-01-12T07:00:00.000Z");
    expect(kombiOf("KV552K6").plannedAt).toBe("2027-01-19T07:00:00.000Z");
    vi.setSystemTime(at("2027-01-12", 7)); await call("leadops.kombiOverview");
    expect([1, 2, 3, 4, 5].filter((index) => kombiOf(`KV552K${index}`).releasedAt)).toEqual([]);
    vi.setSystemTime(at("2027-01-12", 9)); await call("leadops.kombiOverview");
    expect([1, 2, 3, 4, 5].filter((index) => kombiOf(`KV552K${index}`).releasedAt)).toEqual([1, 2]);
    expect([3, 4, 5].map((index) => kombiOf(`KV552K${index}`).plannedAt)).toEqual(["2027-01-13T07:00:00.000Z", "2027-01-13T07:00:00.000Z", "2027-01-13T07:00:00.000Z"]);
    expect(tables().leadStatusEvents.some((event) => event.note === "Kombi-Lead von KV552P1 nach der Verteilung freigegeben (Dienstag 2) – geht jetzt an die Auslieferung für Kombi-Leads.")).toBe(true);
    vi.setSystemTime(at("2027-01-13", 9)); await call("leadops.kombiOverview");
    expect([1, 2, 3, 4, 5].filter((index) => kombiOf(`KV552K${index}`).releasedAt)).toEqual([1, 2, 3]);
    vi.setSystemTime(at("2027-01-14", 9)); await call("leadops.kombiOverview");
    expect([1, 2, 3, 4, 5].filter((index) => kombiOf(`KV552K${index}`).releasedAt)).toEqual([1, 2, 3, 4, 5]);
    expect(kombiOf("KV552K6")).toMatchObject({ releasedAt: null, plannedAt: "2027-01-19T07:00:00.000Z" });
    // wieder aus: Wartezeit wie bisher
    await call("leadops.kombiSave", { plan: { enabled: false } });
    expect(kombiOf("KV552K6").plannedAt).toBeNull();
  });

  it("Karte unter Lead-Kategorien: „Verteilung nach Wochentagen“ – aus, Dienstag 40, Mittwoch 40, Donnerstag der Rest; ändern, speichern, einschalten", async () => {
    await call("auth.me"); await call("leadops.kombiSetup");
    window.history.replaceState(null, "", "/?page=Lead-Kategorien");
    const view = renderApp(); const card = () => view.container.querySelector(".kb") as HTMLElement;
    await until(() => Boolean(card()?.querySelector(".kb-plan")));
    const box = () => card().querySelector(".kb-plan") as HTMLElement;
    expect(clean(box().querySelector(".kb-plan-head")?.textContent)).toBe("Verteilung nach Wochentagenauseinschalten");
    expect(clean(box().querySelector("p")?.textContent)).toMatch(/^Noch aus – Kombi-Leads gehen wie oben nach der Wartezeit raus\./);
    const rows = () => Array.from(box().querySelectorAll(".kb-plan-days li"));
    expect(rows().map((row) => [(row.querySelector("select") as HTMLSelectElement).value, (row.querySelector("input") as HTMLInputElement).value])).toEqual([["2", "40"], ["3", "40"], ["4", ""]]);
    expect((rows()[2].querySelector("input") as HTMLInputElement).placeholder).toBe("der Rest");
    expect((card().querySelector(".kb-wait input") as HTMLInputElement).value).toBe("7"); // aus: Wartezeit wie bisher
    // Dienstag auf 30 – speichern
    fireEvent.change(rows()[0].querySelector("input")!, { target: { value: "30" } });
    const saveButton = () => Array.from(box().querySelectorAll("button")).find((button) => clean(button.textContent) === "Verteilung speichern");
    await until(() => Boolean(saveButton())); fireEvent.click(saveButton()!);
    await until(() => !saveButton());
    expect((await call("leadops.kombiOverview")).settings.plan).toEqual({ enabled: false, days: [{ weekday: 2, amount: 30 }, { weekday: 3, amount: 40 }, { weekday: 4, amount: null }] });
    // einschalten
    fireEvent.click(box().querySelector("[role=switch]")!);
    await until(() => box().classList.contains("is-on"));
    expect(clean(box().querySelector(".kb-plan-head .kb-state")?.textContent)).toBe("an");
    expect(clean(card().querySelector(".kb-how")?.textContent)).toMatch(/Er geht nach der Verteilung unten raus\./);
    expect(card().querySelector(".kb-wait input")).toBeNull();
    expect((await call("leadops.kombiOverview")).settings.plan.enabled).toBe(true);
  });
});
