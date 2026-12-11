/**
 * Einarbeitung (v410): Die KI bewertet weiter, entscheidet aber nichts selbst. Jedes neue Gespräch wartet „Zur Prüfung“, bis jemand es
 * angehört und von Hand entschieden hat (Regeln und Rechnen in shared/call-training.ts).
 *
 * Hier: wer welches Gespräch wie weit angehört hat (abgespielte Stellen je Gespräch und Person), die Warteschlange, die Zahlen für die Karte
 * „Einarbeitung“ über der Gesprächsliste und die Erfolgsmeldungen (10, 25, 50, 100 … angehörte Gespräche).
 */
import { and, asc, eq, gte, inArray, isNotNull, lt, ne, notInArray, sql } from "drizzle-orm";
import { callAiFeedback, callListens, callQaCampaigns, callQaConfigs, callRecords, users } from "../drizzle/schema";
import { berlinDay } from "../shared/agent-ranking";
import { agreementPercent, HEARD_PERCENT, heardPercent, heardSeconds, isHeard, isListenMilestone, listenCounts, listenNeedMet, passagesDone, type ListenNeed, mergeRanges, nextListenMilestone, previousListenMilestone, readRanges, trainingCampaignList, trainingCovers, campaignsForListener, readListeners, teamPeriodRange, TRIAL_CALL_PROVIDERS, type HeardRange, type TeamPeriod } from "../shared/call-training";
import type { Db } from "./lead-pipeline";

/** Läuft die Einarbeitung – seit wann und (v451) für welche Kampagnen (null = alle)? `covers` sagt es für ein einzelnes Gespräch. */
export async function trainingConfig(db: Db, tenantId: number): Promise<{ on: boolean; since: Date | null; campaigns: string[] | null; covers: (campaign: string | null | undefined) => boolean }> {
  const row = (await db.select({ on: callQaConfigs.trainingMode, since: callQaConfigs.trainingSince, campaigns: callQaConfigs.trainingCampaigns }).from(callQaConfigs).where(eq(callQaConfigs.tenantId, tenantId)).limit(1))[0];
  const on = Boolean(row?.on); const campaigns = trainingCampaignList(row?.campaigns);
  return { on, since: row?.since ?? null, campaigns, covers: (campaign) => trainingCovers({ trainingMode: on, trainingCampaigns: campaigns }, campaign) };
}

/**
 * Ganz angehört? Seit v413 zählt die ganze Aufnahme – gerechnet aus den gespielten Stellen, nicht aus „heardAt“: Wer vor v413 nur 80 % gehört
 * hat, hört den Rest noch. „heardAt“ bleibt der Zeitpunkt fürs Zählen (Erfolge, Karte „Einarbeitung“).
 */
function completeOf(row: { ranges: unknown; durationSeconds: number | null }) {
  const ranges = mergeRanges(readRanges(row.ranges), row.durationSeconds);
  return { ranges, heard: isHeard(ranges, row.durationSeconds) };
}
/**
 * Wie weit hat diese Person das Gespräch angehört? v493: `need` sagt, was reicht – die ganze Aufnahme (ohne Angabe) oder in Stufe 2 der Einarbeitung
 * nur die roten und orangen Stellen (`passages` = wie viele davon schon gelaufen sind) bzw. gar nichts (grün, nichts markiert).
 */
export async function listenState(db: Db, tenantId: number, callId: number, userId: number, need?: ListenNeed | null) {
  const row = (await db.select().from(callListens).where(and(eq(callListens.tenantId, tenantId), eq(callListens.callId, callId), eq(callListens.userId, userId))).limit(1))[0];
  if (!row) return { percent: 0, heard: need?.kind === "keine", ranges: [] as HeardRange[], durationSeconds: null as number | null, passages: 0 };
  const { ranges } = completeOf(row); const heard = listenNeedMet(need, ranges, row.durationSeconds);
  const full = isHeard(ranges, row.durationSeconds);
  return { percent: full ? HEARD_PERCENT : Math.min(heardPercent(ranges, row.durationSeconds), HEARD_PERCENT - 1), heard, ranges, durationSeconds: row.durationSeconds ?? null, passages: passagesDone(need, ranges, row.durationSeconds) };
}
/** Darf diese Person entscheiden? Nur, wenn sie genug gehört hat – die ganze Aufnahme oder (v493, Stufe 2) die roten und orangen Stellen. Inhaber und Admins prüft der Aufrufer vorher. */
export async function hasHeard(db: Db, tenantId: number, callId: number, userId: number, need?: ListenNeed | null): Promise<boolean> {
  if (need?.kind === "keine") return true;
  const row = (await db.select({ ranges: callListens.ranges, durationSeconds: callListens.durationSeconds }).from(callListens).where(and(eq(callListens.tenantId, tenantId), eq(callListens.callId, callId), eq(callListens.userId, userId))).limit(1))[0];
  return Boolean(row) && listenNeedMet(need, completeOf(row).ranges, row.durationSeconds);
}
async function heardCount(db: Db, tenantId: number, userId: number): Promise<number> {
  return Number((await db.select({ n: sql<number>`count(*)` }).from(callListens).where(and(eq(callListens.tenantId, tenantId), eq(callListens.userId, userId), isNotNull(callListens.heardAt))))[0]?.n ?? 0);
}

/**
 * Der Abspieler meldet, welche Stellen gelaufen sind. Sie kommen zu den schon gemeldeten dazu (auch von einem früheren Besuch).
 * Ist die ganze Aufnahme gelaufen (seit v413, vorher 80 %), ist das Gespräch angehört – gezählt wird einmal je Gespräch und Person. Zurück kommen der Stand, die Zahl aller angehörten Gespräche
 * und – wenn genau jetzt eine Marke erreicht ist – die Marke für die Erfolgsmeldung.
 */
export async function recordListening(db: Db, tenantId: number, userId: number, input: { callId: number; ranges: HeardRange[]; duration?: number | null }, now: Date = new Date(), /** v493: was reicht (Stufe 2: die roten und orangen Stellen) – ohne Angabe die ganze Aufnahme */ need?: ListenNeed | null) {
  const call = (await db.select({ id: callRecords.id, durationSeconds: callRecords.durationSeconds }).from(callRecords).where(and(eq(callRecords.id, input.callId), eq(callRecords.tenantId, tenantId))).limit(1))[0];
  if (!call) throw new Error("Gespräch wurde nicht gefunden.");
  const find = async () => (await db.select().from(callListens).where(and(eq(callListens.callId, call.id), eq(callListens.userId, userId))).limit(1))[0];
  const existing = await find();
  // Länge: was der Abspieler kennt (die Aufnahme selbst) – sonst das schon Gemerkte, sonst die Dauer laut Dialer
  const reported = input.duration && input.duration > 0 ? input.duration : null;
  const duration = Math.round(reported ?? existing?.durationSeconds ?? call.durationSeconds ?? 0) || null;
  const ranges = mergeRanges([...(existing ? readRanges(existing.ranges) : []), ...input.ranges], duration);
  const complete = listenNeedMet(need, ranges, duration); const counts = listenCounts(need, ranges, duration); // v493: in Stufe 2 reichen die roten und orangen Stellen
  const justHeard = !existing?.heardAt && counts;
  const heardAt = existing?.heardAt ?? (justHeard ? now : null);
  const values = { ranges, heardSeconds: Math.round(heardSeconds(ranges)), durationSeconds: duration, heardAt };
  if (existing) await db.update(callListens).set(values).where(eq(callListens.id, existing.id));
  else {
    try { await db.insert(callListens).values({ tenantId, callId: call.id, userId, ...values }); }
    catch { const row = await find(); if (row) await db.update(callListens).set({ ...values, heardAt: row.heardAt ?? heardAt }).where(eq(callListens.id, row.id)); } // gleichzeitig angelegt (zwei Meldungen auf einmal)
  }
  const total = await heardCount(db, tenantId, userId);
  const full = isHeard(ranges, duration);
  return { percent: full ? HEARD_PERCENT : Math.min(heardPercent(ranges, duration), HEARD_PERCENT - 1), heard: complete, justHeard, total, milestone: justHeard && isListenMilestone(total) ? total : null, next: nextListenMilestone(total), passages: passagesDone(need, ranges, duration) };
}

/**
 * Warteschlange der Einarbeitung: fertig bewertet, „Zur Prüfung“, noch von niemandem entschieden, keine Probe – und erst seit Beginn der
 * Einarbeitung (ältere Gespräche „Zur Prüfung“ stehen weiter in der Liste, gehören aber nicht dazu).
 */
function queueWhere(tenantId: number, since: Date | null, campaigns: string[] | null = null) {
  return and(eq(callRecords.tenantId, tenantId), eq(callRecords.status, "bewertet"), eq(callRecords.decision, "pruefen"), eq(callRecords.decidedBy, "automatisch"), notInArray(callRecords.provider, [...TRIAL_CALL_PROVIDERS]), ...(since ? [gte(callRecords.createdAt, since)] : []), /* v451: nur die Kampagnen der Einarbeitung */ ...(campaigns ? [inArray(callRecords.campaign, campaigns)] : []));
}

/**
 * Karte „Einarbeitung“: läuft sie, wie viele Gespräche warten (und welches als Nächstes dran ist – das älteste zuerst), die eigenen Zahlen
 * (angehört insgesamt und heute, entschieden, wie oft einig mit der KI) und das Team – seit v479 im gewählten Zeitraum (ohne Wahl: seit Beginn der Einarbeitung).
 */
export async function trainingOverview(db: Db, tenantId: number, userId: number, options: { exclude?: number | null; now?: Date; /** v451: nur Gespräche dieser Kampagne („Welche Kampagne anhören?“ auf der Karte) */ campaign?: string | null; /** v479: Zeitraum der Team-Tabelle (ohne: seit Beginn der Einarbeitung) */ teamPeriod?: TeamPeriod | null } = {}) {
  const now = options.now ?? new Date();
  const { on, since, campaigns: trainingCampaigns } = await trainingConfig(db, tenantId);
  // v466: Wer bei einer Kampagne eingetragen ist („Wer hört?“), sieht nur ihre Gespräche – z. B. eine Person Wattfox, die andere Aroundhome
  const setupRows = await db.select({ name: callQaCampaigns.name, listeners: callQaCampaigns.trainingListeners }).from(callQaCampaigns).where(eq(callQaCampaigns.tenantId, tenantId));
  const setups = setupRows.map((row) => ({ name: row.name, listeners: readListeners(row.listeners) }));
  const campaigns = campaignsForListener(setups, userId, trainingCampaigns);
  const assigned = setups.some((setup) => setup.listeners.includes(userId));
  const all = queueWhere(tenantId, since, campaigns);
  // v451: Wie viele warten je Kampagne – auf der Karte wählt man „beide“ oder nur eine
  const queueCampaigns = (await db.select({ campaign: callRecords.campaign, n: sql<number>`count(*)` }).from(callRecords).where(all).groupBy(callRecords.campaign)).map((row) => ({ name: row.campaign?.trim() || "", waiting: Number(row.n ?? 0) })).filter((row) => row.name && row.waiting > 0).sort((a, b) => a.name.localeCompare(b.name, "de"));
  const chosen = options.campaign?.trim() || null;
  const where = chosen ? and(all, eq(callRecords.campaign, chosen)) : all;
  const waiting = Number((await db.select({ n: sql<number>`count(*)` }).from(callRecords).where(where))[0]?.n ?? 0);
  const next = (await db.select({ id: callRecords.id, startedAt: callRecords.startedAt, createdAt: callRecords.createdAt }).from(callRecords).where(options.exclude ? and(where, ne(callRecords.id, options.exclude)) : where).orderBy(asc(callRecords.createdAt), asc(callRecords.id)).limit(1))[0];
  // eigene Zahlen
  const total = await heardCount(db, tenantId, userId);
  const recent = await db.select({ heardAt: callListens.heardAt }).from(callListens).where(and(eq(callListens.tenantId, tenantId), eq(callListens.userId, userId), gte(callListens.heardAt, new Date(now.getTime() - 36 * 3_600_000))));
  const today = recent.filter((row) => row.heardAt && berlinDay(row.heardAt) === berlinDay(now)).length;
  // Team: angehört, von Hand entschieden, wie oft wie die KI – v479: im gewählten Zeitraum (Heute, Gestern, Diese Woche, Dieser Monat, Seit Beginn),
  // gerechnet aus dem Gespeicherten. Die eigenen Zahlen oben auf der Karte bleiben „seit Beginn“.
  const teamOf = async (from: Date | null, to: Date | null) => {
    const heardRows = await db.select({ userId: callListens.userId, n: sql<number>`count(*)` }).from(callListens).where(and(eq(callListens.tenantId, tenantId), isNotNull(callListens.heardAt), ...(from ? [gte(callListens.heardAt, from)] : []), ...(to ? [lt(callListens.heardAt, to)] : []))).groupBy(callListens.userId);
    const decidedRows = await db.select({ userId: callRecords.reviewedByUserId, n: sql<number>`count(*)`, /* v444: der eigene Vorschlag der KI (eine von Hand geänderte Prüffrage verschiebt ihn nicht) */ compared: sql<number>`sum(case when coalesce(${callRecords.aiFirstDecision}, ${callRecords.aiDecision}) is not null then 1 else 0 end)`, agreed: sql<number>`sum(case when coalesce(${callRecords.aiFirstDecision}, ${callRecords.aiDecision}) = ${callRecords.decision} then 1 else 0 end)` }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), eq(callRecords.decidedBy, "manuell"), isNotNull(callRecords.reviewedByUserId), ...(from ? [gte(callRecords.reviewedAt, from)] : []), ...(to ? [lt(callRecords.reviewedAt, to)] : []))).groupBy(callRecords.reviewedByUserId);
    const ids = Array.from(new Set([...heardRows.map((row) => row.userId), ...decidedRows.map((row) => row.userId!).filter(Boolean)]));
    const names = new Map((ids.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)) : []).map((row) => [row.id, row.name?.trim() || "Ohne Namen"] as const));
    return ids.map((id) => {
      const heard = Number(heardRows.find((row) => row.userId === id)?.n ?? 0); const decided = decidedRows.find((row) => row.userId === id);
      const compared = Number(decided?.compared ?? 0); const agreed = Number(decided?.agreed ?? 0);
      return { userId: id, name: names.get(id) ?? "Ohne Namen", me: id === userId, heard, decided: Number(decided?.n ?? 0), agreed, compared, agreement: agreementPercent(agreed, compared) };
    }).sort((a, b) => b.heard - a.heard || b.decided - a.decided || a.name.localeCompare(b.name, "de"));
  };
  const teamPeriod: TeamPeriod = options.teamPeriod ?? "beginn";
  const teamRange = teamPeriodRange(teamPeriod, since, now);
  const sinceTeam = await teamOf(since, null);
  const team = teamPeriod === "beginn" ? sinceTeam : await teamOf(teamRange.from, teamRange.to);
  const mine = sinceTeam.find((row) => row.me);
  // v444: offene Notizen in „KI-Abweichungen“ (Verweis auf der Karte)
  const deviationsOpen = Number((await db.select({ n: sql<number>`count(*)` }).from(callAiFeedback).where(and(eq(callAiFeedback.tenantId, tenantId), eq(callAiFeedback.status, "offen"))))[0]?.n ?? 0);
  return {
    on, since, campaigns, assigned /* v466: bei mindestens einer Kampagne eingetragen („Wer hört?“) */, queueCampaigns, campaign: chosen, waiting, deviationsOpen,
    next: next ? { callId: next.id, at: next.startedAt ?? next.createdAt } : null,
    me: { total, today, heard: mine?.heard ?? 0, decided: mine?.decided ?? 0, agreed: mine?.agreed ?? 0, compared: mine?.compared ?? 0, agreement: mine?.agreement ?? null, next: nextListenMilestone(total), previous: previousListenMilestone(total) },
    /** v479 */ teamPeriod, teamFrom: teamRange.from, teamUntil: teamRange.to,
    team,
  };
}
