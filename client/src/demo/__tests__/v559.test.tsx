import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buyerGroupKey } from "../../../../shared/order-groups";
import DemoApp from "../App.demo";
import { callProcedure, resetStore } from "../backend";
import { localDemoLink } from "../link";

/**
 * Version 559 – Wunsch vom 26.12., 16:13: „Der Gesamtumsatz oben ist unten anders – aktualisier das“ und 16:17: „benutze nur das Wort validiert … bei
 * Plattformen haben wir validiert, bei Firmenkunden Pay per Lead – schreibe das dazu … außerdem will ich, dass man die anerkannten auch anklicken kann,
 * sodass man sieht, welche Leads ausbezahlt werden.“ Alle Namen und Zahlen sind die erfundenen der Vorschau.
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
type Split = { total: number; companies: number; platforms: number; platformConfirmedLeads: number; platformByBuyer: Array<{ name: string }>; platformMoneyByBuyer: Array<{ name: string; confirmed: number; confirmedLeads: number }> };

describe("Version 559 – „validiert“ und „PPL“, Gesamt = Gesamtumsatz, validierte Leads anklicken", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Auslieferungsverteilung: Firmenkunden „PPL“, Plattformen „validiert“ – „Gesamt“ unten = „Gesamtumsatz“ oben", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot .db-cash.is-total")) && Array.from(root.querySelectorAll(".db-stat")).some((node) => /Gesamtumsatz/.test(node.textContent ?? "") && /€/.test(node.querySelector("strong")?.textContent ?? "")));
    const top = Array.from(root.querySelectorAll<HTMLElement>(".db-stat")).find((node) => clean(node.querySelector(".db-stat-label")?.textContent).startsWith("Gesamtumsatz"))!;
    const total = root.querySelector<HTMLElement>("#dashboard-bestellverteilung tfoot .db-cash.is-total")!;
    expect(clean(total.querySelector("b")?.textContent)).toBe(clean(top.querySelector("strong")?.textContent)); // oben = unten
    // darunter: „… PPL“ = Kachel „Umsatz aus Firmenkunden“, „… validiert“ = Kachel „Umsatz aus Plattformen“
    const tile = (label: string) => clean(Array.from(root.querySelectorAll<HTMLElement>(".db-stat")).find((node) => clean(node.querySelector(".db-stat-label")?.textContent).startsWith(label))?.querySelector("strong")?.textContent);
    expect(total.querySelector("small")).toBeNull(); expect(clean(total.title)).toBe(`${tile("Umsatz aus Firmenkunden")} PPL + ${tile("Umsatz aus Plattformen")} validiert`); // die Spalte bleibt schmal – der Satz steht darunter
    const sum = clean(root.querySelector("#dashboard-bestellverteilung tfoot tr.db-cash-sum")?.textContent);
    expect(sum).toBe(`Umsatz gesamt ${tile("Gesamtumsatz")} = ${tile("Umsatz aus Firmenkunden")} PPL (Firmenkunden: jeder ausgelieferte Lead wird bezahlt) + ${tile("Umsatz aus Plattformen")} validiert (Plattformen: Geld aus Partnerprogramm und Schnittstelle)`);
    expect(root.querySelector("#dashboard-bestellverteilung tfoot tr.db-cash-sum td")?.getAttribute("colspan")).toBe(String(root.querySelectorAll("#dashboard-bestellverteilung thead tr:first-child th").length ? Array.from(root.querySelectorAll("#dashboard-bestellverteilung tfoot tr:first-child > *")).reduce((sum, cell) => sum + Number(cell.getAttribute("colspan") ?? 1), 0) : 0));
    const split = await callProcedure("leadops.revenueSplit", { from: new Date(0), until: new Date() }) as Split;
    // je Kunde: Plattformen „validiert“ (ihr Geld), Firmenkunden „PPL“
    const platformKeys = new Set([...split.platformByBuyer, ...split.platformMoneyByBuyer].map((row) => buyerGroupKey(row.name)));
    const blocks = Array.from(root.querySelectorAll<HTMLElement>("#dashboard-bestellverteilung tbody.db-group")); expect(blocks.length).toBeGreaterThan(1);
    let platforms = 0; let firms = 0;
    for (const block of blocks) {
      const name = clean(block.querySelector(".db-customer strong")?.textContent); const cash = block.querySelector<HTMLElement>("tr .db-cash")!; expect(cash, name).toBeTruthy();
      if (platformKeys.has(buyerGroupKey(name))) {
        const money = split.platformMoneyByBuyer.find((row) => buyerGroupKey(row.name) === buyerGroupKey(name));
        expect(clean(cash.querySelector("b")?.textContent), name).toBe(euro(money?.confirmed ?? 0));
        expect(clean(cash.querySelector("small")?.textContent), name).toBe(money?.confirmedLeads ? `${money.confirmedLeads} validiert` : "validiert");
        platforms += 1;
      } else { expect(clean(cash.querySelector("small")?.textContent), name).toBe("PPL"); firms += 1; }
    }
    expect(platforms).toBeGreaterThan(0); expect(firms).toBeGreaterThan(0);
  }, 60_000);

  it("„… validiert“ anklicken: die Leads, die die Plattform zahlt – genau so viele und so viel Geld; auch über die Kachel „Umsatz aus Plattformen“", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tbody .db-cash-link")));
    const split = await callProcedure("leadops.revenueSplit", { from: new Date(0), until: new Date() }) as Split;
    const link = root.querySelector<HTMLButtonElement>("#dashboard-bestellverteilung tbody .db-cash-link")!;
    const name = clean(link.closest("tbody")?.querySelector(".db-customer strong")?.textContent); const money = split.platformMoneyByBuyer.find((row) => buyerGroupKey(row.name) === buyerGroupKey(name))!;
    await act(async () => { fireEvent.click(link); }); await until(() => document.querySelectorAll(".db-pick-dialog .db-pick-list li").length > 0);
    const dialog = document.querySelector<HTMLElement>(".db-pick-dialog")!;
    expect(clean(dialog.querySelector("h2")?.textContent)).toContain("Validiert – diese Leads zahlt die Plattform");
    expect(clean(dialog.querySelector(".db-pick-count")?.textContent)).toContain(`${money.confirmedLeads} Leads`); expect(clean(dialog.querySelector(".db-pick-count")?.textContent)).toContain(euro(money.confirmed));
    const items = Array.from(dialog.querySelectorAll(".db-pick-list li")); expect(items).toHaveLength(money.confirmedLeads);
    expect(items.every((item) => /validiert von (Aroundhome|WattFox)/.test(clean(item.textContent)))).toBe(true);
    await act(async () => { fireEvent.keyDown(dialog, { key: "Escape" }); }); await settle(300);
    // Kachel „Umsatz aus Plattformen“: „… validiert“ – alle Plattformen
    const tile = Array.from(root.querySelectorAll<HTMLElement>(".db-stat")).find((node) => clean(node.querySelector(".db-stat-label")?.textContent).startsWith("Umsatz aus Plattformen"))!;
    const all = tile.querySelector<HTMLButtonElement>("small .db-row-meta-link")!; expect(all).toBeTruthy();
    await act(async () => { fireEvent.click(all); }); await until(() => document.querySelectorAll(".db-pick-dialog .db-pick-list li").length === split.platformConfirmedLeads);
    expect(document.querySelectorAll(".db-pick-dialog .db-pick-list li")).toHaveLength(split.platformConfirmedLeads);
    expect(clean(document.querySelector(".db-pick-dialog .db-pick-count")?.textContent)).toContain(euro(split.platforms));
  }, 60_000);

  it("Reiter „Plattformen“: nur noch „validiert“ – die Kachel „Validiert“ öffnet „Gesendete Leads“ mit „Nur validiert“ (auch ausgezahlte)", async () => {
    window.history.replaceState(null, "", "/?page=Statistik&view=Integrationen&period=last_30"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector(".pr-card .pr-tile.is-open")));
    const view = root.querySelector<HTMLElement>(".pr-card")!.closest("main") ?? root;
    expect(clean(view.textContent)).not.toMatch(/\banerkannt|Anerkannt\b/);
    const card = Array.from(root.querySelectorAll<HTMLElement>(".pr-card")).find((node) => node.querySelector(".pr-tile.is-open"))!;
    const tile = card.querySelector<HTMLButtonElement>(".pr-tile.is-open")!; const shown = clean(tile.querySelector("strong")?.textContent);
    expect(clean(tile.querySelector("span")?.textContent)).toBe("Validiert"); expect(clean(tile.querySelector(".pr-tile-open")?.textContent)).toBe("Leads ansehen");
    await act(async () => { fireEvent.click(tile); }); await until(() => Boolean(card.querySelector(".pr-contacts-count")?.textContent));
    const fold = Array.from(card.querySelectorAll<HTMLDetailsElement>(".pr-fold")).find((node) => clean(node.querySelector("summary span")?.textContent) === "Gesendete Leads")!;
    expect(fold.open).toBe(true);
    expect(fold.querySelector<HTMLSelectElement>(".pr-contacts-tools select")!.value).toBe("validated");
    expect(clean(fold.querySelector(".pr-contacts-count")?.textContent)).toBe(`${shown} ${shown === "1" ? "Lead" : "Leads"}`);
    expect(Array.from(fold.querySelectorAll(".pr-status")).every((node) => ["Validiert", "Ausgezahlt"].includes(clean(node.textContent)))).toBe(true);
  }, 60_000);

  it("Gestaltung: nur Farben der Bausteine", async () => {
    const css = (await import("fs")).readFileSync((await import("path")).resolve(process.cwd(), "client/src/bausteine.css"), "utf8");
    const block = css.slice(css.indexOf("Version 559 ─"));
    expect(block).toContain(".db .db-cash{"); expect(block).toContain(".db-cash-link,.db-row-meta-link{"); expect(block).toContain(".pr-tile.is-open{");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
