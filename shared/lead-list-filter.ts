import { customerKey } from "./customer-scope";
import { supplierNameKey } from "./supplier-scope";

/**
 * v469 (Fehler vom 09.12.: „Wenn ich bei Leads nach Kunden oder Lieferanten filter, geht das nicht – korrigier das“):
 * Die Filter „Käufer“ und „Lieferant“ der Seite „Leads“.
 *
 * Bis v468 fand „Käufer“ nur Leads, die einem Käufer von Hand zugeordnet waren („Käufer zuordnen“) – nicht die Leads, die über eine Auslieferung
 * oder direkt an ihn gingen. Die Spalte „Käufer“ zeigte ihn trotzdem (aus der Lieferung): Die Liste war mit Filter also fast immer leer.
 * „Lieferant“ fand nur Leads mit Lieferanten-Profil – nicht die, bei denen nur der Name am Lead steht (so zeigt ihn die Spalte „Lieferant“).
 *
 * Jetzt zählt, was die Liste zeigt:
 *  • Käufer: der Lead ist ihm zugeordnet ODER er hat ihn bekommen (angeboten, angenommen, auch später reklamiert) ODER er war der letzte, an den
 *    der Lead ging, und hat ihn abgelehnt (dann steht der Lead unter „PrePing abgelehnt“ bzw. „Dubletten“ bei ihm). Hat er abgelehnt und ein
 *    anderer Käufer hat den Lead danach bekommen, gehört der Lead zu dem anderen. Übersprungene Versuche zählen nicht.
 *  • Lieferant: das Profil des Leads – oder, ohne Profil, der Name am Lead (ohne Groß-/Kleinschreibung); Quellen ohne Profil sind eigens wählbar.
 * Reine Rechnung: Server und Vorschau geben dieselben Zeilen hinein.
 */
export const SENT_RESULTS: readonly string[] = ["angeboten", "angenommen", "reklamiert", "abgelehnt"];
export const ARRIVED_RESULTS: readonly string[] = ["angeboten", "angenommen", "reklamiert"];

/** Woran ein Käufer zu erkennen ist: an seinen Konten und an seinen Namen (Firma, Name des Kontos, Name in seinen Auslieferungen). */
export type BuyerIdentity = { userIds: number[]; names: string[] };
export type BuyerDelivery = { leadId: number; buyerName: string | null; /** Konto der Station, sonst der Auslieferung */ buyerUserId?: number | null; result: string; occurredAt: Date };
const validId = (id: number | null | undefined): id is number => typeof id === "number" && Number.isInteger(id) && id > 0;

/** Konto und Namen eines Käufers zusammenfassen; `known`: derselbe Kunde, wie ihn das Dashboard kennt (weitere Konten und Namen). */
export function buyerIdentity(userId: number, names: Array<string | null | undefined>, known?: { userIds?: readonly number[]; aliases?: readonly string[] } | null): BuyerIdentity {
  return { userIds: Array.from(new Set([userId, ...(known?.userIds ?? [])].filter(validId))), names: Array.from(new Set([...names, ...(known?.aliases ?? [])].map(customerKey).filter(Boolean))) };
}

/** Ging diese Lieferung an den Käufer? Am Konto (Station oder Auslieferung) oder am Namen in der Lieferung. */
export const deliveryToBuyer = (delivery: Pick<BuyerDelivery, "buyerName" | "buyerUserId">, buyer: BuyerIdentity): boolean =>
  (validId(delivery.buyerUserId) && buyer.userIds.includes(delivery.buyerUserId)) || (Boolean(customerKey(delivery.buyerName)) && buyer.names.includes(customerKey(delivery.buyerName)));

/**
 * Je Lead die Lieferung an diesen Käufer, die zählt: die neueste, die bei ihm ankam – sonst seine Absage, aber nur, wenn er der letzte war,
 * an den der Lead ging. Leads ohne solche Lieferung fehlen in der Antwort.
 */
export function deliveriesToBuyer<Delivery extends BuyerDelivery>(deliveries: readonly Delivery[], buyer: BuyerIdentity): Map<number, Delivery> {
  const byLead = new Map<number, Delivery[]>();
  for (const delivery of deliveries) { if (!SENT_RESULTS.includes(delivery.result)) continue; const list = byLead.get(delivery.leadId); if (list) list.push(delivery); else byLead.set(delivery.leadId, [delivery]); }
  const picked = new Map<number, Delivery>();
  byLead.forEach((list, leadId) => {
    const sent = [...list].sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()); // in der Vorschau kann der Zeitpunkt als Text vorliegen
    const arrived = sent.find((delivery) => ARRIVED_RESULTS.includes(delivery.result) && deliveryToBuyer(delivery, buyer));
    if (arrived) picked.set(leadId, arrived);
    else if (deliveryToBuyer(sent[0], buyer)) picked.set(leadId, sent[0]);
  });
  return picked;
}

/** Gehört der Lead zum gewählten Käufer? Ihm zugeordnet – oder eine Lieferung an ihn zählt (siehe oben). */
export const leadOfBuyer = (lead: { id: number; assignedUserId?: number | null }, buyer: BuyerIdentity, delivered: ReadonlyMap<number, unknown>): boolean =>
  (validId(lead.assignedUserId) && buyer.userIds.includes(lead.assignedUserId)) || delivered.has(lead.id);

/** Der gewählte Lieferant: ein Profil (mit seinem Namen) oder eine Quelle ohne Profil (nur der Name; „“ = ohne Lieferant). */
export type SupplierPick = { id: number | null; nameKey: string | null };
export const supplierPick = (input: { profileId?: number | null; profileName?: string | null; source?: string | null }): SupplierPick | null =>
  validId(input.profileId) ? { id: input.profileId, nameKey: input.profileName ? supplierNameKey(input.profileName) || null : null } : input.source !== undefined && input.source !== null ? { id: null, nameKey: supplierNameKey(input.source) } : null;

/** Gehört der Lead zum gewählten Lieferanten? Mit Profil zählt das Profil; ohne Profil der Name am Lead. */
export const leadOfSupplier = (lead: { supplierId?: number | null; supplierName?: string | null }, pick: SupplierPick): boolean =>
  validId(lead.supplierId) ? lead.supplierId === pick.id : pick.nameKey !== null && supplierNameKey(lead.supplierName) === pick.nameKey;

/**
 * Für die Auswahl „Lieferant“: die Quellen ohne Profil, die nicht ohnehin wie ein Profil heißen (die zählen beim Profil mit).
 * `value` steht im Auswahlfeld: „name:…“ – Profile behalten ihre Nummer.
 */
export function sourceOptions(profiles: ReadonlyArray<{ name: string | null }>, sources: ReadonlyArray<{ key: string; kind: string; name: string }>): Array<{ value: string; name: string }> {
  const profileNames = new Set(profiles.map((profile) => supplierNameKey(profile.name)).filter(Boolean));
  return sources.filter((source) => source.kind === "quelle" && source.key.startsWith("name:") && !profileNames.has(source.key.slice(5))).map((source) => ({ value: source.key, name: source.name }));
}

/** Die Wahl im Auswahlfeld in die Abfrage übersetzt: eine Nummer = Profil, „name:…“ = Quelle ohne Profil, leer = alle. */
export function supplierInput(value: string): { supplierId?: number; supplierSource?: string } {
  if (/^\d+$/.test(value) && Number(value) > 0) return { supplierId: Number(value) };
  if (value.startsWith("name:")) return { supplierSource: value.slice(5) };
  return {};
}
