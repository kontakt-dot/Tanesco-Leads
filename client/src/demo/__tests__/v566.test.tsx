import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { REVENUE_HINTS } from "@/components/LiveDashboard";

/**
 * Version 566 – Dashboard, Kachel „Gesamtumsatz“ (Bild vom 28.12., 15:28): „hier soll stehen der Unterschied Durchschnitt pro Plattform und
 * Durchschnitt pro Firmenkunde, nicht gesamt zusammen“ – „Gesamtumsatz soll aber bleiben“.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const money = (value: number) => clean(new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(value));
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const CUSTOMER_KEY = "tanesco.dashboard-customers";
type Split = { companies: number; companyLeads: number; platforms: number; platformDelivered: number; total: number };
const tilesOf = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>(".db-rail .db-stat"));
const ready = (root: HTMLElement) => tilesOf(root).length === 4 && !/–/.test(tilesOf(root)[3]?.querySelector("strong")?.textContent ?? "–") && Boolean(tilesOf(root)[3]?.querySelector("small .db-avg"));
const avgLines = (tile: HTMLElement) => Array.from(tile.querySelectorAll<HTMLElement>("small .db-avg"));

describe("Version 566 – Gesamtumsatz: darunter der Durchschnitt je Lead getrennt für Firmenkunden und Plattformen", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { localStorage.removeItem(CUSTOMER_KEY); localStorage.removeItem("tanesco.dashboard-categories"); localStorage.removeItem("tanesco.dashboard-period"); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); try { localStorage.removeItem(CUSTOMER_KEY); } catch { /* egal */ } });

  it("Gesamtumsatz bleibt oben – darunter je Seite ihr Durchschnitt (statt „je ausgeliefertem Lead“ über alle), mit Rechenweg beim Darüberfahren", async () => {
    const root = await open("page=Dashboard&period=all"); await until(() => ready(root));
    const split = await callProcedure("leadops.revenueSplit", { from: new Date(0), until: new Date() }) as Split;
    expect(split.companyLeads).toBeGreaterThan(0); expect(split.platformDelivered).toBeGreaterThan(0); expect(split.platforms).toBeGreaterThan(0);
    const tile = tilesOf(root)[3];
    expect(clean(tile.querySelector(".db-stat-label")?.textContent)).toBe("Gesamtumsatz"); expect(clean(tile.querySelector("strong")?.textContent)).toBe(money(split.total));
    const lines = avgLines(tile);
    expect(lines.map((line) => clean(line.textContent))).toEqual([`Ø ${money(split.companies / split.companyLeads)} je Lead an Firmenkunden`, `Ø ${money(split.platforms / split.platformDelivered)} je Lead an Plattformen`]);
    expect(lines.map((line) => line.className)).toEqual(["db-avg is-firms", "db-avg is-platforms"]);
    expect(lines[0].title).toBe(`Umsatz aus Firmenkunden geteilt durch ${split.companyLeads.toLocaleString("de-DE")} Leads an Firmenkunden – reklamierte zählen mit 0 €`);
    expect(lines[1].title).toContain("noch offene zählen erst, wenn sie validiert sind");
    expect(clean(tile.textContent)).not.toContain("je ausgeliefertem Lead");
    // ⓘ erklärt es auch
    await act(async () => { fireEvent.click(tile.querySelector(".info-tip-trigger")!); }); await settle(400);
    const popover = document.querySelector<HTMLElement>('[data-slot="popover-content"].info-tip');
    expect(clean(popover?.querySelector("span")?.textContent)).toBe(REVENUE_HINTS.total); expect(REVENUE_HINTS.total).toContain("getrennt für Firmenkunden und für Plattformen");
  }, 60_000);

  it("nur Firmenkunden gewählt → nur ihre Zeile; nur Plattformen gewählt → nur deren Zeile", async () => {
    localStorage.setItem(CUSTOMER_KEY, JSON.stringify({ firms: "alle", platforms: [] }));
    let root = await open("page=Dashboard&period=all"); await until(() => ready(root));
    expect(avgLines(tilesOf(root)[3]).map((line) => line.className)).toEqual(["db-avg is-firms"]);
    cleanup(); resetStore();
    localStorage.setItem(CUSTOMER_KEY, JSON.stringify({ firms: [], platforms: "alle" }));
    root = await open("page=Dashboard&period=all"); await until(() => ready(root));
    const lines = avgLines(tilesOf(root)[3]); expect(lines.map((line) => line.className)).toEqual(["db-avg is-platforms"]);
    expect(clean(lines[0].textContent)).toMatch(/^Ø .+ je Lead an Plattformen$/);
  }, 60_000);
});
