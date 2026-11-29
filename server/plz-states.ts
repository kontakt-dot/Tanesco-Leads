/**
 * PLZ → Bundesland-Kürzel (BY, HE …) aus den PLZ-Daten (shared/data/plz-geo.json, 8.294 deutsche PLZ) – einmal geladen und behalten.
 * Für den Filter „Bundesland“ auf der Leads-Seite (v397): genau je PLZ statt grob über die ersten zwei Ziffern.
 */
let cache: Map<string, string> | null = null;
export async function plzStateCodes(): Promise<Map<string, string>> {
  if (cache) return cache;
  const module = await import("../shared/data/plz-geo.json");
  const file = ((module as unknown as { default?: { plz: Record<string, [string, number, number, string]> } }).default ?? module) as unknown as { plz: Record<string, [string, number, number, string]> };
  cache = new Map(Object.entries(file.plz).map(([plz, entry]) => [plz, entry[3]]));
  return cache;
}
