/**
 * v565 – Rückmeldungen über die Schnittstelle in der Vorschau (Spiegel von server/reclaim-log.ts). Die Vorschau hat keine echte Adresse /api/reclaim –
 * darum stehen bei Käufern mit der Vorlage GoHighLevel drei erfundene Beispiele: Testlead, Dublette zum Prüfen, Frist abgelaufen. Andere Käufer: leer.
 */
import { RECLAIM_LOG_SHOWN, type ReclaimLogRow, type ReclaimLogView } from "../../../shared/reclaim-log";
import type { Row, Store } from "./store";

type Handler = (input: any) => unknown;
type Env = { procedures: Record<string, Handler>; store: () => Store };
const time = (value: unknown) => new Date(value as string | number | Date).getTime();

export function demoReclaimRows(store: Store, membershipId: number, now = new Date()): ReclaimLogRow[] {
  const tables = store.tables as unknown as Record<string, Row[]>;
  const ghl = (tables.deliveryEndpoints ?? []).some((endpoint) => endpoint.membershipId === membershipId && /"vorlage"\s*:\s*"gohighlevel"/.test(String(endpoint.bodyTemplate ?? "")));
  if (!ghl) return [];
  const leads = (tables.leads ?? []).filter((lead) => lead.tenantId === 1 && typeof lead.publicId === "string").sort((a, b) => time(b.createdAt) - time(a.createdAt));
  const lead = leads[0]; const older = leads[1] ?? leads[0];
  const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();
  return [
    { id: 3, at: at(5), leadId: lead?.id ?? null, leadRef: lead ? String(lead.id) : "1", leadPublicId: lead?.publicId ?? null, reason: "duplikat", outcome: "angelegt", httpStatus: 200, claimId: null },
    { id: 2, at: at(30), leadId: older?.id ?? null, leadRef: older ? String(older.id) : "2", leadPublicId: older?.publicId ?? null, reason: "duplikat", outcome: "frist_vorbei", httpStatus: 403, claimId: null },
    { id: 1, at: at(52), leadId: null, leadRef: "TEST-7KQ2MX", leadPublicId: null, reason: "duplikat", outcome: "test", httpStatus: 200, claimId: null },
  ];
}

export function registerReclaimLog(env: Env): void {
  env.procedures["leadops.reclaimLog"] = (input: { membershipId: number; limit?: number }): ReclaimLogView => {
    const rows = demoReclaimRows(env.store(), Number(input?.membershipId)).slice(0, Math.max(1, Math.min(200, Number(input?.limit) || RECLAIM_LOG_SHOWN)));
    return { rows, total: rows.length, shown: rows.length };
  };
}
