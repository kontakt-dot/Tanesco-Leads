import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";

/**
 * Version 480 – Vorschau: Die Auslieferungsverteilung in drei Blöcken (Frage vom 10.12.: „Sind die 83 nach Dubletten und Abgelehnt? … Ausgeliefert ist gleich wie
 * immer mit Übrig, oder? … Das ist irgendwie verwirrend“). Links „Beim Käufer angekommen“ als Rechnung Ausgeliefert − Reklamiert = Übrig, dann „Nicht genommen“
 * (Dublette, Abgelehnt), rechts „Rückmeldung und Geld“. Alle Namen sind die erfundenen der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 900) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 3000) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const leading = (value: string) => Number(clean(value).replace(/^([\d.]+).*$/, "$1").replace(/\./g, "")) || 0;

describe("Version 480 – Auslieferungsverteilung in drei Blöcken", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Überschriften der Blöcke, darunter die Spalten – seit v481 ohne „Reklamiert“ und „Übrig“; Dublette und Abgelehnt stehen daneben", async () => {
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot")));
    const section = root.querySelector("#dashboard-bestellverteilung")!;
    const groups = Array.from(section.querySelectorAll("thead tr.db-head-groups th.db-gh")).map((th) => [clean(th.textContent), th.getAttribute("colspan")]);
    expect(groups).toEqual([["Beim Käufer angekommen", "1"], ["Nicht genommen", "2"], ["Rückmeldung und Geld", "2"], ["Kontingent", "1"] /* v527; v584: ganz rechts */]); // v481: „Beim Käufer angekommen“ nur noch mit „Ausgeliefert“
    expect(Array.from(section.querySelectorAll("thead tr:last-child th")).map((th) => clean(th.textContent))).toEqual(["Ausgeliefert", "Dublette", "Abgelehnt", "Storno", "Umsatz", "diese Woche" /* v527: Kontingent – v584: ganz rechts */]);
    expect(Array.from(section.querySelectorAll("thead tr:last-child th.db-g-start")).map((th) => clean(th.textContent))).toEqual(["Dublette", "Storno", "diese Woche" /* v527; v584: ganz rechts */]); // Trennlinie vor jedem Block
    expect(clean(section.querySelector(".panel-title p")?.textContent)).toContain("„Ausgeliefert“ ist beim Kunden angekommen; daneben, was er nicht genommen hat (Dublette, Abgelehnt) – das steckt nicht in „Ausgeliefert“.");
    const rows = Array.from(section.querySelectorAll("tbody tr, tfoot tr:not(.db-cash-sum)" /* v559: der Satz „Umsatz gesamt …“ unter „Gesamt“ hat keine Zahlen-Spalten */)); expect(rows.length).toBeGreaterThan(2);
    for (const row of rows) expect(row.querySelectorAll("td.num:not(.db-quota-cell)" /* v527: dazu „Kontingent“ */), clean(row.textContent).slice(0, 60)).toHaveLength(5);
    // „Gesamt“ wie der Server: Ausgeliefert, Dublette, Abgelehnt (je die Zahl – darunter ihr Anteil)
    const data = await callProcedure("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }) as { totals: Record<string, number> };
    const total = Array.from(section.querySelectorAll("tfoot td.num:not(.db-quota-cell)" /* v527 */)).map((td) => clean(td.querySelector("b")?.textContent ?? td.textContent));
    const dash = (value: number) => (value > 0 ? value.toLocaleString("de-DE") : "–"); const duplicates = Math.min(data.totals.rejected, data.totals.duplicates ?? 0);
    expect(leading(total[0])).toBe(data.totals.accepted);
    expect([total[1], total[2]]).toEqual([dash(duplicates), dash(data.totals.rejected - duplicates)]);
  }, 60_000);

  it("„Reklamiert“ rechnet der Server weiter (Ausgeliefert − Übrig) – im Dashboard steht die Spalte seit v481 nicht mehr", async () => {
    const data = await callProcedure("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }) as { totals: Record<string, number> };
    const claimed = data.totals.accepted - data.totals.remaining;
    const picked = await callProcedure("leadops.orderDistributionLeads", { from: new Date(0), until: new Date(), rowKey: null, figure: "claimed" }) as { total: number; items: Array<{ note: string }> };
    expect(picked.total).toBe(claimed); expect(picked.items.every((item) => /^Reklamation /.test(item.note))).toBe(true);
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot")));
    expect(clean(root.querySelector("#dashboard-bestellverteilung thead")?.textContent)).not.toMatch(/Reklamiert|Übrig/);
  }, 60_000);
});
