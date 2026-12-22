/**
 * v545 (Wunsch vom 22.12.: „Ohne Straße und Hausnummer muss der auch bei API Controlling landen als Fehlermeldung“) – Spiegel des Servers in der Vorschau.
 * Die Auslieferung selbst (deliverLeadCore in ./backend) prüft das schon. Hier die beiden Wege, die am Server eigene Prüfungen haben:
 *  - direkt an einen Käufer (server/direct-delivery.ts → „leadops.deliverLeadsToBuyer“),
 *  - „Käufer zuordnen“ („leadops.assignLeadsToMember“ – zugeordnet heißt: gilt als ausgeliefert).
 * Ein Lead ohne Straße und Hausnummer geht dabei nicht raus; am Lead steht „Auslieferung nicht möglich: Straße und Hausnummer fehlen …“ – so steht er
 * unter API Controlling (shared/api-errors.ts erklärt den Vermerk als „Angaben fehlen“).
 */
import { NOT_POSSIBLE_PREFIX, STREET_MISSING_REFUSAL, leadStreetMissing } from "../../../shared/api-errors";
import { blockIndex, findBlock, type BlockEntry } from "../../../shared/lead-contact-blocks";
import type { Row, Store } from "./store";

type Handler = (input: any) => unknown;
type Env = { store: () => Store; statusEvent: (leadId: number, previous: string | null, next: string, note: string) => void; procedures: Record<string, Handler> };

/** wie SENDABLE (server/direct-delivery.ts) und ASSIGNABLE_TO_BUYER (server/routers.ts) */
const OPEN_FOR_BUYER = new Set(["neu", "genehmigt", "hängend", "dublette", "vorab_abgelehnt"]);

export function registerStreetRequired(env: Env): void {
  const T = () => env.store().tables;
  const leadsOf = (publicIds: unknown): Row[] => { const ids = new Set(Array.isArray(publicIds) ? publicIds.map(String) : []); return T().leads.filter((lead) => ids.has(String(lead.publicId))); };
  const delivered = (lead: Row) => T().leadDeliveries.some((row) => row.leadId === lead.id && (row.result === "angeboten" || row.result === "angenommen"));
  /** derselbe Vermerk wie am Server (noteDeliveryFailure) – höchstens alle 6 Stunden einmal */
  const note = (lead: Row) => {
    const text = `${NOT_POSSIBLE_PREFIX}${STREET_MISSING_REFUSAL}`.slice(0, 900);
    const last = T().leadStatusEvents.filter((row) => row.leadId === lead.id).sort((a, b) => Number(b.id) - Number(a.id))[0];
    if (!(last?.note === text && Date.now() - new Date(last.occurredAt).getTime() < 6 * 3_600_000)) env.statusEvent(lead.id, String(lead.status), String(lead.status), text);
  };
  const without = (publicIds: unknown, stopped: Row[]): string[] => (Array.isArray(publicIds) ? publicIds.map(String) : []).filter((id) => !stopped.some((lead) => String(lead.publicId) === id));
  /** Reihenfolge wie am Server: Ein gesperrter Kontakt (Sperrliste, v474) wird zuerst als gesperrt gemeldet – die Straße kommt danach. */
  const blockedNow = (): ((lead: Row) => boolean) => { const index = blockIndex((T().leadContactBlocks ?? []) as unknown as BlockEntry[]); return (lead) => Boolean(findBlock(index, { phone: lead.phone, email: lead.email, country: (lead.country as string | null) ?? "DE" })); };

  const direct = env.procedures["leadops.deliverLeadsToBuyer"];
  if (direct) env.procedures["leadops.deliverLeadsToBuyer"] = async (input: { publicIds?: unknown; buyerUserId?: number; allowRepeat?: boolean } | null | undefined) => {
    // wie deliverLeadToBuyer am Server: Käufer nicht aktiv, Sperrliste, schon an jemanden geliefert – das meldet die Auslieferung selbst; erst danach zählt die Straße
    const member = T().memberships.find((row) => row.userId === input?.buyerUserId && row.partnerType === "käufer");
    const blocked = blockedNow();
    const reachesStreet = (lead: Row) => input?.allowRepeat || ((OPEN_FOR_BUYER.has(String(lead.status)) || (lead.status === "zugewiesen" && lead.assignedUserId === input?.buyerUserId)) && !delivered(lead));
    const stopped = member?.status === "aktiv" ? leadsOf(input?.publicIds).filter((lead) => leadStreetMissing(lead.metadata) && !blocked(lead) && reachesStreet(lead)) : [];
    if (!stopped.length) return direct(input);
    const buyer = T().users.find((row) => row.id === input?.buyerUserId); const buyerName = String(buyer?.company ?? buyer?.name ?? "Käufer");
    for (const lead of stopped) note(lead);
    const failed = stopped.map((lead) => ({ publicId: String(lead.publicId), ok: false, buyerName, message: STREET_MISSING_REFUSAL, partnerReference: null, unitPrice: "0.00" }));
    const rest = without(input?.publicIds, stopped);
    if (!rest.length) return { sent: 0, failed: failed.length, results: failed };
    const other = await direct({ ...input, publicIds: rest }) as { sent: number; failed: number; results: unknown[] };
    return { ...other, failed: other.failed + failed.length, results: [...other.results, ...failed] };
  };

  const assign = env.procedures["leadops.assignLeadsToMember"];
  if (assign) env.procedures["leadops.assignLeadsToMember"] = async (input: { publicIds?: unknown; userId?: number } | null | undefined) => {
    const buyer = T().memberships.some((row) => row.userId === input?.userId && row.partnerType === "käufer");
    const blocked = blockedNow();
    const stopped = buyer ? leadsOf(input?.publicIds).filter((lead) => OPEN_FOR_BUYER.has(String(lead.status)) && leadStreetMissing(lead.metadata) && !blocked(lead)) : [];
    if (!stopped.length) return assign(input);
    for (const lead of stopped) note(lead);
    const rest = without(input?.publicIds, stopped);
    if (!rest.length) return { updated: 0, assigned: 0, noStreet: stopped.length };
    return { ...(await assign({ ...input, publicIds: rest }) as Row), noStreet: stopped.length };
  };
}
