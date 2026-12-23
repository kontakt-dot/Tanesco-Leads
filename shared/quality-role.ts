/**
 * Rolle „Qualitätskontrolle“ (v411, Wunsch 01.12.): ein Teammitglied, das nur Gespräche anhört und entscheidet
 * (Prüffragen beantworten, freigeben, zur Prüfung, zurückweisen) und die Leads ansieht – ohne Preise.
 * Keine Einstellungen, keine Kunden, keine Bestellungen, keine Rechnungen. Der Server lässt nur die Abfragen und Aktionen
 * dieser Liste durch, alles andere sperrt er – auch über die Schnittstelle. Die Vorschau (Demo) prüft mit derselben Liste.
 */
export const QUALITY_ROLE = "qualitaet" as const;
export const QUALITY_LABEL = "Qualitätskontrolle";
export const QUALITY_FORBIDDEN = "Die Qualitätskontrolle sieht nur Gespräche und Leads.";
/** v444: „Leads“ ist für dieses Teammitglied nicht eingeschaltet (Team → Teammitglied → „Ansicht“ – nur Inhaber und Admins) */
export const QUALITY_LEADS_OFF = "Die Leads sind für dich nicht freigeschaltet – ein Admin kann sie unter Team einschalten.";

/** Abfragen, die die Qualitätskontrolle braucht: ihr Zugang, Profilbilder, die Gespräche und die Leads (nur lesen). */
export const QUALITY_QUERIES: ReadonlySet<string> = new Set([
  // Zugang und Kopf der Seite
  "customerAccess", "avatarDirectory",
  // Gespräche: Liste, Zahlen, Filter, ein Gespräch, Einarbeitung, Nachprüfung
  "listCalls", "getCall", "contactBlockState" /* v474: Ist der Kontakt des Gesprächs gesperrt? */, "callLeadData" /* v464 */, "callStatistics", "callTraining", "callCategoryOptions", "callAgentNames", "listCallQaCampaigns", "callRecheckStatus",
  // v544 (Wunsch vom 22.12., 17:52: „bei der Qualitätskontrolle … sollen auch fehlgeschlagene Gespräche und die für später geplanten Gespräche angezeigt werden“):
  // nur ansehen – „Neu bewerten“ und „Erledigt“ bleiben bei Inhaber und Admins (nicht in QUALITY_MUTATIONS)
  "failedCallsOverview", "failedCallsList", "plannedCallsList",
  // Leads: Liste, Kacheln, Lead-Seite, Lead-Log, Kategorien, Lieferanten (Filter), Tags des Leads
  "listLeadsPaged", "leadsOverview", "leadsPeriod", "getLeadDetail", "getLeadAuditLog", "listCategories", "listSuppliers", "listLeadTags",
]);

/**
 * v444 (Wunsch vom 06.12.: „Entferne hier den Punkt Leads bzw. mach ihn anklickbar in der Ansicht bei den Einstellungen, damit ich es selbst an- und
 * ausschalten kann – aber nicht die Mitarbeiterin, nur ich als Admin und/oder Owner“): Die Abfragen der Seite „Leads“. Standard: aus – erst wenn ein
 * Inhaber oder Admin „Leads“ für dieses Teammitglied einschaltet (memberOperationalSettings.qualityLeads), lässt der Server sie durch.
 */
export const QUALITY_LEAD_QUERIES: ReadonlySet<string> = new Set(["listLeadsPaged", "leadsOverview", "leadsPeriod", "getLeadDetail", "getLeadAuditLog", "listSuppliers", "listLeadTags"]);

/** Aktionen der Qualitätskontrolle: entscheiden, Prüffragen beantworten, Anhören melden, Zeitmarken einer Aufnahme nachholen. */
export const QUALITY_MUTATIONS: ReadonlySet<string> = new Set(["blockContacts" /* v474: Kontakt im Gespräch sperren – nur dort, siehe routers.ts */, "reviewCall", "planCallRelease", "cancelCallRelease" /* v441: Freigabe planen */, "addCallAiFeedback", "noteCallAiFeedback" /* v444: Notiz zur KI (ohne Entscheidung, zu einer geänderten Prüffrage) */, "setCallQualificationAnswer", "saveCallLeadData" /* v464: Lead-Daten im Gespräch verbessern */, "reportCallListening", "markCallListened", "fetchCallTimeline", "callSummaryDownload" /* v549: Zusammenfassung zum Herunterladen */]);

/** Ist dieser Zugang die Qualitätskontrolle? (immer ein interner Zugang – nie Käufer oder Lieferant) */
export function isQualityRole(member: { role?: string | null; partnerType?: string | null } | null | undefined): boolean {
  return Boolean(member) && member!.role === QUALITY_ROLE && (member!.partnerType ?? "intern") === "intern";
}

/** Darf die Qualitätskontrolle diese Abfrage oder Aktion aufrufen? `leads: false` – „Leads“ ist für sie nicht eingeschaltet (v444). */
export function qualityMay(name: string, mutation: boolean, options: { leads?: boolean } = {}): boolean {
  if (!mutation && options.leads === false && QUALITY_LEAD_QUERIES.has(name)) return false;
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
