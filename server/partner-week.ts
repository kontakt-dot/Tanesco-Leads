/**
 * v541 – Wochenstand aus dem Meeting mit WattFox (Regeln und Texte: shared/partner-week.ts). Von Hand: CPL Photovoltaik, CPL Wärmepumpe, Umsatz, Notiz.
 * Automatisch: die Dublettenquote der 7 Tage bis zum Meeting – aus denselben Zeilen und mit derselben Rechnung wie die Karte unter „Plattformen“
 * (loadReportRows + buildPartnerReport), damit beide dieselben Zahlen zeigen.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { partnerAccounts, partnerWeekNotes, users } from "../drizzle/schema";
import { berlinDay, buildPartnerReport } from "../shared/partner-report";
import { MAX_WEEK_ENTRIES, WEEK_TEXT, cleanWeekInput, weekStats, weekWindow, type PartnerWeekEntry, type PartnerWeekInput, type PartnerWeekStats } from "../shared/partner-week";
import { loadReportRows, reportFilter } from "./partner-report";
import type { Db } from "./lead-pipeline";

/** Nur echte Plattform-Konten des Mandanten (nicht die HLR-Prüfung, nicht die Kontingent-Konten „api“ der Firmenkunden). */
async function requireAccount(db: Db, tenantId: number, accountId: number) {
  if (!Number.isInteger(accountId) || accountId <= 0) throw new Error(WEEK_TEXT.noAccount);
  const row = (await db.select({ id: partnerAccounts.id, provider: partnerAccounts.provider }).from(partnerAccounts).where(and(eq(partnerAccounts.id, accountId), eq(partnerAccounts.tenantId, tenantId))).limit(1))[0];
  if (!row || row.provider === "hlrlookup" || row.provider === "api") throw new Error(WEEK_TEXT.noAccount);
  return row;
}

/** Dublettenquote je Tag (7 Tage bis dahin): einmal laden, dann je Fenster wie die Karte zählen. */
export async function weekStatsFor(db: Db, tenantId: number, accountId: number, days: string[]): Promise<Map<string, PartnerWeekStats>> {
  const rows = await loadReportRows(db, tenantId);
  const accounts = rows.accounts.filter((row) => row.id === accountId);
  const deliveries = rows.deliveries.filter((row) => row.accountId === accountId); const transactions = rows.transactions.filter((row) => row.accountId === accountId);
  const result = new Map<string, PartnerWeekStats>();
  for (const day of Array.from(new Set(days))) {
    const window = weekWindow(day); const range = reportFilter({ from: window.from, to: window.to });
    const card = accounts.length ? buildPartnerReport({ accounts, deliveries, transactions, filter: range.filter, today: range.today }).find((item) => item.account.id === accountId) : undefined;
    result.set(day, weekStats(window, card ? { delivered: card.counts.delivered, duplicates: card.counts.duplicates ?? 0 } : null));
  }
  return result;
}

const money = (value: number | null) => (value === null ? null : value.toFixed(2));
const amount = (value: string | number | null) => (value === null || value === undefined ? null : Number(value));

/** Alle Wochenstände eines Kontos (die neuesten zuerst) mit ihrer Dublettenquote – dazu die Quote der letzten 7 Tage bis heute. */
export async function listPartnerWeeks(db: Db, tenantId: number, accountId: number, now = new Date()): Promise<{ today: string; current: PartnerWeekStats; entries: PartnerWeekEntry[] }> {
  await requireAccount(db, tenantId, accountId);
  const rows = await db.select().from(partnerWeekNotes).where(and(eq(partnerWeekNotes.tenantId, tenantId), eq(partnerWeekNotes.accountId, accountId))).orderBy(desc(partnerWeekNotes.meetingDate), desc(partnerWeekNotes.id)).limit(MAX_WEEK_ENTRIES);
  const userIds = Array.from(new Set(rows.map((row) => row.updatedByUserId ?? row.createdByUserId).filter((id): id is number => typeof id === "number")));
  const people = userIds.length ? await db.select({ id: users.id, firstName: users.firstName, name: users.name }).from(users).where(inArray(users.id, userIds)) : [];
  const firstName = new Map(people.map((row) => [row.id, (row.firstName || String(row.name ?? "").split(" ")[0] || "").trim() || null]));
  const today = berlinDay(now); const stats = await weekStatsFor(db, tenantId, accountId, [today, ...rows.map((row) => row.meetingDate)]);
  return {
    today, current: stats.get(today)!,
    entries: rows.map((row) => ({
      id: row.id, accountId: row.accountId, meetingDate: row.meetingDate, cplPv: amount(row.cplPv), cplWp: amount(row.cplWp), revenue: amount(row.revenue), revenueFrom: row.revenueFrom ?? null, revenueTo: row.revenueTo ?? null, note: row.note ?? null,
      updatedBy: firstName.get((row.updatedByUserId ?? row.createdByUserId) as number) ?? null, updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null, stats: stats.get(row.meetingDate)!,
    })),
  };
}

/** Dublettenquote für einen gewählten Tag – fürs Formular, bevor gespeichert wird. */
export async function partnerWeekPreview(db: Db, tenantId: number, accountId: number, day: string): Promise<PartnerWeekStats> {
  await requireAccount(db, tenantId, accountId);
  return (await weekStatsFor(db, tenantId, accountId, [day])).get(day)!;
}

/**
 * Speichern: neu oder bearbeiten (`id`). Ein Tag hat höchstens einen Wochenstand – ein neuer Eintrag für einen Tag, den es schon gibt, ersetzt ihn
 * (das Formular sagt es vorher). Beim Bearbeiten auf einen anderen Tag, den es schon gibt, lehnt die Software ab (nichts geht verloren).
 */
export async function savePartnerWeek(db: Db, tenantId: number, userId: number | null, input: PartnerWeekInput, now = new Date()): Promise<{ id: number; replaced: boolean }> {
  await requireAccount(db, tenantId, input.accountId);
  const clean = cleanWeekInput(input, berlinDay(now)); if (!clean.ok) throw new Error(clean.error);
  const value = clean.value; const values = { cplPv: money(value.cplPv), cplWp: money(value.cplWp), revenue: money(value.revenue), revenueFrom: value.revenueFrom, revenueTo: value.revenueTo, note: value.note, updatedByUserId: userId };
  const sameDay = (await db.select({ id: partnerWeekNotes.id }).from(partnerWeekNotes).where(and(eq(partnerWeekNotes.tenantId, tenantId), eq(partnerWeekNotes.accountId, input.accountId), eq(partnerWeekNotes.meetingDate, value.meetingDate))).limit(1))[0];
  if (input.id) {
    const own = (await db.select({ id: partnerWeekNotes.id }).from(partnerWeekNotes).where(and(eq(partnerWeekNotes.id, input.id), eq(partnerWeekNotes.tenantId, tenantId), eq(partnerWeekNotes.accountId, input.accountId))).limit(1))[0];
    if (!own) throw new Error(WEEK_TEXT.notFound);
    if (sameDay && sameDay.id !== own.id) throw new Error(WEEK_TEXT.sameDayEdit);
    await db.update(partnerWeekNotes).set({ ...values, meetingDate: value.meetingDate }).where(eq(partnerWeekNotes.id, own.id));
    return { id: own.id, replaced: false };
  }
  if (sameDay) { await db.update(partnerWeekNotes).set(values).where(eq(partnerWeekNotes.id, sameDay.id)); return { id: sameDay.id, replaced: true }; }
  const inserted = await db.insert(partnerWeekNotes).values({ tenantId, accountId: input.accountId, meetingDate: value.meetingDate, ...values, createdByUserId: userId });
  return { id: Number((inserted as unknown as Array<{ insertId: number }>)[0].insertId), replaced: false };
}

/** Einen Wochenstand löschen – nur im eigenen Mandanten. */
export async function deletePartnerWeek(db: Db, tenantId: number, id: number): Promise<{ deleted: number }> {
  const row = (await db.select({ id: partnerWeekNotes.id }).from(partnerWeekNotes).where(and(eq(partnerWeekNotes.id, id), eq(partnerWeekNotes.tenantId, tenantId))).limit(1))[0];
  if (!row) throw new Error(WEEK_TEXT.notFound);
  await db.delete(partnerWeekNotes).where(and(eq(partnerWeekNotes.id, row.id), eq(partnerWeekNotes.tenantId, tenantId)));
  return { deleted: 1 };
}
