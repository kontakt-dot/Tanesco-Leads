/**
 * v444 – Sammlung, wo Mensch und KI nicht übereinstimmen (shared/call-ai-feedback.ts erklärt die drei Arten). Eine Zeile je Gespräch und Art
 * (bei Prüffragen je Frage): Entscheidet jemand später noch einmal, wird die Zeile angepasst; stimmt er der KI wieder zu, verschwindet sie.
 */
import { and, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { callAiFeedback, callRecords, leadCategories, partnerTransactions, users } from "../drizzle/schema";
import { CHOICE_TEXT, FEEDBACK_REASONS, NOTE_MIN, aiViewOf, filterFeedback, isAiCheck, isFeedbackReason, reasonForQuestion, reasonFromAiNote, stornoCompare, summarizeFeedback, type AiViewSource, type CallChoice, type FeedbackKind } from "../shared/call-ai-feedback";
import { agreementPercent } from "../shared/call-training";
import type { CallRecord } from "../drizzle/schema";
import type { Db } from "./lead-pipeline";

type Snapshot = Pick<CallRecord, "id" | "agentName" | "campaign"> & { leadCategoryId?: number | null; /** v484: Grund der KI („K.-o.: … = Nein“) – für die Spalte „Begründung der KI“ */ nextStep?: string | null; /** v573 (A9): ihr erster Grund */ aiFirstNextStep?: string | null };
/** v573 (A9 – „17-mal steht ‚Alle 9 entscheidenden Fragen erfüllt‘, obwohl die KI zurückgewiesen hat“): der erste Grund der KI – nicht der nach einer Prüffrage von Hand */
const aiReasonOf = (call: Snapshot) => call.aiFirstNextStep?.trim().slice(0, 1000) || call.nextStep?.trim().slice(0, 1000) || null;
const snapshotOf = (call: Snapshot) => ({ agentName: call.agentName?.slice(0, 160) ?? null, campaign: call.campaign?.slice(0, 160) ?? null, categoryId: call.leadCategoryId ?? null });

/** `firstOnly`: nur beim ersten Eintrag (v484: Begründung der KI und der Grund von selbst – später nicht überschreiben) */
async function upsert(db: Db, tenantId: number, where: { callId: number; kind: FeedbackKind; questionKey?: string | null; userId?: number | null }, values: Record<string, unknown> | null, firstOnly: Record<string, unknown> = {}) {
  const conditions = [eq(callAiFeedback.tenantId, tenantId), eq(callAiFeedback.callId, where.callId), eq(callAiFeedback.kind, where.kind)];
  if (where.questionKey) conditions.push(eq(callAiFeedback.questionKey, where.questionKey));
  if (where.userId) conditions.push(eq(callAiFeedback.userId, where.userId));
  const existing = (await db.select({ id: callAiFeedback.id }).from(callAiFeedback).where(and(...conditions)).orderBy(desc(callAiFeedback.id)).limit(1))[0];
  if (!values) { if (existing) await db.delete(callAiFeedback).where(eq(callAiFeedback.id, existing.id)); return null; }
  if (existing) { await db.update(callAiFeedback).set({ ...values, status: "offen", handledAt: null, handledByUserId: null }).where(eq(callAiFeedback.id, existing.id)); return existing.id; }
  const inserted = await db.insert(callAiFeedback).values({ tenantId, callId: where.callId, kind: where.kind, questionKey: where.questionKey ?? null, ...firstOnly, ...values } as never);
  return Number((inserted as unknown as [{ insertId?: number }])[0]?.insertId ?? 0) || null;
}

/** Entscheidung von Hand: anders als die KI → Zeile (mit Grund und Notiz, falls da); wieder einig → Zeile weg. */
export async function recordDecisionFeedback(db: Db, tenantId: number, call: Snapshot & AiViewSource, userId: number | null, decision: CallChoice, input?: { reason?: string | null; note?: string | null; /** v513 */ aiCheck?: string | null } | null) {
  const ai = aiViewOf(call);
  if (!ai || ai === decision) return upsert(db, tenantId, { callId: call.id, kind: "entscheidung" }, null);
  // v496 (Punkt 11): ohne gewählten Grund steht der Grund aus der Begründung der KI da (z. B. K.-o. „Umsetzung in 6 Monaten“ → „Zeitrahmen falsch erkannt“)
  return upsert(db, tenantId, { callId: call.id, kind: "entscheidung" }, { userId, aiValue: ai, humanValue: decision, reason: isFeedbackReason(input?.reason) ? input!.reason : reasonFromAiNote(aiReasonOf(call)), note: input?.note?.trim().slice(0, 1000) || null, aiCheck: isAiCheck(input?.aiCheck) ? input!.aiCheck : null /* v513: stimmt der Grund der KI? */, ...snapshotOf(call) }, { aiNote: aiReasonOf(call) });
}

/** Prüffrage von Hand geändert: Antwort der KI → Antwort des Menschen (die Antwort der KI bleibt so erhalten). Wieder wie die KI → Zeile weg. */
export async function recordAnswerFeedback(db: Db, tenantId: number, call: Snapshot, userId: number | null, question: { key: string; label: string }, aiAnswer: string | null, answer: string, note?: string | null, /** v484: Beleg der KI zu dieser Frage */ aiNote?: string | null) {
  if ((aiAnswer ?? "keine") === answer) return upsert(db, tenantId, { callId: call.id, kind: "prueffrage", questionKey: question.key }, null);
  // v484: Grund von selbst aus der Frage (z. B. „Firmenname nicht erkannt“) und der Beleg der KI – beides nur beim ersten Eintrag
  return upsert(db, tenantId, { callId: call.id, kind: "prueffrage", questionKey: question.key }, { userId, questionLabel: question.label.slice(0, 300), aiValue: aiAnswer ?? "keine", humanValue: answer, note: note?.trim().slice(0, 1000) || null, ...snapshotOf(call) }, { reason: reasonForQuestion(question, aiNote) /* v513: beim Aroundhome-Satz entscheidet der Beleg der KI */, aiNote: aiNote?.trim().slice(0, 1000) || null });
}
/** Die Antwort der KI zu einer Frage – auch nachdem sie von Hand geändert wurde (aus der Sammlung). */
export async function aiAnswerOf(db: Db, tenantId: number, callId: number, key: string): Promise<string | null | undefined> {
  const row = (await db.select({ aiValue: callAiFeedback.aiValue }).from(callAiFeedback).where(and(eq(callAiFeedback.tenantId, tenantId), eq(callAiFeedback.callId, callId), eq(callAiFeedback.kind, "prueffrage"), eq(callAiFeedback.questionKey, key))).limit(1))[0];
  return row ? (row.aiValue === "keine" ? null : row.aiValue) : undefined;
}

/** Einspruch des Agenten (oder einer Prüferin ohne Entscheidung): „Ich sehe das anders“ – je Person eine Zeile je Gespräch. */
export async function addAgentFeedback(db: Db, tenantId: number, userId: number, call: Snapshot & AiViewSource, input: { opinion: CallChoice; reason: string; note: string }) {
  if (!isFeedbackReason(input.reason)) throw new Error("Bitte wähle, woran die KI falsch lag.");
  if (input.note.trim().length < NOTE_MIN) throw new Error("Bitte schreib kurz dazu, warum (ein Satz reicht).");
  const ai = aiViewOf(call) ?? ((call.decision as CallChoice | null) ?? null);
  await upsert(db, tenantId, { callId: call.id, kind: "agent", userId }, { userId, aiValue: ai, humanValue: input.opinion, reason: input.reason, note: input.note.trim().slice(0, 1000), ...snapshotOf(call) }, { aiNote: aiReasonOf(call) });
  return { success: true as const };
}

/** Notiz (und Grund) zu einer Zeile ergänzen oder ändern – z. B. warum eine Prüffrage anders beantwortet wurde. Agenten nur ihre eigenen. Danach wieder „offen“. */
export async function noteFeedback(db: Db, tenantId: number, userId: number, id: number, input: { reason?: string | null; note: string; /** v513 */ aiCheck?: string | null }, options: { onlyOwn?: boolean } = {}) {
  const row = (await db.select({ id: callAiFeedback.id, userId: callAiFeedback.userId }).from(callAiFeedback).where(and(eq(callAiFeedback.tenantId, tenantId), eq(callAiFeedback.id, id))).limit(1))[0];
  if (!row || (options.onlyOwn && row.userId !== userId)) throw new Error("Diese Notiz gibt es nicht (mehr).");
  if (input.reason && !isFeedbackReason(input.reason)) throw new Error("Diesen Grund gibt es nicht.");
  const note = input.note.trim().slice(0, 1000);
  if (note.length < NOTE_MIN) throw new Error("Bitte schreib kurz dazu, warum (ein Satz reicht).");
  await db.update(callAiFeedback).set({ note, ...(input.reason !== undefined ? { reason: input.reason || null } : {}), ...(input.aiCheck !== undefined ? { aiCheck: isAiCheck(input.aiCheck) ? input.aiCheck : null } : {}) /* v513 */, userId: row.userId ?? userId, status: "offen", handledAt: null, handledByUserId: null }).where(eq(callAiFeedback.id, row.id));
  return { success: true as const };
}

export type FeedbackFilter = { days?: number | null; kind?: FeedbackKind | null; reason?: string | null; status?: "offen" | "erledigt" | null; search?: string | null };

/**
 * Übersicht „KI-Abweichungen“: die Zahlen für den Zeitraum (alle Arten, offen und erledigt) und die Liste nach den Filtern (neueste zuerst),
 * dazu, wie oft Mensch und KI bei Entscheidungen von Hand einig waren.
 */
export async function feedbackOverview(db: Db, tenantId: number, filter: FeedbackFilter = {}, now = new Date()) {
  const since = filter.days ? new Date(now.getTime() - filter.days * 86_400_000) : null;
  const rows = await db.select({ row: callAiFeedback, author: users.name, categoryName: leadCategories.name, phone: callRecords.phone, startedAt: callRecords.startedAt, decision: callRecords.decision, nextStep: sql<string | null>`coalesce(${callRecords.aiFirstNextStep}, ${callRecords.nextStep})` /* v573 (A9) */ })
    .from(callAiFeedback).leftJoin(users, eq(users.id, callAiFeedback.userId)).leftJoin(leadCategories, eq(leadCategories.id, callAiFeedback.categoryId)).leftJoin(callRecords, eq(callRecords.id, callAiFeedback.callId))
    .where(and(eq(callAiFeedback.tenantId, tenantId), ...(since ? [gte(callAiFeedback.createdAt, since)] : []))).orderBy(desc(callAiFeedback.createdAt), desc(callAiFeedback.id)).limit(5000);
  // v484: ältere Zeilen ohne gemerkte Begründung – bei Entscheidungen der Grund am Gespräch (den ändert eine Entscheidung von Hand nicht)
  const all = rows.map(({ row, author, categoryName, phone, startedAt, decision, nextStep }) => ({ ...row, aiNote: row.aiNote ?? (row.kind !== "prueffrage" ? nextStep ?? null : null), author: author ?? null, categoryName: categoryName ?? null, phone: phone ?? null, startedAt: startedAt ?? null, callDecision: decision ?? null }));
  const list = filterFeedback(all, filter).slice(0, 500);
  // Entscheidungen von Hand im Zeitraum: einig mit dem Vorschlag der KI?
  const decided = await db.select({ ai: sql<string | null>`coalesce(${callRecords.aiFirstDecision}, ${callRecords.aiDecision})`, decision: callRecords.decision }).from(callRecords)
    .where(and(eq(callRecords.tenantId, tenantId), eq(callRecords.decidedBy, "manuell"), isNotNull(callRecords.reviewedAt), ...(since ? [gte(callRecords.reviewedAt, since)] : [])));
  const compared = decided.filter((row) => row.ai); const agreed = compared.filter((row) => row.ai === row.decision).length;
  // v484: Storno-Quote – gegen die KI freigegebene Leads im Vergleich zu denen, die die KI selbst freigegeben hätte (freigegeben im Zeitraum)
  const [released, cancelled] = await Promise.all([
    db.select({ ai: sql<string | null>`coalesce(${callRecords.aiFirstDecision}, ${callRecords.aiDecision})`, decision: callRecords.decision, leadId: callRecords.leadId }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), eq(callRecords.decision, "freigegeben"), isNotNull(callRecords.leadId), ...(since ? [gte(callRecords.decidedAt, since)] : []))),
    db.select({ leadId: partnerTransactions.leadId }).from(partnerTransactions).where(and(eq(partnerTransactions.tenantId, tenantId), eq(partnerTransactions.status, "cancelled"))),
  ]);
  const storno = stornoCompare(released, new Set(cancelled.map((row) => row.leadId).filter((id): id is number => typeof id === "number")));
  return { rows: list, matching: filterFeedback(all, filter).length, stats: { ...summarizeFeedback(all), decided: compared.length, agreed, agreement: agreementPercent(agreed, compared.length), storno }, reasons: FEEDBACK_REASONS, choices: CHOICE_TEXT };
}

export async function setFeedbackStatus(db: Db, tenantId: number, userId: number, ids: number[], status: "offen" | "erledigt") {
  if (!ids.length) return { success: true as const, changed: 0 };
  await db.update(callAiFeedback).set({ status, handledByUserId: status === "erledigt" ? userId : null, handledAt: status === "erledigt" ? new Date() : null }).where(and(eq(callAiFeedback.tenantId, tenantId), inArray(callAiFeedback.id, ids)));
  return { success: true as const, changed: ids.length };
}

/** Die Notizen zu einem Gespräch (im Gespräch unten). Agenten sehen nur ihre eigenen. */
export async function feedbackForCall(db: Db, tenantId: number, callId: number, onlyUserId?: number | null) {
  const rows = await db.select({ row: callAiFeedback, author: users.name }).from(callAiFeedback).leftJoin(users, eq(users.id, callAiFeedback.userId))
    .where(and(eq(callAiFeedback.tenantId, tenantId), eq(callAiFeedback.callId, callId), ...(onlyUserId ? [eq(callAiFeedback.userId, onlyUserId)] : []))).orderBy(desc(callAiFeedback.createdAt));
  return rows.map(({ row, author }) => ({ id: row.id, kind: row.kind, questionKey: row.questionKey, questionLabel: row.questionLabel, aiValue: row.aiValue, humanValue: row.humanValue, reason: row.reason, note: row.note, aiCheck: row.aiCheck ?? null /* v513 */, status: row.status, author: author ?? null, createdAt: row.createdAt }));
}
