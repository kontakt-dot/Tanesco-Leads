import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";

/**
 * Version 527 – Wünsche vom 21.12.:
 *  • Wochenkontingente in der Auslieferungsverteilung – eingetragen unter „Plattformen“, „die sollen aber hier übernommen werden“.
 *  • „Benenne die Zentrale um in fehlgeschlagene Gespräche.“
 *  • Hyper (GoHighLevel): PLZ, Straße und feste Werte – in v527-hyper.test.tsx.
 * Alle Namen und Zahlen sind erfundene der Vorschau (Aroundhome Account 1: 25 je Woche für alle Kategorien).
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
/** die Zelle „Kontingent“ einer Zeile – seit v584 die letzte Zelle (bis v583 die erste nach „Ausgeliefert“) */
const quotaCell = (row: Element | null | undefined) => clean(row?.querySelector(".db-quota-cell")?.textContent);
const groupOf = (section: Element, name: string) => Array.from(section.querySelectorAll("tbody.db-group")).find((group) => group.getAttribute("aria-label") === `Kunde: ${name}`);

describe("Version 527 – Kontingente in der Auslieferungsverteilung, „Fehlgeschlagene Gespräche“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Spalte „Kontingent – diese Woche“ (seit v584 ganz rechts): je Kategorie in ihrer Zeile, beim Kunden oben die Summe, unten „Gesamt“ – ohne Kontingent „eintragen“", async () => {
    // Nordlicht Energie (Käufer mit Schnittstelle): 30 je Woche Photovoltaik, 10 je Woche Elektrorollstühle – eingetragen wie unter „Plattformen“
    const report = await call("leadops.partnerReport", {}); const nordlicht = report.cards.find((card: any) => card.title === "Nordlicht Energie");
    await call("leadops.setPartnerQuota", { accountId: nordlicht.account.id, quotas: [{ amount: 30, period: "week", categoryIds: [1] }, { amount: 10, period: "week", categoryIds: [9] }] });
    const root = await open("page=Dashboard&period=all", 3200); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tbody.db-group .db-quota-cell")));
    const section = root.querySelector("#dashboard-bestellverteilung")!;
    // Überschriften: eigener Block „Kontingent“ mit der Spalte „diese Woche“ – seit v584 ganz rechts (bis v583 direkt hinter „Ausgeliefert“)
    expect(Array.from(section.querySelectorAll("thead tr.db-head-groups th.db-gh")).map((th) => clean(th.textContent))).toEqual(["Beim Käufer angekommen", "Nicht genommen", "Rückmeldung und Geld", "Kontingent" /* v584: ganz rechts */]);
    expect(Array.from(section.querySelectorAll("thead tr:not(.db-head-groups) th")).map((th) => clean(th.textContent))).toEqual(["Ausgeliefert", "Dublette", "Abgelehnt", "Storno", "Umsatz", "diese Woche" /* v584: ganz rechts */]);
    // Aroundhome GmbH – eine Zeile, Kontingent für alle Kategorien (Account 1: 25 je Woche)
    const aroundhome = groupOf(section, "Aroundhome GmbH")!; expect(aroundhome).toBeTruthy();
    expect(quotaCell(aroundhome.querySelector("tr"))).toMatch(/^\d+ von 25(noch \d+|erfüllt|\d+ mehr)$/);
    // Nordlicht Energie – oben die Summe, in den Zeilen je Kategorie; „Fenster“ hat keins
    const group = groupOf(section, "Nordlicht Energie")!; expect(group).toBeTruthy();
    // v541: die Zahlen dieser Woche wachsen mit jedem Tag der Woche (die Beispiel-Lieferungen liegen „vor N Tagen“) – darum aus der Karte (nach dem Speichern mit eigenem Konto) statt fest „3“
    const week = ((await call("leadops.partnerReport", {})).cards.find((card: any) => card.title === "Nordlicht Energie").quotas as Array<{ amount: number; accepted: number }>);
    const pv = week.find((quota) => quota.amount === 30)!.accepted; const ers = week.find((quota) => quota.amount === 10)!.accepted; const both = pv + ers;
    expect(pv).toBeLessThan(30); expect(ers).toBeLessThan(10);
    const head = group.querySelector("tr.db-group-head")!; expect(quotaCell(head)).toBe(`${both} von 40noch ${40 - both}`);
    expect(head.querySelector(".db-quota")?.getAttribute("title")).toBe(`2 Kontingente zusammen: ${both} von 40 diese Woche ausgeliefert – noch ${40 - both} nachschieben.`);
    const rows = Array.from(group.querySelectorAll("tr.db-group-row"));
    const byCategory = (name: string) => rows.find((row) => clean(row.querySelector(".db-col-cat")?.textContent) === name);
    expect(quotaCell(byCategory("Photovoltaik"))).toBe(`${pv} von 30noch ${30 - pv}`);
    expect(byCategory("Photovoltaik")!.querySelector(".db-quota")?.getAttribute("title")).toContain(`noch ${30 - pv} Leads nachschieben`);
    expect(quotaCell(byCategory("Elektrorollstühle"))).toBe(`${ers} von 10noch ${10 - ers}`);
    expect(quotaCell(byCategory("Fenster"))).toBe("–");
    expect(byCategory("Fenster")!.querySelector(".db-quota-cell .db-muted")?.getAttribute("title")).toBe("Kein Kontingent – eintragen unter „Plattformen“ auf der Karte des Kunden.");
    // Kunden ganz ohne Kontingent: „eintragen“ beim Kunden
    const aurora = groupOf(section, "Aurora Home")!; expect(quotaCell(aurora.querySelector("tr.db-group-head"))).toBe("eintragen");
    // Gesamt: Aroundhome (25) und Nordlicht (40) zusammen – WattFox (je Monat) gehört zu keinem Kunden der Tabelle
    const total = clean(section.querySelector("tfoot .db-quota-cell")?.textContent); expect(total).toMatch(/^\d+ von 65noch \d+$/);
    // die Leiste unter der Zahl
    expect((head.querySelector(".db-quota-meter i") as HTMLElement)?.style.width).toBe(`${Math.round((both / 40) * 100)}%`); // v541: aus den Zahlen dieser Woche (bis Version 540 fest 8 %)
    // v528: Aurora Home ist ein Firmenkunde – „eintragen“ öffnet das Fenster gleich hier (bis Version 527 ging es zu „Plattformen“)
    await click(aurora.querySelector(".db-quota-add"), 1500);
    await until(() => Boolean(document.body.querySelector(".fq-dialog")));
    expect(clean(document.body.querySelector(".fq-dialog h2")?.textContent)).toBe("Aurora Home");
  }, 60_000);

  it("ein Kontingent geändert unter „Plattformen“ steht danach in der Tabelle – die Abfrage nimmt dieselben Karten", async () => {
    const before = await call("leadops.dashboardQuotas"); expect(before.items.map((item: any) => item.title)).toEqual(["Aroundhome (Account 1)", "WattFox"]);
    expect(before.items[0]).toMatchObject({ names: ["aroundhome gmbh"] }); expect(before.items[0].quotas[0]).toMatchObject({ amount: 25, period: "week", categoryIds: null });
    await call("leadops.setPartnerQuota", { accountId: 9001, quotas: [{ amount: 120, period: "week", categoryIds: null }] });
    const after = await call("leadops.dashboardQuotas"); expect(after.items[0].quotas[0]).toMatchObject({ amount: 120 });
    const root = await open("page=Dashboard&period=all", 3200); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tbody.db-group .db-quota-cell")));
    expect(quotaCell(groupOf(root.querySelector("#dashboard-bestellverteilung")!, "Aroundhome GmbH")!.querySelector("tr"))).toMatch(/^\d+ von 120noch \d+$/);
  }, 60_000);

  it("Gespräche: der Knopf heißt „Fehlgeschlagene Gespräche“ – die Übersicht auch", async () => {
    const root = await open("page=Gespräche", 3000); await until(() => Boolean(root.querySelector(".gq-hub-button")));
    const button = root.querySelector(".gq-hub-button")!; expect(clean(button.textContent)).toMatch(/^Fehlgeschlagene Gespräche\d*$/);
    await click(button, 900); await until(() => Boolean(root.querySelector(".gq-hub")));
    const hub = root.querySelector(".gq-hub")!; expect(hub.getAttribute("aria-label")).toBe("Fehlgeschlagene Gespräche");
    expect(clean(hub.querySelector(".gq-hub-head b")?.textContent)).toBe("Fehlgeschlagene Gespräche");
    expect(hub.querySelector(".gq-hub-close")?.getAttribute("aria-label")).toBe("Fehlgeschlagene Gespräche schließen");
    expect(clean(root.textContent)).not.toContain("Zentrale");
  }, 60_000);
});
