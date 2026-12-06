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

/** Woran lag die KI falsch? Feste Gründe – damit sich die Notizen zählen und sortieren lassen. */
export const FEEDBACK_REASONS = [
  { key: "interesse", label: "Interesse falsch eingeschätzt" },
  { key: "prueffrage", label: "Prüffrage falsch beantwortet" },
  { key: "einwilligung", label: "Einwilligung falsch erkannt" },
  { key: "daten", label: "Kontaktdaten falsch oder fehlen" },
  { key: "entscheider", label: "Falsche Person oder nicht der Entscheider" },
  { key: "aufnahme", label: "Aufnahme schlecht verständlich" },
  { key: "sonstiges", label: "Sonstiges" },
] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number]["key"];
export const reasonLabel = (key: string | null | undefined) => FEEDBACK_REASONS.find((item) => item.key === key)?.label ?? null;
export const isFeedbackReason = (key: unknown): key is FeedbackReason => FEEDBACK_REASONS.some((item) => item.key === key);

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
export const FEEDBACK_COLUMNS = ["Datum", "Gespräch", "Art", "Prüffrage", "KI", "Mensch", "Richtung", "Grund", "Notiz", "Agent", "Kampagne", "Kategorie", "Von", "Status"];
const BERLIN = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
export type FeedbackExportRow = FeedbackRowLike & { createdAt: Date | string; callId: number; agentName?: string | null; campaign?: string | null; author?: string | null; categoryName?: string | null };
export function feedbackTable(rows: FeedbackExportRow[]): string[][] {
  return rows.map((row) => { const direction = directionOf(row.aiValue, row.humanValue);
    return [BERLIN.format(new Date(row.createdAt)).replace(",", ""), String(row.callId), KIND_LABEL[row.kind as FeedbackKind] ?? String(row.kind), row.questionLabel ?? "", valueText(row.aiValue), valueText(row.humanValue), direction ? DIRECTION_TEXT[direction] : "", reasonLabel(row.reason) ?? "", row.note ?? "", row.agentName ?? "", row.campaign ?? "", row.categoryName ?? "", row.author ?? "", row.status === "erledigt" ? "erledigt" : "offen"]; });
}
export const feedbackCsv = (rows: FeedbackExportRow[]): string => tableCsv(FEEDBACK_COLUMNS, feedbackTable(rows));
