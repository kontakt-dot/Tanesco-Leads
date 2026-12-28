/**
 * v542 – „API Controlling“, Reiter „Nicht ausgeliefert“ in der Vorschau: Spiegel von server/not-delivered.ts mit dem Demo-Speicher. Regeln und Texte kommen aus
 * shared/not-delivered.ts; die offenen API-Fehler aus der Vorschau-Seite „API-Fehler“ (dieselbe Rechnung).
 */
import { quotaWaitOf } from "../../../shared/quota-gate"; // v550
import { retryInfoOf } from "../../../shared/delivery-retry";
import { kombiDueAt, kombiWaiting } from "../../../shared/kombi-leads";
import { approvedAtOf, daysBetween, notDeliveredOverview, notDeliveredReason, type NotDeliveredRow, type ProblemForLead } from "../../../shared/not-delivered";
import type { Row, Store } from "./store";

type Env = { store: () => Store; tenantId: () => number; call: (path: string, input?: unknown) => unknown };
const numberList = (value: unknown): number[] => (Array.isArray(value) ? value.map(Number).filter((item) => Number.isInteger(item) && item > 0) : []);
const timeOf = (value: unknown) => new Date(value as string | number | Date).getTime() || 0;

export function notDeliveredProcedures(env: Env) {
  return {
    "leadops.notDeliveredLeads": async () => {
      const T = env.store().tables as unknown as Record<string, Row[]>; const tenantId = env.tenantId(); const now = new Date();
      const approved = (T.leads ?? []).filter((row) => row.tenantId === tenantId && (row.kind ?? "verkauf") === "verkauf" && row.status === "genehmigt");
      // Kombi-Leads, die geplant ihre Woche warten, gehören nicht dazu (wie die Kachel unter „Leads“)
      const held = new Set(approved.filter((row) => { const mark = kombiWaiting(row.metadata, String(row.status)); return Boolean(mark && timeOf(kombiDueAt(mark)) > now.getTime()); }).map((row) => row.id));
      // v571 (Wunsch vom 28.12., 18:33: „hier überschneidet es sich auch“): wer auf ein volles Kontingent wartet, steht nur unter „Kontingent voll“ – hier nur seine Zahl
      const quotaWaiting = approved.filter((row) => !held.has(row.id) && quotaWaitOf(row.metadata)).length;
      const list = approved.filter((row) => !held.has(row.id) && !quotaWaitOf(row.metadata));
      const ids = new Set(list.map((row) => row.id));
      const byLead = new Map<number, Row[]>();
      for (const event of (T.leadStatusEvents ?? []).filter((row) => ids.has(Number(row.leadId)))) { const items = byLead.get(Number(event.leadId)) ?? []; items.push(event); byLead.set(Number(event.leadId), items); }
      for (const items of Array.from(byLead.values())) items.sort((a, b) => timeOf(b.occurredAt ?? b.createdAt) - timeOf(a.occurredAt ?? a.createdAt) || b.id - a.id);
      const overview = (await Promise.resolve(env.call("leadops.apiErrorOverview", {})).catch(() => null)) as { problems?: Array<ProblemForLead & { leadId: number }> } | null;
      const problems = new Map<number, ProblemForLead>(); for (const problem of overview?.problems ?? []) if (!problems.has(problem.leadId)) problems.set(problem.leadId, problem);
      const configs = T.orderOperationalConfigs ?? []; const covered = new Set<number>();
      for (const order of (T.orders ?? []).filter((row) => row.tenantId === tenantId && ["offen", "aktiv"].includes(String(row.status)))) {
        const config = configs.find((row) => row.orderId === order.id); if (config && config.active === false) continue;
        if (order.categoryId) covered.add(Number(order.categoryId)); for (const id of numberList(config?.categoryIds)) covered.add(id);
      }
      const liveStops = new Set((T.deliveryStops ?? []).filter((row) => row.active !== false).map((row) => Number(row.chainId)));
      for (const chain of (T.deliveryChains ?? []).filter((row) => row.tenantId === tenantId && row.status === "aktiv")) if (liveStops.has(chain.id) && chain.categoryId) covered.add(Number(chain.categoryId));
      const settings = (await Promise.resolve(env.call("leadops.getCallQaSettings")).catch(() => null)) as { autoDeliver?: boolean } | null;
      const categoryName = new Map((T.leadCategories ?? []).map((row) => [row.id, String(row.name)])); const supplierName = new Map((T.suppliers ?? []).map((row) => [row.id, String(row.name)]));
      const rows: NotDeliveredRow[] = list.map((lead) => {
        const events = byLead.get(lead.id) ?? []; const created = new Date(timeOf(lead.createdAt) || now.getTime());
        const approvedAt = approvedAtOf(events.map((event) => ({ previousStatus: (event.previousStatus ?? null) as string | null, nextStatus: (event.nextStatus ?? null) as string | null, at: new Date(timeOf(event.occurredAt ?? event.createdAt)) })), created);
        const notes = events.filter((event) => event.note && timeOf(event.occurredAt ?? event.createdAt) >= approvedAt.getTime() - 60_000).map((event) => ({ note: String(event.note) }));
        const meta = lead.metadata && typeof lead.metadata === "object" && !Array.isArray(lead.metadata) ? lead.metadata as Record<string, unknown> : {};
        const category = categoryName.get(lead.categoryId) ?? "ohne Kategorie"; const problem = problems.get(lead.id) ?? null;
        const reason = notDeliveredReason({ quotaWait: quotaWaitOf(lead.metadata) /* v550 */, problem: problem ? { kind: problem.kind, title: problem.title, advice: problem.advice, detail: problem.detail ?? null, parts: problem.parts ?? [] } : null, retry: retryInfoOf(lead.metadata, String(lead.status)), notes, categoryName: category, hasActiveDelivery: covered.has(Number(lead.categoryId)), autoDeliver: settings?.autoDeliver ?? true, fromCall: Boolean(meta.callRecordId) });
        const name = [lead.firstName, lead.lastName].filter(Boolean).join(" ") || String(lead.company ?? lead.publicId);
        return { leadId: lead.id, publicId: String(lead.publicId), name, categoryId: (lead.categoryId ?? null) as number | null, categoryName: category, supplierName: (lead.supplierName as string | null) ?? (lead.supplierId ? supplierName.get(lead.supplierId) ?? null : null), createdAt: created.toISOString(), approvedAt: approvedAt.toISOString(), days: daysBetween(approvedAt, now), reason };
      });
      return notDeliveredOverview(rows, held.size, quotaWaiting);
    },
  };
}
