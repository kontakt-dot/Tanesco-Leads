/**
 * v541 – Wochenstand aus dem Meeting mit WattFox in der Vorschau: Spiegel von server/partner-week.ts mit dem Demo-Speicher (Tabelle „partnerWeekNotes“).
 * Regeln und Texte kommen aus shared/partner-week.ts. Die Dublettenquote rechnet dieselbe Karte wie unter „Plattformen“ (Vorschau-„partnerReport“ für die
 * 7 Tage bis zum Meeting). Beim ersten Öffnen stehen drei erfundene Meetings da – einmal gelöscht, kommen sie nicht wieder.
 * v543: auch für Aroundhome (je Konto eigene Beispiele); bei WattFox mit dem Zeitraum, in dem der Umsatz entstanden ist.
 */
import { berlinDay } from "../../../shared/partner-report";
import { MAX_WEEK_ENTRIES, WEEK_TEXT, cleanWeekInput, sortWeeks, weekStats, weekWindow, type PartnerWeekEntry, type PartnerWeekInput, type PartnerWeekStats } from "../../../shared/partner-week";
import { insert, remove, update, type Row, type Store } from "./store";

type ReportCards = { cards: Array<{ account: { id: number; provider: string; virtual?: boolean }; counts: { delivered: number; duplicates?: number } }> };
type Env = { store: () => Store; tenantId: () => number; userId: () => number | null; report: (from: string, to: string) => unknown };
const addDays = (day: string, count: number): string => { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + count)).toISOString().slice(0, 10); };
type Sample = { daysAgo: number; cplPv: number; cplWp: number; revenue: number; note: string | null; /** Tage vor dem Meeting: Beginn des Umsatz-Zeitraums (WattFox) */ revenueDays?: number };
const SAMPLE: Record<string, Sample[]> = {
  wattfox: [
    { daysAgo: 15, cplPv: 38, cplWp: 52, revenue: 9850, note: "Start der neuen Photovoltaik-Kampagne besprochen", revenueDays: 6 },
    { daysAgo: 8, cplPv: 40, cplWp: 52, revenue: 11200, note: null, revenueDays: 6 },
    { daysAgo: 1, cplPv: 42.5, cplWp: 55, revenue: 12400, note: "Mehr Wärmepumpen-Leads gewünscht – Beispielnotiz", revenueDays: 13 },
  ],
  aroundhome: [
    { daysAgo: 9, cplPv: 35, cplWp: 48, revenue: 7300, note: null },
    { daysAgo: 2, cplPv: 36.5, cplWp: 48, revenue: 8150, note: "Beispielnotiz: Qualität der Leads gelobt" },
  ],
};

export function partnerWeekProcedures(env: Env) {
  const T = () => env.store().tables;
  type WeekRow = Row & { meetingDate: string };
  const rows = (accountId: number) => (T().partnerWeekNotes as WeekRow[]).filter((row) => row.tenantId === env.tenantId() && row.accountId === accountId);
  const cardsOf = async (from: string, to: string) => ((await Promise.resolve(env.report(from, to))) as ReportCards | null)?.cards ?? [];
  /** Konto prüfen und gleich die Zahlen der 7 Tage bis `day` mitnehmen (ein Aufruf statt zwei – die Vorschau rechnet die Karte jedes Mal neu). */
  async function requireAccount(accountId: number, day = berlinDay(new Date())) {
    const window = weekWindow(day); const card = (await cardsOf(window.from, window.to)).find((item) => item.account.id === accountId);
    if (!card || card.account.virtual || accountId <= 0 || ["api", "hlrlookup"].includes(card.account.provider)) throw new Error(WEEK_TEXT.noAccount);
    return { account: card.account, day, stats: weekStats(window, { delivered: card.counts.delivered, duplicates: card.counts.duplicates ?? 0 }) };
  }
  async function statsFor(accountId: number, days: string[], known = new Map<string, PartnerWeekStats>()): Promise<Map<string, PartnerWeekStats>> {
    const result = new Map(known);
    for (const day of Array.from(new Set(days))) {
      if (result.has(day)) continue;
      const window = weekWindow(day); const card = (await cardsOf(window.from, window.to)).find((item) => item.account.id === accountId);
      result.set(day, weekStats(window, card ? { delivered: card.counts.delivered, duplicates: card.counts.duplicates ?? 0 } : null));
    }
    return result;
  }
  const firstName = (userId: unknown) => { const user = (T().users as Row[]).find((row) => row.id === userId); return user ? (String(user.firstName ?? "").trim() || String(user.name ?? "").split(" ")[0] || null) : null; };
  /** Beim ersten Öffnen erfundene Meetings je Konto (WattFox, Aroundhome) – nur einmal: gelöscht kommen sie nicht wieder (Merker je Konto). */
  function sample(accountId: number, provider: string) {
    const store = env.store(); const marker = `partnerWeekSample:${accountId}`; const items = SAMPLE[provider];
    if (!items || store.seq[marker]) return; store.seq[marker] = 1;
    if (rows(accountId).length) return; // schon Einträge (z. B. aus Version 541)
    const today = berlinDay(new Date());
    for (const item of items) { const meetingDate = addDays(today, -item.daysAgo); insert(store, "partnerWeekNotes", { tenantId: env.tenantId(), accountId, meetingDate, cplPv: item.cplPv.toFixed(2), cplWp: item.cplWp.toFixed(2), revenue: item.revenue.toFixed(2), revenueFrom: item.revenueDays === undefined ? null : addDays(meetingDate, -item.revenueDays), revenueTo: item.revenueDays === undefined ? null : meetingDate, note: item.note, createdByUserId: env.userId(), updatedByUserId: env.userId(), createdAt: new Date(), updatedAt: new Date() }); }
  }
  const amount = (value: unknown) => (value === null || value === undefined ? null : Number(value));

  const procedures: Record<string, (input: any) => unknown> = {
    "leadops.partnerWeeks": async (input: { accountId: number }) => {
      const { account, day: today, stats: now } = await requireAccount(Number(input?.accountId)); sample(account.id, account.provider);
      const list = sortWeeks(rows(account.id)).slice(0, MAX_WEEK_ENTRIES);
      const stats = await statsFor(account.id, [today, ...list.map((row) => String(row.meetingDate))], new Map([[today, now]]));
      const entries: PartnerWeekEntry[] = list.map((row) => ({ id: row.id, accountId: account.id, meetingDate: String(row.meetingDate), cplPv: amount(row.cplPv), cplWp: amount(row.cplWp), revenue: amount(row.revenue), revenueFrom: (row.revenueFrom as string | null) ?? null, revenueTo: (row.revenueTo as string | null) ?? null, note: (row.note as string | null) ?? null, updatedBy: firstName(row.updatedByUserId ?? row.createdByUserId), updatedAt: row.updatedAt ? new Date(row.updatedAt as string).toISOString() : null, stats: stats.get(String(row.meetingDate))! }));
      return { today, current: stats.get(today)!, entries, canEdit: true };
    },
    "leadops.partnerWeekPreview": async (input: { accountId: number; date: string }) => {
      return (await requireAccount(Number(input?.accountId), String(input.date))).stats;
    },
    "leadops.savePartnerWeek": async (input: PartnerWeekInput) => {
      const { account } = await requireAccount(Number(input?.accountId));
      const clean = cleanWeekInput(input, berlinDay(new Date())); if (!clean.ok) throw new Error(clean.error);
      const value = clean.value; const values = { cplPv: value.cplPv === null ? null : value.cplPv.toFixed(2), cplWp: value.cplWp === null ? null : value.cplWp.toFixed(2), revenue: value.revenue === null ? null : value.revenue.toFixed(2), revenueFrom: value.revenueFrom, revenueTo: value.revenueTo, note: value.note, updatedByUserId: env.userId(), updatedAt: new Date() };
      const sameDay = rows(account.id).find((row) => row.meetingDate === value.meetingDate);
      if (input.id) {
        const own = rows(account.id).find((row) => row.id === input.id); if (!own) throw new Error(WEEK_TEXT.notFound);
        if (sameDay && sameDay.id !== own.id) throw new Error(WEEK_TEXT.sameDayEdit);
        update(env.store(), "partnerWeekNotes", (row) => row.id === own.id, { ...values, meetingDate: value.meetingDate }); return { id: own.id, replaced: false };
      }
      if (sameDay) { update(env.store(), "partnerWeekNotes", (row) => row.id === sameDay.id, values); return { id: sameDay.id, replaced: true }; }
      const created = insert(env.store(), "partnerWeekNotes", { tenantId: env.tenantId(), accountId: account.id, meetingDate: value.meetingDate, ...values, createdByUserId: env.userId(), createdAt: new Date() });
      return { id: created.id, replaced: false };
    },
    "leadops.deletePartnerWeek": async (input: { id: number }) => {
      const row = (T().partnerWeekNotes as Row[]).find((item) => item.id === input?.id && item.tenantId === env.tenantId()); if (!row) throw new Error(WEEK_TEXT.notFound);
      return { deleted: remove(env.store(), "partnerWeekNotes", (item) => item.id === row.id) };
    },
  };
  return procedures;
}
