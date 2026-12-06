/**
 * v445 – Lieferanten-Filter im Dashboard (Wunsch vom 06.12.: „Bau hier noch einen Lieferanten-Filter ein“ – in der Leiste mit Zeitraum, Sparten
 * und Kunden).
 *
 * Ein Lieferant ist ein Lieferanten-Profil (z. B. ein Callcenter oder ein Datenpartner mit eigenem Zugang) oder – bei Leads ohne Profil – die
 * Quelle, wie sie am Lead steht: z. B. „Haustür: …“, eine Rohdaten-Liste ohne Lieferant oder ältere Leads aus Gesprächen mit „OnDialer“ (seit v365
 * hat der Dialer ein eigenes Profil). Leads ohne beides stehen unter
 * „Ohne Lieferant“. Schlüssel: Profil „id:12“, sonst „name:ondialer“ (Name ohne Groß-/Kleinschreibung), ohne beides „name:“.
 *
 * Die Wahl: `null` oder leer = alle Lieferanten. Sonst die Schlüssel der gewählten Lieferanten. Es zählt der Lieferant des Leads – für jede Zahl
 * des Dashboards (Leads, Auslieferungen, Umsatz, Reklamationen, Karte, Plattformen). Rein rechnend: Server und Vorschau geben dieselben Zeilen hinein.
 */
export type SupplierKind = "profil" | "quelle";
export type SupplierChoice = { key: string; kind: SupplierKind; name: string; /** Profil steht auf „inaktiv“ */ inactive?: boolean };
export type SupplierRow = { supplierId?: number | null; supplierName?: string | null };
export type SupplierMatcher = (row: SupplierRow) => boolean;

/** So heißt die Zeile für Leads ohne Profil und ohne Namen einer Quelle */
export const NO_SUPPLIER = "Ohne Lieferant";
/** Name einer Quelle als Schlüssel: ohne Leerzeichen am Rand, ohne Groß-/Kleinschreibung (so vergleicht auch die Datenbank) */
export const supplierNameKey = (name: string | null | undefined) => (name ?? "").trim().toLowerCase();
const validId = (id: number | null | undefined): id is number => typeof id === "number" && Number.isInteger(id) && id > 0;
/** Schlüssel des Lieferanten eines Leads: mit Profil „id:…“, sonst der Name der Quelle */
export const supplierKeyOf = (row: SupplierRow): string => validId(row.supplierId) ? `id:${row.supplierId}` : `name:${supplierNameKey(row.supplierName)}`;

/** Die Wahl zerlegt: Nummern der Profile und Namen der Quellen („“ = ohne Lieferant). `null` = keine Einschränkung. */
export function parseSupplierPick(picked: readonly string[] | null | undefined): { ids: number[]; names: string[] } | null {
  if (!picked || !picked.length) return null;
  const ids = new Set<number>(); const names = new Set<string>();
  for (const key of picked) {
    if (typeof key !== "string") continue;
    if (key.startsWith("id:")) { const id = Number(key.slice(3)); if (validId(id)) ids.add(id); }
    else if (key.startsWith("name:")) names.add(supplierNameKey(key.slice(5)));
  }
  return { ids: Array.from(ids), names: Array.from(names) };
}

/** Prüfer für Zeilen mit Lieferant des Leads – `null` ohne Filter. Wie die Bedingung am Server: Profil über die Nummer, sonst über den Namen. */
export function supplierMatcher(picked: readonly string[] | null | undefined): SupplierMatcher | null {
  const scope = parseSupplierPick(picked); if (!scope) return null;
  const ids = new Set(scope.ids); const names = new Set(scope.names);
  return (row) => validId(row.supplierId) ? ids.has(row.supplierId) : names.has(supplierNameKey(row.supplierName));
}

/**
 * Die Lieferanten für die Auswahl: zuerst die Profile, dann die Quellen ohne Profil (je nach Namen), „Ohne Lieferant“ zuletzt.
 * Eine Quelle steht nur da, wenn es Leads mit ihr gibt; Profile stehen immer da (auch ohne Leads, inaktive mit Hinweis).
 */
export function supplierChoices(input: { profiles: Array<{ id: number; name: string | null; status?: string | null }>; sources: Array<{ name: string | null; leads?: number | null }> }): SupplierChoice[] {
  const byName = (a: SupplierChoice, b: SupplierChoice) => a.name.localeCompare(b.name, "de", { sensitivity: "base" });
  const profiles: SupplierChoice[] = input.profiles.filter((row) => validId(row.id)).map((row) => ({ key: `id:${row.id}`, kind: "profil" as const, name: (row.name ?? "").trim() || `Lieferant ${row.id}`, ...(row.status === "inaktiv" ? { inactive: true } : {}) })).sort(byName);
  const seen = new Map<string, SupplierChoice>();
  for (const row of input.sources) {
    if (row.leads !== undefined && row.leads !== null && Number(row.leads) <= 0) continue;
    const key = supplierNameKey(row.name); if (seen.has(key)) continue;
    seen.set(key, { key: `name:${key}`, kind: "quelle", name: (row.name ?? "").trim() || NO_SUPPLIER });
  }
  const sources = Array.from(seen.values()); const none = sources.filter((row) => row.key === "name:"); const named = sources.filter((row) => row.key !== "name:").sort(byName);
  return [...profiles, ...named, ...none];
}

/** Gemerkte Wahl gegen die Liste prüfen: Unbekanntes fällt weg; nichts übrig oder alle gewählt = alle Lieferanten (`null`). Ohne Liste (lädt noch) bleibt die Wahl. */
export function normalizeSupplierPick(picked: readonly string[] | null | undefined, choices: readonly SupplierChoice[] | null): string[] | null {
  const clean = Array.from(new Set((picked ?? []).filter((key): key is string => typeof key === "string" && (key.startsWith("id:") || key.startsWith("name:")) && key.length <= 220)));
  if (!clean.length) return null; if (!choices) return clean;
  const known = new Set(choices.map((choice) => choice.key)); const kept = clean.filter((key) => known.has(key));
  return !kept.length || kept.length >= choices.length ? null : kept;
}

/** In Worten: „Alle Lieferanten“, ein oder zwei Namen, sonst „3 Lieferanten“ */
export function supplierPickLabel(picked: readonly string[] | null | undefined, choices: readonly SupplierChoice[]): string {
  if (!picked || !picked.length) return "Alle Lieferanten";
  const names = picked.map((key) => choices.find((choice) => choice.key === key)?.name ?? (key === "name:" ? NO_SUPPLIER : key.startsWith("name:") ? key.slice(5) : "Lieferant"));
  return names.length <= 2 ? names.join(", ") : `${names.length} Lieferanten`;
}

/** v445: nur Zeilen dieser Leads (Übergaben und Rückmeldungen der Plattformen) – ohne Filter alles; Zeilen ohne Lead fallen mit Filter weg */
export function onlyLeads<T extends { leadId: number | null }>(rows: T[], leadIds: ReadonlySet<number> | null | undefined): T[] {
  return leadIds ? rows.filter((row) => row.leadId !== null && leadIds.has(row.leadId)) : rows;
}
