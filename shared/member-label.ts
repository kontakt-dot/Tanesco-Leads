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
