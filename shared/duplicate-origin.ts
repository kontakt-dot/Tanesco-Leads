import { isPartnerDuplicate } from "./partner-duplicate";
import { normalizePhone } from "./pipeline-extras";
import { isWattfoxTemplate } from "./wattfox";

/**
 * v417 (01.12.: „Wattfox sagt Dublette – die andere Software liefert nicht von selbst, daran lag es nicht. Woher kennt Wattfox den Kunden?“)
 *
 * Im Lead-Log steht bei jeder Dubletten-Antwort eines Empfängers (und wenn Wattfox den Kunden nur für ein Produkt kannte und der Lead mit dem
 * anderen Produkt vorn rausging), ob wir selbst diesen Kunden vorher an denselben Empfänger geschickt haben:
 *  - dieser Lead in einem früheren Versuch, oder
 *  - ein anderer Lead mit derselben E-Mail oder Telefonnummer (die Nummer in jeder Schreibweise: „0761 …“ = „+49 761 …“).
 * „Derselbe Empfänger“ = dieselbe Adresse (Host) der Schnittstelle – bei Wattfox also alle Wattfox-Schnittstellen, egal für welche Sparte.
 * Es zählt nur, was dort angekommen sein kann: angenommen, oder ohne klare Antwort (keine Antwort, Störung 5xx). Abgelehnte Versuche zählen
 * nicht – die hat der Empfänger nicht übernommen. Findet sich nichts, kennt der Empfänger den Kunden von woanders.
 * Nur Anzeige: Es wird nichts gespeichert und nichts gesendet – deshalb gilt es auch für Leads von vor Version 417.
 */
export type OriginLead = { id: number; publicId: string; email: string | null; phone: string | null };
export type OriginEndpoint = { id: number; url: string; bodyTemplate: string | null };
export type OriginEvent = { /** Nummer der Übergabe – zählt fortlaufend; entscheidet „vorher“, wenn zwei Übergaben in derselben Sekunde liegen */ id?: number; leadId: number | null; endpointId: number | null; eventType: string; responseStatus: number | null; responseBody: string | null; occurredAt: Date };
export type OriginStatusNote = { occurredAt: Date; note: string | null };
export type OriginNote = { at: Date; title: string; detail: string };

/** Vermerk aus v416: Wattfox kannte den Kunden für das Hauptprodukt, der Lead ging mit dem anderen Produkt vorn raus. */
export const SWITCHED_NOTE = "Wattfox kannte den Kunden schon für ";
/** So nah müssen Übergabe und Vermerk beieinander liegen (beide entstehen in derselben Übergabe). */
const SWITCH_WINDOW_MS = 15_000;
/** Höchstens so viele frühere Sendungen nennen – die neuesten. */
const MAX_LISTED = 3;

type Match = "E-Mail" | "Telefonnummer";
const emailKey = (value: string | null | undefined) => { const email = String(value ?? "").trim().toLowerCase(); return email.includes("@") ? email : null; };
const phoneKey = (value: string | null | undefined) => normalizePhone(value);

/** Wer ist der Empfänger? Wattfox heißt „Wattfox“, sonst die Adresse der Schnittstelle (z. B. „api.crm-beispiel.de“). */
export function recipientHost(url: string): string { try { return new URL(url).host.toLowerCase(); } catch { return url.trim().toLowerCase(); } }
export function recipientName(endpoint: OriginEndpoint): string { return isWattfoxTemplate(endpoint.bodyTemplate) || /wattfox/i.test(endpoint.url) ? "Wattfox" : recipientHost(endpoint.url); }

/** Hat der Empfänger diese Sendung bekommen können? Angenommen – oder ohne klare Antwort (keine Antwort, Störung). */
export function mayHaveArrived(event: Pick<OriginEvent, "eventType" | "responseStatus">): boolean {
  if (event.eventType === "geliefert" || event.eventType === "angenommen") return true;
  return event.eventType === "abgelehnt" && (event.responseStatus == null || event.responseStatus === 0 || event.responseStatus >= 500);
}
const accepted = (event: OriginEvent) => event.eventType === "geliefert" || event.eventType === "angenommen";
/** Lag die Übergabe `item` vor `event`? Mit Nummern nach der Nummer (die Zeit hat in der Datenbank nur Sekunden), sonst nach der Zeit. */
const before = (item: OriginEvent, event: OriginEvent) => (typeof item.id === "number" && typeof event.id === "number" ? item.id < event.id : item.occurredAt.getTime() < event.occurredAt.getTime());

/** Ist diese Übergabe eine Dubletten-Antwort (oder hat Wattfox den Kunden für das Hauptprodukt schon gekannt)? */
export function isDuplicateSignal(event: OriginEvent, notes: OriginStatusNote[]): boolean {
  if (event.endpointId == null) return false;
  if (event.eventType === "abgelehnt" && isPartnerDuplicate(event.responseStatus, event.responseBody)) return true;
  return notes.some((item) => (item.note ?? "").startsWith(SWITCHED_NOTE) && Math.abs(item.occurredAt.getTime() - event.occurredAt.getTime()) <= SWITCH_WINDOW_MS);
}

const stamp = (value: Date) => `am ${value.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" })} um ${value.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" })}`;

/** Der Text im Lead-Log – frühere eigene Sendungen an denselben Empfänger, neueste zuerst. */
export function duplicateOriginText(name: string, earlier: Array<{ at: Date; sameLead: boolean; publicId: string; match: Match | null; ok: boolean }>, hasContact = true): string {
  if (!earlier.length) {
    const scope = hasContact ? "diesen Kunden vorher nicht bekommen – auch nicht über einen anderen Lead mit derselben E-Mail oder Telefonnummer" : "diesen Lead vorher nicht bekommen";
    return `Von uns hat ${name} ${scope}. ${name} kennt ihn also von woanders, zum Beispiel von einem anderen Anbieter oder aus einer eigenen Anfrage des Kunden.`;
  }
  const listed = earlier.slice(0, MAX_LISTED).map((item) => `${stamp(item.at)} mit ${item.sameLead ? "diesem Lead" : `Lead ${item.publicId}`} (${[item.sameLead || !item.match ? null : `gleiche ${item.match}`, item.ok ? "angenommen" : "ohne klare Antwort – kann trotzdem angekommen sein"].filter(Boolean).join(", ")})`);
  const more = earlier.length > MAX_LISTED ? ` und ${earlier.length - MAX_LISTED} weitere Male` : "";
  const why = earlier.some((item) => item.ok) ? `Daher kennt ${name} ihn.` : `Wahrscheinlich kam er dabei schon an – daher kennt ${name} ihn.`;
  return `Von uns ging dieser Kunde schon vorher an ${name}: ${listed.join("; ")}${more}. ${why}`;
}

/**
 * Hinweise für das Lead-Log eines Leads. `leads` und `events` dürfen mehr enthalten (z. B. alle Leads des Mandanten) –
 * gezählt werden nur Leads mit derselben E-Mail oder Telefonnummer und Sendungen an denselben Empfänger vor der Dubletten-Antwort.
 */
export function duplicateOriginNotes(input: { lead: OriginLead; leads: OriginLead[]; endpoints: OriginEndpoint[]; events: OriginEvent[]; notes: OriginStatusNote[] }): OriginNote[] {
  const endpointById = new Map(input.endpoints.map((endpoint) => [endpoint.id, endpoint]));
  const own = input.events.filter((event) => event.leadId === input.lead.id && event.endpointId != null && endpointById.has(event.endpointId) && isDuplicateSignal(event, input.notes)).sort((a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : 0));
  if (!own.length) return [];
  const email = emailKey(input.lead.email); const phone = phoneKey(input.lead.phone);
  const sameContact = new Map<number, { lead: OriginLead; match: Match | null }>([[input.lead.id, { lead: input.lead, match: null }]]);
  for (const other of input.leads) {
    if (other.id === input.lead.id || sameContact.has(other.id)) continue;
    const match: Match | null = email && emailKey(other.email) === email ? "E-Mail" : phone && phoneKey(other.phone) === phone ? "Telefonnummer" : null;
    if (match) sameContact.set(other.id, { lead: other, match });
  }
  const notes: OriginNote[] = []; const shown = new Set<string>();
  for (const event of own) {
    const endpoint = endpointById.get(event.endpointId!)!; const host = recipientHost(endpoint.url); const name = recipientName(endpoint);
    const earlier = input.events
      .filter((item) => item !== event && item.leadId != null && sameContact.has(item.leadId) && item.endpointId != null && endpointById.has(item.endpointId) && recipientHost(endpointById.get(item.endpointId)!.url) === host && before(item, event) && mayHaveArrived(item))
      .sort((a, b) => (before(b, a) ? -1 : before(a, b) ? 1 : 0))
      .map((item) => { const contact = sameContact.get(item.leadId!)!; return { at: item.occurredAt, sameLead: item.leadId === input.lead.id, publicId: contact.lead.publicId, match: contact.match, ok: accepted(item) }; });
    const detail = duplicateOriginText(name, earlier, Boolean(email || phone));
    const key = `${host}|${detail}`; if (shown.has(key)) continue; shown.add(key); // gleiche Antwort mehrmals (z. B. Zeitplaner) – nur einmal
    notes.push({ at: new Date(event.occurredAt.getTime() + 1), title: `Woher ${name} den Kunden kennt`, detail });
  }
  return notes;
}

/** Braucht das Lead-Log überhaupt diese Prüfung? (Sonst keine weiteren Abfragen.) */
export const needsDuplicateOrigin = (events: OriginEvent[], notes: OriginStatusNote[]) => events.some((event) => isDuplicateSignal(event, notes));
