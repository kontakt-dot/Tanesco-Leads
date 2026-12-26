/**
 * Aroundhome – Leads einliefern (v451). Grundlage: „Inquiry API Documentation“ von Aroundhome (Stand September 2026, bekommen am 08.12.2026).
 *  - POST https://coop-partners.aroundhome.de/api/v2/inquiries mit „Content-Type: application/json“. Eine Testumgebung nennt die Beschreibung nicht –
 *    deshalb geht von hier aus nie ein erfundener Lead an Aroundhome; „Zugang prüfen“ schickt eine Anfrage OHNE Kunde (es entsteht keine Anfrage).
 *    Seit v453 gibt es einen echten Testlead – nur von Hand, nach Absprache mit Aroundhome (Haken), mit Kontaktdaten von Hand und markiert (unten);
 *    seit v454 immer mit der E-Mail test@aroundhome.de (so mit Aroundhome abgesprochen).
 *  - Pflicht: partner_id (Projekt-ID aus dem Partnerbereich, „TRIPLE_A_PROJEKT_ID“), product.id und ein Kontakt mit Telefon oder Handy,
 *    E-Mail, Vor- und Nachname und PLZ (4–5 Ziffern).
 *  - Produkte laut Partnerbereich (Bild vom 08.12.2026): Solaranlagen 30, Heizung 586 – „Heizung ist Wärmepumpe“ (Nutzer, 08.12.2026).
 *    Ohne eigene Produkt-ID in der Vorlage nimmt die Software das Produkt aus der Lead-Kategorie (Photovoltaik → 30, Wärmepumpe → 586, beides → 30).
 *  - Anrede: gender true = Herr, false = Frau (sonst weg). Land DE, AT, CH; Sprache passend de, de-AT, de-CH.
 *  - Sub-ID: unsere Lead-Nummer – so lässt sich die Rückmeldung von Aroundhome später jedem Lead zuordnen.
 *  - Antwort: 200 mit { uuid } = Nummer der Anfrage bei Aroundhome. Abgelehnt mit 422 und { code, error }: 1 ungültig, 2 Spam oder Telefonnummer,
 *    3 Kontaktdaten fehlen oder Land, 4 kein Partner, 5 Kunde schon bekannt, 6 E-Mail gesperrt. 401: Projekt-ID nicht angenommen.
 *  - Nie dabei (wie bei allen Käufern): Aufnahme, Abschrift, Bewertung, Agent, Einwilligung, Notizen aus dem Dialer. Ein Hinweistext geht nur mit,
 *    wenn er in der Vorlage steht.
 *
 * Bewusst ohne Datenbank: Server, Vorschau und Tests nutzen dieselbe Logik.
 */
import { categoryProducts } from "./dialer-contact";
import { internationalPhone } from "./phone";
import { aroundhomeAnswers } from "./aroundhome-questions";

export const AROUNDHOME = {
  inquiriesUrl: "https://coop-partners.aroundhome.de/api/v2/inquiries",
  products: { solar: 30, heating: 586 },
  /** Land → Sprache für die Kontaktaufnahme (laut Beschreibung nur diese drei) */
  languages: { DE: "de", AT: "de-AT", CH: "de-CH" } as Record<string, string>,
} as const;

/** Produkte von Aroundhome mit ihrer ID (Partnerbereich, 08.12.2026) – für die Auswahl beim Endpoint. */
export const AROUNDHOME_PRODUCTS: ReadonlyArray<{ id: number; name: string }> = [
  { id: 30, name: "Solaranlagen" }, { id: 586, name: "Heizung (Wärmepumpe)" }, { id: 450, name: "Alarmanlagen" }, { id: 511, name: "Dachdecker" }, { id: 817, name: "Energieberatung" },
  { id: 566, name: "Immobilienverkauf" }, { id: 498, name: "Klimaanlage" }, { id: 441, name: "Treppenlift" }, { id: 538, name: "Wintergarten" },
];
export const aroundhomeProductName = (id: unknown): string => AROUNDHOME_PRODUCTS.find((item) => item.id === Number(id))?.name ?? `Produkt ${String(id)}`;

/** Inhalt des Feldes „Body“ für die Aroundhome-Vorlage: Die Felder baut die Software selbst; hier stehen Projekt-ID, Produkt (leer = aus der Kategorie) und Sub-ID. */
/**
 * v455 – was Aroundhome zusätzlich verlangt (weitergeleitete Mail von Aroundhome, Nutzer am 08.12.2026): die Ursprungs-URL, über die der Kunde angefragt hat
 * („die URL ist https://hauskompass.org/“ – nicht unsere Firmenseite), und im Notizfeld „Quelle“ (z. B. Meta), „Telefonische Vorqualifizierung: ja/nein“ und
 * bei Vorqualifizierung das Datum (TT.MM.JJJJ) – „das Datum, wann wir ausliefern“. Vorbelegt; im Endpoint änderbar. Fehlen die Angaben in einer älteren
 * Vorlage, gelten diese Werte.
 */
export const AROUNDHOME_DEFAULTS = { originUrl: "https://hauskompass.org/", source: "Meta", prequalified: true } as const;
export const AROUNDHOME_TEMPLATE = JSON.stringify({ vorlage: "aroundhome", partner_id: "", product_id: "", subid: "{{lead_id}}", origin_url: AROUNDHOME_DEFAULTS.originUrl, quelle: AROUNDHOME_DEFAULTS.source, vorqualifiziert: "ja" }, null, 2);

export type AroundhomeOptions = { partner_id: string; product_id: string; subid: string; note: string; partner_name: string; origin_url: string; /** v455: Quelle fürs Notizfeld (leer = keine Zeile) */ source: string; /** v455: telefonisch vorqualifiziert */ prequalified: boolean; questions: Record<string, unknown> | null; texts: Record<string, unknown> | null };

/** Ist der Body eine Aroundhome-Vorlage? Dann ihre Angaben (Projekt-ID, Produkt, Sub-ID, Zusätze). */
export function aroundhomeTemplateOptions(template: string | null | undefined): AroundhomeOptions | null {
  if (!template || !/aroundhome/i.test(template)) return null;
  try {
    const parsed: unknown = JSON.parse(template);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (String(record.vorlage ?? "").trim().toLowerCase() !== "aroundhome") return null;
    const text = (value: unknown) => (value === null || value === undefined ? "" : typeof value === "object" ? "" : String(value).trim());
    const object = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) && Object.keys(value as object).length ? value as Record<string, unknown> : null);
    return { partner_id: text(record.partner_id), product_id: text(record.product_id), subid: record.subid === undefined ? "{{lead_id}}" : text(record.subid), note: text(record.note), partner_name: text(record.partner_name), origin_url: (record.origin_url === undefined ? AROUNDHOME_DEFAULTS.originUrl : text(record.origin_url)).slice(0, 1000), source: (record.quelle === undefined ? AROUNDHOME_DEFAULTS.source : text(record.quelle)).slice(0, 60), prequalified: record.vorqualifiziert === undefined ? AROUNDHOME_DEFAULTS.prequalified : !/^(nein|no|false|0)$/i.test(text(record.vorqualifiziert)), questions: object(record.questions), texts: object(record.texts) };
  } catch { return null; }
}
export const isAroundhomeTemplate = (template: string | null | undefined) => aroundhomeTemplateOptions(template) !== null;

/** Body mit geänderter Projekt-ID bzw. geändertem Produkt – alles andere in der Vorlage bleibt (für die Felder im Endpoint). */
export function aroundhomeTemplateWith(template: string | null | undefined, change: Partial<Pick<AroundhomeOptions, "partner_id" | "product_id" | "subid" | "origin_url">> & { quelle?: string; vorqualifiziert?: "ja" | "nein" }): string {
  let record: Record<string, unknown> = {};
  try { const parsed: unknown = JSON.parse(template ?? ""); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) record = parsed as Record<string, unknown>; } catch { /* neu anfangen */ }
  return JSON.stringify({ ...JSON.parse(AROUNDHOME_TEMPLATE), ...record, vorlage: "aroundhome", ...change }, null, 2);
}

type Values = Record<string, unknown>;
const text = (value: unknown) => (value === null || value === undefined ? "" : String(value).trim());

/**
 * v467 (Frage vom 09.12.: „wenn ich jetzt noch Energieberatung, Wintergarten für Aroundhome einfügen möchte“): Produkte von Aroundhome, die man am
 * Namen der Lead-Kategorie erkennt – für „Produkt bei Aroundhome: aus der Lead-Kategorie“. Nur eindeutige Namen (auch in der Mehrzahl: „Wintergärten“,
 * „Alarmanlagen“); alles andere bleibt ohne Produkt – dann steht es in der Vorlage, oder der Lead geht nicht raus und nennt den Grund.
 */
const AROUNDHOME_CATEGORY_PRODUCTS: ReadonlyArray<[pattern: RegExp, id: number]> = [[/energieberat/, 817], [/wintergarten|wintergaerten/, 538], [/alarmanlage/, 450], [/treppenlift/, 441], [/klimaanlage/, 498], [/dachdecker/, 511], [/immobilienverkauf/, 566]];
export function aroundhomeCategoryProduct(name: string | null | undefined): number | null {
  const plain = String(name ?? "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
  return AROUNDHOME_CATEGORY_PRODUCTS.find(([pattern]) => pattern.test(plain))?.[1] ?? null;
}
/**
 * Produkt bei Aroundhome: die Zahl aus der Vorlage – sonst aus der Lead-Kategorie (Photovoltaik → Solaranlagen, Wärmepumpe → Heizung, beides →
 * Solaranlagen). v467: danach auch die anderen Produkte am Namen der Kategorie (Energieberatung, Wintergarten, …) – Photovoltaik und Wärmepumpe gehen vor.
 */
/** v562: Hinweis im Endpoint der Kategorie „Kombi-Leads“ (Produkt „aus der Lead-Kategorie“) */
export const KOMBI_AROUNDHOME_HINT = "Aus der Lead-Kategorie: Kombi-Leads gehen als Heizung (586) an Aroundhome – die Photovoltaik hatte der Käufer schon mit dem PV-Lead.";
export function aroundhomeProduct(values: Values, options: Pick<AroundhomeOptions, "product_id">): number | null {
  const own = options.product_id.replace(/\D/g, ""); if (own) return Number(own);
  const name = `${text(values.lead_type)} ${text(values.lead_type_shortcode)}`;
  // v562: Kombi-Leads gehen als Wärmepumpe raus – die Photovoltaik bekam der Käufer schon eine Woche vorher mit dem PV-Lead (bis v561: Solaranlagen)
  if (/\bkombi/i.test(name)) return AROUNDHOME.products.heating;
  const category = categoryProducts(name);
  if (category.pv) return AROUNDHOME.products.solar;
  if (category.wp) return AROUNDHOME.products.heating;
  return aroundhomeCategoryProduct(name);
}

/** Handynummer (international)? Deutschland 015x/016x/017x, Österreich 065x–069x, Schweiz 075–079 – dann geht sie als „mobile“, sonst als „phone“. */
const isMobile = (number: string) => /^\+49(15|16|17)\d/.test(number) || /^\+436[5-9]\d/.test(number) || /^\+417[5-9]\d/.test(number);

export type AroundhomePayload = { inquiry: Record<string, unknown> };
/**
 * Anfrage für Aroundhome aus den Werten eines Leads (leadTemplateValues). `missing`: was Aroundhome zwingend braucht und fehlt –
 * dann geht der Lead gar nicht erst raus und steht unter „API-Fehler“ (sonst lehnt Aroundhome ihn ab).
 */
/** Datum fürs Notizfeld: TT.MM.JJJJ nach deutscher Zeit */
export const aroundhomeDate = (now: Date) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(now);
/** Notizfeld (v455): eigener Text der Vorlage (bzw. der Testvermerk), dann Quelle, telefonische Vorqualifizierung und – wenn ja – das Datum der Auslieferung. */
export function aroundhomeNote(options: Pick<AroundhomeOptions, "note" | "source" | "prequalified">, now: Date): string {
  return [options.note, options.source ? `Quelle: ${options.source}` : "", `Telefonische Vorqualifizierung: ${options.prequalified ? "Ja" : "Nein"}`, options.prequalified ? `Timestamp des Calls: ${aroundhomeDate(now)}` : ""].filter(Boolean).join("\n").slice(0, 2000);
}
export function aroundhomePayload(values: Values, options: AroundhomeOptions, now: Date = new Date()): { payload: AroundhomePayload; product: number | null; missing: string[] } {
  const missing: string[] = [];
  const partnerDigits = options.partner_id.replace(/\D/g, "");
  if (!partnerDigits) missing.push("Projekt-ID (partner_id) in der Vorlage");
  const product = aroundhomeProduct(values, options); if (!product) missing.push("Produkt (in der Vorlage eintragen)");
  const country = (text(values.country_code) || "DE").toUpperCase().slice(0, 2);
  const language = AROUNDHOME.languages[country]; if (!language) missing.push("Land (nur Deutschland, Österreich, Schweiz)");
  const number = text(values.phone_e164) || internationalPhone(text(values.phone), country) || "";
  const zip = text(values.postal_code).replace(/\s/g, "");
  const contact: Record<string, unknown> = {};
  const put = (key: string, value: string, label?: string) => { if (value) contact[key] = value; else if (label) missing.push(label); };
  put("first_name", text(values.first_name), "Vorname"); put("last_name", text(values.last_name), "Nachname"); put("email", text(values.email), "E-Mail");
  if (number) contact[isMobile(number) ? "mobile" : "phone"] = number; else missing.push("Telefon");
  if (/^\d{4,5}$/.test(zip)) contact.zip_code = zip; else missing.push("PLZ");
  put("address", text(values.street)); put("city", text(values.city));
  const salutation = text(values.salutation).toLowerCase();
  if (/^(herr|mr)\b/.test(salutation)) contact.gender = true; else if (/^(frau|mrs|ms)\b/.test(salutation)) contact.gender = false;
  contact.country_code = country;
  const subid = (options.subid || "").replace(/\{\{\s*lead_id\s*\}\}/g, text(values.lead_id)).replace(/\{\{\s*lead_number\s*\}\}/g, text(values.lead_number)).trim().slice(0, 100);
  // v455: Angaben des Leads in den Fragebogen von Aroundhome (Solaranlagen 30, Heizung 586) – was fest in der Vorlage steht, geht vor
  const answers = aroundhomeAnswers(values, product);
  const questions = { ...answers.questions, ...(options.questions ?? {}) }; const texts = { ...answers.texts, ...(options.texts ?? {}) };
  const note = aroundhomeNote(options, now);
  const inquiry: Record<string, unknown> = {
    partner_id: partnerDigits ? Number(partnerDigits) : null,
    ...(options.partner_name ? { partner_name: options.partner_name } : {}),
    product: { id: product },
    contact,
    ...(Object.keys(questions).length ? { questions } : {}),
    ...(Object.keys(texts).length ? { texts } : {}),
    tracking: { ...(subid ? { subid } : {}), ...(options.origin_url ? { origin_url: options.origin_url } : {}), cross_selling: false, door_to_door: false },
    ...(note ? { note } : {}),
    language_code: language ?? "de",
  };
  return { payload: { inquiry }, product, missing };
}

/** Gründe der Ablehnung laut Beschreibung (Antwort mit „code“). */
export const AROUNDHOME_CODES: Record<string, string> = {
  "1": "Anfrage ungültig (Felder fehlen oder sind falsch)",
  "2": "Spam erkannt oder Telefonnummer ungültig",
  "3": "Kontaktdaten fehlen oder Land nicht unterstützt",
  "4": "Kein Partner verfügbar",
  "5": "Kunde schon bei Aroundhome (Dublette)",
  "6": "E-Mail auf der Sperrliste",
};
/** Antwort von Aroundhome lesbar: „Kein Partner verfügbar (Code 4)“ – oder null, wenn kein Code drinsteht. */
export function aroundhomeRejection(body: string | null | undefined): string | null {
  try {
    const parsed: unknown = JSON.parse(body ?? "");
    if (!parsed || typeof parsed !== "object") return null;
    const code = (parsed as Record<string, unknown>).code; if (code === undefined || code === null) return null;
    const known = AROUNDHOME_CODES[String(code)];
    return known ? `${known} (Code ${String(code)})` : `Abgelehnt mit Code ${String(code)}${(parsed as Record<string, unknown>).error ? `: ${String((parsed as Record<string, unknown>).error)}` : ""}`;
  } catch { return null; }
}

/**
 * „Zugang prüfen“ ohne Lead: Anfrage nur mit der Projekt-ID, ohne Produkt und ohne Kunde – daraus kann bei Aroundhome keine Anfrage entstehen.
 * 401/403 = Projekt-ID (bzw. Schlüssel) nicht angenommen. 400/422 = Aroundhome hat die Anfrage gelesen und nur die fehlenden Angaben bemängelt.
 */
export function aroundhomeAccessCheckBody(options: Pick<AroundhomeOptions, "partner_id">): string {
  const digits = options.partner_id.replace(/\D/g, "");
  return JSON.stringify({ inquiry: { partner_id: digits ? Number(digits) : null } });
}
/**
 * v459 (08.12.: Der Testlead kam mit „nicht angenommen“ zurück – die Meldung sagte nicht, was zu tun ist): was bei 401/403 als Nächstes zu prüfen ist.
 * Mit eingetragenem Schlüssel zuerst ohne ihn prüfen (die Beschreibung von Aroundhome verlangt nur die Projekt-ID) – sonst die Projekt-ID selbst.
 */
export function aroundhomeDeniedText(options: { withKey?: boolean } = {}): string {
  return `Aroundhome hat die Projekt-ID nicht angenommen (bzw. den Schlüssel). ${options.withKey
    ? "Im Endpoint ist ein Schlüssel eingetragen – bitte zuerst ohne ihn prüfen: oben bei „HEADER“ die Zeile „Authorization“ löschen, speichern und „Zugang prüfen“. Ein Schlüssel gehört nur hinein, wenn Aroundhome ihn für genau diese Schnittstelle vergeben hat. Wird es danach weiter abgelehnt: die Projekt-ID aus dem Partnerbereich vergleichen (die Nummer des Projekts, nicht die Publisher-ID)."
    : "Bitte die Projekt-ID aus dem Partnerbereich Ziffer für Ziffer vergleichen – gemeint ist die Nummer des Projekts, nicht die Publisher-ID. Stimmt sie, muss Aroundhome das Projekt für die Schnittstelle freischalten."}`;
}
export function aroundhomeAccessResult(status: number | undefined, body: string, options: { /** im Endpoint steht ein Schlüssel (Kopfzeile „Authorization“) */ withKey?: boolean } = {}): { ok: boolean; text: string } {
  if (status === 401 || status === 403) return { ok: false, text: `${aroundhomeDeniedText(options)} Es wurde kein Lead gesendet.` };
  if (status === 400 || status === 422) return { ok: true, text: "Aroundhome hat die Anfrage gelesen und nur die fehlenden Kundendaten bemängelt – die Projekt-ID wurde nicht abgelehnt. Es wurde kein Lead gesendet." };
  if (status === 415) return { ok: false, text: "Aroundhome sagt: falsches Format (415). Bitte melden – das sollte nicht passieren. Es wurde kein Lead gesendet." };
  if (!status) return { ok: false, text: `Aroundhome war nicht erreichbar${body ? `: ${body.slice(0, 200)}` : ""}. Es wurde kein Lead gesendet.` };
  return { ok: false, text: `Unerwartete Antwort von Aroundhome (HTTP ${status})${body ? `: ${body.slice(0, 300)}` : ""}. Es wurde kein Lead gesendet.` };
}

/* ------------------------------------------------------------------ v453: echter Testlead – nur nach Absprache */

/**
 * v453 – „Wie können wir Aroundhome einen Testlead senden?“ (08.12.2026). Aroundhome hat keine Testumgebung: Ein Testlead landet dort echt und könnte an
 * Fachbetriebe gehen. Deshalb nur von Hand, mit dem Haken „mit Aroundhome abgesprochen“, mit Kontaktdaten von Hand (am besten die eigenen – ruft doch
 * jemand an, erreicht er keinen Fremden) und klar markiert: Sub-ID = Nummer des Testleads („TEST-…“) und diese Notiz. Optional eine Test-Projekt-ID,
 * falls Aroundhome eine gibt. Bei uns entsteht dabei kein Lead.
 */
export const AROUNDHOME_TEST_NOTE = "TESTLEAD – bitte nicht an Fachbetriebe weitergeben (mit Aroundhome abgesprochen).";
/** v454 – mit Aroundhome abgesprochen (08.12.2026: „für den Testlead nutze einfach test@aroundhome.de als E-Mail, er sagt das“): Jeder Testlead geht mit dieser Adresse raus – daran erkennt Aroundhome ihn. */
export const AROUNDHOME_TEST_EMAIL = "test@aroundhome.de";
/** Kontakt für den Testlead – die E-Mail setzt die Software selbst (AROUNDHOME_TEST_EMAIL). */
export type AroundhomeTestContact = { salutation?: string | null; firstName: string; lastName: string; phone: string; postcode: string; city?: string | null; street?: string | null };

/** Body für den Testlead: die gespeicherte Vorlage des Endpoints – dazu die Markierung (Sub-ID = Nummer des Testleads, Notiz) und ggf. die Test-Projekt-ID. */
export function aroundhomeTestTemplate(template: string | null | undefined, testPartnerId?: string | null): string {
  let record: Record<string, unknown> = {};
  try { const parsed: unknown = JSON.parse(template ?? ""); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) record = parsed as Record<string, unknown>; } catch { /* leer anfangen */ }
  const digits = (testPartnerId ?? "").replace(/\D/g, "");
  return JSON.stringify({ ...record, vorlage: "aroundhome", ...(digits ? { partner_id: digits } : {}), subid: "{{lead_id}}", note: AROUNDHOME_TEST_NOTE });
}

/** Was am Testkontakt fehlt – dieselben Pflichtangaben wie bei Aroundhome: Vor- und Nachname, Telefon, PLZ (4–5 Ziffern). Die E-Mail ist seit v454 immer AROUNDHOME_TEST_EMAIL. */
export function aroundhomeTestMissing(contact: AroundhomeTestContact): string[] {
  const missing: string[] = [];
  if (!text(contact.firstName)) missing.push("Vorname");
  if (!text(contact.lastName)) missing.push("Nachname");
  if (text(contact.phone).replace(/\D/g, "").length < 6) missing.push("Telefon");
  if (!/^\d{4,5}$/.test(text(contact.postcode).replace(/\s/g, ""))) missing.push("PLZ");
  return missing;
}

/**
 * Antwort auf den Testlead lesbar. `connected`: Aroundhome hat die Anfrage gelesen und die Projekt-ID angenommen – auch wenn der Testlead selbst
 * abgelehnt wurde (z. B. Code 5: Kunde schon bekannt). `reference`: Nummer der Anfrage bei Aroundhome (uuid).
 */
export function aroundhomeTestResult(status: number | undefined, body: string, options: { /** im Endpoint steht ein Schlüssel (Kopfzeile „Authorization“) */ withKey?: boolean } = {}): { ok: boolean; connected: boolean; reference: string | null; text: string } {
  let reference: string | null = null;
  try { const parsed: unknown = JSON.parse(body); const uuid = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>).uuid : null; if (typeof uuid === "string" && uuid.trim()) reference = uuid.trim().slice(0, 80); } catch { /* keine JSON-Antwort */ }
  if (status && status >= 200 && status < 300) return { ok: true, connected: true, reference, text: reference ? `Angekommen: Aroundhome hat die Anfrage angelegt – Nummer ${reference}.` : "Angekommen: Aroundhome hat den Testlead angenommen." };
  if (status === 401 || status === 403) return { ok: false, connected: false, reference: null, text: `${aroundhomeDeniedText(options)} Es ist kein Lead bei Aroundhome entstanden.` };
  const rejection = aroundhomeRejection(body);
  if (rejection) return { ok: false, connected: true, reference: null, text: `Aroundhome hat den Testlead abgelehnt: ${rejection}. Die Verbindung klappt – Aroundhome hat die Anfrage gelesen.` };
  if (status === 400 || status === 422) return { ok: false, connected: true, reference: null, text: `Aroundhome hat die Anfrage gelesen, aber nicht angenommen (HTTP ${status})${body ? `: ${body.slice(0, 200)}` : ""}.` };
  if (!status) return { ok: false, connected: false, reference: null, text: `Aroundhome war nicht erreichbar${body ? `: ${body.slice(0, 200)}` : ""}.` };
  return { ok: false, connected: false, reference: null, text: `Unerwartete Antwort von Aroundhome (HTTP ${status})${body ? `: ${body.slice(0, 300)}` : ""}.` };
}

/** Text für eure Slack-Gruppe, wenn der Testlead raus ist – damit Aroundhome ihn findet und herausnimmt. v457: mit dem Hinweis auf die Beispiel-Antworten im Fragebogen, wenn welche mitgingen. */
export function aroundhomeTestMessage(reference: string | null, subid: string, answers = 0): string {
  return `Unser Testlead ist raus${reference ? ` – Nummer bei euch: ${reference}` : ""}, Sub-ID ${subid}, E-Mail ${AROUNDHOME_TEST_EMAIL}.${answers > 0 ? ` Im Fragebogen stehen ${answers} Beispiel-Antworten – schaut bitte, ob sie richtig bei euch ankommen.` : ""} Bitte herausnehmen, damit er nicht an Fachbetriebe geht. Danke!`;
}

/**
 * v457 – Beispiel-Angaben für den Testlead (Frage vom 08.12.: „Kann ich Testleads schicken?“). Ein Testlead hat nur Kontaktdaten – der Fragebogen
 * (v455) bliebe leer und damit ungeprüft. Auf Wunsch (Haken im Fenster, vorbelegt) gehen typische Angaben mit, so wie sie in den Feldern der
 * Lead-Kategorien stehen: Solaranlagen (30) und Heizung (586). Andere Produkte haben keinen Fragebogen. Schlüssel = Feldnamen der Lead-Kategorien.
 * Jede Angabe passt eindeutig zu einer Antwort von Aroundhome (Test v457) – so wird mit dem Testlead die ganze Zuordnung geprüft.
 */
export const AROUNDHOME_TEST_FIELDS: Record<number, Record<string, string>> = {
  30: { dachflaeche: "60", anlagenleistung: "8 kWp", hausart: "Freistehendes Einfamilienhaus", dachalter: "15 Jahre", dachart: "Satteldach", dachmaterial: "Befestigte Dachziegel", bestandsanlage: "Nein", entscheider: "Ja", alleiniger_eigentuemer: "Ja", selbst_bewohnt: "Ja", umsetzung: "So schnell wie möglich", erwerb: "Kaufen", stromverbrauch: "4500 kWh", stromspeicher: "Ja" },
  586: { installationszeitraum: "1 bis 3 Monate", ist_eigentuemer: "Ja", geplantes_heizsystem: "Wärmepumpe", aktuelles_heizsystem: "Erdgas", beheizte_flaeche: "140", aktuelle_waermeverteilung: "Heizkörper", warmwasser_system: "Zentral über Heizung", baujahr: "1998", gebaeudetyp: "Einfamilienhaus", bevorzugte_waermepumpe: "Luftwärmepumpe" },
};
/** Beispiel-Angaben zum Produkt – leer, wenn es dafür keinen Fragebogen gibt. */
export const aroundhomeTestFields = (product: number | null | undefined): Record<string, string> => (product ? AROUNDHOME_TEST_FIELDS[product] ?? {} : {});
export type AroundhomeSentAnswer = { question: string; answer: string; text?: string };
/** Lesbar fürs Fenster: Frage ohne „[EIGNUNG …]“ davor und ohne den Zusatz in Klammern, Antwort ohne den Abschlag dahinter. */
export const aroundhomeReadableAnswers = (picked: AroundhomeSentAnswer[]): AroundhomeSentAnswer[] => picked.map((item) => ({ question: item.question.replace(/^\[[^\]]+\]\s*/, "").replace(/\s*\((Adresse erfragen|Dachdeckungstyp)[^)]*\)\s*$/, "").trim(), answer: item.answer.replace(/\s*\/ Abschlag.*$/, "").replace(/:$/, "").trim(), ...(item.text ? { text: item.text } : {}) }));
/** Was vom Lead (bzw. Testlead) im Fragebogen landet – lesbar, in der Reihenfolge der Zuordnung. */
export const aroundhomeSentAnswers = (values: Values, product: number | null): AroundhomeSentAnswer[] => aroundhomeReadableAnswers(aroundhomeAnswers(values, product).picked);
/** Vorschau fürs Fenster: Was aus den Beispiel-Angaben im Fragebogen landet. */
export function aroundhomeTestAnswers(product: number | null | undefined): AroundhomeSentAnswer[] {
  const fields = aroundhomeTestFields(product); if (!product || !Object.keys(fields).length) return [];
  return aroundhomeSentAnswers(Object.fromEntries(Object.entries(fields).map(([key, value]) => [`custom_data.${key}`, value])), product);
}
