/**
 * v549 (Wunsch vom 23.12., 11:00: „… bei Gespräche eine Zusammenfassung runterladen können, aber ohne, dass man irgendwas von der Aufnahme merkt,
 * sondern es müssen halt so KI-Zusammenfassungen sein, die man runterladen kann, wo man sieht, was alles besprochen wurde … bei Leads … und auch
 * generell bei der Qualitätskontrolle … ohne dass es datenschutztechnisch kritisch wird“) – Zusammenfassung eines Gesprächs zum Herunterladen (PDF).
 *
 * Drin: Tag des Gesprächs, Thema (Lead-Kategorie), Kunde (Name, PLZ, Ort), worum es ging, was besprochen und was vereinbart wurde, Angaben des Kunden.
 * Nie drin: Aufnahme, Abschrift, Zitate, Stellen oder Dauer des Gesprächs, Agent/Mitarbeiter/Callcenter/Dialer, Bewertung, Punkte, Entscheidung,
 * Prüffragen, KI, Opt-in und Einwilligung, Telefon, E-Mail, Straße, Links. Zweimal abgesichert: Die KI bekommt diese Regeln, und jeder Satz, der
 * trotzdem danach klingt, fällt heraus (isUnsafeSummaryText). Bei verborgenen Kontaktdaten (Qualitätskontrolle, v483) bleibt nur der Name.
 */
import { heuristicCallSummary } from "./call-notes";
import { isContactKey, isHiddenContact, isHiddenPlaceholder } from "./contact-privacy";
import { isCallNoteText, isConversationKey, isConversationValue, isOptInKey, isOptInValue, realText } from "./lead-fields";

export const CALL_SUMMARY_TITLE = "Gesprächszusammenfassung";
export const CALL_SUMMARY_BUTTON = "Zusammenfassung herunterladen";
export const CALL_SUMMARY_HINT = "Was besprochen wurde – als PDF. Ohne Aufnahme, Abschrift, Agent und Bewertung.";
export const CALL_SUMMARY_NOT_READY = "Zu diesem Gespräch gibt es noch keine Zusammenfassung – es ist noch nicht ausgewertet.";

export type CallSummarySource = "ki" | "kurzfassung";
export type CallSummaryText = { summary: string; points: string[]; agreed: string[] };
export type CallSummaryCustomer = { name: string | null; postcode: string | null; city: string | null };
export type CallSummaryDetail = { label: string; value: string };
export type CallSummaryDownload = CallSummaryText & { callId: number; at: string | null; topic: string | null; customer: CallSummaryCustomer | null; details: CallSummaryDetail[]; source: CallSummarySource };
/** Was am Gespräch zwischengespeichert wird (Spalte downloadSummary) – nur der Text, Kunde und Angaben kommen jedes Mal frisch aus dem Lead. */
export type StoredCallSummary = CallSummaryText & { key: string; source: CallSummarySource; at: string };

/* ───────── Was nie in der Zusammenfassung stehen darf ───────── */
/** Ganzes Wort – auch mit Umlauten, ohne Rückschau (läuft auch in älteren Browsern) */
const word = (body: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, "iu");
const BLOCKED: RegExp[] = [
  word("aufnahme\\p{L}*|aufgenommen|aufzeichn\\p{L}*|aufgezeichnet|mitschnitt\\p{L}*|mitgeschnitten|audio\\p{L}*|tonaufnahme\\p{L}*|transkript\\p{L}*|transcript\\p{L}*|abschrift\\p{L}*|mitschrift\\p{L}*"),
  word("ki|k\\.\\s?i\\.|ai|künstliche\\s+intelligenz|kuenstliche\\s+intelligenz|chatgpt|gpt|claude|sprachmodell\\p{L}*"),
  word("bewertung\\p{L}*|bewertet\\p{L}*|score\\p{L}*|punktzahl|punkten|qualitätskontrolle|qualitaetskontrolle|prüffrage\\p{L}*|prueffrage\\p{L}*|freigegeben|freigabe|zurückgewiesen|zurueckgewiesen|k\\.?\\s?o\\.?-(?:frage|kriterium)\\p{L}*"),
  word("mitarbeiter\\p{L}*|agent(?:in|en|innen)?|telefonist\\p{L}*|call-?center\\p{L}*|dialer|ondialer|vertriebler\\p{L}*|sachbearbeiter\\p{L}*"),
  word("opt[-\\s]?in\\p{L}*|einwilligung\\p{L}*|datenschutz\\p{L}*|weitergabe\\p{L}*|weitergegeben|weiterleit\\p{L}*|weitergeleitet"), // Weitergabe an einen Fachbetrieb = Einwilligung
  word("minute|minuten|sekunde|sekunden"),
  /https?:\/\/|www\./i,
  /[^\s@]+@[^\s@]+\.[a-z]{2,}/i,
  /(?:\+|00)\d[\d\s/()-]{6,}\d|(?:^|[^\d])0\d{2,5}[\s/-]?\d{3,}/,
];
/** Klingt der Text nach Aufnahme, Mitarbeiter, Bewertung, KI, Opt-in – oder steht eine Rufnummer, E-Mail-Adresse oder ein Link darin? Dann fällt er heraus. */
export function isUnsafeSummaryText(text: string): boolean {
  const value = String(text ?? ""); if (!value.trim()) return false;
  return isCallNoteText(value) || BLOCKED.some((pattern) => pattern.test(value));
}
/** Abkürzungen, an deren Punkt kein Satz endet */
const ABBREVIATIONS = /\b(z\.\s?B|d\.\s?h|u\.\s?a|o\.\s?ä|ca|bzw|ggf|inkl|zzgl|evtl|max|min|Nr|Str|Hr|Fr|Dr|qm|m²)\.\s/gi;
/** Sätze eines Textes, die nichts davon enthalten – die anderen fallen ganz heraus (nichts wird umgeschrieben). */
export function safeSentences(text: unknown, max = 1200): string {
  const value = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : ""; if (!value) return "";
  const guarded = value.replace(ABBREVIATIONS, (match) => match.replace(/\./g, "\u0002"));
  const sentences = guarded.replace(/([.!?])\s+(?=[A-ZÄÖÜ„"(0-9])/g, "$1\u0001").split("\u0001").map((part) => part.replace(/\u0002/g, ".").trim()).filter(Boolean);
  const kept = sentences.filter((sentence) => !isUnsafeSummaryText(sentence));
  const joined = kept.join(" "); return joined.length > max ? `${joined.slice(0, max - 1).trim()}…` : joined;
}
/** Stichpunkte: nur Texte, nichts Unsicheres, ohne Doppelte, gekürzt */
export function safeItems(items: unknown, max: number): string[] {
  const out: string[] = [];
  for (const raw of Array.isArray(items) ? items : []) {
    const text = realText(typeof raw === "string" ? raw.replace(/^[-–•*\s]+/, "") : null, 220); if (!text || isUnsafeSummaryText(text)) continue;
    if (!out.some((item) => item.toLowerCase() === text.toLowerCase())) out.push(text);
    if (out.length >= max) break;
  }
  return out;
}
/** Text der KI (oder der Kurzfassung) sicher machen */
export function safeSummaryText(input: { summary?: unknown; points?: unknown; agreed?: unknown }): CallSummaryText {
  return { summary: safeSentences(input.summary), points: safeItems(input.points, 8), agreed: safeItems(input.agreed, 4) };
}

/* ───────── Ohne KI: aus der Zusammenfassung der Auswertung und den Merkmalen des Gesprächs ───────── */
/** Merkmale, die nur intern etwas sagen („Kein Interesse“ ist eine Angabe des Kunden und bleibt) */
const INTERNAL_POINT = /^(?:einwand:|kontakt durch fachbetrieb)/i;
export function fallbackSummaryText(call: { summary?: string | null; transcript?: string | null }): CallSummaryText {
  const points = call.transcript ? heuristicCallSummary(call.transcript).points.filter((point) => !INTERNAL_POINT.test(point)) : [];
  return safeSummaryText({ summary: call.summary ?? "", points, agreed: [] });
}

/* ───────── Kunde und Angaben aus den Lead-Daten des Gesprächs (wie „Lead-Daten prüfen“) ───────── */
type DataField = { key: string; label: string; kind?: string; value: string; hidden?: boolean };
const shown = (field: DataField | undefined): string | null => { if (!field || field.hidden) return null; const text = realText(field.value, 120); return text && !isHiddenContact(text) && !isHiddenPlaceholder(text) ? text : null; };
/** Name (mit Anrede), PLZ und Ort – nie Telefon, E-Mail oder Straße. Verborgene Angaben (Qualitätskontrolle) fallen weg. */
export function summaryCustomer(fields: DataField[]): CallSummaryCustomer | null {
  const of = (key: string) => shown(fields.find((field) => field.kind !== "field" && field.key === key));
  const name = [of("salutation"), of("firstName"), of("lastName")].filter(Boolean).join(" ") || null;
  const customer = { name: name && (of("firstName") || of("lastName")) ? name : null, postcode: of("postcode"), city: of("city") };
  return customer.name || customer.postcode || customer.city ? customer : null;
}
/** Angaben zur Anfrage (Felder der Lead-Kategorie) – ohne Kontaktdaten, ohne Gesprächs- und Opt-in-Angaben, ohne Leeres */
export function summaryDetails(fields: DataField[]): CallSummaryDetail[] {
  const out: CallSummaryDetail[] = [];
  for (const field of fields) {
    if (field.kind !== "field" || field.hidden) continue; const value = realText(field.value, 200); if (!value || isHiddenContact(value) || isHiddenPlaceholder(value)) continue;
    const label = String(field.label ?? "").trim() || field.key;
    if (isContactKey(field.key) || isContactKey(label) || isConversationKey(field.key) || isConversationKey(label) || isOptInKey(field.key) || isConversationValue(value) || isOptInValue(value) || isUnsafeSummaryText(label) || isUnsafeSummaryText(value)) continue;
    out.push({ label, value }); if (out.length >= 30) break;
  }
  return out;
}

/* ───────── Zwischenspeicher: neu schreiben, wenn sich Abschrift oder Zusammenfassung ändern ───────── */
export function summarySourceKey(call: { transcript?: string | null; summary?: string | null }): string {
  const text = `${call.transcript ?? ""}\u0001${call.summary ?? ""}`; let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) { hash ^= text.charCodeAt(index); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return `v1-${text.length}-${hash.toString(16)}`;
}
/** Gespeicherten Text lesen (null, wenn er fehlt oder nicht zur Abschrift passt) */
export function readStoredSummary(value: unknown, key: string): StoredCallSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null; const row = value as Record<string, unknown>;
  if (row.key !== key || (row.source !== "ki" && row.source !== "kurzfassung") || typeof row.summary !== "string") return null;
  return { key, source: row.source, at: String(row.at ?? ""), ...safeSummaryText(row) };
}

/* ───────── Die KI: Regeln für den Text ───────── */
export const CALL_SUMMARY_SYSTEM = [
  "Du schreibst eine sachliche Zusammenfassung eines Kundengesprächs für die Unterlagen. Sie wird als PDF gespeichert und kann weitergegeben werden.",
  "Regeln:",
  "1. Nur, was im Text steht. Nichts erfinden, nichts ergänzen.",
  "2. Schreibe über die Sache: Anliegen und Wünsche des Kunden, seine Angaben (zum Beispiel Haus, Heizung, Dach, Zeitraum), Fragen, Einwände und was vereinbart wurde.",
  "3. Keine Namen oder Rollen von Mitarbeitern: nicht Agent, Mitarbeiter, Telefonist, Callcenter oder Dialer. Keine Firmennamen.",
  "4. Erwähne nie, wie die Angaben entstanden sind: keine Aufnahme, Aufzeichnung, Abschrift, kein Transkript, keine KI, keine Bewertung, Prüfung, Punkte, Freigabe, Einwilligung oder Opt-in.",
  "5. Keine Zeitangaben aus dem Gespräch (Minuten, Sekunden), keine wörtlichen Zitate, keine Telefonnummern, E-Mail-Adressen, Straßen oder Bankdaten.",
  "6. Keine Angaben zu Gesundheit, Familie, Religion, Politik oder Geld – außer sie gehören unmittelbar zur Anfrage; dann nur das Nötigste (zum Beispiel „Pflegegrad liegt vor“).",
  "7. Keine Wertung der Person. Schreibe nicht „im Gespräch“, „am Telefon“ oder „der Anruf“ – beschreibe direkt („Der Kunde möchte …“, „Die Kundin hat …“).",
  "8. Deutsch, knapp, sachlich, ohne Anrede. summary: 2 bis 4 Sätze. points: höchstens 8 kurze Stichpunkte, was besprochen wurde. agreed: höchstens 4 Stichpunkte, was vereinbart wurde oder als Nächstes passiert – leer, wenn nichts vereinbart wurde.",
].join("\n");
export const CALL_SUMMARY_SCHEMA = { name: "zusammenfassung_download", schema: { type: "object", additionalProperties: false, required: ["summary", "points", "agreed"], properties: { summary: { type: "string", description: "2 bis 4 Sätze: Anliegen, Angaben und Ergebnis" }, points: { type: "array", maxItems: 8, items: { type: "string" }, description: "Was besprochen wurde – kurze Stichpunkte" }, agreed: { type: "array", maxItems: 4, items: { type: "string" }, description: "Was vereinbart wurde oder als Nächstes passiert" } } } };

/* ───────── Datei ───────── */
const BERLIN_DAY = (value: string | Date) => new Date(value).toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Berlin" });
const ISO_DAY = (value: string | Date) => { const parts = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" }).formatToParts(new Date(value)); const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ""; return `${get("year")}-${get("month")}-${get("day")}`; };
/** „Gesprächszusammenfassung Petra Sommer 2026-12-22.pdf“ – ohne Zeichen, die Dateinamen stören */
export function summaryFileName(data: Pick<CallSummaryDownload, "customer" | "at" | "callId">): string {
  const name = (data.customer?.name ?? "").replace(/^(Herr|Frau)\s+/, "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  const day = data.at && !Number.isNaN(new Date(data.at).getTime()) ? ISO_DAY(data.at) : "";
  return `${[CALL_SUMMARY_TITLE, name, day].filter(Boolean).join(" ")}.pdf`;
}
export type SummaryLine = { kind: "title" | "meta" | "customer" | "heading" | "text" | "item" | "row" | "foot"; text: string; label?: string };
/** Die Zeilen der Datei, in dieser Reihenfolge – das PDF zeichnet genau diese (und die Tests prüfen sie) */
export function summaryLines(data: CallSummaryDownload, createdAt: Date = new Date()): SummaryLine[] {
  const lines: SummaryLine[] = [{ kind: "title", text: CALL_SUMMARY_TITLE }];
  const meta = [data.at && !Number.isNaN(new Date(data.at).getTime()) ? BERLIN_DAY(data.at) : null, data.topic && !isUnsafeSummaryText(data.topic) ? data.topic : null].filter(Boolean).join(" · ");
  if (meta) lines.push({ kind: "meta", text: meta });
  const customer = data.customer; const place = customer ? [customer.postcode, customer.city].filter((part) => part && !isHiddenContact(part) && !isHiddenPlaceholder(part)).join(" ") : "";
  const name = customer?.name && !isHiddenContact(customer.name) ? customer.name : "";
  if (name || place) lines.push({ kind: "customer", text: `Kunde: ${[name, place].filter(Boolean).join(", ")}` });
  const summary = safeSentences(data.summary);
  if (summary) { lines.push({ kind: "heading", text: "Worum es ging" }); lines.push({ kind: "text", text: summary }); }
  const points = safeItems(data.points, 8); if (points.length) { lines.push({ kind: "heading", text: "Besprochen" }); for (const point of points) lines.push({ kind: "item", text: point }); }
  const agreed = safeItems(data.agreed, 4); if (agreed.length) { lines.push({ kind: "heading", text: "Vereinbart" }); for (const item of agreed) lines.push({ kind: "item", text: item }); }
  const details = data.details.filter((detail) => detail.value && !isUnsafeSummaryText(detail.label) && !isUnsafeSummaryText(detail.value) && !isHiddenContact(detail.value));
  if (details.length) { lines.push({ kind: "heading", text: "Angaben des Kunden" }); for (const detail of details) lines.push({ kind: "row", label: detail.label, text: detail.value }); }
  if (!summary && !points.length && !agreed.length && !details.length) lines.push({ kind: "text", text: "Zu diesem Gespräch liegt noch keine Zusammenfassung vor." });
  lines.push({ kind: "foot", text: `Erstellt am ${createdAt.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" })}` });
  return lines;
}
