export type IntegrationAuditEvent = {
  eventType: "geliefert" | "abgelehnt" | "angenommen" | "offen" | "anerkannt" | "storniert";
  integrationName: string | null;
  externalReference: string | null;
  responseStatus: number | null;
  responseBody: string | null;
};

/** `extra` (v426): Angaben aus dem zusammengelegten Vermerk derselben Übergabe („reklamierbar bis …“) – vor der Rückmeldung, die lang sein kann. */
/**
 * v427: Wie die Lieferadresse eines Käufers im Lead-Log heißt – „Wattfox“ (Vorlage oder Adresse von Wattfox), sonst der Rechnername der Adresse
 * („api.crm-beispiel.de“). Nie der ganze Link: Darin kann ein Schlüssel stehen. Eine Adresse, die sich nicht lesen lässt, ergibt nichts.
 */
export function endpointLabel(endpoint: { url: string | null | undefined; bodyTemplate?: string | null } | null | undefined): string | null {
  if (!endpoint?.url) return null;
  let host = ""; try { host = new URL(endpoint.url).host.toLowerCase(); } catch { return null; }
  if (/wattfox/i.test(endpoint.url) || /"vorlage"\s*:\s*"wattfox"/i.test(endpoint.bodyTemplate ?? "")) return "Wattfox";
  return host || null;
}

export function formatIntegrationAuditEvent(event: IntegrationAuditEvent, extra: string[] = []) {
  const detail = [
    event.integrationName ? `Ziel: ${event.integrationName}` : "Zielintegration",
    event.externalReference ? `Vorgang: ${event.externalReference}` : null,
    event.responseStatus ? `HTTP ${event.responseStatus}` : null,
    ...extra,
    event.responseBody ? `Rückmeldung: ${event.responseBody}` : null,
  ].filter(Boolean).join(" · ");
  return {
    title: event.eventType === "geliefert" || event.eventType === "angenommen" ? "API-Übergabe erfolgreich" : event.eventType === "abgelehnt" ? "API-Übergabe abgelehnt" : event.eventType === "anerkannt" ? "API-Übergabe validiert" /* v559: das Wort im Verlauf; gespeichert bleibt „anerkannt“ */ : `API-Übergabe ${event.eventType}`,
    detail,
    tone: event.eventType === "abgelehnt" ? "rot" : event.eventType === "geliefert" || event.eventType === "angenommen" ? "gruen" : "blau",
  };
}
