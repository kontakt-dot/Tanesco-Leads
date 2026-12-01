/**
 * Lead-Status – eine Liste für Datenbank-Prüfungen, Server, Vorschau und Oberfläche.
 * v416 (Wunsch vom 01.12.): zwei neue Status für Absagen bei der Übergabe an einen Käufer oder eine Plattform:
 *  - „dublette“ – der Käufer kennt den Kontakt schon: bei der Übergabe („already know“, HTTP 409 …), als Storno einer Plattform mit
 *    Grund Dublette oder als genehmigte Reklamation mit Grund Dublette. Der Lead ist frei für andere Käufer.
 *  - „vorab_abgelehnt“ (angezeigt als „PrePing abgelehnt“) – der Käufer hat den Lead bei der Übergabe abgelehnt (Gebiet, kein Platz,
 *    Angaben passen nicht, Pflichtangabe fehlt …). Hakt nur die Schnittstelle (Zugang, Störung, keine Antwort), bleibt der Status.
 */
export const LEAD_STATUSES = ["neu", "genehmigt", "zugewiesen", "reklamiert", "fehlerhaft", "deaktiviert", "hängend", "dublette", "vorab_abgelehnt"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const isLeadStatus = (value: unknown): value is LeadStatus => typeof value === "string" && (LEAD_STATUSES as readonly string[]).includes(value);

/** So heißen die Status in der Oberfläche (die Farben stehen in client/src/lib/colors.ts). */
export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  neu: "Neu", genehmigt: "Freigegeben", /** v418: hieß bis Version 417 „Zugewiesen“ (Wunsch vom 01.12.) – der Wert in der Datenbank bleibt „zugewiesen“ */ zugewiesen: "Ausgeliefert", reklamiert: "Reklamiert", fehlerhaft: "Fehlerhaft", deaktiviert: "Deaktiviert", hängend: "Hängend",
  dublette: "Dublette", vorab_abgelehnt: "PrePing abgelehnt",
};

/** Ein Käufer hat abgesagt – der Lead ist bei niemandem und darf an einen anderen Käufer (von Hand ausliefern, Käufer zuordnen …). */
export const REFUSED_LEAD_STATUSES = ["dublette", "vorab_abgelehnt"] as const satisfies readonly LeadStatus[];
export type RefusedLeadStatus = (typeof REFUSED_LEAD_STATUSES)[number];
export const isRefusedStatus = (value: unknown): value is RefusedLeadStatus => value === "dublette" || value === "vorab_abgelehnt";
