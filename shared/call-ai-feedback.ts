/**
 * v444 – Notizen, wo Mensch und KI nicht übereinstimmen (Wunsch vom 06.12.: „Bau noch eine Notiz-Funktion: Wenn der Agent nicht einig mit der KI ist,
 * schreibt er dazu – damit wir die Fehler sammeln und darauf basierend die Gesprächs-KI optimieren können. Am besten im Einarbeitungsmodus eine
 * Übersicht, eine Datenbank, wo die KI nicht übereinstimmt.“)
 *
 * Drei Arten:
 *  - entscheidung: Jemand entscheidet anders, als die KI vorschlägt (in der Einarbeitung mit Pflicht-Notiz).
 *  - prueffrage:   Jemand ändert die Antwort der KI bei einer Prüffrage (wird von selbst gesammelt – die Antwort der KI bleibt so erhalten).
 *  - agent:        Der Agent sieht die Bewertung seines Gesprächs anders (Einspruch mit Notiz).
 * Gemeinsam für Server, Oberfläche und Vorschau.
 */
import { tableCsv } from "./table-export";

export type CallChoice = "freigegeben" | "pruefen" | "zurueckgewiesen";
export type FeedbackKind = "entscheidung" | "prueffrage" | "agent";

/**
 * Woran lag die KI falsch? Feste Gründe – damit sich die Notizen zählen und sortieren lassen.
 * v484 (Auswertung vom 10.12.: 210 von 236 Notizen standen unter „Sonstiges“): dazu die häufigsten Gründe aus der Auswertung – Firmenname nicht erkannt,
 * Zeitrahmen, Eigentümer, Vor-Ort-Termin, „Woher haben Sie meine Daten?“, keine Anrufe oder Löschung, geteiltes Gespräch. Die bisherigen bleiben.
 */
export const FEEDBACK_REASONS = [
  { key: "name", label: "Firmenname nicht erkannt (Aroundhome, HausKompass)" },
  { key: "schlusssatz", label: "Schlusssatz oder Übergabe nicht erkannt" }, // v496 (Punkt 11 der Auswertung vom 11.12.)
  { key: "zeitrahmen", label: "Zeitrahmen falsch erkannt (6 Monate)" },
  { key: "interesse", label: "Interesse falsch eingeschätzt" },
  { key: "eigentuemer", label: "Eigentümer oder Entscheider falsch erkannt" },
  { key: "vor_ort", label: "Vor-Ort-Termin falsch erkannt" },
  { key: "einwilligung", label: "Einwilligung falsch erkannt" },
  { key: "woher", label: "„Woher haben Sie meine Daten?“ falsch erkannt" },
  { key: "kontakt", label: "Kunde will keine Anrufe oder Löschung" },
  { key: "geteilt", label: "Gespräch geteilt (ein Teil fehlt)" },
  { key: "prueffrage", label: "Prüffrage falsch beantwortet" },
  { key: "daten", label: "Kontaktdaten falsch oder fehlen" },
  { key: "entscheider", label: "Falsche Person oder nicht der Entscheider" },
  { key: "aufnahme", label: "Aufnahme schlecht verständlich" },
  { key: "sonstiges", label: "Sonstiges" },
] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number]["key"];
export const reasonLabel = (key: string | null | undefined) => FEEDBACK_REASONS.find((item) => item.key === key)?.label ?? null;
export const isFeedbackReason = (key: unknown): key is FeedbackReason => FEEDBACK_REASONS.some((item) => item.key === key);
/** v484: Grund einer geänderten Prüffrage – von selbst aus der Frage (wer will, ändert ihn). So steht weniger unter „Sonstiges“. */
export function reasonForQuestion(question: { key?: string | null; label?: string | null }): FeedbackReason {
  const key = question.key ?? ""; const label = String(question.label ?? "").toLowerCase();
  if (key === "_datenherkunft" || (/woher/.test(label) && /daten|nummer|adresse/.test(label))) return "woher";
  if (key === "_kontakt" || /weiterem kontakt/.test(label)) return "kontakt";
  if (/ar+ound\s?hom|haus\s?kompass/.test(label)) return "name";
  if (/angebotsvergleich|übergabe|uebergabe|bis zu (?:3|drei)|(?:3|drei) angebote|schlusssatz/.test(label) || /^uebergabe/.test(key)) return "schlusssatz"; // v496
  if (/\bmonat|zeitrahmen|umsetzung/.test(label)) return "zeitrahmen";
  if (/eigentümer|eigentuemer|entscheider/.test(label)) return "eigentuemer";
  if (/vor-ort|vor ort|termin/.test(label)) return "vor_ort";
  if (/interesse/.test(label)) return "interesse";
  return "prueffrage";
}

/**
 * v496 (Punkt 11 der Auswertung vom 11.12.: „Grund von selbst aus der Begründung der KI vorschlagen“): Aus dem Grund der KI („K.-o.: „Ist die Umsetzung …“ = Nein“,
 * „Widerspruch: …“, „Fortsetzung: …“) wird der passende feste Grund – vorgeschlagen im Kasten, und wenn niemand einen wählt, steht er von selbst da.
 * null = kein passender Grund (z. B. „Alle 5 entscheidenden Fragen erfüllt“).
 */
export function reasonFromAiNote(note: string | null | undefined): FeedbackReason | null {
  const text = String(note ?? "").trim(); if (!text) return null;
  if (/^Fortsetzung:|teil davor|erster teil fehlt/i.test(text)) return "geteilt";
  const label = /K\.-o\.: „(.+?)“ = Nein/.exec(text)?.[1] ?? /Pflichtfrage „(.+?)“ = Nein/.exec(text)?.[1] ?? /„(.+?)“ ist unklar/.exec(text)?.[1] ?? /Prüffrage „(.+?)“ = Nein/.exec(text)?.[1] ?? /Widerspruch:[^„]*„(.+?)“ = (?:Nein|Ja)/.exec(text)?.[1] ?? null;
  if (label) return reasonForQuestion({ label });
  if (/schlusssatz|angebotsvergleich|übergabe/i.test(text)) return "schlusssatz";
  return null;
}

export const KIND_LABEL: Record<FeedbackKind, string> = { entscheidung: "Entscheidung", prueffrage: "Prüffrage", agent: "Einspruch des Agenten" };
export const CHOICE_TEXT: Record<CallChoice, string> = { freigegeben: "Freigeben", pruefen: "Zur Prüfung", zurueckgewiesen: "Zurückweisen" };
const ANSWER_TEXT: Record<string, string> = { ja: "Ja", nein: "Nein", unklar: "Unklar", keine: "keine Antwort" };
/** Wert lesbar: Entscheidung („Freigeben“) oder Antwort („Ja“) */
export const valueText = (value: string | null | undefined) => (value ? CHOICE_TEXT[value as CallChoice] ?? ANSWER_TEXT[value] ?? value : "–");

/** Mindestlänge der Notiz, wenn sie Pflicht ist (Einarbeitung) */
export const NOTE_MIN = 5;

export type AiViewSource = { aiFirstDecision?: string | null; aiDecision?: string | null; decision?: string | null; decidedBy?: string | null };
/**
 * Der eigene Vorschlag der KI: ihr erster (unverschoben von geänderten Prüffragen), sonst ihr aktueller. Ältere Gespräche ohne Vorschlag
 * (vor der Einarbeitung): die Entscheidung, solange die KI sie getroffen hat („automatisch“). Die erste Entscheidung von Hand hält ihn fest.
 */
export function aiViewOf(call: AiViewSource): CallChoice | null {
  const value = call.aiFirstDecision ?? call.aiDecision ?? (call.decidedBy === "automatisch" ? call.decision : null) ?? null;
  return value === "freigegeben" || value === "pruefen" || value === "zurueckgewiesen" ? value : null;
}
export const differsFromAi = (call: AiViewSource, decision: string) => { const ai = aiViewOf(call); return Boolean(ai && ai !== decision); };

/** Fehlt etwas an der Notiz? `null` = passt. In der Einarbeitung Pflicht (Grund und Notiz), sonst freiwillig. */
export function disagreementProblem(input: { reason?: string | null; note?: string | null } | null | undefined, required: boolean): string | null {
  if (!required) return input?.reason && !isFeedbackReason(input.reason) ? "Diesen Grund gibt es nicht." : null;
  if (!input?.reason || !isFeedbackReason(input.reason)) return "Du entscheidest anders als die KI – bitte wähle, woran die KI falsch lag.";
  if ((input.note ?? "").trim().length < NOTE_MIN) return "Du entscheidest anders als die KI – bitte schreib kurz dazu, warum (ein Satz reicht).";
  return null;
}

/** Richtung bei Entscheidungen: Die KI war strenger („zu streng“) oder lockerer („zu locker“) als der Mensch. */
const SEVERITY: Record<string, number> = { freigegeben: 0, pruefen: 1, zurueckgewiesen: 2 };
export function directionOf(aiValue: string | null | undefined, humanValue: string | null | undefined): "zu_streng" | "zu_locker" | null {
  const ai = SEVERITY[aiValue ?? ""]; const human = SEVERITY[humanValue ?? ""];
  if (ai === undefined || human === undefined || ai === human) return null;
  return ai > human ? "zu_streng" : "zu_locker";
}
export const DIRECTION_TEXT = { zu_streng: "KI zu streng", zu_locker: "KI zu locker" } as const;
/**
 * v496 (Punkt 13 der Auswertung vom 11.12.): „KI unsicher“ – die KI wollte, dass ein Mensch reinhört („Zur Prüfung“), der hat dann entschieden;
 * „KI falsch“ – die KI hat freigegeben, wo der Mensch zurückweist, oder umgekehrt. Am 11.12.: 11 unsicher, 10 falsch.
 */
export function certaintyOf(aiValue: string | null | undefined, humanValue: string | null | undefined): "unsicher" | "falsch" | null {
  if (!aiValue || !humanValue || aiValue === humanValue) return null;
  if (aiValue === "pruefen") return humanValue === "freigegeben" || humanValue === "zurueckgewiesen" ? "unsicher" : null;
  return (aiValue === "freigegeben" && humanValue === "zurueckgewiesen") || (aiValue === "zurueckgewiesen" && humanValue === "freigegeben") ? "falsch" : null;
}
export const CERTAINTY_TEXT = { unsicher: "KI unsicher", falsch: "KI falsch" } as const;

export type FeedbackRowLike = { kind: FeedbackKind | string; aiValue: string | null; humanValue: string | null; reason: string | null; note: string | null; status: string; questionLabel?: string | null };
/** Zahlen für die Übersicht: offen, je Art, je Grund, Richtung, die am häufigsten korrigierten Prüffragen */
export function summarizeFeedback(rows: FeedbackRowLike[]) {
  const count = <K extends string>(keys: K[]) => keys.reduce<Record<string, number>>((all, key) => ({ ...all, [key]: (all[key] ?? 0) + 1 }), {});
  const decisions = rows.filter((row) => row.kind === "entscheidung" || row.kind === "agent");
  const questions = rows.filter((row) => row.kind === "prueffrage");
  const byQuestion = new Map<string, { label: string; count: number; changes: Record<string, number> }>();
  for (const row of questions) {
    const label = row.questionLabel || "Prüffrage"; const entry = byQuestion.get(label) ?? { label, count: 0, changes: {} };
    entry.count += 1; const change = `${valueText(row.aiValue)} → ${valueText(row.humanValue)}`; entry.changes[change] = (entry.changes[change] ?? 0) + 1; byQuestion.set(label, entry);
  }
  return {
    total: rows.length, open: rows.filter((row) => row.status !== "erledigt").length, withNote: rows.filter((row) => (row.note ?? "").trim()).length,
    byKind: count(rows.map((row) => row.kind)), byReason: count(rows.filter((row) => row.reason).map((row) => row.reason!)),
    direction: count(decisions.map((row) => directionOf(row.aiValue, row.humanValue)).filter((value): value is "zu_streng" | "zu_locker" => Boolean(value))),
    /** v496: KI unsicher (Zur Prüfung → entschieden) und KI falsch (Freigeben ↔ Zurückweisen) – bei Entscheidungen und Einsprüchen */
    certainty: count(decisions.map((row) => certaintyOf(row.aiValue, row.humanValue)).filter((value): value is "unsicher" | "falsch" => Boolean(value))),
    topQuestions: Array.from(byQuestion.values()).sort((a, b) => b.count - a.count).slice(0, 5),
  };
}

/** Filter der Liste (Art, Grund, offen/erledigt, Suche) – gleich am Server und in der Vorschau */
export function filterFeedback<T extends FeedbackRowLike & { agentName?: string | null; campaign?: string | null; author?: string | null; phone?: string | null; categoryName?: string | null }>(rows: T[], filter: { kind?: string | null; reason?: string | null; status?: string | null; search?: string | null }): T[] {
  const needle = (filter.search ?? "").trim().toLowerCase();
  return rows.filter((row) => (!filter.kind || row.kind === filter.kind) && (!filter.reason || row.reason === filter.reason) && (!filter.status || (filter.status === "erledigt") === (row.status === "erledigt"))
    && (!needle || [row.note, row.agentName, row.campaign, row.author, row.questionLabel, row.phone, row.categoryName, reasonLabel(row.reason)].some((value) => String(value ?? "").toLowerCase().includes(needle))));
}

/** Herunterladen für die Verbesserung der KI: eine Zeile je Notiz (Zeit in deutscher Zeit). Als CSV (Semikolon, wie Excel in Deutschland es öffnet) oder Excel. */
// v484 (Wunsch vom 10.12.: „Excel mit der Begründung der KI“): Spalte „Begründung der KI“ – bei einer Prüffrage ihr Beleg, bei einer Entscheidung ihr Grund
// v496: Spalte „KI unsicher oder falsch“ (Punkt 13) gleich neben „Richtung“
export const FEEDBACK_COLUMNS = ["Datum", "Gespräch", "Art", "Prüffrage", "KI", "Mensch", "Richtung", "KI unsicher oder falsch", "Begründung der KI", "Grund", "Notiz", "Agent", "Kampagne", "Kategorie", "Von", "Status"];
const BERLIN = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
export type FeedbackExportRow = FeedbackRowLike & { createdAt: Date | string; callId: number; agentName?: string | null; campaign?: string | null; author?: string | null; categoryName?: string | null; /** v484 */ aiNote?: string | null };
export function feedbackTable(rows: FeedbackExportRow[]): string[][] {
  return rows.map((row) => { const direction = directionOf(row.aiValue, row.humanValue); const certainty = row.kind === "prueffrage" ? null : certaintyOf(row.aiValue, row.humanValue);
    return [BERLIN.format(new Date(row.createdAt)).replace(",", ""), String(row.callId), KIND_LABEL[row.kind as FeedbackKind] ?? String(row.kind), row.questionLabel ?? "", valueText(row.aiValue), valueText(row.humanValue), direction ? DIRECTION_TEXT[direction] : "", certainty ? CERTAINTY_TEXT[certainty] : "", row.aiNote ?? "", reasonLabel(row.reason) ?? "", row.note ?? "", row.agentName ?? "", row.campaign ?? "", row.categoryName ?? "", row.author ?? "", row.status === "erledigt" ? "erledigt" : "offen"]; });
}
export const feedbackCsv = (rows: FeedbackExportRow[]): string => tableCsv(FEEDBACK_COLUMNS, feedbackTable(rows));
/**
 * v484 (Auswertung vom 10.12., Punkt 15: „nach ein paar Wochen: Storno-Quote der gegen die KI freigegebenen Leads“): Wie oft stornieren die Plattformen
 * Leads, die ein Mensch gegen die KI freigegeben hat – im Vergleich zu Leads, die die KI selbst freigegeben hätte? Stornos kommen oft erst Wochen später.
 */
export type StornoCompare = { againstAi: { released: number; cancelled: number }; withAi: { released: number; cancelled: number } };
export function stornoCompare(rows: Array<{ ai: string | null; decision: string | null; leadId: number | null }>, cancelledLeadIds: ReadonlySet<number>): StornoCompare {
  const out: StornoCompare = { againstAi: { released: 0, cancelled: 0 }, withAi: { released: 0, cancelled: 0 } }; const seen = new Set<number>();
  for (const row of rows) {
    if (row.decision !== "freigegeben" || !row.leadId || seen.has(row.leadId)) continue; seen.add(row.leadId);
    const side = row.ai && row.ai !== "freigegeben" ? out.againstAi : out.withAi; side.released += 1; if (cancelledLeadIds.has(row.leadId)) side.cancelled += 1;
  }
  return out;
}
/** „8 von 120 storniert (6,7 %)“ */
export const stornoText = (side: { released: number; cancelled: number }) => side.released ? `${side.cancelled.toLocaleString("de-DE")} von ${side.released.toLocaleString("de-DE")} storniert (${((side.cancelled / side.released) * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %)` : "noch keine";
