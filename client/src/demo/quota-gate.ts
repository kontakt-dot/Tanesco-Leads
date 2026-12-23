/**
 * v550 (Wunsch vom 23.12., 12:24: „Es muss eigentlich immer auf die Menge, die ich im Dashboard einstelle … Sobald mehr Kontingent frei ist, soll dieser Lead
 * dann rausgehen.“) – Spiegel von server/quota-gate.ts in der Vorschau. Regeln und Texte kommen aus shared/quota-gate.ts.
 *
 *  • Gezählt wird genau wie auf der Karte der Vorschau unter „Plattformen“ / „Firmenkunden“ (Vorschau-„partnerReport“): dieselbe Zahl „ausgeliefert“.
 *  • Wie am Server gelten nur gespeicherte Konten (Tabelle „partnerAccounts“) – die erfundenen Beispielkarten der Vorschau gehören zu keinem Käufer.
 *  • Die Auslieferung selbst (deliverLeadCore in ./backend) fragt `session(…)`; wartende Leads schiebt „leadops.runScheduledDeliveries“ nach
 *    (ab 8 Uhr morgens, der älteste zuerst, höchstens 14 Tage).
 */
import { QUOTA_WAIT_EXPIRED, quotaWaitSince, fullBlock, gatesFor, orderDashboardQuota, orderQuotaInfo, quotaWaitNote, quotaWaitOf, releaseHourReached, waitExpired, type BuyerGate, type GateAccount, type GateData, type GateEndpoint, type GateRule, type QuotaWait } from "../../../shared/quota-gate";
import { readQuotaRules, withWaiting, type ReportCard, type ReportQuota } from "../../../shared/partner-report";
import { update, type Row, type Store } from "./store";

type Handler = (input: any) => unknown;
type Env = {
  store: () => Store; statusEvent: (leadId: number, previous: string | null, next: string, note: string) => void; procedures: Record<string, Handler>;
  /** die Auslieferung der Vorschau (deliverLeadNow) – `release`: der Zeitplaner schiebt einen wartenden Lead nach */
  deliver: (lead: Row, release: boolean) => { result: string };
};
export type QuotaBlocked = { buyerUserId: number; accountId: number; who: string; block: string; categoryId: number };
export type DemoQuota = {
  /** Für eine Auslieferung: das Kontingent je Käufer (einmal geladen, je Käufer gemerkt) */
  session: (lead: Row, now: Date, releasing: boolean) => (buyerUserId: number | null | undefined) => BuyerGate | undefined;
  mark: (leadId: number, blocked: QuotaBlocked, now: Date) => void;
  clear: (leadId: number) => void;
};

const WAITING = new Set(["genehmigt", "neu"]);
const metaOf = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
const sameRule = (quota: Pick<ReportQuota, "amount" | "period" | "categoryIds">, rule: GateRule) => quota.amount === rule.amount && quota.period === rule.period && JSON.stringify([...(quota.categoryIds ?? [])].sort((a, b) => a - b)) === JSON.stringify([...(rule.categoryIds ?? [])].sort((a, b) => a - b));

export function registerQuotaGate(env: Env): DemoQuota {
  const T = () => env.store().tables as unknown as Record<string, Row[]>;
  const baseReport = env.procedures["leadops.partnerReport"];
  const waitingLeads = () => (T().leads ?? []).flatMap((lead) => { const wait = WAITING.has(String(lead.status)) ? quotaWaitOf(lead.metadata) : null; return wait ? [{ id: lead.id as number, categoryId: Number(lead.categoryId), createdAt: lead.createdAt as Date | string, wait }] : []; });

  /** Alles, was die Prüfung braucht – null, wenn kein gespeichertes Konto ein Kontingent hat (dann wie bisher nur die Leadmenge der Auslieferung) */
  const loadData = (): GateData | null => {
    const stored = (T().partnerAccounts ?? []).filter((row) => row.provider !== "hlrlookup"); if (!stored.length || !baseReport) return null;
    const report = baseReport({}) as { cards?: ReportCard[] } | Promise<unknown> | null | undefined;
    if (!report || typeof (report as { then?: unknown }).then === "function") return null;
    const cards = ((report as { cards?: ReportCard[] }).cards ?? []).filter((card) => stored.some((row) => row.id === card.account.id));
    const accounts: GateAccount[] = cards.map((card) => { const row = stored.find((item) => item.id === card.account.id)!; return { id: card.account.id, provider: String(row.provider), buyerUserId: (card.account.buyerUserId ?? (row.buyerUserId as number | null)) ?? null, label: card.account.label ?? null, quotas: card.account.quotas ?? null, quotaAmount: card.account.quotaAmount ?? null, quotaPeriod: card.account.quotaPeriod ?? null }; });
    if (!accounts.some((account) => readQuotaRules(account).length)) return null;
    const members = T().memberships ?? [];
    const endpoints: GateEndpoint[] = (T().deliveryEndpoints ?? []).map((row) => ({ url: String(row.url ?? ""), bodyTemplate: (row.bodyTemplate as string | null) ?? null, buyerUserId: (members.find((member) => member.id === row.membershipId)?.userId as number | undefined) ?? null }));
    const used = (rule: GateRule) => cards.find((card) => card.account.id === rule.accountId)?.quotas.find((quota) => sameRule(quota, rule))?.accepted ?? 0;
    const names = new Map<number, string>((T().users ?? []).map((user) => [user.id as number, String(user.company ?? user.name ?? "").trim()] as [number, string]));
    return { accounts, endpoints, used, waiting: waitingLeads(), names };
  };

  const quota: DemoQuota = {
    session: (lead, now, releasing) => {
      let data: GateData | null | undefined; const known = new Map<number, BuyerGate | undefined>();
      return (buyerUserId) => {
        if (!buyerUserId) return undefined; if (known.has(buyerUserId)) return known.get(buyerUserId);
        if (data === undefined) data = loadData();
        const gate = gatesFor(data, [buyerUserId], { id: lead.id as number, categoryId: Number(lead.categoryId) }, now, releasing).get(buyerUserId); known.set(buyerUserId, gate); return gate;
      };
    },
    mark: (leadId, blocked, now) => {
      const lead = (T().leads ?? []).find((row) => row.id === leadId); if (!lead || !WAITING.has(String(lead.status))) return;
      const meta = metaOf(lead.metadata); const before = quotaWaitOf(meta);
      const wait: QuotaWait = { accountId: blocked.accountId, buyerUserId: blocked.buyerUserId, categoryId: blocked.categoryId, since: before && before.accountId === blocked.accountId ? before.since : now.toISOString(), who: blocked.who };
      update(env.store(), "leads", (row) => row.id === leadId, { metadata: { ...meta, quotaWait: wait } });
      if (!before || before.accountId !== blocked.accountId) env.statusEvent(leadId, String(lead.status), String(lead.status), quotaWaitNote(wait, blocked.block));
    },
    clear: (leadId) => {
      const lead = (T().leads ?? []).find((row) => row.id === leadId); if (!lead) return;
      const { quotaWait: done, ...rest } = metaOf(lead.metadata); if (done === undefined) return;
      update(env.store(), "leads", (row) => row.id === leadId, { metadata: rest });
    },
  };

  /** Zeitplaner (wie releaseQuotaWaiting am Server): je Kontingent der älteste zuerst – erst ab 8 Uhr; ist es noch voll, wird nicht gefragt */
  const release = (now: Date) => {
    const summary = { checked: 0, released: 0, waiting: 0, expired: 0, details: [] as string[] };
    const list = (T().leads ?? []).flatMap((lead) => { const wait = WAITING.has(String(lead.status)) ? quotaWaitOf(lead.metadata) : null; return wait ? [{ lead, wait }] : []; })
      .sort((a, b) => a.wait.since.localeCompare(b.wait.since) || new Date(a.lead.createdAt as string).getTime() - new Date(b.lead.createdAt as string).getTime() || Number(a.lead.id) - Number(b.lead.id));
    summary.checked = list.length; if (!list.length) return summary;
    for (const item of list) if (waitExpired(quotaWaitSince({ createdAt: item.lead.createdAt as string, metadata: item.lead.metadata }), now)) { quota.clear(item.lead.id as number); summary.expired += 1; env.statusEvent(item.lead.id as number, String(item.lead.status), String(item.lead.status), QUOTA_WAIT_EXPIRED); }
    const open = list.filter((item) => !waitExpired(quotaWaitSince({ createdAt: item.lead.createdAt as string, metadata: item.lead.metadata }), now)); summary.waiting = open.length;
    if (!open.length || !releaseHourReached(now)) return summary;
    const stuck = new Set<string>();
    for (const item of open) {
      const key = `${item.wait.accountId}:${item.wait.categoryId}`; if (stuck.has(key)) continue;
      const gate = quota.session(item.lead, now, true)(item.wait.buyerUserId);
      if (gate?.states.some((state) => state.full)) { stuck.add(key); continue; }
      const fresh = (T().leads ?? []).find((row) => row.id === item.lead.id); if (!fresh) continue;
      try {
        const result = env.deliver(fresh, true);
        if (result.result === "abgelehnt") { summary.details.push(`${fresh.publicId}: noch kein Abnehmer`); if (quotaWaitOf((T().leads ?? []).find((row) => row.id === fresh.id)?.metadata)) stuck.add(key); }
        else { summary.released += 1; summary.details.push(`${fresh.publicId}: nachgeschoben (Kontingent)`); }
      } catch (error) { summary.details.push(`${fresh.publicId}: ${error instanceof Error ? error.message : "unbekannter Fehler"}`); stuck.add(key); }
    }
    summary.waiting = open.length - summary.released;
    return summary;
  };

  // Karten im Dashboard: wie viele Leads auf jedes Kontingent warten
  if (baseReport) env.procedures["leadops.partnerReport"] = async (input: unknown) => {
    const report = await baseReport(input) as { cards?: ReportCard[] } & Record<string, unknown>;
    return report?.cards ? { ...report, cards: withWaiting(report.cards, waitingLeads().map((row) => ({ accountId: row.wait.accountId, categoryId: row.wait.categoryId }))) } : report;
  };
  // Firmenkunden und Plattformen im Fenster „Kontingent einstellen“: dieselben wartenden Leads an ihren Kontingenten
  const firms = env.procedures["leadops.firmQuotas"];
  if (firms) env.procedures["leadops.firmQuotas"] = async (input: unknown) => {
    const out = await firms(input) as { firms?: Array<{ accountId: number | null; quotas: ReportQuota[] }>; platforms?: Array<{ accountId: number | null; quotas: ReportQuota[] }> } & Record<string, unknown>;
    const waiting = waitingLeads(); const add = <F extends { accountId: number | null; quotas: ReportQuota[] }>(list: F[] | undefined) => list?.map((firm) => firm.accountId === null ? firm : { ...firm, quotas: firm.quotas.map((item) => { const count = waiting.filter((row) => row.wait.accountId === firm.accountId && (!item.categoryIds || item.categoryIds.includes(row.wait.categoryId))).length; return count ? { ...item, waiting: count } : item; }) });
    return { ...out, ...(out?.firms ? { firms: add(out.firms) } : {}), ...(out?.platforms ? { platforms: add(out.platforms) } : {}) };
  };
  // Auslieferung: die Kontingente im Dashboard für ihren Käufer – die Leadmenge kommt dann von dort
  const workspace = env.procedures["leadops.getOrderWorkspace"];
  if (workspace) env.procedures["leadops.getOrderWorkspace"] = async (input: unknown) => {
    const out = await workspace(input) as { config?: { buyerUserId?: number | null } | null } & Record<string, unknown>; const now = new Date();
    return { ...out, dashboardQuotas: orderQuotaInfo(loadData(), out?.config?.buyerUserId ?? null, now) };
  };
  // Übersicht der Auslieferungen: der Stand des Kontingents, wenn die Menge von dort kommt
  const orderList = env.procedures["leadops.listOrders"];
  if (orderList) env.procedures["leadops.listOrders"] = async (input: unknown) => {
    const list = await orderList(input) as Array<Record<string, unknown>>; if (!Array.isArray(list) || !list.length) return list;
    const data = loadData(); if (!data) return list; const now = new Date(); const configs = T().orderOperationalConfigs ?? [];
    return list.map((order) => { const config = configs.find((row) => row.orderId === order.id); const ids = Array.isArray(config?.categoryIds) ? (config!.categoryIds as unknown[]).filter((id): id is number => typeof id === "number") : []; return { ...order, dashboardQuota: orderDashboardQuota(orderQuotaInfo(data, (config?.buyerUserId as number | null | undefined) ?? null, now), ids.length ? ids : [Number(order.categoryId)]) }; });
  };
  // Zeitplaner: zuerst die Leads, die auf ein Kontingent warten
  const scheduled = env.procedures["leadops.runScheduledDeliveries"];
  if (scheduled) env.procedures["leadops.runScheduledDeliveries"] = async (input: unknown) => { const quotaRun = release(new Date()); const out = await scheduled(input); return out && typeof out === "object" && !Array.isArray(out) ? { ...(out as Record<string, unknown>), quota: quotaRun } : out; };
  // Direkt an einen Käufer: ist sein Kontingent für die Kategorie voll, geht auch direkt nichts raus (wie server/direct-delivery.ts) – Lead für Lead
  const direct = env.procedures["leadops.deliverLeadsToBuyer"];
  if (direct) env.procedures["leadops.deliverLeadsToBuyer"] = async (input: { publicIds?: unknown; buyerUserId?: number; allowRepeat?: boolean } | null | undefined) => {
    const ids = Array.isArray(input?.publicIds) ? input!.publicIds.map(String) : [];
    const member = (T().memberships ?? []).find((row) => row.userId === input?.buyerUserId && row.partnerType === "käufer");
    if (!ids.length || !input?.buyerUserId || member?.status !== "aktiv" || !loadData()) return direct(input);
    const buyer = (T().users ?? []).find((row) => row.id === input.buyerUserId); const buyerName = String(buyer?.company ?? buyer?.name ?? "Käufer");
    const out = { sent: 0, failed: 0, results: [] as unknown[] };
    for (const publicId of ids) {
      const lead = (T().leads ?? []).find((row) => String(row.publicId) === publicId); const now = new Date();
      const full = lead ? fullBlock(loadData(), input.buyerUserId, { id: lead.id as number, categoryId: Number(lead.categoryId) }, now) : null;
      if (full) { out.failed += 1; out.results.push({ publicId, ok: false, buyerName, message: `${full.text}. Das Kontingent stellt man im Dashboard unter „Plattformen“ bzw. „Firmenkunden“ ein.`, partnerReference: null, unitPrice: "0.00" }); continue; }
      const one = await direct({ ...input, publicIds: [publicId] }) as { sent?: number; failed?: number; results?: unknown[] } & Record<string, unknown>;
      out.sent += Number(one?.sent ?? 0); out.failed += Number(one?.failed ?? 0); out.results.push(...(one?.results ?? []));
      if (lead && Number(one?.sent ?? 0) > 0) quota.clear(lead.id as number);
    }
    return out;
  };
  return quota;
}
