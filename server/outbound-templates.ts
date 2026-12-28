/**
 * Reine Template-, Filter- und Mapping-Logik der ausgehenden API-Calls – ohne Node-/Datenbankabhängigkeiten,
 * damit Server und Browser-Demo dieselben Regeln nutzen.
 */
import { isConversationKey, isOptInKey, isOptInValue, leadSalutation, outboundMeta, realText } from "../shared/lead-fields";
import { isWattfoxTemplate, wattfoxLeadId, wattfoxOrigin, wattfoxPayload, wattfoxTemplateOptions } from "../shared/wattfox";
import { aroundhomePayload, aroundhomeProduct, aroundhomeTemplateOptions, isAroundhomeTemplate } from "../shared/aroundhome";
import { aroundhomeAnswers } from "../shared/aroundhome-questions";
import { internationalPhone, nationalPhone, repairedPhone } from "../shared/phone";
import { normalizePostcode } from "../shared/postcode";
import { campaignDeliverySkip, type LeadCampaignRules } from "../shared/dialer-campaign";
import { maskSecretText, maskSecrets, type ApiExportSent } from "../shared/api-error-export";
import { formatTemplateValue, isTemplateFormat } from "../shared/template-format";
import { buyerPushItem, isPullFormatTemplate } from "../shared/buyer-pull";
import { isGhlTemplate } from "../shared/gohighlevel";
import { enpalPayload, enpalTemplateOptions } from "../shared/enpal"; // v574

export type TemplateLead = { id: number; publicId: string; firstName: string | null; lastName: string | null; email: string | null; phone: string | null; postcode: string | null; city: string | null; country: string | null; metadata: unknown; createdAt: Date | string };
export type EndpointLike = { id: number; enabled: boolean; url: string; sourceFilterMode: "alle" | "nur" | "ausser"; sourceSupplierIds: unknown; fieldFilters: unknown; rotate: boolean; sentCount: number; position: number; bodyTemplate: string | null; omitAutoFields: boolean; valueMappings: unknown };
export type RuleLike = { id: number; source: "body" | "status"; field: string | null; op: "gleich" | "beginnt" | "enthaelt"; value: string; active: boolean; position: number };

export type HeaderPair = { name: string; value: string };
export type AuthConfig = { loginUrl: string; credentials: HeaderPair[]; tokenPath: string; headerName: string; prefix?: string; ttlMinutes?: number | null };
export type FieldFilter = { field: string; op: "gleich" | "enthaelt"; value: string };
export type ValueMapping = { field: string; ourValue: string; customerCode: string };

export const PLACEHOLDERS = ["lead_id", "lead_number", "salutation", "first_name", "last_name", "email", "phone", "phone_e164", "phone_national", "street", "street_name", "house_number", "postal_code", "city", "country_code", "lead_type", "lead_type_shortcode", "date", /* v515 */ "cancel_link", "unit_price", "order_number"] as const;

/**
 * v515 (Wunsch von ergoflix: „cancel_link – der direkte Link zum einzelnen Lead“): Link, der den Lead im Kundenbereich des Käufers öffnet – gleich mit
 * „Reklamieren“. Der Käufer meldet sich dafür mit seinem Zugang an; ohne Anmeldung sieht niemand etwas. Grundadresse: APP_URL des Servers (in der
 * Vorschau die Adresse der Seite).
 */
export function leadCancelLink(publicId: string, base?: string | null) {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.APP_URL;
  const origin = typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null" ? window.location.origin : "";
  const root = (base ?? env ?? origin ?? "").trim().replace(/\/+$/, "");
  return `${root}/?page=Leads&lead=${encodeURIComponent(publicId)}`;
}

/* ------------------------------------------------------------------ Vorlagen */

/** Zurückgehaltene Felder (v398): nicht aufzählbar, damit sie nie im Body landen – Platzhalter dafür werden leer eingesetzt. */
const WITHHELD = Symbol("zurückgehalten");
/** Kategorie des Leads bei der Übergabe; `conversationKeys`: Felder der Kategorie mit Gesprächs-Namen – sie gehen nie mit (v398). */
export type TemplateCategory = { name: string; shortcode: string; conversationKeys?: readonly string[] };
/** v424: Zusätzliche Werte der Übergabe ohne Opt-in-Angaben (Name oder Link) – die gehen nie an einen Käufer, auch nicht über eigene Platzhalter. */
const withoutOptIn = (extra: Record<string, unknown>) => Object.fromEntries(Object.entries(extra).filter(([key, value]) => !isOptInKey(key) && !isOptInValue(value)));
export function leadTemplateValues(lead: TemplateLead, category?: TemplateCategory | null, extra: Record<string, unknown> = {}) {
  const custom = outboundMeta(lead.metadata, category?.conversationKeys ?? []); // ohne die Merker der Software (z. B. „API-Fehler abgehakt am …“) und ohne Gesprächsdaten (v398)
  const street = String(custom.street ?? custom.strasse ?? "");
  const match = /^(.*?)[\s,]*(\d+[a-zA-Z]?(?:[-/]\d+[a-zA-Z]?)?)\s*$/.exec(street);
  const values: Record<string, unknown> = { lead_id: lead.publicId, lead_number: lead.id, salutation: leadSalutation(custom) ?? realText(custom.salutation, 20) ?? realText(custom.anrede, 20) ?? "", /* v386: erkannte Anrede aus „salutation“ ODER „anrede“ – ein leerer Wert im ersten Feld verdeckt die echte Anrede nicht mehr */ first_name: lead.firstName ?? "", last_name: lead.lastName ?? "", email: lead.email ?? "", phone: repairedPhone(lead.phone, lead.country) /* v390: nie „49…“ ohne Plus – kaputte Formen werden „+49…“ */, phone_e164: internationalPhone(lead.phone, lead.country) ?? "", phone_national: nationalPhone(lead.phone, lead.country) ?? "", street, street_name: match ? match[1].trim() : street, house_number: match ? match[2] : "", postal_code: normalizePostcode(lead.postcode, lead.country) ?? "", city: lead.city ?? "", country_code: lead.country ?? "DE", lead_type: category?.name ?? "", lead_type_shortcode: category?.shortcode ?? "", date: new Date(lead.createdAt).toISOString(), cancel_link: leadCancelLink(lead.publicId) /* v515 */, ...withoutOptIn(extra) };
  for (const [key, value] of Object.entries(custom)) values[`custom_data.${key}`] = value;
  const raw = lead.metadata && typeof lead.metadata === "object" && !Array.isArray(lead.metadata) ? Object.keys(lead.metadata as Record<string, unknown>) : [];
  Object.defineProperty(values, WITHHELD, { value: new Set(raw.filter((key) => !(key in custom)).map((key) => `custom_data.${key}`)), enumerable: false });
  return values;
}

/**
 * Werte zum PRÜFEN der Feldfilter einer Schnittstelle (v398): wie leadTemplateValues, dazu die Felder, die nie mitgehen (z. B. „nur Leads
 * mit Aufnahme“ oder „Entscheidung = freigegeben“). Diese Werte entscheiden nur, OB ein Lead an die Schnittstelle geht – gesendet werden
 * immer die Werte aus leadTemplateValues, also ohne Gesprächsdaten.
 */
export function leadFilterValues(lead: TemplateLead, category?: TemplateCategory | null, extra: Record<string, unknown> = {}) {
  const values = leadTemplateValues(lead, category, extra);
  const raw = lead.metadata && typeof lead.metadata === "object" && !Array.isArray(lead.metadata) ? lead.metadata as Record<string, unknown> : {};
  for (const [key, value] of Object.entries(raw)) if (!(`custom_data.${key}` in values)) values[`custom_data.${key}`] = value;
  return values;
}

/** Platzhalter für ein Gesprächsfeld („{{custom_data.recording}}“, „{{custom_data.callScore}}“) – wird immer leer eingesetzt (v398). */
const isConversationPlaceholder = (key: string) => { const name = key.startsWith("custom_data.") ? key.slice("custom_data.".length) : key; return isConversationKey(name) || isOptInKey(name); }; // v424: Opt-in-Platzhalter ({{opt_in_number}}) bleiben ebenso leer

const jsonEscape = (value: unknown) => JSON.stringify(value === undefined || value === null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value)).slice(1, -1);

/** Werte-Mapping anwenden: „unser Wert“ eines Feldes → Code des Käufers. */
export function applyValueMappings(values: Record<string, unknown>, valueMappings: ValueMapping[] = []) {
  const mapped: Record<string, unknown> = { ...values };
  for (const mapping of valueMappings) { if (!mapping.field) continue; const key = mapping.field.startsWith("custom_data.") ? mapping.field : `custom_data.${mapping.field}`; if (String(mapped[key] ?? "") === mapping.ourValue) mapped[key] = mapping.customerCode; }
  return mapped;
}

/** Platzhalter in einer Vorlage: {{name}} oder (v515) {{name|regel}} – die Regel bringt den Wert in eine feste Form (shared/template-format). */
export const PLACEHOLDER_PATTERN = /\{\{\s*([a-zA-Z0-9_.]+)\s*(?:\|\s*([a-zA-Z_]+)\s*)?\}\}/g;

/**
 * Ersetzt {{platzhalter}} in einem JSON-Template; Werte werden JSON-sicher eingesetzt.
 *  - Felder der Kategorie ohne Wert ({{custom_data.groesse}}, wenn der Lead keine Größe hat) gehen seit v515 leer raus ("") – bis v514 stand dann der
 *    Platzhalter selbst im Body (Wunsch von ergoflix: „Fehlt eine Angabe, bleibt das Feld leer“).
 *  - Andere unbekannte Platzhalter (Tippfehler wie {{frist_name}}) bleiben stehen – so fällt der Fehler beim Testlead auf.
 *  - Mit Regel ({{custom_data.gewicht_kg|zahl}}) kommt der Wert in die Form der Regel – nach der Werte-Ersetzung. Passt er nicht, geht das Feld leer raus.
 */
export function renderTemplate(template: string, values: Record<string, unknown>, valueMappings: ValueMapping[] = []) {
  const mapped = applyValueMappings(values, valueMappings); const withheld = (values as Record<symbol, Set<string> | undefined>)[WITHHELD];
  const conversationPlaceholder = (key: string) => withheld?.has(key) || isConversationPlaceholder(key);
  return template.replace(PLACEHOLDER_PATTERN, (whole, key: string, rule: string | undefined) => {
    if (conversationPlaceholder(key)) return "";
    const format = rule ? rule.toLowerCase() : null;
    if (key in mapped) return jsonEscape(format && isTemplateFormat(format) ? formatTemplateValue(mapped[key], format, key) : mapped[key]);
    return key.startsWith("custom_data.") ? "" : whole;
  });
}

/** v515: Platzhalter der Vorlage, die die Software nicht kennt (Tippfehler) – für den Hinweis im Editor. Felder der Kategorie (custom_data.…) zählen nicht dazu. */
export function unknownPlaceholders(template: string | null | undefined, known: readonly string[]) {
  const out: string[] = []; const set = new Set(known);
  for (const match of Array.from((template ?? "").matchAll(PLACEHOLDER_PATTERN))) { const key = match[1]; if (!key.startsWith("custom_data.") && !set.has(key) && !isConversationPlaceholder(key) && !out.includes(key)) out.push(key); }
  return out;
}
/** v515: Regeln hinter Platzhaltern, die es nicht gibt ({{x|zahlen}}) – für den Hinweis im Editor. */
export function unknownFormats(template: string | null | undefined) {
  const out: string[] = [];
  for (const match of Array.from((template ?? "").matchAll(PLACEHOLDER_PATTERN))) { const rule = match[2]?.toLowerCase(); if (rule && !isTemplateFormat(rule) && !out.includes(rule)) out.push(rule); }
  return out;
}

/** Baut den Request-Body: gerendertes Template (JSON) + automatische Felder lead_id/lead_number, sofern nicht abgeschaltet. */
export function buildEndpointBody(endpoint: Pick<EndpointLike, "bodyTemplate" | "omitAutoFields" | "valueMappings">, values: Record<string, unknown>): { body: string; json: true; payload: unknown; missing?: string[] } | { body: string; json: false; payload?: undefined; missing?: string[] } {
  const mappings = Array.isArray(endpoint.valueMappings) ? (endpoint.valueMappings as ValueMapping[]) : [];
  // Wattfox-Vorlage: Die Felder baut die Software selbst (Produkt, Zusatzinteresse, Werte von Wattfox) – aus dem Body kommen Herkunft (utm_…) und eigene Zusätze
  const wattfox = wattfoxTemplateOptions(endpoint.bodyTemplate);
  if (wattfox) { const built = wattfoxPayload(applyValueMappings(values, mappings)); const payload = { ...built.payload, ...wattfoxOrigin(wattfox) }; /* v390: Herkunft immer wie vereinbart, kleine Tippfehler am vereinbarten Wert korrigiert */ return { body: JSON.stringify(payload), json: true as const, payload, missing: built.missing }; }
  // v451: Aroundhome-Vorlage – die Anfrage baut die Software selbst (Projekt-ID, Produkt, Kontakt, Sub-ID); aus dem Body kommen nur diese Angaben
  const aroundhome = aroundhomeTemplateOptions(endpoint.bodyTemplate);
  if (aroundhome) { const built = aroundhomePayload(applyValueMappings(values, mappings), aroundhome); return { body: JSON.stringify(built.payload), json: true as const, payload: built.payload, missing: built.missing }; }
  // v574: Enpal-Vorlage – die Anfrage baut die Software selbst (Format je Produkt: PV, Wärmepumpe, Kombi – Felder und Werte wie in der Doku von Enpal)
  const enpal = enpalTemplateOptions(endpoint.bodyTemplate);
  if (enpal) { const built = enpalPayload(applyValueMappings(values, mappings), enpal); return { body: JSON.stringify(built.payload), json: true as const, payload: built.payload, missing: built.missing }; }
  // v516: Vorlage „wie beim Abholen“ – der Body ist ein Eintrag wie beim Abholen per Schnittstelle (Wärmekraft: Push statt Abholen)
  if (isPullFormatTemplate(endpoint.bodyTemplate)) { const payload = buyerPushItem(applyValueMappings(values, mappings)); return { body: JSON.stringify(payload), json: true as const, payload }; }
  // v519: Vorlage „GoHighLevel“ – dieselben Angaben wie beim Abholen; Kontakt, Karte und Notiz baut sendToGhl daraus (shared/gohighlevel.ts)
  if (isGhlTemplate(endpoint.bodyTemplate)) { const payload = buyerPushItem(applyValueMappings(values, mappings)); return { body: JSON.stringify(payload), json: true as const, payload }; }
  const rendered = endpoint.bodyTemplate?.trim() ? renderTemplate(endpoint.bodyTemplate, values, mappings) : JSON.stringify({ first_name: values.first_name, last_name: values.last_name, email: values.email, phone: values.phone, postal_code: values.postal_code, city: values.city, country_code: values.country_code, custom_data: Object.fromEntries(Object.entries(values).filter(([key]) => key.startsWith("custom_data.")).map(([key, value]) => [key.slice(12), value])) });
  let payload: unknown;
  try { payload = JSON.parse(rendered); } catch { return { body: rendered, json: false as const }; }
  if (!endpoint.omitAutoFields && payload && typeof payload === "object" && !Array.isArray(payload)) payload = { lead_id: values.lead_id, lead_number: values.lead_number, ...(payload as Record<string, unknown>) };
  return { body: JSON.stringify(payload), json: true as const, payload };
}

/**
 * v472: Die Antworten, die für einen Lead in den Fragebogen von Aroundhome gehen – genau so gebildet wie beim Senden (dieselben Werte des Leads,
 * dieselbe Zuordnung, die Wertersetzungen der Schnittstelle). Für die Auswertung der Absagen („bei welchen Antworten lehnt Aroundhome ab?“).
 * null, wenn die Schnittstelle keine Aroundhome-Vorlage hat oder das Produkt keinen Fragebogen. Es geht nichts raus – nur gerechnet.
 */
export function aroundhomePicked(endpoint: Pick<EndpointLike, "bodyTemplate" | "valueMappings">, lead: TemplateLead, category?: TemplateCategory | null): { product: number; picked: Array<{ question: string; answer: string }> } | null {
  const options = aroundhomeTemplateOptions(endpoint.bodyTemplate); if (!options) return null;
  const mappings = Array.isArray(endpoint.valueMappings) ? (endpoint.valueMappings as ValueMapping[]) : [];
  const values = applyValueMappings(leadTemplateValues(lead, category), mappings);
  const product = aroundhomeProduct(values, options); if (!product) return null;
  const answers = aroundhomeAnswers(values, product);
  return { product, picked: answers.picked.map((item) => ({ question: item.question, answer: item.answer })) };
}

/**
 * v497: Was jetzt an diese Schnittstelle ginge – für den Download auf „API-Fehler“. Gebaut wie beim Senden (dieselben Werte des Leads ohne
 * Gesprächsdaten, dieselbe Vorlage und Wertersetzung), aber ohne Geheimes (Projekt-ID, Schlüssel) und ohne Auftragsnummer und Preis der
 * Auslieferung (die Platzhalter bleiben stehen). Es geht nichts raus – nur gerechnet. Bei Aroundhome dazu die Antworten im Fragebogen in Worten.
 */
export function sentPreview(endpoint: Pick<EndpointLike, "bodyTemplate" | "omitAutoFields" | "valueMappings">, lead: TemplateLead, category: TemplateCategory | null | undefined, secrets: readonly string[] = []): ApiExportSent {
  const built = buildEndpointBody(endpoint, leadTemplateValues(lead, category));
  const masked = built.json ? maskSecrets(built.payload, secrets) : maskSecretText(built.body, secrets);
  const text = typeof masked === "string" ? masked : JSON.stringify(masked);
  const sheet = aroundhomePicked(endpoint, lead, category);
  return { text: text.length > 8000 ? `${text.slice(0, 7999)}…` : text, missing: built.missing ?? [], questionnaire: sheet ? sheet.picked.map((item) => `${item.question}: ${item.answer}`).join(" | ") : "" };
}

/* ------------------------------------------------------------------ Filter & Auswahl */

export type NeedEndpoint = Pick<EndpointLike, "enabled" | "bodyTemplate" | "omitAutoFields" | "valueMappings" | "sourceFilterMode" | "sourceSupplierIds" | "fieldFilters"> & { categoryId: number; buyerName: string; /** Käufer der Schnittstelle – für die Regel „Kampagne → Käufer“ */ buyerUserId?: number | null };
/**
 * Vor dem Ausliefern: Welche Pflichtangaben fehlen einem Lead für die Schnittstellen seiner Kategorie? Gerechnet wird wie beim Senden –
 * Pflichtangaben kennen die Wattfox-Vorlage (Anrede bei PV, Name, Anschrift, Telefon, E-Mail) und seit v451 die Aroundhome-Vorlage (Name, Telefon, E-Mail, PLZ). Für die Seite „API-Fehler“.
 *
 * `campaignRules` (seit v375): Kommt der Lead aus einem Gespräch, gilt die Regel „Kampagne → Käufer“ wie beim Ausliefern. Ein Käufer, der
 * den Lead danach gar nicht bekommt (die Kampagne liefert nur an einen anderen, oder der Käufer ist an andere Kampagnen gebunden),
 * verlangt von diesem Lead auch nichts – sonst stünden Leads als „Anrede fehlt“ da, die nie an ihn gehen.
 */
export function endpointNeeds(lead: TemplateLead & { categoryId: number; supplierId?: number | null }, endpoints: NeedEndpoint[], category?: { name: string; shortcode: string } | null, options: { campaignRules?: LeadCampaignRules | null } = {}): Array<{ buyer: string; missing: string[] }> {
  const relevant = endpoints.filter((endpoint) => endpoint.enabled && endpoint.categoryId === lead.categoryId && (isWattfoxTemplate(endpoint.bodyTemplate) || isAroundhomeTemplate(endpoint.bodyTemplate))); if (!relevant.length) return [];
  const values = leadTemplateValues(lead, category); const filterValues = leadFilterValues(lead, category); const out: Array<{ buyer: string; missing: string[] }> = [];
  for (const endpoint of relevant) {
    if (options.campaignRules && campaignDeliverySkip(options.campaignRules, endpoint.buyerUserId ?? null)) continue;
    if (!matchesSourceFilter(endpoint, lead.supplierId ?? null) || !matchesFieldFilters(endpoint.fieldFilters as FieldFilter[] | null, filterValues)) continue;
    const missing = buildEndpointBody(endpoint, values).missing ?? [];
    if (missing.length && !out.some((need) => need.buyer === endpoint.buyerName)) out.push({ buyer: endpoint.buyerName, missing });
  }
  return out;
}

export function matchesFieldFilters(filters: FieldFilter[] | null | undefined, values: Record<string, unknown>) {
  if (!Array.isArray(filters) || !filters.length) return true;
  return filters.every((filter) => { const key = filter.field.startsWith("custom_data.") || filter.field in values ? filter.field : `custom_data.${filter.field}`; const actual = String(values[key] ?? "").toLowerCase(); const expected = filter.value.toLowerCase(); return filter.op === "enthaelt" ? actual.includes(expected) : actual === expected; });
}

export function matchesSourceFilter(endpoint: Pick<EndpointLike, "sourceFilterMode" | "sourceSupplierIds">, supplierId: number | null) {
  const ids = Array.isArray(endpoint.sourceSupplierIds) ? (endpoint.sourceSupplierIds as unknown[]).map(Number) : [];
  if (endpoint.sourceFilterMode === "nur") return supplierId !== null && ids.includes(supplierId);
  if (endpoint.sourceFilterMode === "ausser") return supplierId === null || !ids.includes(supplierId);
  return true;
}

/** Wählt die Endpoints, die einen Lead erhalten: alle passenden festen Calls plus genau einer der Round-Robin-Calls (reihum). */
export function selectEndpoints<T extends EndpointLike>(endpoints: T[], supplierId: number | null, values: Record<string, unknown>) {
  const eligible = endpoints.filter((endpoint) => endpoint.enabled && endpoint.url && matchesSourceFilter(endpoint, supplierId) && matchesFieldFilters(endpoint.fieldFilters as FieldFilter[] | null, values)).sort((a, b) => a.position - b.position || a.id - b.id);
  const fixed = eligible.filter((endpoint) => !endpoint.rotate);
  const rotating = eligible.filter((endpoint) => endpoint.rotate).sort((a, b) => a.sentCount - b.sentCount || a.position - b.position || a.id - b.id);
  return rotating.length ? [...fixed, rotating[0]] : fixed;
}

/**
 * v460 (Prüfung vor dem Live-Start am 09.12.): Der Käufer ist über eine Schnittstelle angebunden (er hat Endpoints) – für diesen Lead ist aber
 * keine eingeschaltet oder keine passt. Bis v459 galt der Lead dann als „angeboten“ (im Lead-Log „Ausgeliefert“), ohne dass der Käufer ihn je
 * bekam: zum Beispiel, wenn es für Wärmepumpe keinen Endpoint gab oder der Endpoint ausgeschaltet war. Jetzt überspringt die Auslieferung die
 * Station – mit einem Grund, der sagt, was fehlt (der Lead bleibt „Freigegeben“ und steht unter „API-Fehler“).
 * null = es gibt einen passenden Endpoint – oder der Käufer hat gar keine Schnittstelle (dann bekommt er den Lead wie bisher im Portal).
 */
export function endpointGapReason<T extends EndpointLike & { categoryId: number | null }>(all: T[], lead: { categoryId: number; supplierId: number | null }, values: Record<string, unknown>, names: { buyer: string; category: string }): string | null {
  if (!all.length) return null; // Käufer ohne Schnittstelle: Portal
  const own = all.filter((endpoint) => endpoint.categoryId === lead.categoryId);
  if (selectEndpoints(own, lead.supplierId, values).length) return null;
  if (!own.length) return `Für „${names.category}“ ist bei ${names.buyer} keine Schnittstelle eingerichtet – nicht gesendet`;
  if (!own.some((endpoint) => endpoint.enabled && endpoint.url)) return `Die Schnittstelle von ${names.buyer} für „${names.category}“ ist ausgeschaltet – nicht gesendet`;
  return `Kein Endpoint von ${names.buyer} passt zu diesem Lead (Filter der Schnittstelle) – nicht gesendet`;
}

export const readPath = (value: unknown, path: string): unknown => path.split(".").filter(Boolean).reduce<unknown>((current, segment) => (current && typeof current === "object" ? (current as Record<string, unknown>)[segment] : undefined), value);

/** Referenz des Partners aus der Antwort (uuid, id, lead_id, reference, inquiry_id, data.id …). */
export function extractPartnerReference(text: string): string | null {
  const wattfox = wattfoxLeadId(text); if (wattfox) return wattfox; // Wattfox: „wf_leadid“ ersetzt deren frühere „leadid“
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object") return null;
    for (const path of ["uuid", "id", "lead_id", "leadId", "reference", "inquiry_id", "inquiryId", "contact.id", "data.id", "data.uuid", "result.id"]) { const value = readPath(parsed, path); if (typeof value === "string" || typeof value === "number") return String(value).slice(0, 160); }
  } catch { /* keine JSON-Antwort */ }
  return null;
}

export function evaluateResponseRules<T extends RuleLike>(rules: T[], result: { status: number | undefined; body: string }) {
  let parsed: unknown = null; try { parsed = JSON.parse(result.body); } catch { parsed = null; }
  for (const rule of rules.filter((item) => item.active).sort((a, b) => a.position - b.position || a.id - b.id)) {
    const actual = rule.source === "status" ? String(result.status ?? "") : String(readPath(parsed, rule.field ?? "") ?? "");
    if (!actual) continue;
    const expected = rule.value; const a = actual.toLowerCase(); const e = expected.toLowerCase();
    if (rule.op === "gleich" ? a === e : rule.op === "beginnt" ? a.startsWith(e) : a.includes(e)) return rule;
  }
  return null;
}

