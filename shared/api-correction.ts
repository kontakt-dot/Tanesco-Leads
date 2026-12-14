/**
 * v505 – Wunsch vom 14.12., 11:11 („ich will, dass die Korrektur direkt dabei steht“): Auf „API-Fehler“ steht bei jedem Lead gleich, was zu
 * ändern ist – welche Angabe, von welchem Wert auf welchen und warum. Bis v504 stand dort nur der Grund der Absage; was genau falsch war, musste man
 * aus den Angaben selbst herauslesen (so am 14.12. bei acht Absagen von Aroundhome: „Neubau: Ja“ trotz Gasheizung, künftige Heizung „Holz/Pellets“
 * bei einem Wärmepumpen-Lead, Eigentümer „Nein“, vertippter Anbieter der E-Mail-Adresse).
 *
 * Nur Vorschläge – die Software ändert nichts von selbst:
 *  - „setzen“: Es gibt einen Wert zum Übernehmen (auf der Seite „Korrektur übernehmen“ trägt ihn ins Formular ein, gespeichert wird erst von Hand).
 *  - „pruefen“: Das muss ein Mensch klären, zum Beispiel ob der Kunde Eigentümer ist. Dafür gibt es nie einen Wert zum Übernehmen –
 *    eine Antwort wird nicht geändert, nur damit der Lead durchgeht.
 * Dieselbe Rechnung für Server, Vorschau und Download. Die Namen der Angaben sind dieselben, die Aroundhome und WattFox lesen
 * (shared/aroundhome-questions.ts, shared/wattfox.ts) – in derselben Reihenfolge, damit der Vorschlag die Angabe trifft, die wirklich rausgeht.
 */
import { extraFieldText, metaLabel } from "./lead-fields";

export type CorrectionAction = "setzen" | "pruefen";
export type CorrectionHint = {
  /** Name der Angabe am Lead (z. B. „wp_ist_neubau“) – oder „email“ für die E-Mail-Adresse */
  key: string;
  label: string;
  /** heutiger Wert, so wie er dasteht (Wahrheitswerte als „Ja“/„Nein“) */
  from: string;
  /** Vorschlag – `null`, wenn erst geprüft werden muss */
  to: string | null;
  action: CorrectionAction;
  why: string;
};

const NEW_BUILD = ["ist_neubau", "wp_ist_neubau"];
const CURRENT_HEATING = ["aktuelles_heizsystem", "wp_aktuelles_heizsystem", "aktuelle_heizsystem", "wp_aktuelle_heizsystem", "bisherige_heizung", "heizungsart"];
const PLANNED_HEATING = ["geplantes_heizsystem", "wp_geplantes_heizsystem", "zukuenftige_heizung"];
const PUMP = ["bevorzugte_waermepumpe", "wp_bevorzugte_waermepumpe", "art_waermepumpe"];
/** Eigentümer/Entscheider – je Sparte in der Reihenfolge, in der Aroundhome sie liest (die erste Angabe mit Wert geht raus) */
const OWNER_PV = ["entscheider", "pv_entscheider", "pv_ist_eigentuemer", "pv_eigentuemer", "ist_eigentuemer", "eigentuemer", "wp_ist_eigentuemer"];
const OWNER_WP = ["ist_eigentuemer", "wp_ist_eigentuemer", "entscheider", "wp_entscheider", "eigentuemer", "pv_ist_eigentuemer", "pv_eigentuemer"];
/** Gebäudetyp bei der Wärmepumpe – Reihenfolge wie bei Aroundhome (heatingAnswers) */
const BUILDING_WP = ["gebaeudetyp", "wp_gebaeudetyp", "hausart", "pv_hausart"];

const fold = (value: string) => value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
const YES = /^(ja|yes|true|wahr|1)$/i; const NO = /^(nein|no|false|falsch|0)$/i;
type Found = { key: string; value: unknown; text: string };
const isYes = (found: Found) => (typeof found.value === "boolean" ? found.value : YES.test(found.text));
const isNo = (found: Found) => (typeof found.value === "boolean" ? !found.value : NO.test(found.text));

/**
 * Name einer Angabe ohne Schreibweise: klein, ä = ae, nur Buchstaben und Ziffern – „PV_Eigentümer“ = „pv eigentuemer“ = „pv_eigentuemer“.
 * v508: genau so liest auch Aroundhome die Angaben (shared/aroundhome-questions.ts) – bis v507 suchte die Korrektur nur die eine Schreibweise und fand
 * bei OnDialer „PV Eigentümer: Nein“ nicht (14.12., zweite Datei „API-Fehler“: bei allen Photovoltaik-Leads fehlte der Hinweis).
 */
const bare = (value: string) => fold(value).replace(/[^a-z0-9]+/g, "");
/** Die erste Angabe mit Wert aus einer Liste von Namen (Schreibweise egal) */
function first(data: Record<string, unknown>, names: readonly string[]): Found | null {
  const byName = new Map<string, string>(); for (const key of Object.keys(data)) { const name = bare(key); if (!byName.has(name)) byName.set(name, key); }
  for (const name of names) {
    const key = byName.get(bare(name)); if (!key) continue;
    const value = data[key]; if (value === null || value === undefined || typeof value === "object") continue;
    const text = extraFieldText(value).trim(); if (text) return { key, value, text };
  }
  return null;
}
const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1);

/**
 * Korrektur-Vorschläge für einen Lead. `refusal` = die letzte Antwort des Empfängers (wenn es eine gibt), `buyerName` = wer abgelehnt hat,
 * `emailSuggestion` = suggestEmail(E-Mail-Adresse) aus shared/api-errors.ts (wird übergeben, damit sich die Dateien nicht gegenseitig brauchen).
 */
export function correctionHints(input: {
  metadata: unknown; categoryName: string | null | undefined; email?: string | null; emailSuggestion?: string | null;
  refusal?: { status: number | null; body: string | null } | null; buyerName?: string | null;
}): CorrectionHint[] {
  const data = input.metadata && typeof input.metadata === "object" && !Array.isArray(input.metadata) ? input.metadata as Record<string, unknown> : {};
  const category = String(input.categoryName ?? "");
  const heatPump = /w(ä|ae)rmepumpe|\bwp\b/i.test(category); const solar = /photovolt|\bpv\b|solar/i.test(category);
  const label = (key: string) => metaLabel(key);
  const hints: CorrectionHint[] = [];

  // Eigentümer „Nein“: Aroundhome und die meisten Käufer nehmen nur Eigentümer. Nur prüfen – nie einfach auf „Ja“ setzen.
  const owner = first(data, heatPump && !solar ? OWNER_WP : OWNER_PV);
  if (owner && isNo(owner)) {
    const who = /aroundhome/i.test(input.buyerName ?? "") ? "Aroundhome nimmt" : "Die meisten Käufer nehmen";
    hints.push({ key: owner.key, label: label(owner.key), from: owner.text, to: null, action: "pruefen", why: `${who} nur Eigentümer. Gespräch anhören: Gehört das Haus dem Partner oder den Eltern und entscheidet der Kunde mit, auf „Ja“ setzen – sonst abhaken.` });
  }

  // „Neubau: Ja“, obwohl schon eine Heizung im Haus ist – dann geht der Lead als Erstinstallation raus
  const newBuild = first(data, NEW_BUILD); const current = first(data, CURRENT_HEATING);
  if (newBuild && isYes(newBuild) && current && !/erstinstallation|neubau|keine|ohne|noch nicht/.test(fold(current.text))) {
    hints.push({ key: newBuild.key, label: label(newBuild.key), from: newBuild.text, to: "Nein", action: "setzen", why: `Im Haus ist schon eine Heizung („${current.text}“) – ein Neubau hat noch keine. Mit „Ja“ geht der Lead als Neubau raus.` });
  }

  // Wärmepumpen-Lead, aber als künftige Heizung steht etwas anderes – dann passt er zu keinem Wärmepumpen-Betrieb
  const planned = first(data, PLANNED_HEATING);
  if (heatPump && planned && !/waermepumpe|luft|erdwaerme|sole|grundwasser|wasser.?wasser/.test(fold(planned.text))) {
    const pump = first(data, PUMP); const wish = pump && !isNo(pump) ? ` (gewünscht: „${pump.text}“)` : "";
    hints.push({ key: planned.key, label: label(planned.key), from: planned.text, to: "Wärmepumpe", action: "setzen", why: `Der Lead ist für eine Wärmepumpe${wish} – als künftige Heizung steht aber „${planned.text}“. So passt er zu keinem Wärmepumpen-Betrieb.` });
  }

  // v508: Wärmepumpe in einer Eigentumswohnung – dafür fand Aroundhome am 14.12. keinen Betrieb (zwei Absagen trotz sonst passender Angaben). Nur prüfen.
  const building = first(data, BUILDING_WP);
  if (heatPump && !solar && building && /eigentumswohnung|^\s*(etagen)?wohnung\s*$/.test(fold(building.text))) {
    const who = /aroundhome/i.test(input.buyerName ?? "") ? "Aroundhome" : "der Käufer";
    hints.push({ key: building.key, label: label(building.key), from: building.text, to: null, action: "pruefen", why: `Für eine Wärmepumpe in einer Wohnung findet ${who} meist keinen Fachbetrieb. Gespräch anhören: Ist es doch ein Haus, den Gebäudetyp ändern – sonst abhaken oder an einen anderen Käufer geben.` });
  }

  // E-Mail-Adresse: vertippter Anbieter („gmai.com“) – oft der Grund für „spam detected“
  const email = String(input.email ?? "").trim(); const spam = /spam/i.test(String(input.refusal?.body ?? ""));
  const suggestion = String(input.emailSuggestion ?? "").trim();
  if (email && suggestion && suggestion !== email) {
    const provider = domainOf(email).toLowerCase() !== domainOf(suggestion).toLowerCase() ? ` („${domainOf(email)}“ statt „${domainOf(suggestion)}“)` : null;
    const why = provider !== null ? (spam ? `Der Empfänger hält den Lead für Spam – der Anbieter ist vertippt${provider}.` : `Der Anbieter ist wahrscheinlich vertippt${provider}.`) : spam ? "Der Empfänger hält den Lead für Spam – die Adresse ist falsch geschrieben." : "Die Adresse ist wahrscheinlich falsch geschrieben.";
    hints.push({ key: "email", label: "E-Mail-Adresse", from: email, to: suggestion, action: "setzen", why });
  } else if (spam) {
    hints.push({ key: "email", label: "E-Mail-Adresse", from: email, to: null, action: "pruefen", why: "Der Empfänger hält den Lead für Spam. Meist stimmt die E-Mail-Adresse oder die Rufnummer nicht – beide mit dem Kunden prüfen (Anbieter buchstabieren lassen)." });
  }
  return hints;
}

/** Eine Zeile je Vorschlag – für den Download („Korrektur“) */
export function correctionText(hint: CorrectionHint): string {
  return hint.to !== null ? `${hint.label}: „${hint.from || "leer"}“ → „${hint.to}“ (${hint.why})` : `${hint.label}: „${hint.from || "leer"}“ – prüfen: ${hint.why}`;
}
export const correctionCell = (hints: readonly CorrectionHint[]): string => hints.map(correctionText).join(" | ");
