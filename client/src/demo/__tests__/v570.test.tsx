import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";

/**
 * Version 570 – Frage vom 28.12., 17:01/17:03: „Was zeigt der Graph oben rechts? … mach den Graphen sinnvoller“; Bild vom 28.12., 17:05: Plattformen bei
 * „Umsatz aus Plattformen“, Wärmekraft bei „Umsatz aus Firmenkunden“, links neu gestaltet. Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const money = (value: number) => clean(new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(value));

describe("Version 570 – Kennzahlen oben im Dashboard", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("„Ausgelieferte Leads“: Verlauf mit erstem und letztem Tag und Durchschnitt; beim Drüberfahren Tag und Anzahl; die Zahl am stärksten Punkt", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector(".db-rail .db-trend .db-spark svg .lg-line")));
    const trend = root.querySelector<HTMLButtonElement>(".db-rail .db-stat .db-trend")!; expect(trend.tagName).toBe("BUTTON");
    const axis = Array.from(trend.querySelectorAll(".db-trend-axis > span")).map((node) => clean(node.textContent));
    expect(axis).toHaveLength(3); expect(axis[0]).toMatch(/^\d\d\.\d\d\.$/); expect(axis[2]).toMatch(/^\d\d\.\d\d\.$/); expect(axis[1]).toMatch(/^Ø [\d,.]+ je Tag$/);
    expect(trend.getAttribute("aria-label")).toBe(`Je Tag im Zeitraum, ${axis[1]} – zum Lead-Verlauf mit Datum und Zahlen`);
    const spark = trend.querySelector<HTMLElement>(".db-spark")!; expect(spark.getAttribute("role")).toBe("img");
    expect(spark.querySelector("svg line.lg-trend-avg")).toBeTruthy(); // der Durchschnitt, gestrichelt
    const peak = clean(spark.querySelector(".lg-trend-peak")?.textContent); expect(Number(peak)).toBeGreaterThan(0);
    // beim Drüberfahren: Tag und Anzahl, die Zahl am stärksten Punkt macht Platz
    spark.getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 84, width: 200, height: 84, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    await act(async () => { fireEvent.pointerMove(spark, { clientX: 0, clientY: 20 }); }); await settle(50);
    const tip = clean(spark.querySelector(".lg-trend-tip")?.textContent); expect(tip).toMatch(/^[A-Z][a-z]\., \d\d\.\d\d\.: \d+$/);
    expect(tip.slice(5, 11)).toBe(axis[0]); // ganz links der erste Tag
    await act(async () => { fireEvent.pointerLeave(spark); }); await settle(50); expect(spark.querySelector(".lg-trend-tip")).toBeNull();
    // ein Klick springt zum großen Lead-Verlauf
    const target = root.querySelector<HTMLElement>("#dashboard-stundenverlauf")!; const jump = vi.fn(); target.scrollIntoView = jump;
    await act(async () => { fireEvent.click(trend); }); expect(jump).toHaveBeenCalled();
  }, 60_000);

  it("ein einzelner Tag ist kein Verlauf: bei „Heute“ je Stunde, die Stunden heißen „… Uhr“", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=today"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector(".db-rail .db-stat strong")) && !/–/.test(root.querySelector(".db-rail .db-stat strong")?.textContent ?? "–"));
    await settle(300);
    const trend = root.querySelector(".db-rail .db-trend");
    if (trend) { const axis = Array.from(trend.querySelectorAll(".db-trend-axis > span")).map((node) => clean(node.textContent)); expect(axis[0]).toBe("0 Uhr"); expect(axis[1]).toMatch(/^Ø [\d,.]+ je Stunde$/); expect(axis[2]).toMatch(/^\d+ Uhr$/); }
  }, 60_000);

  it("Firmenkunden und Plattformen stehen in ihren Umsatz-Kacheln – „Ausgelieferte Leads“ zeigt die Aufteilung und wie viel ankam", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => root.querySelectorAll(".db-rail .db-cust").length === 2);
    const split = await callProcedure("leadops.revenueSplit", { from: new Date(0), until: new Date() }) as { byCompany: Array<{ name: string; revenue: number; leads: number }>; platformByBuyer: Array<{ name: string; leads: number }>; platformMoneyByBuyer: Array<{ name: string; confirmed: number; confirmedLeads: number; openLeads: number }> };
    const tiles = Array.from(root.querySelectorAll<HTMLElement>(".db-rail .db-stat"));
    // links: keine Kunden mehr; seit v573 (Wunsch vom 28.12., 19:33) auch keine Zeile „… % beim Käufer angekommen“ für alle – das steht je Käufer in seiner Zeile
    expect(tiles[0].querySelector(".db-cust")).toBeNull(); expect(tiles[0].querySelector(".db-split-who")).toBeNull();
    expect(tiles[0].querySelector(".db-split .db-arrival")).toBeNull();
    // Firmenkunden: je Kunde Name, Geld, Leads – der stärkste Umsatz zuerst
    const firmRows = Array.from(tiles[1].querySelectorAll(".db-cust.is-firms .db-cust-row"));
    const firms = split.byCompany.filter((row) => row.leads > 0 || row.revenue > 0).sort((a, b) => b.revenue - a.revenue || b.leads - a.leads || a.name.localeCompare(b.name, "de"));
    expect(firmRows.map((row) => clean(row.querySelector(".db-cust-name")?.textContent))).toEqual(firms.slice(0, firms.length >= 7 ? 5 : firms.length).map((row) => row.name));
    expect(clean(firmRows[0].querySelector(".db-cust-money")?.textContent)).toBe(money(firms[0].revenue));
    expect(clean(firmRows[0].querySelector(".db-cust-leads")?.textContent)).toMatch(new RegExp(`^${firms[0].leads} Leads?`));
    // Plattformen: je Plattform Name, validiertes Geld, „… validiert · … offen“
    const platformRows = Array.from(tiles[2].querySelectorAll(".db-cust.is-platforms .db-cust-row")); expect(platformRows.length).toBeGreaterThan(0);
    for (const row of platformRows) {
      const name = clean(row.querySelector(".db-cust-name")?.textContent); const paid = split.platformMoneyByBuyer.find((item) => item.name === name);
      expect(clean(row.querySelector(".db-cust-money")?.textContent)).toBe(money(paid?.confirmed ?? 0));
      expect(clean(row.querySelector(".db-cust-paid")?.textContent)).toBe(`${paid?.confirmedLeads ? `${paid.confirmedLeads} validiert` : "noch nichts validiert"}${paid?.openLeads ? ` · ${paid.openLeads} offen` : ""}`);
      const leads = split.platformByBuyer.find((item) => item.name === name)?.leads ?? 0;
      expect(clean(row.querySelector(".db-cust-leads")?.textContent)).toMatch(leads ? new RegExp(`^${leads} Leads?`) : /^Geld für Leads aus früheren Zeiträumen$/);
    }
    // ein Klick auf „… validiert“ zeigt genau diese Leads
    const link = tiles[2].querySelector<HTMLButtonElement>(".db-cust-paid .db-row-meta-link");
    if (link) { const amount = Number(/^(\d+)/.exec(clean(link.textContent))?.[1] ?? 0); await act(async () => { fireEvent.click(link); }); await until(() => document.querySelectorAll(".db-pick-dialog .db-pick-list li").length > 0); expect(document.querySelectorAll(".db-pick-dialog .db-pick-list li")).toHaveLength(amount); }
  }, 60_000);
});
