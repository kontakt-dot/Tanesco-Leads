import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { memberLabel } from "../shared/member-label";

/**
 * Version 418 (01.12.: „Wieso steht hier einmal der Name einer Person und einmal Wattfox GmbH?“ – zwei Dubletten, beide bei Wattfox):
 *  1. Die Spalte „Käufer“ nahm bei einem Lead aus „Käufer zuordnen“ den Namen der Person hinter dem Käufer-Konto, sonst den Firmennamen aus
 *     der Lieferung. Jetzt heißt ein Käufer überall gleich: mit seinem Firmennamen (wie in „Alle Käufer“, in Bestellungen, bei „Ausliefern“).
 *     Teammitglieder (Zuständigkeit) heißen weiter mit ihrem Namen. Gilt auch für den Export.
 *  2. Ursache: Nach einer Absage über Bestellung/Lieferkette (oder einem Storno als Dublette) blieb die Zuordnung aus „Käufer zuordnen“ stehen –
 *     der Lead lag bei keinem Käufer, die Zuordnung zeigte trotzdem auf ihn. Jetzt ist sie dann weg (wie beim direkten Senden seit v415).
 *     Die Zuständigkeit eines Teammitglieds bleibt. Bestehende Leads werden nicht nachträglich geändert.
 * Der Ablauf mit Datenbank steht im Ablauf-Test („v418.“), die Vorschau im Vorschau-Test (client/src/demo/__tests__/v418.test.tsx).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 418 – ein Käufer heißt überall gleich", () => {
  it("Käufer mit Firmennamen, Teammitglieder mit ihrem Namen", () => {
    expect(memberLabel({ id: 7, name: "Erika Muster", email: "erika@beispiel.de", company: "Sonnenfeld GmbH", partnerType: "käufer" })).toBe("Sonnenfeld GmbH");
    expect(memberLabel({ id: 7, name: "Erika Muster", email: "erika@beispiel.de", company: "  ", partnerType: "käufer" })).toBe("Erika Muster"); // ohne Firma: der Name
    expect(memberLabel({ id: 8, name: "Paul Team", email: "paul@beispiel.de", company: "Tanesco Digital", partnerType: "intern" })).toBe("Paul Team");
    expect(memberLabel({ id: 9, name: null, email: "nur@mail.de", company: null, partnerType: "käufer" })).toBe("nur@mail.de");
    expect(memberLabel({ id: 9, name: null, email: null, company: null, partnerType: null })).toBe("Käufer #9");
  });

  it("Leads-Liste und Export nehmen denselben Namen – wie die Auswahl „Alle Käufer“", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain("const buyerRows = await db.select({ id: users.id, name: users.name, email: users.email, company: users.company, partnerType: memberships.partnerType }).from(memberships).innerJoin(users, eq(memberships.userId, users.id)).where(eq(memberships.tenantId, tenant.id)); const buyerNameById = new Map(buyerRows.map((buyer) => [buyer.id, memberLabel(buyer)]));");
    expect(routers).toContain("const buyerNameById = new Map(buyerRows.map((buyer) => [buyer.id, memberLabel(buyer)])); // v418: wie in der Leads-Liste");
    expect(routers).not.toContain("buyer.name ?? buyer.email ?? `Käufer #${buyer.id}`");
    expect(read("../client/src/components/LiveLeads.tsx")).toContain("{member.company || member.name || member.email || `Käufer #${member.userId}`}"); // die Auswahl macht es schon so
    const demo = read("../client/src/demo/" + "back" + "end.ts");
    expect(demo.match(/memberLabel\(\{ id: membership\.userId, name: user\?\.name \?\? null, email: user\?\.email \?\? null, company: user\?\.company \?\? null, partnerType: membership\.partnerType \?\? null \}\)/g)?.length).toBe(2);
  });
});

describe("Version 418 – nach einer Absage liegt der Lead bei keinem Käufer", () => {
  it("Bestellung/Lieferkette und Storno als Dublette heben eine Zuordnung aus „Käufer zuordnen“ auf – Teammitglieder bleiben", () => {
    const pipeline = read("./lead-pipeline.ts");
    expect(pipeline).toContain("export async function releaseBuyerAssignment(db: Db, tenantId: number, leadId: number): Promise<string | null> {");
    expect(pipeline).toContain('if (member?.partnerType !== "käufer") return null;');
    expect(pipeline).toContain('if (!untouched && restoredStatus !== "zugewiesen") { const released = await releaseBuyerAssignment(db, tenantId, lead.id);');
    expect(pipeline).toContain("note: `Zuordnung zu ${released} aufgehoben – der Lead liegt bei keinem Käufer.`");
    // der Vermerk „Auslieferung ohne Abnehmer: …“ bleibt, wie er ist (die Seite „API-Fehler“ liest ihn)
    expect(pipeline.indexOf("note: `Auslieferung ohne Abnehmer: ${attempts.map(")).toBeLessThan(pipeline.indexOf("const released = await releaseBuyerAssignment(db, tenantId, lead.id);"));
    expect(read("./partner-accounts.ts")).toContain("const released = await releaseBuyerAssignment(db, tenantId, input.lead.id);");
    expect(read("../client/src/demo/" + "back" + "end.ts")).toContain("// v418: eine Zuordnung aus „Käufer zuordnen“ ist weg – wie auf dem Server (releaseBuyerAssignment)");
  });

  it("die Hilfe erklärt die Spalte „Käufer“", () => {
    expect(helpAnswer("Was steht in der Spalte Käufer in der Leads-Liste?")).toContain("Spalte „Käufer“ (seit Version 418)");
  });
});
