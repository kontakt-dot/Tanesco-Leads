/**
 * v547 (Wunsch vom 22.12., 19:39: „Der Admin kann … einfach auf Ja klicken, dann wird es freigegeben und dann steht da auch, dass er das manuell nochmal
 * geupdatet hat. Ich will, dass es bei der QC auch funktioniert … Es muss aber immer dabei stehen, dass quasi das manuell geändert wurde. Bei beiden,
 * bei Admins und bei der QC-Kontrolle.“) – Antworten der Prüffragen von Hand: wer und wann.
 *
 * Am Eintrag in qualificationAnswers stehen „by: hand“, „byUserId“ (wer) und „at“ (wann, ISO). Gibt eine Antwort von Hand ohne Einarbeitung die
 * Entscheidung, bekommt decidedAt dieselbe Zeit – daran ist erkennbar, dass die Entscheidung aus dieser Antwort kam (statt „automatisch“ steht dann
 * „nach Prüffrage von Hand (Name)“). Anhören und Einarbeitung bleiben, wie sie sind (Antworten des Nutzers vom 22.12., 19:50). Nichts rückwirkend:
 * ältere Antworten von Hand haben keine Person und keine Zeit – dort steht nur „von Hand“.
 */
export type HandMark = { by?: "hand"; byUserId?: number | null; at?: string | null };
export type HandAnswer = { key: string; userId: number | null; at: string | null };

const recordOf = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
/** v548: auch ein Datum (die Vorschau macht beim Laden aus jeder Zeitangabe ein Datum) – sonst fehlte nach dem Neuladen „nach Prüffrage von Hand“ */
const isoOrNull = (value: unknown): string | null => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  return typeof value === "string" && value && !Number.isNaN(new Date(value).getTime()) ? value : null;
};

/** Alle Antworten, die ein Mensch gesetzt hat – mit Person und Zeit, soweit bekannt. */
export function handAnswersOf(answers: unknown): HandAnswer[] {
  return Object.entries(recordOf(answers)).flatMap(([key, value]) => {
    const item = recordOf(value); if (item.by !== "hand") return [];
    const userId = Number(item.byUserId);
    return [{ key, userId: Number.isInteger(userId) && userId > 0 ? userId : null, at: isoOrNull(item.at) }];
  });
}

/** Hat eine Antwort von Hand die Entscheidung gebracht? Dann diese Antwort (gleiche Zeit wie decidedAt, höchstens 2 Sekunden Abstand) – sonst null. */
export function handDecision(call: { decidedBy?: string | null; decidedAt?: Date | string | null; qualificationAnswers?: unknown }): HandAnswer | null {
  if (call.decidedBy !== "automatisch" || !call.decidedAt) return null;
  const decided = new Date(call.decidedAt).getTime(); if (Number.isNaN(decided)) return null;
  return handAnswersOf(call.qualificationAnswers).filter((item) => item.at && Math.abs(new Date(item.at).getTime() - decided) <= 2000)
    .sort((a, b) => new Date(b.at!).getTime() - new Date(a.at!).getTime())[0] ?? null;
}

/** Hinter dem Ergebnis statt „automatisch“: „nach Prüffrage von Hand (Name)“. */
export const handDecisionText = (name: string | null | undefined): string => `nach Prüffrage von Hand${name ? ` (${name})` : ""}`;
/** Bei der Frage: „von Hand geändert · Name · KI: Nein“ – „von Hand gesetzt“, wenn die Antwort der KI dieselbe ist (oder keine bekannt ist). */
export function handAnswerText(input: { name?: string | null; aiAnswer?: string | null; changed: boolean }): string {
  const ai = input.aiAnswer === "ja" ? "Ja" : input.aiAnswer === "nein" ? "Nein" : input.aiAnswer === "unklar" ? "Unklar" : input.aiAnswer === null ? "keine Antwort" : undefined;
  return `von Hand ${input.changed ? "geändert" : "gesetzt"}${input.name ? ` · ${input.name}` : ""}${input.changed && ai ? ` · KI: ${ai}` : ""}`;
}
