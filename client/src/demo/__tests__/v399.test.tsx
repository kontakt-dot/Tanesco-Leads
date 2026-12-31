import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createTRPCClient } from "@trpc/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppRouter } from "../../../../server/routers";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { buyerGroupKey, groupOrderRows, type OrderGroupRow } from "../../../../shared/order-groups";
import { categoryRanker } from "../../../../shared/category-order";

/**
 * Version 399 – Produkte lassen sich wieder anlegen (das leere Gebietspreis-Feld eines fest vorgegebenen Gebiets ging als „keine Zahl“ mit,
 * der Server lehnte ab: „geoPrices 1 – price fehlt.“ – die Vorschau prüft solche Eingaben jetzt genauso), die Kachel „Ausgelieferte Leads“
 * zeigt die Lead-Kategorien, und das Menü „Neuer Vertrag“ wird vom Seitenkopf nicht mehr abgeschnitten.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (node: Element | null | undefined, value: string, wait = 300) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const open = async (query: string, wait = 1800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const button = (root: ParentNode, label: string | RegExp) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => typeof label === "string" ? clean(node.textContent) === label : label.test(clean(node.textContent)));
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const param = (name: string) => new URLSearchParams(window.location.search).get(name);
const field = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLLabelElement>("label.pd-field")).find((node) => clean(node.querySelector(":scope > span")?.textContent) === label)!.querySelector<HTMLInputElement>("input,select,textarea")!;

describe("Version 399 – Produkte anlegen, Kategorien im Dashboard, Menü im Seitenkopf", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { localStorage.removeItem("tanesco.dashboard-categories"); localStorage.removeItem("tanesco.dashboard-period"); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Neues Produkt wie im Bild (Paket, Gebiet fest bundesweit) lässt sich anlegen (mit Käufer); „keine Zahl“ in einer Aktion lehnt auch die Vorschau ab", async () => {
    const root = await open("page=Produkte", 2000); await until(() => root.querySelectorAll(".pd-row").length > 0);
    await click(button(root, /Neues Produkt/), 900); await until(() => Boolean(root.querySelector(".pd-editor")));
    await type(field(root, "Name"), "solar"); await type(field(root, "Lead-Preis (EUR je Lead)"), "49");
    await click(button(root, /Käufer zuweisen/), 300); await type(root.querySelector('input[aria-label="Käufer suchen"]'), "Vektor", 300); await click(button(root.querySelector(".pd-picker")!, /Zuweisen/), 300);
    await click(button(root, "Erstellen"), 1200); await until(() => Boolean(param("productId")));
    expect(Array.from(document.querySelectorAll("[data-sonner-toast]")).map((node) => clean(node.textContent)).join(" ")).not.toMatch(/geoPrices|Gebietspreis|keine gültige Zahl/);
    const created = table("products").find((row) => row.name === "solar")!;
    expect(created).toMatchObject({ price: "49.00", selfServiceGeo: false, geoScope: "nationwide", status: "aktiv" }); expect(created.geoPrices ?? []).toEqual([]);
    // „keine Zahl“ in einer Aktion: die Vorschau lehnt sie ab wie der echte Server – mit einem verständlichen Satz
    const client = createTRPCClient<AppRouter>({ links: [localDemoLink()] });
    await expect(client.leadops.saveShopProduct.mutate({ name: "kaputt", description: null, categoryId: created.categoryId, price: 10, minQuantity: 1, maxQuantity: null, paymentModel: "prepaid", allowOpenEnded: false, selfServiceGeo: false, geoCountry: "DE", geoScope: "nationwide", geoPostalCode: null, geoRadiusKm: null, geoZones: [], geoPrices: [{ scope: "nationwide", price: Number.NaN }] }))
      .rejects.toThrow("Gebietspreis 1 – Preis ist keine gültige Zahl. (Vorschau: Der echte Server lehnt diese Eingabe ab.)");
    expect(table("products").some((row) => row.name === "kaputt")).toBe(false);
  }, 60_000);

  it("Dashboard: unter „Ausgelieferte Leads“ stehen die Lead-Kategorien mit ihrer Zahl – seit v408 je Seite (an Firmenkunden, an Plattformen), die stärkste zuerst, höchstens drei, der Rest als „+ n weitere“", async () => {
    // derselbe Zeitraum wie im Dashboard („Gesamt“ = bis jetzt) – sonst zählten Auslieferungen später am Tag schon mit (je nach Uhrzeit des Laufs)
    const before = new Date();
    const root = await open("page=Dashboard&period=all", 2500); await until(() => root.querySelectorAll(".db-rail .db-cust-row").length > 1);
    const split = await callProcedure("leadops.revenueSplit", { from: new Date(0), until: before }) as { companyByCategory: Array<{ categoryId: number | null; leads: number }>; platformByCategory: Array<{ categoryId: number | null; leads: number }> };
    const nameOf = (id: number | null) => table("leadCategories").find((row) => row.id === id)?.name ?? "Ohne Kategorie";
    const tile = root.querySelector(".db-rail .db-stat")!; expect(clean(tile.querySelector(".db-stat-label")?.textContent)).toBe("Ausgelieferte Leads");
    const parts = Array.from(tile.querySelectorAll<HTMLElement>(".db-split .db-split-part")); expect(parts).toHaveLength(2);
    const sides = [split.companyByCategory, split.platformByCategory]; expect(sides[0].length).toBeGreaterThan(1); expect(sides[1].length).toBeGreaterThan(0);
    // v481 (Wunsch vom 10.12.: „Schreib hinter 245 Leads und 127 Leads, wie viele PV und WP – nicht unten alles zusammen“): je Kunde hinter seiner Zahl, keine Schilder mehr darunter
    for (let index = 0; index < 2; index += 1) {
      const rows = sides[index]; expect(parts[index].querySelector(".db-split-cats")).toBeNull();
      // jeder Lead hat eine Sparte: zusammen genau die Zahl dieser Seite
      expect(rows.reduce((sum, row) => sum + row.leads, 0)).toBe(Number(clean(parts[index].querySelector("b")?.textContent).replace(/\./g, "")));
      // v570: die Kunden stehen in ihren Umsatz-Kacheln (Firmenkunden, Plattformen) – je Zeile seine Leads mit ihren Sparten
      const lines = Array.from(root.querySelectorAll(".db-rail .db-stat")[index + 1].querySelectorAll(".db-cust-row")).filter((row) => row.querySelector(".db-cust-leads > b")); expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) {
        const leads = Number(clean(line.querySelector(".db-cust-leads > b")?.textContent).replace(/\D/g, ""));
        const counts = clean(line.querySelector(".db-split-whom-cats")?.textContent).split(" · ").map((part) => Number(part.replace(/^([\d.]+).*$/, "$1").replace(/\./g, "")));
        expect(counts.reduce((sum, value) => sum + value, 0), clean(line.textContent)).toBe(leads); // je Kunde: seine Sparten ergeben seine Zahl
      }
    }
    // die anderen Kacheln bekommen keine Sparten
    expect(root.querySelectorAll(".db-rail .db-cats")).toHaveLength(0);
  }, 60_000);

  it("Bestellverteilung: Gepusht, vorab abgelehnt, angenommen, Reklamationen, übrig nach Reklamationen, Stornorate, Annahmerate und Umsatz – je Zeile und als Summe", async () => {
    const root = await open("page=Dashboard&period=all", 2500); await until(() => root.querySelectorAll("#dashboard-bestellverteilung .dash-table tbody tr").length > 0);
    const data = await callProcedure("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }) as { rows: Array<Record<string, any>>; totals: Record<string, number> };
    const section = root.querySelector("#dashboard-bestellverteilung")!;
    // seit v400 kurz und in einer Zeile – der volle Name und die Erklärung kommen beim Klick auf ⓘ
    // v422: Lieferant und Sparte in einer Spalte; Absagen getrennt in „Dublette“ und „Abgelehnt“
    expect(Array.from(section.querySelectorAll("thead th")).map((node) => clean(node.textContent))).toEqual(["Kunde", "Lieferant", "Auslieferung", "Lead-Kategorie" /* v492: getrennt, die Kategorie vor den Zahlen */, "Beim Käufer angekommen", "Nicht genommen", "Rückmeldung und Geld", "Kontingent" /* v527; v584: ganz rechts */, "Ausgeliefert", "Dublette", "Abgelehnt", "Storno", "Umsatz", "diese Woche" /* v527: Kontingent – v584: ganz rechts */]); /* v472: ohne Gepusht und Annahme; v476: Dublette und Abgelehnt wieder da; v480: drei Blöcke; v481: ohne Reklamiert und Übrig */ // seit v429; v469: je Kunde
    expect(Array.from(section.querySelectorAll("thead tr:last-child th")).map((node) => node.querySelector(".info-tip-trigger")?.getAttribute("aria-label"))).toEqual(["Ausgeliefert", "Dublette", "Abgelehnt (andere Gründe)", "Storno", "Umsatz", "Kontingent" /* v527; v584: ganz rechts */].map((name) => `Erklärung: ${name}`)); // v480: in drei Blöcken; v481: ohne Reklamiert und Übrig
    const count = (value: number) => value.toLocaleString("de-DE"); const rate = (part: number, whole: number) => whole > 0 ? `${((part / whole) * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %` : "–";
    const money = (value: number) => value.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
    /* v472: nur noch, was ankam – Ausgeliefert, Reklamiert, Übrig, Storno, Umsatz; v476: dazu wieder Dublette und Abgelehnt */ const dash = (value: number) => (value > 0 ? count(value) : "–"); // v481: in der obersten Zeile eines Kunden und in „Gesamt“ unter jeder Zahl ihr Anteil (von allem, was an den Kunden ging); Storno: Zahl und Anteil an den ausgelieferten
    const figures = (row: Record<string, number>, top = false, total = false) => { const sent = row.accepted + row.rejected; const pct = (part: number) => (top && sent > 0 ? rate(part, sent) : ""); const dups = Math.min(row.rejected, row.duplicates ?? 0); const refused = Math.max(0, row.rejected - dups);
      return [`${count(row.accepted)}${total ? `gesamt${sent > 0 ? ` · ${rate(row.accepted, sent)}` : ""}` /* v493: Summe eines Kunden mit mehreren Zeilen */ : pct(row.accepted)}`, dups ? `${count(dups)}${pct(dups)}` : dash(0), refused ? `${count(refused)}${pct(refused)}` : dash(0), row.cancelled ? `${count(row.cancelled)}${rate(row.cancelled, row.accepted)}` : "0", money(row.revenue)].map(clean); }; // geschützte Leerzeichen wie im Bild bereinigt
    const cells = (tr: Element) => Array.from(tr.querySelectorAll("td:not(.db-quota-cell)" /* v527: ohne „Kontingent“ */)).slice(-5).map((td) => clean(td.textContent));
    // seit v469 je Kunde: die Zeilen stehen unter ihrem Kunden – bei mehreren Zeilen steht darüber die Summe des Kunden
    const groups = groupOrderRows(data.rows as unknown as OrderGroupRow[], categoryRanker(await callProcedure("leadops.listCategories", undefined) as Array<{ id: number; name: string; shortcode?: string | null }>)).slice(0, 10); // v536: Zeilen eines Kunden in der festen Reihenfolge der Kategorien
    // v559: Umsatz mit seiner Art – Firmenkunden „PPL“, Plattformen ihr validiertes Geld („8 validiert“), seit v561 auch jede ihrer Zeilen; „Gesamt“ = PPL + validiert = Gesamtumsatz oben
    const split = await callProcedure("leadops.revenueSplit", { from: new Date(0), until: new Date() }) as { platforms: number; platformByBuyer: Array<{ name: string }>; platformMoneyByBuyer: Array<{ name: string; confirmed: number; confirmedLeads: number }> };
    const platformKeys = new Set([...split.platformByBuyer, ...split.platformMoneyByBuyer].map((row) => buyerGroupKey(row.name)));
    const headCash = (group: { key: string; totals: { revenue: number } }) => { if (!platformKeys.has(group.key)) return clean(`${money(group.totals.revenue)}PPL`); const paid = split.platformMoneyByBuyer.find((row) => buyerGroupKey(row.name) === group.key); return clean(`${money(paid?.confirmed ?? 0)}${paid?.confirmedLeads ? `${count(paid.confirmedLeads)} validiert` : "validiert"}`); };
    const withCash = (list: string[], cash: string) => [...list.slice(0, 4), cash];
    const expected = groups.flatMap((group) => group.rows.length > 1 ? [withCash(figures(group.totals, true, true), headCash(group)), ...group.rows.map((row) => withCash(figures(row as unknown as Record<string, number>), platformKeys.has(group.key) ? clean(`${money(row.validated?.amount ?? 0)}${row.validated?.leads ? `${count(row.validated.leads)} validiert` : "validiert"}`) /* v561: je Zeile ihr validiertes Geld */ : clean(money(row.revenue))))] : [withCash(figures(group.rows[0] as unknown as Record<string, number>, true), headCash(group))]);
    const rows = Array.from(section.querySelectorAll("tbody tr")); expect(rows.map(cells)).toEqual(expected); expect(expected.length).toBeGreaterThan(0);
    expect(data.rows.map((row) => row.pushed)).toEqual([...data.rows.map((row) => row.pushed)].sort((a, b) => b - a)); // meiste gepusht zuerst
    const total = section.querySelector("tfoot tr")!; expect(clean(total.querySelector("th")?.textContent)).toMatch(/^Gesamt/); const allGroups = groupOrderRows(data.rows as unknown as OrderGroupRow[]); const ppl = allGroups.filter((group) => !platformKeys.has(group.key)).reduce((sum, group) => sum + group.totals.revenue, 0);
    expect(cells(total)).toEqual(withCash(figures(data.totals, true), clean(money(Math.round((ppl + split.platforms) * 100) / 100)))); // v559: Gesamt = PPL + validiert
    expect(data.totals.accepted).toBe(data.rows.reduce((sum, row) => sum + row.accepted, 0)); expect(data.totals.remaining).toBeLessThanOrEqual(data.totals.accepted);
  }, 60_000);

  it("Verträge: „Neuer Vertrag“ klappt das Menü auf, „Mit KI schreiben“ öffnet die KI", async () => {
    const root = await open("page=Verträge", 2200); await until(() => Boolean(button(root, /Neuer Vertrag/)));
    await click(button(root, /Neuer Vertrag/), 400);
    const menu = root.querySelector(".page-intro .starter-menu"); expect(menu).toBeTruthy();
    expect(clean(menu!.querySelector("button.is-ai strong")?.textContent)).toBe("Mit KI schreiben");
    await click(menu!.querySelector("button.is-ai"), 600); await until(() => Boolean(document.querySelector(".ct-ai-dialog")));
    expect(document.querySelector(".ct-ai-dialog")).toBeTruthy(); expect(root.querySelector(".starter-menu")).toBeNull();
  }, 60_000);
});
