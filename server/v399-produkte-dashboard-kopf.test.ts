import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fieldLabel, inputErrorMessage, nanPath } from "../shared/input-errors";
import { parseEuro, validateProduct, type ShopProductInput } from "../shared/shop";
import { shopProductSchema } from "./routers";
import { computeDeliveredByCategory, computeDeliveryFigures, computeOrderDistribution, type OrderDistributionEvent } from "./statistics";

/**
 * Version 399:
 *  1. Produkte ließen sich nicht anlegen: Das Formular schickte bei fest vorgegebenem Gebiet das (unsichtbare, leere) Preisfeld „Bundesweit“
 *     als „keine Zahl“ mit – der Server lehnte jedes neue Produkt ab („geoPrices 1 – price fehlt.“). Deshalb kam bei Wattfox nichts im Shop an.
 *  2. Dashboard: In der Kachel „Ausgelieferte Leads“ stehen die Lead-Kategorien mit ihrer Zahl.
 *  3. Der farbige Kopf der Seiten schneidet keine Menüs mehr ab (Verträge → „Neuer Vertrag“ → „Mit KI schreiben“).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** So baute das Formular die Eingabe bis v398 (toInput in ProductsWorkspace) – neues Produkt, nur Name, Kategorie und Preis ausgefüllt. */
const fromForm = (overrides: Partial<ShopProductInput> = {}): ShopProductInput & { active: boolean; buyerIds: number[] } => ({
  name: "solar", description: "solar", categoryId: 7, price: parseEuro("49,00"), minQuantity: 1, maxQuantity: null, paymentModel: "prepaid", allowOpenEnded: false,
  selfServiceGeo: false, geoCountry: "DE", geoScope: "nationwide", geoPostalCode: null, geoRadiusKm: 50, geoZones: [],
  geoPrices: [{ scope: "nationwide", price: parseEuro(""), minRadiusKm: null }], // das leere Feld „Bundesweit“ – es gilt nur, wenn der Käufer das Gebiet selbst wählt
  billingIntervals: ["monthly"], active: true, buyerIds: [3], ...overrides,
});

describe("Version 399", () => {
  it("Produkt anlegen: das leere Gebietspreis-Feld eines fest vorgegebenen Gebiets stört nicht mehr – das Formular schickt die geprüfte Fassung, der Server nimmt auch die alte an", () => {
    const raw = fromForm(); expect(Number.isNaN(raw.geoPrices[0].price)).toBe(true);
    expect(shopProductSchema.safeParse({ ...raw, geoPrices: [{ scope: "nationwide", price: 5 }] }).success).toBe(true);
    // bis v398: genau diese Eingabe lehnte die Prüfung ab – mit dem Satz aus dem Bild
    const strict = shopProductSchema.extend({ geoPrices: z.array(z.object({ scope: z.string(), price: z.number(), minRadiusKm: z.number().nullable().optional() })) });
    const old = strict.safeParse(raw); expect(old.success).toBe(false); expect(fieldLabel(old.error!.issues[0].path)).toBe("Gebietspreis 1 – Preis");
    expect(inputErrorMessage(old.error!.issues as never)).toBe("Gebietspreis 1 – Preis ist keine gültige Zahl.");
    // jetzt: Server nimmt die alte Eingabe an (Gebietspreise zählen bei festem Gebiet nicht) …
    expect(shopProductSchema.safeParse(raw).success).toBe(true);
    const check = validateProduct(raw); expect(check.errors).toEqual([]); expect(check.product).toMatchObject({ name: "solar", price: 49, selfServiceGeo: false, geoScope: "nationwide", geoPrices: [] });
    // … und das Formular schickt ohnehin die geprüfte Fassung – ohne „keine Zahl“
    const sent = { ...check.product, id: undefined, active: raw.active, buyerIds: raw.buyerIds };
    expect(nanPath(sent)).toBeNull(); expect(shopProductSchema.safeParse(sent).success).toBe(true);
    const editor = read("../client/src/components/ProductsWorkspace.tsx");
    expect(editor).toContain("const product = check.product; save.mutate({ ...product, id: input.id, active: input.active, buyerIds: input.buyerIds,"); expect(editor).not.toContain("save.mutate({ ...input,");
    // auch beim Bearbeiten eines Produkts mit festem Gebiet (das Formular setzt „Bundesweit“ an, wenn es keine Gebietspreise gibt)
    expect(validateProduct(fromForm({ geoScope: "state", geoZones: [{ type: "state", value: "Bayern" }] })).errors).toEqual([]);
  });

  it("Gebiet zur Wahl: ein leeres oder kaputtes Preisfeld meldet einen verständlichen Satz – nicht mehr „geoPrices 1 – price fehlt.“", () => {
    const own = fromForm({ selfServiceGeo: true, geoPrices: [{ scope: "nationwide", price: parseEuro("") }, { scope: "regional", price: 60, minRadiusKm: 30 }] });
    expect(shopProductSchema.safeParse(own).success).toBe(true); // der Server lässt es durch – seine Prüfung (validateProduct) sagt dann, was fehlt
    expect(validateProduct(own).errors).toEqual(["Bitte einen gültigen Preis für „Bundesweit“ eingeben."]);
    expect(validateProduct(fromForm({ selfServiceGeo: true, geoPrices: [{ scope: "regional", price: 60, minRadiusKm: Number.NaN }] })).errors[0]).toBe("Der Mindest-Radius liegt zwischen 1 und 1000 km."); // bis v398 rutschte „keine Zahl“ hier durch
    expect(validateProduct(fromForm({ selfServiceGeo: true, geoPrices: [{ scope: "regional", price: 60, minRadiusKm: 30 }] })).errors).toEqual([]);
  });

  it("Eingabefehler in Worten: „keine Zahl“, falsches Format und fehlend werden unterschieden; Felder von Produkten und Shop auf Deutsch", () => {
    const schema = z.object({ geoPrices: z.array(z.object({ price: z.number() })), minQuantity: z.number(), categoryId: z.number() });
    const issues = (value: unknown) => schema.safeParse(value).error!.issues as never;
    expect(inputErrorMessage(issues({ geoPrices: [{ price: Number.NaN }], minQuantity: 1, categoryId: 2 }))).toBe("Gebietspreis 1 – Preis ist keine gültige Zahl.");
    expect(inputErrorMessage(issues({ geoPrices: [], minQuantity: "zehn", categoryId: 2 }))).toBe("Mindestmenge hat ein ungültiges Format.");
    expect(inputErrorMessage(issues({ geoPrices: [], minQuantity: 1 }))).toBe("Lead-Kategorie fehlt.");
    expect(inputErrorMessage([{ code: "invalid_type", path: ["name"], message: "Required" }])).toBe("Name fehlt."); // ältere Meldungen bleiben, wie sie waren
    expect(nanPath({ a: 1, list: [{ b: 2 }, { c: Number.NaN }] })).toEqual(["list", 1, "c"]); expect(nanPath({ when: new Date(), n: 0, s: "NaN" })).toBeNull();
    // die Vorschau prüft jede Aktion genauso – sonst wäre der Fehler beim Anlegen schon dort aufgefallen
    const link = read("../client/src/demo/link.ts"); expect(link).toContain('const bad = op.type === "mutation" ? nanPath(op.input) : null;'); expect(link).toContain("ist keine gültige Zahl. (Vorschau: Der echte Server lehnt diese Eingabe ab.)");
  });

  it("Dashboard: Ausgelieferte Leads je Lead-Kategorie – jeder Lead einmal, nach dem Zeitpunkt der Auslieferung, die stärkste Kategorie zuerst; zusammen genau „Ausgelieferte Leads“", () => {
    const at = (day: number, hour = 10) => new Date(`2026-11-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00Z`);
    const deliveries = [
      { leadId: 1, result: "angenommen", unitPrice: "40.00", occurredAt: at(24), categoryId: 1, supplierId: null },
      { leadId: 1, result: "angeboten", unitPrice: "40.00", occurredAt: at(24, 11), categoryId: 1, supplierId: null }, // derselbe Lead an eine zweite Station: zählt einmal
      { leadId: 2, result: "angeboten", unitPrice: 25, occurredAt: at(24, 12), categoryId: 2, supplierId: 7 },
      { leadId: 3, result: "reklamiert", unitPrice: "40.00", occurredAt: at(24, 13), categoryId: 2, supplierId: null }, // ausgeliefert, später reklamiert: zählt, ohne Umsatz
      { leadId: 6, result: "angenommen", unitPrice: "30.00", occurredAt: at(24, 15), categoryId: 2, supplierId: null },
      { leadId: 4, result: "abgelehnt", unitPrice: "40.00", occurredAt: at(24, 14), categoryId: 3, supplierId: null }, // vorab abgelehnt: nicht ausgeliefert
      { leadId: 5, result: "angenommen", unitPrice: "40.00", occurredAt: at(23), categoryId: 3, supplierId: null }, // gestern
      { leadId: 8, result: "angenommen", unitPrice: "10.00", occurredAt: at(24, 16), categoryId: null, supplierId: null }, // ohne Kategorie
    ];
    const today = { from: at(24, 0), until: at(24, 23) };
    const byCategory = computeDeliveredByCategory(deliveries, today);
    expect(byCategory).toEqual([{ categoryId: 2, delivered: 3, revenue: 55 }, { categoryId: 1, delivered: 1, revenue: 80 }, { categoryId: null, delivered: 1, revenue: 10 }]);
    expect(byCategory.reduce((sum, row) => sum + row.delivered, 0)).toBe(computeDeliveryFigures(deliveries, [], today).delivered);
    expect(computeDeliveredByCategory(deliveries, { ...today, categoryIds: [1, 3] })).toEqual([{ categoryId: 1, delivered: 1, revenue: 80 }]); // gewählte Sparten
    expect(computeDeliveredByCategory(deliveries, { ...today, supplierId: 7 })).toEqual([{ categoryId: 2, delivered: 1, revenue: 25 }]);
    expect(computeDeliveredByCategory(deliveries)).toEqual(expect.arrayContaining([{ categoryId: 3, delivered: 1, revenue: 40 }])); expect(computeDeliveredByCategory([])).toEqual([]);
    // Server und Vorschau liefern die Liste mit, das Dashboard zeigt sie unter „Ausgelieferte Leads“
    expect(read("./routers.ts")).toContain("deliveredByCategory: computeDeliveredByCategory(deliveries, input)"); // seit v432: nur die Auslieferungen an die gewählten Kunden
    const dashboard = read("../client/src/components/LiveDashboard.tsx"); expect(dashboard).toContain('label="Ausgelieferte Leads" hint={REVENUE_HINTS.delivered} foot={<>{trend}{deliveredSplit}</>}') /* v570: davor der Verlauf */ /* seit v408 stehen die Sparten je Seite (an Firmenkunden, an Plattformen) */; expect(dashboard).toContain("{row.leads ? whomCategories(row.byCategory) : null}") /* v581: eigene Zeile unter den Leads */; /* v481: je Kunde hinter seiner Zahl („206 PV · 39 WP“) – nicht mehr alle Sparten zusammen darunter */
  });

  it("Bestellverteilung: Gepusht, vorab abgelehnt, angenommen, Reklamationen (davon ältere), übrig nach Reklamationen, Stornorate, Annahmerate und Umsatz – je Zeile und als Summe", () => {
    const at = (day: number, hour = 10) => new Date(`2026-11-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00Z`);
    const order = { orderId: 1, orderNumber: "ORD-1", orderName: "Wattfox PV", buyerName: "Käufer Eins", supplierName: "Dialer", categoryId: 1, categoryName: "Photovoltaik", categoryColor: "#f59e0b", chainName: null };
    const other = { ...order, orderId: 2, orderNumber: "ORD-2", orderName: "Aroundhome WP", buyerName: "Käufer Zwei", categoryId: 2, categoryName: "Wärmepumpe" };
    const ev = (base: typeof order, leadId: number, result: string, day: number, extra: Partial<OrderDistributionEvent> = {}): OrderDistributionEvent => ({ ...base, leadId, result, unitPrice: "40.00", occurredAt: at(day), ...extra });
    const events: OrderDistributionEvent[] = [
      ev(order, 1, "angenommen", 24), ev(order, 2, "angeboten", 24), ev(order, 3, "abgelehnt", 24), // 3 gepusht, 1 vorab abgelehnt, 2 angenommen
      ev(order, 4, "reklamiert", 24, { claimId: 41, claimStatus: "genehmigt", claimCreatedAt: at(25) }), // angenommen, reklamiert (anerkannt) – nicht übrig, ohne Umsatz
      ev(order, 5, "reklamiert", 24, { claimId: 51, claimStatus: "abgelehnt", claimCreatedAt: at(25) }), // Reklamation abgelehnt – der Lead bleibt übrig
      ev(order, 6, "reklamiert", 10, { claimId: 61, claimStatus: "offen", claimCreatedAt: at(24, 12) }), // älterer Lead, Reklamation im Zeitraum → „davon älter“
      ev(order, 7, "übersprungen", 24), // nicht geschickt
      ev(order, 8, "angenommen", 10), // vor dem Zeitraum, ohne Reklamation im Zeitraum – zählt nicht
      ev(other, 9, "angenommen", 23), ev(other, 10, "angenommen", 23), ev(other, 11, "abgelehnt", 23), ev(other, 12, "abgelehnt", 23), ev(other, 13, "angenommen", 23),
    ];
    const week = { from: at(20, 0), until: at(26, 23) };
    const { rows, totals } = computeOrderDistribution(events, { ...week, cancelledLeadIds: new Set([9, 10, 2]) });
    expect(rows.map((row) => row.orderNumber)).toEqual(["ORD-1", "ORD-2"]); // meiste gepusht zuerst
    expect(rows[0]).toMatchObject({ pushed: 5, rejected: 1, accepted: 4, claims: 3, claimsOlder: 1, remaining: 3, cancelled: 1, revenue: 80 });
    expect(rows[1]).toMatchObject({ pushed: 5, rejected: 2, accepted: 3, claims: 0, claimsOlder: 0, remaining: 3, cancelled: 2, revenue: 120 });
    expect(totals).toEqual({ pushed: 10, rejected: 3, duplicates: 0, accepted: 7, claims: 3, claimsOlder: 1, cancelled: 3, remaining: 6, revenue: 200 }); // v422: davon Dubletten
    // Filter: nur eine Sparte bzw. eine Bestellung
    expect(computeOrderDistribution(events, { ...week, categoryIds: [2] }).rows.map((row) => row.orderNumber)).toEqual(["ORD-2"]);
    expect(computeOrderDistribution(events, { ...week, orderId: 1 }).totals).toMatchObject({ pushed: 5, claims: 3 });
    // ohne Zeitraum: kein „älter“, alles zählt
    expect(computeOrderDistribution(events).totals).toMatchObject({ pushed: 12, accepted: 9, claims: 3, claimsOlder: 0 });
    expect(computeOrderDistribution([]).totals).toEqual({ pushed: 0, rejected: 0, duplicates: 0, accepted: 0, claims: 0, claimsOlder: 0, cancelled: 0, remaining: 0, revenue: 0 }); // v422: davon Dubletten
    // Server und Vorschau rechnen gleich; die Tabelle zeigt die Spalten mit Erklärung und die Summe
    // reklamiert ohne Verweis (ältere Daten): die Reklamation des Leads zählt – bei „Reklamationen“ wie bei „übrig“
    const legacy = [ev(order, 20, "reklamiert", 24), ev(order, 21, "reklamiert", 24)];
    const byLead = new Map([[20, { id: 200, status: "abgelehnt", createdAt: at(25) }]]);
    expect(computeOrderDistribution(legacy, { ...week, claimsByLead: byLead }).totals).toMatchObject({ accepted: 2, claims: 2, remaining: 1 }); // Lead 20: Reklamation abgelehnt → übrig; Lead 21 ohne gespeicherte Reklamation → zählt als Reklamation und ist nicht übrig
    expect(read("./routers.ts")).toContain("const events = byCustomers(fromSupplier ? deliveryRows.filter(fromSupplier) : deliveryRows, customers.match, { orderRows: true }); const options = { from: input.from, until: input.until, categoryId: input.categoryId, categoryIds: input.categoryIds, orderId: input.orderId, cancelledLeadIds, claimsByLead };"); expect(read("./routers.ts")).toContain("const { picked: _picked, ...computed } = computeOrderDistribution(events, options);"); /* v581: dazu shownDistributionRows (leere Zeilen weg, Kunden dieser Woche bleiben) */ /* v561: dieselben Zeilen – dazu je Zeile das validierte Geld */ // seit v430 ohne die Liste der Leads (eigene Abfrage), seit v432 mit dem Kunden-Filter, seit v445 mit dem Lieferanten-Filter
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    for (const label of ["Ausgeliefert", "Storno" /* v481: Zahl und Anteil – bis v480 „Stornorate“ */, "Umsatz"]) expect(dashboard).toContain(`name: "${label}"`); for (const label of ["Gepusht", "Annahmerate", "Reklamiert", "Übrig nach Reklamationen" /* v481: raus („Lass Reklamiert weg“) */]) expect(dashboard).not.toContain(`name: "${label}"`); expect(dashboard).toContain('name: "Dublette"'); /* v472: nur noch, was ankam; v476: Dublette und Abgelehnt wieder daneben */ // seit v400 der volle Name beim ⓘ, darüber kurz; v422: „Vorab abgelehnt“ getrennt in Dublette und Abgelehnt
    expect(dashboard).toContain("<tfoot className=\"db-total-band\"><tr><th scope=\"row\" colSpan={ORDER_TEXT_HEADS.length}>Gesamt"); // v581: als Band // v492: über alle Textspalten (Kunde, Lieferant, Auslieferung, Lead-Kategorie)
  });

  it("Farbiger Seitenkopf: schneidet keine Menüs mehr ab – der Ring oben rechts bleibt trotzdem in der Fläche, und ein offenes Menü liegt über dem Inhalt darunter", () => {
    const css = read("../client/src/bausteine.css");
    const head = /\.ph-heads \.page-intro\{position:relative;isolation:isolate;overflow:(\w+);/.exec(css); expect(head?.[1]).toBe("visible");
    expect(css).toContain(".ph-heads .page-intro::after{content:none}"); expect(css).toContain(".ph-heads .page-intro:has(.starter-menu){z-index:30}");
    expect(css).toMatch(/\.ph-heads \.page-intro::before\{content:"";position:absolute;inset:0;z-index:-1;border-radius:inherit;background:radial-gradient\(circle at calc\(100% - 100px\) 40px,transparent 113\.5px,rgba\(255,255,255,\.055\) 114px/);
    expect(css).not.toMatch(/\.ph-heads \.page-intro::after\{[^}]*top:-1?\d+px/); // kein Ring-Element mehr, das über den Rand hinausragt
    // beide Menüs, die im Kopf aufklappen
    expect(read("../client/src/components/ContractsWorkspace.tsx")).toContain('<div className="starter-menu" role="menu">'); expect(read("../client/src/components/EmailCampaignsWorkspace.tsx")).toContain("starter-menu");
  });
});
