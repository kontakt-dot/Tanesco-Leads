/**
 * v565 – Rückmeldungen von Käufern an /api/reclaim speichern und als Liste zeigen (siehe shared/reclaim-log.ts).
 * Gespeichert: Zeit, Käufer-Konto, Lead (wenn gefunden), was als Lead-Nummer kam, Grund wie gesendet, Ergebnis. Nie: Kommentar, Token, Angaben aus dem Lead.
 */
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { leads, reclaimLog } from "../drizzle/schema";
import { RECLAIM_LOG_KEEP_DAYS, RECLAIM_LOG_SHOWN, reclaimOutcomeOf, type ReclaimLogView, type ReclaimOutcome } from "../shared/reclaim-log";
import type { Db } from "./lead-pipeline";

export type ReclaimLogEntry = { tenantId: number; membershipId: number | null; leadId: number | null; leadRef: string | null; reason: string | null; httpStatus: number; outcome: ReclaimOutcome; claimId: number | null };
const clip = (value: string | null, max: number) => { const text = (value ?? "").replace(/[\u0000-\u001f]/g, " ").trim(); return text ? text.slice(0, max) : null; };

/** Eine Rückmeldung speichern – und Einträge dieses Käufers, die älter als 180 Tage sind, löschen */
export async function logReclaim(db: Db, entry: ReclaimLogEntry): Promise<void> {
  await db.insert(reclaimLog).values({ ...entry, leadRef: clip(entry.leadRef, 64), reason: clip(entry.reason, 80) });
  const old = new Date(Date.now() - RECLAIM_LOG_KEEP_DAYS * 86_400_000);
  await db.delete(reclaimLog).where(and(eq(reclaimLog.tenantId, entry.tenantId), entry.membershipId === null ? isNull(reclaimLog.membershipId) : eq(reclaimLog.membershipId, entry.membershipId), lt(reclaimLog.createdAt, old)));
}

/** Die letzten Rückmeldungen eines Käufers (neueste oben) */
export async function reclaimLogFor(db: Db, tenantId: number, membershipId: number, limit = RECLAIM_LOG_SHOWN): Promise<ReclaimLogView> {
  const where = and(eq(reclaimLog.tenantId, tenantId), eq(reclaimLog.membershipId, membershipId));
  const rows = await db.select({ id: reclaimLog.id, at: reclaimLog.createdAt, leadId: reclaimLog.leadId, leadRef: reclaimLog.leadRef, leadPublicId: leads.publicId, reason: reclaimLog.reason, outcome: reclaimLog.outcome, httpStatus: reclaimLog.httpStatus, claimId: reclaimLog.claimId })
    .from(reclaimLog).leftJoin(leads, and(eq(leads.id, reclaimLog.leadId), eq(leads.tenantId, tenantId))).where(where).orderBy(desc(reclaimLog.createdAt), desc(reclaimLog.id)).limit(Math.max(1, Math.min(200, limit)));
  const total = Number((await db.select({ count: sql<number>`COUNT(*)` }).from(reclaimLog).where(where))[0]?.count ?? 0);
  return { rows: rows.map((row) => ({ ...row, at: new Date(row.at).toISOString(), leadPublicId: row.leadPublicId ?? null, outcome: reclaimOutcomeOf(row.outcome) })), total, shown: rows.length };
}
