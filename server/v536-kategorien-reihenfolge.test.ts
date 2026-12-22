/**
 * v536 – Wünsche vom 21.12., 20:13: „… bei Kontingent, die Zahlen sind einfach größer als die anderen auf dem Dashboard … homogen und gleichmäßig“ und „… dass die
 * Reihenfolge der Lead-Kategorien immer die gleiche ist … Stand jetzt Photovoltaik zuerst und Wärmepumpe als zweites und diese Logik und Ordnung soll immer beim
 * Dashboard erhalten bleiben“. Alle Namen und Zahlen sind erfunden.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { byCategoryOrder, categoryNameRanker, categoryRanker, categoryTier } from "../shared/category-order";
import { groupOrderRows, type OrderGroupRow } from "../shared/order-groups";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const categories = [
  { id: 1, name: "Alarmanlagen", shortcode: "ALA" }, { id: 2, name: "Elektrorollstühle", shortcode: "ERS" }, { id: 3, name: "Wärmepumpe", shortcode: "WP" },
  { id: 4, name: "Photovoltaik", shortcode: "PV" }, { id: 5, name: "Fenster", shortcode: "FEN" }, { id: 6, name: "PV Haustür", shortcode: "PVH" },
];
const row = (key: string, categoryId: number | null, accepted: number, buyerName = "Beispiel GmbH"): OrderGroupRow => ({ key, orderId: null, buyerName, supplierName: "Lieferant", categoryId, categoryName: String(categoryId), pushed: accepted, rejected: 0, accepted, claims: 0, claimsOlder: 0, cancelled: 0, remaining: accepted, revenue: 0 });

describe("Version 536 – feste Reihenfolge der Lead-Kategorien im Dashboard", () => {
  it("Photovoltaik zuerst, Wärmepumpe als zweites, dann die übrigen wie in der Liste – nie nach Menge; unbekannt am Ende", () => {
    const rank = categoryRanker(categories);
    expect([1, 2, 3, 4, 5, 6, null, 99].sort((a, b) => rank(a) - rank(b))).toEqual([4, 6, 3, 1, 2, 5, null, 99]);
    expect(categoryTier({ name: "Photovoltaik" })).toBe(0); expect(categoryTier({ name: "Waermepumpe" })).toBe(1); expect(categoryTier({ name: "Treppenlift", shortcode: "TRL" })).toBe(3); /* v538: Stufe 2 sind die Kombi-Leads */
    expect(categoryTier({ name: "Solar", shortcode: "pv" })).toBe(0);
    const byName = categoryNameRanker(categories);
    expect(["Fenster", "Wärmepumpe", "Photovoltaik", "Unbekannt", "Photovoltaik Gewerbe"].sort((a, b) => byName(a) - byName(b))).toEqual(["Photovoltaik", "Photovoltaik Gewerbe", "Wärmepumpe", "Fenster", "Unbekannt"]);
    // stabil: gleiche Kategorie behält ihre Reihenfolge
    expect(byCategoryOrder([{ id: "a", c: 3 }, { id: "b", c: 4 }, { id: "c", c: 3 }, { id: "d", c: 4 }], (item) => rank(item.c)).map((item) => item.id)).toEqual(["b", "d", "a", "c"]);
  });

  it("Zeilen eines Kunden: erst nach Kategorie, bei gleicher Kategorie nach Menge; die Kunden selbst weiter nach Menge", () => {
    const rank = categoryRanker(categories);
    const groups = groupOrderRows([row("1", 3, 69), row("2", 4, 317), row("3", 2, 400), row("4", 4, 12), row("5", 1, 5, "Zweite AG")], rank);
    expect(groups.map((group) => group.buyerName)).toEqual(["Beispiel GmbH", "Zweite AG"]);
    expect(groups[0].rows.map((item) => item.key)).toEqual(["2", "4", "1", "3"]); // PV 317, PV 12, WP 69, ERS 400
    // ohne Reihenfolge wie bisher nach Menge
    expect(groupOrderRows([row("1", 3, 69), row("2", 4, 317), row("3", 2, 400)])[0].rows.map((item) => item.key)).toEqual(["3", "2", "1"]);
  });

  it("überall im Dashboard: Tabelle und Handy, Kachel „Ausgelieferte Leads“, gewählte Kategorien, „Firmenkunden“, „Plattformen“", () => {
    const board = read("../client/src/components/LiveDashboard.tsx");
    expect(board).toContain("const rankCategory = useMemo(() => categoryRanker(categories.data ?? []), [categories.data]);");
    expect(board).toContain("groupOrderRows(orderDistribution.data?.rows ?? [], rankCategory)");
    expect(board).toContain("byCategoryOrder((cats ?? []).filter((cat) => cat.leads > 0), (cat) => rankCategory(cat.categoryId))");
    expect(board).toContain("byCategoryOrder((categories.data ?? []).filter((category) => scopeIds.includes(category.id)), (category) => rankCategory(category.id))");
    const firms = read("../client/src/components/CompanyCustomers.tsx");
    expect(firms).toContain("return { ...raw, categories: order(raw.categories), customers: raw.customers.map((row) => ({ ...row, categories: order(row.categories) })) };");
    const partner = read("../client/src/components/PartnerReport.tsx");
    expect(partner).toContain("{byCategoryOrder(card.categories, (row) => categoryName(row.name)).map((row) => <tr key={row.name}>");
    expect(partner).toContain("const rank = categoryRanker(byName); return byCategoryOrder(byName, (category) => rank(category.id));");
  });

  it("Kontingent: die Zahl so groß wie die anderen Zahlen der Tabelle", () => {
    const css = read("../client/src/bausteine.css");
    expect(css).toContain(".db .db-orders .db-quota .db-quota-num{font-size:12.5px;font-weight:750;line-height:1.5}");
    expect(css.indexOf(".db .db-orders .db-quota .db-quota-num{font-size:12.5px")).toBeGreaterThan(css.indexOf(".db .db-orders .db-quota-num{font-size:14px"));
  });

  it("Hilfe: „In welcher Reihenfolge stehen die Kategorien?“", () => {
    expect(helpAnswer("In welcher Reihenfolge stehen die Kategorien im Dashboard?")).toContain("Lead-Kategorien im Dashboard (seit Version 536)");
  });
});
