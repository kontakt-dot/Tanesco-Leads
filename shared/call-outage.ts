/**
 * v507 – 14.12., 13:01: „Transkription (OpenAI) fehlgeschlagen: HTTP 429 … You have no credits remaining …“ – das Guthaben bei OpenAI war leer.
 * Bis v506 blieben solche Gespräche auf „Fehlgeschlagen“ liegen, nach dem Aufladen ging nichts von selbst weiter („die Audios von OnDialer kommen nicht mehr an“).
 *
 * Seit v507: Liegt es am KI-Dienst (Guthaben leer, Schlüssel ungültig, zu viele Anfragen, Störung), wartet das Gespräch – wie bei der Tagesgrenze – und wird
 * von selbst bewertet, sobald der Dienst wieder antwortet. Die Software fragt dann höchstens alle 10 Minuten mit einem Gespräch nach, ob es wieder geht.
 * Dieselbe Erkennung für Server, Vorschau und Oberfläche (rote Warnung „Guthaben bei OpenAI leer“).
 */
export type ServiceOutage = "guthaben" | "zugang" | "grenze" | "stoerung";
/** So beginnt der Vermerk am wartenden Gespräch (wie „Tagesgrenze der KI erreicht“). */
export const OUTAGE_WAIT_PREFIX = "KI-Dienst nicht verfügbar";

/** Kommt der Fehler vom Dienst zum Mitschreiben (OpenAI, Deepgram) oder zum Bewerten (Anthropic)? Fehler der Aufnahme oder der Einstellungen zählen nicht. */
const FROM_SERVICE = /^(Transkription \((?:OpenAI|Deepgram)\) fehlgeschlagen|Die KI-Anfrage ist fehlgeschlagen|Die KI ist gerade nicht erreichbar|Die KI hat nicht rechtzeitig geantwortet)/;

/** Art des Ausfalls – oder `null`, wenn es nicht am Dienst liegt (dann bleibt das Gespräch wie bisher „fehlgeschlagen“). */
export function serviceOutageOf(message: string | null | undefined): ServiceOutage | null {
  const text = String(message ?? "").trim();
  if (text.startsWith(OUTAGE_WAIT_PREFIX)) return outageOfNote(text);
  if (!FROM_SERVICE.test(text)) return null;
  if (/insufficient_quota|no credits|credits remaining|credit balance|billing|exceeded your (?:current )?quota|HTTP 402|payment required/i.test(text)) return "guthaben";
  if (/HTTP 401|HTTP 403|invalid[_ ]api[_ ]key|incorrect api key|invalid x-api-key|authentication_error|permission_error/i.test(text)) return "zugang";
  if (/HTTP 429|rate.?limit|too many requests/i.test(text)) return "grenze";
  if (/HTTP 5\d\d|overloaded|nicht erreichbar|nicht rechtzeitig|timeout|timed out|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up|fetch failed/i.test(text)) return "stoerung";
  return null;
}
/** Welcher Dienst – für den Satz („Guthaben bei OpenAI leer“). */
export function outageServiceOf(message: string | null | undefined): string {
  const text = String(message ?? "");
  const named = /\b(OpenAI|Deepgram|Anthropic)\b/.exec(text)?.[1];
  if (named) return named;
  return /^Die KI/.test(text) ? "Anthropic" : "dem KI-Dienst";
}
const WHAT: Record<ServiceOutage, (service: string) => string> = {
  guthaben: (service) => `Guthaben bei ${service} leer`,
  zugang: (service) => `Schlüssel für ${service} ungültig`,
  grenze: (service) => `${service} nimmt gerade zu viele Anfragen nicht an`,
  stoerung: (service) => `Störung bei ${service}`,
};
/** Kurzform für Warnung und Knopf: „Guthaben bei OpenAI leer“. */
export const outageShort = (kind: ServiceOutage, service: string) => WHAT[kind](service);
/** Vermerk am wartenden Gespräch. */
export const outageWaitNote = (kind: ServiceOutage, service: string) => `${OUTAGE_WAIT_PREFIX}: ${WHAT[kind](service)} – das Gespräch wird von selbst bewertet, sobald es wieder geht.`;
/** Aus einem Vermerk die Art zurücklesen (für die Warnung). */
function outageOfNote(note: string): ServiceOutage | null {
  if (/Guthaben bei/.test(note)) return "guthaben";
  if (/Schlüssel für/.test(note)) return "zugang";
  if (/zu viele Anfragen/.test(note)) return "grenze";
  if (/Störung bei/.test(note)) return "stoerung";
  return null;
}
/** Dienst aus einem Vermerk zurücklesen. */
export const outageServiceOfNote = (note: string): string => /(?:bei|für) (OpenAI|Deepgram|Anthropic|dem KI-Dienst)\b/.exec(note)?.[1] ?? /^.*?: (OpenAI|Deepgram|Anthropic)\b/.exec(note)?.[1] ?? "dem KI-Dienst";
/** Was zu tun ist – je Art, für die Warnung in der Oberfläche. */
export const OUTAGE_TODO: Record<ServiceOutage, string> = {
  guthaben: "Beim Dienst Guthaben aufladen – danach geht es von selbst weiter (höchstens 10 Minuten).",
  zugang: "Den Schlüssel des Dienstes bei Railway prüfen – danach geht es von selbst weiter.",
  grenze: "Nichts tun – die Software versucht es von selbst wieder.",
  stoerung: "Nichts tun – die Software versucht es von selbst wieder.",
};
