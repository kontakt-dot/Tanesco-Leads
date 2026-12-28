/**
 * v574 (Wunsch vom 28.12., 19:24: „Bau eine API-Schnittstelle zu Enpal auf – hier die Doku, der Kunde Enpal ist bereits angelegt“): Vorlage „Enpal“.
 * Grundlage ist die Affiliate-API-Dokumentation von Enpal:
 *  - eine Adresse (Webhook bei Make) für alle Leadarten, der Schlüssel in der Kopfzeile „x-make-apikey“, Inhalt JSON;
 *  - drei Formate mit eigenen Pflichtfeldern und eigenen erlaubten Werten (bei Enpal sind dafür verschiedene Teams zuständig):
 *    Photovoltaik („DE_PV“), Wärmepumpe ohne PV-Interesse („DE_HP“), Kombi PV & Wärmepumpe („DE_PV_HP“);
 *  - feste Werte: lead_entry_point „POST_API“, sales_channel „VIDEO_SALES“, channel „Affiliate“ (Kombi: „HEATX_Affiliate“), utm_campaign = unsere Partner-ID;
 *  - erlaubte Werte genau wie vorgegeben; Felder, die nicht in der Doku stehen, ignoriert Enpal – es geht nichts anderes mit;
 *  - Pflichtfelder müssen mit. Fehlt eine Angabe, „probieren wir es mit einem leeren Feld“ (Enpal). Nur ohne Partner-ID, Name, Telefon oder PLZ geht der Lead
 *    nicht raus (steht dann unter API-Fehler) – Straße und Hausnummer sind seit Version 545 für jeden Käufer Pflicht.
 * Hier stehen nur Feldnamen, erlaubte Werte und die Übersetzung unserer Angaben – keine Adresse, kein Schlüssel, keine Leads. Adresse (Make) und Schlüssel
 * trägt der Nutzer selbst im Endpoint ein. Aufnahme, Gespräch, Agent und Einwilligung gehen nie mit (es gibt dafür kein Feld).
 */
import { wattfoxConsumption, wattfoxProducts } from "./wattfox";
import { internationalPhone } from "./phone";

type Values = Record<string, unknown>;
export type EnpalProduct = "DE_PV" | "DE_HP" | "DE_PV_HP";
export type EnpalPayload = Record<string, string | number>;

export const ENPAL = { header: "x-make-apikey", entryPoint: "POST_API", salesChannel: "VIDEO_SALES", channel: { DE_PV: "Affiliate", DE_HP: "Affiliate", DE_PV_HP: "HEATX_Affiliate" } as Record<EnpalProduct, string> } as const;
export const ENPAL_PRODUCTS: ReadonlyArray<{ id: EnpalProduct; name: string }> = [
  { id: "DE_PV", name: "Photovoltaik" },
  { id: "DE_HP", name: "Wärmepumpe (ohne PV-Interesse)" },
  { id: "DE_PV_HP", name: "Kombi – PV und Wärmepumpe" },
];
export const enpalProductName = (id: EnpalProduct) => ENPAL_PRODUCTS.find((item) => item.id === id)?.name ?? id;
const isProduct = (value: unknown): value is EnpalProduct => value === "DE_PV" || value === "DE_HP" || value === "DE_PV_HP";

/** Die Vorlage im Body des Endpoints – die Anfrage baut die Software selbst; hier stehen nur Partner-ID und (falls fest) das Produkt. */
export const ENPAL_TEMPLATE = JSON.stringify({ vorlage: "enpal", utm_campaign: "", produkt: "" }, null, 2);
export type EnpalOptions = { utmCampaign: string; product: EnpalProduct | null };

/** Ist der Body eine Enpal-Vorlage? Dann ihre Angaben (Partner-ID, Produkt). */
export function enpalTemplateOptions(template: string | null | undefined): EnpalOptions | null {
  if (!template || !/enpal/i.test(template)) return null;
  try {
    const parsed: unknown = JSON.parse(template);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (String(record.vorlage ?? "").trim().toLowerCase() !== "enpal") return null;
    const product = String(record.produkt ?? "").trim().toUpperCase();
    return { utmCampaign: String(record.utm_campaign ?? "").trim().slice(0, 200), product: isProduct(product) ? product : null };
  } catch { return null; }
}
export const isEnpalTemplate = (template: string | null | undefined) => enpalTemplateOptions(template) !== null;
/** Body mit geänderter Partner-ID bzw. geändertem Produkt – alles andere bleibt (für die Felder im Endpoint). */
export function enpalTemplateWith(template: string | null | undefined, change: { utm_campaign?: string; produkt?: EnpalProduct | "" }): string {
  let record: Record<string, unknown> = {};
  try { const parsed: unknown = JSON.parse(template ?? ""); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) record = parsed as Record<string, unknown>; } catch { /* neu anfangen */ }
  return JSON.stringify({ ...JSON.parse(ENPAL_TEMPLATE), ...record, vorlage: "enpal", ...change }, null, 2);
}

/* ------------------------------------------------------------------ Angaben des Leads */

const text = (value: unknown, max = 255): string => {
  const raw = typeof value === "number" && Number.isFinite(value) ? String(value) : typeof value === "string" ? value : "";
  return raw.replace(/\s+/g, " ").trim().slice(0, max);
};
const norm = (value: string) => value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "");
const plain = (value: string) => value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
const numberIn = (value: string): number | null => { const match = /(\d+(?:[.,]\d+)?)/.exec(value.replace(/(\d)\.(\d{3})\b/g, "$1$2")); return match ? Number(match[1].replace(",", ".")) : null; };
const isUnknown = (value: string) => /^(weiss nicht|weiß nicht|unbekannt|keine angabe|k\.? ?a\.?|-+|\?+|n\/a|nicht bekannt)$/i.test(value.trim());

/** Angaben des Leads (custom_data.<schlüssel>) – über verschiedene Schreibweisen der Schlüssel („pv_hausart“, „Hausart“ …). */
function fieldsOf(values: Values) {
  const map = new Map<string, string>();
  for (const [key, value] of Object.entries(values)) {
    if (!key.startsWith("custom_data.")) continue;
    const content = Array.isArray(value) ? value.map((item) => (item && typeof item === "object" ? "" : text(item))).filter(Boolean).join(", ") : typeof value === "boolean" ? (value ? "Ja" : "Nein") : value && typeof value === "object" ? "" : text(value, 2000);
    const name = norm(key.slice("custom_data.".length));
    if (content && name && !map.has(name) && !isUnknown(content)) map.set(name, content);
  }
  return { get: (...names: string[]) => { for (const name of names) { const found = map.get(norm(name)); if (found) return found; } return null; } };
}

/** Produkt bei Enpal: fest in der Vorlage – sonst aus der Lead-Kategorie und den Angaben (Kombi, wenn der Kunde PV und Wärmepumpe will). */
export function enpalProduct(values: Values, options: Pick<EnpalOptions, "product">): EnpalProduct {
  if (options.product) return options.product;
  const products = wattfoxProducts(values);
  if (products.extra) return "DE_PV_HP";
  return products.main === "wp" ? "DE_HP" : "DE_PV";
}

/** Anrede: „Herr“, „Frau“ – sonst „Frau/Herr“ (so erlaubt Enpal es, wenn sie unbekannt ist). */
export function enpalSalutation(raw: unknown): "Herr" | "Frau" | "Frau/Herr" {
  const value = plain(text(raw)).replace(/\.$/, "");
  if (/^(herrn?|hr|mr|maennlich|m)$/.test(value)) return "Herr";
  if (/^(frau|fr|mrs|ms|weiblich|w)$/.test(value)) return "Frau";
  return "Frau/Herr";
}

/** Personen im Haushalt → „1-2“ | „3-4“ | „5“ (5 und mehr); unbekannt: bei Wärmepumpe und Kombi „dont_know“, bei PV leer (dort gibt es kein „weiß nicht“). */
export function enpalResidents(raw: string | null, product: EnpalProduct): string {
  const count = raw ? numberIn(raw) : null;
  if (count === null || count < 1) return product === "DE_PV" ? "" : "dont_know";
  return count <= 2 ? "1-2" : count <= 4 ? "3-4" : "5";
}

/** Hausart → townhouse | semi_detached_house | detached_house | multi_family_house | other (bei Wärmepumpe gibt es kein Doppelhaus – dann „other“). */
export function enpalHouseType(raw: string | null, product: EnpalProduct): string | null {
  if (!raw) return null;
  const value = plain(raw);
  if (/reihen(end)?haus|reihenmittelhaus|townhouse/.test(value) && !/doppel/.test(value)) return "townhouse";
  if (/doppel/.test(value)) return product === "DE_HP" ? "other" : "semi_detached_house";
  if (/mehrfamilien|mfh/.test(value)) return "multi_family_house";
  if (/ein.?\/?.?zweifamilien|einfamilien|zweifamilien|efh|bungalow|freistehend|detached/.test(value)) return "detached_house";
  return "other"; // Eigentumswohnung, Firmengebäude, Gewerbe, Freilandfläche, Sonstiges
}

/** Dachform → gable_roof (Satteldach) | pitched_roof (andere Schrägdächer) | flat_roof | other */
export function enpalRoofType(raw: string | null): string | null {
  if (!raw) return null;
  const value = plain(raw);
  if (/sattel/.test(value)) return "gable_roof";
  if (/flach/.test(value)) return "flat_roof";
  if (/pult|walm|zelt|mansard|schraeg|schief|tonnen/.test(value)) return "pitched_roof";
  return "other";
}

/** Dachmaterial → roof_tiles | flat_tile | shale_or_shingle | beaver_tail | bitumen | metal_plate | other */
export function enpalRoofCovering(raw: string | null): string | null {
  if (!raw) return null;
  const value = plain(raw);
  if (/biber/.test(value)) return "beaver_tail";
  if (/flach\s?(dach)?ziegel|flachziegel/.test(value)) return "flat_tile";
  if (/asbest|eternit|faserzement/.test(value)) return "other";
  if (/ziegel|pfanne|dachstein|betonstein|tonziegel/.test(value)) return "roof_tiles";
  if (/schiefer|schindel/.test(value)) return "shale_or_shingle";
  if (/bitumen|teer|dachpappe/.test(value)) return "bitumen";
  if (/blech|metall|trapez|zink|kupfer|alu/.test(value)) return "metal_plate";
  return "other";
}

/** Dachfläche in m² → under_30 | 30_to_50 | over_50 */
export function enpalRoofSize(raw: string | null): string | null {
  if (!raw) return null;
  const value = plain(raw).replace(/(\d)\.(\d{3})\b/g, "$1$2");
  const range = /(\d+(?:,\d+)?)\s*(-|–|bis)\s*(\d+(?:,\d+)?)/.exec(value);
  const size = range ? (Number(range[1].replace(",", ".")) + Number(range[3].replace(",", "."))) / 2 : numberIn(value);
  if (size === null || size <= 0) return null;
  return size < 30 ? "under_30" : size <= 50 ? "30_to_50" : "over_50";
}

/**
 * Umsetzung: PV und Kombi → asap | next_3_months | next_6_months | dont_know; Wärmepumpe → Sofort | 1-3 | 3-6 | 6-12 | „Heizungswechsel nicht geplant“.
 * null = keine Angabe.
 */
export function enpalInstallationTime(raw: string | null, product: EnpalProduct): string | null {
  if (!raw) return null;
  const value = plain(raw);
  const soon = /so schnell|sofort|asap|umgehend|zeitnah|schnellstmoeglich|baldmoeglichst|naechsten wochen|bis in 1 monat/.test(value);
  const upTo3 = /(^|\D)[01]\s*(-|–|bis)\s*3(\D|$)|ein bis drei|innerhalb von 3|3 monat/.test(value) && !/[46]\s*(-|–|bis)\s*6/.test(value);
  const upTo6 = /(^|\D)[34]\s*(-|–|bis)\s*6(\D|$)|drei bis sechs|vier bis sechs|innerhalb von 6|6 monat|halbes jahr/.test(value);
  const beyond6 = /(mehr|laenger|spaeter) als (6|sechs)|ueber (6|sechs)/.test(value); // „Mehr als 6 Monate“ ist nicht „in 6 Monaten“
  const upTo12 = /(^|\D)(6|7)\s*(-|–|bis)\s*12(\D|$)|sieben bis zwoelf|innerhalb (von 12 monaten|eines jahres)/.test(value) && !/spaeter als 12|mehr als 12|ueber 12/.test(value);
  const later = /spaeter als 12|mehr als 12|ueber 12|nicht geplant|kein(en)? (heizungs)?wechsel/.test(value);
  if (product === "DE_HP") {
    if (soon) return "Sofort"; if (upTo3) return "1-3"; if (upTo6 && !beyond6) return "3-6"; if (upTo12) return "6-12"; if (later) return "Heizungswechsel nicht geplant";
    return null; // z. B. „mehr als 6 Monate“ ohne genaueren Zeitraum – lieber leer als geraten
  }
  if (soon) return "asap"; if (upTo3) return "next_3_months"; if (upTo6 && !beyond6) return "next_6_months";
  return "dont_know"; // später als 6 Monate oder unklar – dafür hat Enpal keinen eigenen Wert
}

/** Alter der Heizung → 0-10 | 10-15 | 15-20 | 20-25 | 25+ | dont_know (auch aus einem Baujahr wie „2005“). */
export function enpalHeatingAge(raw: string | null, now = new Date()): string {
  const number = raw ? numberIn(raw) : null; if (number === null) return "dont_know";
  const years = number > 1900 && number <= now.getFullYear() ? now.getFullYear() - number : number;
  if (years < 0 || years > 100) return "dont_know";
  return years < 10 ? "0-10" : years < 15 ? "10-15" : years < 20 ? "15-20" : years < 25 ? "20-25" : "25+";
}

/** Standort der Heizung → basement | ground_floor | upper_floor | attic (sonst leer – dafür gibt es bei Enpal kein „weiß nicht“). */
export function enpalHeatingLocation(raw: string | null): string {
  if (!raw) return "";
  const value = plain(raw);
  if (/keller|souterrain|untergeschoss|\bug\b/.test(value)) return "basement";
  if (/dachboden|dachgeschoss|speicher|\bdg\b|dachraum|spitzboden/.test(value)) return "attic";
  if (/obergeschoss|\bog\b|1\.\s?(stock|etage)|erste[nrs]? (stock|etage)|oben/.test(value)) return "upper_floor";
  if (/erdgeschoss|\beg\b|parterre|hauswirtschaft|garage|anbau|unten/.test(value)) return "ground_floor";
  return "";
}

/** Heizung heute → oil_gas | wood | electricity | other (Wärmepumpe, Fernwärme, Sonstiges; leer ohne Angabe). */
export function enpalHeatingType(raw: string | null): string {
  if (!raw) return "";
  const value = plain(raw);
  if (/erstinstallation|neubau/.test(value)) return "other";
  if (/gas|oel|heizoel/.test(value)) return "oil_gas";
  if (/holz|pellet|kamin|scheit|hackschnitzel/.test(value)) return "wood";
  if (/strom|nachtspeicher|elektr|infrarot/.test(value)) return "electricity";
  return "other";
}

/** Ja/Nein → yes | no (null ohne klare Angabe). */
function yesNo(raw: string | null): string | null {
  if (!raw) return null;
  if (/^(ja|yes|true|1|j|y)\b/i.test(raw.trim())) return "yes";
  if (/^(nein|no|false|0|n|kein)\b/i.test(raw.trim())) return "no";
  return null;
}

/** Straße und Hausnummer getrennt (Enpal will beides einzeln) – auch „Hauptstraße 12 a“ und „Am Hang 3-5“. */
export function enpalStreet(values: Values): { street: string; number: string } {
  const name = text(values.street_name); const number = text(values.house_number);
  if (number) return { street: name, number };
  const whole = text(values.street);
  const match = /^(.*?)[\s,]+(\d+\s?[a-zA-Z]?(?:\s?[-/]\s?\d+\s?[a-zA-Z]?)?)\s*$/.exec(whole);
  return match ? { street: match[1].trim(), number: match[2].replace(/\s+/g, "") } : { street: whole, number: "" };
}

/**
 * Inhalt, den die Software je Lead an Enpal schickt – Felder und Reihenfolge wie in der Doku. Unbekannte Pflichtangaben gehen leer raus (bei Wärmepumpe und Kombi
 * „dont_know“, wo es das gibt); freiwillige Angaben nur, wenn wir sie haben. `missing`: ohne diese Angaben geht der Lead nicht raus.
 */
export function enpalPayload(values: Values, options: EnpalOptions): { payload: EnpalPayload; product: EnpalProduct; missing: string[] } {
  const fields = fieldsOf(values); const product = enpalProduct(values, options);
  const phoneRaw = text(values.phone_e164) || text(values.phone);
  const phone = phoneRaw ? internationalPhone(phoneRaw, text(values.country_code) || "DE") ?? phoneRaw : "";
  const address = enpalStreet(values);
  const payload: EnpalPayload = {
    uuid: text(values.lead_id) || text(values.lead_number),
    product,
    lead_entry_point: ENPAL.entryPoint,
    sales_channel: ENPAL.salesChannel,
    channel: ENPAL.channel[product],
    utm_campaign: options.utmCampaign,
    "contact[salutation]": enpalSalutation(values.salutation),
    "contact[email]": text(values.email).toLowerCase(),
    "contact[first_name]": text(values.first_name),
    "contact[last_name]": text(values.last_name),
    "contact[phone]": phone,
    "contact[street]": address.street,
    "contact[streetNumber]": address.number,
    "contact[zipcode]": text(values.postal_code).replace(/\s+/g, ""),
    "contact[city]": text(values.city),
    house_residents_number: enpalResidents(fields.get("personen_im_haushalt", "pv_personen_im_haushalt", "wp_personen_im_haushalt", "personen", "anzahl_personen", "bewohner", "haushaltsgroesse"), product),
    house_owner: "yes", // nur Eigentümer bekommen einen Lead (Prüffrage) – Enpal erlaubt hier nur „yes“
  };
  const houseRaw = fields.get("hausart", "pv_hausart", "gebaeudetyp", "wp_gebaeudetyp", "pv_gebaeudetyp", "gebaeudeart", "haustyp");
  const timeRaw = product === "DE_HP" ? fields.get("installationszeitraum", "wp_installationszeitraum", "umsetzung", "umsetzungszeitraum", "pv_umsetzung") : fields.get("umsetzung", "pv_umsetzung", "umsetzungszeitraum", "installationszeitraum", "wp_installationszeitraum");
  if (product === "DE_PV") {
    const optional: Record<string, string | number | null> = {
      roof_type: enpalRoofType(fields.get("dachart", "pv_dachart", "dachform")),
      house_type: enpalHouseType(houseRaw, product),
      roof_covering: enpalRoofCovering(fields.get("dachmaterial", "pv_dachmaterial", "dacheindeckung", "dachbedeckung")),
      roof_size: enpalRoofSize(fields.get("dachflaeche", "pv_dachflaeche", "dachflaeche_m2", "sonnige_flaeche")),
      installation_time: timeRaw ? enpalInstallationTime(timeRaw, product) : null,
      avg_electricity_use_per_year_kwh: wattfoxConsumption(fields.get("stromverbrauch", "pv_stromverbrauch", "jahresverbrauch"))?.value ?? null,
      monthly_energy_cost: (() => { const raw = fields.get("monatliche_stromkosten", "pv_monatliche_stromkosten", "stromkosten"); const value = raw ? numberIn(raw) : null; return value !== null && value >= 0 ? Math.round(value) : null; })(),
      monument_protection: yesNo(fields.get("denkmalschutz", "pv_denkmalschutz", "denkmal")),
      renovation_work: yesNo(fields.get("renovierung", "sanierung", "dachsanierung", "renovierungsarbeiten", "pv_renovierung", "pv_dachsanierung")),
    };
    for (const [key, value] of Object.entries(optional)) if (value !== null && value !== "") payload[key] = value;
  } else {
    payload.house_type = enpalHouseType(houseRaw, product) ?? "";
    payload.installation_time = enpalInstallationTime(timeRaw, product) ?? (product === "DE_PV_HP" ? "dont_know" : "");
    payload.heating_system_age = enpalHeatingAge(fields.get("alter_heizung", "heizungsalter", "alter_der_heizung", "alter_heizsystem", "baujahr_heizung", "wp_alter_heizung"));
    payload.heating_system_location = enpalHeatingLocation(fields.get("installationsort", "wp_installationsort", "standort_heizung", "heizungsstandort", "aufstellort", "heizungsraum", "wo_steht_die_heizung"));
    payload.type_of_heating = enpalHeatingType(fields.get("aktuelles_heizsystem", "wp_aktuelles_heizsystem", "aktuelle_heizsystem", "wp_aktuelle_heizsystem", "bisherige_heizung", "heizungsart", "heizung"));
    if (product === "DE_PV_HP") { payload.other_product_interest = "hp_pv"; payload.pv_system = "no"; }
  }
  const missing: string[] = [];
  if (!options.utmCampaign) missing.push("Partner-ID (utm_campaign)");
  if (!payload["contact[first_name]"] && !payload["contact[last_name]"]) missing.push("Name");
  if (!payload["contact[phone]"]) missing.push("Telefon");
  if (!payload["contact[zipcode]"]) missing.push("PLZ");
  return { payload, product, missing };
}

/** Was „Test senden“ bei Enpal sagt: Enpal hat keine Testumgebung – es geht kein erfundener Lead raus, nur die Vorschau. */
export const ENPAL_TEST_TEXT = "Enpal hat keine Testumgebung – es wurde nichts gesendet (sonst entstünde dort ein echter Lead). So geht ein Lead dieser Kategorie an Enpal (Beispielwerte, siehe unten). Ob alles ankommt, zeigt der erste echte Lead: Er steht bei Enpal und hier im Lead-Log.";
