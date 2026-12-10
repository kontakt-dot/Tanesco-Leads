import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { orderRoutes, passOnOverview, type PassOn } from "../../../../shared/order-route";

/**
 * Version 447 – Vorschau. Wünsche vom 07.12. zur Zeile „Lieferkette“ der Auslieferungen: „Wieso stehen hier so viele Dinge bei den
 * Weitergaben?“ – „Schreib es einfacher und übersichtlicher“. Am Pfeil steht nichts mehr; einmal unter der Kette steht, wann ein Lead zur
 * nächsten Station weitergeht („Jede Station: …“, „Station 1 zusätzlich: …“). Alle Namen der Vorschau sind erfunden.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 50) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
type Chain = { id: number; orderId: number | null; categoryId: number; status: string; exhaustedAction?: string | null; stops: Array<{ id: number; position: number; buyerName: string; buyerUserId: number | null; unitPrice: string | number; active: boolean; orderStop: boolean; maxLeads: number | null; passOn: PassOn[] }> };

/** Was die Zeile einer Auslieferung zeigt – wie die Oberfläche es rechnet */
async function expected(order: Row) {
  const chains = await call("leadops.listDeliveryChains") as Chain[]; const categories = await call("leadops.listCategories") as Array<{ id: number; name: string }>;
  const categoryIds = Array.isArray(order.categoryIds) ? order.categoryIds.filter((id: unknown): id is number => typeof id === "number") : [order.categoryId];
  const routes = orderRoutes(chains.filter((chain) => chain.orderId === order.id), categoryIds);
  return passOnOverview(routes, routes.map((route) => route.categoryIds.map((id) => categories.find((category) => category.id === id)?.name ?? "Kategorie").join(", ")));
}
const shown = (row: Element) => Array.from(row.querySelectorAll<HTMLElement>(".order-route-rule")).map((line) => [clean(line.querySelector("b")?.textContent), Array.from(line.querySelectorAll<HTMLElement>(".order-route-reason")).map((item) => clean(item.textContent))]);
const rowOf = (root: Element, order: Row) => Array.from(root.querySelectorAll<HTMLElement>(".order-stream-row")).find((node) => node.textContent?.includes(String(order.orderNumber)));

beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

describe("v447 – Auslieferungen: wann ein Lead zur nächsten Station geht, einfach und einmal", () => {
  it("unter der Kette „Wann ein Lead weitergeht“ – „Jede Station“ zuerst, am Pfeil kein Text", async () => {
    const root = await open("page=Bestellungen&overview=1"); await until(() => root.querySelectorAll(".order-route-rules").length > 0);
    expect(root.querySelectorAll(".order-route-why").length).toBe(0);
    for (const arrow of Array.from(root.querySelectorAll<HTMLElement>(".order-route-pass"))) expect(clean(arrow.textContent)).toBe("");
    const boxes = Array.from(root.querySelectorAll<HTMLElement>(".order-route-rules")); expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) expect(clean(box.querySelector(".order-route-rules-head")?.textContent)).toBe("Wann ein Lead weitergeht");
    let compared = 0;
    for (const order of table("orders")) {
      const row = rowOf(root, order); if (!row?.querySelector(".order-route-rules")) continue;
      const lines = await expected(order); expect(shown(row)).toEqual(lines.map((line) => [`${line.where}:`, line.items.map((item) => item.text)]));
      const reasons = Array.from(row.querySelectorAll<HTMLElement>(".order-route-reason")); expect(reasons.map((node) => node.getAttribute("title"))).toEqual(lines.flatMap((line) => line.items.map((item) => item.title)));
      if (lines.length > 1 && lines[0].where === "Jede Station") expect(lines.slice(1).every((line) => line.where.endsWith(" zusätzlich"))).toBe(true);
      compared += 1;
    }
    expect(compared).toBeGreaterThan(0);
  }, 60_000);

  it("nur „Dublette“ geht nach einer Reklamation weiter – an jeder Station: eine Zeile „Jede Station“ statt Stichwörter an jedem Pfeil", async () => {
    // eine Auslieferung mit eingeschalteter Kette und mindestens zwei eingeschalteten Stationen
    const chains = await call("leadops.listDeliveryChains") as Chain[];
    const chain = chains.find((row) => row.orderId && row.status === "aktiv" && row.stops.filter((stop) => stop.active).length >= 2)!; expect(chain).toBeTruthy();
    const order = table("orders").find((row) => row.id === chain.orderId)!;
    const reasons = table("reclamationReasons").filter((reason) => reason.active !== false); const dublette = reasons.find((reason) => reason.name === "Dublette")!; expect(dublette).toBeTruthy();
    for (const other of chains.filter((row) => row.orderId === order.id)) for (const stop of other.stops) await call("leadops.saveStopRules", { stopId: stop.id, rules: reasons.map((reason) => ({ reasonId: reason.id, allowed: true, passOn: reason.id === dublette.id })) });
    const lines = await expected(order);
    expect(lines[0].where).toBe("Jede Station"); expect(lines[0].items.map((item) => item.text)).toEqual(expect.arrayContaining(["Käufer hat den Kontakt schon", "Reklamation wegen „Dublette“"]));
    const root = await open("page=Bestellungen&overview=1"); await until(() => root.querySelectorAll(".order-route-rules").length > 0);
    const row = rowOf(root, order)!; expect(row).toBeTruthy();
    expect(shown(row)[0]).toEqual(["Jede Station:", lines[0].items.map((item) => item.text)]);
    const reclaim = Array.from(row.querySelectorAll<HTMLElement>(".order-route-reason")).find((node) => clean(node.textContent) === "Reklamation wegen „Dublette“")!;
    expect(reclaim.getAttribute("title")).toContain("„Kette bearbeiten“ → Station anklicken → „Wenn der Kunde reklamiert“");
    const duplicate = Array.from(row.querySelectorAll<HTMLElement>(".order-route-reason")).find((node) => clean(node.textContent) === "Käufer hat den Kontakt schon")!;
    expect(duplicate.getAttribute("title")).toContain("vor dem Senden");
  }, 60_000);
});
