/** Thema aus dem Transkript ohne KI: Stichwörter → Kategoriename (Mehrfachnennung → „A & B“). */
const TOPIC_KEYWORDS: Array<{ name: string; pattern: RegExp }> = [
  { name: "Photovoltaik", pattern: /photovoltaik|pv-?anlage|solaranlage|solarstrom|solarmodul|balkonkraftwerk|\bpv\b/i },
  { name: "Wärmepumpe", pattern: /wärmepumpe|waermepumpe|luft-?wasser|erdwärme/i },
  { name: "Stromspeicher", pattern: /stromspeicher|batteriespeicher|speicher für den strom/i },
  { name: "Klimaanlage", pattern: /klimaanlage|klimagerät|split-?klima/i },
  { name: "Alarmanlage", pattern: /alarmanlage|einbruchschutz|einbruchmeldeanlage/i },
  { name: "Treppenlift", pattern: /treppenlift|sitzlift|plattformlift/i },
  { name: "Elektrorollstuhl", pattern: /elektrorollstuhl|e-?rollstuhl/i },
  { name: "Hausnotruf", pattern: /hausnotruf|notrufknopf|notrufsystem/i },
  { name: "Pflegebox", pattern: /pflegebox|pflegehilfsmittel/i },
  { name: "Badsanierung", pattern: /badsanierung|bad sanier|badumbau|barrierefreies bad/i },
  { name: "Dachsanierung", pattern: /dachsanierung|dach sanier|neues dach|dachdecker/i },
  { name: "Fenster", pattern: /\bfenster\b|fenstertausch|neue fenster/i },
  { name: "Wintergarten", pattern: /wintergarten/i },
  { name: "Wallbox", pattern: /wallbox|ladestation|ladesäule/i },
  { name: "Heizung", pattern: /heizungstausch|neue heizung|gasheizung|ölheizung|pelletheizung/i },
  { name: "Versicherung", pattern: /krankenversicherung|\bbkv\b|versicherung/i },
];
export function detectTopic(transcript: string): string | null {
  const hits = TOPIC_KEYWORDS.filter((entry) => entry.pattern.test(transcript)).map((entry) => entry.name);
  const main = hits.filter((name) => name !== "Heizung" || !hits.includes("Wärmepumpe")).slice(0, 2); // Heizung nur, wenn keine Wärmepumpe
  return main.length ? main.join(" & ") : null;
}

/**
 * v580 (Bild vom 30.12., 12:38: ein Lead mit der Kategorie „unklar“ – „wieso kommt der hier als unklar rein … löse das Problem … ich will keine Leads, die unklar
 * sind“): Die KI soll das Thema leer lassen, wenn sie es nicht erkennt – manchmal schreibt sie aber „unklar“, „unbekannt“ o. Ä. Daraus wurde eine neue
 * Lead-Kategorie „unklar“, für die es keine Auslieferung gibt. Solche Angaben gelten jetzt als „kein Thema“: Es entsteht keine Kategorie daraus, die
 * Software nimmt die Stichwörter im Gespräch (detectTopic).
 */
const UNCLEAR_TOPIC = /^(?:unklar\w*|unbekannt\w*|unclear|unknown|ungeklärt|offen|keine?|keins|nichts|null|none|n\s*\/?\s*a|na|k\s*\.?\s*a\.?|-+|\?+|sonstige[sr]?|andere[sr]?|allgemein|diverses?|verschiedenes|kein(?:e)? (?:angabe|angaben|thema|produkt|ahnung)|nicht (?:erkennbar|erkannt|klar|bekannt|ersichtlich|eindeutig|bestimmbar|genannt))$/i;
export function isUnclearTopic(topic: string | null | undefined): boolean {
  const text = String(topic ?? "").replace(/[„“"'()[\].:,;!]+/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return true;
  return UNCLEAR_TOPIC.test(text) || /^(?:unklar|unbekannt|nicht erkennbar|nicht klar)\b/i.test(text);
}
/** Das Thema laut KI – ohne Platzhalter wie „unklar“ (dann null). */
export const clearTopic = (topic: string | null | undefined): string | null => (isUnclearTopic(topic) ? null : String(topic).trim());
