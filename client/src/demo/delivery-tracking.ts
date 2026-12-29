import { callPeriodRange, type CallPeriodKey } from "../../../shared/call-period";
import { buildDeliveryTracking, KOMBI_NOTE_PREFIX, type DeliveryTracking, type TrackDeliveryInput, type TrackLeadInput, type TrackNoteInput } from "../../../shared/delivery-tracking";
import { leadDisplayName } from "../../../shared/lead-fields";
import { QUOTA_FULL_NOW_NOTE } from "../../../shared/quota-full";
import { QUOTA_WAIT_PREFIX } from "../../../shared/quota-gate";
import { REFILL_NOTE_PREFIX } from "../../../shared/refill";
import type { Store } from "./store";

/**
 * v576 – Vorschau wie am Server (server/delivery-tracking.ts): API Controlling → „Tracking“. Dieselbe Rechnung (shared/delivery-tracking.ts) aus dem
 * Lead-Log, den Auslieferungen und dem Vermerk am Kombi-Lead. Hat die Vorschau noch keinen nachgelieferten Lead und keinen Kombi-Lead, zeigt sie Beispiele
 * aus ausgelieferten Leads der Vorschau (nur in der Antwort – im Speicher der Vorschau ändert sich nichts).
 */
type Row = Record<string, any>;
type Handler = (input: any) => unknown;
const SHIPPED = new Set(["angeboten", "angenommen", "reklamiert"]);
const DAY = 86_400_000;
const WEEKDAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const weekdayOf = (at: number) => WEEKDAYS[new Date(new Date(at).toLocaleString("en-US", { timeZone: "Europe/Berlin" })).getDay()];

export function registerDeliveryTracking(env: { procedures: Record<string, Handler>; store: () => Store }): void {
  const tables = () => env.store().tables as unknown as Record<string, Row[]>;
  const inputs = () => {
    const all = tables(); const categoryName = new Map((all.leadCategories ?? []).map((row) => [Number(row.id), String(row.name ?? "")]));
    const orderName = new Map((all.orders ?? []).map((row) => [Number(row.id), (row.name || row.orderNumber || null) as string | null]));
    const leadOf = new Map((all.leads ?? []).map((row) => [Number(row.id), row]));
    const notes: TrackNoteInput[] = (all.leadStatusEvents ?? []).filter((row) => typeof row.note === "string" && (row.note.startsWith(QUOTA_WAIT_PREFIX) || row.note.startsWith(REFILL_NOTE_PREFIX) || row.note.startsWith(KOMBI_NOTE_PREFIX) || row.note === QUOTA_FULL_NOW_NOTE)).map((row) => ({ leadId: Number(row.leadId), at: row.occurredAt, note: String(row.note) }));
    const marked = new Set<number>(notes.filter((row) => row.note?.startsWith(QUOTA_WAIT_PREFIX)).map((row) => row.leadId));
    for (const lead of all.leads ?? []) { const meta = lead.metadata && typeof lead.metadata === "object" ? lead.metadata as Row : {}; if (meta.kombi || meta.quotaRefill || meta.quotaWait) marked.add(Number(lead.id)); }
    const deliveries: TrackDeliveryInput[] = (all.leadDeliveries ?? []).filter((row) => SHIPPED.has(String(row.result))).map((row) => ({ leadId: Number(row.leadId), at: row.occurredAt, buyerName: String(row.buyerName ?? ""), orderName: row.orderId ? orderName.get(Number(row.orderId)) ?? null : null }));
    const leads: TrackLeadInput[] = Array.from(marked).map((id) => leadOf.get(id)).filter((lead): lead is Row => Boolean(lead)).map((lead) => ({ id: Number(lead.id), publicId: String(lead.publicId), name: leadDisplayName(lead) || String(lead.publicId), categoryName: categoryName.get(Number(lead.categoryId)) ?? "", metadata: lead.metadata }));
    return { leads, notes, deliveries, leadOf, categoryName, orderName };
  };
  /** Beispiele aus ausgelieferten Leads der Vorschau: zwei von drei „Kontingent voll“ (nach Plan, jeder fünfte von Hand), jeder dritte als Kombi-Lead */
  const examples = (base: ReturnType<typeof inputs>): { leads: TrackLeadInput[]; notes: TrackNoteInput[] } => {
    const latest = new Map<number, TrackDeliveryInput>(); for (const row of [...base.deliveries].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())) if (!latest.has(row.leadId)) latest.set(row.leadId, row);
    const picked = Array.from(latest.values()).slice(0, 40); const leads: TrackLeadInput[] = []; const notes: TrackNoteInput[] = [];
    picked.forEach((delivery, index) => {
      const lead = base.leadOf.get(delivery.leadId); if (!lead) return; const at = new Date(delivery.at).getTime(); const name = leadDisplayName(lead) || String(lead.publicId);
      if (index % 3 === 2) {
        const from = picked[(index + 1) % picked.length]; const of = base.leadOf.get(from.leadId) ?? lead; const day = weekdayOf(at);
        leads.push({ id: Number(lead.id), publicId: String(lead.publicId), name, categoryName: "Kombi-Leads", metadata: { kombi: { of: Number(of.id), ofPublicId: String(of.publicId), ofCategory: "Photovoltaik", why: "Kombi Lead: ja", createdAt: new Date(at - 7 * DAY).toISOString(), releaseAt: new Date(at - 60_000).toISOString(), waitDays: 7, releasedAt: new Date(at).toISOString(), stoppedAt: null, stopReason: null, ofAt: new Date(at - 7 * DAY).toISOString(), plannedAt: null } } });
        notes.push({ leadId: Number(lead.id), at: new Date(at + 1000), note: `Kombi-Lead von ${of.publicId} nach dem Plan der Auslieferung „${delivery.orderName ?? "Photovoltaik"}“ mitgeliefert (${day} ${day === "Donnerstag" ? "der Rest" : "40"}) – geht als Wärmepumpe an den Käufer.` });
        return;
      }
      const waited = (1 + (index % 6)) * DAY + 3 * 3_600_000; const day = weekdayOf(at);
      leads.push({ id: Number(lead.id), publicId: String(lead.publicId), name, categoryName: base.categoryName.get(Number(lead.categoryId)) ?? "", metadata: {} });
      notes.push({ leadId: Number(lead.id), at: new Date(at - waited), note: `${QUOTA_WAIT_PREFIX} von ${delivery.buyerName} (Beispiel der Vorschau).` });
      notes.push({ leadId: Number(lead.id), at: new Date(at + 1000), note: index % 5 === 4 ? QUOTA_FULL_NOW_NOTE : `${REFILL_NOTE_PREFIX} (${day} ${day === "Donnerstag" ? "der Rest" : "40"})` });
    });
    return { leads, notes };
  };

  env.procedures["leadops.deliveryTracking"] = async (input: { period?: CallPeriodKey | null; from?: string | null; to?: string | null } | undefined): Promise<DeliveryTracking> => {
    const range = callPeriodRange({ period: input?.period ?? "7", from: input?.from ?? null, to: input?.to ?? null });
    const base = inputs();
    if (buildDeliveryTracking({ leads: base.leads, notes: base.notes, deliveries: base.deliveries }).total > 0) return buildDeliveryTracking({ leads: base.leads, notes: base.notes, deliveries: base.deliveries, from: range.from, to: range.to });
    const extra = examples(base); const real = new Set(base.leads.map((lead) => lead.id));
    return buildDeliveryTracking({ leads: [...base.leads, ...extra.leads.filter((lead) => !real.has(lead.id))], notes: [...base.notes, ...extra.notes], deliveries: base.deliveries, from: range.from, to: range.to });
  };
}
