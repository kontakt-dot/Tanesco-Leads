/**
 * v547 – Spiegel des Servers in der Vorschau (Wunsch vom 22.12., 19:39: „… Es muss aber immer dabei stehen, dass quasi das manuell geändert wurde.
 * Bei beiden, bei Admins und bei der QC-Kontrolle.“): Eine Antwort von Hand bekommt wer und wann (shared/hand-answers.ts). Gibt sie das Ergebnis,
 * bekommt decidedAt dieselbe Zeit. Das Gespräch zeigt die Antworten von Hand mit Namen und „nach Prüffrage von Hand (Name)“ statt „automatisch“,
 * die Liste „· Prüffrage von Hand“.
 */
import { handAnswersOf, handDecision } from "../../../shared/hand-answers";
import type { Row, Store } from "./store";

type Handler = (input: any) => unknown;
type Env = { store: () => Store; userId: () => number | null; procedures: Record<string, Handler> };

export function registerHandAnswers(env: Env): void {
  const T = () => env.store().tables;
  const callRow = (id: unknown): Row | undefined => T().callRecords.find((row) => row.id === Number(id));
  /** wer gerade handelt – bei „Als … ansehen“ die Person, als die man unterwegs ist (wie ctx.user am Server); „auth.me“ kennt sie */
  const actingUserId = async (): Promise<number | null> => { const me = await env.procedures["auth.me"]?.(undefined) as { id?: unknown } | null | undefined; const id = Number(me?.id); return Number.isInteger(id) && id > 0 ? id : env.userId(); };
  const nameOf = (userId: number | null): string | null => { if (!userId) return null; const user = T().users.find((row) => row.id === userId); return user ? String(user.name ?? "").trim() || null : null; };

  const answer = env.procedures["leadops.setCallQualificationAnswer"];
  if (answer) env.procedures["leadops.setCallQualificationAnswer"] = async (input: { callId?: number; key?: string } | null | undefined) => {
    const before = callRow(input?.callId); const manualBefore = before?.decidedBy === "manuell";
    const result = await answer(input) as Row | null | undefined;
    const row = callRow(input?.callId); const key = String(input?.key ?? "");
    if (row && key) {
      const at = new Date(); const answers = { ...((row.qualificationAnswers ?? {}) as Record<string, Record<string, unknown>>) }; const who = await actingUserId();
      if (answers[key]) answers[key] = { ...answers[key], by: "hand", ...(who ? { byUserId: who } : {}), at: at.toISOString() };
      row.qualificationAnswers = answers;
      // wie am Server (setQualificationAnswer): ohne Einarbeitung und ohne Entscheidung von Hand entscheidet die Antwort neu – decidedAt bekommt die Zeit der Antwort
      if (!manualBefore && result?.training !== true && row.decidedBy === "automatisch") row.decidedAt = at;
    }
    return result;
  };

  const getCall = env.procedures["leadops.getCall"];
  if (getCall) env.procedures["leadops.getCall"] = async (input: unknown) => {
    const result = await getCall(input) as Row | null | undefined; if (!result || typeof result !== "object") return result;
    const hand = handAnswersOf(result.qualificationAnswers); const byHand = handDecision(result as never);
    return { ...result, handAnswers: hand.map((item) => ({ key: item.key, name: nameOf(item.userId), at: item.at })), decidedByHand: byHand ? { name: nameOf(byHand.userId), at: byHand.at } : null };
  };

  const listCalls = env.procedures["leadops.listCalls"];
  if (listCalls) env.procedures["leadops.listCalls"] = async (input: unknown) => {
    const result = await listCalls(input); if (!Array.isArray(result)) return result;
    return (result as Row[]).map((row) => { const stored = callRow(row.id); return { ...row, handDecided: Boolean(stored && handDecision(stored as never)) }; });
  };
}
