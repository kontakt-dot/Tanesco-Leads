/**
 * v549 (Wunsch vom 23.12., 11:00) – Spiegel von server/call-summary-download.ts in der Vorschau: „Zusammenfassung herunterladen“.
 * Die Vorschau hat keine KI – sie nimmt, was der Server ohne KI nimmt: die Zusammenfassung der Auswertung (Satz für Satz gefiltert) und die
 * Merkmale des Gesprächs. Kunde und Angaben kommen aus „Lead-Daten prüfen“ (leadops.callLeadData). Verborgene Kontaktdaten der
 * Qualitätskontrolle verbirgt callProcedure wie bei jeder Abfrage (maskContacts).
 */
import { CALL_SUMMARY_NOT_READY, fallbackSummaryText, summaryCustomer, summaryDetails, type CallSummaryDownload } from "../../../shared/call-summary";
import type { Store } from "./store";

type Handler = (input: any) => unknown;
type Env = { store: () => Store; tenantId: () => number; procedures: Record<string, Handler> };
type Field = Parameters<typeof summaryDetails>[0][number];

export function registerCallSummary(env: Env): void {
  env.procedures["leadops.callSummaryDownload"] = async (input: { callId?: number } | null | undefined): Promise<CallSummaryDownload> => {
    const T = env.store().tables; const callId = Number(input?.callId);
    const call = T.callRecords.find((row) => row.id === callId && (row.tenantId === undefined || row.tenantId === null || row.tenantId === env.tenantId()));
    if (!call) throw new Error("Das Gespräch wurde nicht gefunden.");
    const transcript = typeof call.transcript === "string" ? call.transcript : ""; const summary = typeof call.summary === "string" ? call.summary : "";
    if (!transcript.trim() && !summary.trim()) throw new Error(CALL_SUMMARY_NOT_READY);
    const lead = call.leadId ? T.leads.find((row) => row.id === call.leadId) : undefined;
    const categoryId = (lead?.categoryId ?? call.leadCategoryId ?? null) as number | null;
    const topic = categoryId ? String(T.leadCategories.find((row) => row.id === categoryId)?.name ?? "").trim() || null : null;
    const data = await env.procedures["leadops.callLeadData"]?.({ callId }) as { fields?: Field[] } | undefined;
    const fields = Array.isArray(data?.fields) ? data!.fields : [];
    const at = (call.startedAt ?? call.createdAt ?? null) as Date | string | null;
    return { callId, at: at && !Number.isNaN(new Date(at).getTime()) ? new Date(at).toISOString() : null, topic, customer: summaryCustomer(fields), ...fallbackSummaryText({ summary, transcript }), details: summaryDetails(fields), source: "kurzfassung" };
  };
}
