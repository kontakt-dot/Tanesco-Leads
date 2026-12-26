/**
 * v550 (Wunsch vom 23.12., 12:24: „Es muss eigentlich immer auf die Menge, die ich im Dashboard einstelle … Sobald mehr Kontingent frei ist, soll dieser Lead
 * dann rausgehen.“) – Spiegel von server/quota-gate.ts in der Vorschau. Regeln und Texte kommen aus shared/quota-gate.ts.
 *
 *  • Gezählt wird genau wie auf der Karte der Vorschau unter „Plattformen“ / „Firmenkunden“ (Vorschau-„partnerReport“): dieselbe Zahl „ausgeliefert“.
 *  • Wie am Server gelten nur gespeicherte Konten (Tabelle „partnerAccounts“) – die erfundenen Beispielkarten der Vorschau gehören zu keinem Käufer.
 *  • Die Auslieferung selbst (deliverLeadCore in ./backend) fragt `session(…)`; wartende Leads schiebt „leadops.runScheduledDeliveries“ nach
 *    (v560: nach dem Plan der Auslieferung – „Nachliefern“, nie montags, je Tag die Menge, spätestens am letzten Tag in der Woche danach).
 *  • v560: API Controlling → „Kontingent voll“ (`leadops.quotaFullOverview`, `leadops.quotaFullAction`).
 */
import { fullBlock, gatesFor, orderDashboardQuota, orderQuotaInfo, quotaWaitNote, quotaWaitOf, type BuyerGate, type GateAccount, type GateData, type GateEndpoint, type GateRule, type QuotaWait } from "../../../shared/quota-gate";
import { readQuotaRules, withWaiting, type ReportCard, type ReportQuota } from "../../../shared/partner-report";
import { update, type Row, type Store } from "./store";
import { readRefill, refillDeadline, refillNote, refillOver, refillPlanFor, refillStoppedNote, refillToday, refillWaitText, type RefillOrder } from "../../../shared/refill"; // v560
import { QUOTA_FULL_NOW_NOTE, QUOTA_FULL_STOP_NOTE, buildQuotaFull } from "../../../shared/quota-full"; // v560
import { STREET_MISSING_REFUSAL, leadStreetMissing } from "../../../shared/api-errors"; // v560
import { berlinBound, berlinDay } from "../../../shared/partner-report"; // v560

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

  /** v560: laufende Auslieferungen mit ihrem Plan zum Nachliefern (wie loadRefillOrders am Server) */
  const refillOrders = (): RefillOrder[] => {
    const configs = T().orderOperationalConfigs ?? [];
    return (T().orders ?? []).filter((order) => ["offen", "aktiv"].includes(String(order.status))).flatMap((order) => {
      const config = configs.find((row) => row.orderId === order.id); if (!config || config.active === false) return [];
      const ids = Array.isArray(config.categoryIds) && (config.categoryIds as unknown[]).length ? (config.categoryIds as unknown[]).map(Number).filter((id) => Number.isInteger(id) && id > 0) : [Number(order.categoryId)];
      return [{ orderId: order.id as number, orderNumber: String(order.orderNumber ?? ""), name: (order.name as string | null) ?? null, buyerUserId: (config.buyerUserId as number | null) ?? null, categoryIds: ids, plan: readRefill(config.advancedFilters), priority: Number(config.priority ?? 1) }];
    }).sort((a, b) => a.priority - b.priority || a.orderId - b.orderId).map(({ priority: _priority, ...order }) => order);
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
      const same = Boolean(before && before.accountId === blocked.accountId && !before.stopped); // v560: lag er schon, wartet er von heute an neu
      const wait: QuotaWait = { accountId: blocked.accountId, buyerUserId: blocked.buyerUserId, categoryId: blocked.categoryId, since: same ? before!.since : now.toISOString(), who: blocked.who };
      update(env.store(), "leads", (row) => row.id === leadId, { metadata: { ...meta, quotaWait: wait } });
      if (!same) { const { plan, order } = refillPlanFor(refillOrders(), blocked.buyerUserId, blocked.categoryId); env.statusEvent(leadId, String(lead.status), String(lead.status), quotaWaitNote(wait, blocked.block, refillWaitText(plan, wait.since, order))); }
    },
    clear: (leadId) => {
      const lead = (T().leads ?? []).find((row) => row.id === leadId); if (!lead) return;
      const { quotaWait: done, ...rest } = metaOf(lead.metadata); if (done === undefined) return;
      update(env.store(), "leads", (row) => row.id === leadId, { metadata: rest });
    },
  };

  /** Zeitplaner (wie releaseQuotaWaiting am Server, v560 „Nachliefern“): nur an den Tagen des Plans ab 8 Uhr, je Auslieferung und Tag höchstens die Menge, je Kontingent der älteste zuerst; letzter Tag vorbei → liegt */
  const release = (now: Date) => {
    const summary = { checked: 0, released: 0, waiting: 0, expired: 0, details: [] as string[] };
    const list = (T().leads ?? []).flatMap((lead) => { const wait = WAITING.has(String(lead.status)) ? quotaWaitOf(lead.metadata) : null; return wait && !wait.stopped ? [{ lead, wait }] : []; })
      .sort((a, b) => a.wait.since.localeCompare(b.wait.since) || new Date(a.lead.createdAt as string).getTime() - new Date(b.lead.createdAt as string).getTime() || Number(a.lead.id) - Number(b.lead.id));
    summary.checked = list.length; if (!list.length) return summary;
    const orders = refillOrders(); const planned = list.map((item) => ({ ...item, ...refillPlanFor(orders, item.wait.buyerUserId, item.wait.categoryId) }));
    for (const item of planned) if (refillOver(item.plan, item.wait.since, now)) {
      update(env.store(), "leads", (row) => row.id === item.lead.id, { metadata: { ...metaOf(item.lead.metadata), quotaWait: { ...item.wait, stopped: now.toISOString() } } }); summary.expired += 1;
      env.statusEvent(item.lead.id as number, String(item.lead.status), String(item.lead.status), refillStoppedNote(item.wait.who, refillDeadline(item.plan, item.wait.since)));
    }
    const open = planned.filter((item) => !refillOver(item.plan, item.wait.since, now)); summary.waiting = open.length;
    const due = open.filter((item) => refillToday(item.plan, now)); if (!due.length) return summary;
    const todayStart = berlinBound(berlinDay(now)).toISOString(); const doneToday = new Map<string, number>();
    for (const lead of T().leads ?? []) { const mark = metaOf(lead.metadata).quotaRefill as { at?: string; key?: string } | undefined; if (mark?.at && mark.key && mark.at >= todayStart) doneToday.set(mark.key, (doneToday.get(mark.key) ?? 0) + 1); }
    const stuck = new Set<string>();
    for (const item of due) {
      const key = `${item.wait.accountId}:${item.wait.categoryId}`; if (stuck.has(key)) continue;
      const day = refillToday(item.plan, now)!; const planKey = item.order ? `auslieferung-${item.order.orderId}` : "standard";
      if (day.amount !== null && (doneToday.get(planKey) ?? 0) >= day.amount) continue;
      const gate = quota.session(item.lead, now, true)(item.wait.buyerUserId);
      if (gate?.states.some((state) => state.full)) { stuck.add(key); continue; }
      const fresh = (T().leads ?? []).find((row) => row.id === item.lead.id); if (!fresh) continue;
      try {
        const result = env.deliver(fresh, true);
        if (result.result === "abgelehnt") { summary.details.push(`${fresh.publicId}: noch kein Abnehmer`); if (quotaWaitOf((T().leads ?? []).find((row) => row.id === fresh.id)?.metadata)) stuck.add(key); }
        else {
          summary.released += 1; summary.details.push(`${fresh.publicId}: nachgeliefert (${planKey})`); doneToday.set(planKey, (doneToday.get(planKey) ?? 0) + 1);
          const after = (T().leads ?? []).find((row) => row.id === fresh.id);
          update(env.store(), "leads", (row) => row.id === fresh.id, { metadata: { ...metaOf(after?.metadata), quotaRefill: { at: now.toISOString(), key: planKey } } });
          env.statusEvent(fresh.id as number, String(after?.status ?? fresh.status), String(after?.status ?? fresh.status), refillNote(item.plan, day));
        }
      } catch (error) { summary.details.push(`${fresh.publicId}: ${error instanceof Error ? error.message : "unbekannter Fehler"}`); stuck.add(key); }
    }
    summary.waiting = open.length - summary.released;
    return summary;
  };

  // Karten im Dashboard: wie viele Leads auf jedes Kontingent warten
  if (baseReport) env.procedures["leadops.partnerReport"] = async (input: unknown) => {
    const report = await baseReport(input) as { cards?: ReportCard[] } & Record<string, unknown>;
    return report?.cards ? { ...report, cards: withWaiting(report.cards, waitingLeads().filter((row) => !row.wait.stopped /* v560 */).map((row) => ({ accountId: row.wait.accountId, categoryId: row.wait.categoryId }))) } : report;
  };
  // Firmenkunden und Plattformen im Fenster „Kontingent einstellen“: dieselben wartenden Leads an ihren Kontingenten
  const firms = env.procedures["leadops.firmQuotas"];
  if (firms) env.procedures["leadops.firmQuotas"] = async (input: unknown) => {
    const out = await firms(input) as { firms?: Array<{ accountId: number | null; quotas: ReportQuota[] }>; platforms?: Array<{ accountId: number | null; quotas: ReportQuota[] }> } & Record<string, unknown>;
    const waiting = waitingLeads().filter((row) => !row.wait.stopped /* v560 */); const add = <F extends { accountId: number | null; quotas: ReportQuota[] }>(list: F[] | undefined) => list?.map((firm) => firm.accountId === null ? firm : { ...firm, quotas: firm.quotas.map((item) => { const count = waiting.filter((row) => row.wait.accountId === firm.accountId && (!item.categoryIds || item.categoryIds.includes(row.wait.categoryId))).length; return count ? { ...item, waiting: count } : item; }) });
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
  // v560: API Controlling → „Kontingent voll“ (wie quotaFullOverview / quotaFullAction am Server)
  env.procedures["leadops.quotaFullOverview"] = () => {
    const categories = T().leadCategories ?? []; const leadsNow = (T().leads ?? []).filter((lead) => WAITING.has(String(lead.status)) && quotaWaitOf(lead.metadata));
    return buildQuotaFull({ leads: leadsNow.map((lead) => ({ id: lead.id as number, publicId: String(lead.publicId), name: [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim() || String(lead.company ?? "") || String(lead.publicId), categoryId: Number(lead.categoryId), createdAt: lead.createdAt as string, metadata: lead.metadata })), orders: refillOrders(), gate: leadsNow.length ? loadData() : null, categoryName: (id) => String(categories.find((row) => row.id === id)?.name ?? "Kategorie"), now: new Date() });
  };
  env.procedures["leadops.quotaFullAction"] = async (input: { publicIds?: unknown; action?: string; buyerUserId?: number | null } | null | undefined) => {
    const ids = Array.isArray(input?.publicIds) ? input!.publicIds.map(String) : []; const action = input?.action;
    if (!ids.length) throw new Error("Lead wurde nicht gefunden."); if (action === "kunde" && !input?.buyerUserId) throw new Error("Bitte einen Kunden wählen.");
    const results: Array<{ publicId: string; name: string; ok: boolean; message: string }> = [];
    for (const publicId of ids) {
      const lead = (T().leads ?? []).find((row) => String(row.publicId) === publicId); if (!lead) continue;
      const name = [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim() || String(lead.company ?? "") || publicId; const wait = quotaWaitOf(lead.metadata);
      if (!wait) { results.push({ publicId, name, ok: false, message: "Wartet nicht (mehr) auf ein Kontingent." }); continue; }
      if (action === "stopp") { quota.clear(lead.id as number); env.statusEvent(lead.id as number, String(lead.status), String(lead.status), QUOTA_FULL_STOP_NOTE); results.push({ publicId, name, ok: true, message: "wird nicht mehr nachgeliefert" }); continue; }
      if (action === "jetzt") {
        if (leadStreetMissing(lead.metadata)) { results.push({ publicId, name, ok: false, message: STREET_MISSING_REFUSAL }); continue; }
        const one = (direct ? await direct({ publicIds: [publicId], buyerUserId: wait.buyerUserId }) : null) as { sent?: number; results?: Array<{ ok?: boolean; message?: string; buyerName?: string }> } | null; // ohne Prüfung des Kontingents – bewusst darüber hinaus
        const row = one?.results?.[0]; const ok = Number(one?.sent ?? 0) > 0;
        if (ok) { quota.clear(lead.id as number); const after = (T().leads ?? []).find((item) => item.id === lead.id); env.statusEvent(lead.id as number, String(after?.status ?? lead.status), String(after?.status ?? lead.status), QUOTA_FULL_NOW_NOTE); }
        results.push({ publicId, name, ok, message: ok ? `an ${row?.buyerName ?? wait.who} ausgeliefert` : row?.message ?? "nicht ausgeliefert" }); continue;
      }
      const one = await env.procedures["leadops.deliverLeadsToBuyer"]({ publicIds: [publicId], buyerUserId: input!.buyerUserId }) as { sent?: number; results?: Array<{ message?: string; buyerName?: string }> };
      const row = one?.results?.[0]; const ok = Number(one?.sent ?? 0) > 0; if (ok) quota.clear(lead.id as number);
      results.push({ publicId, name, ok, message: ok ? `an ${row?.buyerName ?? "den Kunden"} ausgeliefert` : row?.message ?? "nicht ausgeliefert" });
    }
    return { done: results.filter((row) => row.ok).length, failed: results.filter((row) => !row.ok).length, results };
  };
  return quota;
}
