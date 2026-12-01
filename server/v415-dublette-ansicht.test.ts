import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { partnerDuplicateTitle, shortBuyerName } from "../shared/partner-duplicate";

/**
 * Version 415 (01.12., „das passt nicht von der Ansicht her“):
 *  1. „Dublette bei …“ stand in der Leads-Tabelle als zweites Etikett neben dem Status und lief in die Spalte „Geliefert“ – die Texte lagen
 *     übereinander. Jetzt steht die Meldung klein unter dem Status; ist die Spalte schmal, kürzt sich der Name des Käufers (ganzer Text im Tooltip).
 *  2. Seit v414 setzt „Käufer zuordnen“ den Lead auf „Zugewiesen“, ohne etwas zu senden. Danach ließ „Ausliefern → direkt an diesen Kunden“ ihn
 *     nicht mehr raus („Status Zugewiesen“). Jetzt geht er an genau diesen Käufer; nimmt der ihn nicht (z. B. Dublette), ist die Zuordnung weg
 *     und der Lead wieder „Freigegeben“. Einem anderen Käufer zugeordnet: wird nicht gesendet.
 * Der Ablauf mit Datenbank steht im Ablauf-Test („v415.“), die Oberfläche im Vorschau-Test (client/src/demo/__tests__/v415.test.tsx).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 415 – Dubletten-Meldung in der Leads-Tabelle", () => {
  it("steht unter dem Status, ohne zweites Etikett daneben", () => {
    const table = read("../client/src/components/LeadTable.tsx");
    expect(table).toContain('<span className="lt-status-stack">{pill}<span className="lt-dup" title={partnerDuplicateTitle(duplicate)}><b>Dublette</b><span className="lt-dup-who">· {shortBuyerName(duplicate.buyerName)}</span></span></span>');
    expect(table).not.toContain("lt-pill-dup");
    const css = read("../client/src/bausteine.css");
    expect(css).not.toContain(".lt-pill-dup");
    expect(css).toContain(".lt-status-stack { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-width: 0; max-width: 100%; }");
    expect(css).toContain(".lt-dup-who { min-width: 0; overflow: hidden; text-overflow: ellipsis;"); // der Name kürzt sich, nichts läuft in die nächste Spalte
    expect(css).toContain("html:not(.dark) .lt-dup { color: #b54708; }");
    expect(css).toContain(".lt-row .lt-c[data-label] .lt-status-stack{flex:1 1 auto;flex-direction:row;flex-wrap:wrap;align-items:center;gap:4px 10px}"); // Handy: nebeneinander
  });

  it("Name des Käufers ohne Rechtsform – der ganze Name steht im Tooltip", () => {
    expect(shortBuyerName("Wattfox GmbH")).toBe("Wattfox"); expect(shortBuyerName("Aurora Home GmbH & Co. KG")).toBe("Aurora Home");
    expect(shortBuyerName("Solar Max AG")).toBe("Solar Max"); expect(shortBuyerName("Klima e.K.")).toBe("Klima"); expect(shortBuyerName("Haus UG (haftungsbeschränkt)")).toBe("Haus");
    expect(shortBuyerName("Nordlicht Energie")).toBe("Nordlicht Energie"); expect(shortBuyerName("AG")).toBe("AG"); expect(shortBuyerName("Wattfox Verwaltungs-GmbH")).toBe("Wattfox Verwaltungs-GmbH");
  });

  it("Tooltip: die Antwort des Käufers lesbar", () => {
    expect(partnerDuplicateTitle({ buyerName: "Nordlicht Energie", at: "", status: 400, message: '{"status":"error","error":"4032: Sorry, we already know this lead"}' }))
      .toBe("Nordlicht Energie kennt den Kontakt schon (Antwort: 4032: Sorry, we already know this lead). Der Lead ist frei für andere Käufer.");
    expect(partnerDuplicateTitle({ buyerName: "Aurora Home", at: "", status: 409, message: "Lead existiert bereits" })).toBe("Aurora Home kennt den Kontakt schon (Antwort: Lead existiert bereits). Der Lead ist frei für andere Käufer.");
    expect(partnerDuplicateTitle({ buyerName: "Aurora Home", at: "", status: 409, message: "" })).toBe("Aurora Home kennt den Kontakt schon. Der Lead ist frei für andere Käufer.");
  });
});

describe("Version 415 – zugeordnet, dann direkt senden", () => {
  it("an den zugeordneten Käufer geht der Lead raus; nimmt er ihn nicht, ist die Zuordnung weg", () => {
    const direct = read("./direct-delivery.ts");
    expect(direct).toContain('const assignedToThisBuyer = lead.status === "zugewiesen" && lead.assignedUserId === buyer.userId;');
    expect(direct).toContain("Der Lead ist schon einem anderen Käufer zugeordnet („Zugewiesen“) und wird nicht an ${buyerName} gesendet.");
    // v416: Statt „Freigegeben“ bekommt der Lead nach einer Absage seinen eigenen Status – die Zuordnung ist trotzdem weg
    expect(direct).toContain("await db.update(leads).set({ status: next, ...(assignedToThisBuyer ? { assignedUserId: null, assignedAt: null } : {}) }).where(eq(leads.id, lead.id));");
    expect(direct).toContain("await settle(\"dublette\", `${buyerName} kennt den Kontakt schon`);");
    expect(direct).toContain("await settle(refusal, refusal ? `${buyerName} hat den Lead bei der Übergabe abgelehnt` : \"die Übergabe hat nicht geklappt\");");
    // der Schutz vor doppelter Lieferung bleibt – er steht nach der Prüfung des Status
    expect(direct.indexOf("const assignedToThisBuyer")).toBeLessThan(direct.indexOf("if (previous && !input.allowRepeat)"));
  });

  it("die Hilfe sagt, dass „Käufer zuordnen“ nichts sendet und wie der Lead danach rausgeht", () => {
    const answer = helpAnswer("Was machen die Aktionen für ausgewählte Leads?");
    expect(answer).toContain("„Käufer zuordnen“ → „Zugewiesen“ (bei einem Teammitglied bleibt der Status) – dabei wird nichts gesendet; mit „Ausliefern“ → direkt an diesen Käufer geht der Lead danach raus.");
  });
});
