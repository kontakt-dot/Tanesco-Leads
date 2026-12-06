/**
 * Rolle „Agent“ (v438, Wunsch 04.12.: „Willkommensmails … und Agenten auch noch“ – Agenten sehen ihre eigenen Gespräche und die Bestenliste):
 * ein Agent aus dem Callcenter. Er hört seine eigenen Gespräche nach und sieht, wie sie bewertet wurden (Prüffragen, Kriterien, Entscheidung),
 * und er sieht die Bestenliste. Keine Leads, keine Kunden, keine Preise, keine Einstellungen, keine Entscheidungen.
 * Welche Gespräche „seine“ sind, sagt sein Name im Dialer (Team → Agent → „Name im Dialer“). Der Server lässt nur die Abfragen dieser
 * Liste durch und schränkt Gesprächsliste, Zahlen, Gespräch und Aufnahme auf diesen Namen ein – auch über die Schnittstelle.
 */
export const AGENT_ROLE = "agent" as const;
export const AGENT_LABEL = "Agent";
export const AGENT_FORBIDDEN = "Agenten sehen nur ihre eigenen Gespräche und die Bestenliste.";
/** Ein Gespräch, das nicht zu diesem Agenten gehört (oder ein Agent ohne Namen im Dialer) */
export const AGENT_NOT_OWN = "Dieses Gespräch gehört nicht zu deinen Gesprächen.";

/** Abfragen, die ein Agent braucht: Zugang, Profilbilder, seine Gespräche (Liste, Zahlen, ein Gespräch, Filter) und die Bestenliste. */
export const AGENT_QUERIES: ReadonlySet<string> = new Set([
  // Zugang und Kopf der Seite
  "customerAccess", "avatarDirectory",
  // eigene Gespräche – der Server setzt den Namen im Dialer selbst ein
  "listCalls", "getCall", "callStatistics", "callCategoryOptions", "listCallQaCampaigns", "listCategories",
  // Bestenliste
  "dialerAgentReport", "callAgentNames",
]);
/** Aktionen (seit v444): „Ich sehe das anders“ – Notiz zur Bewertung des eigenen Gesprächs (der Server prüft, dass es seins ist) und die eigene Notiz ändern.
 *  Sonst hört ein Agent nur nach. (Passwort und Profilbild laufen über die Selbstbedienung, die jeder Zugang hat.) */
export const AGENT_MUTATIONS: ReadonlySet<string> = new Set(["addCallAiFeedback", "noteCallAiFeedback"]);

/** Ist dieser Zugang ein Agent? (immer ein interner Zugang – nie Käufer oder Lieferant) */
export function isAgentRole(member: { role?: string | null; partnerType?: string | null } | null | undefined): boolean {
  return Boolean(member) && member!.role === AGENT_ROLE && (member!.partnerType ?? "intern") === "intern";
}

/** Darf ein Agent diese Abfrage oder Aktion aufrufen? */
export function agentMay(name: string, mutation: boolean): boolean {
  return (mutation ? AGENT_MUTATIONS : AGENT_QUERIES).has(name);
}

/** Gehört ein Gespräch zu diesem Agenten? Gleicher Name im Dialer – ohne Groß-/Kleinschreibung und doppelte Leerzeichen. Ohne Namen: nie. */
export function isOwnCall(own: string | null | undefined, callAgentName: string | null | undefined): boolean {
  const norm = (value: string | null | undefined) => String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
  return Boolean(norm(own)) && norm(own) === norm(callAgentName);
}
