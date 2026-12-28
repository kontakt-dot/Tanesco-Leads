import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buyerGroupKey, groupOrderRows, type OrderGroupRow } from "../../../../shared/order-groups";
import DemoApp from "../App.demo";
import { callProcedure, resetStore } from "../backend";
import { localDemoLink } from "../link";

/**
 * Version 558 – Wunsch vom 26.12., 16:03: „Ich will auch, dass der Ladebalken bei Around und bei Wattfox weg ist. Hast du einen anderen Vorschlag?“ –
 * 16:08: „Nimm A – Angekommen“. Unter jedem Kunden in „Ausgelieferte Leads“ steht statt der Linie „… % angekommen“ – dieselbe Zahl wie in der
 * Auslieferungsverteilung: Ausgeliefert ÷ (Ausgeliefert + Dublette + Abgelehnt). Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const rate = (part: number, whole: number) => `${((part / whole) * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;

describe("Version 558 – „angekommen“ statt der Linie unter dem Kunden", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("keine Linie mehr – je Kunde „… % angekommen“, genau wie in der Auslieferungsverteilung", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    // v570: die Kunden stehen in ihren Umsatz-Kacheln – je Zeile „… % angekommen“; dazu in „Ausgelieferte Leads“ eine Zeile für alle zusammen
    await until(() => Boolean(root.querySelector(".db-rail .db-cust-row .db-whom-arrived")));
    const rows = Array.from(root.querySelectorAll<HTMLElement>(".db-rail .db-cust-row")); expect(rows.length).toBeGreaterThan(1);
    expect(root.querySelector(".db-rail .db-whom-line")).toBeNull();
    const data = await callProcedure("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }) as { rows: OrderGroupRow[] };
    const groups = groupOrderRows(data.rows);
    let checked = 0;
    for (const row of rows) {
      const name = clean(row.querySelector(".db-cust-name")?.textContent); const group = groups.find((entry) => entry.key === buyerGroupKey(name));
      const arrived = row.querySelector<HTMLElement>(".db-whom-arrived");
      if (!group || group.totals.accepted + group.totals.rejected === 0) { expect(arrived).toBeNull(); continue; }
      expect(arrived, name).not.toBeNull();
      // v573 (Wunsch vom 28.12., 19:33): dahinter je Käufer seine Dubletten und Abgelehnten – anklickbar
      const duplicates = Math.min(group.totals.rejected, group.totals.duplicates ?? 0); const refused = Math.max(0, group.totals.rejected - duplicates);
      expect(clean(arrived!.textContent)).toBe([`${rate(group.totals.accepted, group.totals.accepted + group.totals.rejected)} angekommen`, duplicates ? `${duplicates.toLocaleString("de-DE")} ${duplicates === 1 ? "Dublette" : "Dubletten"}` : "", refused ? `${refused.toLocaleString("de-DE")} abgelehnt` : ""].filter(Boolean).join(" · "));
      expect(arrived!.title).toContain(`Angekommen: ${group.totals.accepted.toLocaleString("de-DE")} von ${(group.totals.accepted + group.totals.rejected).toLocaleString("de-DE")}`);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
    // Reihenfolge im Text: Name · Geld · Zahl · Sparten – „angekommen“ steht danach
    const first = rows.find((row) => row.querySelector(".db-whom-arrived"))!;
    expect(clean(first.textContent)).toMatch(/angekommen( · [\d.]+ (Dublette|Dubletten))?( · [\d.]+ abgelehnt)?$/);
    // v573: keine Zeile mehr für alle zusammen – „… beim Käufer angekommen · Dubletten · abgelehnt“ steht je Käufer
    expect(root.querySelector(".db-split .db-arrival")).toBeNull();
  }, 60_000);

  it("Gestaltung: nur Farben der Bausteine, in einer Zeile unter den Sparten", async () => {
    const css = (await import("fs")).readFileSync((await import("path")).resolve(process.cwd(), "client/src/bausteine.css"), "utf8");
    const block = css.slice(css.indexOf("Version 558 ─"));
    expect(block).toContain(".db-split-whom>.db-whom-row .db-whom-arrived{grid-column:2/-1;grid-row:3;");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
