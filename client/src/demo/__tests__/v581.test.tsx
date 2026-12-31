import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";
import { weekStartOf } from "../../../../shared/invoices";

/**
 * Version 581 – Dashboard (Bilder vom 30.12.): Kunden in den Umsatz-Kacheln neu („besser lesbar … nicht so viel Kleinkram“), Auslieferungsverteilung ohne leere
 * Zeilen und mit den Kunden dieser Woche („Enpal wird angezeigt, obwohl die gar keine Leads bekommen haben, und Hyper fehlt“), „Gesamt“ als Band.
 * Zahlen und Namen der Vorschau, dazu erfundene.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 100) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

describe("Version 581 – Kunden-Zeilen, Zeilen der Auslieferungsverteilung, „Gesamt“ als Band", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Umsatz-Kacheln: je Kunde Name, darunter groß die Leads und der Umsatz, die Kategorien als Schilder, eine Zeile validiert/angekommen", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => root.querySelectorAll(".db-rail .db-cust-row .db-cust-figs").length > 1);
    const rows = Array.from(root.querySelectorAll<HTMLElement>(".db-rail .db-cust-row")); expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      const kids = Array.from(row.children).map((node) => node.className);
      expect(kids.indexOf("db-cust-name")).toBeGreaterThanOrEqual(0); expect(kids.indexOf("db-cust-figs")).toBeGreaterThan(kids.indexOf("db-cust-name"));
      expect(clean(row.querySelector(".db-cust-figs .db-cust-money")?.textContent)).toMatch(/^-?[\d.]+,\d\d €$/);
      const count = row.querySelector(".db-cust-figs .db-cust-leads > b");
      if (count) { expect(clean(row.querySelector(".db-cust-leads")?.textContent)).toMatch(/^[\d.]+ Leads?$/); expect(clean(row.querySelector(".db-cust-word")?.textContent)).toMatch(/^Leads?$/); }
      else expect(clean(row.querySelector(".db-cust-leads")?.textContent)).toBe("Geld für Leads aus früheren Zeiträumen");
      const cats = row.querySelector(":scope > .db-split-whom-cats"); if (cats) for (const chip of Array.from(cats.querySelectorAll(".db-whom-chip"))) expect(clean(chip.textContent)).toMatch(/^[\d.]+ \S+/);
      const meta = row.querySelector(":scope > .db-cust-meta"); if (meta) expect(meta.querySelector(".db-cust-paid, .db-whom-arrived")).toBeTruthy();
    }
    expect(root.querySelector(".db-rail .db-cust-row:not(.is-firms):not(.is-platforms)")).toBeNull();
  }, 60_000);

  it("„Gesamt“ als Band: über jeder Zahl steht, was sie ist", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot.db-total-band td[data-label]")));
    const labels = Array.from(root.querySelectorAll<HTMLElement>("#dashboard-bestellverteilung tfoot.db-total-band td")).map((cell) => cell.dataset.label);
    expect(labels).toEqual(["Beim Käufer angekommen", "Dubletten", "Abgelehnt", "Storno", "Umsatz", "Kontingent diese Woche" /* v584: ganz rechts */]);
    expect(clean(root.querySelector("#dashboard-bestellverteilung tfoot.db-total-band th")?.textContent)).toMatch(/^Gesamt/);
    // die Zeilen darüber tragen keine Beschriftung
    expect(root.querySelector("#dashboard-bestellverteilung tbody td[data-label]")).toBeNull();
  }, 60_000);

  it("Auslieferungsverteilung: ein Kunde nur mit einem übersprungenen Versuch steht nicht da; ein Kunde mit Leads in dieser Woche steht auch im kurzen Zeitraum da (mit 0)", async () => {
    await callProcedure("auth.me", undefined);
    const tenantId = table("leads")[0].tenantId; const lead = table("leads")[0]; const weekStart = weekStartOf(new Date());
    insert(getStore(), "leadDeliveries", { tenantId, leadId: lead.id, orderId: null, buyerName: "V581 Aktiv Beispiel", unitPrice: "45.00", result: "angenommen", occurredAt: new Date(weekStart.getTime() + 60_000) });
    insert(getStore(), "leadDeliveries", { tenantId, leadId: lead.id, orderId: null, buyerName: "V581 Ohne Beispiel", unitPrice: "0.00", result: "übersprungen", skipReason: "Für diesen Käufer fehlt die Schnittstelle (erfunden).", occurredAt: new Date(Date.now() - 30_000) });
    const stats = await callProcedure("leadops.orderDeliveryStatistics", { from: new Date(Date.now() - 60_000), until: new Date(Date.now() + 60_000) }) as { rows: Array<{ buyerName: string; accepted: number; revenue: number }>; totals: { accepted: number } };
    expect(stats.rows.filter((row) => row.buyerName === "V581 Ohne Beispiel")).toHaveLength(0);
    const active = stats.rows.filter((row) => row.buyerName === "V581 Aktiv Beispiel"); expect(active).toHaveLength(1); expect(active[0]).toMatchObject({ accepted: 0, revenue: 0 });
    expect(stats.totals.accepted).toBe(stats.rows.reduce((sum, row) => sum + row.accepted, 0));
    const week = await callProcedure("leadops.orderDeliveryStatistics", { from: weekStart }) as { rows: Array<{ buyerName: string; accepted: number }> };
    expect(week.rows.find((row) => row.buyerName === "V581 Aktiv Beispiel")).toMatchObject({ accepted: 1 });
  }, 60_000);
});

/**
 * Version 581 – API Controlling (Bild vom 30.12., 12:37): „nicht Tracking, sondern Nachlieferung … Lieferung und Kontingent voll ist ja irgendwo das Gleiche …
 * kombiniere es sinnhaft zu einem Menüpunkt“ – ein Kasten „Nachlieferung“ mit „Wartet noch“ und „Nachgeliefert“.
 */
describe("Version 581 – API Controlling → „Nachlieferung“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });
  const parts = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLButtonElement>(".nl-parts .nl-part"));

  it("vier Kästen; die alte Adresse von „Kontingent voll“ öffnet „Nachlieferung“ → „Wartet noch“; die Zahlen wie die Abfragen; Wechsel zu „Nachgeliefert“", async () => {
    window.history.replaceState(null, "", "/?page=API-Fehler&reiter=kontingent");
    const view = renderApp(); const root = view.container;
    await until(() => root.querySelectorAll(".ac-areas .ac-area").length === 4 && parts(root).length === 2);
    expect(Array.from(root.querySelectorAll(".ac-areas .ac-area")).map((node) => clean(node.querySelector("span")?.textContent))).toEqual(["API-Fehler", "Nicht ausgeliefert", "Nachlieferung", "Fehlgeschlagene Gespräche"]);
    const area = root.querySelector<HTMLButtonElement>(".ac-areas .ac-area.is-nachlieferung")!; expect(area.getAttribute("aria-selected")).toBe("true");
    expect(parts(root).map((node) => clean(node.querySelector("span")?.textContent))).toEqual(["Wartet noch", "Nachgeliefert"]);
    expect(parts(root)[0].getAttribute("aria-selected")).toBe("true"); expect(parts(root)[1].getAttribute("aria-selected")).toBe("false");
    await until(() => Boolean(root.querySelector('.af-panel[aria-label="Kontingent voll"]')));
    expect(root.querySelector(".tr-panel")).toBeNull();
    const waiting = await callProcedure("leadops.quotaFullOverview", undefined) as { total: number };
    const tracked = await callProcedure("leadops.deliveryTracking", { period: "7" }) as { total: number };
    await until(() => clean(parts(root)[1].querySelector(".nl-part-count")?.textContent) !== "–" && clean(area.querySelector(".ac-area-count")?.textContent) !== "–");
    expect(clean(area.querySelector(".ac-area-count")?.textContent)).toBe(waiting.total.toLocaleString("de-DE"));
    expect(clean(parts(root)[0].querySelector(".nl-part-count")?.textContent)).toBe(waiting.total.toLocaleString("de-DE"));
    expect(clean(parts(root)[1].querySelector(".nl-part-count")?.textContent)).toBe(tracked.total.toLocaleString("de-DE"));
    if (tracked.total) expect(clean(area.querySelector("small")?.textContent)).toBe(`warten auf Platz beim Kunden · ${tracked.total.toLocaleString("de-DE")} in 7 Tagen nachgeliefert`);
    await act(async () => { fireEvent.click(parts(root)[1]); }); await settle(800);
    const params = new URLSearchParams(window.location.search); expect(params.get("reiter")).toBe("nachlieferung"); expect(params.get("teil")).toBe("nachgeliefert");
    await until(() => Boolean(root.querySelector(".tr-panel")));
    expect(root.querySelector(".tr-panel")?.getAttribute("aria-label")).toBe("Nachgeliefert"); expect(root.querySelector('.af-panel[aria-label="Kontingent voll"]')).toBeNull();
    expect(parts(root)[1].getAttribute("aria-selected")).toBe("true");
  }, 60_000);

  it("die alte Adresse von „Tracking“ öffnet „Nachgeliefert“; „Nicht ausgeliefert“ führt zu „Wartet noch“", async () => {
    window.history.replaceState(null, "", "/?page=API-Fehler&reiter=tracking");
    const view = renderApp(); const root = view.container;
    await until(() => Boolean(root.querySelector(".tr-panel")));
    expect(parts(root)[1].getAttribute("aria-selected")).toBe("true"); expect(root.querySelector(".ac-areas .ac-area.is-nachlieferung")?.getAttribute("aria-selected")).toBe("true");
    cleanup();
    // ein Lead wartet auf ein volles Kontingent: unter „Nicht ausgeliefert“ steht der Weg zu „Nachlieferung“
    const lead = table("leads").find((row) => row.status === "genehmigt")!; expect(lead).toBeTruthy();
    lead.metadata = { ...(lead.metadata ?? {}), quotaWait: { accountId: 1, buyerUserId: 1, categoryId: lead.categoryId, since: new Date().toISOString(), who: "V581 Beispiel GmbH" } };
    window.history.replaceState(null, "", "/?page=API-Fehler&reiter=nicht_ausgeliefert");
    const again = renderApp(); const page = again.container;
    await until(() => /auf ein volles Kontingent/.test(page.textContent ?? ""));
    const link = Array.from(page.querySelectorAll<HTMLButtonElement>(".af-head p .ac-link")).find((node) => clean(node.textContent) === "„Nachlieferung“")!; expect(link).toBeTruthy();
    await act(async () => { fireEvent.click(link); }); await settle(800);
    const params = new URLSearchParams(window.location.search); expect(params.get("reiter")).toBe("nachlieferung"); expect(params.get("teil")).toBe("wartet");
    await until(() => Boolean(page.querySelector('.af-panel[aria-label="Kontingent voll"]')));
    expect(parts(page)[0].getAttribute("aria-selected")).toBe("true");
  }, 60_000);
});
