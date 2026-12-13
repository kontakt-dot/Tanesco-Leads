import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NO_SUPPLIER, normalizeSupplierPick, onlyLeads, parseSupplierPick, supplierChoices, supplierKeyOf, supplierMatcher, supplierPickLabel } from "../shared/supplier-scope";
import { computePlatformMoney, type ReportAccount, type ReportDelivery, type ReportTransaction } from "../shared/partner-report";
import { computeGeoFlows, GEO_LEADS_MAX, type GeoFlowEvent } from "../shared/plz-regions";
import { orderRoutes, passOnSentence, stopAreaText, stopPassOn } from "../shared/order-route";
import { orderAreaText } from "../shared/order-chain";
import { qualityMay } from "../shared/quality-role";
import { agentMay } from "../shared/agent-role";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * v445 – drei Wünsche vom 06.12. (alle Namen erfunden):
 *  • „Bau hier noch einen Lieferanten-Filter ein“ (Dashboard: Zeitraum, Sparten, Kunden – und jetzt Lieferanten)
 *  • „Ich will hier noch die Namen der Leads sehen“ (Lead-Karte, Feld eines PLZ-Gebiets)
 *  • „Schreib hier dazu, welche Bedingung weitergegeben wird, als z. B. Dublette“ (Zeile „Lieferkette“ der Auslieferungen)
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("v445 – Lieferanten-Filter: Schlüssel, Wahl und Prüfer", () => {
  it("ein Lieferant ist ein Profil (Nummer) oder – ohne Profil – die Quelle am Lead (Name, ohne Groß-/Kleinschreibung)", () => {
    expect(supplierKeyOf({ supplierId: 12, supplierName: "Leadquelle Nord" })).toBe("id:12");
    expect(supplierKeyOf({ supplierId: null, supplierName: "  OnDialer " })).toBe("name:ondialer");
    expect(supplierKeyOf({ supplierId: null, supplierName: null })).toBe("name:");
    expect(parseSupplierPick(null)).toBeNull(); expect(parseSupplierPick([])).toBeNull();
    expect(parseSupplierPick(["id:12", "id:12", "name:OnDialer", "name:", "id:abc", "quatsch"])).toEqual({ ids: [12], names: ["ondialer", ""] });
  });

  it("der Prüfer: Profil über die Nummer, ohne Profil über den Namen, „Ohne Lieferant“ = weder noch – ohne Wahl kein Filter", () => {
    expect(supplierMatcher(null)).toBeNull(); expect(supplierMatcher([])).toBeNull();
    const match = supplierMatcher(["id:12", "name:ondialer", "name:"])!;
    expect(match({ supplierId: 12, supplierName: "egal" })).toBe(true);
    expect(match({ supplierId: 13, supplierName: "OnDialer" })).toBe(false); // mit Profil zählt nur das Profil
    expect(match({ supplierId: null, supplierName: "ONDIALER" })).toBe(true);
    expect(match({ supplierId: null, supplierName: null })).toBe(true); expect(match({ supplierId: null, supplierName: "  " })).toBe(true);
    expect(match({ supplierId: null, supplierName: "Rohdaten (Callcenter)" })).toBe(false);
    expect(supplierMatcher(["id:0"])!({ supplierId: 5 })).toBe(false); // nichts Gültiges gewählt: keine Zahlen statt aller
  });

  it("die Auswahl: Profile zuerst (auch inaktive, mit Hinweis), dann die Quellen ohne Profil, „Ohne Lieferant“ zuletzt; Quellen ohne Leads fehlen", () => {
    const choices = supplierChoices({
      profiles: [{ id: 3, name: "Zentrale Leads GmbH", status: "aktiv" }, { id: 1, name: "Alpha Daten", status: "inaktiv" }],
      sources: [{ name: "OnDialer", leads: 40 }, { name: "", leads: 2 }, { name: "ondialer", leads: 1 }, { name: "Haustür: Beispiel GmbH", leads: 3 }, { name: "Alte Quelle", leads: 0 }],
    });
    expect(choices.map((row) => [row.key, row.kind, row.name, row.inactive ?? false])).toEqual([
      ["id:1", "profil", "Alpha Daten", true], ["id:3", "profil", "Zentrale Leads GmbH", false],
      ["name:haustür: beispiel gmbh", "quelle", "Haustür: Beispiel GmbH", false], ["name:ondialer", "quelle", "OnDialer", false], ["name:", "quelle", NO_SUPPLIER, false],
    ]);
  });

  it("gemerkte Wahl: Unbekanntes fällt weg, alle oder keiner = alle Lieferanten; solange die Liste lädt, bleibt die Wahl", () => {
    const choices = supplierChoices({ profiles: [{ id: 1, name: "Alpha Daten" }, { id: 2, name: "Beta Leads" }], sources: [{ name: "OnDialer", leads: 5 }] });
    expect(normalizeSupplierPick(["id:1", "id:99"], choices)).toEqual(["id:1"]);
    expect(normalizeSupplierPick(["id:99"], choices)).toBeNull(); expect(normalizeSupplierPick([], choices)).toBeNull();
    expect(normalizeSupplierPick(["id:1", "id:2", "name:ondialer"], choices)).toBeNull(); // alle gewählt = kein Filter
    expect(normalizeSupplierPick(["id:99", "kaputt"], null)).toEqual(["id:99"]);
    expect(supplierPickLabel(null, choices)).toBe("Alle Lieferanten"); expect(supplierPickLabel(["name:ondialer"], choices)).toBe("OnDialer");
    expect(supplierPickLabel(["id:1", "id:2"], choices)).toBe("Alpha Daten, Beta Leads"); expect(supplierPickLabel(["id:1", "id:2", "name:ondialer"], choices)).toBe("3 Lieferanten");
  });

  it("Plattformen: Übergaben, Rückmeldungen und Geld nur für die Leads der gewählten Lieferanten – erkannt werden weiter alle Plattformen", () => {
    const accounts = [{ id: 1, provider: "aroundhome", label: null, buyerName: "Portalis GmbH", buyerUserId: 50, mode: "import", hasAccess: true, lastSyncAt: null, lastSyncNote: null }] as ReportAccount[];
    const at = new Date("2026-12-01T10:00:00Z");
    const deliveries: ReportDelivery[] = [1, 2, 3].map((leadId) => ({ accountId: 1, leadId, buyerName: "Portalis GmbH", categoryId: null, deliveredAt: at, result: "accepted" as const }));
    const tx = (id: number, leadId: number | null, commission: number): ReportTransaction => ({ id, accountId: 1, leadId, status: "confirmed", transactionAt: at, processedAt: at, paidAt: null, commission, campaignId: null, campaignName: null, partnerCategory: null, subId: null, cancelReason: null });
    const transactions = [tx(1, 1, 40), tx(2, 2, 25), tx(3, 3, 10), tx(4, null, 5)];
    const base = { accounts, deliveries, transactions, from: new Date("2026-11-01T00:00:00Z"), until: new Date("2026-12-31T00:00:00Z") };
    const all = computePlatformMoney(base); const some = computePlatformMoney({ ...base, onlyLeadIds: new Set([1, 3]) });
    expect(all.confirmed).toBe(75); expect(some.confirmed).toBe(50); expect(some.confirmedLeads).toBe(2); // die Rückmeldung ohne Lead (5 €) zählt seit v502 nie – nur, was über uns rausging (bis v501 ohne Filter mit: 80)
    expect(some.buyerUserIds).toEqual(all.buyerUserIds); expect(some.buyerNames).toEqual(all.buyerNames);
    expect(onlyLeads(transactions, new Set([2])).map((row) => row.id)).toEqual([2]); expect(onlyLeads(transactions, null)).toHaveLength(4);
  });

  it("jede Abfrage des Dashboards nimmt die Lieferanten entgegen – am Server und in der Vorschau", () => {
    const routers = read("./routers.ts");
    for (const name of ["dashboard", "statistics", "revenueSplit", "companyReport", "hourlyDeliverySeries", "deliverySeries", "orderDeliveryStatistics", "orderDistributionLeads", "partnerReport", "partnerContacts"]) {
      const start = routers.indexOf(`    ${name}: leadopsProcedure.input(`); expect(start, name).toBeGreaterThan(0);
      expect(routers.slice(start, routers.indexOf(".query(", start)), name).toContain("suppliers: supplierScopeInput");
    }
    expect(routers).toContain("const geoInput = z.object({"); expect(routers.slice(routers.indexOf("const geoInput = z.object({"), routers.indexOf("const geoInput = z.object({") + 600)).toContain("suppliers: supplierScopeInput");
    expect(routers).toContain("deliveryGeo: leadopsProcedure.input(geoInput)"); expect(routers).toContain("deliveryGeoLeads: leadopsProcedure.input(geoInput.extend(");
    expect(routers).toContain("dashboardSuppliers: leadopsProcedure.query("); expect(routers).toContain("if (!db || partnerScopeOf(tenant)) return { suppliers: [] as SupplierChoice[] };");
    expect(routers).toContain("inArray(sql`LOWER(TRIM(COALESCE(${leads.supplierName}, '')))`, scope.names)"); // dieselbe Regel wie supplierMatcher
    const demo = read("../client/src/demo/" + "back" + "end.ts");
    for (const name of ["leadops.dashboard", "leadops.statistics", "leadops.revenueSplit", "leadops.companyReport", "leadops.hourlyDeliverySeries", "leadops.deliverySeries", "leadops.orderDeliveryStatistics", "leadops.orderDistributionLeads", "leadops.partnerReport", "leadops.partnerContacts"]) {
      const start = demo.indexOf(`"${name}": (input) =>`); expect(start, name).toBeGreaterThan(0); expect(demo.slice(start, start + 2600), name).toContain("demoSupplierLeads(input?.suppliers)");
    }
    expect(demo).toContain('"leadops.dashboardSuppliers": () =>'); expect(demo).toContain('"leadops.deliveryGeoLeads": (input) =>');
  });

  it("das Dashboard reicht die Wahl an jede Kachel, Tabelle, Karte, die Leads hinter einer Zahl und die Reiter weiter – gemerkt, mit „Zurücksetzen“", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    for (const piece of ["suppliers: supplierInput } : { customers: customerInput, suppliers: supplierInput }", "const input = useMemo(() => ({ from: range.from, until: range.until, categoryIds: scopeIds, customers: customerInput, suppliers: supplierInput })", "trpc.leadops.deliverySeries.useQuery({ from: range.from, until: range.until, unit: SPARK_UNIT[period] ?? \"auto\", categoryIds: scopeIds, customers: customerInput, suppliers: supplierInput }", "categoryIds={scopeIds} customers={customerInput} suppliers={supplierInput} ready={overview && filtersReady}", "trpc.leadops.orderDeliveryStatistics.useQuery({ from: range.from, until: range.until, categoryIds: scopeIds, customers: customerInput, suppliers: supplierInput }", "customers={customerInput} suppliers={supplierInput} onOpenLead=", "suppliers={supplierInput} onClose=", "ready={firmsReady && suppliersReady} suppliers={suppliers}", "customers: platformScope, suppliers }", "<SupplierMultiSelect suppliers={supplierChoices}", "const SUPPLIER_KEY = \"tanesco.dashboard-suppliers\";", "|| Boolean(suppliers) ||", "setSupplierPick([]);", "Zeitraum, Kategorien, Kunden, Lieferanten und „Zeitraum nach“ wie am Anfang"]) expect(dashboard, piece).toContain(piece);
    expect(read("../client/src/components/LeadTimeline.tsx")).toContain("trpc.leadops.deliverySeries.useQuery({ from: frame.from, until: frame.until, unit: frame.unit, categoryIds, customers, suppliers }"); // v503: der Lead-Verlauf
    expect(read("../client/src/components/CompanyCustomers.tsx")).toContain("suppliers: suppliers ?? undefined");
    const report = read("../client/src/components/PartnerReport.tsx"); expect(report).toContain("suppliers: filters?.suppliers ?? undefined"); expect(report).toContain("suppliers: query.suppliers ?? undefined");
    const select = read("../client/src/components/SupplierMultiSelect.tsx"); expect(select).toContain("<small>Lieferanten</small>"); expect(select).toContain("Alle Lieferanten"); expect(select).toContain("Ohne Lieferanten-Profil");
  });

  it("nur interne Zugänge: Qualitätskontrolle, Agenten und Partner kommen an die Liste und die Leads der Karte nicht heran", () => {
    for (const name of ["dashboardSuppliers", "deliveryGeoLeads"]) { expect(qualityMay(name, false), name).toBe(false); expect(agentMay(name, false), name).toBe(false); }
    const routers = read("./routers.ts"); const partner = routers.slice(routers.indexOf("const PARTNER_QUERIES = new Set(["), routers.indexOf("]);", routers.indexOf("const PARTNER_QUERIES = new Set([")));
    expect(partner).not.toContain("dashboardSuppliers"); expect(partner).not.toContain("deliveryGeoLeads");
  });
});

describe("v445 – Lead-Karte: die Namen der Leads im gewählten Gebiet", () => {
  const at = (minutes: number) => new Date(Date.UTC(2026, 11, 6, 12, minutes));
  const event = (leadId: number, postcode: string, buyerName: string, result: string, minutes: number, name: string | null = `Lead ${leadId}`): GeoFlowEvent => ({ postcode, country: "DE", result, unitPrice: 40, categoryId: 7, categoryName: "Photovoltaik", categoryColor: null, supplierName: "Quelle Nord", buyerName, occurredAt: at(minutes), leadId, leadPublicId: `PUB${leadId}`, leadName: name, city: postcode.startsWith("53") ? "Bonn" : "Köln" });
  const events = [event(1, "53111", "Käufer B", "angeboten", 1, "Nora Nordmann"), event(1, "53111", "Käufer A", "angenommen", 2, "Nora Nordmann"), event(2, "53113", "Käufer A", "angenommen", 5, "Svea Südmann"), event(3, "50667", "Käufer A", "angenommen", 3, null), event(4, "53119", "Käufer C", "abgelehnt", 9, "Absage Andreas")];

  it("die Karte zählt je Gebiet die Leads (je Lead einmal) – Namen gibt es nur für das gewählte Gebiet", () => {
    const map = computeGeoFlows(events);
    expect(map.areas.find((area) => area.plz2 === "53")).toMatchObject({ delivered: 2, offered: 1, leadCount: 2, leads: [] }); // die Absage zählt auf der Karte nicht
    expect(map.areas.find((area) => area.plz2 === "50")).toMatchObject({ leadCount: 1, leads: [] });
  });

  it("im Gebiet: neueste zuerst, je Lead einmal mit allen Käufern (nach Namen), ohne Namen die Lead-Nummer", () => {
    const area = computeGeoFlows(events, { leadsFor: "53" }).areas.find((row) => row.plz2 === "53")!;
    expect(area.leads.map((lead) => [lead.name, lead.postcode, lead.city, lead.publicId, lead.buyers, lead.accepted])).toEqual([["Svea Südmann", "53113", "Bonn", "PUB2", ["Käufer A"], true], ["Nora Nordmann", "53111", "Bonn", "PUB1", ["Käufer A", "Käufer B"], true]]);
    expect(area.leads[1].at).toEqual(at(2)); // der letzte Zeitpunkt des Leads
    expect(computeGeoFlows(events, { leadsFor: "50" }).areas.find((row) => row.plz2 === "50")!.leads[0]).toMatchObject({ name: "PUB3", categoryName: "Photovoltaik", supplierName: "Quelle Nord" });
    expect(computeGeoFlows([event(9, "53111", "Käufer A", "angeboten", 1)], { leadsFor: "53" }).areas[0].leads[0]).toMatchObject({ accepted: false });
  });

  it("höchstens die neuesten 200 Namen je Gebiet – die Zahl zählt alle", () => {
    const many = Array.from({ length: GEO_LEADS_MAX + 30 }, (_, index) => event(100 + index, "53111", "Käufer A", "angenommen", index % 50));
    const area = computeGeoFlows(many, { leadsFor: "53" }).areas[0]; expect(area.leadCount).toBe(GEO_LEADS_MAX + 30); expect(area.leads).toHaveLength(GEO_LEADS_MAX);
  });

  it("die Karte lädt die Namen erst beim Klick auf ein Gebiet; ein Klick auf einen Lead öffnet ihn", () => {
    const map = read("../client/src/components/LeadMap.tsx");
    expect(map).toContain("trpc.leadops.deliveryGeoLeads.useQuery({ from: range.from, until: range.until, categoryIds: effectiveCategories.length ? effectiveCategories : undefined, customers, suppliers, plz2: selected ?? \"--\" }, { retry: false, enabled: Boolean(selected) })");
    expect(map).toContain("{selected && <AreaLeads list={areaLeads.data}"); expect(map).toContain("onClick={() => lead.publicId && onOpenLead?.(lead.publicId)}"); expect(map).toContain("<h3>Leads in diesem Gebiet</h3>");
  });
});

describe("v445 – Lieferkette der Auslieferungen: wann ein Lead zur nächsten Station geht", () => {
  const base = { geoCountry: null, geoMode: "landesweit", geoValues: [], maxLeads: null, fieldFilters: [], excludedSupplierIds: [], excludedBuyerUserIds: [], excludeAutomationDuplicates: false, phoneFilter: "all", maxLeadAgeMinutes: null };
  const none = { forwarding: [] as string[], total: 0 };

  it("Dublette immer – sonst nur, was eingestellt ist", () => {
    expect(stopPassOn({ stop: base, api: false, reclaim: none })).toEqual([{ key: "dublette", label: "Dublette", detail: "der Kunde den Kontakt schon hat", short: "Käufer hat den Kontakt schon" }]); // v447: dazu der kurze Text
    const all = stopPassOn({ stop: { ...base, geoMode: "plz", geoValues: ["53", "54"], maxLeads: 50, fieldFilters: [{ field: "dach", op: "gleich", value: "ja" }], phoneFilter: "only_valid", maxLeadAgeMinutes: 60, excludedSupplierIds: [3] }, api: true, reclaim: { forwarding: ["Falsche Nummer", "Kein Interesse"], total: 5 } });
    expect(all.map((item) => item.label)).toEqual(["Dublette", "Gebiet", "Höchstmenge", "Filter", "Absage", "Reklamation"]);
    expect(all.find((item) => item.key === "gebiet")!.detail).toBe("das Gebiet nicht passt (PLZ 53, 54)");
    expect(all.find((item) => item.key === "hoechstmenge")!.detail).toBe("seine Höchstmenge erreicht ist (max. 50)");
    expect(all.find((item) => item.key === "filter")!.detail).toBe("ein Filter der Station nicht passt (Feld „dach“, Telefonnummer, Alter des Leads, ausgeschlossener Lieferant)");
    expect(all.find((item) => item.key === "absage")!.detail).toBe("seine Schnittstelle den Lead ablehnt");
    expect(all.find((item) => item.key === "reklamation")!.detail).toBe("er reklamiert – bei 2 von 5 Gründen (Falsche Nummer, Kein Interesse)");
    expect(stopPassOn({ stop: base, api: false, reclaim: { forwarding: ["A", "B"], total: 2 } })[1].detail).toBe("er reklamiert – bei allen 2 Gründen (A, B)");
    expect(stopPassOn({ stop: base, api: false, reclaim: { forwarding: [], total: 4 } }).map((item) => item.key)).toEqual(["dublette"]); // bei keinem Grund endet der Lead dort
  });

  it("Station 1 (die Auslieferung): ihr Gebiet und ihre Liefertage", () => {
    const station = stopPassOn({ stop: base, orderStop: true, api: false, reclaim: none, order: { area: orderAreaText({ advancedFilters: { postcodes: "Bayern, 60311" } }).text, days: "Mo–Fr" } });
    expect(station.map((item) => item.label)).toEqual(["Dublette", "Gebiet", "Liefertag"]);
    expect(station[1].detail).toBe("das Gebiet nicht passt (Bayern)"); expect(station[2].detail).toBe("kein Liefertag ist oder eine Lieferpause läuft (geliefert wird Mo–Fr)");
    expect(stopPassOn({ stop: base, orderStop: true, api: false, reclaim: none, order: { area: "Landesweit", days: "jeden Tag" } }).map((item) => item.key)).toEqual(["dublette"]);
    expect(orderAreaText(null)).toEqual({ text: "Landesweit", label: "Gebiet", limited: false });
    expect(stopAreaText({ geoCountry: "AT", geoMode: "bundesland", geoValues: ["Bayern", "Hessen"] })).toBe("nur AT · Bayern, Hessen");
    expect(passOnSentence(station)).toBe("Weiter zur nächsten Station, wenn der Kunde den Kontakt schon hat (Dublette), das Gebiet nicht passt (Bayern) (Gebiet), kein Liefertag ist oder eine Lieferpause läuft (geliefert wird Mo–Fr) (Liefertag).");
    expect(passOnSentence(station.slice(0, 1), true)).toBe("Der Lead verlässt die Kette, wenn der Kunde den Kontakt schon hat (Dublette).");
  });

  it("Kategorien mit anderen Bedingungen stehen in eigener Zeile – mit denselben zusammen", () => {
    const stop = (passOn: ReturnType<typeof stopPassOn>) => ({ buyerName: "Käufer A", buyerUserId: 5, position: 1, unitPrice: "40.00", active: true, orderStop: true, maxLeads: null, passOn });
    const plain = stopPassOn({ stop: base, api: false, reclaim: none }); const strict = stopPassOn({ stop: { ...base, maxLeads: 9 }, api: false, reclaim: none });
    const routes = orderRoutes([{ id: 1, categoryId: 10, status: "aktiv", stops: [stop(plain)] }, { id: 2, categoryId: 11, status: "aktiv", stops: [stop(plain)] }, { id: 3, categoryId: 12, status: "aktiv", stops: [stop(strict)] }], [10, 11, 12]);
    expect(routes.map((route) => route.categoryIds)).toEqual([[10, 11], [12]]); expect(routes[1].stops[0].passOn.map((item) => item.label)).toEqual(["Dublette", "Höchstmenge"]);
  });

  it("die Zeile „Lieferkette“: am Pfeil beim Drüberfahren der ganze Satz – seit v447 die Gründe einmal unter der Kette – Server und Vorschau rechnen gleich", () => {
    const overview = read("../client/src/components/OrderOverview.tsx");
    expect(overview).toContain("<PassArrow from={route.stops[index - 1]} show={route.active} />"); expect(overview).toContain("<PassArrow from={route.stops[route.stops.length - 1]} show={route.active} last />");
    expect(overview).not.toContain("weiter bei</small>"); expect(overview).toContain("<PassOnRules routes={routes}"); // v447
    expect(read("./routers.ts")).toContain("const passOn = await stopPassOnMap(db, tenant.id, chains, stops);");
    expect(read("../client/src/demo/" + "back" + "end.ts")).toContain("const passOn = demoStopPassOn();");
  });
});

describe("v445 – Hilfe", () => {
  it("findet den Lieferanten-Filter, die Namen in der Lead-Karte und die Bedingungen an der Lieferkette", () => {
    for (const question of ["Wie filtere ich im Dashboard nach Lieferanten?", "bau hier noch ein lieferanten filter ein", "Ich will nur die Leads von einem Lieferanten sehen"]) expect(helpAnswer(question), question).toContain("Lieferanten-Filter im Dashboard (seit Version 445)");
    for (const question of ["ich will hier noch die namen der leads sehen auf der karte", "Welche Leads sind in dem PLZ-Gebiet?"]) expect(helpAnswer(question), question).toContain("Leads in diesem Gebiet");
    for (const question of ["Wann geht ein Lead zur nächsten Station?", "was bedeutet weiter bei Dublette an der Lieferkette?"]) expect(helpAnswer(question), question).toContain("Unter der Kette steht einmal „Wann ein Lead weitergeht“"); // seit v447
    expect(helpAnswer("Wie filtere ich im Dashboard nur Firmenkunden?")).toContain("Kunden-Filter im Dashboard (seit Version 432)"); // der Kunden-Filter bleibt
    expect(helpAnswer("Wie filtere ich im Dashboard nach Lieferanten?")).toContain("Der Dialer hat seit Version 365 ein eigenes Profil „OnDialer“.");
  });
  it("Reiter „Ansicht“ eines Teammitglieds (z. B. Qualitätskontrolle): „dieses Teammitglied“ statt „dieser Kunde“", () => {
    expect(read("../client/src/components/MemberDetail.tsx")).toContain('active.key === "ansicht" && membership.partnerType === "intern" ? "Welche Menüpunkte dieses Teammitglied sieht"');
  });
});
