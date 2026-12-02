import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 428 (02.12.) – Vorschau:
 *  1. „Bau auch noch eine Möglichkeit ein, die tägliche Leadmenge einzustellen – und die Menge pro Kategorie, z. B. 100 WP am Tag und 30 PV am Tag“.
 *  2. „Änder hier noch dieses ‚Nicht zugeordnet‘ um in ‚Manuell ausgeliefert‘“.
 *  3. „Wieso steht hier Rohdaten?“ – im Gespräch ohne Lead steht „Kein Lead“ bzw. „Noch kein Lead“.
 * Alle Namen sind erfunden.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 50) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (node: Element | null | undefined, value: string) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(150); };
const open = async (query: string, wait = 2400) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const button = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => (node.textContent ?? "").trim() === text);
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;

describe("Version 428 – Täglich und je Kategorie, „Manuell ausgeliefert“, „Kein Lead“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Leadmenge „Täglich“ je Kategorie: 100 Wärmepumpe und 30 Photovoltaik am Tag – gespeichert, wieder geöffnet, in der Übersicht je Kategorie", async () => {
    const [first, second] = table("leadCategories"); expect(second).toBeTruthy();
    const created = await call("leadops.createOrder", { name: "V428 Tagesmenge", buyerName: "V428 Käufer", categoryId: first.id, quantity: null, unitPrice: 30, status: "offen" }) as { orderId: number };
    table("orderOperationalConfigs").find((row) => row.orderId === created.orderId)!.categoryIds = [first.id, second.id];
    const root = await open(`page=Bestellungen&orderId=${created.orderId}`);
    await until(() => root.querySelectorAll(".of-qty-modes button").length === 5);
    const modes = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".of-qty-modes button"));
    expect(modes().map((node) => clean(node.textContent))).toEqual(["Einmalig", "Täglich", "Wöchentlich", "Monatlich", "Unbegrenzt"]);
    await click(modes()[1], 300);
    expect(clean(root.querySelector(".of-qty-amount span")?.textContent)).toBe("Leads am Tag"); expect(clean(root.querySelector("#order-quantity-hint")?.textContent)).toContain("pausiert die Auslieferung bis Mitternacht");
    // zwei Kategorien: „Zusammen für alle Kategorien“ oder „Je Kategorie“
    const split = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".of-qty-split button"));
    expect(split().map((node) => clean(node.textContent))).toEqual(["Zusammen für alle Kategorien", "Je Kategorie"]); expect(split()[0].getAttribute("aria-checked")).toBe("true");
    await click(split()[1], 300);
    expect(root.querySelector(".of-qty-modes + .of-qty-amount, .of-qty > .of-qty-amount")).toBeNull(); // die eine Zahl für alle fällt weg
    const inputs = () => Array.from(root.querySelectorAll<HTMLInputElement>(".of-qty-cats input"));
    expect(inputs().map((node) => node.getAttribute("aria-label"))).toEqual([`${first.name}: Leads am Tag`, `${second.name}: Leads am Tag`]);
    expect(clean(root.querySelector("#order-quantity-hint")?.textContent)).toContain("leer heißt: ohne Grenze für diese Kategorie");
    // ohne jede Zahl wird nicht gespeichert
    await click(button(root, "Auslieferung speichern"), 900); expect(table("orderOperationalConfigs").find((row) => row.orderId === created.orderId)!.categoryQuantities ?? null).toBeNull();
    await type(inputs()[0], "100"); await type(inputs()[1], "30");
    await click(button(root, "Auslieferung speichern"), 1200);
    expect(table("orderOperationalConfigs").find((row) => row.orderId === created.orderId)).toMatchObject({ quantityPeriod: "tag", requestedQuantity: 0, categoryQuantities: { [String(first.id)]: 100, [String(second.id)]: 30 } });
    expect(table("orders").find((row) => row.id === created.orderId)!.quantity).toBe(130); // Summe, weil beide Kategorien eine Menge haben
    // wieder geöffnet: „Täglich“, „Je Kategorie“, beide Zahlen
    cleanup(); const again = await open(`page=Bestellungen&orderId=${created.orderId}`); await until(() => again.querySelectorAll(".of-qty-cats input").length === 2);
    expect(clean(Array.from(again.querySelectorAll(".of-qty-modes button")).find((node) => node.getAttribute("aria-checked") === "true")?.textContent)).toBe("Täglich");
    expect(clean(Array.from(again.querySelectorAll(".of-qty-split button")).find((node) => node.getAttribute("aria-checked") === "true")?.textContent)).toBe("Je Kategorie");
    expect(Array.from(again.querySelectorAll<HTMLInputElement>(".of-qty-cats input")).map((node) => node.value)).toEqual(["100", "30"]);
    // Übersicht: je Kategorie „0/100“ und „0/30“
    cleanup(); const overview = await open(`page=Bestellungen&orderId=${created.orderId}&overview=1`, 2200);
    await until(() => Array.from(overview.querySelectorAll(".order-stream-row")).some((node) => node.textContent?.includes("V428 Tagesmenge")));
    const row = Array.from(overview.querySelectorAll<HTMLElement>(".order-stream-row")).find((node) => node.textContent?.includes("V428 Tagesmenge"))!;
    const chips = Array.from(row.querySelectorAll(".order-progress-cats > *")).map((node) => clean(node.textContent));
    expect(chips.some((text) => text.includes("0/100"))).toBe(true); expect(chips.some((text) => text.includes("0/30"))).toBe(true);
  }, 90_000);

  it("Bestellverteilung: die Zeile ohne Bestellung heißt „Manuell ausgeliefert“", async () => {
    const lead = table("leads").find((row) => row.kind !== "vertrieb")!; const now = new Date();
    table("leadDeliveries").push({ id: Math.max(...table("leadDeliveries").map((row) => Number(row.id) || 0)) + 1, tenantId: lead.tenantId, leadId: lead.id, chainId: null, stopId: null, orderId: null, buyerName: "V428 Direktkäufer GmbH", unitPrice: "0", result: "angenommen", skipReason: null, windowEndsAt: null, acceptedAt: now, claimId: null, occurredAt: now });
    const result = await call("leadops.orderDeliveryStatistics", { from: new Date(now.getTime() - 3_600_000), until: new Date(now.getTime() + 3_600_000) });
    expect(result.rows.find((row: Row) => row.buyerName === "V428 Direktkäufer GmbH")).toMatchObject({ orderId: null, orderName: "Manuell ausgeliefert", orderNumber: "Ohne Nummer" }); // seit v429 „Ohne Nummer“
  }, 30_000);

  it("Gespräche: ohne Lead steht „Kein Lead“ (zurückgewiesen) oder „Noch kein Lead“ – nicht mehr „Rohdaten“", async () => {
    const raw = table("rawContacts")[0]; expect(raw).toBeTruthy();
    const calls = table("callRecords").filter((row) => row.status === "bewertet").slice(0, 2); expect(calls).toHaveLength(2);
    const now = new Date();
    Object.assign(calls[0], { leadId: null, rawContactId: raw.id, decision: "zurueckgewiesen", startedAt: now, createdAt: now });
    Object.assign(calls[1], { leadId: null, rawContactId: raw.id, decision: "pruefen", startedAt: new Date(now.getTime() - 60_000), createdAt: new Date(now.getTime() - 60_000) });
    const root = await open("page=Gespräche", 2600);
    await until(() => root.querySelectorAll(".gq-raw").length >= 2);
    const tags = Array.from(root.querySelectorAll<HTMLElement>("tr.gq-call .gq-raw"));
    expect(tags.map((node) => clean(node.textContent))).toEqual(expect.arrayContaining(["Kein Lead", "Noch kein Lead"]));
    expect(tags.find((node) => clean(node.textContent) === "Kein Lead")!.getAttribute("title")).toContain("Zurückgewiesen – daraus ist kein Lead geworden.");
    expect(tags.find((node) => clean(node.textContent) === "Noch kein Lead")!.getAttribute("title")).toContain("Kontakte vom Dialer");
    expect(tags.some((node) => clean(node.textContent) === "Rohdaten")).toBe(false);
  }, 60_000);
});
