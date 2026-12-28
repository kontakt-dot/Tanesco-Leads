import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { kombiReason } from "../shared/kombi-leads";
import { customerOptions } from "../shared/customer-scope";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 567 – zwei Wünsche vom 28.12.:
 * - 16:00 (OnDialer): Das Feld heißt „kombi_lead“ → nur noch dieses Feld macht einen Kombi-Lead; „Wärmepumpe: Ja“ allein nicht mehr (bei Hyper
 *   schickt OnDialer immer ein Feld „Wärmepumpe“ mit).
 * - 16:03: „Hab Hyper Energie den Namen geändert, das wurde hier nicht übernommen“ → der Firmenname aus „Kunden“ gilt im Dashboard, und
 *   Auslieferungen und Stationen bekommen ihn beim Umbenennen.
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 567 – Kombi-Lead nur über das Feld „Kombi Lead“", () => {
  it("„kombi_lead“: „ja“ (wie OnDialer es schickt) macht einen Kombi-Lead – „Wärmepumpe: Ja“ allein nicht mehr", () => {
    expect(kombiReason({ kombi_lead: "ja" })).toBe("Kombi Lead: ja");
    expect(kombiReason({ kombi_lead: "Ja", pv_waermepumpe: "Ja" })).toBe("Kombi Lead: ja");
    expect(kombiReason({ pv_waermepumpe: "Ja", stromverbrauch: "4000" })).toBeNull(); // so kommt ein Hyper-Lead – kein Kombi-Lead mehr
    expect(kombiReason({ kombi_lead: "nein", waermepumpe: "Ja" })).toBeNull();
    expect(kombiReason({}, "PV+WP")).toBe("Leadsparte laut Dialer: PV+WP"); // die Leadsparte vom Dialer bleibt
  });
  it("Hilfe und Beschreibung sagen es so", () => {
    expect(helpAnswer("Woran erkennt die Software einen Kombi-Lead?")).toContain("seit Version 567 nur am Feld „Kombi Lead: ja“");
    expect(read("../shared/kombi-leads.ts")).toContain("v567 (28.12., 16:00: OnDialer schickt jetzt ein eigenes Feld „Kombi Lead“ als „kombi_lead“)");
  });
});

describe("Version 567 – neuer Firmenname eines Käufers gilt überall", () => {
  const sources = (company: string | null) => ({
    platforms: { buyerUserIds: [], buyerNames: [] },
    deliveries: [{ buyerName: "Sonnenkraft Alt GmbH", buyerUserId: 41 }, { buyerName: "Wärmewerk Beispiel GmbH", buyerUserId: 42 }],
    orders: [{ buyerName: "Sonnenkraft Alt GmbH", buyerUserId: 41 }],
    buyers: [{ userId: 41, name: "Max Beispiel", company, active: true }, { userId: 42, name: "Erika Beispiel", company: "Wärmewerk Beispiel GmbH", active: true }],
  });
  it("Dashboard-Auswahl: der Kunde heißt wie sein Konto – der alte Name bleibt zweiter Name, der Schlüssel bleibt (gemerkte Auswahl gilt weiter)", () => {
    const renamed = customerOptions(sources("Sonnenkraft Neu LLC")); const before = customerOptions(sources("Sonnenkraft Alt GmbH"));
    const option = renamed.find((row) => row.userIds.includes(41))!;
    expect(option.name).toBe("Sonnenkraft Neu LLC"); expect(option.aliases).toEqual(expect.arrayContaining(["sonnenkraft alt gmbh", "sonnenkraft neu llc"]));
    expect(option.key).toBe(before.find((row) => row.userIds.includes(41))!.key);
    expect(renamed.find((row) => row.userIds.includes(42))!.name).toBe("Wärmewerk Beispiel GmbH");
    // ohne Firmennamen am Konto bleibt der Name aus den Auslieferungen
    expect(customerOptions(sources(null)).find((row) => row.userIds.includes(41))!.name).toBe("Sonnenkraft Alt GmbH");
  });
  it("Speichern unter „Kunden“ benennt Auslieferungen und Stationen um; der Umsatz steht unter dem heutigen Namen", () => {
    const admin = read("./member-admin.ts");
    expect(admin).toContain("if (membership.partnerType === \"käufer\" && input.company !== undefined) {");
    expect(admin).toContain("await renameBuyer(db, tenantId, user.id, before, after)");
    const names = read("./buyer-name.ts");
    expect(names).toContain("export async function renameBuyer(db: Db, tenantId: number, userId: number, from: string, to: string)");
    expect(names).toContain("eq(orders.buyerName, before)"); expect(names).toContain("eq(deliveryStops.buyerName, before)");
    const routers = read("./routers.ts");
    expect(routers).toContain("if (option.kind === \"firma\") for (const id of option.userIds) currentName.set(id, option.name)");
  });
});
