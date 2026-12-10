import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compressPostcodes, geoComplete, geoDeliveryFilter, geoLabel, keepAreaLabel, normalizeZones, parseEuro, paymentOptions, postcodesInArea, shopOrderState, shopQuote, unitPriceFor, validateProduct, type ShopProductInput } from "../shared/shop";
import { readDeliveryArea } from "../shared/german-states";
import type { PlaceLookup } from "../shared/territories";
import { inCategories } from "./statistics";
import { computeGeoFlows } from "../shared/plz-regions";
import { describeOrderStation } from "../shared/order-chain";

/**
 * Version 396 – Wünsche vom 28.11.2026 (abends):
 *  - Lead-Shop wie bei Amazon: Käufer buchen Leads selbst (Menge, Kategorie, Gebiet, Zahlungsart) – mit Bestellung, Lieferkette und Rechnung
 *  - Menü „Produkte“ nach dem Blueprint (eigene Worte und Gestaltung): Produkte anlegen, Gebiet fest oder selbst gewählt, Käufer freischalten
 *  - API-Fehler: Zeitraum und Lead-Kategorie wie bei den Leads · Dashboard: Filter schlank, mehrere Sparten, drei Kennzahlen
 *  - „PrePing abgelehnt“ heißt überall „Vorab abgelehnt“ · Menüpunkt „Auslieferung“ heißt „Bestellung“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const base: ShopProductInput = { name: "Solar Premium", description: null, categoryId: 3, price: 15, minQuantity: 10, maxQuantity: 200, paymentModel: "prepaid", allowOpenEnded: false, selfServiceGeo: false, geoCountry: "DE", geoScope: "nationwide", geoPostalCode: null, geoRadiusKm: null, geoZones: [], geoPrices: [] };
// kleine Karte: drei Orte im Großraum Frankfurt und einer in Hamburg (Koordinaten gerundet)
const places = [{ plz: "60311", place: "Frankfurt", lat: 50.11, lng: 8.68 }, { plz: "60313", place: "Frankfurt", lat: 50.117, lng: 8.684 }, { plz: "63065", place: "Offenbach", lat: 50.104, lng: 8.766 }, { plz: "20457", place: "Hamburg", lat: 53.54, lng: 9.99 }];
const lookup: PlaceLookup = { place: (name) => places.filter((entry) => entry.place === name), coords: (plz) => places.find((entry) => entry.plz === plz) ?? null, all: () => places };

describe("Produkte prüfen wie im Blueprint", () => {
  it("Klartext-Meldungen für Name, Kategorie, Preis, Mengen, Land und Gebiet", () => {
    expect(validateProduct({ ...base, name: "" }).errors).toContain("Bitte einen Namen eingeben.");
    expect(validateProduct({ ...base, name: "A" }).errors).toContain("Name muss zwischen 2 und 120 Zeichen lang sein.");
    expect(validateProduct({ ...base, categoryId: null }).errors).toContain("Bitte eine Lead-Kategorie wählen.");
    expect(validateProduct({ ...base, price: Number.NaN }).errors).toContain("Bitte einen gültigen Lead-Preis eingeben.");
    expect(validateProduct({ ...base, minQuantity: 1001 }).errors).toContain("Mindestmenge muss zwischen 1 und 1000 liegen.");
    expect(validateProduct({ ...base, maxQuantity: 5 }).errors).toContain("Maximalbestellmenge muss eine ganze Zahl ≥ Mindestbestellmenge sein (oder leer für unbegrenzt).");
    expect(validateProduct({ ...base, geoCountry: "US" }).errors).toContain("Ungültiger Ländercode.");
    expect(validateProduct({ ...base, geoScope: "regional", geoPostalCode: "603", geoRadiusKm: 50 }).errors).toContain("Bitte die Geo-Angaben vervollständigen.");
    expect(validateProduct({ ...base, selfServiceGeo: true, geoPrices: [] }).errors).toContain("Bitte mindestens eine Gebietsart mit Preis freigeben.");
    expect(validateProduct(base).errors).toEqual([]);
  });
  it("laufend buchen nur bei „je Lead“ – beim Paket wird es ausgeschaltet; Preis mit Komma oder Punkt", () => {
    expect(validateProduct({ ...base, allowOpenEnded: true }).product.allowOpenEnded).toBe(false);
    expect(validateProduct({ ...base, paymentModel: "per_lead", allowOpenEnded: true }).product.allowOpenEnded).toBe(true);
    expect(parseEuro("15,5")).toBe(15.5); expect(parseEuro("15.50")).toBe(15.5); expect(parseEuro("15,555")).toBeNaN(); expect(parseEuro("abc")).toBeNaN();
  });
  it("Gebiet: Bundesländer mit echtem Namen, PLZ-Bereiche als 1–5 Ziffern, Umkreise mit PLZ und 1–1000 km", () => {
    expect(normalizeZones("state", [{ type: "state", value: "hessen" }, { type: "state", value: "Atlantis" }])).toEqual([{ type: "state", value: "Hessen" }]);
    expect(normalizeZones("zip_prefix", [{ type: "zip_prefix", value: "60, 61; 60 ab1" }]).map((zone) => zone.value)).toEqual(["60", "61"]);
    expect(normalizeZones("multi_radius", [{ type: "radius", value: "60311", radiusKm: 50 }, { type: "radius", value: "603", radiusKm: 20 }, { type: "radius", value: "20457", radiusKm: 5000 }])).toEqual([{ type: "radius", value: "60311", radiusKm: 50 }]);
    expect(geoComplete({ scope: "regional", postalCode: "60311", radiusKm: 50 })).toBe(true);
    expect(geoLabel({ scope: "regional", postalCode: "60311", radiusKm: 50 })).toBe("Umkreis 50 km um 60311");
  });
});

describe("Preis einer Buchung", () => {
  const self: ShopProductInput = { ...base, selfServiceGeo: true, geoPrices: [{ scope: "nationwide", price: 60 }, { scope: "regional", price: 75, minRadiusKm: 30 }] };
  it("Netto, Umsatzsteuer und Gesamt – Mindest- und Höchstmenge mit Klartext", () => {
    const quote = shopQuote(base, { quantity: 100, geo: { scope: "nationwide" } }, { rate: 19, mode: "standard" });
    expect([quote.net, quote.tax, quote.gross]).toEqual([1500, 285, 1785]);
    expect(shopQuote(base, { quantity: 5, geo: { scope: "nationwide" } }).errors).toContain("Mindestens 10 Leads.");
    expect(shopQuote(base, { quantity: 500, geo: { scope: "nationwide" } }).errors).toContain("Höchstens 200 Leads.");
    expect(shopQuote(base, { quantity: 100, geo: { scope: "nationwide" } }, { rate: 19, mode: "reverse_charge" }).tax).toBe(0);
  });
  it("Gebiet selbst gewählt: Preis je Gebietsart, Mindest-Radius, laufend nur wenn erlaubt", () => {
    expect(unitPriceFor(self, "regional")).toBe(75); expect(unitPriceFor(self, "state")).toBeNull();
    expect(shopQuote(self, { quantity: 20, geo: { scope: "regional", postalCode: "60311", radiusKm: 10 } }).errors).toContain("Mindest-Radius ist 30 km — weniger ist nicht möglich.");
    expect(shopQuote(self, { quantity: 20, geo: { scope: "state", zones: [{ type: "state", value: "Hessen" }] } }).errors).toContain("Diese Gebietsart ist für das Produkt nicht freigegeben.");
    expect(shopQuote(base, { quantity: null, openEnded: true, geo: { scope: "nationwide" } }).errors).toContain("Laufend buchen geht bei diesem Produkt nicht – bitte eine Menge wählen.");
    const open = shopQuote({ ...base, paymentModel: "per_lead", allowOpenEnded: true }, { quantity: null, openEnded: true, geo: { scope: "nationwide" } });
    expect(open.errors).toEqual([]); expect(open.net).toBeNull();
  });
  it("Zahlungsarten: Guthaben nur, wenn es reicht; „nur Guthaben“ ohne Rechnung; gesperrt bestellt nicht", () => {
    const enabled = (input: Parameters<typeof paymentOptions>[0]) => paymentOptions(input).filter((option) => option.enabled).map((option) => option.method);
    expect(enabled({ paymentModel: "prepaid", memberPaymentMode: "standard", balance: 100, gross: 1785 })).toEqual(["rechnung"]);
    expect(enabled({ paymentModel: "prepaid", memberPaymentMode: "vorkasse", balance: 2000, gross: 1785 })).toEqual(["guthaben"]);
    expect(enabled({ paymentModel: "prepaid", memberPaymentMode: "karte_pro_lead", balance: 0, gross: 1785 })).toEqual(["rechnung", "karte"]);
    expect(enabled({ paymentModel: "per_lead", memberPaymentMode: "standard", balance: 0, gross: null })).toEqual(["rechnung"]);
    expect(enabled({ paymentModel: "prepaid", memberPaymentMode: "gesperrt", balance: 9999, gross: 10 })).toEqual([]);
  });
});

describe("Gebiet → Liefergebiet der Bestellung", () => {
  it("Umkreis: PLZ aus den Koordinaten, kurz geschrieben – genau, nur wenn jede PLZ eines Anfangs dazugehört", () => {
    const filter = geoDeliveryFilter({ scope: "regional", postalCode: "60311", radiusKm: 15 }, lookup);
    expect(filter.error).toBeUndefined(); expect(filter.count).toBe(3); expect(filter.label).toBe("Umkreis 15 km um 60311");
    expect(filter.postcodes).toBe("6"); // alle bekannten PLZ mit 6 liegen im Umkreis
    expect(readDeliveryArea(filter.postcodes).prefixes).toEqual(["6"]);
    expect(compressPostcodes(["60311", "60313"], ["60311", "60313", "63065"])).toEqual(["60"]);
    expect(geoDeliveryFilter({ scope: "regional", postalCode: "99999", radiusKm: 10 }, lookup).error).toBe("Die Postleitzahl 99999 kennen wir nicht.");
    expect(postcodesInArea({ scope: "zip_prefix", zones: [{ type: "zip_prefix", value: "60" }] }, lookup)).toEqual(["60311", "60313"]);
  });
  it("Bundesländer und PLZ-Bereiche gehen als Text ins Liefergebiet, bundesweit bleibt leer", () => {
    expect(geoDeliveryFilter({ scope: "state", zones: [{ type: "state", value: "Hessen" }, { type: "state", value: "Bayern" }] }).postcodes).toBe("Hessen, Bayern");
    expect(geoDeliveryFilter({ scope: "nationwide" }).postcodes).toBeNull();
  });
  it("Gebiet in Worten bleibt an der Bestellung, solange die PLZ dieselben sind – und steht so in der Lieferkette", () => {
    expect(keepAreaLabel({ postcodes: "6", minAgeDays: null }, { postcodes: "6", areaLabel: "Umkreis 15 km um 60311" }).areaLabel).toBe("Umkreis 15 km um 60311");
    expect(keepAreaLabel({ postcodes: "60, 61" }, { postcodes: "6", areaLabel: "Umkreis 15 km um 60311" }).areaLabel).toBeNull();
    const station = describeOrderStation({ order: { id: 1, orderNumber: "ORD-1", name: "Shop", status: "aktiv", buyerName: "Kunde", unitPrice: "42.00", quantity: 100, deliveredCount: 3 } as never, config: { advancedFilters: { postcodes: "6", areaLabel: "Umkreis 15 km um 60311" }, deliveryDays: [] } as never, mainCategoryId: 1, categoryName: () => "Photovoltaik", supplierName: () => "" } as never);
    expect(station.facts.find((fact) => fact.key === "gebiet")?.value).toBe("Umkreis 15 km um 60311");
  });
  it("Stand einer Buchung: wartet, läuft x von y, pausiert, geliefert, beendet", () => {
    expect(shopOrderState({ status: "wartet", quantity: 100 }).label).toBe("Wartet auf Freigabe");
    expect(shopOrderState({ status: "aktiv", quantity: 100 }, { status: "aktiv", deliveredCount: 37 }).label).toBe("Läuft – 37 von 100");
    expect(shopOrderState({ status: "aktiv", quantity: 100 }, { status: "pausiert", deliveredCount: 37 }).label).toBe("Pausiert – 37 von 100");
    expect(shopOrderState({ status: "aktiv", quantity: 100 }, { status: "aktiv", deliveredCount: 100 }).key).toBe("geliefert");
    expect(shopOrderState({ status: "aktiv", quantity: null }, { status: "storniert", deliveredCount: 4 }).label).toBe("Beendet");
  });
});

describe("Mehrere Kategorien (Dashboard, Karte, Leads)", () => {
  it("eine, mehrere oder alle – leer heißt alle", () => {
    expect(inCategories(3, {})).toBe(true); expect(inCategories(3, { categoryIds: [3, 5] })).toBe(true); expect(inCategories(4, { categoryIds: [3, 5] })).toBe(false); expect(inCategories(4, { categoryId: 4 })).toBe(true);
    const flows = computeGeoFlows([{ postcode: "60311", result: "angenommen", unitPrice: 10, categoryId: 3, categoryName: "PV", supplierName: "L", buyerName: "K", occurredAt: new Date() }, { postcode: "20457", result: "angenommen", unitPrice: 10, categoryId: 4, categoryName: "WP", supplierName: "L", buyerName: "K", occurredAt: new Date() }] as never, { categoryIds: [3] });
    expect(flows.totals.delivered).toBe(1);
  });
});

describe("Oberfläche, Rechte und Anbindung", () => {
  const routers = read("./routers.ts");
  it("Admin-Rechte für Produkte, Käufer dürfen buchen und zurückziehen", () => {
    for (const name of ["saveShopProduct", "duplicateShopProduct", "deleteShopProduct", "setShopProductActive", "setShopProductBuyers", "decideShopOrder", "saveShopSettings"]) expect(routers).toMatch(new RegExp(`ADMIN_ONLY_MUTATIONS = new Set\\(\\[[^\\]]*"${name}"`));
    for (const name of ["shopProducts", "shopProduct", "shopBuyers", "shopWaitingCount"]) { expect(routers).toMatch(new RegExp(`const RESTRICTED_QUERIES = new Set\\(\\[[^\\]]*"${name}"`)); expect(routers).toMatch(new RegExp(`const ADMIN_ONLY_QUERIES = new Set\\(\\[[^\\]]*"${name}"`)); }
    expect(routers).toMatch(/käufer: new Set\(\[[^\]]*"placeShopOrder", "cancelShopOrder"/);
  });
  it("Menü: „Produkte“ vor „Rechnungen“, Kundenbereich „Shop“ nur für Käufer, „Auslieferung“ heißt „Bestellung“", () => {
    const workspace = read("../client/src/components/FluxoraWorkspace.tsx");
    expect(workspace).toContain('{ label: "ABRECHNUNG", pages: ["Produkte", "Rechnungen"] }');
    expect(workspace).toContain('export const PAGE_LABELS: Partial<Record<Page, string>> = { Bestellungen: "Auslieferung" };'); // seit v429 „Auslieferung“
    expect(read("./customer-area.ts")).toContain('(page !== "Shop" || partnerType === "käufer")');
    expect(read("../drizzle/0130_produkte_shop.sql")).toContain("JSON_ARRAY_APPEND(`visibleAreas`, '$', 'Shop')");
  });
  it("Abrechnung: Paket-Leads nicht doppelt abrechnen, Paket mit Guthaben ist bezahlt", () => {
    const invoicing = read("./invoicing.ts");
    expect(invoicing).toContain("async function selfBilledShopOrderIds("); // seit v397 auch „Je Lead“ wöchentlich / alle 2 Wochen
    expect(invoicing).toContain('if (shop?.paymentMethod === "guthaben") await addPayment(');
  });
  it("„PrePing abgelehnt“ heißt „Vorab abgelehnt“ – mit Erklärung; Dashboard ohne Dubletten und Reklamationen", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).not.toContain('label="Vorab abgelehnt"'); expect(dashboard).toContain('{ key: "duplicates", group: "nicht", label: "Dublette"'); expect(dashboard).toContain('{ key: "refused", group: "nicht", label: "Abgelehnt"'); /* v480: Block „Nicht genommen“ */ /* v422: Absagen getrennt – Dublette und Abgelehnt; von v472 bis v475 unter „API-Fehler“ → „Push-Versuche“, seit v476 wieder im Dashboard */ // seit v400 ohne eigene Kachel – „Vorab abgelehnt“ steht in der Bestellverteilung
    expect(dashboard).not.toContain('label="Dubletten"'); expect(dashboard).not.toContain('label="Reklamationen"');
    expect(dashboard).not.toContain("PrePing abgelehnt</");
    expect(read("../shared/partner-report.ts")).toContain('rejected: { label: "Abgelehnt", tone: "bad" }, duplicate: { label: "Dublette", tone: "calm" }'); // v481: wie im Dashboard getrennt (bis v480 „Vorab abgelehnt“)
    expect(read("../client/src/components/PartnerReport.tsx")).not.toMatch(/label="PrePing abgelehnt"/);
  });
  it("Dashboard und Karte: Zeitraum und Kategorien in einer Zeile, Kategorien mehrfach wählbar", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx") + read("../client/src/components/PeriodCategoryBar.tsx") + read("../client/src/lib/dashboardPeriod.ts") /* v429: die Leiste ist ein eigener Baustein (auch für die Gespräche) */;
    expect(dashboard).toContain('<section className="db-filterbar is-compact is-hero" aria-label={ariaLabel}>'); // seit v400 als schlanke Leiste mittig
    expect(dashboard).toContain("<CategoryMultiSelect categories={categories} value={categoryIds} onChange={onCategories}"); expect(dashboard).toContain("categories={categories.data ?? []} categoryIds={pickedIds} onCategories={setCategoryIds}");
    expect(read("../client/src/components/LeadMap.tsx")).not.toContain("lead-map-controls"); // seit v400 folgt die Karte der Leiste oben – keine eigenen Filter mehr
    expect(routers).toMatch(/orderDeliveryStatistics: leadopsProcedure\.input\(z\.object\(\{[^}]*categoryIds: z\.array/);
  });
  it("API-Fehler: Zeitraum wie bei Leads und Lead-Kategorie in einer Zeile", () => {
    const page = read("../client/src/components/ApiErrorsWorkspace.tsx");
    expect(page).toContain('<section className="af-toolbar" aria-label="Probleme filtern">');
    expect(page).toContain('["last_two_weeks", "Letzte 2 Wochen"]');
    expect(page).toContain('<CategoryMultiSelect categories={categories.data ?? []} value={categoryIds} onChange={setCategoryIds} allLabel="Alle Lead-Kategorien"');
  });
  it("Leads: Käufer und Lieferant in der Zeile, im Bereich „Filter“ nur die übrigen – mit Preis", () => {
    const leads = read("../client/src/components/LiveLeads.tsx");
    expect(leads).toContain('<select aria-label="Käufer wählen"'); expect(leads).toContain('<select aria-label="Lieferant wählen"');
    const panel = leads.slice(leads.indexOf('<div className="lt-filters-grid">'), leads.indexOf("</div>\n      </div>}", leads.indexOf('<div className="lt-filters-grid">')));
    expect(panel).toContain("Preis von (€)"); expect(panel).not.toContain("Käufer filtern"); expect(panel).not.toContain("Lieferant filtern"); expect(panel).not.toContain("Kategorie filtern"); expect(panel).not.toContain('aria-label="Erstellt ab"');
  });
  it("Gestaltung: rot nur im hellen, lila nur im dunklen Design; Pfeil der Auswahlfelder mit Luft; gewählte Leads-Kachel in Kopf-Farbe", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("/* ───────── Version 396"));
    const rules = Array.from(block.matchAll(/([^{}]+)\{([^{}]*)\}/g)).map((match) => ({ selector: match[1].replace(/\s+/g, " ").trim(), body: match[2] })).filter((rule) => !rule.selector.startsWith("@"));
    for (const rule of rules) { if (/#bc001d|#e3001b|#c4001f|#fb2c36|#9f0018/i.test(rule.body)) expect(rule.selector).toMatch(/html:not\(\.dark\)/); if (/#7a70f5|#a39bff|#8278ff|#6258df|rgba\(130,120,255/i.test(rule.body)) expect(rule.selector).toMatch(/html\.dark/); }
    expect(block).toContain("background-position:right 14px center!important");
    expect(block).toContain("html:not(.dark) .lo-tile.is-active{background:transparent}"); // seit v401 ohne rote Füllung – weiß, gewählt an roter Zahl und rotem Balken
    expect(block).not.toContain("html:not(.dark) .lo-tile.is-active strong{color:#ffffff!important}"); // keine weiße Schrift mehr (wäre auf Weiß unsichtbar)
  });
});
