/**
 * v519 – Vorlage „GoHighLevel“ für die Schnittstelle eines Käufers (Plan vom 14.12.: Hyper Energie Solutions; Wunsch vom 16.12., 18:35:
 * „ich will jetzt Hyper Energie verknüpfen“). Je Lead:
 *  1. Dublette prüfen (GET /contacts/search/duplicate – E-Mail oder Telefon schon da? Dann nichts anlegen, Lead kostenlos),
 *  2. Kontakt anlegen (POST /contacts/ – nie „upsert“, damit bei GoHighLevel nichts überschrieben wird),
 *  3. Karte in der gewählten Pipeline und Phase (POST /opportunities/) – an ihr hängt beim Käufer der Rückweg für Dubletten,
 *  4. Notiz mit allen Angaben (POST /contacts/{id}/notes).
 * Die Einstellungen stehen als JSON im Body der Schnittstelle (nichts davon ist geheim); der Schlüssel (Private Integration Token) steht
 * verschlüsselt in der Kopfzeile „Authorization“. Gesendet wird, was auch beim Abholen geht (buyerPushItem): nie Aufnahme, Gespräch, Agent, Einwilligung.
 */
import type { BuyerPushItem } from "./buyer-pull";
import { internationalPhone } from "./phone";

export const GHL = {
  base: "https://services.leadconnectorhq.com",
  version: "2021-07-28",
  source: "Tanesco Leads",
  /** Rechte der Private Integration – mehr braucht die Vorlage nicht */
  scopes: ["contacts.readonly", "contacts.write", "opportunities.readonly", "opportunities.write", "locations.readonly", "locations/customFields.readonly"],
} as const;

export type GhlConfig = {
  vorlage: "gohighlevel";
  /** Sub-Account des Käufers bei GoHighLevel */
  location_id: string;
  pipeline_id: string;
  stage_id: string;
  /** Feld am Kontakt für unsere Lead-Nummer („Tanesco Lead Nummer“) – der Rückweg für Dubletten liest es */
  lead_number_field: string;
  /** Angabe des Leads (Schlüssel wie unter „answers“, z. B. „stromverbrauch“ oder „pv_dachart“) → Feld am Kontakt bei GoHighLevel (id) */
  fields: Record<string, string>;
  tags: string[];
  /** vorher fragen, ob es den Kontakt schon gibt */
  dublette_pruefen: boolean;
  /** Notiz mit allen Angaben */
  notiz: boolean;
  /** nur zum Anzeigen: Namen, wie sie bei „Verbindung prüfen“ kamen */
  names?: { location?: string; pipeline?: string; stage?: string; lead_number_field?: string; lead_number_key?: string };
};

export const GHL_DEFAULT: GhlConfig = { vorlage: "gohighlevel", location_id: "", pipeline_id: "", stage_id: "", lead_number_field: "", fields: {}, tags: ["Tanesco"], dublette_pruefen: true, notiz: true };

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value)).trim();
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** Einstellungen aus dem Body der Schnittstelle – null, wenn es keine Vorlage „GoHighLevel“ ist. */
export function ghlConfigOf(template: string | null | undefined): GhlConfig | null {
  const raw = (template ?? "").trim(); if (!raw.startsWith("{") || !raw.includes("gohighlevel")) return null;
  let parsed: Record<string, unknown>; try { parsed = record(JSON.parse(raw)); } catch { return null; }
  if (parsed.vorlage !== "gohighlevel") return null;
  const fields: Record<string, string> = {}; for (const [label, id] of Object.entries(record(parsed.fields))) { const value = text(id); if (text(label) && value) fields[text(label)] = value; }
  const tags = Array.isArray(parsed.tags) ? Array.from(new Set(parsed.tags.map(text).filter(Boolean))).slice(0, 20) : [...GHL_DEFAULT.tags];
  const names = record(parsed.names);
  return {
    vorlage: "gohighlevel", location_id: text(parsed.location_id), pipeline_id: text(parsed.pipeline_id), stage_id: text(parsed.stage_id), lead_number_field: text(parsed.lead_number_field),
    fields, tags, dublette_pruefen: parsed.dublette_pruefen !== false, notiz: parsed.notiz !== false,
    ...(Object.keys(names).length ? { names: Object.fromEntries(Object.entries(names).map(([key, value]) => [key, text(value)]).filter(([, value]) => value)) as GhlConfig["names"] } : {}),
  };
}
export const isGhlTemplate = (template: string | null | undefined) => ghlConfigOf(template) !== null;
/** Body der Schnittstelle mit geänderten Einstellungen (lesbar eingerückt). */
export function ghlTemplateWith(template: string | null | undefined, patch: Partial<GhlConfig>): string {
  const current = ghlConfigOf(template) ?? GHL_DEFAULT;
  return JSON.stringify({ ...current, ...patch, vorlage: "gohighlevel" }, null, 2);
}
export const GHL_TEMPLATE = ghlTemplateWith(null, {});

/** Was noch fehlt, bevor Leads rausgehen können (für die Anzeige und vor dem Senden). */
export function ghlMissing(config: GhlConfig, hasKey: boolean): string[] {
  const missing: string[] = [];
  if (!config.location_id) missing.push("Location-ID");
  if (!hasKey) missing.push("Schlüssel");
  if (!config.pipeline_id || !config.stage_id) missing.push("Pipeline und Phase");
  return missing;
}

const contactName = (item: BuyerPushItem) => [item.first_name, item.last_name].map(text).filter(Boolean).join(" ");

/** 2. Kontakt bei GoHighLevel: Name, Telefon, E-Mail, Anschrift, Quelle, Tags, unsere Lead-Nummer und die zugeordneten Angaben. */
export function ghlContactBody(item: BuyerPushItem, config: GhlConfig) {
  const customFields: Array<{ id: string; fieldValue: string }> = [];
  const number = item.lead_number ? String(item.lead_number) : text(item.lead_id); // Testlead: „TEST-…“
  if (config.lead_number_field && number) customFields.push({ id: config.lead_number_field, fieldValue: number });
  const answer = ghlAnswerLookup(item.answers); const used = new Set<string>();
  for (const [key, id] of Object.entries(config.fields)) { const value = answer(key); if (id && value && id !== config.lead_number_field && !used.has(id)) { used.add(id); customFields.push({ id, fieldValue: value }); } }
  const tags = Array.from(new Set([...config.tags, text(item.category), ...(item.test ? ["Test"] : [])].map(text).filter(Boolean)));
  const street = [item.street, item.house_number].map(text).filter(Boolean).join(" ");
  // Telefon international („+4917012345678“) – so speichert GoHighLevel Nummern, und nur so findet die Suche nach Dubletten die Nummer wieder
  const body: Record<string, unknown> = { locationId: config.location_id, firstName: text(item.first_name), lastName: text(item.last_name), name: contactName(item), email: text(item.email), phone: internationalPhone(item.phone, item.country_code) ?? text(item.phone), address1: street, postalCode: text(item.postal_code), city: text(item.city), country: text(item.country_code) || "DE", source: GHL.source, tags, customFields };
  for (const key of Object.keys(body)) if (body[key] === "") delete body[key];
  if (!customFields.length) delete body.customFields;
  return body;
}

/** 3. Karte in der gewählten Pipeline und Phase – Titel „Vorname Nachname – Kategorie“, Wert = Preis des Leads. */
export function ghlOpportunityBody(contactId: string, item: BuyerPushItem, config: GhlConfig) {
  const title = [contactName(item) || "Lead", text(item.category)].filter(Boolean).join(" – ");
  const price = Number(String(item.price_net ?? "").replace(",", "."));
  return { pipelineId: config.pipeline_id, locationId: config.location_id, name: `${item.test ? "TEST – " : ""}${title}`.slice(0, 200), pipelineStageId: config.stage_id, status: "open", contactId, ...(Number.isFinite(price) && price > 0 ? { monetaryValue: price } : {}) };
}

/** 4. Notiz: unsere Lead-Nummer, Kategorie und alle Angaben (so steht auch, was kein eigenes Feld hat). */
export function ghlNoteText(item: BuyerPushItem): string {
  const lines = [`${item.test ? "TESTLEAD – bitte nicht bearbeiten. " : ""}Lead von Tanesco Leads`, `Tanesco Lead-Nummer: ${item.lead_number || item.lead_id}`];
  if (text(item.category)) lines.push(`Kategorie: ${text(item.category)}`);
  const answers = Object.entries(item.answers).filter(([, value]) => text(value));
  if (answers.length) { lines.push("", "Angaben:"); for (const [label, value] of answers) lines.push(`${label}: ${text(value)}`); }
  return lines.join("\n").slice(0, 5000);
}

/** Für die Zuordnung: Namen vergleichbar machen („Strom-Verbrauch (kWh)“ = „stromverbrauch kwh“). */
export const ghlNorm = (value: string) => value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, " ").trim();
/** Zum Vergleichen: wie ghlNorm, ohne Leerzeichen („Strom-Verbrauch“ = „stromverbrauch“) */
const compact = (value: string) => ghlNorm(value).replace(/ /g, "");
/** dasselbe ohne Vorsilbe der Sparte („pv dachart“ → „dachart“) – der Dialer schickt „pv_dachart“, die Kategorie heißt „dachart“ */
const compactShort = (value: string) => ghlNorm(value).replace(/^(pv|wp|hz) /, "").replace(/ /g, "");
/**
 * Wert einer Angabe zum Schlüssel der Zuordnung: genau gleich – sonst gleich ohne Groß-/Kleinschreibung, Satzzeichen, Leerzeichen und Vorsilbe der Sparte.
 * So passt eine Zuordnung zu „stromverbrauch“ auch, wenn der Lead die Angabe als „pv_stromverbrauch“ vom Dialer hat.
 */
export function ghlAnswerLookup(answers: Record<string, string>) {
  const byKey = new Map<string, string>();
  for (const [key, value] of Object.entries(answers)) { const shown = text(value); if (!shown) continue; for (const variant of [compact(key), compactShort(key)]) if (variant && !byKey.has(variant)) byKey.set(variant, shown); }
  return (key: string) => { const exact = text(answers[key]); if (exact) return exact; return byKey.get(compact(key)) ?? byKey.get(compactShort(key)) ?? ""; };
}
export type GhlField = { id: string; name: string; fieldKey: string; dataType?: string };
/** Vorschlag: Feld bei GoHighLevel mit demselben Namen (ohne Groß-/Kleinschreibung, Umlaute, Satzzeichen und Leerzeichen; „PV Dachart“ passt auch zu „Dachart“). */
export function ghlSuggestField(label: string, fields: ReadonlyArray<GhlField>): GhlField | null {
  const wanted = compact(label); if (!wanted) return null;
  const short = compactShort(label);
  const keyOf = (field: GhlField) => compact(field.fieldKey.replace(/^contact\./, ""));
  return fields.find((field) => compact(field.name) === wanted) ?? fields.find((field) => compact(field.name) === short) ?? fields.find((field) => keyOf(field) === wanted || keyOf(field) === short) ?? null;
}
/** Name des Feldes für unsere Lead-Nummer: „Tanesco Lead Nummer“ – oder kurz „T Lead Nummer“ (so bei Hyper, 16.12.) */
const OUR_NUMBER_FIELD = /^(tanesco|t) ?lead ?(nummer|number|nr|id)$/;
/** Vorschlag für das Feld der Lead-Nummer: „Tanesco Lead Nummer“, „T Lead Nummer“ (oder ähnlich) – nie ein Feld ohne „Tanesco“ oder „T“ davor (z. B. das von Leadfy). */
export function ghlLeadNumberField(fields: ReadonlyArray<GhlField>): GhlField | null {
  return fields.find((field) => OUR_NUMBER_FIELD.test(ghlNorm(field.name))) ?? fields.find((field) => OUR_NUMBER_FIELD.test(ghlNorm(field.fieldKey.replace(/^contact\./, ""))))
    ?? fields.find((field) => /tanesco/.test(ghlNorm(field.name)) && /(lead|nummer|number|id)/.test(ghlNorm(field.name))) ?? fields.find((field) => /tanesco/.test(ghlNorm(field.fieldKey))) ?? null;
}

/** Rückweg für Dubletten: Block für den „Custom Webhook“ im Ablauf bei GoHighLevel (Schlüssel trägt der Nutzer dort selbst ein). */
export function ghlReclaimBlock(appBase: string, leadNumberKey: string | null | undefined) {
  const key = text(leadNumberKey).replace(/^\{\{|\}\}$/g, "") || "contact.tanesco_lead_nummer";
  return {
    url: `${appBase.replace(/\/+$/, "")}/api/reclaim`,
    headers: ["Content-Type: application/json", "Authorization: Bearer <Token aus „Abholen per Schnittstelle“, beginnt mit fxb_>"],
    body: JSON.stringify({ reason: "duplikat", lead_number: `{{${key.startsWith("contact.") ? key : `contact.${key}`}}}`, comment: "Dublette laut Käufer" }, null, 2),
  };
}

/** Antworten von GoHighLevel in einfachen Worten (für „Verbindung prüfen“ und den Testlead). */
export function ghlStatusText(status: number, step: "zugang" | "location" | "pipelines" | "felder" | "suche" | "kontakt" | "karte" | "notiz"): string {
  if (status === 401) return "GoHighLevel kennt den Schlüssel nicht – Schlüssel der Private Integration neu eintragen (er beginnt mit „pit-“).";
  if (status === 403) return `Dem Schlüssel fehlen Rechte bei GoHighLevel – in der Private Integration diese Rechte anhaken: ${GHL.scopes.join(", ")}.`;
  if (status === 404 || (status === 400 && step === "location") || (status === 422 && step === "location")) return "Die Location-ID passt nicht zu diesem Schlüssel – in GoHighLevel unter Einstellungen → Unternehmensprofil nachsehen.";
  if (status === 429) return "GoHighLevel meldet zu viele Anfragen – gleich noch einmal versuchen.";
  if (status >= 500) return "Störung bei GoHighLevel – später noch einmal versuchen.";
  if (step === "karte") return "Die Karte in der Pipeline wurde nicht angelegt – Pipeline und Phase prüfen („Verbindung prüfen“).";
  return `GoHighLevel hat mit HTTP ${status} geantwortet.`;
}
