import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";

/**
 * Version 422 – Bestellung ohne Mengengrenze: „Unbegrenzt“ nur einmal, statt gestreiftem Balken und ∞ der Verlauf der letzten 14 Tage;
 * Bestellverteilung: „Dublette“ und „Abgelehnt“ getrennt, Lieferant und Sparte in einer Spalte. Alle Namen sind die erfundenen der Vorschau.
 */
function providers(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = providers(<DemoApp />); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

/** Eine Bestellung ohne Mengengrenze mit Lieferungen heute und vor drei Tagen, dazu eine Dublette und eine andere Absage. */
function setup() {
  const order = table("orders").find((row) => !row.quantity) ?? table("orders")[0]; order.quantity = null; order.status = "aktiv";
  const leadsOfCategory = table("leads").filter((row) => row.categoryId === order.categoryId);
  const [lead, known, other] = leadsOfCategory;
  const delivery = (leadId: number, result: string, at: Date) => insert(getStore(), "leadDeliveries", { tenantId: table("tenants")[0].id, leadId, chainId: null, stopId: null, orderId: order.id, buyerName: order.buyerName, unitPrice: "25.00", result, skipReason: null, occurredAt: at, acceptedAt: null, windowEndsAt: null, claimId: null });
  delivery(lead.id, "angenommen", new Date()); delivery(lead.id, "angenommen", new Date()); delivery(lead.id, "angeboten", new Date(Date.now() - 3 * 86_400_000));
  known.metadata = { ...(known.metadata ?? {}), partnerDuplicate: { buyerName: order.buyerName, at: new Date().toISOString(), status: 400, message: "4032: Sorry, we already know this lead" } };
  delivery(known.id, "abgelehnt", new Date()); delivery(other.id, "abgelehnt", new Date());
  return order;
}

describe("Version 422 – unbegrenzte Bestellung und Bestellverteilung", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Bestellungen: Tageswerte wie am Server; die Kachel zeigt den Verlauf, „Unbegrenzt“ nur einmal, kein Balken", async () => {
    const order = setup();
    const listed = (await call("leadops.listOrders", {})).find((row: Row) => row.id === order.id);
    expect(listed.recentDaily).toHaveLength(14); expect(listed.recentDaily[13]).toBe(2); expect(listed.recentDaily[10]).toBe(1);
    const root = await open("page=Bestellungen&overview=1&ansicht=kacheln");
    await until(() => Boolean(root.querySelector(".order-card .order-pulse")));
    const card = Array.from(root.querySelectorAll<HTMLElement>(".order-card")).find((node) => node.querySelector(".order-pulse"))!;
    expect(card).toBeTruthy(); expect(card.querySelector(".order-bar")).toBeNull();
    const progress = clean(card.querySelector(".order-card-progress")!.textContent);
    expect(progress.match(/unbegrenzt/gi)).toHaveLength(1); expect(progress).toContain("Menge unbegrenzt"); expect(progress).toContain("Lieferung in Echtzeit"); expect(progress).not.toContain("in 14 Tagen"); // v423: oben die Gesamtmenge
    const pulse = card.querySelector<HTMLElement>(".order-pulse")!;
    expect(pulse.getAttribute("role")).toBe("img"); expect(pulse.getAttribute("aria-label")).toMatch(/^Letzte 14 Tage: 3 Leads/);
    expect(pulse.className).toContain("is-live"); expect(pulse.querySelector("svg .order-pulse-line")).toBeTruthy();
  }, 60_000);

  it("Bestellverteilung: Spalten „Dublette“ und „Abgelehnt“, Lieferant & Kategorie in einer Spalte; die Summe trennt richtig", async () => {
    setup();
    // v474: ohne Grenzen – genau so fragt die Seite „API-Fehler“ mit „Gesamter Zeitraum“. Bis v473 hieß es hier „bis jetzt“: Morgens lagen
    // Beispiel-Lieferungen von später am selben Tag noch in der Zukunft – die Seite zählte sie mit, die Abfrage hier nicht (63 statt 62).
    const stats = await call("leadops.orderDeliveryStatistics", {});
    expect(stats.totals.duplicates).toBe(1); expect(stats.totals.rejected).toBeGreaterThanOrEqual(2);
    const root = await open("page=Dashboard&period=all", 3500); // „Gesamt“ – wie die Abfrage oben ohne Zeitraum
    await until(() => Boolean(root.querySelector(".db-orders tfoot")));
    const heads = Array.from(root.querySelectorAll(".db-orders thead th")).map((node) => clean(node.textContent));
    // v476 (Wunsch vom 10.12.: „Dublette und Abgelehnt sollen wieder ins Dashboard rein“): wieder neben „Ausgeliefert“ – von v472 bis v475 standen sie unter „API-Fehler“ → „Push-Versuche“
    expect(heads.slice(0, 14)).toEqual(["Kunde" /* seit v469 je Kunde */, "Lieferant", "Auslieferung", "Lead-Kategorie" /* v492 */, "Beim Käufer angekommen", "Nicht genommen", "Rückmeldung und Geld", "Kontingent" /* v527; v584: ganz rechts */, "Ausgeliefert", "Dublette", "Abgelehnt", "Storno", "Umsatz", "diese Woche" /* v527: Kontingent – v584: ganz rechts */]); /* v480: drei Blöcke; v481: ohne Reklamiert und Übrig */ expect(heads).not.toContain("Kategorie"); expect(heads).not.toContain("Gepusht"); expect(heads).not.toContain("Annahme");
    expect(root.querySelector(".db-orders tbody td.db-col-order .db-order-name")).toBeTruthy(); // v492: die Auslieferung in ihrer eigenen Spalte
    const total = (index: number) => Number(clean(root.querySelectorAll(".db-orders tfoot td:not(.db-quota-cell)" /* v527 */)[index]?.querySelector("b")?.textContent).replace(/\D/g, "")) || 0; // Summe: Ausgeliefert, Dublette, Abgelehnt … (v481: die Zahl – darunter steht ihr Anteil)
    const shown = await call("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }); // „Gesamt“ zählt bis jetzt – Beispiel-Lieferungen von später am Tag noch nicht
    expect(total(0)).toBe(shown.totals.accepted); expect(total(1)).toBe(shown.totals.duplicates); expect(shown.totals.duplicates).toBe(1); expect(total(2)).toBe(shown.totals.rejected - shown.totals.duplicates); // v480: Dublette und Abgelehnt im zweiten Block; v481: gleich neben Ausgeliefert
  }, 60_000);
});
