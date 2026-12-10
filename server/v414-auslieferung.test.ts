import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildApiErrorOverview, explainApiError, isDataRejection, isDuplicateOnlyNote, isDuplicateRefusal, type ApiEventRow, type ApiLeadRow, type ApiNoteRow } from "../shared/api-errors";
import { copyableLeadMetadata } from "../shared/lead-fields";
import { helpAnswer } from "../shared/help-knowledge";
import { isPartnerDuplicate } from "../shared/partner-duplicate";
import { WATTFOX_KEEP_FIELDS, wattfoxFieldLabel, wattfoxRejectedOption, wattfoxWithoutField } from "../shared/wattfox";

/**
 * Version 414 (Wünsche vom 01.12.):
 *  1. Wattfox lehnte einen Lead ab: „4013: Invalid option "Ja, im Haus" for field hz_gasanschluss“. Kennt Wattfox den Wert einer Zusatzangabe nicht,
 *     geht der Lead gleich noch einmal raus – ohne dieses Feld (bis v427 stand der Wert im Hinweisfeld, seit v428 bleibt es leer). Die Software merkt sich den Wert.
 *  2. „4032: Sorry, we already know this lead“ ist eine Dublette: Der Lead steht unter „Dubletten“ – und nicht unter „API-Fehler“ (kein Fehler).
 *  3. Lehnt ein Käufer nur eine Angabe ab, entsteht keine automatische Reklamation (PrePing). Geht der Lead danach doch raus, ist eine alte
 *     automatische Reklamation erledigt.
 *  4. Jede Aktion in der Leads-Liste tut, was sie sagt, und der Status stimmt danach: Käufer zuordnen → „Zugewiesen“, Lieferkette zuordnen →
 *     gleich ausliefern, Automatisierung zuordnen → die Regel läuft, Lead duplizieren → saubere Kopie.
 * Der Ablauf mit Datenbank steht im Ablauf-Test („v414.“), die Oberfläche im Vorschau-Test (client/src/demo/__tests__/v414.test.tsx).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const UNKNOWN = '{"status":"error","error":"4013: Invalid option \\u0022Ja, im Haus\\u0022 for field hz_gasanschluss"}';
const KNOWN = '{"status":"error","error":"4032: Sorry, we already know this lead"}';

describe("Version 414 – Wattfox: unbekannter Wert", () => {
  it("liest die Antwort – auch mit \\u0022 statt Anführungszeichen", () => {
    expect(wattfoxRejectedOption(UNKNOWN)).toEqual({ field: "hz_gasanschluss", value: "Ja, im Haus" });
    expect(wattfoxRejectedOption('4013: Invalid option "16° bis 30°" for field ph_neigungderflaeche')).toEqual({ field: "ph_neigungderflaeche", value: "16° bis 30°" });
    expect(wattfoxRejectedOption(KNOWN)).toBeNull(); expect(wattfoxRejectedOption("")).toBeNull(); expect(wattfoxRejectedOption(null)).toBeNull();
    expect(wattfoxFieldLabel("hz_gasanschluss")).toBe("Gasanschluss"); expect(wattfoxFieldLabel("hz_neues_feld")).toBe("neues feld");
  });

  it("lässt eine Zusatzangabe weg – der Wert steht im Hinweisfeld (seit v471 wieder); Pflichtangaben bleiben immer", () => {
    const payload = { firstname: "Max", hz_gasanschluss: "Ja, im Haus", wp_nutzung: ["zum Heizen"], notes: "Erreichbarkeit: abends" };
    const without = wattfoxWithoutField(payload, "hz_gasanschluss")!;
    expect(without.payload).toEqual({ firstname: "Max", wp_nutzung: ["zum Heizen"], notes: "Erreichbarkeit: abends\nGasanschluss: Ja, im Haus" }); // v471: der Wert steht wieder im Hinweisfeld (von v428 bis v470 nicht)
    expect(without).toMatchObject({ label: "Gasanschluss", value: "Ja, im Haus", noted: true });
    expect(payload.hz_gasanschluss).toBe("Ja, im Haus"); // das Original bleibt
    expect(wattfoxWithoutField({ wp_nutzung: ["zum Heizen"] }, "wp_nutzung")!.payload).toEqual({ notes: "Nutzung der Wärmepumpe: zum Heizen" });
    expect(wattfoxWithoutField(without.payload, "hz_gasanschluss")).toBeNull(); // schon weg – die Zeile steht nicht doppelt da
    for (const field of ["firstname", "lastname", "salutation", "street", "zip", "city", "phone", "email", "implementation", "productId", "utm_source"]) { expect(WATTFOX_KEEP_FIELDS.has(field)).toBe(true); expect(wattfoxWithoutField({ [field]: "x" }, field)).toBeNull(); }
    expect(wattfoxWithoutField(payload, "ph_neigungderflaeche")).toBeNull(); // gar nicht drin
  });

  it("Seite „API-Fehler“ erklärt es in einfachen Worten – „Erneut ausliefern“ genügt", () => {
    expect(explainApiError({ status: 400, body: UNKNOWN })).toMatchObject({ kind: "daten", fix: "warten", title: "Der Empfänger kennt den Wert „Ja, im Haus“ für „Gasanschluss“ nicht." });
  });

  it("der Sender lässt das Feld weg, sendet gleich noch einmal (höchstens 3-mal) und merkt sich den Wert; das Lead-Log sagt es", () => {
    const sender = read("./outbound-endpoints.ts");
    expect(sender).toContain("for (let round = 0; wattfox && response.status === 400 && round < WATTFOX_RETRIES; round += 1) {");
    expect(sender).toContain("wattfoxRefused.set(refused.field, (wattfoxRefused.get(refused.field) ?? new Set<string>()).add(refusedKey(sentValue)));");
    expect(sender).toContain("Wattfox kennt den Wert ${list} nicht – ohne ${one ? \"dieses Feld\" : \"diese Felder\"} gesendet${where}.`"); // v471: mit „der Wert steht im Hinweisfeld“
    expect(sender).toContain("const where = noted === result.dropped.length ? `, ${one ? \"der Wert steht\" : \"die Werte stehen\"} im Hinweisfeld`");
  });
});

describe("Version 414 – Dubletten-Meldung ist kein Fehler", () => {
  it("„already know“ ist eine Dublette – bei Wattfox und auf der Seite „API-Fehler“", () => {
    expect(isPartnerDuplicate(400, KNOWN)).toBe(true); expect(isPartnerDuplicate(400, "Lead already known")).toBe(true);
    expect(explainApiError({ status: 400, body: KNOWN })).toMatchObject({ kind: "dublette" });
    expect(isDuplicateRefusal({ responseStatus: 400, responseBody: KNOWN })).toBe(true); expect(isDuplicateRefusal({ responseStatus: 400, responseBody: UNKNOWN })).toBe(false);
    expect(isPartnerDuplicate(400, UNKNOWN)).toBe(false);
  });

  it("die Übersicht „API-Fehler“ lässt Dubletten weg – Fehler bleiben", () => {
    const now = new Date("2026-12-01T15:30:00Z"); const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
    const lead = (id: number): ApiLeadRow => ({ id, publicId: `L${id}`, firstName: "Vor", lastName: `Nach${id}`, email: `lead${id}@example.de`, phone: "+4915112340071", postcode: "48249", city: "Dülmen", country: "DE", status: "genehmigt", categoryId: 1, supplierName: "OnDialer", metadata: {}, createdAt: ago(600) });
    let id = 0; const event = (values: Partial<ApiEventRow>): ApiEventRow => ({ id: (id += 1), leadId: null, integrationId: null, endpointId: 10, eventType: "abgelehnt", responseStatus: 400, responseBody: null, externalReference: null, occurredAt: ago(30), ...values });
    const note = (leadId: number, text: string): ApiNoteRow => ({ leadId, note: text, occurredAt: ago(29) });
    const overview = buildApiErrorOverview({
      now, days: 30, categories: [{ id: 1, name: "Photovoltaik" }], integrations: [], deliveries: [],
      endpoints: [{ id: 10, url: "https://api.wattfox.example/v1/leads", enabled: true, buyerName: "Wattfox", categoryName: "Photovoltaik", membershipId: 7 }],
      leads: [lead(1), lead(2), lead(3)],
      events: [event({ leadId: 1, responseBody: KNOWN }), event({ leadId: 2, responseBody: UNKNOWN }), event({ leadId: 3, responseBody: KNOWN })],
      notes: [note(3, `Auslieferung ohne Abnehmer: Wattfox: API-Call (api.wattfox.example/v1/leads: HTTP 400) hat abgelehnt (HTTP 400: ${KNOWN})`)],
    });
    expect(overview.problems.map((problem) => problem.leadId)).toEqual([2]); // nur der echte Fehler
    expect(overview.counts.open).toBe(1);
    expect(isDuplicateOnlyNote(`Auslieferung ohne Abnehmer: Wattfox: API-Call (x: HTTP 400) hat abgelehnt (HTTP 400: ${KNOWN})`)).toBe(true);
    expect(isDuplicateOnlyNote(`Auslieferung ohne Abnehmer: Wattfox: API-Call (x: HTTP 400) hat abgelehnt (HTTP 400: ${KNOWN}); Solar Nord: Geo-Targeting: PLZ passt nicht`)).toBe(false);
  });

  it("die Auslieferung über eine Bestellung erkennt die Dublette an der Antwort des Käufers (bis v413 nur am Code 409)", () => {
    const pipeline = read("./lead-pipeline.ts");
    expect(pipeline).toContain("responseBody: handOver.ok ? handOver.summary : handOver.failureText || handOver.summary");
    expect(read("./outbound-endpoints.ts")).toContain("...(failed ? { failureText: (failed.error ?? failed.body ?? \"\").slice(0, 2000) } : {})");
  });
});

describe("Version 414 – keine automatische Reklamation für falsche Angaben", () => {
  it("falscher Wert, fehlende Angabe, nicht gesendet = Angaben; Dublette, Gebiet, ohne Grund = keine", () => {
    expect(isDataRejection(400, UNKNOWN)).toBe(true);
    expect(isDataRejection(422, '{"error":"Für Wattfox fehlt: E-Mail – nicht gesendet"}')).toBe(true);
    expect(isDataRejection(422, '{"errors":{"email":["is invalid"]}}')).toBe(true);
    expect(isDataRejection(400, "4034: stromverbrauch: 5000 kWh is not a valid digit")).toBe(true);
    expect(isDataRejection(400, KNOWN)).toBe(false); expect(isDataRejection(409, "Conflict")).toBe(false);
    expect(isDataRejection(400, '{"message":"Postleitzahl außerhalb des Liefergebiets"}')).toBe(false);
    expect(isDataRejection(422, '{"ok":true}')).toBe(false);
  });

  it("PrePing fragt vorher – und eine alte automatische Reklamation ist erledigt, wenn der Lead doch rausgeht", () => {
    const pipeline = read("./lead-pipeline.ts");
    expect(pipeline).toContain("if (settings.incomingPrePing && QUALIFIED_REJECTION(outcome.responseStatus) && refusedAs && !isDataRejection(outcome.responseStatus ?? null, outcome.responseBody ?? \"\") && !claimId) {"); // v416: nur bei einer echten Absage
    expect(pipeline).toContain("await closeAutomaticRefusalClaims(db, { tenantId, leadId: lead.id, actorUserId: input.actorUserId, keepClaimId: claimId ?? null, buyerName: stop.buyerName });");
    expect(read("./direct-delivery.ts")).toContain("await closeAutomaticRefusalClaims(db, { tenantId, leadId: lead.id, actorUserId: input.actorUserId, buyerName }).catch(() => 0);");
  });
});

describe("Version 414 – Aktionen in der Leads-Liste", () => {
  const routers = read("./routers.ts");
  it("Käufer zuordnen → „Zugewiesen“ (neu, freigegeben, hängend); Teammitglieder ändern den Status nicht", () => {
    expect(routers).toContain('export const ASSIGNABLE_TO_BUYER = new Set(["neu", "genehmigt", "hängend", "dublette", "vorab_abgelehnt"]);');
    expect(routers).toContain('const nextStatus = buyer && ASSIGNABLE_TO_BUYER.has(lead.status) ? "zugewiesen" as const : lead.status;');
    expect(routers).toContain("return { updated: open.length, assigned, "); // seit v474: ohne die Leads, deren Kontakt auf der Sperrliste steht (die Antwort nennt sie dann als „blocked“)
  });
  it("Lieferkette zuordnen liefert gleich aus; Automatisierung zuordnen lässt die Regel laufen", () => {
    expect(routers).toContain("const result = await deliverLeadNow(db, { tenantId: tenant.id, actorUserId: ctx.user.id, lead: fresh, preferChainId: chain.id });");
    expect(routers).toContain("const run = await runAutomationsForLead(db, { tenantId: tenant.id, actorUserId: ctx.user.id, lead: fresh, triggerType: rule.triggerType as TriggerType, ruleId: rule.id });");
    expect(read("./lead-pipeline.ts")).toContain("input.ruleId ? eq(automationRules.id, input.ruleId) : eq(automationRules.triggerType, input.triggerType)");
  });
  it("Lead duplizieren: eine saubere Kopie – ohne Bestellung, Kette, Käufer und Nummer des Käufers", () => {
    const meta = { street: "Probeweg 1", stromspeicher: "Ja", assignedOrderId: 4, assignedOrderNumber: "ORD-1", assignedDeliveryChainId: 2, assignedDeliveryChainName: "PV", partnerReference: "70001", partnerReferenceAt: "x", partnerDuplicate: { buyerName: "Wattfox" }, apiErrorsDismissedAt: "y", duplicatedFrom: "ALT", assignedAutomationRuleId: 9 };
    expect(copyableLeadMetadata(meta)).toEqual({ street: "Probeweg 1", stromspeicher: "Ja" });
    expect(routers).toContain("assignedUserId: null, cost: source.cost, metadata: { ...copyableLeadMetadata(metadata), duplicatedFrom: source.publicId }, status: \"neu\"");
  });
  it("die Hilfe erklärt die Aktionen und die Dubletten", () => {
    expect(helpAnswer("Was machen die Aktionen für ausgewählte Leads?")).toContain("„Käufer zuordnen“ → „Ausgeliefert“ (bei einem Teammitglied bleibt der Status)"); /* v418: hieß „Zugewiesen“ */ // v415: danach steht, dass dabei nichts gesendet wird
    expect(helpAnswer("Warum steht ein Lead unter API-Fehler?")).toContain("steht eine Dubletten-Meldung des Käufers (zum Beispiel Wattfox: „Sorry, we already know this lead“) nicht mehr hier");
  });
  it("nach jeder Aktion lädt die Liste alles neu, was den Stand zeigt – Tabelle, Zahlen oben, Hinweis, „API-Fehler“", () => {
    const page = read("../client/src/components/LiveLeads.tsx");
    expect(page).toContain("const refreshLeads = () => { void utils.leadops.listLeadsPaged.invalidate(); void utils.leadops.leadsOverview.invalidate(); void utils.leadops.leadsPeriod.invalidate(); void utils.leadops.apiErrorCount.invalidate();");
    expect(page).not.toContain("onSuccess: (result) => { utils.leadops.listLeadsPaged.invalidate();");
    expect(routers.match(/forgetApiErrorCount\(tenant\.id\)/g)?.length ?? 0).toBeGreaterThanOrEqual(5);
  });
});
