import type { Store } from "./store";

/**
 * v577 – Vorschau wie am Server (server/call-qa.ts, listCalls mit `failedOpen`): Bild vom 29.12., 15:42 („ich will das hier als Liste haben, wo ich alle
 * Leads so sehe wie die bei Freigegeben etc. – die Fehlgeschlagenen genau so anzeigen“). Ist der Knopf „Fehlgeschlagene Gespräche“ an, zeigt die Liste nur
 * fehlgeschlagene Gespräche, die nicht als erledigt markiert sind – dieselben Filter (Zeitraum, Kampagne, Agent, Kategorien, Suche) wie sonst.
 */
type Row = Record<string, any>;
type Handler = (input: any) => unknown;

export function registerFailedCallFilter(env: { procedures: Record<string, Handler>; store: () => Store }): void {
  const listCalls = env.procedures["leadops.listCalls"];
  if (!listCalls) return;
  env.procedures["leadops.listCalls"] = async (input: Row | null | undefined) => {
    if (!input?.failedOpen) return listCalls(input);
    const limit = Math.max(1, Math.min(1000, Number(input.limit) || 200));
    const result = await listCalls({ ...input, failedOpen: null, decision: null, byHand: null, limit: 1000 });
    if (!Array.isArray(result)) return result;
    const stored = new Map(((env.store().tables as unknown as Record<string, Row[]>).callRecords ?? []).map((row) => [Number(row.id), row]));
    return (result as Row[]).filter((row) => { const call = stored.get(Number(row.id)) ?? row; return call.status === "fehlgeschlagen" && !call.failedDoneAt; }).slice(0, limit);
  };
}
