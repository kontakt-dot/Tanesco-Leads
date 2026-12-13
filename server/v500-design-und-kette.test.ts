import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { orderRoutes, routeDifferences, stopPassOn, type RouteStop } from "../shared/order-route";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 500 – zwei Wünsche vom 13.12.:
 *  - Dashboard, Auslieferungsverteilung: „diese Linien gefallen mir nicht – Design es professioneller, epischer, moderner – das hier auch“
 *    (graue Baum-Linien an den Zeilen eines Kunden, roter Balken in „Ausgeliefert“).
 *  - Auslieferung: „wieso sind hier einmal zwei Kategorien und einmal eine Kategorie?“ – Zeilen mit denselben Käufern sagen jetzt, was anders ist.
 * Alle Namen und Werte sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
let nextId = 0;
const stop = (buyerName: string, position: number, values: Partial<RouteStop> = {}): RouteStop => ({ id: (nextId += 1), buyerName, buyerUserId: 41, position, unitPrice: "35.00", active: true, orderStop: true, reclamationWindowHours: 24, maxLeads: null, geoCountry: null, geoMode: "landesweit", geoValues: [], fieldFilters: [], excludedSupplierIds: [], excludedBuyerUserIds: [], excludeAutomationDuplicates: false, phoneFilter: "all", maxLeadAgeMinutes: null, ...values });
const withPassOn = (item: RouteStop) => ({ ...item, passOn: stopPassOn({ stop: item, orderStop: item.orderStop, api: false, reclaim: { forwarding: [], total: 0 } }) });
const chain = (id: number, categoryId: number, stops: RouteStop[]) => ({ id, categoryId, status: "aktiv", exhaustedAction: "release", stops: stops.map(withPassOn) });
const names = ["Wärmepumpe", "Photovoltaik"];

describe("v500 – Lieferkette: „Warum getrennt?“", () => {
  it("gleicher Weg = eine Zeile, nichts zu erklären", () => {
    const routes = orderRoutes([chain(1, 10, [stop("Nordlicht Energie", 1)]), chain(2, 20, [stop("Nordlicht Energie", 1)])], [10, 20]);
    expect(routes).toHaveLength(1); expect(routes[0].buyerKeys).toEqual(["u41"]); expect(routeDifferences(routes, ["Wärmepumpe, Photovoltaik"])).toEqual([""]);
  });
  it("andere Höchstmenge: beide Zeilen sagen es in Worten – der Grund „Höchstmenge erreicht“ zählt nicht noch einmal", () => {
    const routes = orderRoutes([chain(1, 10, [stop("Nordlicht Energie", 1, { maxLeads: 500 })]), chain(2, 20, [stop("Nordlicht Energie", 1)])], [10, 20]);
    expect(routes).toHaveLength(2);
    expect(routeDifferences(routes, names)).toEqual(["Anders als bei „Photovoltaik“: Station 1 bekommt hier höchstens 500 Leads.", "Anders als bei „Wärmepumpe“: Station 1 hat hier keine Höchstmenge."]);
  });
  it("anderes Kundenkonto mit demselben Namen, anderer Preis, andere Gründe zum Weitergeben", () => {
    const account = orderRoutes([chain(1, 10, [stop("Nordlicht Energie", 1)]), chain(2, 20, [stop("Nordlicht Energie", 1, { buyerUserId: 42 })])], [10, 20]);
    expect(routeDifferences(account, names)[0]).toBe("Anders als bei „Photovoltaik“: Station 1 ist hier ein anderes Kundenkonto mit demselben Namen.");
    const price = orderRoutes([chain(1, 10, [stop("Nordlicht Energie", 1)]), chain(2, 20, [stop("Nordlicht Energie", 1, { unitPrice: "40.00" })])], [10, 20]);
    expect(routeDifferences(price, names)[1]).toBe("Anders als bei „Wärmepumpe“: Station 1 kostet hier 40,00 €.");
    const area = orderRoutes([chain(1, 10, [stop("Nordlicht Energie", 1, { geoMode: "plz", geoValues: ["55"] })]), chain(2, 20, [stop("Nordlicht Energie", 1)])], [10, 20]);
    expect(routeDifferences(area, names)[0]).toMatch(/^Anders als bei „Photovoltaik“: Station 1 gibt hier bei anderen Gründen weiter \(.+\)\.$/);
  });
  it("andere Käufer sieht man – dann steht nichts darunter", () => {
    const routes = orderRoutes([chain(1, 10, [stop("Nordlicht Energie", 1)]), chain(2, 20, [stop("Sonnenfeld Solar", 1, { buyerUserId: 43 })])], [10, 20]);
    expect(routeDifferences(routes, names)).toEqual(["", ""]);
  });
  it("die Seite „Auslieferung“ zeigt den Satz unter der Zeile", () => {
    const page = read("../client/src/components/OrderOverview.tsx");
    expect(page).toContain("const why = routeDifferences(routes, lineNames);");
    expect(page).toContain('{why[index] && <p className="order-route-split"><b>Warum getrennt?</b> {why[index]}</p>}');
    expect(read("../client/src/bausteine.css")).toContain(".order-route-split{flex:1 1 100%;");
  });
});

describe("v500 – Dashboard: Zeilen eines Kunden ohne graue Linien, „Ausgeliefert“ ohne roten Balken", () => {
  const css = read("../client/src/bausteine.css"); const dashboard = read("../client/src/components/LiveDashboard.tsx");
  it("Leiste in der Akzentfarbe mit Punkt je Zeile statt Baum-Linien – nur Farben der Oberfläche", () => {
    expect(css).not.toContain("width:17px;height:2px;margin-top:-1px;border-radius:0 2px 2px 0;background:var(--lt-line-2)"); // der Querstrich
    expect(css).not.toContain(".db .db-orders.is-grouped .db-group-row>td.db-tree::after{width:calc(100% - 33px);max-width:150px}");
    expect(css).toContain(".db .db-orders.is-grouped .db-group-row>td.db-tree::after{content:\"\";position:absolute;left:19px;top:50%;width:8px;height:8px;");
    expect(css).toContain(".db .db-orders.is-grouped .db-customer em{width:30px;height:30px;border-radius:10px;background:linear-gradient(150deg,");
    const block = css.slice(css.indexOf("/* v500 (Wunsch vom 13.12.: „diese Linien"), css.indexOf("/* v469: die Filter des Dashboards"));
    expect(block.length).toBeGreaterThan(200); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
  it("„Ausgeliefert“: grüne Leiste mit dem Anteil unter der Zahl – kein Balken links daneben", () => {
    const cells = dashboard.slice(dashboard.indexOf("function OrderFigureCells("), dashboard.indexOf("/** Dieselben Zahlen als Paare"));
    expect(cells).not.toContain("dash-bar"); expect(cells).toContain('<span className="db-acc-meter" aria-hidden="true"><i style={{ width: `${Math.max(3, Math.round((row.accepted / sent) * 100))}%` }} /></span>');
    expect(dashboard).not.toContain("max={max}");
    expect(css).toContain(".db .db-orders .db-acc-meter i{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,color-mix(in srgb,var(--lt-good) 62%,transparent),var(--lt-good))}");
    expect(css).toContain(".db .db-orders .db-pick{text-decoration:none}");
  });
  it("Hilfe erklärt beides", () => {
    expect(helpAnswer("Warum stehen bei Wattfox zwei Zeilen in der Lieferkette und bei Around Home nur eine?")).toContain("Warum getrennt?");
    expect(helpAnswer("Was bedeutet die grüne Leiste unter Ausgeliefert im Dashboard?")).toContain("grüne Leiste");
  });
});
