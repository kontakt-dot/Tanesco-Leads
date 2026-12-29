import { FAILURE_LABEL, failureKindOf } from "../../../shared/call-failure";
import { callPeriodRange, type CallPeriodKey } from "../../../shared/call-period";
import { CONTROLLING_EXPORT_LIMIT, FAILED_LEADS_SHOWN, controllingExportTable, exportStamp, type ControllingExportArea, type ControllingExportItem } from "../../../shared/controlling-export";
import type { ExportLead } from "../../../shared/lead-export";
import { leadDisplayName } from "../../../shared/lead-fields";
import { notDeliveredLabel, type NotDeliveredOverview } from "../../../shared/not-delivered";
import type { QuotaFullOverview } from "../../../shared/quota-full";
import { trackKindsText, waitedText, type DeliveryTracking } from "../../../shared/delivery-tracking";
import type { Store } from "./store";

/**
 * v571 – Vorschau wie am Server (server/controlling-export.ts): „Liste herunterladen“ unter API Controlling (Nicht ausgeliefert, Kontingent voll,
 * Fehlgeschlagene Gespräche) und die fehlgeschlagenen Gespräche als Leads. Nur lesen; dieselbe Tabelle aus shared/controlling-export.ts.
 */
type Row = Record<string, any>;
type Handler = (input: any) => unknown;

export function registerControllingExport(env: { procedures: Record<string, Handler>; store: () => Store }): void {
  const tables = () => env.store().tables as unknown as Record<string, Row[]>;
  const exportLeads = (leadIds: number[]): Map<number, ExportLead> => {
    const all = tables(); const wanted = new Set(leadIds); const out = new Map<number, ExportLead>();
    const supplierName = new Map((all.suppliers ?? []).map((row) => [Number(row.id), String(row.name ?? "")]));
    const deliveries = (all.leadDeliveries ?? []).filter((row) => wanted.has(Number(row.leadId)) && ["angeboten", "angenommen", "reklamiert"].includes(String(row.result))).sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());
    for (const lead of all.leads ?? []) {
      if (!wanted.has(Number(lead.id))) continue; const latest = deliveries.find((row) => Number(row.leadId) === Number(lead.id));
      out.set(Number(lead.id), { ...(lead as ExportLead), supplierName: lead.supplierName ?? (lead.supplierId ? supplierName.get(Number(lead.supplierId)) ?? null : null), buyerName: latest?.buyerName ?? null, deliveredAt: latest?.occurredAt ?? null });
    }
    return out;
  };
  const categories = () => (tables().leadCategories ?? []).map((row) => ({ id: Number(row.id), name: String(row.name) }));
  const fields = () => (tables().categoryFields ?? []).map((row) => ({ categoryId: Number(row.categoryId), fieldKey: String(row.fieldKey), label: String(row.label ?? row.fieldKey) }));
  const failedCalls = (input: { period?: CallPeriodKey | null; from?: string | null; to?: string | null } | undefined) => {
    const { from, to } = callPeriodRange({ period: input?.period ?? null, from: input?.from ?? null, to: input?.to ?? null } as never);
    const timeOf = (row: Row) => new Date(row.startedAt ?? row.createdAt ?? 0).getTime();
    return (tables().callRecords ?? []).filter((row) => row.status === "fehlgeschlagen" && !row.failedDoneAt && (!from || timeOf(row) >= from.getTime()) && (!to || timeOf(row) < to.getTime()))
      .sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime()).slice(0, CONTROLLING_EXPORT_LIMIT);
  };

  env.procedures["leadops.exportControllingLeads"] = async (input: { area: ControllingExportArea; publicIds?: string[]; callIds?: number[]; period?: CallPeriodKey | null; from?: string | null; to?: string | null }) => {
    const wanted = input.publicIds?.length ? new Set(input.publicIds) : null; let items: ControllingExportItem[] = [];
    if (input.area === "nicht_ausgeliefert") {
      const overview = await env.procedures["leadops.notDeliveredLeads"]?.(undefined) as NotDeliveredOverview | undefined;
      const rows = (overview?.rows ?? []).filter((row) => !wanted || wanted.has(row.publicId)); const found = exportLeads(rows.map((row) => row.leadId));
      items = rows.map((row) => ({ lead: found.get(row.leadId) ?? null, categoryId: row.categoryId, extra: [notDeliveredLabel(row.reason.kind), row.reason.title, row.reason.todo, exportStamp(row.approvedAt)] }));
    } else if (input.area === "tracking") { // v576: wie am Server – die Zeilen des Trackings im Zeitraum
      const tracking = await env.procedures["leadops.deliveryTracking"]?.({ period: input.period ?? "7", from: input.from ?? null, to: input.to ?? null }) as DeliveryTracking | undefined;
      const rows = (tracking?.rows ?? []).filter((row) => !wanted || wanted.has(row.publicId)); const found = exportLeads(rows.map((row) => row.leadId));
      items = rows.map((row) => ({ lead: found.get(row.leadId) ?? null, extra: [exportStamp(row.deliveredAt), row.orderName ? `${row.buyerName} (Auslieferung „${row.orderName}“)` : row.buyerName, trackKindsText(row.kinds), row.how, exportStamp(row.waitedSince), waitedText(row.waitedHours)] }));
    } else if (input.area === "kontingent") {
      const overview = await env.procedures["leadops.quotaFullOverview"]?.(undefined) as QuotaFullOverview | undefined;
      const rows = (overview?.groups ?? []).flatMap((group) => group.leads.map((lead) => ({ who: group.who, lead }))).filter((row) => !wanted || wanted.has(row.lead.publicId)); const found = exportLeads(rows.map((row) => row.lead.leadId));
      items = rows.map((row) => ({ lead: found.get(row.lead.leadId) ?? null, categoryId: row.lead.categoryId, extra: [row.who, exportStamp(row.lead.since), row.lead.stopped ? "nicht mehr von selbst – nur von Hand" : row.lead.when] }));
    } else {
      const onlyCalls = input.callIds?.length ? new Set(input.callIds) : null; const calls = failedCalls(input).filter((call) => !onlyCalls || onlyCalls.has(Number(call.id)));
      const found = exportLeads(calls.map((call) => Number(call.leadId ?? 0)));
      items = calls.filter((call) => !wanted || (call.leadId && wanted.has(found.get(Number(call.leadId))?.publicId ?? ""))).map((call) => ({ lead: call.leadId ? found.get(Number(call.leadId)) ?? null : null, phone: call.phone ?? null, categoryId: call.leadCategoryId ?? null, extra: [exportStamp(call.startedAt ?? call.createdAt), call.campaign ?? "", FAILURE_LABEL[failureKindOf(call.error)]] }));
    }
    const table = controllingExportTable(input.area, items, categories(), fields());
    return { ...table, count: table.rows.length };
  };

  env.procedures["leadops.failedCallLeads"] = async (input: { period?: CallPeriodKey | null; from?: string | null; to?: string | null } | undefined) => {
    const calls = failedCalls(input); const shown = calls.slice(0, FAILED_LEADS_SHOWN);
    const leads = new Map((tables().leads ?? []).map((lead) => [Number(lead.id), lead])); const categoryName = new Map(categories().map((row) => [row.id, row.name]));
    const iso = (value: unknown) => { if (!value) return null; const date = new Date(value as string); return Number.isNaN(date.getTime()) ? null : date.toISOString(); };
    return { total: calls.length, rows: shown.map((call) => { const lead = call.leadId ? leads.get(Number(call.leadId)) : undefined; return { callId: Number(call.id), at: iso(call.startedAt ?? call.createdAt), campaign: call.campaign ?? null, reason: FAILURE_LABEL[failureKindOf(call.error)], lead: lead ? { publicId: String(lead.publicId), name: leadDisplayName(lead) } : null, phone: String(lead?.phone ?? call.phone ?? "").trim(), categoryName: categoryName.get(Number(lead?.categoryId ?? call.leadCategoryId ?? 0)) ?? "" }; }) };
  };
}
