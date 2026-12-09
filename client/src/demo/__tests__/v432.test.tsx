import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";

/**
 * Version 432 – Vorschau: „ich will hier noch einen Filter haben, sodass man Firmenkunden und Plattformen auswählen kann und auch einen
 * Firmenkunden oder mehrere Kunden oder mehrere Plattformen und halt nur einen“. Alle Namen der Vorschau sind erfunden.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 50) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const trigger = (root: Element) => root.querySelector<HTMLButtonElement>(".db-seg-customers .cms-trigger");
const option = (root: Element, name: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(".db-seg-customers .cms-option")).find((node) => clean(node.querySelector(".cms-name")?.textContent) === name);
const buyersInTable = (root: Element) => Array.from(root.querySelectorAll("#dashboard-bestellverteilung tbody .db-customer strong")).map((node) => clean(node.textContent)); // seit v469 steht jeder Kunde einmal da

describe("Version 432 – Kunden-Filter im Dashboard", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("die Vorschau rechnet wie der Server: Firmenkunden + Plattformen = alle; eine Plattform zeigt nur ihre Leads", async () => {
    const list = (await call("leadops.dashboardCustomers")).customers as Array<{ key: string; kind: string; name: string }>;
    expect(list.filter((row) => row.kind === "firma").length).toBeGreaterThan(1); expect(list.some((row) => row.kind === "plattform")).toBe(true);
    const range = { from: new Date(Date.now() - 3650 * 86_400_000), until: new Date() };
    const all = await call("leadops.statistics", range); const firms = await call("leadops.statistics", { ...range, customers: { firms: "alle", platforms: [] } }); const platforms = await call("leadops.statistics", { ...range, customers: { firms: [], platforms: "alle" } });
    expect(firms.delivered).toBeGreaterThan(0); expect(platforms.delivered).toBeGreaterThan(0); expect(firms.delivered + platforms.delivered).toBe(all.delivered);
    const platform = list.find((row) => row.kind === "plattform" && row.name.startsWith("Aroundhome"))!;
    const rows = (await call("leadops.orderDeliveryStatistics", { ...range, customers: { firms: [], platforms: [platform.key] } })).rows as Array<{ buyerName: string }>;
    expect(rows.length).toBeGreaterThan(0); expect(new Set(rows.map((row) => row.buyerName))).toEqual(new Set([platform.name]));
    const split = await call("leadops.revenueSplit", { ...range, customers: { firms: [], platforms: [platform.key] } }); expect(split.companies).toBe(0); expect(split.platformDelivered).toBeGreaterThan(0);
  }, 30_000);

  it("Feld „Kunden“: Liste mit Firmenkunden und Plattformen; eine Plattform wählen – Tabelle, Kacheln und Zurücksetzen folgen", async () => {
    const root = await open("page=Dashboard", 3000);
    await until(() => Boolean(trigger(root)) && !clean(trigger(root)!.getAttribute("aria-label")).includes("geladen"));
    expect(trigger(root)!.getAttribute("aria-label")).toBe("Kunden wählen: Alle Kunden"); expect(root.querySelector(".db-reset")).toBeNull();
    await click(trigger(root), 500);
    const groups = Array.from(root.querySelectorAll(".db-seg-customers .cms-group")).map((node) => clean(node.textContent)); expect(groups).toEqual(["Firmenkunden", "Plattformen"]);
    expect(option(root, "Alle Kunden")?.getAttribute("aria-selected")).toBe("true"); expect(option(root, "Alle Firmenkunden")).toBeTruthy(); expect(option(root, "Alle Plattformen")).toBeTruthy();
    const platform = Array.from(root.querySelectorAll<HTMLButtonElement>(".db-seg-customers .cms-option.is-customer")).find((node) => clean(node.textContent).startsWith("Aroundhome"))!; const name = clean(platform.querySelector(".cms-name")?.textContent);
    await click(platform, 1600);
    expect(trigger(root)!.getAttribute("aria-label")).toBe(`Kunden wählen: ${name}`); expect(platform.getAttribute("aria-selected")).toBe("true");
    expect(option(root, "Alle Plattformen")?.className).toContain("is-part"); // Seite nur teilweise gewählt: Strich im Kästchen
    await until(() => buyersInTable(root).length > 0 && buyersInTable(root).every((buyer) => buyer === name));
    expect(new Set(buyersInTable(root))).toEqual(new Set([name]));
    expect(clean(root.querySelector(".db-rail")?.textContent)).toContain("kein Firmenkunde gewählt");
    expect(root.querySelector(".db-reset")).toBeTruthy(); expect(JSON.parse(window.localStorage.getItem("tanesco.dashboard-customers") ?? "null")).toMatchObject({ firms: [], platforms: [expect.any(String)] });
    // dazu alle Firmenkunden: Seite plus Kunde in Worten
    await click(option(root, "Alle Firmenkunden"), 1200);
    expect(trigger(root)!.getAttribute("aria-label")).toBe(`Kunden wählen: Alle Firmenkunden + ${name}`);
    // Zurücksetzen: wieder alle Kunden
    await click(root.querySelector(".db-reset"), 1400);
    expect(trigger(root)!.getAttribute("aria-label")).toBe("Kunden wählen: Alle Kunden"); expect(window.localStorage.getItem("tanesco.dashboard-customers")).toBeNull();
  }, 60_000);

  it("die Wahl der Übersicht bleibt gemerkt – im Reiter „Firmenkunden“ gilt seit v436 seine eigene Wahl (nur Firmenkunden)", async () => {
    window.localStorage.setItem("tanesco.dashboard-customers", JSON.stringify({ firms: [], platforms: "alle" }));
    const overview = await open("page=Dashboard", 3000);
    await until(() => clean(trigger(overview)?.getAttribute("aria-label")) === "Kunden wählen: Alle Plattformen");
    expect(trigger(overview)!.getAttribute("aria-label")).toBe("Kunden wählen: Alle Plattformen");
    cleanup(); const root = await open("page=Dashboard&tab=firmenkunden", 3000);
    await until(() => clean(root.querySelector(".db-seg-customers .cms-trigger")?.getAttribute("aria-label")) === "Firmenkunden wählen: Alle Firmenkunden");
    expect(root.querySelector(".db-seg-customers .cms-trigger")!.getAttribute("aria-label")).toBe("Firmenkunden wählen: Alle Firmenkunden");
    expect(clean(root.querySelector("#dashboard-firmenkunden")?.textContent)).not.toContain("kein Firmenkunde gewählt");
  }, 45_000);
});
