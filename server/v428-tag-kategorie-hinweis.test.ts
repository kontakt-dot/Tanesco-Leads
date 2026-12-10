import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  QUANTITY_MODES, categoryAmount, categoryQuantitySum, countByCategory, countTowardsQuantity, orderProgress, quantityMode, quantityReached, quantityResume,
  quantityText, quantityUnit, quantityWindow, readCategoryQuantities, storeCategoryQuantities,
} from "../shared/order-quantity";
import { evaluateOrderEligibility } from "./order-eligibility";
import { wattfoxPayload, wattfoxTestLeads, wattfoxWithoutField } from "../shared/wattfox";
import { computeOrderDistribution, UNORDERED_NAME } from "./statistics";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 428 (02.12.):
 *  1. Leadmenge „Täglich“ – so viele Leads je Tag; ist sie erreicht, pausiert die Bestellung bis Mitternacht.
 *  2. Menge je Kategorie – z. B. Wärmepumpe 100 und Photovoltaik 30 am Tag; eine Kategorie ohne Zahl hat keine Grenze.
 *  3. Wattfox: Das Hinweisfeld blieb leer (nur Testleads trugen „TESTLEAD – bitte nicht bearbeiten“) – bis Version 470. Seit Version 471
 *     (Wunsch vom 09.12.) ist es wieder gefüllt; die Prüfungen dazu stehen in server/v471-wattfox-hinweisfeld.test.ts.
 *  4. Bestellverteilung: Die Zeile ohne Bestellung heißt „Manuell ausgeliefert“ (vorher „Nicht zugeordnet“).
 *  5. Gespräche: Statt „Rohdaten“ steht „Kein Lead“ bzw. „Noch kein Lead“.
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const at = (iso: string) => new Date(iso);
const wednesday = at("2026-12-02T14:30:00Z"); // Mittwoch, 15:30 Uhr deutscher Zeit
const PV = 3; const WP = 5; const name = (id: number) => (id === PV ? "Photovoltaik" : id === WP ? "Wärmepumpe" : `Kategorie ${id}`);
const config = { active: true, ongoing: true, startsAt: null, endsAt: null, deliveryDays: [], pauses: [], requestedQuantity: 0, advancedFilters: {}, supplierRestrictions: {} };
const lead = { supplierId: null, postcode: "10115", cost: 0 };

describe("Version 428 – Leadmenge „Täglich“", () => {
  it("der Tag läuft nach deutscher Zeit von Mitternacht bis Mitternacht; voll heißt „ab morgen wieder“", () => {
    expect(QUANTITY_MODES.map((mode) => mode.label)).toEqual(["Einmalig", "Täglich", "Wöchentlich", "Monatlich", "Unbegrenzt"]);
    expect(quantityWindow("tag", wednesday)).toEqual({ from: at("2026-12-01T23:00:00.000Z"), until: at("2026-12-02T22:59:59.999Z"), next: at("2026-12-02T23:00:00.000Z") });
    expect(quantityWindow("tag", at("2026-07-15T21:30:00Z"))!.from).toEqual(at("2026-07-14T22:00:00.000Z")); // Sommerzeit: 23:30 Uhr am 15.07. – noch der 15.07.
    expect(quantityWindow("tag", at("2026-07-15T22:30:00Z"))!.from).toEqual(at("2026-07-15T22:00:00.000Z")); // 00:30 Uhr am 16.07. – schon der neue Tag
    expect(quantityResume("tag", wednesday)).toBe("ab morgen");
    expect(quantityReached("tag", 30, 30, wednesday)).toBe("Tagesmenge erreicht (30/30) – ab morgen wieder");
    expect(quantityText(30, "tag")).toBe("30 Leads am Tag"); expect(quantityText(1, "tag")).toBe("1 Lead am Tag"); expect(quantityUnit("tag")).toBe("Leads am Tag");
    const rows = [{ occurredAt: at("2026-12-01T22:30:00Z") /* 23:30 Uhr am Vortag */ }, { occurredAt: at("2026-12-01T23:10:00Z") /* 00:10 Uhr */ }, { occurredAt: at("2026-12-02T14:00:00Z") }];
    expect(countTowardsQuantity(rows, "tag", wednesday)).toBe(2);
  });

  it("Auslieferung und Seiten: „Tagesmenge erreicht (2/2) – ab morgen wieder“, „18 offen heute“, voll „Voll – weiter ab morgen“", () => {
    expect(evaluateOrderEligibility({ ...config, requestedQuantity: 2, quantityPeriod: "tag" }, lead, 1, wednesday)).toEqual({ eligible: true });
    expect(evaluateOrderEligibility({ ...config, requestedQuantity: 2, quantityPeriod: "tag" }, lead, 2, wednesday)).toEqual({ eligible: false, reason: "Tagesmenge erreicht (2/2) – ab morgen wieder" });
    expect(orderProgress({ quantity: 30, deliveredCount: 400, quantityPeriod: "tag", periodDelivered: 12 }, wednesday)).toMatchObject({ mode: "tag", amount: 30, counted: 12, share: 40, remaining: 18, reached: false, scope: "heute", foot: "18 offen heute", label: "18 offen heute", categories: [] });
    expect(orderProgress({ quantity: 30, deliveredCount: 400, quantityPeriod: "tag", periodDelivered: 30 }, wednesday)).toMatchObject({ reached: true, foot: "Tagesmenge erreicht – ab morgen wieder", label: "Voll – weiter ab morgen" });
  });
});

describe("Version 428 – Menge je Kategorie", () => {
  it("lesen, speichern, Summe: nur Kategorien der Bestellung mit einer Menge ab 1; leer = ohne Grenze", () => {
    expect(readCategoryQuantities({ [WP]: "100", [PV]: 30, x: 4, 7: 0, 9: -2 })).toEqual([{ categoryId: PV, amount: 30 }, { categoryId: WP, amount: 100 }]);
    expect(readCategoryQuantities([{ categoryId: WP, amount: 100 }, { categoryId: PV, amount: 30.7 }])).toEqual([{ categoryId: PV, amount: 30 }, { categoryId: WP, amount: 100 }]);
    expect(readCategoryQuantities(null)).toEqual([]); expect(readCategoryQuantities("100")).toEqual([]);
    expect(storeCategoryQuantities([{ categoryId: PV, amount: 30 }, { categoryId: WP, amount: 100 }, { categoryId: 9, amount: 5 }], [PV, WP])).toEqual({ [PV]: 30, [WP]: 100 }); // fremde Kategorie fällt weg
    expect(storeCategoryQuantities([{ categoryId: PV, amount: null }, { categoryId: WP, amount: undefined }], [PV, WP])).toBeNull();
    expect(categoryAmount({ [PV]: 30 }, PV)).toBe(30); expect(categoryAmount({ [PV]: 30 }, WP)).toBeNull(); expect(categoryAmount(null, PV)).toBeNull();
    expect(categoryQuantitySum({ [PV]: 30, [WP]: 100 }, [PV, WP])).toBe(130); expect(categoryQuantitySum({ [WP]: 100 }, [PV, WP])).toBeNull(); // eine Kategorie ohne Grenze → keine Summe
    expect(quantityText(130, "tag", { [PV]: 30, [WP]: 100 }, name)).toBe("Photovoltaik 30 · Wärmepumpe 100 am Tag");
    expect(quantityText(null, "woche", { [WP]: 50 }, name)).toBe("Wärmepumpe 50 je Woche"); expect(quantityText(null, "einmalig", { [PV]: 200 }, name)).toBe("Photovoltaik 200 insgesamt");
    expect(quantityMode(null, "tag", { [WP]: 100 })).toBe("tag"); expect(quantityMode(null, "tag", null)).toBe("unbegrenzt");
  });

  it("zählen je Kategorie im laufenden Zeitraum", () => {
    const rows = [
      { occurredAt: at("2026-12-01T20:00:00Z"), categoryId: WP }, // gestern
      { occurredAt: at("2026-12-02T08:00:00Z"), categoryId: WP }, { occurredAt: at("2026-12-02T09:00:00Z"), categoryId: WP }, { occurredAt: at("2026-12-02T10:00:00Z"), categoryId: PV },
      { occurredAt: at("2026-12-02T11:00:00Z"), categoryId: null },
    ];
    expect(Object.fromEntries(countByCategory(rows, "tag", wednesday))).toEqual({ [WP]: 2, [PV]: 1 });
    expect(Object.fromEntries(countByCategory(rows, "einmalig", wednesday))).toEqual({ [WP]: 3, [PV]: 1 });
  });

  it("Auslieferung: jede Kategorie hält ihre eigene Menge – „Tagesmenge für Wärmepumpe erreicht (100/100) – ab morgen wieder“; Photovoltaik läuft weiter", () => {
    const split = { ...config, requestedQuantity: 0, quantityPeriod: "tag", categoryQuantities: { [PV]: 30, [WP]: 100 } };
    expect(evaluateOrderEligibility(split, { ...lead, categoryId: WP }, 129, wednesday, 100, "Wärmepumpe")).toEqual({ eligible: false, reason: "Tagesmenge für Wärmepumpe erreicht (100/100) – ab morgen wieder" });
    expect(evaluateOrderEligibility(split, { ...lead, categoryId: PV }, 129, wednesday, 29, "Photovoltaik")).toEqual({ eligible: true });
    expect(evaluateOrderEligibility(split, { ...lead, categoryId: PV }, 130, wednesday, 30, "Photovoltaik")).toEqual({ eligible: false, reason: "Tagesmenge für Photovoltaik erreicht (30/30) – ab morgen wieder" });
    expect(evaluateOrderEligibility(split, { ...lead, categoryId: 7 }, 500, wednesday, 400, "Kategorie 7")).toEqual({ eligible: true }); // keine eigene Menge → keine Grenze
    expect(evaluateOrderEligibility({ ...split, quantityPeriod: "einmalig" }, { ...lead, categoryId: WP }, 100, wednesday, 100, "Wärmepumpe")).toEqual({ eligible: false, reason: "Leadmenge für Wärmepumpe erreicht (100/100)" });
    expect(evaluateOrderEligibility(split, { ...lead, categoryId: WP }, 100, wednesday, 100)).toEqual({ eligible: false, reason: "Tagesmenge für diese Kategorie erreicht (100/100) – ab morgen wieder" });
  });

  it("Seiten: je Kategorie „gezählt/Menge“, die Summe nur, wenn jede Kategorie eine Menge hat", () => {
    const both = orderProgress({ quantity: 130, deliveredCount: 900, quantityPeriod: "tag", categoryQuantities: { [PV]: 30, [WP]: 100 }, categoryIds: [PV, WP], periodByCategory: { [PV]: 30, [WP]: 80 } }, wednesday);
    expect(both).toMatchObject({ mode: "tag", amount: 130, counted: 110, share: 85, remaining: 20, reached: false, foot: "20 offen heute" });
    expect(both.categories).toEqual([{ categoryId: PV, amount: 30, counted: 30, reached: true }, { categoryId: WP, amount: 100, counted: 80, reached: false }]);
    const full = orderProgress({ quantity: 130, deliveredCount: 900, quantityPeriod: "tag", categoryQuantities: { [PV]: 30, [WP]: 100 }, categoryIds: [PV, WP], periodByCategory: { [PV]: 30, [WP]: 100 } }, wednesday);
    expect(full).toMatchObject({ reached: true, label: "Voll – weiter ab morgen" });
    const open = orderProgress({ quantity: null, deliveredCount: 50, quantityPeriod: "woche", categoryQuantities: { [WP]: 100 }, categoryIds: [PV, WP], periodByCategory: { [PV]: 12, [WP]: 40 } }, wednesday);
    expect(open).toMatchObject({ mode: "woche", amount: null, share: null, counted: 52, remaining: 60, reached: false }); // Photovoltaik ohne Grenze
    expect(open.categories).toEqual([{ categoryId: PV, amount: null, counted: 12, reached: false }, { categoryId: WP, amount: 100, counted: 40, reached: false }]);
  });

  it("Datenbank, Server, Vorschau und Formular", () => {
    const sql = read("../drizzle/0137_menge_tag_kategorie.sql");
    expect(sql).toContain("MODIFY COLUMN `quantityPeriod` enum('einmalig','tag','woche','monat') NOT NULL DEFAULT 'einmalig'"); expect(sql).toContain("ADD `categoryQuantities` json");
    expect(read("../drizzle/meta/_journal.json")).toContain('"tag": "0137_menge_tag_kategorie"');
    expect(read("../drizzle/schema.ts")).toContain('categoryQuantities: json("categoryQuantities")');
    const routers = read("./routers.ts");
    expect(routers).toContain("const split = storeCategoryQuantities(input.categoryQuantities, input.categoryIds);"); expect(routers).toContain("const quantity = split ? categoryQuantitySum(split, input.categoryIds) : input.quantity;");
    expect(routers).toContain("requestedQuantity: split ? 0 : quantity ?? 0");
    const pipeline = read("./lead-pipeline.ts");
    expect(pipeline).toContain("deliveredByCategory.set(orderId, countByCategory(deliveredRows.filter((row) => row.orderId === orderId), configs.find((row) => row.orderId === orderId)?.quantityPeriod, now));");
    expect(read("./order-period.ts")).toContain("export async function orderPeriodCounts(");
    const demo = read("../client/src/demo/" + "back" + "end.ts");
    expect(demo).toContain("storeCategoryQuantities("); expect(demo).toContain("countByCategory(");
    const form = read("../client/src/components/OrderWorkspace.tsx");
    expect(form).toContain(">Zusammen für alle Kategorien</button>"); expect(form).toContain(">Je Kategorie</button>"); expect(form).toContain('aria-label="Menge je Kategorie"');
    expect(form).toContain("Bitte bei mindestens einer Kategorie eine Menge eintragen – oder „Unbegrenzt“ wählen.");
    expect(read("../client/src/components/OrderOverview.tsx")).toContain("order-progress-cats");
  });

  it("Hilfe: Täglich und je Kategorie", () => {
    const answer = helpAnswer("Wie stelle ich eine tägliche Menge je Kategorie ein, z. B. 100 Wärmepumpe am Tag?");
    expect(answer).toContain("Täglich (seit Version 428)"); expect(answer).toContain("Je Kategorie (seit Version 428)"); expect(answer).toContain("„Je Kategorie“");
  });
});

describe("Version 428 – Wattfox: Hinweisfeld (von v428 bis v470 leer, von v471 bis v474 voll, seit v475 nur Erreichbarkeit, Eigentümer, Dachmaterial)", () => {
  const [pvTest] = wattfoxTestLeads();
  it("echte Leads: ohne Test-Vermerk; Testleads: „TESTLEAD – bitte nicht bearbeiten“ in der ersten Zeile; die Felder von Wattfox bleiben gefüllt", () => {
    const real = wattfoxPayload({ ...pvTest.values, test: false }).payload;
    expect(String(real.notes)).not.toContain("TESTLEAD"); expect(String(real.notes).split("\n")).toEqual(["Erreichbarkeit: nachmittags", "Eigentümer: Ja", "Dachmaterial: Unbefestigte Dachziegel / Dachpfannen"]); // seit v475 nur diese drei Zeilen
    expect(real).toMatchObject({ productId: 2, ph_ausrichtungderflaeche: "Süd", stromverbrauch: 5000 });
    for (const test of wattfoxTestLeads({ all: true })) expect(String(wattfoxPayload(test.values).payload.notes).split("\n")[0], test.label).toBe("TESTLEAD – bitte nicht bearbeiten");
  });
  it("kennt Wattfox einen Wert nicht, fällt das Feld weg – seit v475 kommt der Wert nicht mehr ins Hinweisfeld", () => {
    const without = wattfoxWithoutField({ firstname: "Max", hz_gasanschluss: "Ja, im Haus" }, "hz_gasanschluss")!;
    expect(without.payload).toEqual({ firstname: "Max" }); expect(without).toMatchObject({ label: "Gasanschluss", value: "Ja, im Haus" });
    expect(read("./outbound-endpoints.ts")).toContain("Wattfox kennt den Wert ${list} nicht – ohne ${one ? \"dieses Feld\" : \"diese Felder\"} gesendet.`");
  });
  it("Hilfe sagt es", () => {
    const help = helpAnswer("Was steht bei Wattfox im Hinweisfeld?");
    expect(help).toContain("Von Version 428 bis 470 blieb das Hinweisfeld leer"); expect(help).toContain("von Version 471 bis 474 stand dort alles, was wir zusätzlich abfragen"); expect(help).toContain("seit Version 475 so, wie Wattfox es am 10.12.");
  });
});

describe("Version 428 – Namen in Bestellverteilung und Gesprächen", () => {
  it("Bestellverteilung: ohne Bestellung „Manuell ausgeliefert – Ohne Bestellung“", () => {
    expect(UNORDERED_NAME).toBe("Manuell ausgeliefert");
    const event = { leadId: 1, orderId: null, orderNumber: null, orderName: null, buyerName: "Beispiel Solar GmbH", supplierName: "Probe-Dialer", categoryId: PV, categoryName: "Photovoltaik", categoryColor: null, chainName: null, result: "angenommen", unitPrice: 0, occurredAt: at("2026-12-02T10:00:00Z") };
    expect(computeOrderDistribution([event]).rows[0]).toMatchObject({ orderName: "Manuell ausgeliefert", orderNumber: "Ohne Nummer", buyerName: "Beispiel Solar GmbH" });
    expect(helpAnswer("Was heißt Manuell ausgeliefert in der Bestellverteilung?")).toContain("bis Version 427 hieß die Zeile „Nicht zugeordnet“");
    expect(read("../client/src/components/LiveDashboard.tsx")).toContain("„Manuell ausgeliefert“ (bis Version 427 „Nicht zugeordnet“)");
  });
  it("Gespräche: „Kein Lead“ (zurückgewiesen) bzw. „Noch kein Lead“ statt „Rohdaten“ – beim Drüberfahren der Grund", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain('title={rawTagHint(call.decision)}>{call.decision === "zurueckgewiesen" ? "Kein Lead" : "Noch kein Lead"}</span>');
    expect(page).toContain("Zurückgewiesen – daraus ist kein Lead geworden.");
    expect(page).not.toContain(">Rohdaten</span>");
    const help = helpAnswer("Wieso steht hier Rohdaten bei dem Gespräch?");
    expect(help).toContain("„Kein Lead“"); expect(help).toContain("Kontakte vom Dialer");
  });
});
