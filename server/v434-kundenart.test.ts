import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { customerMatcher, customerOptions, isPlatformCustomer } from "../shared/customer-scope";
import { computePlatformMoney, customerKindChoice, platformIdentityOf, type CustomerKindChoice, type ReportAccount, type ReportDelivery, type ReportTransaction } from "../shared/partner-report";
import { computeRevenueSplit } from "./statistics";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * v434 (Wunsch vom 03.12.: „ich will, dass man bei den Kunden auswählen kann, um welche Art von Kunden es sich handelt – also im Menüpunkt Kunden“):
 * Art des Kunden unter Kunden → Stammdaten – Firmenkunde oder Plattform; leer = automatisch. Alle Namen sind erfunden.
 */
const at = new Date("2026-12-01T10:00:00Z");
const accounts = [
  { id: 1, provider: "wattfox", label: null, buyerName: "Sonnenkraft Partner", buyerUserId: 40, mode: "tracking", hasAccess: true, lastSyncAt: null, lastSyncNote: null },
] as ReportAccount[];
const deliveries: ReportDelivery[] = [{ accountId: 1, leadId: 1, buyerName: "Sonnenkraft Partner", categoryId: null, deliveredAt: at, result: "accepted" }];
const tx = (id: number, accountId: number, leadId: number, commission: number): ReportTransaction => ({ id, accountId, leadId, status: "confirmed", transactionAt: at, processedAt: at, paidAt: null, commission, campaignId: null, campaignName: null, partnerCategory: null, subId: null, cancelReason: null });
const base = { accounts, deliveries, transactions: [tx(1, 1, 1, 30)], from: new Date("2026-11-01T00:00:00Z"), until: new Date("2026-12-31T00:00:00Z") };
const portal = customerKindChoice({ userId: 21, kind: "plattform", company: "Dachportal Mitte GmbH", name: "Erika Muster" })!;

describe("v434 – Art des Kunden: Firmenkunde oder Plattform", () => {
  it("automatisch: Plattform ist, wer ein Partnerkonto mit Rückmeldung hat – alle anderen sind Firmenkunden", () => {
    const auto = platformIdentityOf(base);
    expect(auto.buyerUserIds).toEqual([40]); expect(auto.buyerNames).toEqual(["Sonnenkraft Partner"]);
    expect(isPlatformCustomer(auto, 40)).toBe(true); expect(isPlatformCustomer(auto, 21, "Dachportal Mitte GmbH")).toBe(false);
    expect(platformIdentityOf({ ...base, kinds: [] })).toEqual(auto); expect(platformIdentityOf({ ...base, kinds: null })).toEqual(auto);
  });

  it("„Plattform“ gewählt: der Käufer zählt bei den Plattformen – an seinem Konto und an seinen Namen, auch ohne Partnerkonto", () => {
    const identity = platformIdentityOf({ ...base, kinds: [portal] });
    expect(identity.buyerUserIds.sort()).toEqual([21, 40]); expect(identity.buyerNames).toEqual(["Sonnenkraft Partner", "Dachportal Mitte GmbH"]); // die Firma – nicht die Person
    expect(identity.accounts.map((account) => account.id)).toEqual([1]); // Konten bleiben, wie sie sind
    expect(isPlatformCustomer(identity, 21)).toBe(true); expect(isPlatformCustomer(identity, null, "dachportal  mitte gmbh")).toBe(true); // Name ohne Groß-/Kleinschreibung
    // im Kunden-Filter: in der Gruppe „Plattformen“
    // ein Firmenkunde mit demselben Ansprechpartner-Namen bleibt Firmenkunde
    const options = customerOptions({ platforms: identity, platformAccounts: identity.accounts, deliveries: [{ buyerName: "Dachportal Mitte GmbH", buyerUserId: 21 }, { buyerName: "Kesselbau Nord", buyerUserId: 12 }], buyers: [{ userId: 21, name: "Erika Muster", company: "Dachportal Mitte GmbH" }, { userId: 12, name: "Erika Muster", company: "Kesselbau Nord" }] });
    expect(options.map((option) => [option.name, option.kind])).toEqual([["Kesselbau Nord", "firma"], ["Dachportal Mitte GmbH", "plattform"], ["Sonnenkraft Partner · WattFox", "plattform"]]);
    const onlyPlatforms = customerMatcher({ firms: [], platforms: "alle" }, options, identity)!;
    expect(onlyPlatforms({ buyerName: "Dachportal Mitte GmbH", buyerUserId: 21 })).toBe(true); expect(onlyPlatforms({ buyerName: "Kesselbau Nord", buyerUserId: 12 })).toBe(false);
    // Umsatz: seine Lead-Preise zählen nicht mehr beim Umsatz aus Firmenkunden – er steht bei den Plattformen
    const money = computePlatformMoney({ ...base, kinds: [portal] });
    const split = computeRevenueSplit([{ leadId: 7, result: "angenommen", unitPrice: "45", occurredAt: at, categoryId: null, supplierId: null, buyerName: "Dachportal Mitte GmbH", buyerUserId: 21 }, { leadId: 8, result: "angenommen", unitPrice: "30", occurredAt: at, categoryId: null, supplierId: null, buyerName: "Kesselbau Nord", buyerUserId: 12 }], money);
    expect(split.companies).toBe(30); expect(split.platformDelivered).toBe(1); expect(split.platforms).toBe(30); // das Geld der Plattformen kommt weiter aus ihrer Rückmeldung
  });

  it("„Firmenkunde“ gewählt: auch ein Käufer mit Partnerkonto zählt bei den Firmenkunden – das Geld dieses Kontos nicht beim Umsatz aus Plattformen", () => {
    const firm: CustomerKindChoice = customerKindChoice({ userId: 40, kind: "firma", company: "Sonnenkraft Partner", name: "Udo Beispiel" })!;
    expect(customerKindChoice({ userId: 40, kind: null, company: "Sonnenkraft Partner", name: null })).toBeNull(); expect(customerKindChoice({ userId: 5, kind: "plattform", company: " ", name: "Nur Person" })?.names).toEqual(["Nur Person"]);
    const identity = platformIdentityOf({ ...base, kinds: [firm] });
    expect(identity).toEqual({ buyerUserIds: [], buyerNames: [], accounts: [] });
    const money = computePlatformMoney({ ...base, kinds: [firm] }); expect(money.confirmed).toBe(0); expect(money.byPlatform).toEqual([]);
    expect(computePlatformMoney(base).confirmed).toBe(30); // ohne Wahl: automatisch Plattform
    const options = customerOptions({ platforms: identity, platformAccounts: identity.accounts, deliveries: [{ buyerName: "Sonnenkraft Partner", buyerUserId: 40 }] });
    expect(options.map((option) => [option.name, option.kind])).toEqual([["Sonnenkraft Partner", "firma"]]);
    const split = computeRevenueSplit([{ leadId: 9, result: "angenommen", unitPrice: "50", occurredAt: at, categoryId: null, supplierId: null, buyerName: "Sonnenkraft Partner", buyerUserId: 40 }], money);
    expect(split.companies).toBe(50); expect(split.platforms).toBe(0);
  });

  it("gespeichert wird die Wahl je Käufer (leer = automatisch); das Dashboard liest sie mit den Plattform-Daten", () => {
    const migration = new URL("../drizzle/0138_kundenart.sql", import.meta.url);
    expect(existsSync(migration)).toBe(true); expect(readFileSync(migration, "utf8")).toContain("ALTER TABLE `memberOperationalSettings` ADD `customerKind` enum('firma','plattform');");
    expect(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8")).toContain('"tag": "0138_kundenart"');
    expect(readFileSync(new URL("../drizzle/schema.ts", import.meta.url), "utf8")).toContain('customerKind: mysqlEnum("customerKind", ["firma", "plattform"])');
    const report = readFileSync(new URL("./partner-report.ts", import.meta.url), "utf8"); expect(report).toContain("return { accounts, deliveries, transactions, kinds, outside };"); /* v481: dazu die Übergaben ohne Auslieferung */ expect(report).toContain("const kinds = kindRows.map(customerKindChoice).filter((row): row is CustomerKindChoice => row !== null);"); expect(report).toContain('eq(memberships.partnerType, "käufer"), isNotNull(memberOperationalSettings.customerKind)');
    const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
    expect(routers).toContain('customerKind: z.enum(["firma", "plattform"]).nullable().optional()'); expect(routers).toContain("forgetCustomerContext(tenant.id); /* v434: das Dashboard zeigt die neue Art sofort */");
    const admin = readFileSync(new URL("./member-admin.ts", import.meta.url), "utf8"); expect(admin).toContain('if (membership.partnerType !== "käufer") delete input.customerKind;');
  });

  it("Hilfe: die Frage des Nutzers führt zur Erklärung", () => {
    for (const question of ["Wie stelle ich ein, um welche Art von Kunden es sich handelt?", "Der Kunde steht bei den Firmenkunden, ist aber eine Plattform", "Wo kann ich einen Kunden als Plattform einstellen?"]) {
      const answer = helpAnswer(question); expect(answer, question).toContain("Art des Kunden (seit Version 434)"); expect(answer, question).toContain("Kunden → Kunde öffnen → Stammdaten");
    }
  });
});
