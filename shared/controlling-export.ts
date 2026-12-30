/**
 * v571 – Listen zum Herunterladen unter „API Controlling“.
 * Wünsche vom 28.12.: 16:54 „ich will die fehlgeschlagenen als Leads sehen und die Möglichkeit haben, diese als Liste runterzuladen“ – 16:59 „auch bei API
 * Controlling als Liste, downloadbar … bei API Controlling will ich generell jeden Lead auch als Liste runterladen können, Excel oder CSV“.
 *
 * Eine Tabelle je Bereich: vorn die Angaben des Kunden wie bei „Leads exportieren“ (shared/lead-export.ts – ohne Gesprächsdaten), dahinter die Spalten des
 * Bereichs (Grund, seit wann, Kampagne …). Agent, Aufnahme, Abschrift, Bewertung und Opt-in stehen nie darin – auch nicht, wenn sie in einem Zusatzfeld stecken.
 * Eine Rechnung für Server und Vorschau.
 */
import { leadExportTable, type ExportField, type ExportLead, type LeadTable } from "./lead-export";
import { isOptInKey, isOptInValue } from "./lead-fields";

export const CONTROLLING_EXPORT_AREAS = ["nicht_ausgeliefert", "kontingent", "gespraeche", /* v576 */ "tracking"] as const;
export type ControllingExportArea = (typeof CONTROLLING_EXPORT_AREAS)[number];
/** Name der Datei und des Blatts */
export const CONTROLLING_EXPORT_NAME: Record<ControllingExportArea, string> = { nicht_ausgeliefert: "Nicht ausgeliefert", kontingent: "Nachlieferung - wartet noch" /* v581 */, gespraeche: "Fehlgeschlagene Gespräche", tracking: "Nachlieferung - nachgeliefert" /* v581, bis v580 „Tracking“ */ };
/** die Spalten des Bereichs – hinter den Angaben des Kunden */
export const CONTROLLING_EXTRA_COLUMNS: Record<ControllingExportArea, readonly string[]> = {
  nicht_ausgeliefert: ["Warum nicht raus", "Grund", "Was hilft", "Freigegeben am"],
  kontingent: ["Wartet auf", "Wartet seit", "Geht raus"],
  gespraeche: ["Gespräch am", "Kampagne", "Grund"],
  /** v576: wann raus, an wen, welche Art, wie, seit wann gewartet und wie lange */
  tracking: ["Ausgeliefert am", "An", "Art", "Wie", "Gewartet seit", "Wartezeit"],
};
/** höchstens so viele Zeilen in einer Datei */
export const CONTROLLING_EXPORT_LIMIT = 5000;
/** Status in der Datei für ein Gespräch, zu dem es (noch) keinen Lead gibt */
export const NO_LEAD_STATUS = "ohne Lead";

/** eine Zeile: der Lead – oder bei einem Gespräch ohne Lead nur Telefon und Kategorie – und die Werte der Bereichs-Spalten (in ihrer Reihenfolge) */
export type ControllingExportItem = { lead: ExportLead | null; phone?: string | null; categoryId?: number | null; extra: readonly string[] };

const metaOf = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
/** Opt-in-Angaben (Zeitpunkt, Text, Nachweis, Link …) kommen nie in die Datei – wie beim Download unter „API-Fehler“ (shared/api-error-export.ts) */
export const withoutOptIn = <T extends ExportLead>(lead: T): T => ({ ...lead, metadata: Object.fromEntries(Object.entries(metaOf(lead.metadata)).filter(([key, value]) => !isOptInKey(key) && !isOptInValue(value))) });
/** Datum und Uhrzeit wie in den anderen Dateien („28.12.2026 14:05“, deutsche Zeit) */
export const exportStamp = (value: Date | string | null | undefined): string => { if (!value) return ""; const date = new Date(value); return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", ""); };

/** Die Tabelle eines Bereichs – Zeilen in der Reihenfolge der Liste; ein Lead, der zweimal vorkommt (zwei Gespräche), steht zweimal da. */
export function controllingExportTable(area: ControllingExportArea, items: readonly ControllingExportItem[], categories: ReadonlyArray<{ id: number; name: string }>, fields: readonly ExportField[]): LeadTable {
  const shown = items.slice(0, CONTROLLING_EXPORT_LIMIT); const extraColumns = CONTROLLING_EXTRA_COLUMNS[area];
  const withLead = shown.filter((item) => item.lead).map((item) => withoutOptIn(item.lead!));
  const base = leadExportTable(withLead, [...categories], [...fields]);
  // ohne Lead: dieselben Spalten wie die Leads (eigene Felder der Kategorien eingeschlossen) – nur Kategorie, Status und Telefon gefüllt
  const columns = base.columns;
  const categoryName = new Map(categories.map((category) => [category.id, category.name]));
  const at = (name: string) => columns.indexOf(name);
  let next = 0;
  const rows = shown.map((item) => {
    const extra = extraColumns.map((_, index) => item.extra[index] ?? "");
    if (item.lead) { const row = base.rows[next] ?? []; next += 1; return [...row, ...extra]; }
    const row = columns.map(() => "");
    if (at("Kategorie") >= 0 && item.categoryId) row[at("Kategorie")] = categoryName.get(item.categoryId) ?? "";
    if (at("Status") >= 0) row[at("Status")] = NO_LEAD_STATUS; if (at("Telefon") >= 0) row[at("Telefon")] = (item.phone ?? "").trim();
    return [...row, ...extra];
  });
  return { columns: [...columns, ...extraColumns], rows };
}

/** v571: ein fehlgeschlagenes Gespräch als Lead – die Liste „Als Leads“ unter „Fehlgeschlagene Gespräche“ (nur Kunde, Kampagne, Zeit und Grund) */
export type FailedCallLead = { callId: number; at: string | null; campaign: string | null; reason: string; lead: { publicId: string; name: string } | null; phone: string; categoryName: string };
export type FailedCallLeads = { total: number; rows: FailedCallLead[] };
/** so viele stehen in der Liste – die Datei hat alle (bis CONTROLLING_EXPORT_LIMIT) */
export const FAILED_LEADS_SHOWN = 200;
