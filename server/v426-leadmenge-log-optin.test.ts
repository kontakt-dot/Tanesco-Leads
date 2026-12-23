import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildLeadAuditLog } from "./lead-audit-assembly";
import { evaluateOrderEligibility } from "./order-eligibility";
import { countTowardsQuantity, orderProgress, quantityMode, quantityReached, quantityResume, quantityText, quantityWindow, readQuantityPeriod } from "../shared/order-quantity";
import { describeOrderStation } from "../shared/order-chain";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 426 (02.12.):
 *  1. „Bau hier wöchentliche, monatliche und einmalige Mengen ein – und wieder unbegrenzt“: Leadmenge einer Bestellung je Woche, je Monat, einmalig oder unbegrenzt.
 *  2. „Wieso wiederholt sich hier der Lead-Log?“: „Ausgeliefert“ erst, wenn der Käufer den Lead hat; Antwort der Schnittstelle und Vermerk sind eine Zeile.
 *  3. „Wo sind jetzt die Opt-in-Infos hin?“: Karte „Opt-in-Nachweise“ auf der Lead-Seite (nur intern).
 * Alle Namen und Adressen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const at = (iso: string) => new Date(iso);

describe("Leadmenge: einmalig, je Woche, je Monat, unbegrenzt (shared/order-quantity.ts)", () => {
  const wednesday = at("2026-12-02T14:30:00Z"); // Mittwoch, 02.12.2026, 15:30 deutsche Zeit

  it("Woche Montag bis Sonntag und Kalendermonat in deutscher Zeit – auch über die Zeitumstellung", () => {
    expect(quantityWindow("woche", wednesday)).toEqual({ from: at("2026-11-29T23:00:00.000Z"), until: at("2026-12-06T22:59:59.999Z"), next: at("2026-12-06T23:00:00.000Z") });
    expect(quantityWindow("monat", wednesday)).toEqual({ from: at("2026-11-30T23:00:00.000Z"), until: at("2026-12-31T22:59:59.999Z"), next: at("2026-12-31T23:00:00.000Z") });
    // Sonntag der Umstellung auf Sommerzeit: Die Woche begann am Montag um Mitternacht (Winterzeit), die nächste beginnt um Mitternacht Sommerzeit
    expect(quantityWindow("woche", at("2026-03-29T12:00:00Z"))).toEqual({ from: at("2026-03-22T23:00:00.000Z"), until: at("2026-03-29T21:59:59.999Z"), next: at("2026-03-29T22:00:00.000Z") });
    // Sonntagabend kurz vor Mitternacht gehört noch zur alten Woche, Montag 00:30 zur neuen
    expect(quantityWindow("woche", at("2026-12-06T22:59:00Z"))!.from).toEqual(at("2026-11-29T23:00:00.000Z"));
    expect(quantityWindow("woche", at("2026-12-06T23:30:00Z"))!.from).toEqual(at("2026-12-06T23:00:00.000Z"));
    expect(quantityWindow("einmalig", wednesday)).toBeNull(); expect(quantityWindow(null, wednesday)).toBeNull();
  });

  it("Was zählt: einmalig alles, je Woche nur diese Woche, je Monat nur dieser Monat", () => {
    const rows = [{ occurredAt: at("2026-11-24T10:00:00Z") }, { occurredAt: at("2026-11-29T22:59:00Z") }, { occurredAt: at("2026-11-30T08:00:00Z") }, { occurredAt: "2026-12-01T09:00:00.000Z" }, { occurredAt: at("2026-12-02T14:00:00Z") }];
    expect(countTowardsQuantity(rows, "einmalig", wednesday)).toBe(5);
    expect(countTowardsQuantity(rows, "woche", wednesday)).toBe(3); // ab Montag, 30.11., 00:00
    expect(countTowardsQuantity(rows, "monat", wednesday)).toBe(2); // ab 01.12., 00:00
  });

  it("Gründe, Texte und Modus – bestehende Bestellungen bleiben „einmalig“ (nichts rückwirkend)", () => {
    expect(quantityReached("einmalig", 10, 10, wednesday)).toBe("Leadmenge erreicht (10/10)");
    expect(quantityReached("woche", 2, 2, wednesday)).toBe("Wochenmenge erreicht (2/2) – ab Montag, 07.12. wieder");
    expect(quantityReached("monat", 5, 5, wednesday)).toBe("Monatsmenge erreicht (5/5) – ab 01.01. wieder");
    expect(quantityResume("woche", wednesday)).toBe("ab Montag, 07.12."); expect(quantityResume("einmalig", wednesday)).toBe("");
    expect(quantityText(50, "woche")).toBe("50 Leads je Woche"); expect(quantityText(1, "monat")).toBe("1 Lead je Monat");
    expect(quantityText(1200, "einmalig")).toBe("1.200 Leads insgesamt"); expect(quantityText(null, "woche")).toBe("unbegrenzt");
    expect(quantityMode(null, "woche")).toBe("unbegrenzt"); expect(quantityMode(5, undefined)).toBe("einmalig"); expect(quantityMode(5, "monat")).toBe("monat");
    expect([undefined, null, "", "täglich", "tag", "woche", "monat", "einmalig"].map(readQuantityPeriod)).toEqual(["einmalig", "einmalig", "einmalig", "einmalig", "tag", "woche", "monat", "einmalig"]); // „tag“ seit v428
  });

  it("Lieferstand für die Seiten: „12 / 50 diese Woche“, „38 offen bis Sonntag“, erreicht „ab Montag … wieder“", () => {
    expect(orderProgress({ quantity: 50, deliveredCount: 130, quantityPeriod: "woche", periodDelivered: 12 }, wednesday)).toEqual({ mode: "woche", amount: 50, counted: 12, share: 24, remaining: 38, reached: false, scope: "diese Woche", foot: "38 offen bis Sonntag", label: "38 offen bis Sonntag", categories: [] });
    expect(orderProgress({ quantity: 50, deliveredCount: 130, quantityPeriod: "woche", periodDelivered: 50 }, wednesday)).toMatchObject({ share: 100, remaining: 0, reached: true, foot: "Wochenmenge erreicht – ab Montag, 07.12. wieder" });
    expect(orderProgress({ quantity: 300, deliveredCount: 900, quantityPeriod: "monat", periodDelivered: 30 }, wednesday)).toMatchObject({ counted: 30, share: 10, scope: "diesen Monat", foot: "270 offen bis Monatsende" });
    expect(orderProgress({ quantity: 50, deliveredCount: 20, quantityPeriod: "einmalig", periodDelivered: null }, wednesday)).toMatchObject({ mode: "einmalig", counted: 20, share: 40, remaining: 30, scope: "", foot: "30 offen" });
    expect(orderProgress({ quantity: null, deliveredCount: 7, quantityPeriod: "woche" }, wednesday)).toEqual({ mode: "unbegrenzt", amount: null, counted: 7, share: null, remaining: null, reached: false, scope: "", foot: "", label: "", categories: [] });
  });

  it("Auslieferung: Ist die Wochenmenge erreicht, nimmt die Bestellung keine Leads – mit dem Tag, ab dem es weitergeht", () => {
    const config = { active: true, ongoing: true, startsAt: null, endsAt: null, deliveryDays: [], pauses: [], requestedQuantity: 2, advancedFilters: {}, supplierRestrictions: {} };
    const lead = { supplierId: null, postcode: "10115", cost: 0 };
    expect(evaluateOrderEligibility({ ...config, quantityPeriod: "woche" }, lead, 1, wednesday)).toEqual({ eligible: true });
    expect(evaluateOrderEligibility({ ...config, quantityPeriod: "woche" }, lead, 2, wednesday)).toEqual({ eligible: false, reason: "Wochenmenge erreicht (2/2) – ab Montag, 07.12. wieder" });
    expect(evaluateOrderEligibility({ ...config, quantityPeriod: "monat" }, lead, 2, wednesday)).toEqual({ eligible: false, reason: "Monatsmenge erreicht (2/2) – ab 01.01. wieder" });
    expect(evaluateOrderEligibility(config, lead, 2, wednesday)).toEqual({ eligible: false, reason: "Leadmenge erreicht (2/2)" }); // ohne Zeitraum wie bisher
  });

  it("Lieferkette: Station 1 nennt eine Wochenmenge so („50 Leads je Woche“), eine einmalige wie bisher mit dem Lieferstand", () => {
    const base = { order: { id: 1, orderNumber: "ORD-V426", name: "V426", status: "aktiv", buyerName: "Beispiel Solar GmbH", unitPrice: "40.00", quantity: 50, deliveredCount: 130 }, supplierName: () => "", categoryName: () => "Photovoltaik", mainCategoryId: 1 };
    const fact = (config: Record<string, unknown>) => describeOrderStation({ ...base, config } as never).facts.find((item) => item.key === "menge")!.value;
    expect(fact({ quantityPeriod: "woche" })).toBe("50 Leads je Woche"); expect(fact({ quantityPeriod: "monat" })).toBe("50 Leads je Monat"); expect(fact({ quantityPeriod: "einmalig" })).toBe("130 von 50 geliefert"); expect(fact({})).toBe("130 von 50 geliefert");
  });

  it("Datenbank, Server und Seiten: Spalte quantityPeriod (Migration 0136, bestehende Bestellungen „einmalig“), Auswahl im Formular, „erfüllt“ nur bei einmaliger Menge", () => {
    const sql = read("../drizzle/0136_bestellmenge_zeitraum.sql");
    expect(sql).toContain("ALTER TABLE `orderOperationalConfigs` ADD `quantityPeriod` enum('einmalig','woche','monat') DEFAULT 'einmalig' NOT NULL;");
    expect(read("../drizzle/meta/_journal.json")).toContain('"tag": "0136_bestellmenge_zeitraum"');
    expect(read("../drizzle/schema.ts")).toContain('quantityPeriod: mysqlEnum("quantityPeriod", ["einmalig", "tag", "woche", "monat"]).default("einmalig").notNull()'); // „tag“ seit v428 (Migration 0137)
    const pipeline = read("./lead-pipeline.ts");
    expect(pipeline).toContain("countTowardsQuantity(deliveredRows.filter((row) => row.orderId === orderId), configs.find((row) => row.orderId === orderId)?.quantityPeriod, now)");
    expect(pipeline).toContain('const once = readQuantityPeriod(target.config?.quantityPeriod) === "einmalig"'); expect(pipeline).toContain(': Boolean(ownOrder.quantity && delivered >= ownOrder.quantity);'); expect(pipeline).toContain('status: full ? "erfüllt" : ownOrder.status'); expect(pipeline).toContain("const full = !once || fromDashboard ? false :"); /* v550: mit Kontingent im Dashboard nie „erfüllt“ */ // v428: mit Mengen je Kategorie erst, wenn jede voll ist
    const routers = read("./routers.ts");
    expect(routers).toContain("quantityPeriod: z.enum(QUANTITY_PERIODS).optional()"); expect(routers).toContain('const quantityPeriod = quantity || split ? input.quantityPeriod ?? readQuantityPeriod(before?.quantityPeriod) : "einmalig";'); // v428: auch mit Mengen je Kategorie
    expect(routers).toContain('const reopen = order.status === "erfüllt" && (split ? !(await splitFull()) : (!quantity || quantityPeriod !== "einmalig" || quantity > order.deliveredCount));');
    expect(routers).toContain("/** v426 */ quantityPeriod: readQuantityPeriod(configuration?.quantityPeriod), periodDelivered: periodCounts.get(order.id)?.total ?? null");
    const form = read("../client/src/components/OrderWorkspace.tsx");
    expect(form).toContain('role="radiogroup" aria-labelledby="of-qty-label"'); expect(form).toContain('quantityPeriod: !ownQuantity || form.quantityMode === "unbegrenzt" ? "einmalig" : form.quantityMode'); /* v550: ohne eigene Menge (ganz aus dem Dashboard) einmalig ohne Menge */
    expect(form).toContain("Bitte eine Leadmenge eintragen – oder „Unbegrenzt“ wählen.");
    expect(read("../client/src/components/OrderOverview.tsx")).toContain("const amountState = orderProgress(order);");
    expect(read("../client/src/components/CustomerWorkspace.tsx")).toContain("const state = orderProgress(order);"); expect(read("../client/src/components/MemberDetail.tsx")).toContain("const state = orderProgress(order);");
    expect(read("./company-report.ts")).toContain('(order.quantityPeriod && order.quantityPeriod !== "einmalig")) entry.orders.unlimited += 1');
    expect(read("../client/src/components/GlobalSearch.tsx")).toContain("quantityText(order.quantity, order.quantityPeriod)"); // Suche oben: „50 Leads je Woche“
  });
});

describe("Lead-Log: eine Zeile je Ereignis (Frage: „Wieso wiederholt sich hier der Lead-Log?“)", () => {
  const lead = { id: 7, categoryId: 3, status: "zugewiesen", createdAt: at("2026-12-02T13:00:00Z") };
  const empty = { claimRows: [], claimEventRows: [], automationRows: [] };
  const t = (seconds: number) => new Date(Date.UTC(2026, 11, 2, 14, 4, seconds));

  it("Angenommen: „Ausgeliefert“ bleibt, Vermerk und Antwort der Schnittstelle sind eine Zeile – mit „sofort angenommen“ und der Adresse ohne Pfad", () => {
    const log = buildLeadAuditLog({ lead, ...empty,
      deliveries: [{ id: 1, occurredAt: t(0), result: "angenommen", buyerName: "Beispiel Solar GmbH", unitPrice: "40.00" }],
      statusRows: [{ id: 11, occurredAt: t(1), previousStatus: "genehmigt", nextStatus: "zugewiesen", note: "Auslieferung an Beispiel Solar GmbH (Bestellung ORD-V426, Stop 1)" }, { id: 12, occurredAt: t(1), previousStatus: "zugewiesen", nextStatus: "zugewiesen", note: "API-Übergabe an API-Call (crm.beispiel.de/leads/geheim123: HTTP 200): geliefert (HTTP 200) · sofort angenommen" }],
      integrationRows: [{ occurredAt: t(1), eventType: "geliefert", integrationName: null, externalReference: "ah-1", responseStatus: 200, responseBody: "{\"uuid\":\"ah-1\"}" }],
    });
    expect(log.map((item) => item.title)).toEqual(["Lead-Status: Ausgeliefert", "API-Übergabe erfolgreich", "Auslieferung angenommen", "Lead im System erfasst"]);
    expect(log.find((item) => item.type === "integration")!.detail).toBe("Ziel: crm.beispiel.de · Vorgang: ah-1 · HTTP 200 · sofort angenommen · Rückmeldung: {\"uuid\":\"ah-1\"}");
    expect(JSON.stringify(log)).not.toContain("geheim123"); // der Pfad der Lieferadresse (darin könnte ein Schlüssel stehen) steht nicht da
  });

  it("Abgelehnt (ältere Leads bis v425): kein „Ausgeliefert“, eine Antwort, „Auslieferung abgelehnt“ bleibt; bei Annahme durch den Nächsten bleibt der Vermerk", () => {
    const refused = buildLeadAuditLog({ lead: { ...lead, status: "dublette" }, ...empty,
      deliveries: [{ id: 1, occurredAt: t(0), result: "abgelehnt", buyerName: "Beispiel Solar GmbH", unitPrice: "40.00" }],
      statusRows: [{ id: 11, occurredAt: t(0), previousStatus: "genehmigt", nextStatus: "zugewiesen", note: "Auslieferung an Beispiel Solar GmbH (Bestellung ORD-V426, Stop 1)" }, { id: 12, occurredAt: t(2), previousStatus: "zugewiesen", nextStatus: "zugewiesen", note: "API-Übergabe an API-Call (crm.beispiel.de/leads: HTTP 400): abgelehnt (HTTP 400)" }, { id: 13, occurredAt: t(2), previousStatus: "zugewiesen", nextStatus: "dublette", note: "Auslieferung ohne Abnehmer: Beispiel Solar GmbH: abgelehnt" }],
      integrationRows: [{ occurredAt: t(2), eventType: "abgelehnt", integrationName: null, externalReference: "K6-1", responseStatus: 400, responseBody: "4032: Sorry, we already know this lead" }],
    });
    expect(refused.map((item) => item.title)).toEqual(["Lead-Status: Dublette", "API-Übergabe abgelehnt", "Auslieferung abgelehnt", "Lead im System erfasst"]);
    expect(refused.find((item) => item.title === "API-Übergabe abgelehnt")!.detail).toBe("Ziel: crm.beispiel.de · Vorgang: K6-1 · HTTP 400 · Rückmeldung: 4032: Sorry, we already know this lead");
    // erst abgelehnt, dann nahm ein anderer Käufer an: Der Lead war ausgeliefert – der Vermerk bleibt
    const passedOn = buildLeadAuditLog({ lead, ...empty,
      deliveries: [{ id: 1, occurredAt: t(0), result: "abgelehnt", buyerName: "Beispiel Solar GmbH", unitPrice: "40.00" }, { id: 2, occurredAt: t(0), result: "angenommen", buyerName: "Zweite Energie GmbH", unitPrice: "30.00" }],
      statusRows: [{ id: 11, occurredAt: t(0), previousStatus: "genehmigt", nextStatus: "zugewiesen", note: "Auslieferung an Beispiel Solar GmbH (Bestellung ORD-V426, Stop 1)" }], integrationRows: [],
    });
    expect(passedOn.some((item) => item.title === "Lead-Status: Ausgeliefert")).toBe(true);
  });

  it("Nur, was zusammengehört: Rückgabe an den Lieferanten, eine Antwort Minuten später oder ein anderes Ergebnis bleiben eigene Zeilen; der Name einer Integration bleibt", () => {
    const log = buildLeadAuditLog({ lead, ...empty, deliveries: [],
      statusRows: [{ id: 21, occurredAt: t(0), previousStatus: "zugewiesen", nextStatus: "zugewiesen", note: "API-Übergabe an Partner CRM: geliefert (HTTP 201) · reklamierbar bis 03.12.2026, 15:04:00" }, { id: 22, occurredAt: t(0), previousStatus: "zugewiesen", nextStatus: "zugewiesen", note: "API-Übergabe an API-Call (crm.beispiel.de: HTTP 422): abgelehnt (HTTP 422)" }],
      integrationRows: [
        { occurredAt: t(1), eventType: "geliefert", integrationName: "Partner CRM", externalReference: "ORD-V426/K6-1", responseStatus: 201, responseBody: "accepted" },
        { occurredAt: t(0), eventType: "abgelehnt", integrationName: null, externalReference: "Rückgabe/K6-1", responseStatus: 500, responseBody: "down" },
        { occurredAt: new Date(t(0).getTime() + 10 * 60_000), eventType: "abgelehnt", integrationName: null, externalReference: "K6-1", responseStatus: 422, responseBody: "nein" },
      ],
    });
    expect(log.find((item) => item.title === "API-Übergabe erfolgreich")!.detail).toBe("Ziel: Partner CRM · Vorgang: ORD-V426/K6-1 · HTTP 201 · reklamierbar bis 03.12.2026, 15:04:00 · Rückmeldung: accepted");
    expect(log.some((item) => item.id === "status-21")).toBe(false);
    expect(log.some((item) => item.id === "status-22")).toBe(true); // keine passende Antwort im selben Moment (die Rückgabe zählt nicht, die andere kam 10 Minuten später)
    expect(log.filter((item) => item.title === "API-Übergabe abgelehnt")).toHaveLength(2);
  });

  it("Auslieferung (Server und Vorschau): Vermerk „Auslieferung an …“ und „verkauft“ erst bei Annahme bzw. ohne Schnittstelle – nicht mehr vor der Antwort", () => {
    const pipeline = read("./lead-pipeline.ts");
    const transaction = pipeline.slice(pipeline.indexOf("await db.transaction(async (tx) => {\n        const inserted = await tx.insert(leadDeliveries)"), pipeline.indexOf("stopTotal.set(stop.id"));
    expect(transaction).not.toContain("tx.insert(leadStatusEvents)"); expect(transaction).not.toContain("logActivity");
    expect(pipeline).toContain('if (!deliveredNoted && lead.status !== "zugewiesen") await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: "zugewiesen"');
    expect(pipeline).toContain("await noteDelivered(); // ohne Schnittstelle: angeboten"); expect(pipeline).toContain('await noteDelivered(); // v426: erst jetzt „Ausgeliefert“');
    expect(pipeline.match(/kind: "lead_verkauft"/g)).toHaveLength(1); expect(pipeline.indexOf('kind: "lead_verkauft"')).toBeGreaterThan(pipeline.indexOf("const noteDelivered = async () => {"));
    const demo = read("../client/src/demo/" + "back" + "end.ts");
    expect(demo).toContain('const noteDelivered = () => { if (!deliveredNoted && originalStatus !== "zugewiesen") statusEvent(lead.id, originalStatus, "zugewiesen"');
    expect(demo).toContain("if (!integration) { noteDelivered();"); expect(demo).toContain('noteDelivered(); update(store, "leadDeliveries", (row) => row.id === delivery.id, { result: "angenommen" });');
  });
});

describe("Opt-in-Nachweise auf der Lead-Seite (Frage: „Wo sind jetzt die Opt-in-Infos hin?“)", () => {
  it("eigene Karte nur für das Team (nicht für Käufer, nicht in der Qualitätskontrolle) – mit „Nachweis (PDF)“, ohne SMS und Widerruf", () => {
    const page = read("../client/src/components/LeadDetailPage.tsx");
    expect(page).toContain('{internal && !readOnly && <section className="lead-page-card lead-optin-card"><header><Title icon={<FileCheck2 />}>Opt-in-Nachweise</Title>');
    expect(page).toContain("<OptInPanel publicId={lead.publicId} compact onChanged={refresh} />"); expect(page).toContain("Bleibt bei euch – Opt-in-Angaben gehen nie an Käufer.");
    const panel = read("../client/src/components/OptInPanel.tsx");
    expect(panel).toContain("enabled: !compact }); // nur für die SMS-Bestätigung");
    expect(panel).toContain('        <div className="opt-in-actions">\n          <button type="button" className="cj-btn" onClick={() => void downloadPdf(row.id)}><Download className="h-3.5 w-3.5" /> Nachweis (PDF)</button>');
    expect(panel).toContain('{!compact && row.status !== "widerrufen" && row.status !== "abgelehnt" && <button type="button" className="cj-btn is-danger"');
    expect(panel).toContain('Zu diesem Lead gibt es noch keinen Opt-in-Nachweis.');
    // Käufer und Lieferanten dürfen die Nachweise weiterhin nicht abfragen (nicht in der Liste der Partner-Abfragen)
    const partnerQueries = /const PARTNER_QUERIES = new Set\(\[([^\]]*)\]\)/.exec(read("./routers.ts"))![1];
    expect(partnerQueries).not.toContain("listOptIns"); expect(partnerQueries).not.toContain("optInPdf");
  });

  it("Hilfe: Leadmenge, Lead-Log ohne Doppeltes, Opt-in-Karte – und Wattfox bekam die Opt-in-Angaben nie", () => {
    expect(helpAnswer("Wie stelle ich eine wöchentliche Menge für die Bestellung ein?")).toContain("Wöchentlich: So viele Leads je Woche, Montag bis Sonntag.");
    expect(helpAnswer("Wieso wiederholt sich hier der Lead-Log?")).toContain("„Ausgeliefert“ (Lead-Status) steht erst da, wenn der Käufer den Lead hat");
    const optIn = helpAnswer("Gehen die Opt-in-Angaben an den Käufer raus?");
    expect(optIn).toContain("auch auf der Lead-Seite in der Karte „Opt-in-Nachweise“"); expect(optIn).toContain("Wattfox hat sie nie bekommen");
  });
});
