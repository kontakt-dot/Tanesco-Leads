import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { buyerIdentity, deliveriesToBuyer, deliveryToBuyer, leadOfBuyer, leadOfSupplier, sourceOptions, supplierInput, supplierPick, type BuyerDelivery } from "../shared/lead-list-filter";

/**
 * Version 469 (09.12.) – dazu zwei Meldungen vom Nachmittag:
 *  1. „Wenn ich bei Leads nach Kunden oder Lieferanten filter, geht das nicht – korrigier das.“
 *     Grund: „Käufer“ fand nur von Hand zugeordnete Leads (nicht die über eine Auslieferung gelieferten – obwohl die Spalte „Käufer“ sie zeigt),
 *     „Lieferant“ nur Leads mit Lieferanten-Profil (nicht die, bei denen nur der Name am Lead steht).
 *  2. „Bau die Suche doch wieder unter den Smileys ein.“ (Gespräche – von v466 bis v468 stand sie rechts neben der Filterzeile)
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");
const at = (hour: number, minute = 0) => new Date(Date.UTC(2026, 11, 9, hour, minute));
const delivery = (leadId: number, buyerName: string, result: string, hour: number, buyerUserId: number | null = null): BuyerDelivery => ({ leadId, buyerName, buyerUserId, result, occurredAt: at(hour) });

describe("Version 469 – Leads: Filter „Käufer“", () => {
  const nord = buyerIdentity(11, ["Nordhaus GmbH", "Kira Kauf"]); const sued = buyerIdentity(12, ["Südblick AG"]);

  it("ein Käufer ist an seinem Konto und an seinen Namen zu erkennen – Schreibweise egal; das Dashboard kennt weitere Namen und Konten", () => {
    expect(nord).toEqual({ userIds: [11], names: ["nordhaus gmbh", "kira kauf"] });
    expect(buyerIdentity(11, ["Nordhaus GmbH", null, undefined, "  nordhaus   gmbh "], { userIds: [11, 14], aliases: ["nordhaus", "Nordhaus GmbH"] })).toEqual({ userIds: [11, 14], names: ["nordhaus gmbh", "nordhaus"] });
    expect(deliveryToBuyer({ buyerName: " NORDHAUS  GmbH ", buyerUserId: null }, nord)).toBe(true); expect(deliveryToBuyer({ buyerName: "Anderer Name", buyerUserId: 11 }, nord)).toBe(true); // Konto der Station bzw. Auslieferung
    expect(deliveryToBuyer({ buyerName: "Südblick AG", buyerUserId: 12 }, nord)).toBe(false); expect(deliveryToBuyer({ buyerName: null, buyerUserId: null }, nord)).toBe(false); expect(deliveryToBuyer({ buyerName: "", buyerUserId: 0 }, buyerIdentity(11, []))).toBe(false);
  });

  it("zählt, wer den Lead bekommen hat – angeboten, angenommen, auch später reklamiert", () => {
    const picked = deliveriesToBuyer([delivery(1, "Nordhaus GmbH", "angenommen", 9), delivery(2, "Nordhaus GmbH", "angeboten", 9), delivery(3, "Nordhaus GmbH", "reklamiert", 9), delivery(4, "Südblick AG", "angenommen", 9)], nord);
    expect(Array.from(picked.keys()).sort()).toEqual([1, 2, 3]); expect(deliveriesToBuyer([delivery(4, "Südblick AG", "angenommen", 9)], nord).size).toBe(0);
  });

  it("abgelehnt zählt nur, wenn danach kein anderer den Lead bekommen hat – sonst gehört der Lead zu dem anderen", () => {
    const rows = [
      delivery(1, "Nordhaus GmbH", "abgelehnt", 9), // nur abgelehnt: steht bei Nordhaus (PrePing abgelehnt bzw. Dublette)
      delivery(2, "Nordhaus GmbH", "abgelehnt", 9), delivery(2, "Südblick AG", "angenommen", 10), // abgelehnt, dann nahm ihn Südblick: gehört zu Südblick
      delivery(3, "Nordhaus GmbH", "angenommen", 9), delivery(3, "Südblick AG", "angenommen", 10), // beide haben ihn bekommen: steht bei beiden
      delivery(4, "Nordhaus GmbH", "abgelehnt", 9), delivery(4, "Südblick AG", "abgelehnt", 10), // beide lehnten ab: steht beim letzten
      delivery(5, "Südblick AG", "abgelehnt", 9), delivery(5, "Nordhaus GmbH", "angenommen", 10), delivery(5, "Nordhaus GmbH", "abgelehnt", 8),
    ];
    const forNord = deliveriesToBuyer(rows, nord); const forSued = deliveriesToBuyer(rows, sued);
    expect(Array.from(forNord.keys()).sort()).toEqual([1, 3, 5]); expect(Array.from(forSued.keys()).sort()).toEqual([2, 3, 4]);
    // die Zeile zeigt die Lieferung an diesen Käufer: die neueste, die ankam – sonst seine Absage
    expect(forNord.get(3)).toMatchObject({ buyerName: "Nordhaus GmbH", result: "angenommen", occurredAt: at(9) }); expect(forSued.get(3)).toMatchObject({ buyerName: "Südblick AG", occurredAt: at(10) });
    expect(forNord.get(1)).toMatchObject({ result: "abgelehnt" }); expect(forNord.get(5)).toMatchObject({ result: "angenommen", occurredAt: at(10) }); expect(forSued.get(4)).toMatchObject({ result: "abgelehnt", occurredAt: at(10) });
  });

  it("übersprungene Versuche zählen nicht – weder als Lieferung noch als „danach ging er an einen anderen“", () => {
    expect(deliveriesToBuyer([delivery(1, "Nordhaus GmbH", "übersprungen", 9)], nord).size).toBe(0);
    const rows = [delivery(2, "Nordhaus GmbH", "abgelehnt", 9), delivery(2, "Südblick AG", "übersprungen", 10)];
    expect(deliveriesToBuyer(rows, nord).get(2)).toMatchObject({ result: "abgelehnt" }); expect(deliveriesToBuyer(rows, sued).size).toBe(0);
  });

  it("der Zeitpunkt darf (wie in der Vorschau nach dem Neuladen) als Text vorliegen; die Reihenfolge der Zeilen ist egal", () => {
    const text = [{ leadId: 7, buyerName: "Südblick AG", buyerUserId: null, result: "angenommen", occurredAt: "2026-12-09T10:00:00.000Z" as unknown as Date }, { leadId: 7, buyerName: "Nordhaus GmbH", buyerUserId: null, result: "abgelehnt", occurredAt: "2026-12-09T09:00:00.000Z" as unknown as Date }];
    expect(deliveriesToBuyer(text, nord).size).toBe(0); expect(deliveriesToBuyer([...text].reverse(), sued).has(7)).toBe(true);
  });

  it("dazu die von Hand zugeordneten Leads – wie bisher", () => {
    const none = new Map<number, unknown>();
    expect(leadOfBuyer({ id: 1, assignedUserId: 11 }, nord, none)).toBe(true); expect(leadOfBuyer({ id: 1, assignedUserId: 12 }, nord, none)).toBe(false); expect(leadOfBuyer({ id: 1, assignedUserId: null }, nord, none)).toBe(false);
    expect(leadOfBuyer({ id: 1, assignedUserId: null }, nord, new Map([[1, {}]]))).toBe(true); expect(leadOfBuyer({ id: 2 }, nord, new Map([[1, {}]]))).toBe(false);
  });
});

describe("Version 469 – Leads: Filter „Lieferant“", () => {
  it("ein Profil zählt mit seiner Nummer – und mit seinem Namen bei Leads ohne Profil (so zeigt sie die Spalte „Lieferant“)", () => {
    const pick = supplierPick({ profileId: 5, profileName: " Signal Ads " })!; expect(pick).toEqual({ id: 5, nameKey: "signal ads" });
    expect(leadOfSupplier({ supplierId: 5, supplierName: "egal" }, pick)).toBe(true); expect(leadOfSupplier({ supplierId: null, supplierName: "signal ADS" }, pick)).toBe(true);
    expect(leadOfSupplier({ supplierId: 6, supplierName: "Signal Ads" }, pick)).toBe(false); // ein anderes Profil mit gleichem Namen bleibt ein anderes Profil
    expect(leadOfSupplier({ supplierId: null, supplierName: "Flux Ads" }, pick)).toBe(false); expect(leadOfSupplier({ supplierId: null, supplierName: null }, pick)).toBe(false);
    expect(supplierPick({ profileId: 5 })).toEqual({ id: 5, nameKey: null }); expect(leadOfSupplier({ supplierId: null, supplierName: "" }, supplierPick({ profileId: 5, profileName: "" })!)).toBe(false); // Profil ohne Namen: nur die Nummer
  });

  it("eine Quelle ohne Profil zählt mit dem Namen am Lead – „“ heißt ohne Lieferant; ohne Wahl kein Filter", () => {
    const door = supplierPick({ source: "Haustür: Team Nord" })!; expect(door).toEqual({ id: null, nameKey: "haustür: team nord" });
    expect(leadOfSupplier({ supplierId: null, supplierName: " haustür: Team Nord" }, door)).toBe(true); expect(leadOfSupplier({ supplierId: 5, supplierName: "Haustür: Team Nord" }, door)).toBe(false);
    const none = supplierPick({ source: "" })!; expect(leadOfSupplier({ supplierId: null, supplierName: null }, none)).toBe(true); expect(leadOfSupplier({ supplierId: null, supplierName: "  " }, none)).toBe(true); expect(leadOfSupplier({ supplierId: null, supplierName: "Flux Ads" }, none)).toBe(false);
    expect(supplierPick({})).toBeNull(); expect(supplierPick({ profileId: null, source: undefined })).toBeNull();
  });

  it("die Auswahl: Profile behalten ihre Nummer; Quellen ohne Profil stehen darunter – außer sie heißen wie ein Profil (die zählen dort mit)", () => {
    const profiles = [{ name: "Signal Ads" }, { name: "Flux Ads" }];
    const choices = [{ key: "id:5", kind: "profil", name: "Signal Ads" }, { key: "name:signal ads", kind: "quelle", name: "Signal Ads" }, { key: "name:haustür: team nord", kind: "quelle", name: "Haustür: Team Nord" }, { key: "name:", kind: "quelle", name: "Ohne Lieferant" }];
    expect(sourceOptions(profiles, choices)).toEqual([{ value: "name:haustür: team nord", name: "Haustür: Team Nord" }, { value: "name:", name: "Ohne Lieferant" }]); expect(sourceOptions(profiles, [])).toEqual([]);
    expect(supplierInput("5")).toEqual({ supplierId: 5 }); expect(supplierInput("name:haustür: team nord")).toEqual({ supplierSource: "haustür: team nord" }); expect(supplierInput("name:")).toEqual({ supplierSource: "" });
    expect(supplierInput("")).toEqual({}); expect(supplierInput("0")).toEqual({}); expect(supplierInput("abc")).toEqual({});
  });
});

describe("Version 469 – Server, Vorschau und Oberfläche rechnen damit", () => {
  it("Server: „Käufer“ nicht mehr nur über die Zuordnung, „Lieferant“ mit dem Namen am Lead", () => {
    const routers = read("./routers.ts"); const list = routers.slice(routers.indexOf("    listLeadsPaged: leadopsProcedure"), routers.indexOf("    importLead: leadopsProcedure"));
    expect(list).toContain("if (input.buyerId && partnerScopeOf(tenant)) conditions.push(eq(leads.assignedUserId, input.buyerId));"); expect(list).not.toContain("if (input.buyerId) conditions.push(eq(leads.assignedUserId, input.buyerId));");
    expect(list).toContain("const bySupplier = await leadSupplierCondition(db, tenant.id, input); if (bySupplier) conditions.push(bySupplier);"); expect(list).not.toContain("conditions.push(eq(leads.supplierId, input.supplierId))");
    expect(list).toContain("supplierSource: z.string().trim().max(200).optional()");
    expect(list).toContain("const identity = buyerIdentity(input.buyerId, [account?.company, account?.name, account ? memberLabel(account) : null], known);");
    expect(list).toContain("ofBuyer = matching.filter((lead) => leadOfBuyer(lead, identity, buyerDelivery!));"); expect(list).toContain("let ofCampaign = ofBuyer;"); expect(list).toContain("const inFilters = ofCampaign.filter((lead) => {"); // v470: danach noch der Filter „Kampagne“
    expect(list).toContain("buyerName: buyerDelivery?.has(lead.id) ? delivery?.buyerName ?? null : lead.assignedUserId ?");
    expect(list).toContain("stopBuyerUserId: deliveryStops.buyerUserId, orderBuyerUserId: orderOperationalConfigs.buyerUserId }).from(leadDeliveries).leftJoin(deliveryStops, eq(deliveryStops.id, leadDeliveries.stopId)).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, leadDeliveries.orderId))");
    expect(routers).toContain("return key ? or(eq(leads.supplierId, input.supplierId), and(isNull(leads.supplierId), sql`${nameAtLead} = ${key}`))! : eq(leads.supplierId, input.supplierId);");
    expect(routers).toContain("if (input.supplierSource !== undefined) return and(isNull(leads.supplierId), sql`${nameAtLead} = ${supplierNameKey(input.supplierSource)}`)!;");
  });

  it("Vorschau: dieselben Regeln; Oberfläche: Quellen ohne Profil in der Auswahl „Lieferant“", () => {
    const demo = read("../client/src/demo/backend.ts");
    expect(demo).toContain("(!bySupplier || leadOfSupplier({ supplierId: (lead.supplierId as number | null | undefined) ?? null, supplierName: (lead.supplierName as string | null | undefined) ?? null }, bySupplier))");
    expect(demo).toContain("ofBuyer = matching.filter((lead) => leadOfBuyer({ id: lead.id as number, assignedUserId: (lead.assignedUserId as number | null | undefined) ?? null }, identity, buyerDelivery!));"); expect(demo).not.toContain("(!input.buyerId || lead.assignedUserId === input.buyerId)");
    const leadsPage = read("../client/src/components/LiveLeads.tsx");
    expect(leadsPage).toContain("buyerId: Number(filters.buyerId) || undefined, ...supplierInput(filters.supplierId)");
    expect(leadsPage).toContain("{sourceChoices.length > 0 && <optgroup label=\"Ohne Lieferanten-Profil\">{sourceChoices.map((source) => <option key={source.value} value={source.value}>{source.name}</option>)}</optgroup>}");
    expect(leadsPage).toContain("trpc.leadops.dashboardSuppliers.useQuery(undefined, { retry: false, enabled: !readOnly })"); // die Qualitätskontrolle darf diese Liste nicht abfragen – sie behält die Profile
  });

  it("Gespräche: die Suche steht wieder unter den Smileys – nicht mehr rechts neben der Filterzeile", () => {
    const list = read("../client/src/components/CallQaWorkspace.tsx"); const bar = read("../client/src/components/PeriodCategoryBar.tsx"); const css = read("../client/src/bausteine.css");
    const tools = list.slice(list.indexOf('<div className="gq-tools-row">'), list.indexOf("<CallRecheckNotice"));
    expect(tools).toContain('<div className="gq-tools-search" role="search"><CallSearchBox key={searchKey} initial={searchTerm} onTerm={onSearchTerm} /></div>');
    expect(tools.indexOf("gq-tools-search")).toBeLessThan(tools.indexOf('className="gq-sum"')); expect(list.indexOf('<div className="gq-tally-row">')).toBeLessThan(list.indexOf('<div className="gq-tools-row">'));
    expect((list.match(/<CallSearchBox /g) ?? []).length).toBe(1); expect(list).not.toContain("gq-bar-search"); expect(list).toContain("labels={CALL_BAR_LABELS}>");
    expect(bar).not.toContain("has-after"); expect(bar).not.toContain("after?: ReactNode"); expect(bar).toContain("return wrap ? <div className={`fx-scope db db-bar-host${hostClass ? ` ${hostClass}` : \"\"}`}>{bar}</div> : bar;");
    expect(css).not.toContain(".gq-bar-search"); expect(css).not.toContain(".db-bar-host.has-after"); expect(css).not.toContain("@media (max-width:1599px){.gq-bar-host");
    expect(css).toContain(".cq-list-panel .gq-tools-search{display:flex;flex:1 1 300px;min-width:220px;max-width:440px}");
  });

  it("die Hilfe erklärt die Filter", () => {
    expect(helpAnswer("Wieso geht der Filter nach Kunden bei den Leads nicht?")).toContain("„Käufer“ zeigt alle Leads, die der Kunde bekommen hat");
    expect(helpAnswer("Bei Leads nach Lieferanten filtern zeigt nichts")).toContain("mit Profil und auch die, bei denen nur sein Name am Lead steht");
    // die Themen des Dashboards bleiben erreichbar
    expect(helpAnswer("Wie filtere ich im Dashboard nur einen Kunden?")).toContain("Kunden-Filter im Dashboard"); expect(helpAnswer("Gibt es im Dashboard einen Lieferanten-Filter?")).toContain("Lieferanten-Filter im Dashboard");
  });
});
