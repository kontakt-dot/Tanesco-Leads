import { ARRIVED_RESULTS, deliveryToBuyer, type BuyerIdentity } from "./lead-list-filter";

/**
 * v520 (Meldung vom 17.12., 09:49: „Wir haben gestern ungefähr 150 Gespräche freigegeben, aber es sind nur 80 ausgeliefert worden bei Wattfox“;
 * 10:12: „ja wir wollen die leads an aroundhome senden und an wattfox danach das soll so funktionieren“).
 *
 * Bis v519 hing ein Gespräch immer an dem Lead mit derselben Rufnummer – auch wenn dieser Lead aus einer anderen Kampagne kam und schon an
 * einen anderen Käufer ging (erst Aroundhome, dann das Gespräch für Wattfox). Die Freigabe änderte dann nichts: Der Lead stand schon auf
 * „Ausgeliefert“, an den Käufer der Kampagne ging nichts – und nirgends stand ein Hinweis.
 *
 * Seit v520: Hat die Kampagne des Gesprächs einen festen Käufer („Leads aus dieser Kampagne gehen an“) und gehört der vorhandene Lead schon
 * einem anderen Käufer, bekommt das Gespräch einen eigenen Lead. Ging der Lead schon an denselben Käufer (Rückruf), bleibt das Gespräch an ihm.
 * Reine Rechnung: Server und Vorschau geben dieselben Angaben hinein.
 */

export type OwnerDelivery = { buyerName: string | null; /** Konto der Station, sonst der Auslieferung */ buyerUserId?: number | null; result: string; occurredAt: Date | string };
export type LeadOwnerFacts = {
  status: string;
  assignedUserId: number | null;
  deliveries: OwnerDelivery[];
  /** Käufer der Kampagne, aus der der Lead kommt (sein ältestes Gespräch mit Kampagne – ohne das Gespräch, um das es geht); null = keiner */
  campaignBuyerUserId: number | null;
};

const arrived = (deliveries: readonly OwnerDelivery[]) => deliveries.filter((delivery) => ARRIVED_RESULTS.includes(delivery.result));
const newestFirst = <T extends { occurredAt: Date | string }>(list: readonly T[]) => [...list].sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());

/** Ging der Lead schon an diesen Käufer (angeboten, angenommen oder reklamiert) – oder ist er ihm zugeordnet? */
export function leadReachedBuyer(facts: Pick<LeadOwnerFacts, "assignedUserId" | "deliveries">, buyer: BuyerIdentity): boolean {
  return arrived(facts.deliveries).some((delivery) => deliveryToBuyer(delivery, buyer)) || (typeof facts.assignedUserId === "number" && buyer.userIds.includes(facts.assignedUserId));
}

/**
 * Gehört der Lead schon einem anderen Käufer als dem der Kampagne des Gesprächs? Dann bekommt das Gespräch einen eigenen Lead.
 *  • Ging der Lead schon an diesen Käufer → nein (Rückruf: das Gespräch bleibt am Lead, der Käufer bekommt den Kunden nicht zweimal).
 *  • Ging er an einen anderen Käufer (angeboten, angenommen, reklamiert) → ja.
 *  • Kommt er aus einer Kampagne, die an einen anderen Käufer gebunden ist → ja (auch wenn er dort noch nicht ankam).
 *  • Sonst (z. B. ein Lead ohne Gespräch, der noch nirgends hin ging) → nein: wie bis v519.
 */
export function leadOfOtherBuyer(facts: LeadOwnerFacts, buyer: BuyerIdentity): boolean {
  if (leadReachedBuyer(facts, buyer)) return false;
  if (arrived(facts.deliveries).length) return true;
  return typeof facts.campaignBuyerUserId === "number" && !buyer.userIds.includes(facts.campaignBuyerUserId);
}

/**
 * Kampagne ohne festen Käufer: Käufer, die an andere Kampagnen gebunden sind, bekommen ihre Leads nicht (shared/dialer-campaign.ts, Regel 2 –
 * z. B. Aroundhome, gebunden an die Kampagne „Aroundhome“). Liegt der Lead nur bei solchen Käufern oder kommt er aus ihrer Kampagne, gehört er
 * nicht zu diesem Gespräch – es bekommt einen eigenen Lead. Ging er schon an einen Käufer, der Leads dieser Kampagne bekommen darf: bleibt.
 */
export function leadBoundElsewhere(facts: LeadOwnerFacts, boundElsewhere: BuyerIdentity): boolean {
  if (!boundElsewhere.userIds.length && !boundElsewhere.names.length) return false;
  const reached = arrived(facts.deliveries);
  if (reached.some((delivery) => !deliveryToBuyer(delivery, boundElsewhere))) return false;
  if (reached.length) return true;
  if (typeof facts.assignedUserId === "number" && boundElsewhere.userIds.includes(facts.assignedUserId)) return true;
  return typeof facts.campaignBuyerUserId === "number" && boundElsewhere.userIds.includes(facts.campaignBuyerUserId);
}

/** Bei welchem anderen Käufer der Lead liegt – für die Anzeige (der neueste, bei dem er ankam). */
export function otherBuyerName(facts: Pick<LeadOwnerFacts, "deliveries">, buyer: BuyerIdentity): string | null {
  return newestFirst(arrived(facts.deliveries)).find((delivery) => !deliveryToBuyer(delivery, buyer))?.buyerName?.trim() || null;
}

/** Was aus einem freigegebenen Gespräch geworden ist – eine Zeile je Gespräch und die Zahlen über der Liste. */
/** v522: „erledigt“ – der Lead liegt bei einem anderen Käufer, und jemand hat bestätigt, dass er dort bleibt (z. B. Wärmekraft statt Aroundhome). */
export type CallLeadOutcomeKind = "beim_kaeufer" | "anderer_kaeufer" | "erledigt" | "abgelehnt" | "wartet" | "ohne_lead" | "sonst";
export type CallLeadOutcome = {
  kind: CallLeadOutcomeKind;
  /** Käufer der Kampagne (bei „beim_kaeufer“ auch der Käufer, bei dem der Lead ankam, wenn die Kampagne keinen festen hat) */
  buyerName: string | null;
  /** bei „anderer_kaeufer“: wo der Lead stattdessen liegt */
  otherBuyer: string | null;
  /** wann der Lead beim Käufer ankam bzw. abgelehnt wurde */
  at: string | null;
  /** bei „abgelehnt“: Dublette? */
  duplicate?: boolean;
  /** der Lead dazu (Nummer) – bei „beim_kaeufer“ über einen anderen Lead derselben Rufnummer dessen Nummer */
  leadPublicId: string | null;
  /** bei „beim_kaeufer“: über einen anderen Lead derselben Rufnummer (der Käufer hatte den Kunden schon) */
  viaOtherLead?: boolean;
};

const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);

/**
 * Ergebnis eines freigegebenen Gesprächs:
 *  • beim_kaeufer – sein Lead kam beim Käufer der Kampagne an (ohne festen Käufer: bei irgendeinem Käufer); auch über einen anderen Lead derselben Rufnummer
 *  • anderer_kaeufer – sein Lead gehört einem anderen Käufer (z. B. Aroundhome), beim Käufer der Kampagne kam nichts an
 *  • abgelehnt – der Käufer hat den Lead abgelehnt (Dublette, kein Platz …)
 *  • wartet – der Lead ist freigegeben, aber noch nicht raus (oder hängt)
 *  • ohne_lead – zum Gespräch gibt es noch keinen Lead
 *  • sonst – zum Beispiel deaktiviert oder fehlerhaft
 */
export function callLeadOutcome(input: {
  lead: (LeadOwnerFacts & { publicId: string }) | null;
  buyer: { identity: BuyerIdentity; buyerName: string } | null;
  /** ein anderer Lead derselben Rufnummer, der beim Käufer der Kampagne ankam */
  sameCustomerAtBuyer?: { publicId: string; at: Date | string } | null;
  /** Kampagne ohne festen Käufer: die Käufer, die an andere Kampagnen gebunden sind (bekommen ihre Leads nicht) */
  boundElsewhere?: BuyerIdentity | null;
  /** v522: als erledigt markiert – liegt der Lead beim anderen Käufer, bleibt er dort */
  done?: boolean;
}): CallLeadOutcome {
  const outcome = outcomeOf(input);
  return outcome.kind === "anderer_kaeufer" && input.done ? { ...outcome, kind: "erledigt" } : outcome;
}
function outcomeOf(input: Parameters<typeof callLeadOutcome>[0]): CallLeadOutcome {
  const { lead, buyer } = input;
  const base: Omit<CallLeadOutcome, "kind"> = { buyerName: buyer?.buyerName ?? null, otherBuyer: null, at: null, leadPublicId: lead?.publicId ?? null };
  if (!lead) return { ...base, kind: "ohne_lead" };
  const reached = newestFirst(arrived(lead.deliveries)); const open = ["neu", "genehmigt", "hängend"].includes(lead.status);
  if (buyer) {
    const atBuyer = reached.find((delivery) => deliveryToBuyer(delivery, buyer.identity));
    if (atBuyer) return { ...base, kind: "beim_kaeufer", at: iso(atBuyer.occurredAt) };
    if (input.sameCustomerAtBuyer) return { ...base, kind: "beim_kaeufer", at: iso(input.sameCustomerAtBuyer.at), leadPublicId: input.sameCustomerAtBuyer.publicId, viaOtherLead: true };
    if (leadOfOtherBuyer(lead, buyer.identity)) return { ...base, kind: "anderer_kaeufer", otherBuyer: otherBuyerName(lead, buyer.identity) };
    const refused = newestFirst(lead.deliveries.filter((delivery) => delivery.result === "abgelehnt" && deliveryToBuyer(delivery, buyer.identity)))[0];
    if (refused && !open) return { ...base, kind: "abgelehnt", at: iso(refused.occurredAt), duplicate: lead.status === "dublette" };
  } else {
    const elsewhere = input.boundElsewhere ?? null;
    const allowed = elsewhere ? reached.find((delivery) => !deliveryToBuyer(delivery, elsewhere)) : reached[0];
    if (allowed) return { ...base, kind: "beim_kaeufer", buyerName: allowed.buyerName?.trim() || null, at: iso(allowed.occurredAt) };
    if (input.sameCustomerAtBuyer) return { ...base, kind: "beim_kaeufer", at: iso(input.sameCustomerAtBuyer.at), leadPublicId: input.sameCustomerAtBuyer.publicId, viaOtherLead: true };
    if (elsewhere && leadBoundElsewhere(lead, elsewhere)) return { ...base, kind: "anderer_kaeufer", otherBuyer: reached[0]?.buyerName?.trim() || null };
  }
  if (["dublette", "vorab_abgelehnt"].includes(lead.status)) {
    const refused = newestFirst(lead.deliveries.filter((delivery) => delivery.result === "abgelehnt"))[0];
    return { ...base, kind: "abgelehnt", ...(buyer ? {} : { buyerName: refused?.buyerName?.trim() || null }), at: iso(refused?.occurredAt), duplicate: lead.status === "dublette" };
  }
  if (open) return { ...base, kind: "wartet" };
  return { ...base, kind: "sonst" };
}

/** Die Zahlen über der Liste: wie viele freigegebene Gespräche wo gelandet sind. */
export type CallOutcomeSummary = { approved: number; atBuyer: number; otherBuyer: number; /** v522: als erledigt markiert */ done: number; refused: number; duplicates: number; waiting: number; noLead: number; other: number; /** je anderer Käufer (z. B. Aroundhome): so viele */ otherBuyers: Array<{ name: string; count: number }>; /** je Käufer: so viele kamen an */ buyers: Array<{ name: string; count: number }>; /** je Käufer der Kampagne: so viele fehlen ihm (Lead liegt bei einem anderen) */ missingFor: Array<{ name: string; count: number }>; /** v521: je Käufer der Kampagne, wo die fehlenden stattdessen liegen („“ = noch bei keinem Käufer bzw. Kampagne ohne festen Käufer) */ missing: MissingForBuyer[] };
/** v521 (Wunsch vom 17.12.: „Ja mach sie klarer“): Für einen Käufer der Kampagne fehlen so viele Gespräche – und dort liegen ihre Leads stattdessen. */
export type MissingForBuyer = { name: string; count: number; at: Array<{ name: string; count: number }> };
export function summarizeOutcomes(outcomes: readonly CallLeadOutcome[]): CallOutcomeSummary {
  const sum: CallOutcomeSummary = { approved: outcomes.length, atBuyer: 0, otherBuyer: 0, done: 0, refused: 0, duplicates: 0, waiting: 0, noLead: 0, other: 0, otherBuyers: [], buyers: [], missingFor: [], missing: [] };
  const others = new Map<string, number>(); const buyers = new Map<string, number>(); const missing = new Map<string, number>(); const where = new Map<string, Map<string, number>>();
  for (const outcome of outcomes) {
    if (outcome.kind === "beim_kaeufer") { sum.atBuyer += 1; const name = outcome.buyerName || "Käufer"; buyers.set(name, (buyers.get(name) ?? 0) + 1); }
    else if (outcome.kind === "anderer_kaeufer") { sum.otherBuyer += 1; const name = outcome.otherBuyer || "einem anderen Käufer"; others.set(name, (others.get(name) ?? 0) + 1); const target = outcome.buyerName || ""; missing.set(target, (missing.get(target) ?? 0) + 1); /* "" = Kampagne ohne festen Käufer */ const at = where.get(target) ?? new Map<string, number>(); const place = outcome.otherBuyer || ""; at.set(place, (at.get(place) ?? 0) + 1); where.set(target, at); }
    else if (outcome.kind === "erledigt") sum.done += 1;
    else if (outcome.kind === "abgelehnt") { sum.refused += 1; if (outcome.duplicate) sum.duplicates += 1; }
    else if (outcome.kind === "wartet") sum.waiting += 1;
    else if (outcome.kind === "ohne_lead") sum.noLead += 1;
    else sum.other += 1;
  }
  const sorted = (map: Map<string, number>) => Array.from(map, ([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "de"));
  sum.otherBuyers = sorted(others); sum.buyers = sorted(buyers); sum.missingFor = sorted(missing);
  // „noch bei keinem Käufer“ ("") zuletzt, sonst die meisten zuerst
  sum.missing = sum.missingFor.map((item) => ({ ...item, at: sorted(where.get(item.name) ?? new Map()).sort((a, b) => Number(a.name === "") - Number(b.name === "") || b.count - a.count || a.name.localeCompare(b.name, "de")) }));
  return sum;
}

const clock = (at: string | null) => (at ? new Date(at).toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }) : "");
const day = (at: string | null) => (at ? new Date(at).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit" }) : "");

/**
 * Die kurze Zeile unter dem Ergebnis eines freigegebenen Gesprächs.
 * v522 (Wunsch vom 17.12.: „ich verstehe diese Darstellungen nicht, benenne sie einfacher“): einfache Wörter – geliefert, ging an … statt an …, abgelehnt, kommt noch.
 */
export function outcomeLine(outcome: CallLeadOutcome, now: Date = new Date()): { text: string; tone: "ok" | "warn" | "info" } {
  const when = (at: string | null) => (!at ? "" : day(at) === day(now.toISOString()) ? ` · ${clock(at)}` : ` · ${day(at)} ${clock(at)}`);
  const target = outcome.buyerName ?? "den Käufer der Kampagne";
  switch (outcome.kind) {
    case "beim_kaeufer": return { text: `Geliefert an ${outcome.buyerName ?? "Käufer"}${when(outcome.at)}${outcome.viaOtherLead ? " (war schon vorher dort)" : ""}`, tone: "ok" };
    case "anderer_kaeufer": return { text: outcome.otherBuyer ? `Ging an ${outcome.otherBuyer} statt an ${target}` : `Noch nicht an ${target} geliefert`, tone: "warn" };
    case "erledigt": return { text: outcome.otherBuyer ? `Bleibt bei ${outcome.otherBuyer} (erledigt)` : "Nicht geliefert (erledigt)", tone: "info" };
    case "abgelehnt": return { text: `${outcome.duplicate ? `${outcome.buyerName ?? "Der Käufer"} kannte den Kunden schon` : outcome.buyerName ? `Von ${outcome.buyerName} abgelehnt` : "Vom Käufer abgelehnt"}${when(outcome.at)}`, tone: "info" };
    case "wartet": return { text: "Wird noch geliefert", tone: "info" };
    case "ohne_lead": return { text: "Noch kein Lead", tone: "info" };
    default: return { text: "Nicht geliefert", tone: "info" };
  }
}

/** Überschrift der Zeile über der Liste. */
export const summaryTitle = (sum: Pick<CallOutcomeSummary, "approved">, capped: boolean): string => (capped ? "Die letzten 1000 freigegebenen Gespräche:" : sum.approved === 1 ? "1 freigegebenes Gespräch:" : `${sum.approved} freigegebene Gespräche:`);

/**
 * Die Zahlen über der Liste in Worten – Gruppen, die mit „ · “ verbunden werden; `warn` = da fehlt einem Käufer etwas.
 * v522: nach Bedeutung gruppiert – „Geliefert: 657 an Around Home GmbH, 298 an Wattfox GmbH · Falscher Käufer: 1 · Abgelehnt: 39 Kunde schon bekannt, 2 aus anderem Grund · Kommt noch: 3“.
 */
export function summaryParts(sum: CallOutcomeSummary): Array<{ text: string; warn?: boolean }> {
  const parts: Array<{ text: string; warn?: boolean }> = [];
  if (sum.buyers.length) parts.push({ text: `Geliefert: ${sum.buyers.map((buyer) => `${buyer.count} an ${buyer.name}`).join(", ")}` });
  if (sum.otherBuyer) parts.push({ text: `Falscher Käufer: ${sum.otherBuyer}`, warn: true }); // wo genau – je Käufer eine Zeile darunter (missingLine)
  const refused = [sum.duplicates ? `${sum.duplicates} Kunde schon bekannt` : "", sum.refused - sum.duplicates > 0 ? `${sum.refused - sum.duplicates} aus anderem Grund` : ""].filter(Boolean);
  if (refused.length) parts.push({ text: `Abgelehnt: ${refused.join(", ")}` });
  if (sum.waiting) parts.push({ text: `Kommt noch: ${sum.waiting}` });
  if (sum.done) parts.push({ text: `Erledigt: ${sum.done}` });
  if (sum.noLead) parts.push({ text: `Ohne Lead: ${sum.noLead}` });
  if (sum.other) parts.push({ text: `Nicht geliefert: ${sum.other}` });
  return parts;
}
/** Beschriftung des Knopfs zum Nachsenden (bis v520 ein gemeinsamer Knopf). */
export const sendToBuyerLabel = (sum: Pick<CallOutcomeSummary, "missingFor">): string => (sum.missingFor.length === 1 && sum.missingFor[0].name ? `Jetzt an ${sum.missingFor[0].name} schicken` : "Jetzt an den Käufer der Kampagne schicken");

/**
 * Eine Zeile je Käufer der Kampagne, dem Gespräche fehlen (v521), in einfachen Worten (v522).
 * Beispiele: „1 Gespräch für Around Home GmbH ging an Wärmekraft Heizsysteme GmbH.“ –
 * „60 Gespräche für Wattfox GmbH gingen woanders hin: 55 an Around Home GmbH, 3 an Wärmekraft Heizsysteme GmbH, 2 noch an keinen Käufer.“
 */
export function missingLine(item: MissingForBuyer): string {
  const one = item.count === 1; const who = item.name ? `für ${item.name}` : "aus Kampagnen ohne festen Käufer";
  const place = (name: string) => (name ? `an ${name}` : "noch an keinen Käufer");
  if (item.at.length === 1) return `${item.count} ${one ? "Gespräch" : "Gespräche"} ${who} ${one ? "ging" : "gingen"} ${place(item.at[0].name)}.`;
  return `${item.count} ${one ? "Gespräch" : "Gespräche"} ${who} ${one ? "ging" : "gingen"} woanders hin: ${item.at.map((entry) => `${entry.count} ${place(entry.name)}`).join(", ")}.`;
}
/** Knopf je Käufer der Kampagne. */
export const sendLabelFor = (name: string): string => (name ? `An ${name} schicken` : "An den Käufer der Kampagne schicken");
/** v522: Knopf „Erledigt“ – der Lead bleibt, wo er ist. */
export const DONE_LABEL = "Erledigt";

