/**
 * v441 – „Freigabe planen“ (Wunsch vom 04.12.: „… dass bei Freigeben ein Timer mit eingebaut wird, wann der Lead freigegeben wird – Uhrzeit,
 * Tag, Datum“; auf die Rückfrage: „Beides“). Die Qualitätskontrolle oder ein Admin wählt Tag und Uhrzeit. Bis dahin bleibt alles stehen
 * (kein Lead, keine Auslieferung). Zur Zeit gibt der Takt (jede Minute) das Gespräch frei – genau wie „Freigeben“ von Hand, im Namen dessen,
 * der geplant hat. Eine Entscheidung von Hand vorher hebt den Plan auf. Klappt die Freigabe nicht, steht der Grund am Gespräch.
 */
import { and, asc, eq, isNotNull, lte } from "drizzle-orm";
import { callRecords } from "../drizzle/schema";
import { PLANNED_RELEASE_NOTE, berlinMoment, planWindowError } from "../shared/call-release";
import { hasHeard } from "./call-training";
import type { Db } from "./lead-pipeline";

export async function planCallRelease(db: Db, tenantId: number, userId: number, input: { callId: number; at: Date; note?: string | null }, options: { mayDecideUnheard?: boolean; now?: Date } = {}) {
  const call = (await db.select().from(callRecords).where(and(eq(callRecords.id, input.callId), eq(callRecords.tenantId, tenantId))).limit(1))[0];
  if (!call) throw new Error("Gespräch wurde nicht gefunden.");
  if (call.decision === "freigegeben") throw new Error("Das Gespräch ist schon freigegeben.");
  if (call.status === "ohne_einwilligung") throw new Error("Ohne Einwilligung zur Aufnahme kann das Gespräch nicht freigegeben werden.");
  // wie bei „Freigeben“: Wer nicht Inhaber oder Admin ist, plant erst, wenn er die ganze Aufnahme gehört hat
  if (call.recordingUrl && !options.mayDecideUnheard && !(await hasHeard(db, tenantId, call.id, userId))) throw new Error("Bitte das Gespräch erst anhören – die ganze Aufnahme (100 %). Danach kannst du die Freigabe planen.");
  const problem = planWindowError(input.at, options.now ?? new Date()); if (problem) throw new Error(problem);
  await db.update(callRecords).set({ plannedReleaseAt: input.at, plannedReleaseBy: userId, plannedReleaseNote: input.note?.trim().slice(0, 500) || null, plannedReleaseError: null }).where(eq(callRecords.id, call.id));
  return { success: true as const, at: input.at.toISOString(), label: berlinMoment(input.at) };
}

export async function cancelCallRelease(db: Db, tenantId: number, callId: number) {
  const call = (await db.select({ id: callRecords.id }).from(callRecords).where(and(eq(callRecords.id, callId), eq(callRecords.tenantId, tenantId))).limit(1))[0];
  if (!call) throw new Error("Gespräch wurde nicht gefunden.");
  await db.update(callRecords).set({ plannedReleaseAt: null, plannedReleaseBy: null, plannedReleaseNote: null, plannedReleaseError: null }).where(eq(callRecords.id, call.id));
  return { success: true as const };
}

/** Fällige Freigaben ausführen (Takt jede Minute). Nie rückwirkend: nur Gespräche, für die jemand eine Freigabe geplant hat. */
export async function runPlannedReleases(db: Db, now = new Date()): Promise<{ released: number; failed: number }> {
  const due = await db.select({ id: callRecords.id, tenantId: callRecords.tenantId, decision: callRecords.decision, by: callRecords.plannedReleaseBy, note: callRecords.plannedReleaseNote, at: callRecords.plannedReleaseAt })
    .from(callRecords).where(and(isNotNull(callRecords.plannedReleaseAt), lte(callRecords.plannedReleaseAt, now))).orderBy(asc(callRecords.plannedReleaseAt)).limit(50);
  let released = 0; let failed = 0;
  const { reviewCall } = await import("./call-qa");
  for (const row of due) {
    // sicher stellen, dass derselbe Plan nicht zweimal läuft (zwei Takte gleichzeitig): erst den Plan abräumen, dann freigeben
    const taken = await db.update(callRecords).set({ plannedReleaseAt: null }).where(and(eq(callRecords.id, row.id), eq(callRecords.plannedReleaseAt, row.at!)));
    if (!Number((taken as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 1)) continue;
    if (row.decision === "freigegeben" || !row.by) { await db.update(callRecords).set({ plannedReleaseBy: null, plannedReleaseNote: null }).where(eq(callRecords.id, row.id)); continue; }
    try {
      await reviewCall(db, row.tenantId, row.by, { callId: row.id, decision: "freigegeben", note: row.note || `${PLANNED_RELEASE_NOTE} (${berlinMoment(row.at!)})` }, { mayDecideUnheard: true });
      released += 1;
    } catch (error) {
      failed += 1;
      await db.update(callRecords).set({ plannedReleaseError: `${berlinMoment(row.at!)}: ${error instanceof Error ? error.message : "unbekannter Fehler"}`.slice(0, 300) }).where(eq(callRecords.id, row.id));
    }
  }
  return { released, failed };
}
