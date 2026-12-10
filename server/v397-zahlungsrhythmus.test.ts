import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BILLING_INTERVAL_LABEL, BILLING_INTERVAL_WORD, INTERVAL_INVOICE_TEXT, intervalsText, normalizeIntervals, paymentOptions, shopQuote, validateProduct, type ShopProductInput } from "../shared/shop";
import { lastRhythmPeriod, lexofficeVoucherPayload, monthPeriod, periodEndOf, periodLabel, rhythmPeriodOf, weekStartOf, wholeSecond } from "../shared/invoices";
import { GERMAN_STATES_SORTED, parsePostcodePrefixes, postcodeHasPrefix, postcodeInState } from "../shared/german-states";
import { plzStateCodes } from "./plz-states";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 397 – Wünsche vom 29.11.2026:
 *  - „Je Lead“ auch wöchentlich und alle 2 Wochen bezahlen: im Produkt freigeben, beim Buchen wählen, die Software rechnet montags selbst ab
 *  - Leads-Filter: neben „Land“ auch „Bundesland“ (genau nach PLZ) und „PLZ-Gebiet“ (PLZ-Anfänge)
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const perLead: ShopProductInput = { name: "Wärmepumpe laufend", description: null, categoryId: 2, price: 38, minQuantity: 10, maxQuantity: null, paymentModel: "per_lead", allowOpenEnded: true, selfServiceGeo: false, geoCountry: "DE", geoScope: "nationwide", geoPostalCode: null, geoRadiusKm: null, geoZones: [], geoPrices: [] };
const iso = (date: Date) => date.toISOString();

describe("Version 397 – Zahlungsrhythmus", () => {
  it("erlaubte Rhythmen: nur bekannte, feste Reihenfolge, leer heißt monatlich (wie bis Version 396)", () => {
    expect(normalizeIntervals(undefined)).toEqual(["monthly"]); expect(normalizeIntervals([])).toEqual(["monthly"]); expect(normalizeIntervals("weekly")).toEqual(["monthly"]);
    expect(normalizeIntervals(["weekly", "quatsch", "monthly", "weekly"])).toEqual(["monthly", "weekly"]);
    expect(normalizeIntervals(["biweekly", "weekly", "monthly"])).toEqual(["monthly", "biweekly", "weekly"]);
    expect(intervalsText(["monthly", "biweekly", "weekly"])).toBe("monatlich, alle 2 Wochen oder wöchentlich"); expect(intervalsText(["weekly"])).toBe("wöchentlich"); expect(intervalsText(["monthly", "weekly"])).toBe("monatlich oder wöchentlich");
    expect(BILLING_INTERVAL_LABEL).toEqual({ monthly: "Monatlich", biweekly: "Alle 2 Wochen", weekly: "Wöchentlich" }); expect(BILLING_INTERVAL_WORD.biweekly).toBe("alle 2 Wochen");
    expect(INTERVAL_INVOICE_TEXT.weekly).toBe("Jeden Montag kommt die Rechnung für die Leads der Woche davor.");
  });

  it("Produkt prüfen: „Je Lead“ braucht mindestens einen Rhythmus, Pakete zahlen einmal vorab", () => {
    expect(validateProduct({ ...perLead, billingIntervals: [] }).errors).toContain("Bitte mindestens einen Zahlungsrhythmus wählen.");
    const saved = validateProduct({ ...perLead, billingIntervals: ["weekly", "monthly"] }); expect(saved.errors).toEqual([]); expect(saved.product.billingIntervals).toEqual(["monthly", "weekly"]);
    expect(validateProduct({ ...perLead }).product.billingIntervals).toEqual(["monthly"]); // altes Produkt ohne Angabe: monatlich
    const paket = validateProduct({ ...perLead, paymentModel: "prepaid", allowOpenEnded: false, maxQuantity: 200, billingIntervals: [] }); expect(paket.errors).toEqual([]); expect(paket.product.billingIntervals).toEqual(["monthly"]);
  });

  it("Buchen: der Käufer wählt einen freigegebenen Rhythmus – fehlt er, gilt der erste; ein anderer wird abgelehnt; Pakete haben keinen", () => {
    const product = { ...perLead, billingIntervals: ["biweekly", "weekly"] as ShopProductInput["billingIntervals"] };
    expect(shopQuote(product, { quantity: null, openEnded: true, geo: { scope: "nationwide" } }).interval).toBe("biweekly");
    const weekly = shopQuote(product, { quantity: 20, geo: { scope: "nationwide" }, interval: "weekly" }); expect(weekly.errors).toEqual([]); expect(weekly.interval).toBe("weekly"); expect(weekly.net).toBe(760);
    const monthly = shopQuote(product, { quantity: 20, geo: { scope: "nationwide" }, interval: "monthly" }); expect(monthly.errors).toContain("Dieser Zahlungsrhythmus ist für das Produkt nicht freigegeben.");
    expect(shopQuote({ ...perLead, paymentModel: "prepaid", allowOpenEnded: false }, { quantity: 20, geo: { scope: "nationwide" }, interval: "weekly" }).interval).toBeNull();
  });

  it("Zahlungsart „Auf Rechnung“ sagt, wann die Rechnung kommt", () => {
    const note = (interval?: "monthly" | "biweekly" | "weekly") => paymentOptions({ paymentModel: "per_lead", balance: 0, gross: null, interval }).find((option) => option.method === "rechnung")!.note;
    expect(note("weekly")).toBe("Jeden Montag für die Leads der Woche davor"); expect(note("biweekly")).toBe("Alle 2 Wochen für die gelieferten Leads"); expect(note("monthly")).toBe("Am Monatsende für alle gelieferten Leads"); expect(note()).toBe("Am Monatsende für alle gelieferten Leads");
  });

  it("Zeiträume nach deutscher Zeit: Woche Montag bis Sonntag, 2 Wochen fest ab Montag, 1. Januar 2024 – auch über die Zeitumstellung", () => {
    // Samstag, 21.11.2026: laufende Woche 16.–22.11., abgeschlossen 09.–15.11.; 2-Wochen-Abschnitt 16.–29.11., abgeschlossen 02.–15.11.
    const saturday = new Date("2026-11-21T19:55:00Z");
    expect(iso(weekStartOf(saturday))).toBe("2026-11-15T23:00:00.000Z");
    expect(rhythmPeriodOf("weekly", saturday)).toEqual({ start: new Date("2026-11-15T23:00:00.000Z"), end: new Date("2026-11-22T22:59:59.999Z") });
    expect(lastRhythmPeriod("weekly", saturday)).toEqual({ start: new Date("2026-11-08T23:00:00.000Z"), end: new Date("2026-11-15T22:59:59.999Z") });
    expect(rhythmPeriodOf("biweekly", saturday)).toEqual({ start: new Date("2026-11-15T23:00:00.000Z"), end: new Date("2026-11-29T22:59:59.999Z") });
    expect(periodLabel(lastRhythmPeriod("biweekly", saturday).start, lastRhythmPeriod("biweekly", saturday).end)).toBe("02.11.2026 – 15.11.2026");
    // Sonntag 23:30 deutscher Zeit gehört noch zur alten Woche, Montag 00:30 zur neuen
    expect(iso(weekStartOf(new Date("2026-11-22T22:30:00Z")))).toBe("2026-11-15T23:00:00.000Z"); expect(iso(weekStartOf(new Date("2026-11-22T23:30:00Z")))).toBe("2026-11-22T23:00:00.000Z");
    // Montag früh: die gerade abgeschlossene Woche / die abgeschlossenen zwei Wochen
    expect(lastRhythmPeriod("weekly", new Date("2026-11-23T05:00:00Z"))).toEqual({ start: new Date("2026-11-15T23:00:00.000Z"), end: new Date("2026-11-22T22:59:59.999Z") });
    expect(lastRhythmPeriod("biweekly", new Date("2026-11-30T05:00:00Z"))).toEqual({ start: new Date("2026-11-15T23:00:00.000Z"), end: new Date("2026-11-29T22:59:59.999Z") });
    // Zeitumstellung am 25.10.2026: die Woche hat eine Stunde mehr
    expect(rhythmPeriodOf("weekly", new Date("2026-10-22T10:00:00Z"))).toEqual({ start: new Date("2026-10-18T22:00:00.000Z"), end: new Date("2026-10-25T22:59:59.999Z") });
    // Abschnitte schließen lückenlos aneinander an
    let cursor = new Date("2026-01-05T12:00:00Z"); for (let index = 0; index < 30; index += 1) { const period = rhythmPeriodOf("biweekly", cursor); const next = rhythmPeriodOf("biweekly", new Date(period.end.getTime() + 1)); expect(next.start.getTime()).toBe(period.end.getTime() + 1); cursor = next.start; }
  });

  it("Leistungszeitraum: die Datenbank rundet 23:59:59,999 auf Mitternacht – gespeichert wird in ganzen Sekunden, ein Ende um Mitternacht zählt zum Vortag", () => {
    const november = monthPeriod(2026, 11); expect(iso(november.end)).toBe("2026-11-30T22:59:59.999Z");
    expect(iso(wholeSecond(november.end)!)).toBe("2026-11-30T22:59:59.000Z"); expect(wholeSecond(null)).toBeNull();
    const rounded = new Date("2026-11-30T23:00:00.000Z"); // so stand es bisher in der Datenbank: 01.12. 00:00 deutscher Zeit
    expect(iso(periodEndOf(rounded))).toBe("2026-11-30T22:59:59.999Z"); expect(periodEndOf(november.end)).toEqual(november.end); expect(iso(periodEndOf("2026-11-30T22:59:59.000Z"))).toBe("2026-11-30T22:59:59.000Z");
    expect(periodLabel(november.start, rounded)).toBe("01.11.2026 – 30.11.2026"); expect(periodLabel(november.start, november.end)).toBe("01.11.2026 – 30.11.2026");
    expect(read("./invoicing.ts")).toContain("periodStart: wholeSecond(input.periodStart), periodEnd: wholeSecond(input.periodEnd),");
    const voucher = lexofficeVoucherPayload({ kind: "rechnung", recipientName: "Kunde", invoiceDate: new Date("2026-12-01T08:00:00Z"), periodStart: november.start, periodEnd: rounded, taxRate: 19, taxMode: "standard", paymentTermsDays: 14, invoiceNumber: "RE-2026-0001" }, []);
    expect(voucher.shippingConditions).toEqual({ shippingType: "serviceperiod", shippingDate: "2026-11-01T00:00:00.000+01:00", shippingEndDate: "2026-11-30T23:59:59.999+01:00" }); // an lexoffice: 30.11., nicht 01.12.
  });

  it("Server: Abrechnung im Rhythmus läuft von selbst, einmalig je Lieferung, nicht im Abrechnungslauf", () => {
    const shop = read("./shop.ts"); const invoicing = read("./invoicing.ts");
    expect(shop).toContain("export async function runShopRhythmBilling("); expect(shop).toContain("export function startShopRhythmBilling(");
    expect(read("./_core/index.ts")).toContain("module.startShopRhythmBilling()");
    expect(invoicing).toContain("export async function linkDeliveries("); expect(invoicing).toContain("isNull(leadDeliveries.invoiceId)");
    expect(invoicing).toContain('and(eq(shopOrders.paymentModel, "per_lead"), inArray(shopOrders.billingInterval, ["weekly", "biweekly"]))');
    expect(read("../client/src/demo/invoicing.ts")).toMatch(/row\.paymentModel === "per_lead" && \(row\.billingInterval === "weekly" \|\| row\.billingInterval === "biweekly"\)/);
    const migration = read("../drizzle/0131_zahlungsrhythmus.sql"); expect(migration).toContain("ADD `billingIntervals` json"); expect(migration).toContain("ADD `billingInterval` enum('monthly','biweekly','weekly')");
    expect(read("../drizzle/meta/_journal.json")).toContain('"tag": "0131_zahlungsrhythmus"');
    const routers = read("./routers.ts"); expect(routers).toContain('billingIntervals: z.array(z.enum(["monthly", "biweekly", "weekly"])).max(3).optional()'); expect(routers).toContain('billingInterval: z.enum(["monthly", "biweekly", "weekly"]).nullable().optional()');
  });
});

describe("Version 397 – Leads nach Bundesland und PLZ-Gebiet", () => {
  it("Bundesland: genau über die PLZ-Daten, sonst grob über die ersten zwei Ziffern – nur fünfstellige deutsche PLZ", async () => {
    const codes = await plzStateCodes(); expect(codes.size).toBeGreaterThan(8000);
    expect(["80331", "10115", "20457", "60311", "63741", "63065", "01067"].map((plz) => codes.get(plz))).toEqual(["BY", "BE", "HH", "HE", "BY", "HE", "SN"]);
    const exact = (plz: string, state: string) => postcodeInState(plz, state, (code) => codes.get(code));
    expect(exact("63741", "Bayern")).toBe(true); expect(exact("63741", "Hessen")).toBe(false); expect(exact("63065", "Hessen")).toBe(true); expect(exact("63065", "Bayern")).toBe(false);
    expect(postcodeInState("63741", "Hessen")).toBe(true); // ohne PLZ-Daten nur grob: 63 gibt es in Hessen und Bayern
    expect(postcodeInState("80 331", "Bayern")).toBe(true); expect(postcodeInState("8033", "Bayern")).toBe(false); expect(postcodeInState("1010", "Berlin")).toBe(false); expect(postcodeInState("80331", "Atlantis")).toBe(false); expect(postcodeInState(null, "Bayern")).toBe(false);
    expect(GERMAN_STATES_SORTED).toHaveLength(16); expect(GERMAN_STATES_SORTED[0]).toBe("Baden-Württemberg"); expect(GERMAN_STATES_SORTED[15]).toBe("Thüringen");
  });

  it("PLZ-Gebiet: Anfänge aus 1–5 Ziffern, mit Komma, Leerzeichen oder Semikolon – ohne Doppelte", () => {
    expect(parsePostcodePrefixes("60, 61 635;60 abc 123456")).toEqual(["60", "61", "635"]); expect(parsePostcodePrefixes("")).toEqual([]); expect(parsePostcodePrefixes(undefined)).toEqual([]);
    expect(parsePostcodePrefixes(Array.from({ length: 80 }, (_, index) => String(10 + index)).join(","))).toHaveLength(50);
    expect(postcodeHasPrefix("60311", ["60"])).toBe(true); expect(postcodeHasPrefix("61118", ["60", "635"])).toBe(false); expect(postcodeHasPrefix("63 571", ["635"])).toBe(true); expect(postcodeHasPrefix("6", ["60"])).toBe(false);
  });

  it("Leads-Seite und Server: Bundesland und PLZ-Gebiet neben dem Land; Bundesland nur für Deutschland", () => {
    const leads = read("../client/src/components/LiveLeads.tsx");
    expect(leads).toContain('<span>Bundesland</span><select aria-label="Bundesland filtern"'); expect(leads).toContain('<span>PLZ-Gebiet</span><input aria-label="PLZ-Gebiet filtern"');
    expect(leads).toContain('state: (!contactsHidden && filters.state) || undefined, postcodePrefixes:'); // v483: ohne Kontaktdaten keine Orts-Filter expect(leads).toContain('disabled={filters.country === "AT" || filters.country === "CH"}');
    const routers = read("./routers.ts"); expect(routers).toContain('state: z.string().trim().max(40).refine((value) => GERMAN_STATE_NAMES.includes(value), "Unbekanntes Bundesland.").optional()');
    expect(routers).toContain("postcodePrefixes: z.array(z.string().regex(/^\\d{1,5}$/)).max(50).optional()");
    expect(routers).toMatch(/input\.state && \(\(lead\.country && lead\.country !== "DE"\) \|\| !postcodeInState\(/);
  });

  it("Hilfe kennt Zahlungsrhythmus und die neuen Filter", () => {
    expect(helpAnswer("Kann ein Käufer wöchentlich zahlen?")).toContain("Zahlungsrhythmus");
    expect(helpAnswer("Wie filtere ich Leads nach Bundesland?")).toContain("PLZ-Gebiet");
  });
});
