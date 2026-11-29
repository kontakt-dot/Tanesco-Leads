/**
 * Lead-Shop (Version 396): Produkte, Preise, Mengen, Gebiet und Zahlungsarten – eine Rechnung für Server und Vorschau.
 *
 * Ein Produkt ist ein kaufbares Lead-Paket (feste Menge, vorab bezahlt) oder ein Lead-Abo „je Lead“ (bezahlt wird, was geliefert
 * wurde – monatlich über den Abrechnungslauf). Das Gebiet gibt entweder der Admin fest vor oder der Käufer wählt es im Shop selbst –
 * dann hat jede freigegebene Gebietsart ihren eigenen Preis (genaueres Gebiet = meist teurer). Aus einer Buchung wird eine Bestellung,
 * die wie jede andere über die Lieferkette beliefert wird; ihr Gebiet steht als PLZ-Liste bzw. Bundesländer im Liefergebiet.
 */
import { GERMAN_STATE_NAMES, readDeliveryArea } from "./german-states";
import { distanceKm, type PlaceLookup } from "./territories";

export type GeoScope = "nationwide" | "regional" | "state" | "multi_radius" | "zip_prefix";
export const GEO_SCOPES: GeoScope[] = ["nationwide", "regional", "state", "multi_radius", "zip_prefix"];
export const GEO_SCOPE_LABEL: Record<GeoScope, string> = { nationwide: "Bundesweit", regional: "Umkreis um eine PLZ", state: "Bundesländer", multi_radius: "Mehrere Umkreise", zip_prefix: "PLZ-Bereiche" };
export const GEO_SCOPE_HINT: Record<GeoScope, string> = { nationwide: "Leads aus ganz Deutschland", regional: "Leads im Umkreis um eine Postleitzahl", state: "Leads aus den gewählten Bundesländern", multi_radius: "mehrere Umkreise – z. B. je Standort", zip_prefix: "Leads, deren PLZ so beginnt – z. B. 60, 61" };
export type PaymentModel = "prepaid" | "per_lead";
export const PAYMENT_MODEL_LABEL: Record<PaymentModel, string> = { prepaid: "Paket", per_lead: "Je Lead" };
export const PAYMENT_MODEL_HINT: Record<PaymentModel, string> = { prepaid: "Feste Menge, vorab bezahlt – mit Guthaben oder auf Rechnung.", per_lead: "Bezahlt wird je gelieferter Lead – monatlich abgerechnet." };
/**
 * Zahlungsrhythmus bei „Je Lead“ (v397): Wie oft der Käufer die gelieferten Leads bezahlt. „Monatlich“ rechnet wie bisher der Abrechnungslauf ab;
 * „Wöchentlich“ (jeden Montag für die Woche davor) und „Alle 2 Wochen“ (jeden zweiten Montag) schreibt die Software selbst (server/shop.ts).
 */
export type BillingInterval = "monthly" | "biweekly" | "weekly";
export const BILLING_INTERVALS: BillingInterval[] = ["monthly", "biweekly", "weekly"];
export const BILLING_INTERVAL_LABEL: Record<BillingInterval, string> = { monthly: "Monatlich", biweekly: "Alle 2 Wochen", weekly: "Wöchentlich" };
export const BILLING_INTERVAL_HINT: Record<BillingInterval, string> = { monthly: "Rechnung am Monatsende", biweekly: "Rechnung jeden zweiten Montag", weekly: "Rechnung jeden Montag" };
/** Im Satz: „Abrechnung wöchentlich“, „… alle 2 Wochen …“ */
export const BILLING_INTERVAL_WORD: Record<BillingInterval, string> = { monthly: "monatlich", biweekly: "alle 2 Wochen", weekly: "wöchentlich" };
/** Erlaubte Rhythmen bereinigen: nur bekannte, ohne Doppelte, feste Reihenfolge – leer heißt „Monatlich“ (so wie bis Version 396). */
export function normalizeIntervals(value: unknown): BillingInterval[] {
  const list = Array.isArray(value) ? value.map(String) : [];
  const picked = BILLING_INTERVALS.filter((interval) => list.includes(interval));
  return picked.length ? picked : ["monthly"];
}
/** „monatlich, alle 2 Wochen oder wöchentlich“ – für Karte und Hinweise. */
export function intervalsText(list: BillingInterval[]): string {
  const words = normalizeIntervals(list).map((interval) => BILLING_INTERVAL_WORD[interval]);
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} oder ${words[words.length - 1]}` : words[0];
}
/** Wann kommt die Rechnung? – Satz für Kasse, Zusammenfassung und Erfolgsseite. */
export const INTERVAL_INVOICE_TEXT: Record<BillingInterval, string> = { monthly: "Am Monatsende kommt die Rechnung für die gelieferten Leads.", biweekly: "Alle zwei Wochen (montags) kommt die Rechnung für die gelieferten Leads.", weekly: "Jeden Montag kommt die Rechnung für die Leads der Woche davor." };

export type PaymentMethod = "guthaben" | "rechnung" | "karte" | "sepa";
export const PAYMENT_METHODS: PaymentMethod[] = ["guthaben", "rechnung", "karte", "sepa"];
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = { guthaben: "Guthaben", rechnung: "Auf Rechnung", karte: "Kreditkarte", sepa: "SEPA-Lastschrift" };
export type ShopOrderStatus = "wartet" | "aktiv" | "abgelehnt" | "storniert";
export const SHOP_STATUS_LABEL: Record<ShopOrderStatus | "geliefert", string> = { wartet: "Wartet auf Freigabe", aktiv: "Läuft", abgelehnt: "Abgelehnt", storniert: "Storniert", geliefert: "Geliefert" };
export const SHOP_STATUS_COLOR: Record<ShopOrderStatus | "geliefert", string> = { wartet: "#f79009", aktiv: "#0ea5e9", abgelehnt: "#dc2626", storniert: "#98a2b3", geliefert: "#16a34a" };
/** Bisher ist der Shop für Leads aus Deutschland gebaut: Gebiet und Lieferung rechnen mit deutschen Postleitzahlen. */
export const SHOP_COUNTRIES = ["DE"] as const;
export const MIN_QUANTITY_LIMIT = 1000;

export type GeoZone = { type: "state" | "zip_prefix" | "radius"; value: string; radiusKm?: number | null };
export type GeoPrice = { scope: GeoScope; price: number; minRadiusKm?: number | null };
/** Gebiet einer Buchung (oder das feste Gebiet eines Produkts). */
export type GeoChoice = { scope: GeoScope; postalCode?: string | null; radiusKm?: number | null; zones?: GeoZone[] };
export type ShopProductInput = {
  name: string; description?: string | null; categoryId: number | null; price: number; minQuantity: number; maxQuantity: number | null; paymentModel: PaymentModel; allowOpenEnded: boolean;
  selfServiceGeo: boolean; geoCountry: string; geoScope: GeoScope; geoPostalCode?: string | null; geoRadiusKm?: number | null; geoZones: GeoZone[]; geoPrices: GeoPrice[];
  /** v397: Zahlungsrhythmen, die der Käufer bei „Je Lead“ wählen darf (fehlt = nur monatlich) */
  billingIntervals?: BillingInterval[];
};

const round2 = (value: number) => Math.round((value + (value >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100) / 100;
const plzOk = (value: string) => /^\d{5}$/.test(value);

/** Preis-Eingabe wie im Formular: „15“, „15,5“, „15.50“ (höchstens zwei Nachkommastellen) – sonst NaN. */
export function parseEuro(text: string | number | null | undefined): number {
  if (typeof text === "number") return Number.isFinite(text) && text >= 0 ? round2(text) : Number.NaN;
  const value = String(text ?? "").trim().replace(/\s*€$/, "");
  if (!/^[0-9]+([.,][0-9]{1,2})?$/.test(value)) return Number.NaN;
  return round2(Number(value.replace(",", ".")));
}
export const euroText = (value: number) => value.toLocaleString("de-DE", { style: "currency", currency: "EUR" });

/** Zonen bereinigen: Bundesländer nur mit echtem Namen, PLZ-Bereiche als 1–5 Ziffern ohne Doppelte, Umkreise mit PLZ und 1–1000 km. */
export function normalizeZones(scope: GeoScope, zones: GeoZone[] | null | undefined): GeoZone[] {
  const list = Array.isArray(zones) ? zones : []; const seen = new Set<string>(); const out: GeoZone[] = [];
  for (const zone of list) {
    const raw = String(zone?.value ?? "").trim();
    if (scope === "state") { const name = GERMAN_STATE_NAMES.find((item) => item.toLowerCase() === raw.toLowerCase()); if (name && !seen.has(name)) { seen.add(name); out.push({ type: "state", value: name }); } }
    else if (scope === "zip_prefix") { for (const part of raw.split(/[\s,;]+/)) { const value = part.trim(); if (/^\d{1,5}$/.test(value) && !seen.has(value)) { seen.add(value); out.push({ type: "zip_prefix", value }); } } } // deutsche PLZ: 1–5 Ziffern
    else if (scope === "multi_radius") { const km = Math.round(Number(zone?.radiusKm)); if (plzOk(raw) && km >= 1 && km <= 1000 && !seen.has(`${raw}-${km}`)) { seen.add(`${raw}-${km}`); out.push({ type: "radius", value: raw, radiusKm: km }); } }
  }
  return out;
}

/** Ist das Gebiet vollständig? (Fehler wie im Formular: „Bitte die Geo-Angaben vervollständigen.“) */
export function geoComplete(choice: GeoChoice): boolean {
  if (choice.scope === "nationwide") return true;
  if (choice.scope === "regional") { const km = Number(choice.radiusKm); return plzOk(String(choice.postalCode ?? "").trim()) && km >= 1 && km <= 1000; }
  return normalizeZones(choice.scope, choice.zones).length > 0;
}

/** Gebiet in Worten – für Karten, Bestellung und Rechnung. */
export function geoLabel(choice: GeoChoice): string {
  const zones = normalizeZones(choice.scope, choice.zones);
  if (choice.scope === "regional") return `Umkreis ${Math.round(Number(choice.radiusKm) || 0)} km um ${String(choice.postalCode ?? "").trim()}`;
  if (choice.scope === "state") return zones.length > 4 ? `${zones.slice(0, 3).map((zone) => zone.value).join(", ")} und ${zones.length - 3} weitere` : zones.map((zone) => zone.value).join(", ") || "Bundesländer";
  if (choice.scope === "multi_radius") return zones.length === 1 ? `Umkreis ${zones[0].radiusKm} km um ${zones[0].value}` : `${zones.length} Umkreise: ${zones.slice(0, 3).map((zone) => `${zone.value} (${zone.radiusKm} km)`).join(", ")}${zones.length > 3 ? " …" : ""}`;
  if (choice.scope === "zip_prefix") return `PLZ ${zones.map((zone) => zone.value).join(", ")}`;
  return "Bundesweit";
}

/**
 * Postleitzahlen kurz schreiben: Liegen alle bekannten PLZ eines Anfangs im Gebiet, reicht der Anfang („603“ statt 603xx).
 * Genau – ein Anfang steht nur da, wenn wirklich jede PLZ darunter dazugehört.
 */
export function compressPostcodes(inside: Iterable<string>, all: Iterable<string>): string[] {
  const wanted = new Set(Array.from(inside)); const total = new Map<string, number>(); const hit = new Map<string, number>();
  for (const plz of Array.from(all)) for (let length = 1; length <= plz.length; length += 1) { const prefix = plz.slice(0, length); total.set(prefix, (total.get(prefix) ?? 0) + 1); if (wanted.has(plz)) hit.set(prefix, (hit.get(prefix) ?? 0) + 1); }
  const out = new Set<string>();
  for (const plz of Array.from(wanted)) { let chosen = plz; for (let length = 1; length <= plz.length; length += 1) { const prefix = plz.slice(0, length); if ((total.get(prefix) ?? 0) > 0 && total.get(prefix) === hit.get(prefix)) { chosen = prefix; break; } } out.add(chosen); }
  return Array.from(out).sort();
}

/**
 * Liefergebiet der Bestellung (Feld „postcodes“ der Bestellkonfiguration): Bundesländer als Namen, PLZ-Bereiche als Anfänge,
 * Umkreise als PLZ im Umkreis (aus den PLZ-Koordinaten, kurz geschrieben). null = bundesweit. „label“ ist das Gebiet in Worten.
 */
export function geoDeliveryFilter(choice: GeoChoice, lookup?: PlaceLookup | null): { postcodes: string | null; count: number; label: string; error?: string } {
  const label = geoLabel(choice);
  if (choice.scope === "nationwide") return { postcodes: null, count: 0, label };
  if (choice.scope === "state" || choice.scope === "zip_prefix") { const zones = normalizeZones(choice.scope, choice.zones); return { postcodes: zones.map((zone) => zone.value).join(", "), count: zones.length, label }; }
  const circles = choice.scope === "regional" ? [{ center: String(choice.postalCode ?? "").trim(), km: Math.round(Number(choice.radiusKm) || 0) }] : normalizeZones("multi_radius", choice.zones).map((zone) => ({ center: zone.value, km: Number(zone.radiusKm) }));
  if (!lookup) return { postcodes: circles.map((circle) => circle.center).join(", "), count: circles.length, label }; // ohne Koordinaten: nur die Mitte (Notbehelf)
  const found = new Set<string>(); const all = lookup.all();
  for (const circle of circles) {
    const middle = lookup.coords(circle.center); if (!middle) return { postcodes: null, count: 0, label, error: `Die Postleitzahl ${circle.center} kennen wir nicht.` };
    for (const entry of all) if (distanceKm(middle, entry) <= circle.km) found.add(entry.plz);
    found.add(circle.center);
  }
  return { postcodes: compressPostcodes(found, all.map((entry) => entry.plz)).join(", "), count: found.size, label };
}
/** PLZ im Gebiet (für Karte und Hinweis „≈ 240 Postleitzahlen“) – ohne Kurzschreibung. */
export function postcodesInArea(choice: GeoChoice, lookup: PlaceLookup): string[] {
  const all = lookup.all();
  if (choice.scope === "nationwide") return all.map((entry) => entry.plz);
  if (choice.scope === "zip_prefix" || choice.scope === "state") { const area = readDeliveryArea(normalizeZones(choice.scope, choice.zones).map((zone) => zone.value).join(", ")); return area.prefixes.length ? all.filter((entry) => area.prefixes.some((prefix) => entry.plz.startsWith(prefix))).map((entry) => entry.plz) : []; }
  const circles = choice.scope === "regional" ? [{ center: String(choice.postalCode ?? "").trim(), km: Math.round(Number(choice.radiusKm) || 0) }] : normalizeZones("multi_radius", choice.zones).map((zone) => ({ center: zone.value, km: Number(zone.radiusKm) }));
  const found = new Set<string>();
  for (const circle of circles) { const middle = lookup.coords(circle.center); if (!middle) continue; for (const entry of all) if (distanceKm(middle, entry) <= circle.km) found.add(entry.plz); }
  return Array.from(found);
}
/** Beim Speichern einer Bestellung: das Gebiet in Worten bleibt, solange die PLZ dieselben sind. */
export function keepAreaLabel<T extends { postcodes?: string | null; areaLabel?: string | null }>(next: T, previous: unknown): T & { areaLabel: string | null } {
  const before = (previous && typeof previous === "object" ? previous : {}) as { postcodes?: unknown; areaLabel?: unknown };
  const label = next.areaLabel !== undefined ? next.areaLabel : (String(before.postcodes ?? "") === String(next.postcodes ?? "") && typeof before.areaLabel === "string" ? before.areaLabel : null);
  return { ...next, areaLabel: label ? String(label).slice(0, 300) : null };
}

/** Preis je Lead für die gewählte Gebietsart (bei festem Gebiet der Einheitspreis). null = Gebietsart nicht freigegeben. */
export function unitPriceFor(product: Pick<ShopProductInput, "price" | "selfServiceGeo" | "geoPrices">, scope: GeoScope): number | null {
  if (!product.selfServiceGeo) return round2(Number(product.price) || 0);
  const entry = (product.geoPrices ?? []).find((item) => item.scope === scope);
  return entry ? round2(Number(entry.price) || 0) : null;
}
/** „ab …“ für die Karte im Shop: kleinster Preis je Lead über die freigegebenen Gebietsarten. */
export function fromPrice(product: Pick<ShopProductInput, "price" | "selfServiceGeo" | "geoPrices">): number {
  if (!product.selfServiceGeo) return round2(Number(product.price) || 0);
  const prices = (product.geoPrices ?? []).map((item) => Number(item.price)).filter((value) => Number.isFinite(value));
  return prices.length ? round2(Math.min(...prices)) : 0;
}
/** Das feste Gebiet eines Produkts als Auswahl. */
export function productGeo(product: Pick<ShopProductInput, "geoScope" | "geoPostalCode" | "geoRadiusKm" | "geoZones">): GeoChoice {
  return { scope: product.geoScope, postalCode: product.geoPostalCode ?? null, radiusKm: product.geoRadiusKm ?? null, zones: product.geoZones ?? [] };
}

/** Prüft ein Produkt wie das Formular – Meldungen in Klartext. Gibt die bereinigte Fassung zurück (Preis gerundet, Zonen bereinigt, offenes Ende nur je Lead). */
export function validateProduct(input: ShopProductInput): { errors: string[]; product: ShopProductInput } {
  const errors: string[] = []; const name = String(input.name ?? "").trim();
  if (!name) errors.push("Bitte einen Namen eingeben."); else if (name.length < 2 || name.length > 120) errors.push("Name muss zwischen 2 und 120 Zeichen lang sein.");
  if (!input.categoryId) errors.push("Bitte eine Lead-Kategorie wählen.");
  const price = Number(input.price);
  if (!input.selfServiceGeo && (!Number.isFinite(price) || price < 0 || price > 100_000)) errors.push("Bitte einen gültigen Lead-Preis eingeben.");
  const min = Number(input.minQuantity);
  if (!Number.isInteger(min) || min < 1 || min > MIN_QUANTITY_LIMIT) errors.push("Mindestmenge muss zwischen 1 und 1000 liegen.");
  const max = input.maxQuantity === null || input.maxQuantity === undefined || Number(input.maxQuantity) === 0 ? null : Number(input.maxQuantity);
  if (max !== null && (!Number.isInteger(max) || max < (Number.isInteger(min) ? min : 1) || max > 100_000)) errors.push("Maximalbestellmenge muss eine ganze Zahl ≥ Mindestbestellmenge sein (oder leer für unbegrenzt).");
  const country = String(input.geoCountry ?? "DE").toUpperCase();
  if (!(SHOP_COUNTRIES as readonly string[]).includes(country)) errors.push("Ungültiger Ländercode.");
  const zones = normalizeZones(input.geoScope, input.geoZones);
  let prices: GeoPrice[] = [];
  if (input.selfServiceGeo) {
    const seen = new Set<GeoScope>();
    for (const entry of input.geoPrices ?? []) {
      if (!GEO_SCOPES.includes(entry.scope) || seen.has(entry.scope)) continue; seen.add(entry.scope);
      const value = Number(entry.price); if (!Number.isFinite(value) || value < 0 || value > 100_000) { errors.push(`Bitte einen gültigen Preis für „${GEO_SCOPE_LABEL[entry.scope]}“ eingeben.`); continue; }
      const minRadius = entry.minRadiusKm === null || entry.minRadiusKm === undefined || Number(entry.minRadiusKm) === 0 ? null : Math.round(Number(entry.minRadiusKm));
      if (minRadius !== null && (!Number.isFinite(minRadius) || minRadius < 1 || minRadius > 1000)) { errors.push("Der Mindest-Radius liegt zwischen 1 und 1000 km."); continue; }
      prices.push({ scope: entry.scope, price: round2(value), minRadiusKm: entry.scope === "regional" || entry.scope === "multi_radius" ? minRadius : null });
    }
    prices = GEO_SCOPES.flatMap((scope) => prices.filter((item) => item.scope === scope));
    if (!prices.length) errors.push("Bitte mindestens eine Gebietsart mit Preis freigeben.");
  } else if (!geoComplete({ scope: input.geoScope, postalCode: input.geoPostalCode, radiusKm: input.geoRadiusKm, zones })) errors.push("Bitte die Geo-Angaben vervollständigen.");
  if (input.paymentModel === "per_lead" && Array.isArray(input.billingIntervals) && !BILLING_INTERVALS.some((interval) => input.billingIntervals!.includes(interval))) errors.push("Bitte mindestens einen Zahlungsrhythmus wählen.");
  const product: ShopProductInput = {
    name, description: String(input.description ?? "").trim().slice(0, 2000) || null, categoryId: input.categoryId, price: input.selfServiceGeo ? fromPrice({ price: 0, selfServiceGeo: true, geoPrices: prices }) : round2(Number.isFinite(price) ? price : 0),
    minQuantity: Number.isInteger(min) ? min : 1, maxQuantity: max, paymentModel: input.paymentModel === "per_lead" ? "per_lead" : "prepaid", allowOpenEnded: input.paymentModel === "per_lead" && Boolean(input.allowOpenEnded),
    selfServiceGeo: Boolean(input.selfServiceGeo), geoCountry: country, geoScope: input.selfServiceGeo ? "nationwide" : input.geoScope,
    geoPostalCode: !input.selfServiceGeo && input.geoScope === "regional" ? String(input.geoPostalCode ?? "").trim() : null, geoRadiusKm: !input.selfServiceGeo && input.geoScope === "regional" ? Math.round(Number(input.geoRadiusKm) || 0) : null,
    geoZones: input.selfServiceGeo ? [] : zones, geoPrices: input.selfServiceGeo ? prices : [],
    billingIntervals: input.paymentModel === "per_lead" ? normalizeIntervals(input.billingIntervals) : ["monthly"], // Pakete werden einmal vorab bezahlt
  };
  return { errors, product };
}

export type QuoteInput = { quantity: number | null; openEnded?: boolean; geo: GeoChoice; /** v397: Zahlungsrhythmus bei „Je Lead“ (fehlt = der erste erlaubte) */ interval?: BillingInterval | null };
export type Quote = { unitPrice: number; quantity: number | null; openEnded: boolean; net: number | null; tax: number | null; gross: number | null; geo: GeoChoice; geoLabel: string; interval: BillingInterval | null; errors: string[] };
/**
 * Preis einer Buchung: Preis je Lead (Gebietsart), Menge (Mindest-/Höchstmenge oder laufend), Netto/Steuer/Brutto.
 * Bei „laufend“ (nur je Lead) gibt es keinen Gesamtbetrag – es zählt, was geliefert wird.
 */
export function shopQuote(product: ShopProductInput, input: QuoteInput, tax: { rate: number; mode?: string } = { rate: 19 }): Quote {
  const errors: string[] = [];
  const geo: GeoChoice = product.selfServiceGeo ? { scope: input.geo.scope, postalCode: input.geo.postalCode ?? null, radiusKm: input.geo.radiusKm ?? null, zones: normalizeZones(input.geo.scope, input.geo.zones) } : productGeo(product);
  const unit = unitPriceFor(product, geo.scope);
  if (unit === null) errors.push("Diese Gebietsart ist für das Produkt nicht freigegeben.");
  if (product.selfServiceGeo) {
    if (!geoComplete(geo)) errors.push("Bitte das Gebiet vervollständigen.");
    const minRadius = (product.geoPrices ?? []).find((item) => item.scope === geo.scope)?.minRadiusKm ?? null;
    const radii = geo.scope === "regional" ? [Number(geo.radiusKm)] : geo.scope === "multi_radius" ? (geo.zones ?? []).map((zone) => Number(zone.radiusKm)) : [];
    if (minRadius && radii.some((km) => km < minRadius)) errors.push(`Mindest-Radius ist ${minRadius} km — weniger ist nicht möglich.`);
  }
  const openEnded = Boolean(input.openEnded);
  let quantity: number | null = null;
  if (openEnded) { if (!(product.paymentModel === "per_lead" && product.allowOpenEnded)) errors.push("Laufend buchen geht bei diesem Produkt nicht – bitte eine Menge wählen."); }
  else {
    quantity = Number(input.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) { errors.push("Bitte eine ganze Zahl als Menge eingeben."); quantity = null; }
    else if (quantity < product.minQuantity) errors.push(`Mindestens ${product.minQuantity} Leads.`);
    else if (product.maxQuantity && quantity > product.maxQuantity) errors.push(`Höchstens ${product.maxQuantity} Leads.`);
  }
  let interval: BillingInterval | null = null;
  if (product.paymentModel === "per_lead") {
    const allowed = normalizeIntervals(product.billingIntervals);
    if (input.interval && !allowed.includes(input.interval)) errors.push("Dieser Zahlungsrhythmus ist für das Produkt nicht freigegeben.");
    interval = input.interval && allowed.includes(input.interval) ? input.interval : allowed[0];
  }
  const unitPrice = unit ?? 0; const rate = tax.mode && tax.mode !== "standard" ? 0 : Math.max(0, Number(tax.rate) || 0);
  const net = quantity !== null ? round2(unitPrice * quantity) : null; const taxAmount = net !== null ? round2(net * rate / 100) : null;
  return { unitPrice, quantity, openEnded, net, tax: taxAmount, gross: net !== null && taxAmount !== null ? round2(net + taxAmount) : null, geo, geoLabel: geoLabel(geo), interval, errors };
}

export type PaymentOption = { method: PaymentMethod; label: string; enabled: boolean; note: string };
/**
 * Zahlungsarten im Shop – je nach Abrechnung des Produkts und Zahlungsart des Kunden:
 *  - Paket: Guthaben (reicht es?), Auf Rechnung (nicht bei „nur Guthaben“), Karte/SEPA nur, wenn beim Kunden hinterlegt.
 *  - Je Lead: monatliche Rechnung, bei „nur Guthaben“ mit dem Guthaben verrechnet, Karte/SEPA wenn hinterlegt.
 *  - Gesperrte Kunden können nicht bestellen.
 */
export function paymentOptions(input: { paymentModel: PaymentModel; memberPaymentMode?: string | null; balance: number; gross: number | null; /** v397: Rhythmus bei „Je Lead“ */ interval?: BillingInterval | null }): PaymentOption[] {
  const mode = input.memberPaymentMode ?? "standard";
  if (mode === "gesperrt") return PAYMENT_METHODS.map((method) => ({ method, label: PAYMENT_METHOD_LABEL[method], enabled: false, note: "Bestellungen sind für deinen Zugang gerade gesperrt – bitte melde dich bei uns." }));
  const balance = round2(Number(input.balance) || 0); const gross = input.gross ?? 0;
  if (input.paymentModel === "prepaid") return [
    { method: "guthaben", label: PAYMENT_METHOD_LABEL.guthaben, enabled: gross <= balance + 0.004, note: gross <= balance + 0.004 ? `Verfügbar: ${euroText(balance)}` : `Verfügbar: ${euroText(balance)} – es fehlen ${euroText(round2(gross - balance))}` },
    { method: "rechnung", label: PAYMENT_METHOD_LABEL.rechnung, enabled: mode !== "vorkasse", note: mode === "vorkasse" ? "Bei dir läuft die Bezahlung über Guthaben." : "Rechnung mit Zahlungsziel – kommt als PDF" },
    { method: "karte", label: PAYMENT_METHOD_LABEL.karte, enabled: mode === "karte_pro_lead", note: mode === "karte_pro_lead" ? "Hinterlegte Karte wird belastet" : "Keine Karte hinterlegt" },
    { method: "sepa", label: PAYMENT_METHOD_LABEL.sepa, enabled: mode === "sepa_pro_lead", note: mode === "sepa_pro_lead" ? "Wird per Lastschrift eingezogen" : "Kein SEPA-Mandat hinterlegt" },
  ];
  const when = input.interval === "weekly" ? "Jeden Montag für die Leads der Woche davor" : input.interval === "biweekly" ? "Alle 2 Wochen für die gelieferten Leads" : "Am Monatsende für alle gelieferten Leads";
  return [
    { method: "rechnung", label: PAYMENT_METHOD_LABEL.rechnung, enabled: mode !== "vorkasse", note: mode === "vorkasse" ? "Bei dir läuft die Bezahlung über Guthaben." : when },
    { method: "guthaben", label: PAYMENT_METHOD_LABEL.guthaben, enabled: mode === "vorkasse", note: mode === "vorkasse" ? `Wird mit deinem Guthaben verrechnet (${euroText(balance)})` : "Nur bei Bezahlung über Guthaben" },
    { method: "karte", label: PAYMENT_METHOD_LABEL.karte, enabled: mode === "karte_pro_lead", note: mode === "karte_pro_lead" ? "Hinterlegte Karte wird je Lead belastet" : "Keine Karte hinterlegt" },
    { method: "sepa", label: PAYMENT_METHOD_LABEL.sepa, enabled: mode === "sepa_pro_lead", note: mode === "sepa_pro_lead" ? "Je Lead per Lastschrift" : "Kein SEPA-Mandat hinterlegt" },
  ];
}

/** Stand einer Buchung für Käufer und Admin: wartet, läuft (x von y), pausiert, geliefert, abgelehnt, storniert – die Bestellung zählt mit. */
export function shopOrderState(row: { status: string; quantity: number | null }, order?: { status?: string | null; deliveredCount?: number | null } | null): { key: ShopOrderStatus | "geliefert"; label: string; delivered: number; progress: number | null } {
  const delivered = Math.max(0, Number(order?.deliveredCount) || 0); const quantity = row.quantity && row.quantity > 0 ? row.quantity : null;
  const progress = quantity !== null ? Math.min(100, Math.round((delivered / quantity) * 100)) : null;
  if (row.status === "aktiv" && (order?.status === "erfüllt" || (quantity !== null && delivered >= quantity))) return { key: "geliefert", label: SHOP_STATUS_LABEL.geliefert, delivered, progress: 100 };
  if (row.status === "aktiv" && order?.status === "storniert") return { key: "storniert", label: "Beendet", delivered, progress };
  const key = (["wartet", "aktiv", "abgelehnt", "storniert"].includes(row.status) ? row.status : "wartet") as ShopOrderStatus;
  const running = order?.status === "pausiert" ? "Pausiert" : "Läuft";
  return { key, label: key === "aktiv" && quantity !== null ? `${running} – ${delivered} von ${quantity}` : key === "aktiv" ? `${running} – ${delivered} geliefert` : SHOP_STATUS_LABEL[key], delivered, progress };
}

