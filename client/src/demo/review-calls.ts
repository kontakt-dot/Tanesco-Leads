/**
 * v572 – Vorschau wie am Server (server/routers.ts, reviewCalls): die ausgewählten Gespräche nacheinander entscheiden – jedes über dieselbe Entscheidung
 * wie ein einzelnes (leadops.reviewCall der Vorschau); was nicht geht, kommt mit Grund zurück.
 */
type Handler = (input: any) => unknown;
type Decision = "freigegeben" | "pruefen" | "zurueckgewiesen";
const WORD: Record<Decision, string> = { freigegeben: "freigegeben", pruefen: "zur Prüfung", zurueckgewiesen: "zurückgewiesen" };

export function registerReviewCalls(env: { procedures: Record<string, Handler> }): void {
  env.procedures["leadops.reviewCalls"] = async (input: { callIds: number[]; decision: Decision }) => {
    const results: Array<{ callId: number; ok: boolean; message: string }> = [];
    for (const callId of Array.from(new Set(input.callIds ?? []))) {
      try { await env.procedures["leadops.reviewCall"]({ callId, decision: input.decision }); results.push({ callId, ok: true, message: WORD[input.decision] }); }
      catch (error) { results.push({ callId, ok: false, message: error instanceof Error ? error.message : "Nicht entschieden." }); }
    }
    const done = results.filter((row) => row.ok).length;
    return { decision: input.decision, done, failed: results.length - done, results };
  };
}
