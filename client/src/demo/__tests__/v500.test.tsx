import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 500 – Vorschau:
 *  - Auslieferung (Frage vom 13.12.: „wieso sind hier einmal zwei Kategorien und einmal eine Kategorie?“): Zeilen der Lieferkette mit denselben
 *    Käufern sagen unter „Warum getrennt?“, was anders ist.
 *  - Dashboard (Wunsch vom 13.12.: „diese Linien gefallen mir nicht“): Zeilen eines Kunden an einer Leiste mit Punkt, „Ausgeliefert“ mit grüner Leiste
 *    (Anteil) statt rotem Balken.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const clean = (text: string | null | undefined) => String(text ?? "").replace(/\s+/g, " ").trim();

describe("Version 500", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v500.1 Auslieferung: gleiche Käufer, andere Höchstmenge – zwei Zeilen, darunter „Warum getrennt?“", async () => {
    // Die Bestellung „Aroundhome“ der Vorschau: zwei Kategorien, beide Ketten nur mit Station 1 – zuerst eine Zeile „Alle Kategorien“
    const chain = table("deliveryChains").find((row) => row.name === "Aroundhome Haustür")!; const order = table("orders").find((row) => row.id === chain.orderId)!;
    const sibling = table("deliveryChains").find((row) => row.orderId === order.id && row.id !== chain.id)!;
    const station = table("deliveryStops").find((row) => row.chainId === sibling.id && Number(row.position) === 1)!;
    await callProcedure("leadops.updateChainStop", { id: station.id, maxLeads: 300 });
    const root = await open("page=Bestellungen&overview=1"); await until(() => root.querySelectorAll(".order-route").length > 0);
    const row = Array.from(root.querySelectorAll<HTMLElement>(".order-stream-row")).find((node) => node.textContent?.includes(String(order.orderNumber)))!;
    const lines = Array.from(row.querySelectorAll<HTMLElement>(".order-route-line")); expect(lines).toHaveLength(2);
    const name = (categoryId: number) => String(table("leadCategories").find((item) => item.id === categoryId)!.name);
    const why = lines.map((line) => clean(line.querySelector(".order-route-split")?.textContent));
    expect(why).toContain(`Warum getrennt? Anders als bei „${name(chain.categoryId)}“: Station 1 bekommt hier höchstens 300 Leads.`);
    expect(why).toContain(`Warum getrennt? Anders als bei „${name(sibling.categoryId)}“: Station 1 hat hier keine Höchstmenge.`);
  }, 60_000);

  it("v500.2 Dashboard: Zeilen eines Kunden an der Leiste, „Ausgeliefert“ mit grüner Leiste statt rotem Balken", async () => {
    const root = await open("page=Dashboard&period=all", 3200); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tbody.db-group")));
    const section = root.querySelector<HTMLElement>("#dashboard-bestellverteilung")!;
    expect(section.querySelector("table .dash-bar")).toBeNull(); // kein Balken mehr links neben der Zahl
    const group = Array.from(section.querySelectorAll("tbody.db-group")).find((body) => !body.classList.contains("is-single"))!; expect(group).toBeTruthy();
    for (const tr of Array.from(group.querySelectorAll("tr.db-group-row"))) { const first = tr.querySelector("td")!; expect(first.className).toBe("db-tree"); expect(first.querySelector(".db-tree-line")).toBeTruthy(); expect(clean(first.textContent)).toBe(""); }
    // Summe des Kunden: unter „gesamt · x %“ die Leiste mit genau diesem Anteil
    const head = group.querySelector("tr.db-group-head")!; const cell = head.querySelector("td.num.db-center")!;
    const share = clean(cell.querySelector(".db-total-word")?.textContent).match(/([\d.,]+) %/); const meter = cell.querySelector<HTMLElement>(".db-acc-meter i");
    expect(share).toBeTruthy(); expect(meter).toBeTruthy(); expect(cell.querySelector(".db-acc-meter")!.getAttribute("aria-hidden")).toBe("true");
    const percent = Number(share![1].replace(/\./g, "").replace(",", ".")); expect(Math.abs(parseFloat(meter!.style.width) - Math.max(3, percent))).toBeLessThanOrEqual(1); // Text mit einer Nachkommastelle, Leiste gerundet
    for (const tr of Array.from(group.querySelectorAll("tr.db-group-row"))) expect(tr.querySelector(".db-acc-meter")).toBeNull(); // die Zeilen darunter ohne Anteil – ohne Leiste
  }, 60_000);
});
