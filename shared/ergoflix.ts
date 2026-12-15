/**
 * v515 (Wunsch vom 15.12., 13:29: „kannst du alles bauen ohne dass ich was machen muss?“): ergoflix anbinden – Elektrorollstühle und Rollatoren.
 * Grundlage: die Webhook-Beschreibung von ergoflix und ihre Mails (Feldnamen wie im Beispiel von Leadfy, Formate genau so, fehlende Angaben leer,
 * Preis je Lead mitsenden, höchstens 3 Versuche im Abstand von 5 Minuten). Hier stehen nur Feldnamen und Formate – keine Adresse, kein Schlüssel, keine Leads.
 * Die Adresse von ergoflix (bei Make) ist vertraulich: Der Nutzer trägt sie selbst im Fenster „ergoflix einrichten“ ein.
 */
import type { ValueMapping } from "../server/outbound-templates";

export type ErgoflixProduct = "elektrorollstuhl" | "rollator";
export type ErgoflixFieldType = "text" | "zahl" | "auswahl" | "ja_nein" | "datum" | "notiz";
export type ErgoflixField = { label: string; fieldKey: string; fieldType: ErgoflixFieldType; options: string[]; required: boolean; description: string };

/** Die Felder, die ergoflix je Lead will – für beide Sparten gleich (welche Sparte, sagt „wheelchair_type“). */
export const ERGOFLIX_FIELDS: ErgoflixField[] = [
  { label: "Körpergröße (cm)", fieldKey: "groesse", fieldType: "zahl", options: [], required: false, description: "Körpergröße in cm, nur die Zahl (z. B. 175)." },
  { label: "Gewicht (kg)", fieldKey: "gewicht_kg", fieldType: "zahl", options: [], required: false, description: "Gewicht in kg, nur die Zahl ohne Komma (z. B. 80)." },
  { label: "Geburtsdatum", fieldKey: "geburtsdatum", fieldType: "datum", options: [], required: false, description: "Geburtsdatum als TT.MM.JJJJ." },
  { label: "Pflegegrad", fieldKey: "pflegegrad", fieldType: "auswahl", options: ["kein", "1", "2", "3", "4", "5", "beantragt"], required: false, description: "kein, 1 bis 5 oder beantragt." },
  { label: "Rezept von der Krankenkasse", fieldKey: "rezept_krankenkasse", fieldType: "ja_nein", options: ["Ja", "Nein"], required: false, description: "Liegt ein Rezept vor? Ja oder Nein." },
  { label: "Probefahrt gewünscht", fieldKey: "probefahrt_gewuenscht", fieldType: "ja_nein", options: ["Ja", "Nein"], required: false, description: "Möchte der Kunde eine Probefahrt? Ja oder Nein." },
  { label: "Modelle/Schulung", fieldKey: "modelle_schulung", fieldType: "ja_nein", options: ["Ja", "Nein"], required: false, description: "Ja oder Nein (wie im Formular)." },
  { label: "Versicherung", fieldKey: "versicherung", fieldType: "auswahl", options: ["gesetzlich", "privat"], required: false, description: "gesetzlich oder privat." },
  { label: "Krankenkasse", fieldKey: "krankenkasse", fieldType: "text", options: [], required: false, description: "Name der Krankenkasse." },
];

/** Die beiden Lead-Kategorien – Name, Kürzel, Wert für „wheelchair_type“ bei ergoflix. */
export const ERGOFLIX_CATEGORIES: Array<{ product: ErgoflixProduct; name: string; shortcode: string; wheelchairType: string; offerDescription: string }> = [
  { product: "elektrorollstuhl", name: "Elektrorollstühle", shortcode: "EROLL", wheelchairType: "Elektrorollstuhl", offerDescription: "Anfragen für Elektrorollstühle – Beratung und Probefahrt beim Fachhändler." },
  { product: "rollator", name: "Rollatoren", shortcode: "ROLLA", wheelchairType: "Rollator", offerDescription: "Anfragen für Rollatoren – Beratung und Probefahrt beim Fachhändler." },
];

/** Erkennt eine bestehende Kategorie am Namen („Elektrorollstuhl“, „E-Rollstühle“, „Rollator“) – so legt „ergoflix einrichten“ nichts doppelt an. */
export function ergoflixProductOf(name: string | null | undefined): ErgoflixProduct | null {
  const value = (name ?? "").toLowerCase().replace(/[\s-]+/g, "");
  if (/rollator/.test(value)) return "rollator";
  if (/(elektro|^e)rollst(u|ü)hl/.test(value) || /elektrorollst/.test(value) || /^erollst/.test(value)) return "elektrorollstuhl";
  return null;
}

/**
 * Inhalt, den die Software je Lead an ergoflix schickt – Feldnamen wie im Beispiel von ergoflix. Formate über Regeln hinter den Platzhaltern
 * (shared/template-format): Größe in cm, Gewicht als ganze Zahl, Datum TT.MM.JJJJ, Ja/Nein. Fehlt eine Angabe, geht das Feld leer raus ("").
 * Der Preis je Lead geht als „price“ mit (Wunsch von ergoflix: „wenn ihr noch den Preis pro Lead mitsenden könntet“).
 * Gesprächsdaten, Aufnahme, Agent und Einwilligung gehen nie mit – auch nicht über Platzhalter.
 */
export function ergoflixTemplate(product: ErgoflixProduct, options: { exclusive?: boolean } = {}) {
  const wheelchairType = ERGOFLIX_CATEGORIES.find((item) => item.product === product)?.wheelchairType ?? "";
  return [
    "{",
    '  "lead_number": "{{lead_number}}",',
    '  "lead_id": {{lead_number}},',
    '  "salutation": "{{salutation}}",',
    '  "first_name": "{{first_name}}",',
    '  "last_name": "{{last_name}}",',
    '  "phone": "{{phone_e164}}",',
    '  "email": "{{email}}",',
    '  "street": "{{street}}",',
    '  "zip_code": "{{postal_code}}",',
    '  "city": "{{city}}",',
    `  "exclusive": "${options.exclusive === false ? "false" : "true"}",`,
    '  "price": "{{unit_price}}",',
    '  "cancel_link": "{{cancel_link}}",',
    `  "wheelchair_type": "${wheelchairType}",`,
    '  "groesse": "{{custom_data.groesse|cm}}",',
    '  "gewicht_kg": "{{custom_data.gewicht_kg|zahl}}",',
    '  "rezept_krankenkasse": "{{custom_data.rezept_krankenkasse|janein}}",',
    '  "pflegegrad": "{{custom_data.pflegegrad}}",',
    '  "geburtsdatum": "{{custom_data.geburtsdatum|datum}}",',
    '  "probefahrt_gewuenscht": "{{custom_data.probefahrt_gewuenscht|janein}}",',
    '  "modelle_schulung": "{{custom_data.modelle_schulung|janein}}",',
    '  "versicherung": "{{custom_data.versicherung}}",',
    '  "krankenkasse": "{{custom_data.krankenkasse}}"',
    "}",
  ].join("\n");
}

/** Ist das die Vorlage für ergoflix? (am Feld „wheelchair_type“ und „cancel_link“ erkannt) */
export const isErgoflixTemplate = (template: string | null | undefined) => Boolean(template && /"wheelchair_type"\s*:/.test(template) && /"cancel_link"\s*:/.test(template));

/** Werte-Ersetzungen: wie Kunden oder Formulare antworten → wie ergoflix es will („Pflegegrad 3“ → „3“, „Privat versichert“ → „privat“). */
export const ERGOFLIX_VALUE_MAPPINGS: ValueMapping[] = [
  ...["1", "2", "3", "4", "5"].map((grade) => ({ field: "pflegegrad", ourValue: `Pflegegrad ${grade}`, customerCode: grade })),
  { field: "pflegegrad", ourValue: "Kein Pflegegrad", customerCode: "kein" },
  { field: "pflegegrad", ourValue: "Keiner", customerCode: "kein" },
  { field: "pflegegrad", ourValue: "Kein", customerCode: "kein" },
  { field: "pflegegrad", ourValue: "Beantragt", customerCode: "beantragt" },
  { field: "pflegegrad", ourValue: "In Beantragung", customerCode: "beantragt" },
  { field: "versicherung", ourValue: "Gesetzlich", customerCode: "gesetzlich" },
  { field: "versicherung", ourValue: "Gesetzlich versichert", customerCode: "gesetzlich" },
  { field: "versicherung", ourValue: "Privat", customerCode: "privat" },
  { field: "versicherung", ourValue: "Privat versichert", customerCode: "privat" },
];

/** Name des Käufers, wie ihn „ergoflix einrichten“ anlegt (Firma laut Mail). */
export const ERGOFLIX_COMPANY = "ergoflix Group GmbH";
