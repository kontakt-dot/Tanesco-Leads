import { QUOTA_WAITING_STATUSES, quotaWaitOf } from "../../../shared/quota-gate";
import type { Store } from "./store";

/**
 * v568 (Wunsch vom 28.12., 15:48: „… die Leads, die bei Kontingent voll sind, sollen auch bei Lead Operations → Leads als eigene Liste erscheinen,
 * damit wir sehen, welche dort noch liegen und später ausgeliefert werden“) – Vorschau wie am Server (server/routers.ts, listLeadsPaged):
 * Reiter „Kontingent voll“ = freigegebene (oder neue) Leads mit dem Vermerk „wartet auf das Kontingent“; die Zahl am Reiter gilt für dieselben Filter.
 * v571 (Wünsche vom 28.12., 18:32/18:33: „Freigeben und Kontingent voll überschneidet sich – das verwirrt“): wer wartet, steht und zählt nur unter
 * „Kontingent voll“ – nicht unter „Neu“ oder „Freigegeben“ und nicht bei „Nicht ausgeliefert“ (leadsOverview.ready).
 */
type Row = Record<string, any>;
type Handler = (input: any) => unknown;

export function registerQuotaLeads(env: { procedures: Record<string, Handler>; store: () => Store }): void {
  const waitingIds = () => { const leads = (((env.store().tables as unknown as Record<string, Row[]>).leads) ?? []); return new Set(leads.filter((lead) => (QUOTA_WAITING_STATUSES as readonly string[]).includes(String(lead.status)) && quotaWaitOf(lead.metadata)).map((lead) => Number(lead.id))); };
  const base = env.procedures["leadops.listLeadsPaged"];
  if (base) env.procedures["leadops.listLeadsPaged"] = async (input: unknown) => {
    const args = { ...((input ?? {}) as Row) }; const only = Boolean(args.quotaWaitingOnly); delete args.quotaWaitingOnly;
    const waiting = waitingIds();
    if (!waiting.size) { // v573: wartet keiner, ist der Reiter „Kontingent voll“ leer – wie am Server (vorher zeigte die Vorschau dort alle Leads)
      const result = await base(input === undefined ? input : args) as Row; const counts = { ...(result.counts ?? {}), kontingent: 0 };
      return only ? { ...result, rows: [], total: 0, page: 1, pageCount: 1, counts } : { ...result, counts };
    }
    // alle Leads in den Filtern (jeder Status) – daraus die Zahlen der Reiter und die Liste
    const all = await base({ ...args, status: undefined, duplicatesOnly: false, page: 1, pageSize: -1 }) as Row;
    const inFilters = ((all?.rows ?? []) as Row[]); const waitingInFilters = inFilters.filter((row) => waiting.has(Number(row.id)));
    const counts: Row = { ...((all?.counts ?? {}) as Row), kontingent: waitingInFilters.length };
    for (const row of waitingInFilters) { const status = String(row.status); if (typeof counts[status] === "number") counts[status] = Math.max(0, counts[status] - 1); } // v571: nur unter „Kontingent voll“
    const page = (list: Row[]) => { const size = Number(args.pageSize) === -1 ? Math.max(1, list.length) : Math.max(1, Number(args.pageSize) || 25); const pageCount = Math.max(1, Math.ceil(list.length / size)); const current = Math.min(Math.max(1, Number(args.page) || 1), pageCount); return { rows: list.slice((current - 1) * size, current * size), total: list.length, page: current, pageCount }; };
    if (only) return { ...all, ...page(waitingInFilters), counts };
    const status = args.status ? String(args.status) : "";
    if (status && (QUOTA_WAITING_STATUSES as readonly string[]).includes(status)) { // v571: „Neu“ und „Freigegeben“ ohne die wartenden
      const list = await base({ ...args, page: 1, pageSize: -1 }) as Row;
      return { ...list, ...page(((list?.rows ?? []) as Row[]).filter((row) => !waiting.has(Number(row.id)))), counts };
    }
    const result = await base(input === undefined ? input : args) as Row; return { ...result, counts };
  };
  // v571: „Nicht ausgeliefert“ (Kachel unter „Leads“, Kasten unter API Controlling) ohne die, die auf ein Kontingent warten
  const overview = env.procedures["leadops.leadsOverview"];
  if (overview) env.procedures["leadops.leadsOverview"] = async (input: unknown) => {
    const result = await overview(input) as Row; const leads = (((env.store().tables as unknown as Record<string, Row[]>).leads) ?? []);
    const quotaWaiting = leads.filter((lead) => String(lead.status) === "genehmigt" && quotaWaitOf(lead.metadata)).length;
    return result && typeof result === "object" ? { ...result, ready: Math.max(0, Number(result.ready ?? 0) - quotaWaiting), quotaWaiting } : result;
  };
}
