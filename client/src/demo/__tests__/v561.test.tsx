import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buyerGroupKey } from "../../../../shared/order-groups";
import DemoApp from "../App.demo";
import { callProcedure, resetStore } from "../backend";
import { localDemoLink } from "../link";

/**
 * Version 561 – Bild vom 26.12., 21:09 (Zeilen eines Plattform-Kunden: „Umsatz – (validiert je Kunde)“): „Meine das hier ist leer und was heißt validiert je Kunde?“;
 * 21:08 (Karte „Gesamt“ am Handy): „Schreib bei PPL Firmenkunden dazu und bei validiert Plattformen“. Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const euro = (value: number) => clean(value.toLocaleString("de-DE", { style: "currency", currency: "EUR" }));
const realMatchMedia = window.matchMedia;
const phone = () => { window.matchMedia = ((query: string) => ({ matches: /max-width/.test(query) && !/reduce/.test(query), media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia; };
type Split = { platforms: number; platformByBuyer: Array<{ name: string }>; platformMoneyByBuyer: Array<{ name: string; confirmed: number; confirmedLeads: number }> };
type Row = { key: string; buyerName: string; orderName: string; validated?: { amount: number; leads: number } };
const range = () => ({ from: new Date(0), until: new Date() });

describe("Version 561 – validiertes Geld je Zeile, „PPL (Firmenkunden)“ und „validiert (Plattformen)“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); window.matchMedia = realMatchMedia; vi.restoreAllMocks(); resetStore(); });

  it("Rechner: jede Zeile einer Plattform zeigt ihr eigenes validiertes Geld – kein „validiert je Kunde“ mehr; zusammen das Geld des Kunden; Klick zeigt genau ihre Leads", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tbody.db-group tr.db-group-row .db-cash")));
    expect(clean(root.querySelector("#dashboard-bestellverteilung")?.textContent)).not.toContain("validiert je Kunde");
    const split = await callProcedure("leadops.revenueSplit", range()) as Split;
    const rows = (await callProcedure("leadops.orderDeliveryStatistics", range()) as { rows: Row[] }).rows;
    const platformKeys = new Set([...split.platformByBuyer, ...split.platformMoneyByBuyer].map((row) => buyerGroupKey(row.name)));
    const blocks = Array.from(root.querySelectorAll<HTMLElement>("#dashboard-bestellverteilung tbody.db-group")).filter((block) => platformKeys.has(buyerGroupKey(clean(block.querySelector(".db-customer strong")?.textContent))) && block.querySelectorAll("tr.db-group-row").length > 1);
    expect(blocks.length).toBeGreaterThan(0);
    let clicked = false;
    for (const block of blocks) {
      const name = clean(block.querySelector(".db-customer strong")?.textContent); const money = split.platformMoneyByBuyer.find((row) => buyerGroupKey(row.name) === buyerGroupKey(name));
      const head = block.querySelector<HTMLElement>("tr.db-group-head .db-cash")!; expect(clean(head.querySelector("b")?.textContent), name).toBe(euro(money?.confirmed ?? 0));
      const mine = rows.filter((row) => buyerGroupKey(row.buyerName) === buyerGroupKey(name));
      const cells = Array.from(block.querySelectorAll<HTMLElement>("tr.db-group-row")).map((tr) => tr.querySelector<HTMLElement>(".db-cash")!);
      expect(cells.every(Boolean), name).toBe(true); expect(cells).toHaveLength(mine.length);
      // jede Zeile ihr Geld – in der Reihenfolge der Tabelle (dieselben Zeilen wie der Server liefert)
      const amounts = cells.map((cell) => clean(cell.querySelector("b")?.textContent));
      expect(amounts.sort(), name).toEqual(mine.map((row) => euro(row.validated?.amount ?? 0)).sort());
      for (const cell of cells) expect(clean(cell.querySelector("small")?.textContent), name).toMatch(/^(\d+ validiert|validiert)$/);
      // zusammen das Geld des Kunden oben
      expect(Math.round(mine.reduce((sum, row) => sum + (row.validated?.amount ?? 0), 0) * 100) / 100, name).toBe(money?.confirmed ?? 0);
      expect(mine.reduce((sum, row) => sum + (row.validated?.leads ?? 0), 0), name).toBe(money?.confirmedLeads ?? 0);
      // Klick auf „… validiert“ einer Zeile: genau ihre Leads und ihr Geld
      const link = cells.map((cell) => cell.querySelector<HTMLButtonElement>(".db-cash-link")).find(Boolean);
      if (!link || clicked) continue;
      const shown = Number(clean(link.textContent).replace(/\D/g, "")); const amount = clean(link.closest(".db-cash")?.querySelector("b")?.textContent);
      await act(async () => { fireEvent.click(link); }); await until(() => document.querySelectorAll(".db-pick-dialog .db-pick-list li").length > 0);
      const dialog = document.querySelector<HTMLElement>(".db-pick-dialog")!;
      expect(clean(dialog.querySelector("h2")?.textContent)).toContain("Validiert – diese Leads zahlt die Plattform");
      expect(dialog.querySelectorAll(".db-pick-list li")).toHaveLength(shown);
      expect(clean(dialog.querySelector(".db-pick-count")?.textContent)).toContain(`${shown} ${shown === 1 ? "Lead" : "Leads"}`); expect(clean(dialog.querySelector(".db-pick-count")?.textContent)).toContain(amount);
      expect(shown).toBeLessThan(money?.confirmedLeads ?? 0); // nicht alle Leads des Kunden – nur die dieser Zeile
      await act(async () => { fireEvent.keyDown(dialog, { key: "Escape" }); }); await settle(300); clicked = true;
    }
    expect(clicked).toBe(true);
  }, 60_000);

  it("Handy: Karte „Gesamt“ mit „davon PPL (Firmenkunden)“ und „davon validiert (Plattformen)“; jede Karte einer Plattform-Zeile ihr Geld, Tipp zeigt genau ihre Leads", async () => {
    phone(); window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung .order-cards .order-card-total")) && /davon validiert/.test(root.querySelector("#dashboard-bestellverteilung .order-card-total")?.textContent ?? ""));
    const split = await callProcedure("leadops.revenueSplit", range()) as Split;
    const facts = (card: Element) => { const cells = Array.from(card.querySelectorAll(".order-card-meta > *")); const out = new Map<string, string>(); for (let index = 0; index + 1 < cells.length; index += 2) out.set(clean(cells[index].textContent), clean(cells[index + 1].textContent)); return out; };
    const total = facts(root.querySelector("#dashboard-bestellverteilung .order-card-total")!);
    expect(total.has("davon PPL (Firmenkunden)")).toBe(true); expect(total.has("davon PPL")).toBe(false);
    expect(total.get("davon validiert (Plattformen)")).toBe(euro(split.platforms)); expect(total.has("davon validiert")).toBe(false);
    const rows = (await callProcedure("leadops.orderDeliveryStatistics", range()) as { rows: Row[] }).rows.filter((row) => row.validated?.leads);
    expect(rows.length).toBeGreaterThan(1);
    const cards = Array.from(root.querySelectorAll<HTMLElement>("#dashboard-bestellverteilung .order-card:not(.order-card-total)")).filter((card) => rows.some((row) => buyerGroupKey(row.buyerName) === buyerGroupKey(facts(card).get("Käufer")) && clean(card.querySelector(".order-card-head strong")?.textContent) === clean(row.orderName)));
    expect(cards.length).toBeGreaterThan(0);
    const card = cards[0]; const value = facts(card).get("Umsatz (validiert)") ?? ""; expect(value).toMatch(/^[\d.,]+ € · \d+ validiert$/); // wie am Rechner: Geld und Zahl der validierten Leads
    const button = Array.from(card.querySelectorAll<HTMLButtonElement>(".order-card-meta .db-pick")).find((node) => clean(node.textContent) === value)!; expect(button).toBeTruthy();
    const leads = Number(/· (\d+) validiert/.exec(value)?.[1] ?? 0); expect(leads).toBeGreaterThan(0); expect(Number(/(\d+) Leads?/.exec(button.getAttribute("aria-label") ?? "")?.[1] ?? 0)).toBe(leads);
    await act(async () => { fireEvent.click(button); }); await until(() => document.querySelectorAll(".db-pick-dialog .db-pick-list li").length > 0);
    expect(document.querySelectorAll(".db-pick-dialog .db-pick-list li")).toHaveLength(leads);
    expect(clean(document.querySelector(".db-pick-dialog .db-pick-count")?.textContent)).toContain(value.split(" · ")[0]);
  }, 60_000);
});
