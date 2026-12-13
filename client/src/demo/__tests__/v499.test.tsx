import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";

/**
 * Version 499 – Vorschau (Wunsch vom 13.12.: „das bei Dialer und Bewertung soll gehen“): „KI heute“ und „Speicher“ stehen in „Dialer & Bewertung“.
 * In der Liste der Gespräche steht „KI heute“ nur noch, wenn die Obergrenze erreicht ist; der Speicher gar nicht mehr (das Dashboard warnt ab 80 %).
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };

describe("Version 499 – „KI heute“ und „Speicher“ in „Dialer & Bewertung“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v499.1 oben rechts in „Dialer & Bewertung“ stehen beide Knöpfe nebeneinander – in der Liste der Gespräche nicht mehr", async () => {
    const settings = await open("page=Gespräche&view=Einstellungen", 3000); await until(() => Boolean(settings.querySelector(".gs-usage .cq-storage")));
    const row = settings.querySelector<HTMLElement>(".gq-settings .gs-main > .gs-usage")!; expect(row).toBeTruthy();
    expect(row.getAttribute("aria-label")).toBe("Verbrauch");
    expect(Array.from(row.children).map((node) => node.className.includes("cq-ai") ? "ki" : node.className.includes("cq-storage") ? "speicher" : node.tagName)).toEqual(["ki", "speicher"]);
    expect(row.textContent).toContain("KI heute"); expect(row.textContent).toMatch(/Speicher [\d,]+ (MB|GB) \/ 50 GB/);
    cleanup();
    const list = await open("page=Gespräche", 3000); await until(() => Boolean(list.querySelector(".gq-tools")));
    expect(list.querySelector(".gq-tools")).toBeTruthy();
    expect(list.querySelector(".gq-tools .cq-storage")).toBeNull(); // der Speicher steht nur noch in „Dialer & Bewertung“ (und warnt im Dashboard)
    expect(list.querySelector(".gq-tools .cq-ai")).toBeNull(); // ohne erreichte Obergrenze kein „KI heute“ in der Liste
  }, 60_000);

  // v499 (Bild vom 13.12.: „hier sind aktive APIs, nur die werden nicht angezeigt – korrigier das“)
  it("v499.2 Dashboard: „Integrationsgesundheit“ zählt die Schnittstellen der Kunden – wie „API-Fehler“ → „API-Gesundheit“", async () => {
    const summary = await callProcedure("leadops.interfaceHealth", undefined) as { total: number; good: number; waiting: number; shaky: number; broken: number; rows: Array<{ name: string; state: string }> };
    const page = await callProcedure("leadops.apiErrorOverview", { days: 30 }) as { health: Array<{ active: boolean }> };
    expect(summary.total).toBe(page.health.filter((row) => row.active).length); expect(summary.total).toBeGreaterThan(0); // die Vorschau hat Schnittstellen zu Kunden
    const root = await open("page=Dashboard", 3000); await until(() => /stabil|Keine aktive API/.test(root.querySelector(".focus-panel h2")?.textContent ?? ""));
    const card = root.querySelector<HTMLElement>(".focus-panel")!;
    expect(card.querySelector("h2")!.textContent).toBe(`${summary.good + summary.waiting}/${summary.total} stabil`);
    const items = Array.from(card.querySelectorAll<HTMLElement>(".db-apis li")); expect(items).toHaveLength(Math.min(4, summary.total));
    const word: Record<string, string> = { gut: "läuft", unbekannt: "wartet", warnung: "prüfen", gestoert: "gestört" };
    items.forEach((item, index) => { expect(item.querySelector("em")!.textContent).toBe(word[summary.rows[index].state]); expect(item.querySelector("span")!.textContent).toContain(summary.rows[index].name); });
    if (summary.total > 4) expect(card.querySelector(".db-apis-more")!.textContent).toBe(`und ${summary.total - 4} weitere`);
  }, 60_000);
});
