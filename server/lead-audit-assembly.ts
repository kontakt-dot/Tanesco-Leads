import { formatIntegrationAuditEvent, type IntegrationAuditEvent } from "./lead-audit-format";
import { LEAD_STATUS_LABEL } from "../shared/lead-status";

type DateStamped = { occurredAt: Date };
type AuditItem = DateStamped & { id: string; type: string; title: string; detail: string; tone: string };
/** Status in den Wörtern der Oberfläche („genehmigt“ heißt dort „Freigegeben“). */
const STATUS_LABEL: Record<string, string> = LEAD_STATUS_LABEL; // v416: mit „Dublette“ und „PrePing abgelehnt“
const statusLabel = (status: string | null | undefined) => (status ? STATUS_LABEL[status] ?? status : "—");
/**
 * Eintrag aus dem Status-Verlauf. Ändert sich der Status, heißt er „Lead-Status: …“. Bleibt er gleich, ist es ein Vermerk
 * (z. B. „Aus dem Gespräch übernommen: 9 Felder“) – dann wird der Vermerk selbst zur Überschrift, statt so zu tun, als hätte sich der Status geändert.
 */
function statusItem(event: { id: number; occurredAt: Date; previousStatus: string | null; nextStatus: string; note: string | null }): AuditItem {
  const base = { id: `status-${event.id}`, occurredAt: event.occurredAt, type: "status", tone: "blau" };
  if (event.previousStatus !== event.nextStatus || !event.note) return { ...base, title: `Lead-Status: ${statusLabel(event.nextStatus)}`, detail: event.note ?? `${statusLabel(event.previousStatus)} → ${statusLabel(event.nextStatus)}` };
  const cut = event.note.indexOf(": "); const head = cut > 3 && cut <= 60 ? event.note.slice(0, cut) : "";
  return { ...base, title: head || "Vermerk", detail: head ? event.note.slice(cut + 2) : event.note };
}

/**
 * v426 (Frage vom 02.12.: „Wieso wiederholt sich hier der Lead-Log?“): Was dieselbe Übergabe zweimal erzählt, steht nur noch einmal da –
 *  1. Der Vermerk „API-Übergabe an …: geliefert/abgelehnt (HTTP …)“ und die Antwort der Schnittstelle („API-Übergabe erfolgreich/abgelehnt“ mit
 *     Vorgang und Rückmeldung) sind eine Übergabe: Es bleibt die Antwort; „reklamierbar bis …“ bzw. „sofort angenommen“ aus dem Vermerk kommt dazu,
 *     und fehlt der Antwort das Ziel (Lieferadresse eines Käufers), steht die Adresse aus dem Vermerk da.
 *  2. „Lead-Status: Ausgeliefert“ mit „Auslieferung an X (…)“, wenn im selben Durchlauf alle Käufer abgelehnt haben – darunter X: Bis v425 stand der
 *     Vermerk schon vor der Antwort des Käufers im Lead-Log, ausgeliefert war der Lead aber nie. „Auslieferung abgelehnt“ (die Lieferung) bleibt.
 *  3. v427: „Kette „…“ erschöpft – freigegeben für weitere Ketten/Bestellungen“ steht nicht mehr da – ein interner Vermerk (wir arbeiten mit Bestellungen);
 *     dass niemand den Lead genommen hat, steht bei „Auslieferung ohne Abnehmer“.
 * Nur die Anzeige – gespeichert bleibt alles, wie es war. Seit v426 schreibt die Auslieferung „Ausgeliefert“ erst, wenn der Käufer den Lead hat.
 */
const SAME_RUN_MS = 2 * 60_000;
const HANDOVER_NOTE = /^API-Übergabe an ([\s\S]+): (geliefert|abgelehnt) \(HTTP [^)]*\)([\s\S]*)$/;
/**
 * „API-Call (api.beispiel.de/leads: HTTP 409)“ → „api.beispiel.de“ – die Adresse einer Lieferadresse ohne Pfad (darin könnte ein Schlüssel stehen).
 * Nennt der Vermerk mehrere Adressen, zählt die mit demselben HTTP-Code wie die Antwort (v427: bis v426 standen alle da, auch die, die angenommen hatte).
 * Nur noch für ältere Antworten ohne Namen (Lieferadresse gelöscht) – sonst kommt der Name der Lieferadresse vom Server (endpointLabel).
 */
function handOverTarget(name: string, status?: number | null): string | null {
  const inner = /^API-Calls? \(([\s\S]*)\)$/.exec(name.trim())?.[1];
  if (!inner) return name.trim() || null;
  const parts = inner.split("; ").map((part) => ({ host: part.replace(/: HTTP [\s\S]*$/, "").split(/[/?#]/)[0].trim(), status: /: HTTP (\d{3})/.exec(part)?.[1] ?? null })).filter((part) => part.host);
  const same = status ? parts.filter((part) => part.status === String(status)) : [];
  return Array.from(new Set((same.length ? same : parts).map((part) => part.host))).join(", ") || null;
}
/** v427: interner Vermerk ohne Nutzen im Lead-Log – die Bestellung hat den Lead nicht genommen, er ist frei (steht schon bei „Auslieferung ohne Abnehmer“) */
const CHAIN_RELEASED = /^Kette „[\s\S]*“ erschöpft – freigegeben für weitere Ketten\/(?:Bestellungen|Auslieferungen)$/; // v429: neu „Auslieferungen“
type StatusRow = { id: number; occurredAt: Date; previousStatus: string | null; nextStatus: string; note: string | null };
type DeliveryRow = { id: number; occurredAt: Date; result: string; buyerName: string; unitPrice: string };
function mergeHandOvers(statusRows: StatusRow[], integrationRows: Array<DateStamped & IntegrationAuditEvent>, deliveries: DeliveryRow[]) {
  const hidden = new Set<number>(); const extras = new Map<number, { extra: string[]; target: string | null }>();
  const outcomeOf = (eventType: string) => (eventType === "geliefert" || eventType === "angenommen" ? "geliefert" : eventType === "abgelehnt" ? "abgelehnt" : null);
  const notes = statusRows.filter((row) => row.previousStatus === row.nextStatus && row.note && HANDOVER_NOTE.test(row.note)).sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || a.id - b.id);
  for (const row of notes) {
    const [, name, outcome, rest] = HANDOVER_NOTE.exec(row.note!)!;
    let best = -1; let bestGap = Infinity;
    integrationRows.forEach((event, index) => {
      if (extras.has(index) || outcomeOf(event.eventType) !== outcome || (event.externalReference ?? "").startsWith("Rückgabe/")) return; // Rückgabe an den Lieferanten ist keine Übergabe
      const gap = Math.abs(event.occurredAt.getTime() - row.occurredAt.getTime()); if (gap <= SAME_RUN_MS && gap < bestGap) { best = index; bestGap = gap; }
    });
    if (best < 0) continue;
    hidden.add(row.id); extras.set(best, { extra: rest.split(" · ").map((part) => part.trim()).filter(Boolean), target: handOverTarget(name, integrationRows[best].responseStatus) });
  }
  for (const row of statusRows) if (row.previousStatus === row.nextStatus && row.note && CHAIN_RELEASED.test(row.note)) hidden.add(row.id); // v427
  for (const row of statusRows) {
    if (row.previousStatus === row.nextStatus || row.nextStatus !== "zugewiesen" || !row.note?.startsWith("Auslieferung an ")) continue;
    const run = deliveries.filter((delivery) => Math.abs(delivery.occurredAt.getTime() - row.occurredAt.getTime()) <= SAME_RUN_MS);
    const refusedByNamed = run.some((delivery) => delivery.result === "abgelehnt" && row.note!.startsWith(`Auslieferung an ${delivery.buyerName} (`));
    if (refusedByNamed && run.every((delivery) => delivery.result === "abgelehnt" || delivery.result === "übersprungen")) hidden.add(row.id);
  }
  return { hidden, extras };
}

export function buildLeadAuditLog(input: {
  lead: { id: number; categoryId: number; status: string; createdAt: Date; categoryName?: string | null };
  deliveries: Array<{ id: number; occurredAt: Date; result: string; buyerName: string; unitPrice: string }>;
  claimRows: Array<{ id: number; createdAt: Date; reason: string }>;
  claimEventRows: Array<{ claimId: number; occurredAt: Date; eventType: string; previousStatus: string | null; nextStatus: string | null; note: string | null }>;
  statusRows: Array<{ id: number; occurredAt: Date; previousStatus: string | null; nextStatus: string; note: string | null }>;
  integrationRows: Array<DateStamped & IntegrationAuditEvent>;
  automationRows: Array<{ occurredAt: Date; result: string; summary: string; ruleName: string | null }>;
  /** v417: „Woher Wattfox den Kunden kennt“ – gleich über der Dubletten-Antwort (siehe shared/duplicate-origin.ts) */
  originNotes?: Array<{ at: Date; title: string; detail: string }>;
  /** v411: ohne Preise (Qualitätskontrolle) – bei der Auslieferung steht dann nur der Käufer */
  hideMoney?: boolean;
}): AuditItem[] {
  const { lead, deliveries, claimRows, claimEventRows, statusRows, integrationRows, automationRows } = input;
  const merged = mergeHandOvers(statusRows, integrationRows, deliveries); // v426
  const events: AuditItem[] = [
    { id: `lead-${lead.id}`, occurredAt: lead.createdAt, type: "erfasst", title: "Lead im System erfasst", detail: `Kategorie ${lead.categoryName?.trim() || `#${lead.categoryId}`} · Status ${statusLabel(lead.status)}`, tone: "violett" },
    ...deliveries.map((delivery) => ({ id: `delivery-${delivery.id}`, occurredAt: delivery.occurredAt, type: "auslieferung", title: `Auslieferung ${delivery.result}`, detail: input.hideMoney ? delivery.buyerName : `${delivery.buyerName} · ${delivery.unitPrice} €`, tone: delivery.result === "angenommen" ? "gruen" : delivery.result === "abgelehnt" ? "rot" : "blau" })),
    ...claimRows.map((claim) => ({ id: `claim-${claim.id}`, occurredAt: claim.createdAt, type: "reklamation", title: "Reklamation erfasst", detail: claim.reason, tone: "orange" })),
    ...claimEventRows.map((event, index) => ({ id: `claim-event-${event.claimId}-${index}`, occurredAt: event.occurredAt, type: "reklamation", title: event.eventType === "erstellt" ? "Reklamation angelegt" : event.eventType === "frist_gesetzt" ? "Prüfungsfrist gesetzt" : event.eventType === "entschieden" ? `Reklamation ${event.nextStatus === "genehmigt" ? "genehmigt" : "abgelehnt"}` : (([first, ...rest]) => `${(first ?? "").toUpperCase()}${rest.join("")}`)(Array.from(event.eventType.replaceAll("_", " "))), detail: event.note ?? `${event.previousStatus ?? "—"} → ${event.nextStatus ?? "—"}`, tone: "orange" })),
    ...statusRows.filter((row) => !merged.hidden.has(row.id)).map(statusItem),
    ...integrationRows.map((event, index) => { const plus = merged.extras.get(index); return { id: `integration-${index}`, occurredAt: event.occurredAt, type: "integration", ...formatIntegrationAuditEvent(plus && !event.integrationName && plus.target ? { ...event, integrationName: plus.target } : event, plus?.extra ?? []) }; }),
    ...automationRows.map((event, index) => ({ id: `automation-${index}`, occurredAt: event.occurredAt, type: "automatisierung", title: `Automatisierung ${event.result}`, detail: `${event.ruleName ?? "Regel"}: ${event.summary}`, tone: event.result === "ausgeführt" ? "gruen" : "orange" })),
    ...(input.originNotes ?? []).map((note, index) => ({ id: `origin-${index}`, occurredAt: note.at, type: "integration", title: note.title, detail: note.detail, tone: "blau" })),
  ];
  return events.sort((first, second) => second.occurredAt.getTime() - first.occurredAt.getTime());
}
