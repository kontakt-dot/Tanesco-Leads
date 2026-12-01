import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 415 (01.12., „das passt nicht von der Ansicht her“):
 *  1. „Dublette bei …“ stand in der Leads-Tabelle als zweites Etikett neben dem Status und lief in die Spalte „Geliefert“ – die Texte lagen
 *     übereinander. Jetzt steht die Meldung klein unter dem Status; ist die Spalte schmal, kürzt sich der Name des Käufers (ganzer Text im Tooltip).
 *  2. Seit v414 setzt „Käufer zuordnen“ den Lead auf „Zugewiesen“, ohne etwas zu senden. Danach ließ „Ausliefern → direkt an diesen Kunden“ ihn
 *     nicht mehr raus („Status Zugewiesen“). Jetzt geht er an genau diesen Käufer; nimmt der ihn nicht (z. B. Dublette), ist die Zuordnung weg
 *     und der Lead wieder „Freigegeben“. Einem anderen Käufer zugeordnet: wird nicht gesendet.
 * Der Ablauf mit Datenbank steht im Ablauf-Test („v415.“), die Oberfläche im Vorschau-Test (client/src/demo/__tests__/v415.test.tsx).
 * v417: Die Zeile unter dem Status ist ganz weg (Wunsch vom 01.12.) – es steht nur noch das Status-Etikett da (Test in v417-status-spalte.test.ts).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 415 – Dubletten-Meldung in der Leads-Tabelle", () => {
  it("kein zweites Etikett neben dem Status (v417: auch keine Zeile mehr darunter)", () => {
    const table = read("../client/src/components/LeadTable.tsx");
    expect(table).not.toContain("lt-pill-dup"); expect(table).not.toContain("lt-status-stack"); expect(table).not.toContain("lt-dup");
    const css = read("../client/src/bausteine.css");
    expect(css).not.toContain(".lt-pill-dup"); expect(css).not.toContain(".lt-status-stack"); expect(css).not.toContain(".lt-dup");
  });
});

describe("Version 415 – zugeordnet, dann direkt senden", () => {
  it("an den zugeordneten Käufer geht der Lead raus; nimmt er ihn nicht, ist die Zuordnung weg", () => {
    const direct = read("./direct-delivery.ts");
    expect(direct).toContain('const assignedToThisBuyer = lead.status === "zugewiesen" && lead.assignedUserId === buyer.userId;');
    expect(direct).toContain("Der Lead ist schon einem anderen Käufer zugeordnet („Ausgeliefert“) und wird nicht an ${buyerName} gesendet."); // v418: hieß „Zugewiesen“
    // v416: Statt „Freigegeben“ bekommt der Lead nach einer Absage seinen eigenen Status – die Zuordnung ist trotzdem weg
    expect(direct).toContain("await db.update(leads).set({ status: next, ...(assignedToThisBuyer ? { assignedUserId: null, assignedAt: null } : {}) }).where(eq(leads.id, lead.id));");
    expect(direct).toContain("await settle(\"dublette\", `${buyerName} kennt den Kontakt schon`);");
    expect(direct).toContain("await settle(refusal, refusal ? `${buyerName} hat den Lead bei der Übergabe abgelehnt` : \"die Übergabe hat nicht geklappt\");");
    // der Schutz vor doppelter Lieferung bleibt – er steht nach der Prüfung des Status
    expect(direct.indexOf("const assignedToThisBuyer")).toBeLessThan(direct.indexOf("if (previous && !input.allowRepeat)"));
  });

  it("die Hilfe sagt, dass „Käufer zuordnen“ nichts sendet und wie der Lead danach rausgeht", () => {
    const answer = helpAnswer("Was machen die Aktionen für ausgewählte Leads?");
    expect(answer).toContain("„Käufer zuordnen“ → „Ausgeliefert“ (bei einem Teammitglied bleibt der Status) – dabei wird nichts gesendet; mit „Ausliefern“ → direkt an diesen Käufer geht der Lead danach raus.");
  });
});
