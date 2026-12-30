import { trpc } from "@/lib/trpc";
import { REVENUE_HINTS } from "@/components/LiveDashboard";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { byCategoryOrder, categoryRanker } from "../../../../shared/category-order";

/**
 * Version 405 – Dashboard: Unter „Ausgelieferte Leads“ steht, wie viele Leads an Firmenkunden und wie viele an Plattformen gingen –
 * mit dem stärksten Käufer je Seite (alle beim Drüberfahren) und einem Balken mit dem Anteil. Die Erklärung steht hinter ⓘ.
 * Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function providers(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = providers(<DemoApp />); await settle(wait); return view.container; };
const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;

describe("Version 405 – „Ausgelieferte Leads“ an Firmenkunden und an Plattformen", () => {
  const forget = () => { try { for (const key of ["tanesco.dashboard-categories", "tanesco.dashboard-period", "tanesco.dashboard-custom-range"]) localStorage.removeItem(key); } catch { /* egal */ } };
  beforeEach(() => { cleanup(); resetStore(); forget(); });
  afterEach(() => { cleanup(); resetStore(); forget(); });

  it("zwei Hälften mit Zahl und stärkstem Käufer – zusammen die Zahl der Kachel; alle Käufer beim Drüberfahren; Anteil als Balken", async () => {
    const before = new Date(); const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector(".db-rail .db-split")));
    const tile = root.querySelector<HTMLElement>(".db-rail .db-stat")!; expect(clean(tile.querySelector(".db-stat-label")?.textContent)).toBe("Ausgelieferte Leads");
    // derselbe Zeitraum wie die Kachel („Gesamt“ = bis jetzt) – die Vorschau hat auch Auslieferungen später am Tag
    const split = await call("leadops.revenueSplit", { from: new Date(0), until: before }); const delivered = Number(clean(tile.querySelector("strong")?.textContent).replace(/\./g, ""));
    expect(split.companyLeads + split.platformDelivered - split.bothLeads).toBe(delivered); expect(split.companyLeads).toBeGreaterThan(0); expect(split.platformDelivered).toBeGreaterThan(0);
    const parts = Array.from(tile.querySelectorAll<HTMLElement>(".db-split .db-split-part"));
    expect(parts.map((part) => clean(part.querySelector(".db-split-label")?.textContent))).toEqual(["an Firmenkunden", "an Plattformen"]);
    expect(parts.map((part) => clean(part.querySelector("b")?.textContent))).toEqual([split.companyLeads, split.platformDelivered].map((value: number) => value.toLocaleString("de-DE")));
    // darunter in Worten, an wen (seit v408 – bis v407 stand dort „Name Zahl“): bei einem Käufer sein Name, sonst die Zahl der Käufer und der stärkste; beim Drüberfahren alle mit ihrer Zahl
    // seit v464: alle Kunden mit ihrer Zahl („Name 5 Leads“ untereinander)
    // v481: hinter der Zahl je Kunde seine Sparten – mit dem Kürzel der Sparte (PV, WP), sonst ihrem Namen
    const categories = await call("leadops.listCategories") as Array<{ id: number; name: string; shortcode?: string | null }>;
    const short = (id: number | null) => { const category = categories.find((item) => item.id === id); const code = category?.shortcode?.trim(); return code && code.length <= 4 ? code : category?.name ?? "ohne Kategorie"; };
    const rank = categoryRanker(categories); // v536: Sparten in der festen Reihenfolge (Photovoltaik, Wärmepumpe, dann wie die Liste) – nicht nach Menge
    const cats = (rows?: Array<{ categoryId: number | null; leads: number }>) => byCategoryOrder((rows ?? []).filter((row) => row.leads > 0), (row) => rank(row.categoryId)).map((row) => `${row.leads.toLocaleString("de-DE")} ${short(row.categoryId)}`).join(" · ");
    const toWhom = (rows: Array<{ name: string; leads: number; byCategory?: Array<{ categoryId: number | null; leads: number }> }>, _many: string) => rows.map((row) => `${row.name}${row.leads.toLocaleString("de-DE")} ${row.leads === 1 ? "Lead" : "Leads"}${cats(row.byCategory)}`).join("");
    // v570: die Kunden stehen in ihren Umsatz-Kacheln – Firmenkunden nach Umsatz, dann Leads; Plattformen nach Leads, dann Geld
    const firms = (split.byCompany as Array<{ name: string; leads: number; revenue: number; byCategory?: Array<{ categoryId: number | null; leads: number }> }>).filter((row) => row.leads > 0).sort((a, b) => b.revenue - a.revenue || b.leads - a.leads || a.name.localeCompare(b.name, "de"));
    const tiles = Array.from(root.querySelectorAll<HTMLElement>(".db-rail .db-stat"));
    // v581: die Kategorien stehen als eigene Zeile unter „n Leads“ (nicht mehr in .db-cust-leads)
    const custText = (box: Element) => Array.from(box.querySelectorAll(".db-cust-row")).filter((row) => row.querySelector(".db-cust-leads > b")).map((row) => `${clean(row.querySelector(".db-cust-name")?.textContent)}${clean(row.querySelector(".db-cust-leads")?.textContent)}${clean(row.querySelector(".db-split-whom-cats")?.textContent)}`).join("");
    // v558: „… % angekommen“ unter dem Kunden ist eigene Prüfung (v558.test.tsx) – hier Name, Zahl und Sparten
    expect(parts[0].querySelector(".db-split-who")).toBeNull(); expect(custText(tiles[1])).toBe(toWhom(firms, "Firmenkunden"));
    for (const firm of firms) expect(parts[0].title).toContain(`${firm.name}: ${firm.leads} ${firm.leads === 1 ? "Lead" : "Leads"}`);
    const platforms = split.platformByBuyer as Array<{ name: string; leads: number; byCategory?: Array<{ categoryId: number | null; leads: number }> }>; const paid = new Map((split.platformMoneyByBuyer as Array<{ name: string; confirmed: number }>).map((row) => [row.name, row.confirmed]));
    expect(parts[1].querySelector(".db-split-who")).toBeNull(); expect(custText(tiles[2])).toBe(toWhom([...platforms].sort((a, b) => b.leads - a.leads || (paid.get(b.name) ?? 0) - (paid.get(a.name) ?? 0) || a.name.localeCompare(b.name, "de")), "Plattformen"));
    expect(parts[1].title).toBe(`An Plattformen: ${platforms.map((row) => `${row.name}: ${row.leads} ${row.leads === 1 ? "Lead" : "Leads"}`).join(" · ")}`);
    expect(parts.map((part) => part.getAttribute("aria-label"))).toEqual([`An Firmenkunden: ${split.companyLeads} ${split.companyLeads === 1 ? "Lead" : "Leads"}`, `An Plattformen: ${split.platformDelivered} ${split.platformDelivered === 1 ? "Lead" : "Leads"}`]);
    // der Balken: Anteile wie die Zahlen
    const bars = Array.from(tile.querySelectorAll<HTMLElement>(".db-split-bar i")); const sum = split.companyLeads + split.platformDelivered;
    expect(bars.map((bar) => bar.className)).toEqual(["is-firms", "is-platforms"]); expect(parseFloat(bars[0].style.width)).toBeCloseTo((split.companyLeads / sum) * 100, 3);
    // seit v408: der Balken steht über den beiden Hälften; v481: die Sparten stehen je Kunde hinter seiner Zahl – nicht mehr zusammen nach „an wen“
    expect(tile.querySelector(".db-split")!.firstElementChild!.className).toBe("db-split-bar");
    for (const part of parts) { expect(part.querySelector(".db-split-cats")).toBeNull(); expect(part.querySelectorAll(".db-split-whom .db-split-whom-cats").length).toBe(part.querySelectorAll(".db-split-whom > span").length); }
    // ⓘ erklärt die Kachel
    await act(async () => { fireEvent.click(tile.querySelector(".info-tip-trigger")!); }); await settle(300);
    const popover = document.querySelector<HTMLElement>('[data-slot="popover-content"].info-tip'); expect(clean(popover?.querySelector("strong")?.textContent)).toBe("Ausgelieferte Leads"); expect(clean(popover?.querySelector("span")?.textContent)).toBe(REVENUE_HINTS.delivered);
  }, 40_000);

  it("ohne Auslieferung im Zeitraum keine Aufteilung – „noch nichts ausgeliefert“ bleibt allein", async () => {
    localStorage.setItem("tanesco.dashboard-custom-range", JSON.stringify({ from: "2020-01-01", to: "2020-01-02" })); // ein Zeitraum ohne Auslieferungen
    const root = await open("page=Dashboard&period=custom"); await until(() => clean(root.querySelector(".db-rail .db-stat small")?.textContent) === "noch nichts ausgeliefert");
    expect(clean(root.querySelector(".db-rail .db-stat small")?.textContent)).toBe("noch nichts ausgeliefert"); expect(root.querySelector(".db-rail .db-split")).toBeNull();
  }, 40_000);
});
