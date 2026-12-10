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

  it("Überschriften der Blöcke, darunter die Spalten als Rechnung – in jeder Zeile gilt Ausgeliefert − Reklamiert = Übrig; Dublette und Abgelehnt stehen daneben", async () => {
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot")));
    const section = root.querySelector("#dashboard-bestellverteilung")!;
    const groups = Array.from(section.querySelectorAll("thead tr.db-head-groups th.db-gh")).map((th) => [clean(th.textContent), th.getAttribute("colspan")]);
    expect(groups).toEqual([["Beim Käufer angekommen", "3"], ["Nicht genommen", "2"], ["Rückmeldung und Geld", "2"]]);
    expect(Array.from(section.querySelectorAll("thead tr:last-child th")).map((th) => clean(th.textContent))).toEqual(["Ausgeliefert", "− Reklamiert", "= Übrig", "Dublette", "Abgelehnt", "Storno", "Umsatz"]);
    expect(Array.from(section.querySelectorAll("thead tr:last-child th.db-g-start")).map((th) => clean(th.textContent))).toEqual(["Dublette", "Storno"]); // Trennlinie vor jedem Block
    expect(clean(section.querySelector(".panel-title p")?.textContent)).toContain("Links, was beim Kunden angekommen ist: Ausgeliefert − Reklamiert = Übrig. Daneben, was er nicht genommen hat (Dublette, Abgelehnt) – das steckt nicht in „Ausgeliefert“.");
    const rows = Array.from(section.querySelectorAll("tbody tr, tfoot tr")); expect(rows.length).toBeGreaterThan(2);
    for (const row of rows) {
      const nums = Array.from(row.querySelectorAll("td.num")).map((td) => clean(td.textContent)); expect(nums).toHaveLength(7);
      expect(leading(nums[0]) - leading(nums[1]), `${clean(row.textContent).slice(0, 60)}: ${nums.join(" | ")}`).toBe(leading(nums[2]));
    }
    // „Gesamt“ wie der Server: Ausgeliefert, Reklamiert (= Ausgeliefert − Übrig), Übrig, Dublette, Abgelehnt
    const data = await callProcedure("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }) as { totals: Record<string, number> };
    const total = Array.from(section.querySelectorAll("tfoot td.num")).map((td) => clean(td.textContent));
    const dash = (value: number) => (value > 0 ? value.toLocaleString("de-DE") : "–"); const duplicates = Math.min(data.totals.rejected, data.totals.duplicates ?? 0);
    expect([leading(total[0]), leading(total[1]), leading(total[2])]).toEqual([data.totals.accepted, data.totals.accepted - data.totals.remaining, data.totals.remaining]);
    expect([total[3], total[4]]).toEqual([dash(duplicates), dash(data.totals.rejected - duplicates)]);
  }, 60_000);

  it("ein Klick auf „Reklamiert“ zeigt genau so viele Leads, wie dort stehen – mit dem Stand der Reklamation", async () => {
    const data = await callProcedure("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }) as { totals: Record<string, number> };
    const claimed = data.totals.accepted - data.totals.remaining;
    const picked = await callProcedure("leadops.orderDistributionLeads", { from: new Date(0), until: new Date(), rowKey: null, figure: "claimed" }) as { total: number; items: Array<{ note: string }> };
    expect(picked.total).toBe(claimed); expect(picked.items.every((item) => /^Reklamation /.test(item.note))).toBe(true);
    if (claimed === 0) return; // ohne Reklamation in der Vorschau gibt es nichts anzuklicken
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot")));
    const cell = root.querySelectorAll("#dashboard-bestellverteilung tfoot td.num")[1]!;
    await click(cell.querySelector("button.db-pick"), 1200); await until(() => Boolean(document.querySelector(".db-pick-dialog")));
    expect(clean(document.querySelector(".db-pick-dialog [data-slot='dialog-title']")?.textContent)).toContain("Reklamiert");
  }, 60_000);
});
