/**
 * v549 (Wunsch vom 23.12., 11:00) – Zusammenfassung eines Gesprächs zum Herunterladen: worum es ging, was besprochen und vereinbart wurde und die
 * Angaben des Kunden – ohne Aufnahme, Abschrift, Agent, Bewertung, KI und Opt-in (Regeln und Filter: shared/call-summary.ts; das PDF baut der Browser).
 * Den Text schreibt die KI aus der Abschrift (eigene, strenge Regeln – die Bewertung der Gespräche bleibt, wie sie ist). Er wird am Gespräch
 * gespeichert (Spalte downloadSummary) und nur neu geschrieben, wenn sich Abschrift oder Zusammenfassung ändern. Ohne KI-Schlüssel oder bei
 * einem Fehler der KI: die Zusammenfassung der Auswertung (Satz für Satz gefiltert) und die Merkmale des Gesprächs.
 * Kunde und Angaben kommen jedes Mal frisch aus den Lead-Daten des Gesprächs (wie „Lead-Daten prüfen“) – ohne Telefon, E-Mail und Straße.
 */
import { and, eq } from "drizzle-orm";
import { callRecords, leadCategories, leads } from "../drizzle/schema";
import { CALL_SUMMARY_NOT_READY, CALL_SUMMARY_SCHEMA, CALL_SUMMARY_SYSTEM, fallbackSummaryText, readStoredSummary, safeSummaryText, summaryCustomer, summaryDetails, summarySourceKey, type CallSummaryDownload, type CallSummaryText, type StoredCallSummary } from "../shared/call-summary";
import { invokeLLM } from "./_core/llm";
import { callLeadData } from "./call-qa";
import type { Db } from "./lead-pipeline";

/** Text der KI – null ohne Schlüssel, bei einem Fehler oder wenn nach dem Filtern nichts übrig bleibt */
export async function aiCallSummaryText(transcript: string, topic: string | null): Promise<CallSummaryText | null> {
  if (!process.env.ANTHROPIC_API_KEY || !transcript.trim()) return null;
  try {
    const user = `${topic ? `Thema der Anfrage: ${topic}\n` : ""}Gespräch:\n"""\n${transcript.slice(0, 40_000)}\n"""`;
    const response = await invokeLLM({ model: "fast", maxTokens: 900, purpose: "zusammenfassung_download", messages: [{ role: "system", content: CALL_SUMMARY_SYSTEM }, { role: "user", content: user }], outputSchema: CALL_SUMMARY_SCHEMA });
    const text = safeSummaryText(JSON.parse(response.choices[0]?.message.content ?? "{}") as Record<string, unknown>);
    return text.summary || text.points.length ? text : null;
  } catch (error) {
    console.error("[Gespräche] Zusammenfassung zum Herunterladen:", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function callSummaryDownload(db: Db, tenantId: number, callId: number): Promise<CallSummaryDownload> {
  const call = (await db.select({ id: callRecords.id, transcript: callRecords.transcript, summary: callRecords.summary, startedAt: callRecords.startedAt, createdAt: callRecords.createdAt, leadId: callRecords.leadId, leadCategoryId: callRecords.leadCategoryId, downloadSummary: callRecords.downloadSummary }).from(callRecords).where(and(eq(callRecords.id, callId), eq(callRecords.tenantId, tenantId))).limit(1))[0];
  if (!call) throw new Error("Das Gespräch wurde nicht gefunden.");
  if (!call.transcript?.trim() && !call.summary?.trim()) throw new Error(CALL_SUMMARY_NOT_READY);
  const lead = call.leadId ? (await db.select({ categoryId: leads.categoryId }).from(leads).where(and(eq(leads.id, call.leadId), eq(leads.tenantId, tenantId))).limit(1))[0] : undefined;
  const categoryId = lead?.categoryId ?? call.leadCategoryId ?? null;
  const topic = categoryId ? (await db.select({ name: leadCategories.name }).from(leadCategories).where(and(eq(leadCategories.id, categoryId), eq(leadCategories.tenantId, tenantId))).limit(1))[0]?.name ?? null : null;
  const key = summarySourceKey(call);
  let stored: StoredCallSummary | null = readStoredSummary(call.downloadSummary, key);
  // neu schreiben: noch keiner, Abschrift geändert – oder bisher nur die Kurzfassung und die KI ist jetzt da
  if (!stored || (stored.source === "kurzfassung" && Boolean(process.env.ANTHROPIC_API_KEY) && Boolean(call.transcript?.trim()))) {
    const ai = call.transcript ? await aiCallSummaryText(call.transcript, topic) : null;
    const next: StoredCallSummary = { ...(ai ?? fallbackSummaryText(call)), key, source: ai ? "ki" : "kurzfassung", at: new Date().toISOString() };
    if (!stored || next.source === "ki") { await db.update(callRecords).set({ downloadSummary: next } as never).where(and(eq(callRecords.id, call.id), eq(callRecords.tenantId, tenantId))); stored = next; }
  }
  const data = await callLeadData(db, tenantId, callId);
  const at = call.startedAt ?? call.createdAt ?? null;
  return { callId: call.id, at: at ? new Date(at).toISOString() : null, topic, customer: summaryCustomer(data.fields), summary: stored.summary, points: stored.points, agreed: stored.agreed, details: summaryDetails(data.fields), source: stored.source };
}
