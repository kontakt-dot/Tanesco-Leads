import { QUOTA_WAITING_STATUSES, quotaWaitOf } from "../../../shared/quota-gate";
import type { Store } from "./store";

/**
 * v568 (Wunsch vom 28.12., 15:48: „… die Leads, die bei Kontingent voll sind, sollen auch bei Lead Operations → Leads als eigene Liste erscheinen,
 * damit wir sehen, welche dort noch liegen und später ausgeliefert werden“) – Vorschau wie am Server (server/routers.ts, listLeadsPaged):
 * Reiter „Kontingent voll“ = freigegebene (oder neue) Leads mit dem Vermerk „wartet auf das Kontingent“; die Zahl am Reiter gilt für dieselben Filter.
 */
type Row = Record<string, any>;
type Handler = (input: any) => unknown;

export function registerQuotaLeads(env: { procedures: Record<string, Handler>; store: () => Store }): void {
  const base = env.procedures["leadops.listLeadsPaged"]; if (!base) return;
  env.procedures["leadops.listLeadsPaged"] = async (input: unknown) => {
    const args = { ...((input ?? {}) as Row) }; const only = Boolean(args.quotaWaitingOnly); delete args.quotaWaitingOnly;
    const leads = (((env.store().tables as unknown as Record<string, Row[]>).leads) ?? []);
    const waiting = new Set(leads.filter((lead) => (QUOTA_WAITING_STATUSES as readonly string[]).includes(String(lead.status)) && quotaWaitOf(lead.metadata)).map((lead) => Number(lead.id)));
    // alle Leads in den Filtern (jeder Status) – daraus die Zahl am Reiter und, im Reiter selbst, die Liste
    const all = waiting.size ? await base({ ...args, status: undefined, duplicatesOnly: false, page: 1, pageSize: -1 }) as Row : null;
    const inFilters = ((all?.rows ?? []) as Row[]).filter((row) => waiting.has(Number(row.id)));
    if (!only) { const result = await base(input === undefined ? input : args) as Row; return { ...result, counts: { ...(result.counts ?? {}), kontingent: inFilters.length } }; }
    const size = Number(args.pageSize) === -1 ? Math.max(1, inFilters.length) : Math.max(1, Number(args.pageSize) || 25);
    const pageCount = Math.max(1, Math.ceil(inFilters.length / size)); const page = Math.min(Math.max(1, Number(args.page) || 1), pageCount);
    const counts = { ...((all?.counts ?? (await base({ ...args, page: 1 }) as Row).counts) ?? {}), kontingent: inFilters.length };
    return { ...(all ?? {}), rows: inFilters.slice((page - 1) * size, page * size), total: inFilters.length, page, pageCount, counts };
  };
}
