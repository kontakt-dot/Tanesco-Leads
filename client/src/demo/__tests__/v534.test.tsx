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

  it("je Kunde eine Zeile mit Kürzel, Zahl, Anteil und Sparten-Schildern – die Anteile einer Seite ergeben zusammen etwa 100 %", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector(".db-split .db-whom-row")));
    const parts = Array.from(root.querySelectorAll(".db-split .db-split-part")); expect(parts.length).toBe(2);
    for (const part of parts) {
      const rows = Array.from(part.querySelectorAll<HTMLElement>(".db-split-whom > .db-whom-row")); expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.dataset.mono).toMatch(/^[A-ZÄÖÜ0-9]{1,2}$/);
        const name = clean(row.querySelector(".db-split-whom-name")?.textContent); const words = name.replace(/\b(GmbH|AG|KG|UG|GbR)\b/g, "").trim().split(/\s+/);
        expect(row.dataset.mono).toBe((words.length >= 2 ? `${words[0][0]}${words[1][0]}` : words[0].slice(0, 2)).toUpperCase());
        expect(clean(row.querySelector(".db-split-whom-count b")?.textContent)).toMatch(/^[\d.]+ Leads?$/);
        for (const chip of Array.from(row.querySelectorAll<HTMLElement>(".db-whom-chip"))) { expect(chip.style.getPropertyValue("--c")).not.toBe(""); expect(clean(chip.textContent)).toMatch(/^[\d.]+ \S+/); }
        // im Text wie bisher: Name, Zahl, Sparten
        expect(clean(row.textContent).startsWith(`${name}${clean(row.querySelector(".db-split-whom-count b")?.textContent)}`)).toBe(true);
      }
      if (rows.length > 1) {
        // v542 (Wunsch vom 22.12., 15:14: „die Prozentanzeige kann weg“): kein „71 %“ mehr unter der Zahl – der Anteil steht nur noch beim Drüberfahren
        for (const row of rows) { expect(row.querySelector<HTMLElement>(".db-split-whom-count")!.dataset.share).toBeUndefined(); expect(clean(row.querySelector(".db-split-whom-count")?.textContent)).not.toContain("%"); }
        const shares = rows.map((row) => Number((/– ([\d,]+) % dieser Seite/.exec(row.title)?.[1] ?? "").replace(",", ".")));
        expect(Math.abs(shares.reduce((sum, value) => sum + value, 0) - 100)).toBeLessThan(2);
        // v558 (Wunsch vom 26.12.: „Ladebalken weg“ – „Nimm A – Angekommen“): keine Linie mehr unter dem Kunden, dafür „… % angekommen“
        for (const row of rows) { expect(row.querySelector(".db-whom-line")).toBeNull(); const arrived = row.querySelector(".db-whom-arrived"); if (arrived) expect(clean(arrived.textContent)).toMatch(/^\d+(,\d)? % angekommen$/); }
      } else expect(rows[0].querySelector(".db-whom-line")).toBeNull();
    }
  }, 60_000);
});
