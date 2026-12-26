import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { customerMatcher, customerOptions, customerPicked, customerScopeLabel, customerSides, isAllCustomers, matchesAny, normalizeCustomerScope, toggleCustomer, type CustomerScope } from "../shared/customer-scope";
import { computePlatformMoney, platformIdentityOf, type ReportAccount, type ReportDelivery, type ReportTransaction } from "../shared/partner-report";
import { computeRevenueSplit } from "./statistics";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * v432 (Wunsch: „ich will hier noch einen Filter haben, sodass man Firmenkunden und Plattformen auswählen kann und auch einen Firmenkunden oder
 * mehrere Kunden oder mehrere Plattformen und halt nur einen“): Kunden-Filter im Dashboard. Alle Namen sind erfunden.
 */
const platforms = { buyerUserIds: [50], buyerNames: ["Portalis GmbH"] };
const sources = {
  platforms,
  platformAccounts: [{ buyerUserId: 50, buyerName: "Portalis GmbH", providerName: "Aroundhome" }, { buyerUserId: null, buyerName: "Ostwind Partner", providerName: "WattFox" }],
  deliveries: [
    { buyerName: "Birkenhof Solar", buyerUserId: 11 }, { buyerName: "Birkenhof Solar", buyerUserId: 11 },
    { buyerName: "Jana Weber", buyerUserId: 11 }, // ältere Auslieferung mit dem Namen der Person – derselbe Kunde
    { buyerName: "Kesselbau Nord", buyerUserId: null }, // Kunde ohne Konto (von Hand)
    { buyerName: "Portalis GmbH", buyerUserId: 50 },
  ],
  orders: [{ buyerName: "Birkenhof Solar GmbH", buyerUserId: 11 }],
  buyers: [{ userId: 11, name: "Jana Weber", company: "Birkenhof Solar" }, { userId: 12, name: "Tom Ruhe", company: "Altbau Ruhe", active: true }, { userId: 13, name: "Ex Kunde", company: "Stillgelegt KG", active: false }, { userId: 50, name: "Portalis GmbH" }],
};

describe("v432 – Kunden: Firmenkunden und Plattformen", () => {
  const options = customerOptions(sources);
  const byName = (name: string) => options.find((option) => option.name === name || option.name.startsWith(`${name} · `))!;

  it("Firmenkunden zuerst, dann Plattformen – ein Kunde je Konto bzw. Name, ausgeschaltete Käufer ohne Auslieferung nicht", () => {
    expect(options.map((option) => `${option.kind}:${option.name}`)).toEqual(["firma:Altbau Ruhe", "firma:Birkenhof Solar", "firma:Kesselbau Nord", "plattform:Ostwind Partner · WattFox", "plattform:Portalis GmbH · Aroundhome"]); // die Plattform heißt wie ihr Käufer, der Anbieter steht dabei
    // Name der Person, der Firma laut Bestellung und des Kontos: alles derselbe Kunde
    expect(byName("Birkenhof Solar").aliases).toEqual(expect.arrayContaining(["birkenhof solar", "jana weber", "birkenhof solar gmbh"]));
    expect(byName("Birkenhof Solar").userIds).toEqual([11]);
    expect(byName("Portalis GmbH").userIds).toEqual([50]); expect(byName("Portalis GmbH").kind).toBe("plattform");
    expect(options.some((option) => option.name.includes("Stillgelegt"))).toBe(false);
  });

  it("ohne Wahl wird nichts gefiltert; „Alle Firmenkunden“ nimmt auch unbekannte Firmen, aber keine Plattform", () => {
    expect(customerMatcher(null, options, platforms)).toBeNull();
    expect(customerMatcher({ firms: "alle", platforms: "alle" }, options, platforms)).toBeNull();
    expect(customerMatcher({ firms: [], platforms: [] }, options, platforms)).toBeNull();
    const firms = customerMatcher({ firms: "alle", platforms: [] }, options, platforms)!;
    expect(firms({ buyerName: "Birkenhof Solar" })).toBe(true); expect(firms({ buyerName: "Ganz Neu GmbH" })).toBe(true);
    expect(firms({ buyerName: "Portalis GmbH", buyerUserId: 50 })).toBe(false); expect(firms({ buyerName: null, buyerUserId: 50 })).toBe(false);
    const all = customerMatcher({ firms: [], platforms: "alle" }, options, platforms)!;
    expect(all({ buyerName: "Portalis GmbH" })).toBe(true); expect(all({ buyerName: "Birkenhof Solar" })).toBe(false);
  });

  it("ein einzelner Kunde: über seinen Namen, den Namen der Person oder sein Konto – andere nicht", () => {
    const one = customerMatcher({ firms: ["birkenhof solar"], platforms: [] }, options, platforms)!;
    expect(one({ buyerName: "Birkenhof Solar" })).toBe(true); expect(one({ buyerName: "  birkenhof   SOLAR " })).toBe(true);
    expect(one({ buyerName: "Jana Weber" })).toBe(true); expect(one({ buyerName: null, buyerUserId: 11 })).toBe(true);
    expect(one({ buyerName: "Kesselbau Nord" })).toBe(false); expect(one({ buyerName: "Portalis GmbH" })).toBe(false);
    // Der Name zählt vor dem Konto (wie beim Umsatz): eine Auslieferung an „Kesselbau Nord“ bleibt Kesselbau, auch mit fremdem Konto
    expect(one({ buyerName: "Kesselbau Nord", buyerUserId: 11 })).toBe(false);
    const mixed = customerMatcher({ firms: ["kesselbau nord"], platforms: ["portalis gmbh"] }, options, platforms)!;
    expect(mixed({ buyerName: "Kesselbau Nord" })).toBe(true); expect(mixed({ buyerName: "Portalis GmbH" })).toBe(true); expect(mixed({ buyerName: "Birkenhof Solar" })).toBe(false);
    expect(matchesAny(mixed, null, "Unbekannt", "Kesselbau Nord")).toBe(true); expect(matchesAny(mixed, null, "Unbekannt")).toBe(false);
  });

  it("Wahl aufräumen: unbekannte Kunden fallen weg, alle einzeln gewählt = „alle“, nichts = alle Kunden", () => {
    expect(normalizeCustomerScope({ firms: ["birkenhof solar", "gibts nicht"], platforms: [] }, options)).toEqual({ firms: ["birkenhof solar"], platforms: [] });
    expect(normalizeCustomerScope({ firms: ["altbau ruhe", "birkenhof solar", "kesselbau nord"], platforms: [] }, options)).toEqual({ firms: "alle", platforms: [] });
    expect(normalizeCustomerScope({ firms: ["gibts nicht"], platforms: [] }, options)).toBeNull();
    expect(normalizeCustomerScope(null, options)).toBeNull();
    expect(isAllCustomers({ firms: "alle", platforms: "alle" })).toBe(true);
  });

  it("Anhaken wie bei den Kategorien: einer, eine ganze Seite, einen aus der Seite abwählen, zurück zu allen", () => {
    let scope: CustomerScope | null = toggleCustomer(null, options, { kind: "plattform", key: "portalis gmbh" });
    expect(scope).toEqual({ firms: [], platforms: ["portalis gmbh"] });
    scope = toggleCustomer(scope, options, { kind: "firma", key: "alle" }); expect(scope).toEqual({ firms: "alle", platforms: ["portalis gmbh"] });
    expect(customerPicked(scope, "firma", "alle")).toBe(true); expect(customerPicked(scope, "firma", "kesselbau nord")).toBe(true); expect(customerPicked(scope, "plattform", "alle")).toBe("teils");
    scope = toggleCustomer(scope, options, { kind: "firma", key: "kesselbau nord" }); expect(scope).toEqual({ firms: ["altbau ruhe", "birkenhof solar"], platforms: ["portalis gmbh"] });
    scope = toggleCustomer(scope, options, { kind: "firma", key: "kesselbau nord" }); expect(scope).toEqual({ firms: "alle", platforms: ["portalis gmbh"] });
    scope = toggleCustomer(scope, options, { kind: "plattform", key: "ostwind partner" });
    expect(scope).toBeNull(); // jetzt sind beide Seiten ganz gewählt = alle Kunden
    expect(customerPicked(null, "firma", "birkenhof solar")).toBe(false);
  });

  it("in Worten: Alle Kunden, Alle Firmenkunden, ein Name, zwei Namen, Seite plus Kunde, viele", () => {
    const label = (scope: CustomerScope | null) => customerScopeLabel(scope, options);
    expect(label(null)).toBe("Alle Kunden");
    expect(label({ firms: "alle", platforms: [] })).toBe("Alle Firmenkunden");
    expect(label({ firms: [], platforms: "alle" })).toBe("Alle Plattformen");
    expect(label({ firms: [], platforms: ["portalis gmbh"] })).toBe("Portalis GmbH · Aroundhome");
    expect(label({ firms: ["birkenhof solar"], platforms: ["portalis gmbh"] })).toBe("Birkenhof Solar, Portalis GmbH · Aroundhome");
    expect(label({ firms: "alle", platforms: ["ostwind partner"] })).toBe("Alle Firmenkunden + Ostwind Partner · WattFox");
    expect(label({ firms: ["altbau ruhe", "birkenhof solar"], platforms: "alle" })).toBe("Alle Plattformen + 2 Firmenkunden");
    expect(label({ firms: ["altbau ruhe", "birkenhof solar", "kesselbau nord"], platforms: ["portalis gmbh"] })).toBe("4 Kunden");
    expect(customerSides({ firms: [], platforms: ["portalis gmbh"] })).toEqual({ firms: false, platforms: true });
    expect(customerSides(null)).toEqual({ firms: true, platforms: true });
  });

  it("Geld der Plattformen: nur die gewählten Konten – erkannt werden weiter alle Plattformen", () => {
    const accounts: ReportAccount[] = [
      { id: 1, provider: "aroundhome", label: null, buyerName: "Portalis GmbH", buyerUserId: 50, mode: "import", hasAccess: true, lastSyncAt: null, lastSyncNote: null },
      { id: 2, provider: "wattfox", label: null, buyerName: "Ostwind Partner", buyerUserId: null, mode: "tracking", hasAccess: true, lastSyncAt: null, lastSyncNote: null },
    ] as ReportAccount[];
    const at = new Date("2026-12-01T10:00:00Z");
    const deliveries: ReportDelivery[] = [{ accountId: 1, leadId: 1, buyerName: "Portalis GmbH", categoryId: null, deliveredAt: at, result: "accepted" }, { accountId: 2, leadId: 2, buyerName: "Ostwind Partner", categoryId: null, deliveredAt: at, result: "accepted" }];
    const tx = (id: number, accountId: number, leadId: number, commission: number): ReportTransaction => ({ id, accountId, leadId, status: "confirmed", transactionAt: at, processedAt: at, paidAt: null, commission, campaignId: null, campaignName: null, partnerCategory: null, subId: null, cancelReason: null });
    const base = { accounts, deliveries, transactions: [tx(1, 1, 1, 40), tx(2, 2, 2, 25)], from: new Date("2026-11-01T00:00:00Z"), until: new Date("2026-12-31T00:00:00Z") };
    const all = computePlatformMoney(base); const one = computePlatformMoney({ ...base, onlyAccountIds: [2] }); const none = computePlatformMoney({ ...base, onlyAccountIds: [] });
    expect(all.confirmed).toBe(65); expect(one.confirmed).toBe(25); expect(none.confirmed).toBe(0);
    expect(one.byPlatform.map((row) => row.name)).toEqual(["WattFox"]);
    expect(one.buyerUserIds).toEqual(all.buyerUserIds); expect(one.buyerNames).toEqual(all.buyerNames); // Plattformen bleiben Plattformen
    expect(platformIdentityOf(base).accounts).toEqual([{ id: 1, buyerUserId: 50, buyerName: "Portalis GmbH", providerName: "Aroundhome" }, { id: 2, buyerUserId: null, buyerName: "Ostwind Partner", providerName: "WattFox" }]);
    // Umsatz: Lieferungen an eine nicht gewählte Plattform zählen nicht als Firmenkunde
    const split = computeRevenueSplit([{ leadId: 9, result: "angenommen", unitPrice: "30", occurredAt: at, categoryId: null, supplierId: null, buyerName: "Birkenhof Solar", buyerUserId: 11 }], one);
    expect(split.companies).toBe(30); expect(split.platforms).toBe(25); expect(split.total).toBe(55);
  });
});

describe("v432 – jede Zahl des Dashboards folgt dem Kunden-Filter", () => {
  const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
  const dashboard = readFileSync(new URL("../client/src/components/LiveDashboard.tsx", import.meta.url), "utf8");
  it("alle Abfragen des Dashboards nehmen die Kunden entgegen", () => {
    for (const name of ["dashboard", "statistics", "revenueSplit", "companyReport", "hourlyDeliverySeries", "orderDeliveryStatistics", "orderDistributionLeads", "partnerReport"]) {
      const start = routers.indexOf(`    ${name}: leadopsProcedure.input(`); expect(start, name).toBeGreaterThan(0);
      expect(routers.slice(start, routers.indexOf(".query(", start)), name).toContain("customers: customerScopeInput");
    }
    // v445: die Karte (und die Leads eines Gebiets) nehmen ihre Filter aus „geoInput“
    expect(routers).toContain("deliveryGeo: leadopsProcedure.input(geoInput)"); expect(routers.slice(routers.indexOf("const geoInput = z.object({"), routers.indexOf("const geoInput = z.object({") + 600)).toContain("customers: customerScopeInput");
    expect(routers).toContain("dashboardCustomers: leadopsProcedure.query(");
    // Frage vom 03.12. (während v432): „wieso bleiben die auf freigegeben – liegt es daran, dass ich kein Startdatum bei der Auslieferung habe?“
    for (const question of ["wieso bleiben die auf freigegeben liegt es daran dass ich kein startdatum bei der ausleiferungg habe?", "Warum liegen die Leads auf Freigegeben?"]) { const answer = helpAnswer(question); expect(answer, question).toContain("„Sofort ausliefern“"); expect(answer, question).toContain("Ein fehlendes Startdatum der Auslieferung ist kein Grund"); }
    for (const question of ["Wie filtere ich im Dashboard nur Firmenkunden?", "ich will einen Filter haben, sodass man Firmenkunden und Plattformen auswählen kann", "Ich will nur Aroundhome sehen – wie filtern?"]) expect(helpAnswer(question), question).toContain("Kunden-Filter im Dashboard (seit Version 432)");
    expect(routers).toContain("if (!db || partnerScopeOf(tenant)) return { customers: [] as Array<{ key: string; kind: CustomerKind; name: string }> };"); // Partner sehen keine anderen Kunden
    expect(routers.match(/byCustomers\(fromSupplier \? deliveryRows\.filter\(fromSupplier\) : deliveryRows, customers\.match, \{ orderRows: true \}\)/g)).toHaveLength(6); // Auslieferungsverteilung: Käufer der Zeile (v445: vorher die Lieferanten); v476: der Stundenverlauf zählt genauso; v503: der Lead-Verlauf auch; v561: die validierten Leads einer Zeile auch; v563: der Lieferbericht auch
  });
  it("das Dashboard reicht die Wahl an jede Kachel, Tabelle, Karte und die Reiter weiter", () => {
    // v445: dahinter kommen jeweils noch die Lieferanten („suppliers“) – siehe v445-lieferanten-filter.test.ts
    for (const piece of ["trpc.leadops.dashboard.useQuery(range.valid ? { from: range.from, until: range.until, categoryIds: scopeIds, customers: customerInput", "const input = useMemo(() => ({ from: range.from, until: range.until, categoryIds: scopeIds, customers: customerInput", "trpc.leadops.deliverySeries.useQuery({ from: range.from, until: range.until, unit: SPARK_UNIT[period] ?? \"auto\", categoryIds: scopeIds, customers: customerInput", "<LeadTimeline rangeFrom={range.from} rangeUntil={range.until} period={period} valid={range.valid} categoryIds={scopeIds} customers={customerInput}", "trpc.leadops.orderDeliveryStatistics.useQuery({ from: range.from, until: range.until, categoryIds: scopeIds, customers: customerInput", "<LeadMap from={range.from} until={range.until} categoryIds={scopeIds} customers={customerInput}", "<CompanyCustomers range={range} categoryIds={scopeIds} customers={firmScope}", "<OrderLeadsDialog pick={pick} range={range} categoryIds={scopeIds} customers={customerInput}", "categoryIds: scopeIds ?? null, customers: platformScope", "setCustomerPick(null)"]) expect(dashboard, piece).toContain(piece); // seit v436: die Reiter „Firmenkunden“ und „Plattformen“ mit eigener Wahl
  });
});
