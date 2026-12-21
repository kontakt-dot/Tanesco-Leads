import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { categoryRanker } from "../../../../shared/category-order";

/**
 * Version 536 – Wunsch vom 21.12., 20:13: „… Stand jetzt Photovoltaik zuerst und Wärmepumpe als zweites und diese Logik und Ordnung soll immer beim Dashboard
 * erhalten bleiben“ (nicht mehr die Kategorie mit den meisten Leads zuerst). Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const ascending = (values: number[]) => values.every((value, index) => index === 0 || values[index - 1] <= value);

describe("Version 536 – Lead-Kategorien im Dashboard immer in derselben Reihenfolge", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Tabelle „Welche Auslieferung bekommt welche Leads?“ und Kachel „Ausgelieferte Leads“: Photovoltaik vor Wärmepumpe vor den übrigen – je Kunde", async () => {
    const categories = await callProcedure("leadops.listCategories", undefined) as Array<{ id: number; name: string; shortcode?: string | null }>;
    const rank = categoryRanker(categories); const byName = new Map(categories.map((category) => [category.name, category.id] as const)); const byShort = new Map(categories.map((category) => [String(category.shortcode ?? "").trim(), category.id] as const));
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tbody.db-group")) && Boolean(root.querySelector(".db-split .db-whom-row")));
    let checked = 0;
    for (const group of Array.from(root.querySelectorAll("#dashboard-bestellverteilung tbody.db-group"))) {
      const names = Array.from(group.querySelectorAll("tr.db-group-row .db-col-cat, tr.db-group-head .db-col-cat")).map((cell) => clean(cell.textContent)).filter((name) => byName.has(name));
      if (names.length > 1) { checked += 1; expect(ascending(names.map((name) => rank(byName.get(name)))), `${group.getAttribute("aria-label")}: ${names.join(", ")}`).toBe(true); }
    }
    expect(checked, "mindestens ein Kunde mit mehreren Kategorien").toBeGreaterThan(0);
    for (const row of Array.from(root.querySelectorAll(".db-split .db-whom-row"))) {
      const shorts = Array.from(row.querySelectorAll(".db-whom-chip")).map((chip) => clean(chip.textContent).replace(/^[\d.]+ /, ""));
      const ids = shorts.map((short) => byShort.get(short) ?? byName.get(short)).filter((id): id is number => typeof id === "number");
      expect(ascending(ids.map((id) => rank(id))), shorts.join(" · ")).toBe(true);
    }
  }, 60_000);
});
