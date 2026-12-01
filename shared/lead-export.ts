/**
 * Leads als Tabelle zum Herunterladen (CSV oder Excel) – eine Rechnung für Server und Vorschau.
 * Feste Spalten zum Kontakt, dahinter die eigenen Felder der Lead-Kategorien (mit ihrem Namen als Überschrift) und weitere Zusatzfelder.
 * Vermerke der Software (Nummer des Gesprächs, Name der Liste …) stehen nicht in der Datei – und seit v398 auch keine Gesprächsdaten
 * (Aufnahme-Link, Abschrift, Bewertung, Agent, Notiz aus dem Dialer …), damit nichts davon mit einer Datei an einen Käufer geht.
 */
import { LEAD_STATUS_LABEL, isLeadStatus } from "./lead-status";
import { extraMetaFields, isConversationKey, isConversationValue, realText } from "./lead-fields";

export type ExportLead = { publicId: string; categoryId: number; status: string; firstName?: string | null; lastName?: string | null; email?: string | null; phone?: string | null; postcode?: string | null; city?: string | null; country?: string | null; supplierName?: string | null; cost?: string | number | null; createdAt: Date | string; metadata?: unknown; buyerName?: string | null; deliveredAt?: Date | string | null };
export type ExportField = { categoryId: number; fieldKey: string; label: string };
export type LeadTable = { columns: string[]; rows: string[][] };

const stamp = (value: Date | string | null | undefined) => { if (!value) return ""; const date = new Date(value); return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", ""); };
const text = (value: unknown) => (Array.isArray(value) ? value.filter((item) => item !== null && item !== undefined && typeof item !== "object").join(", ") : typeof value === "boolean" ? (value ? "Ja" : "Nein") : realText(typeof value === "number" ? String(value) : value, 2000) ?? "");
export const BASE_EXPORT_COLUMNS = ["ID", "Kategorie", "Status", "Vorname", "Nachname", "E-Mail", "Telefon", "Straße", "PLZ", "Ort", "Land", "Lieferant", "Geliefert am", "Käufer", "Ausgeliefert am", "Preis"] as const;

/** Tabelle aus Leads bauen. Spalten der Kategorie-Felder: in der Reihenfolge der Kategorien und Felder, gleiche Namen nur einmal. */
/** v418: Status mit denselben Wörtern wie in der Oberfläche („Freigegeben“, „Ausgeliefert“, „PrePing abgelehnt“) – bis v417 stand der Wert aus der Datenbank da („Genehmigt“, „Zugewiesen“, „Vorab_abgelehnt“). */
const statusText = (status: string) => (isLeadStatus(status) ? LEAD_STATUS_LABEL[status] : status.replace(/^./, (letter) => letter.toUpperCase()));
export function leadExportTable(leads: ExportLead[], categories: Array<{ id: number; name: string }>, fields: ExportField[]): LeadTable {
  const categoryName = new Map(categories.map((category) => [category.id, category.name]));
  const usedCategories = new Set(leads.map((lead) => lead.categoryId));
  const fieldColumns: string[] = []; const keysByLabel = new Map<string, Map<number, string>>(); const fieldKeys = new Map<number, Set<string>>();
  const hiddenKeys = new Map<number, Set<string>>(); // v398: Felder mit Gesprächs-Schlüssel oder -Namen stehen nie in der Datei
  for (const field of fields) {
    if (!usedCategories.has(field.categoryId)) continue;
    if (isConversationKey(field.fieldKey) || isConversationKey(field.label)) { if (!hiddenKeys.has(field.categoryId)) hiddenKeys.set(field.categoryId, new Set()); hiddenKeys.get(field.categoryId)!.add(field.fieldKey); continue; }
    const label = field.label.trim() || field.fieldKey; if (!keysByLabel.has(label)) { keysByLabel.set(label, new Map()); fieldColumns.push(label); }
    keysByLabel.get(label)!.set(field.categoryId, field.fieldKey);
    if (!fieldKeys.has(field.categoryId)) fieldKeys.set(field.categoryId, new Set()); fieldKeys.get(field.categoryId)!.add(field.fieldKey);
  }
  const base = new Set<string>(BASE_EXPORT_COLUMNS); const taken = new Set<string>([...BASE_EXPORT_COLUMNS, ...fieldColumns]);
  // weitere Zusatzfelder (ohne eigene Definition) – nur, wenn sie bei mindestens einem Lead gefüllt sind
  const extraColumns: string[] = []; const extraByLead = leads.map((lead) => { const hidden = hiddenKeys.get(lead.categoryId); const extras = extraMetaFields(lead.metadata, fieldKeys.get(lead.categoryId) ?? []).filter((extra) => !hidden?.has(extra.key) && !isConversationKey(extra.key) && !isConversationValue(extra.value)); for (const extra of extras) if (!taken.has(extra.label)) { taken.add(extra.label); extraColumns.push(extra.label); } return new Map(extras.map((extra) => [extra.label, extra.value])); });
  const columns = [...BASE_EXPORT_COLUMNS, ...fieldColumns.map((label) => (base.has(label) ? `${label} (Feld)` : label)), ...extraColumns];
  const rows = leads.map((lead, index) => {
    const meta = lead.metadata && typeof lead.metadata === "object" && !Array.isArray(lead.metadata) ? lead.metadata as Record<string, unknown> : {};
    const price = Number(lead.cost ?? 0);
    return [
      lead.publicId, categoryName.get(lead.categoryId) ?? `Kategorie #${lead.categoryId}`, statusText(lead.status), text(lead.firstName), text(lead.lastName), text(lead.email), text(lead.phone), text(meta.street), text(lead.postcode), text(lead.city), text(lead.country), text(lead.supplierName), stamp(lead.createdAt), text(lead.buyerName), stamp(lead.deliveredAt ?? null), Number.isFinite(price) ? price.toFixed(2).replace(".", ",") : "",
      ...fieldColumns.map((label) => { const key = keysByLabel.get(label)?.get(lead.categoryId); return key && !isConversationValue(meta[key]) ? text(meta[key]) : ""; }), // ein Aufnahme-Link bleibt leer, egal wie das Feld heißt
      ...extraColumns.map((label) => extraByLead[index].get(label) ?? ""),
    ];
  });
  return { columns, rows };
}
