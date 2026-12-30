/**
 * v560 – API Controlling → Reiter „Kontingent voll“ (Wunsch vom 26.12., 16:23: „… bei API Controlling eine extra Anzeige für diese volles-Kontingent-Operation,
 * damit ich es von da aus perfekt steuern kann“). Je Kunde: sein Kontingent im Dashboard (Stand) und die Leads, die darauf warten – wann sie nachgeliefert
 * werden („Nachliefern“ der Auslieferung, shared/refill.ts) und bis wann; liegen gebliebene (letzter Tag vorbei) extra. Aktionen: jetzt ausliefern (auch
 * über das Kontingent hinaus), an einen anderen Kunden, Kontingent erhöhen (im Dashboard), nicht mehr ausliefern.
 * Gebaut aus denselben Daten wie die Auslieferung (Server: server/quota-gate.ts, Vorschau: client/src/demo/quota-gate.ts).
 */
import { accountOfBuyer, quotaWaitOf, type GateData } from "./quota-gate";
import { quotaPeriod, readQuotaRules } from "./partner-report";
import { refillDayText, refillDaysText, refillDeadline, refillPlanFor, refillWhenText, type RefillOrder } from "./refill";

export type QuotaFullState = "wartet" | "liegt";
export type QuotaFullLead = {
  leadId: number; publicId: string; name: string; categoryId: number; categoryName: string; createdAt: string; since: string; stopped: string | null; state: QuotaFullState;
  /** „Di, 29.12. ab 8 Uhr“ / „heute, sobald Platz ist“ / „liegt seit 01.01.“ */ when: string; /** „Donnerstag, 31.12.“ */ deadline: string;
  /** Auslieferung, deren Plan gilt – null = voreingestellter Plan */ order: { orderId: number; label: string } | null; plan: string;
};
export type QuotaFullRule = { text: string; used: number; amount: number; full: boolean };
export type QuotaFullGroup = { buyerUserId: number; accountId: number; who: string; rules: QuotaFullRule[]; waiting: number; stopped: number; leads: QuotaFullLead[] };
export type QuotaFullOverview = { total: number; waiting: number; stopped: number; groups: QuotaFullGroup[] };
export const QUOTA_FULL_ACTIONS = ["jetzt", "kunde", "stopp"] as const;
export type QuotaFullAction = (typeof QUOTA_FULL_ACTIONS)[number];
/** Vermerke im Lead-Log der Aktionen */
export const QUOTA_FULL_NOW_NOTE = "Von Hand nachgeliefert unter API Controlling → „Kontingent voll“ (auch über das Kontingent hinaus)";
export const QUOTA_FULL_STOP_NOTE = "Wird nicht mehr nachgeliefert – von Hand unter API Controlling → „Kontingent voll“. Er bleibt in seinem Status; ausliefern geht weiter von Hand.";

const shortDay = (value: Date | string) => new Date(value).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Berlin" });

export function buildQuotaFull(input: {
  leads: Array<{ id: number; publicId: string; name: string; categoryId: number; createdAt: Date | string; metadata: unknown }>;
  orders: RefillOrder[]; gate: GateData | null; categoryName: (id: number) => string; now: Date;
}): QuotaFullOverview {
  const groups = new Map<number, QuotaFullGroup>();
  for (const lead of input.leads) {
    const wait = quotaWaitOf(lead.metadata); if (!wait) continue;
    const { plan, order } = refillPlanFor(input.orders, wait.buyerUserId, wait.categoryId);
    const state: QuotaFullState = wait.stopped ? "liegt" : "wartet";
    let group = groups.get(wait.buyerUserId);
    if (!group) {
      const account = input.gate ? accountOfBuyer(wait.buyerUserId, input.gate.accounts, input.gate.endpoints) : null;
      const rules: QuotaFullRule[] = account && input.gate ? readQuotaRules(account).map((rule) => { const used = input.gate!.used({ accountId: account.id, amount: rule.amount, period: rule.period, categoryIds: rule.categoryIds }); return { text: `${rule.categoryIds?.length ? rule.categoryIds.map(input.categoryName).join(", ") : "Alle Kategorien"}: ${used.toLocaleString("de-DE")} / ${rule.amount.toLocaleString("de-DE")} ${quotaPeriod(rule.period).now}`, used, amount: rule.amount, full: used >= rule.amount }; }) : [];
      group = { buyerUserId: wait.buyerUserId, accountId: wait.accountId, who: wait.who, rules, waiting: 0, stopped: 0, leads: [] };
      groups.set(wait.buyerUserId, group);
    }
    if (state === "liegt") group.stopped += 1; else group.waiting += 1;
    group.leads.push({
      leadId: lead.id, publicId: lead.publicId, name: lead.name, categoryId: lead.categoryId, categoryName: input.categoryName(lead.categoryId), createdAt: new Date(lead.createdAt).toISOString(), since: wait.since, stopped: wait.stopped ?? null, state,
      when: state === "liegt" ? `liegt seit ${shortDay(wait.stopped!)}` : refillWhenText(plan, wait.since, input.now), deadline: refillDayText(refillDeadline(plan, wait.since)),
      order: order ? { orderId: order.orderId, label: order.name?.trim() || order.orderNumber } : null, plan: plan.on ? refillDaysText(plan) : "Nachliefern aus",
    });
  }
  const list = Array.from(groups.values()).map((group) => ({ ...group, leads: group.leads.sort((a, b) => (a.state === b.state ? 0 : a.state === "liegt" ? -1 : 1) || a.since.localeCompare(b.since) || a.leadId - b.leadId) }))
    .sort((a, b) => b.stopped - a.stopped || b.leads.length - a.leads.length || a.who.localeCompare(b.who, "de"));
  const waiting = list.reduce((sum, group) => sum + group.waiting, 0); const stopped = list.reduce((sum, group) => sum + group.stopped, 0);
  return { total: waiting + stopped, waiting, stopped, groups: list };
}

/**
 * v573 (Handy-Bild vom 28.12., 19:34 – Reiter „Kontingent voll“ unter Leads: „Was ist mit diesen Leads, werden die freigegeben – nein oder ja? Da müsste ja ein
 * Datum dazu stehen“): was unter dem Status eines wartenden Leads steht – an welchen Kunden er geht und wann („Geht raus: Di, 29.12. ab 8 Uhr“), spätestens
 * wann; oder dass er liegen geblieben ist bzw. „Nachliefern“ aus ist und er nicht von selbst rausgeht. Dieselben Angaben wie unter API Controlling →
 * „Kontingent voll“ (`planned` aus quotaFullOverview); fehlen sie (z. B. noch nicht geladen), steht da, auf wessen Kontingent er wartet.
 */
export function quotaWaitNote(wait: { who?: string | null; stopped?: string | null }, planned?: Pick<QuotaFullLead, "when" | "deadline" | "state"> & { who?: string | null } | null): { short: string; long: string } {
  const who = planned?.who?.trim() || wait.who?.trim() || "seines Kunden";
  const steer = "Steuern unter API Controlling → „Nachlieferung“ (jetzt ausliefern, an einen anderen Kunden, stoppen)."; // v581: bis v580 „Kontingent voll“
  if (planned?.state === "liegt" || wait.stopped) { const since = planned?.when?.replace(/^liegt\s+/i, "") ?? ""; return { short: `Liegt${since ? ` ${since}` : ""} – geht nicht mehr von selbst raus`, long: `Wartete auf das Kontingent von ${who}; der letzte Tag zum Nachliefern ist vorbei. ${steer}` }; }
  if (!planned) return { short: `Wartet auf das Kontingent von ${who}`, long: `Freigegeben – wartet, bis bei ${who} wieder Platz im Kontingent ist. ${steer}` };
  if (/nachliefern ist in der auslieferung aus/i.test(planned.when)) return { short: "Geht nicht von selbst raus – Nachliefern ist aus", long: `Wartet auf das Kontingent von ${who}. In der Auslieferung ist „Nachliefern“ aus – du entscheidest selbst. ${steer}` };
  return { short: `Geht raus: ${planned.when} – an ${who}`, long: `Freigegeben – wartet auf das Kontingent von ${who}. Geht raus: ${planned.when}, spätestens ${planned.deadline}. ${steer}` };
}
