/**
 * v464 – Wunsch vom 09.12.: „Ich will, dass man die Leads bei den Gesprächen in der Maske verbessern kann – die Infos, die wir haben, wie die
 * E-Mail-Adresse, sollen manuell verbessert werden, bevor wir sie raussenden. Direkt bearbeiten, ohne viel Scrollen – unter Prüffragen und
 * Kriterien, offen.“
 *
 * Gemeinsame Regeln für Server und Vorschau: welche Felder es gibt, wie sie aus Lead bzw. Kontakt gelesen werden, was gültig ist und was sich
 * geändert hat. Gespeichert wird beim Lead – gibt es noch keinen, beim Kontakt aus dem Dialer (daraus wird bei der Freigabe der Lead).
 */
export type LeadDataField = { key: string; label: string; kind: "core" | "field"; type: "text" | "email" | "tel" | "select"; options?: string[]; value: string; required?: boolean; /** v483: Kontaktdaten für die Qualitätskontrolle verborgen – der Wert ist „verborgen“, ändern geht nicht */ hidden?: boolean };

/** Die Angaben, die jeder Lead hat – in dieser Reihenfolge. Schlüssel = Spalte bzw. (Anrede, Straße) Feld im Lead. */
export const CORE_LEAD_FIELDS: Array<Omit<LeadDataField, "value" | "kind">> = [
  { key: "salutation", label: "Anrede", type: "select", options: ["Herr", "Frau"] },
  { key: "firstName", label: "Vorname", type: "text" },
  { key: "lastName", label: "Nachname", type: "text" },
  { key: "email", label: "E-Mail", type: "email" },
  { key: "phone", label: "Telefon", type: "tel" },
  { key: "street", label: "Straße und Hausnummer", type: "text" },
  { key: "postcode", label: "PLZ", type: "text" },
  { key: "city", label: "Ort", type: "text" },
];
export const CORE_KEYS = CORE_LEAD_FIELDS.map((field) => field.key);
/** Felder einer Kategorie, die schon oben als feste Angabe stehen – nicht doppelt zeigen. */
const CORE_LIKE = /^(anrede|salutation|vorname|first_?name|nachname|last_?name|e-?mail|telefon|phone|mobil|handy|strasse|straße|street|plz|postcode|zip|ort|city|stadt|name)$/i;
export const isCoreLike = (key: string) => CORE_LIKE.test(key.trim());

const text = (value: unknown) => (value === null || value === undefined ? "" : typeof value === "object" ? "" : String(value)).trim();
const salutationOf = (meta: Record<string, unknown>) => { for (const raw of [meta.salutation, meta.anrede, meta.Anrede]) { const value = text(raw).toLowerCase(); if (/^(herr|mr\.?|male|m)$/.test(value)) return "Herr"; if (/^(frau|mrs\.?|ms\.?|female|w|f)$/.test(value)) return "Frau"; } return ""; };

/** Die Felder zum Bearbeiten: feste Angaben und die Felder der Kategorie (ohne Gesprächsdaten, die nie rausgehen). */
export function leadDataFields(source: { firstName?: string | null; lastName?: string | null; email?: string | null; phone?: string | null; postcode?: string | null; city?: string | null; extra: Record<string, unknown> }, categoryFields: Array<{ fieldKey: string; label: string; fieldType?: string | null; options?: unknown; visible?: boolean | null; required?: boolean | null }>, hiddenKeys: string[] = []): LeadDataField[] {
  const extra = source.extra ?? {};
  const core: LeadDataField[] = CORE_LEAD_FIELDS.map((field) => ({ ...field, kind: "core", value: field.key === "salutation" ? salutationOf(extra) : field.key === "street" ? text(extra.street ?? extra.strasse ?? extra["straße"]) : text((source as Record<string, unknown>)[field.key]) }));
  const hidden = new Set(hiddenKeys.map((key) => key.toLowerCase()));
  const own: LeadDataField[] = categoryFields
    .filter((field) => field.visible !== false && field.fieldKey && !isCoreLike(field.fieldKey) && !hidden.has(field.fieldKey.toLowerCase()))
    .map((field) => {
      const options = Array.isArray(field.options) ? (field.options as unknown[]).map((item) => (typeof item === "object" && item ? text((item as Record<string, unknown>).label ?? (item as Record<string, unknown>).value) : text(item))).filter(Boolean) : [];
      return { key: field.fieldKey, label: field.label || field.fieldKey, kind: "field" as const, type: options.length ? "select" as const : "text" as const, ...(options.length ? { options } : {}), value: text(extra[field.fieldKey]), ...(field.required ? { required: true } : {}) };
    });
  return [...core, ...own];
}

/** Prüft die Eingaben – null = in Ordnung, sonst der Satz für die Meldung. Leere Felder sind erlaubt (dann fehlt die Angabe eben). */
export function checkLeadData(values: Record<string, string>): string | null {
  const email = (values.email ?? "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return "Die E-Mail-Adresse sieht nicht richtig aus – bitte prüfen (z. B. name@beispiel.de).";
  const phone = (values.phone ?? "").trim();
  if (phone && (phone.replace(/\D/g, "").length < 6 || /[^\d\s+()/.-]/.test(phone))) return "Die Telefonnummer sieht nicht richtig aus – nur Ziffern, Leerzeichen, „+“, „/“ und „-“.";
  const postcode = (values.postcode ?? "").trim();
  if (postcode && !/^\d{4,5}$/.test(postcode)) return "Die PLZ hat 4 oder 5 Ziffern.";
  if (values.salutation && !["Herr", "Frau"].includes(values.salutation)) return "Anrede: bitte „Herr“ oder „Frau“ wählen.";
  return null;
}

/**
 * v470 (Wunsch vom 09.12.: „Bau direkt eine Meldung mit ein, wenn z. B. die E-Mail-Adresse oder eine wichtige Info fehlt – außer Anrede“):
 * Wichtige Angaben, die fehlen – alle festen Angaben außer der Anrede (Vorname, Nachname, E-Mail, Telefon, Straße und Hausnummer, PLZ, Ort),
 * dazu die Pflichtfelder der Lead-Kategorie. `values`: was gerade in der Maske steht (auch noch nicht Gespeichertes) – so verschwindet die
 * Meldung, sobald die Angabe eingetragen ist. Nur Leerzeichen zählt als leer.
 */
export const isImportantLeadField = (field: Pick<LeadDataField, "key" | "kind" | "required">): boolean => field.kind === "core" ? field.key !== "salutation" : Boolean(field.required);
export function missingLeadData(fields: readonly LeadDataField[], values?: Record<string, string> | null): LeadDataField[] {
  return fields.filter((field) => isImportantLeadField(field) && !((values && field.key in values ? values[field.key] : field.value) ?? "").trim());
}
/** Die Meldung in einem Satz: „Es fehlt: E-Mail.“ bzw. „Es fehlen: E-Mail, PLZ und Ort.“ – null, wenn nichts fehlt. */
export function missingLeadDataText(missing: ReadonlyArray<Pick<LeadDataField, "label">>): string | null {
  if (!missing.length) return null;
  const names = missing.map((field) => field.label);
  return missing.length === 1 ? `Es fehlt: ${names[0]}.` : `Es fehlen: ${names.slice(0, -1).join(", ")} und ${names[names.length - 1]}.`;
}

/** Was sich geändert hat – mit den Namen der Felder (für Lead-Log und Meldung). */
export function changedFields(fields: LeadDataField[], values: Record<string, string>): LeadDataField[] {
  return fields.filter((field) => field.key in values && (values[field.key] ?? "").trim() !== field.value.trim());
}

/** Die Änderung als Werte für die Datenbank: Spalten und Zusatzfelder (Anrede und Straße stehen bei den Zusatzfeldern). */
export function leadDataPatch(changed: LeadDataField[], values: Record<string, string>) {
  const columns: Record<string, string | null> = {}; const extra: Record<string, string | null> = {};
  for (const field of changed) {
    const value = (values[field.key] ?? "").trim() || null;
    if (field.key === "salutation") { extra.salutation = value; extra.anrede = value; }
    else if (field.key === "street") { extra.street = value; extra.strasse = value; }
    else if (field.kind === "core") columns[field.key] = field.key === "email" && value ? value.toLowerCase() : value;
    else extra[field.key] = value;
  }
  return { columns, extra };
}
