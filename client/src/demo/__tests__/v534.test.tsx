import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { resetStore } from "../backend";

/**
 * Version 534 – Wunsch vom 21.12., 19:36: „mach hier diese Darstellung moderner, professioneller, epischer“ (Kunden in der Kachel „Ausgelieferte Leads“).
 * Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();

describe("Version 534 – Kunden in der Kachel „Ausgelieferte Leads“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("je Kunde eine Zeile mit Kürzel, Zahl und Sparten-Schildern – seit v570 in seiner Umsatz-Kachel (Firmenkunden, Plattformen), rechts sein Geld", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => root.querySelectorAll(".db-rail .db-cust").length === 2);
    const lists = Array.from(root.querySelectorAll(".db-rail .db-cust")); expect(lists.map((list) => (list.classList.contains("is-firms") ? "firms" : "platforms"))).toEqual(["firms", "platforms"]);
    expect(root.querySelectorAll(".db-split .db-whom-row")).toHaveLength(0); // nicht mehr in „Ausgelieferte Leads“ (Bild vom 28.12., 17:05)
    for (const list of lists) {
      const rows = Array.from(list.querySelectorAll<HTMLElement>(".db-cust-row")); expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.dataset.mono).toMatch(/^[A-ZÄÖÜ0-9]{1,2}$/);
        const name = clean(row.querySelector(".db-cust-name")?.textContent); const words = name.replace(/\b(GmbH|AG|KG|UG|GbR)\b/g, "").trim().split(/\s+/);
        expect(row.dataset.mono).toBe((words.length >= 2 ? `${words[0][0]}${words[1][0]}` : words[0].slice(0, 2)).toUpperCase());
        expect(clean(row.querySelector(".db-cust-money")?.textContent)).toMatch(/^[\d.]+,\d\d €$/);
        if (row.querySelector(".db-cust-leads > b")) expect(clean(row.querySelector(".db-cust-leads")?.textContent)).toMatch(/^[\d.]+ Leads?/);
        for (const chip of Array.from(row.querySelectorAll<HTMLElement>(".db-whom-chip"))) { expect(chip.style.getPropertyValue("--c")).not.toBe(""); expect(clean(chip.textContent)).toMatch(/^[\d.]+ \S+/); }
        // v542: keine Prozentzahl je Kunde; v558: keine Linie, dafür „… % angekommen“
        expect(row.querySelector(".db-whom-line")).toBeNull(); expect(row.title).not.toContain("dieser Seite");
        const arrived = row.querySelector(".db-whom-arrived"); if (arrived) expect(clean(arrived.textContent)).toMatch(/^\d+(,\d)? % angekommen( · \d+ Dubletten?)?( · \d+ abgelehnt)?$/); // v573: Dubletten und Abgelehnte je Käufer
      }
    }
  }, 60_000);
});
