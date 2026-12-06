import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { passOnSentence, type PassOn } from "../../../../shared/order-route";

/**
 * Version 445 – Vorschau, drei Wünsche vom 06.12. (alle Namen der Vorschau sind erfunden):
 *  • „Bau hier noch einen Lieferanten-Filter ein“ (Dashboard)
 *  • „Ich will hier noch die Namen der Leads sehen“ (Lead-Karte)
 *  • „Schreib hier dazu, welche Bedingung weitergegeben wird, als z. B. Dublette“ (Zeile „Lieferkette“ der Auslieferungen)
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
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const trigger = (root: Element) => root.querySelector<HTMLButtonElement>(".db-seg-suppliers .cms-trigger");
const option = (root: Element, name: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(".db-seg-suppliers .cms-option")).find((node) => clean(node.querySelector(".cms-name")?.textContent) === name);

describe("Version 445 – Lieferanten-Filter, Namen in der Lead-Karte, Bedingungen an der Lieferkette", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("die Vorschau rechnet wie der Server: jeder Lead hat genau einen Lieferanten – zusammen ergeben sie alle Zahlen", async () => {
    const list = (await call("leadops.dashboardSuppliers")).suppliers as Array<{ key: string; kind: string; name: string }>;
    expect(list.map((row) => row.name)).toEqual(expect.arrayContaining(["Signal Ads", "Orbit Media", "Flux Ads", "Vector Reach", "OnDialer"]));
    expect(list.filter((row) => row.kind === "profil").map((row) => row.name)).toEqual([...list.filter((row) => row.kind === "profil").map((row) => row.name)].sort((a, b) => a.localeCompare(b, "de", { sensitivity: "base" })));
    const range = { from: new Date(Date.now() - 3650 * 86_400_000), until: new Date(Date.now() + 86_400_000) };
    const all = await call("leadops.statistics", range); const pulse = await call("leadops.dashboard", range); const geo = await call("leadops.deliveryGeo", range);
    let delivered = 0; let leads = 0; let onMap = 0;
    for (const supplier of list) { delivered += (await call("leadops.statistics", { ...range, suppliers: [supplier.key] })).delivered; leads += (await call("leadops.dashboard", { ...range, suppliers: [supplier.key] })).leadTotal; onMap += (await call("leadops.deliveryGeo", { ...range, suppliers: [supplier.key] })).totals.delivered; }
    expect(all.delivered).toBeGreaterThan(0); expect(delivered).toBe(all.delivered); expect(leads).toBe(pulse.leadTotal); expect(onMap).toBe(geo.totals.delivered);
    // ein Lieferant: nur seine Leads in der Auslieferungsverteilung
    const signal = list.find((row) => row.name === "Signal Ads")!; const signalId = Number(signal.key.slice(3));
    const rows = (await call("leadops.orderDeliveryStatistics", { ...range, suppliers: [signal.key] })).rows as Array<{ supplierName: string }>;
    const ownNames = new Set(table("leads").filter((lead) => lead.supplierId === signalId).map((lead) => String(lead.supplierName ?? "")));
    expect(rows.every((row) => ownNames.has(row.supplierName))).toBe(true);
  }, 60_000);

  it("Feld „Lieferanten“: wählen – Kacheln und Lead-Puls folgen, die Wahl bleibt gemerkt; „Zurücksetzen“ nimmt sie zurück", async () => {
    const root = await open("page=Dashboard&period=all", 3200);
    await until(() => Boolean(trigger(root)) && !clean(trigger(root)!.getAttribute("aria-label")).includes("geladen"));
    expect(trigger(root)!.getAttribute("aria-label")).toBe("Lieferanten wählen: Alle Lieferanten"); expect(clean(trigger(root)!.textContent)).toContain("Lieferanten");
    await click(trigger(root), 500);
    expect(option(root, "Alle Lieferanten")?.getAttribute("aria-selected")).toBe("true"); expect(option(root, "Signal Ads")).toBeTruthy(); expect(option(root, "OnDialer")).toBeTruthy();
    await click(option(root, "Signal Ads"), 1800);
    expect(trigger(root)!.getAttribute("aria-label")).toBe("Lieferanten wählen: Signal Ads"); expect(option(root, "Signal Ads")?.getAttribute("aria-selected")).toBe("true");
    const key = (await call("leadops.dashboardSuppliers")).suppliers.find((row: { name: string }) => row.name === "Signal Ads").key as string;
    expect(JSON.parse(window.localStorage.getItem("tanesco.dashboard-suppliers") ?? "[]")).toEqual([key]);
    await until(() => clean(root.querySelector(".pulse-head h2")?.textContent).includes("von Signal Ads"));
    expect(clean(root.querySelector(".pulse-head h2")?.textContent)).toContain("· von Signal Ads"); expect(clean(root.querySelector(".pulse-live")?.textContent)).toContain("von Signal Ads");
    expect(root.querySelector(".db-reset")).toBeTruthy(); expect(root.querySelector(".db-reset")!.getAttribute("title")).toBe("Zeitraum, Sparten, Kunden, Lieferanten und „Zeitraum nach“ wie am Anfang");
    // „Ausgelieferte Leads“ zeigt die Zahl nur dieses Lieferanten
    const stats = await call("leadops.statistics", { from: new Date(0), until: new Date(Date.now() + 86_400_000), suppliers: [key] });
    await until(() => clean(root.querySelector(".db-rail .db-stat strong")?.textContent) === stats.delivered.toLocaleString("de-DE"));
    expect(clean(root.querySelector(".db-rail .db-stat strong")?.textContent)).toBe(stats.delivered.toLocaleString("de-DE"));
    // neu öffnen: die Wahl ist noch da
    cleanup(); const again = await open("page=Dashboard&period=all", 3200); await until(() => clean(trigger(again)?.getAttribute("aria-label")) === "Lieferanten wählen: Signal Ads");
    expect(trigger(again)!.getAttribute("aria-label")).toBe("Lieferanten wählen: Signal Ads");
    await click(again.querySelector(".db-reset"), 1200);
    expect(trigger(again)!.getAttribute("aria-label")).toBe("Lieferanten wählen: Alle Lieferanten"); expect(window.localStorage.getItem("tanesco.dashboard-suppliers")).toBeNull();
  }, 60_000);

  it("Lead-Karte: Klick auf ein Gebiet zeigt die Leads mit Namen, Ort und Käufer – ein Klick öffnet den Lead", async () => {
    const root = await open("page=Dashboard&period=all", 3200);
    await until(() => root.querySelectorAll(".lead-map-zone").length > 0);
    expect(clean(root.querySelector(".lead-map-panel .panel-title p")?.textContent)).toContain("und den Leads mit Namen");
    const zone = Array.from(root.querySelectorAll<SVGGElement>(".lead-map-zone")).sort((a, b) => Number(b.querySelector("text")?.textContent ?? 0) - Number(a.querySelector("text")?.textContent ?? 0))[0];
    await click(zone, 1500);
    await until(() => root.querySelectorAll(".lead-map-lead-list li").length > 0);
    const box = root.querySelector(".lead-map-leads")!; expect(clean(box.querySelector(".lead-map-leads-head")?.textContent)).toMatch(/^Leads in diesem Gebiet ?[\d.]+$/);
    const total = Number(clean(box.querySelector(".lead-map-leads-head b")?.textContent).replace(/\./g, ""));
    const items = Array.from(box.querySelectorAll<HTMLButtonElement>(".lead-map-lead-list li button")); expect(items.length).toBe(Math.min(total, 200));
    const plz2 = clean(root.querySelector(".lead-map-detail .eyebrow")?.textContent).replace("PLZ-GEBIET ", "");
    for (const item of items.slice(0, 5)) {
      const name = clean(item.querySelector(".lead-map-lead-text strong")?.textContent); expect(name.length).toBeGreaterThan(1);
      const publicId = clean(item.querySelector(".lead-map-lead-text small")?.textContent).split(" · ").pop()!; const lead = table("leads").find((row) => row.publicId === publicId)!;
      expect(lead).toBeTruthy(); expect(String(lead.postcode).slice(0, 2)).toBe(plz2);
      expect(clean(item.querySelector(".lead-map-lead-to")?.textContent)).toMatch(/^(an|angeboten an) \S/);
    }
    const first = items[0]; const firstId = clean(first.querySelector(".lead-map-lead-text small")?.textContent).split(" · ").pop()!;
    await click(first, 1500);
    expect(new URLSearchParams(window.location.search).get("page")).toBe("Leads"); expect(new URLSearchParams(window.location.search).get("lead")).toBe(firstId);
  }, 60_000);

  it("Auslieferungen: am Pfeil nach jeder Station steht, wann der Lead weitergeht – Dublette immer, der ganze Satz beim Drüberfahren", async () => {
    const chains = await call("leadops.listDeliveryChains") as Array<{ id: number; orderId: number | null; status: string; stops: Array<{ id: number; position: number; active: boolean; passOn: PassOn[] }> }>;
    expect(chains.some((chain) => chain.stops.length > 0)).toBe(true);
    for (const chain of chains) for (const stop of chain.stops) expect(stop.passOn[0]).toEqual({ key: "dublette", label: "Dublette", detail: "der Kunde den Kontakt schon hat" });
    const root = await open("page=Bestellungen&overview=1"); await until(() => root.querySelectorAll(".order-route").length > 0);
    const notes = Array.from(root.querySelectorAll<HTMLElement>(".order-route-pass")); expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) { expect(clean(note.querySelector(".order-route-why small")?.textContent)).toBe("weiter bei"); expect(clean(note.querySelector(".order-route-why i")?.textContent)).toBe("Dublette"); expect(note.getAttribute("title")).toMatch(/^(Weiter zur nächsten Station|Der Lead verlässt die Kette), wenn der Kunde den Kontakt schon hat \(Dublette\)/); }
    // eine Auslieferung genau: der Satz am letzten Pfeil kommt aus den Gründen ihrer letzten Station
    // eine Auslieferung mit genau einer Kette (eine Sparte), eingeschaltet, alle Stationen an
    const chain = chains.find((row) => row.orderId && row.status === "aktiv" && row.stops.length > 0 && row.stops.every((stop) => stop.active) && chains.filter((other) => other.orderId === row.orderId).length === 1)!; expect(chain).toBeTruthy();
    const order = table("orders").find((row) => row.id === chain.orderId)!;
    const row = Array.from(root.querySelectorAll<HTMLElement>(".order-stream-row")).find((node) => node.textContent?.includes(String(order.orderNumber)))!;
    const line = row.querySelector<HTMLElement>(".order-route-line")!; expect(line.querySelectorAll(".order-route-chip").length).toBe(chain.stops.length);
    const last = [...chain.stops].sort((a, b) => a.position - b.position).at(-1)!;
    const lastNote = Array.from(line.querySelectorAll<HTMLElement>(".order-route-pass")).at(-1)!; expect(lastNote.getAttribute("title")).toBe(passOnSentence(last.passOn, true));
    expect(Array.from(lastNote.querySelectorAll(".order-route-why i")).map((node) => clean(node.textContent))).toEqual(last.passOn.map((item) => item.label));
    expect(clean(line.querySelector(".order-route-end span")?.textContent)).toMatch(/^(sonst |Kette ausgeschaltet|keine eingeschaltete Station)/); // das Ende steht weiter für sich
  }, 60_000);
});
