import { retryStamp } from "./work-hours";
import { kombiStatusNote } from "./kombi-leads"; // v538

/**
 * v494 (Wunsch vom 11.12.: „wenn es nicht zu den passenden Zeiten ist, dann will ich, dass es noch mal am nächsten Tag versucht wird, wenn es normale
 * Arbeitszeiten sind“ – „bei jedem Kunden, wo das auftritt“): Plan für einen neuen Versuch nach „gerade kein Platz“ außerhalb der Arbeitszeit des Kunden.
 * Steht am Lead unter `metadata.deliveryRetry`; der Zeitplaner führt ihn einmal aus (`done`). Nur für Absagen ab dem Update – ältere haben keinen Plan.
 */
export type DeliveryRetryPlan = { kind: "platz"; orderId: number; at: string; refusedAt: string; buyerName: string; hours: string; done?: string | null; /** v510: die Absage kam in der Arbeitszeit – neuer Versuch am nächsten Arbeitstag */ daytime?: boolean };

/** Zeitpunkt als Text (ISO) – auch, wenn er schon als Datum vorliegt (die Vorschau liest gespeicherte Zeitpunkte als Datum ein). */
const isoOf = (value: unknown): string | null => value instanceof Date ? (Number.isFinite(value.getTime()) ? value.toISOString() : null) : typeof value === "string" && value && Number.isFinite(new Date(value).getTime()) ? value : null;
const planOf = (metadata: unknown): DeliveryRetryPlan | null => {
  const meta = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : null;
  const raw = meta?.deliveryRetry;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const plan = raw as Record<string, unknown>; const at = isoOf(plan.at);
  if (plan.kind !== "platz" || !Number.isInteger(Number(plan.orderId)) || !at) return null;
  return { kind: "platz", orderId: Number(plan.orderId), at, refusedAt: isoOf(plan.refusedAt) ?? "", buyerName: String(plan.buyerName ?? ""), hours: String(plan.hours ?? ""), done: isoOf(plan.done), ...(plan.daytime === true ? { daytime: true } : {}) };
};
/** v510: der letzte Plan des Leads – auch ein schon ausgeführter (`done`); null ohne Plan. */
export const capacityPlanOf = (metadata: unknown): DeliveryRetryPlan | null => planOf(metadata);
/** Offener Plan dieses Leads für diese Auslieferung (noch nicht ausgeführt). */
export function capacityRetryOf(lead: { metadata: unknown }, orderId: number | null | undefined): DeliveryRetryPlan | null {
  const plan = planOf(lead.metadata);
  return plan && !plan.done && (!orderId || plan.orderId === orderId) ? plan : null;
}
/** Für die Anzeige: wann der nächste Versuch kommt („Mo, 14.12., 08:00“) – oder nichts. */
export function pendingRetryText(metadata: unknown): string | null {
  const plan = planOf(metadata);
  return plan && !plan.done ? retryStamp(plan.at) : null;
}
/**
 * v494 (Wunsch vom 11.12.: „Wenn wir diese Fehlermeldung haben – keine Verbindung zum Empfänger –, will ich, dass das noch mal versucht wird zu senden …
 * alle 2–3 Stunden.“ – „Bis zu 2 Tage“): Kommt ein Lead nicht an, ohne dass der Käufer Nein gesagt hat (keine Verbindung, keine Antwort, Störung, zu viele
 * Anfragen), versucht es der Zeitplaner alle 2½ Stunden noch einmal – höchstens 2 Tage lang, dann „Hängend“.
 * Nichts rückwirkend: Die Regel gilt nur, wenn der erste Fehlschlag mit dieser Version passiert ist – dann steht am Lead `metadata.techRetry`
 * (Auslieferung und Beginn). Leads, die vorher schon nicht ankamen, laufen nach der alten Regel zu Ende (3 Versuche im Abstand von 30 Minuten).
 * Schickt ein Mensch den Lead noch einmal los und er kommt wieder nicht an, beginnen die 2 Tage neu.
 */
export const TECH_RETRY_MINUTES = 150;
export const TECH_RETRY_DAYS = 2;
export type TechRetryStamp = { orderId: number; since: string };
/** Läuft für diesen Lead (und diese Auslieferung) die neue Regel? */
export function techRetryOf(metadata: unknown, orderId: number | null | undefined): TechRetryStamp | null {
  const meta = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : null;
  const raw = meta?.techRetry;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const stamp = raw as Record<string, unknown>; const since = isoOf(stamp.since);
  if (!Number.isInteger(Number(stamp.orderId)) || Number(stamp.orderId) <= 0 || !since) return null;
  if (orderId && Number(stamp.orderId) !== orderId) return null;
  return { orderId: Number(stamp.orderId), since };
}
/** Bis wann die Software es versucht (Beginn + 2 Tage). */
export const techRetryUntil = (stamp: TechRetryStamp) => new Date(new Date(stamp.since).getTime() + TECH_RETRY_DAYS * 86_400_000);

/**
 * v515 (ergoflix: „Bei einem Fehler – Antwort 400 bis 599 – höchstens 3 Versuche im Abstand von 5 Minuten“): Regel je Schnittstelle („kurz“). Kam der Lead
 * an einer solchen Schnittstelle nicht an – egal ob keine Antwort, Störung oder eine Antwort 400 bis 599 –, versucht die Software es nach 5 Minuten noch
 * einmal, höchstens 3 Versuche insgesamt (der erste und zwei neue). Kommt er dann nicht an, steht er auf „Hängend“ und unter „API-Fehler“.
 * Am Lead steht dafür `metadata.quickRetry` (Auslieferung, Beginn, Zahl der Versuche, nächster Versuch). Nichts rückwirkend.
 */
export const QUICK_RETRY_MINUTES = 5;
export const QUICK_RETRY_TRIES = 3;
export const QUICK_RETRY_POLICY = "kurz";
export type QuickRetryStamp = { orderId: number; since: string; tries: number; next: string | null; buyerName: string };
/** Läuft für diesen Lead (und diese Auslieferung) die Regel „3 Versuche im Abstand von 5 Minuten“? */
export function quickRetryOf(metadata: unknown, orderId?: number | null): QuickRetryStamp | null {
  const meta = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : null;
  const raw = meta?.quickRetry;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const stamp = raw as Record<string, unknown>; const since = isoOf(stamp.since);
  if (!Number.isInteger(Number(stamp.orderId)) || Number(stamp.orderId) <= 0 || !since) return null;
  if (orderId && Number(stamp.orderId) !== orderId) return null;
  const tries = Math.max(1, Math.floor(Number(stamp.tries) || 1));
  return { orderId: Number(stamp.orderId), since, tries, next: isoOf(stamp.next), buyerName: String(stamp.buyerName ?? "") };
}
/** Wartet der Lead gerade auf den nächsten kurzen Versuch? (ein Zeitpunkt steht fest) */
export const quickRetryPending = (metadata: unknown) => Boolean(quickRetryOf(metadata)?.next);
/** Uhrzeit für die Anzeige („14:35“). */
const clock = (value: string) => new Date(value).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
/** Vermerk im Lead-Log nach einem Fehlschlag an einer Schnittstelle mit „kurz“. */
export function quickRetryNote(stamp: Pick<QuickRetryStamp, "tries" | "next" | "buyerName">) {
  const who = stamp.buyerName || "dem Käufer";
  return stamp.next
    ? `Der Lead kam bei ${who} nicht an (Versuch ${stamp.tries} von ${QUICK_RETRY_TRIES}). Die Software versucht es um ${clock(stamp.next)} Uhr noch einmal – Regel der Schnittstelle: höchstens ${QUICK_RETRY_TRIES} Versuche im Abstand von ${QUICK_RETRY_MINUTES} Minuten.`
    : `Der Lead kam bei ${who} auch beim ${stamp.tries}. Versuch nicht an – höchstens ${QUICK_RETRY_TRIES} Versuche im Abstand von ${QUICK_RETRY_MINUTES} Minuten (Regel der Schnittstelle). Er steht jetzt auf „Hängend“ – bitte unter „API-Fehler“ prüfen und erneut ausliefern.`;
}

/** Für die Anzeige (Liste unter dem Status, Weg des Leads, API-Fehler): ein geplanter neuer Versuch – kurz und lang. */
export type RetryInfo = { kind: "platz" | "technik" | "kurz" | /* v538 */ "kombi"; short: string; long: string };
export function retryInfoOf(metadata: unknown, status: string | null | undefined): RetryInfo | null {
  const kombi = kombiStatusNote(metadata, status); if (kombi) return kombi; // v538: Kombi-Lead wartet auf seinen Tag („Kombi · ab Di, 29.12.“)
  const meta = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : {};
  const assigned = Number(meta.assignedOrderId) || null;
  const plan = planOf(metadata);
  if (plan && !plan.done && status === "vorab_abgelehnt") return { kind: "platz", short: `neuer Versuch ${retryStamp(plan.at)}`, long: capacityRetryNote(plan) };
  const quick = quickRetryOf(metadata); // v515: Schnittstelle mit „3 Versuche im Abstand von 5 Minuten“
  if (quick?.next && (status === "genehmigt" || status === "neu")) return { kind: "kurz", short: `neuer Versuch ${clock(quick.next)} (${quick.tries + 1}/${QUICK_RETRY_TRIES})`, long: quickRetryNote(quick) };
  const tech = techRetryOf(metadata, assigned);
  if (tech && assigned && (status === "genehmigt" || status === "neu")) return { kind: "technik", short: "neuer Versuch alle 2½ Std.", long: `Der Lead kam nicht an (keine Verbindung, keine Antwort oder Störung beim Empfänger) – der Käufer hat nicht Nein gesagt. Die Software versucht es alle 2½ Stunden noch einmal, bis ${retryStamp(techRetryUntil(tech))} Uhr. Kommt er bis dahin nicht an, steht er auf „Hängend“.` };
  return null;
}
/** Vermerk im Lead-Log, wenn der Plan entsteht. */
export const capacityRetryNote = (plan: Pick<DeliveryRetryPlan, "at" | "buyerName" | "hours" | "daytime">) =>
  plan.daytime // v510: auch nach einer Absage in der Arbeitszeit – am nächsten Arbeitstag, beim selben Kunden
    ? `${plan.buyerName || "Der Käufer"} hatte gerade keinen Platz. Die Software versucht es ${retryStamp(plan.at)} Uhr noch einmal bei ${plan.buyerName || "demselben Käufer"} – einmal, zu Beginn seiner Arbeitszeit (${plan.hours}).`
    : `${plan.buyerName || "Der Käufer"} hatte gerade keinen Platz – außerhalb seiner Arbeitszeit (${plan.hours}). Die Software versucht es ${retryStamp(plan.at)} Uhr noch einmal, einmal.`;
