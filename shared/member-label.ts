/**
 * v418 (01.12.: „Wieso steht hier einmal der Name einer Person und einmal Wattfox GmbH?“): So heißt ein Mitglied in der Spalte „Käufer“.
 * Käufer mit ihrem Firmennamen („Wattfox GmbH“) – wie in der Auswahl „Alle Käufer“, in Bestellungen und bei „Ausliefern“.
 * Teammitglieder (Zuständigkeit) mit ihrem Namen.
 * Bis v417 nahm die Leads-Liste bei einem zugeordneten Lead („Käufer zuordnen“) den Namen der Person hinter dem Käufer-Konto,
 * sonst den Firmennamen aus der Lieferung – derselbe Käufer stand mal so, mal so da.
 */
export type LabelledMember = { id: number; name: string | null; email: string | null; company?: string | null; partnerType?: string | null };

export function memberLabel(member: LabelledMember): string {
  const company = member.company?.trim() || null; const name = member.name?.trim() || null;
  return (member.partnerType === "käufer" ? company ?? name : name ?? company) ?? member.email ?? `Käufer #${member.id}`;
}

/**
 * v429 (Wunsch vom 02.12.: „hier sollen auch nur Kunden rein, keine Benutzer“): Ein Kunde ist ein Käufer-Konto – wie auf der Seite „Kunden“.
 * Owner, Admins, Vertriebler, Qualitätskontrolle und Lieferanten sind keine Kunden.
 */
export const isBuyerAccount = (member: { partnerType?: string | null; role?: string | null }) => member.partnerType === "käufer" && member.role !== "inhaber";
