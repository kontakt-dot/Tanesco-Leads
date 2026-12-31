import { kombiDueAt, kombiWaiting } from "../../../shared/kombi-leads";
import { quotaWaitOf } from "../../../shared/quota-gate";
import type { Store } from "./store";

/**
 * v585 (Bild vom 31.12., 15:32: „… dass die Kombi-Leads eine extra Sparte bekommen, die später rausgehen, damit ich das immer sehe … differenziert zwischen
 * freigegeben und Kombi-Leads“) – Vorschau wie am Server (server/routers.ts, listLeadsPaged): Reiter „Kombi-Leads“ = Kombi-Leads, die geplant warten (ihr Tag
 * ist noch nicht da – wie heldKombiLeads); sie stehen und zählen nicht mehr unter „Freigegeben“ (unter „Alle“ weiter). Ist ihr Tag da, stehen sie wieder unter
 * „Freigegeben“. Wer auf ein volles Kontingent wartet, steht unter „Kontingent voll“.
 */
type Row = Record<string, any>;
type Handler = (input: any) => unknown;

export function registerKombiLeadsTab(env: { procedures: Record<string, Handler>; store: () => Store }): void {
  const waitingIds = () => { const leads = (((env.store().tables as unknown as Record<string, Row[]>).leads) ?? []); const now = Date.now(); return new Set(leads.filter((lead) => { const mark = kombiWaiting(lead.metadata, String(lead.status)); return Boolean(mark && new Date(kombiDueAt(mark)).getTime() > now) && !quotaWaitOf(lead.metadata); }).map((lead) => Number(lead.id))); };
  const base = env.procedures["leadops.listLeadsPaged"];
  if (!base) return;
  env.procedures["leadops.listLeadsPaged"] = async (input: unknown) => {
    const args = { ...((input ?? {}) as Row) }; const only = Boolean(args.kombiWaitingOnly); delete args.kombiWaitingOnly;
    const waiting = waitingIds();
    if (!waiting.size) {
      const result = await base(input === undefined ? input : args) as Row; const counts = { ...(result?.counts ?? {}), kombi: 0 };
      return only ? { ...result, rows: [], total: 0, page: 1, pageCount: 1, counts } : { ...result, counts };
    }
    // alle Leads in den Filtern (jeder Status) – daraus die Zahl am Reiter und die Liste
    const all = await base({ ...args, status: undefined, duplicatesOnly: false, quotaWaitingOnly: undefined, page: 1, pageSize: 100000 }) as Row;
    const kombiInFilters = ((all?.rows ?? []) as Row[]).filter((row) => waiting.has(Number(row.id)));
    const fix = (counts: Row) => ({ ...counts, kombi: kombiInFilters.length, genehmigt: Math.max(0, Number(counts.genehmigt ?? 0) - kombiInFilters.length) });
    const page = (list: Row[]) => { const size = Number(args.pageSize) === -1 ? Math.max(1, list.length) : Math.max(1, Number(args.pageSize) || 25); const pageCount = Math.max(1, Math.ceil(list.length / size)); const current = Math.min(Math.max(1, Number(args.page) || 1), pageCount); return { rows: list.slice((current - 1) * size, current * size), total: list.length, page: current, pageCount }; };
    if (only) return { ...all, ...page(kombiInFilters), counts: fix((all?.counts ?? {}) as Row) };
    const result = await base(input === undefined ? input : args) as Row;
    if (String(args.status ?? "") === "genehmigt" && !args.quotaWaitingOnly) { // „Freigegeben“ ohne die wartenden Kombi-Leads
      const list = await base({ ...args, page: 1, pageSize: 100000 }) as Row; // eine große Seite statt „Alle“ (-1) – so wie die Vorschau von v538
      return { ...list, ...page(((list?.rows ?? []) as Row[]).filter((row) => !waiting.has(Number(row.id)))), counts: fix((result?.counts ?? {}) as Row) };
    }
    return { ...result, counts: fix((result?.counts ?? {}) as Row) };
  };
}
