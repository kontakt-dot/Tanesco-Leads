/**
 * Rolle „Qualitätskontrolle“ (v411, Wunsch 01.12.): ein Teammitglied, das nur Gespräche anhört und entscheidet
 * (Prüffragen beantworten, freigeben, zur Prüfung, zurückweisen) und die Leads ansieht – ohne Preise.
 * Keine Einstellungen, keine Kunden, keine Bestellungen, keine Rechnungen. Der Server lässt nur die Abfragen und Aktionen
 * dieser Liste durch, alles andere sperrt er – auch über die Schnittstelle. Die Vorschau (Demo) prüft mit derselben Liste.
 */
export const QUALITY_ROLE = "qualitaet" as const;
export const QUALITY_LABEL = "Qualitätskontrolle";
export const QUALITY_FORBIDDEN = "Die Qualitätskontrolle sieht nur Gespräche und Leads.";

/** Abfragen, die die Qualitätskontrolle braucht: ihr Zugang, Profilbilder, die Gespräche und die Leads (nur lesen). */
export const QUALITY_QUERIES: ReadonlySet<string> = new Set([
  // Zugang und Kopf der Seite
  "customerAccess", "avatarDirectory",
  // Gespräche: Liste, Zahlen, Filter, ein Gespräch, Einarbeitung, Nachprüfung
  "listCalls", "getCall", "callStatistics", "callTraining", "callCategoryOptions", "callAgentNames", "listCallQaCampaigns", "callRecheckStatus",
  // Leads: Liste, Kacheln, Lead-Seite, Lead-Log, Kategorien, Lieferanten (Filter), Tags des Leads
  "listLeadsPaged", "leadsOverview", "leadsPeriod", "getLeadDetail", "getLeadAuditLog", "listCategories", "listSuppliers", "listLeadTags",
]);

/** Aktionen der Qualitätskontrolle: entscheiden, Prüffragen beantworten, Anhören melden, Zeitmarken einer Aufnahme nachholen. */
export const QUALITY_MUTATIONS: ReadonlySet<string> = new Set(["reviewCall", "planCallRelease", "cancelCallRelease" /* v441: Freigabe planen */, "setCallQualificationAnswer", "reportCallListening", "markCallListened", "fetchCallTimeline"]);

/** Ist dieser Zugang die Qualitätskontrolle? (immer ein interner Zugang – nie Käufer oder Lieferant) */
export function isQualityRole(member: { role?: string | null; partnerType?: string | null } | null | undefined): boolean {
  return Boolean(member) && member!.role === QUALITY_ROLE && (member!.partnerType ?? "intern") === "intern";
}

/** Darf die Qualitätskontrolle diese Abfrage oder Aktion aufrufen? */
export function qualityMay(name: string, mutation: boolean): boolean {
  return (mutation ? QUALITY_MUTATIONS : QUALITY_QUERIES).has(name);
}

/** Leads-Liste ohne Geld: kein Preis, nichts von dem, was eine Plattform zahlt. */
export function leadRowWithoutMoney<T extends object>(row: T): T {
  return { ...row, cost: "0.00", platform: null };
}

/** Lead-Seite ohne Geld: kein Einkauf, Verkauf und keine Marge, keine Preise der Auslieferungen, keine Erstattungen. */
export function leadDetailWithoutMoney<T extends { deliveries: ReadonlyArray<object>; claims: ReadonlyArray<object> }>(detail: T): T {
  return { ...detail, internal: false, cost: "0.00", deliveries: detail.deliveries.map((delivery) => ({ ...delivery, unitPrice: "0.00" })), claims: detail.claims.map((claim) => ({ ...claim, refundAmount: null })) };
}
