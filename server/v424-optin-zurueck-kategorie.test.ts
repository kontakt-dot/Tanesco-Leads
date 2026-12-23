import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CALL_CATEGORY_SOURCE_LABEL, callCategorySource } from "../shared/dialer-contact";
import { helpAnswer } from "../shared/help-knowledge";
import { leadExportTable } from "../shared/lead-export";
import { OPT_IN_HANDOVER_KEYS, copyableLeadMetadata, extraMetaFields, isOptInKey, isOptInValue, isTechnicalMeta, outboundMeta, withoutConversation } from "../shared/lead-fields";
import { ORDER_WITHOUT_BUYER, orderBuyersFor, viaOrderReason } from "../shared/order-chain";
import { wattfoxExtraAllowed } from "../shared/wattfox";
import { computeOrderDistribution } from "./statistics";
import { buildLeadExportPayload, buildProviderPayload } from "./lead-integration-export";
import { buildEndpointBody, leadTemplateValues, renderTemplate } from "./outbound-templates";

/**
 * Version 424 (02.12.):
 *  1. „Was heißt das hier? Opt In Kind / Sprache“ und „Wird das hier gesendet?“ (Link zum Opt-in-Nachweis). Dann: „Die Opt-in-Infos dürfen wie die
 *     Gespräche niemals an Kunden gehen – stelle das sicher.“ Bis v423 gingen sie bei der Übergabe mit (opt_in_number, opt_in_status, opt_in_proof_url,
 *     Zusatzfelder; nie an Wattfox) und landeten aus Versehen beim Lead, sobald der Käufer seine Nummer zurückgab. Jetzt: nie nach außen (Name und Link
 *     werden erkannt), nicht gespeichert, kein Fachfeld, nicht im Export, nicht in Kopien; der Nachweis-Link öffnet nur für das angemeldete Team.
 *  2. „Wenn ich hier zurückgehe, komme ich zu Gespräche“: Zurück führt dorthin, wo der Lead aufging – zur Liste oder zum Gespräch –, und der Knopf heißt so.
 *  3. „Wie kommt die Lead-Kategorie zustande?“: Im Gespräch steht hinter der Kategorie, woher sie kommt.
 *  4. „Wieso steht hier ‚Nicht zugeordnet‘?“ (Bestellverteilung): Eine alte Kette ohne Bestellung lieferte zuerst an Wattfox. Jetzt bekommt ein Käufer mit
 *     Bestellung die Leads der Sparte nur über die Bestellung; die Zeile einer Bestellung nennt ihren Käufer (Firmenname).
 * Alle Namen, Nummern und Links sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const handover = { optInNumber: "OPT-2026-000999", optInStatus: "unvollstaendig", optInKind: "sprache", optInBuyer: "Sonnenfeld GmbH", optInGivenAt: "2026-12-02T09:00:00.000Z", optInProofUrl: "https://leads.example/api/opt-in/nachweis/erfunden123.pdf" };

describe("Version 424 – Opt-in-Angaben sind kein Fachfeld", () => {
  it("alle sechs Angaben der Übergabe sind Vermerke der Software – unter „Fachfelder“ steht nur, was der Kunde gesagt hat", () => {
    expect([...OPT_IN_HANDOVER_KEYS]).toEqual(Object.keys(handover));
    for (const key of OPT_IN_HANDOVER_KEYS) expect(isTechnicalMeta(key), key).toBe(true);
    const shown = extraMetaFields({ ...handover, pv_dachart: "Satteldach", anrede: "Herr" });
    expect(shown.map((field) => field.key)).toEqual(["pv_dachart", "anrede"]);
    expect(shown.some((field) => /opt in/i.test(field.label))).toBe(false);
  });

  it("Export (Excel/CSV): keine Spalten „Opt In …“ und kein Link zum Nachweis – auch bei älteren Leads, bei denen sie gespeichert sind", () => {
    const table = leadExportTable([{ publicId: "V424AAAA", categoryId: 1, status: "zugewiesen", firstName: "Nora", lastName: "Neumann", createdAt: new Date("2026-12-02T09:00:00Z"), metadata: { ...handover, pv_dachart: "Satteldach" } }], [{ id: 1, name: "Photovoltaik" }], []);
    expect(table.columns.some((column) => /opt in/i.test(column))).toBe(false); expect(table.columns).toContain("PV Dachart");
    expect(JSON.stringify(table.rows)).not.toContain("nachweis");
  });

  it("„Lead duplizieren“: Die Kopie übernimmt die Einwilligung des Originals nicht", () => {
    expect(Object.keys(copyableLeadMetadata({ ...handover, pv_dachart: "Satteldach" }))).toEqual(["pv_dachart"]);
  });

  it("nie nach außen – wie die Gesprächsdaten: erkannt am Namen des Feldes und am Link", () => {
    for (const key of [...OPT_IN_HANDOVER_KEYS, "opt_in_number", "opt_in_proof_url", "Opt In Proof URL", "optin", "OptIn-Status"]) expect(isOptInKey(key), key).toBe(true);
    for (const key of ["optional", "options", "optimal", "opting", "dachneigung", "kontaktaufnahme"]) expect(isOptInKey(key), key).toBe(false);
    expect(isOptInValue("https://leads.example/api/opt-in/nachweis/erfunden123.pdf")).toBe(true); expect(isOptInValue("https://leads.example/opt-in/smslink456")).toBe(true);
    expect(isOptInValue("https://www.solar-beispiel.example/angebot")).toBe(false); expect(isOptInValue("Satteldach")).toBe(false);
    const metadata = { ...handover, nachweis: "https://leads.example/api/opt-in/nachweis/erfunden123.pdf", pv_dachart: "Satteldach", anrede: "Herr" };
    expect(Object.keys(withoutConversation(metadata))).toEqual(["pv_dachart", "anrede"]); expect(Object.keys(outboundMeta(metadata))).toEqual(["pv_dachart", "anrede"]);
  });

  it("Auslieferung, eigene Vorlagen, Exporte und Integrationen: keine Opt-in-Angabe, kein Link – Platzhalter bleiben leer", () => {
    const lead = { id: 7, publicId: "V424OPTN", createdAt: new Date("2026-12-02T09:00:00Z"), categoryId: 1, supplierId: null, firstName: "Nora", lastName: "Neumann", email: "nora@kunde.example", phone: "+49 151 2345678", postcode: "20095", city: "Hamburg", country: "DE", metadata: { ...handover, pv_dachart: "Satteldach" } };
    const values = leadTemplateValues(lead, { name: "Photovoltaik", shortcode: "PV" }, { order_number: "ORD-1", opt_in_number: "OPT-2026-000999", opt_in_proof_url: handover.optInProofUrl, link: handover.optInProofUrl });
    expect(values.order_number).toBe("ORD-1"); expect(values.opt_in_number).toBeUndefined(); expect(values.opt_in_proof_url).toBeUndefined(); expect(values.link).toBeUndefined();
    const plain = buildEndpointBody({ bodyTemplate: "", omitAutoFields: false, valueMappings: [] }, values);
    expect(plain.body).not.toMatch(/opt.?in|nachweis|OPT-2026/i); expect(plain.payload).toMatchObject({ custom_data: { pv_dachart: "Satteldach" } });
    const template = JSON.stringify({ nummer: "{{opt_in_number}}", status: "{{opt_in_status}}", link: "{{opt_in_proof_url}}", art: "{{custom_data.optInKind}}", beleg: "{{custom_data.optInProofUrl}}", dach: "{{custom_data.pv_dachart}}" });
    expect(JSON.parse(renderTemplate(template, values))).toEqual({ nummer: "", status: "", link: "", art: "", beleg: "", dach: "Satteldach" });
    expect(JSON.stringify(buildLeadExportPayload(lead))).not.toMatch(/opt.?in|nachweis/i);
    expect(JSON.stringify(buildProviderPayload(lead, { firstName: "firstName", customFields: "metadata", optin: "optInNumber" }, "loc-1", "gohighlevel"))).not.toMatch(/OPT-2026|nachweis/i);
    for (const [key, value] of Object.entries(handover)) expect(wattfoxExtraAllowed(key, value), key).toBe(false);
  });

  it("die Auslieferung gibt dem Käufer keine Opt-in-Angaben mehr mit (Schnittstelle und Integration)", () => {
    const pipeline = read("./lead-pipeline.ts");
    expect(pipeline).not.toContain("currentLeadWithOptIn"); expect(pipeline).not.toContain("opt_in_proof_url: String("); expect(pipeline).not.toContain("...optInFields");
    expect(pipeline).toContain('const handOver = await handOverToBuyerEndpoints(db, { tenantId, buyerUserId, lead: currentLead, extraValues: { order_number: target.order?.orderNumber ?? "", unit_price: stop.unitPrice }, skipEmptyFields: settings.skipEmptyApiFields });');
    expect(pipeline).toContain("recordOptInUsage(db, tenantId, lead.id, { kind: \"zustellung\""); // intern wird die Verwendung weiter festgehalten (Frist von 5 Jahren)
  });

  it("der Link zum Nachweis öffnet nur für das angemeldete Team des eigenen Mandanten – kein Knopf „Link für Käufer“ mehr", () => {
    const routes = read("./opt-in-routes.ts");
    expect(routes).toContain('if (!context || context.membership.partnerType === "käufer" || context.membership.partnerType === "lieferant") return res.status(403).send("Kein Zugriff.");');
    expect(routes).toContain("const proof = await optIn.optInProof(db, { proofToken: String(req.params.token), tenantId });");
    expect(read("./opt-in.ts")).toContain("and(eq(optIns.proofToken, ref.proofToken), ...(ref.tenantId ? [eq(optIns.tenantId, ref.tenantId)] : []))");
    const panel = read("../client/src/components/OptInPanel.tsx"); expect(panel).not.toContain("Link zum Nachweis für den Käufer kopieren"); expect(panel).toContain("Nachweis (PDF)");
  });

  it("Nummer vom Käufer speichern: zu den gespeicherten Angaben des Leads, nicht zur Übergabe-Kopie (Server und Vorschau)", () => {
    const outbound = read("./outbound-endpoints.ts");
    expect(outbound).toContain("const stored = (await db.select({ metadata: leads.metadata }).from(leads).where(eq(leads.id, input.lead.id)).limit(1))[0]?.metadata;");
    expect(outbound).toContain("await db.update(leads).set({ metadata: { ...meta, partnerReference, partnerReferenceAt: new Date().toISOString() } }).where(eq(leads.id, input.lead.id));");
    expect(outbound).not.toContain("const meta = input.lead.metadata && typeof input.lead.metadata");
    expect(read("../client/src/demo/" + "back" + "end.ts")).toContain("metadata: { ...metadataOf(T().leads.find((row) => row.id === lead.id) ?? lead), partnerReference: JSON.parse(reference).uuid");
  });
});

describe("Version 424 – Zurück auf der Lead-Seite", () => {
  it("aus der Liste: eigener Eintrag im Verlauf; Zurück (Knopf und Browser) führt zur Liste", () => {
    const list = read("../client/src/components/LiveLeads.tsx");
    expect(list).toContain('if (fromList) window.history.pushState({ [LEAD_HISTORY]: true }, "", url);');
    expect(list).toContain("if (back.history) { try { window.history.back(); return; } catch { /* dann über die Adresse */ } }");
    expect(list).toContain("onBack={closeDetail} backLabel={leadBack().label}");
    expect(list).not.toContain("onBack={() => openDetail(null)}");
  });

  it("über einen Link (z. B. „Lead öffnen“ im Gespräch): Der Verlauf merkt sich die Seite – der Knopf heißt „Zurück zum Gespräch“", () => {
    const navigate = read("../client/src/lib/navigate.ts");
    expect(navigate).toContain("window.history.pushState(from ? { [CAME_FROM]: from } : null, \"\", url);");
    const list = read("../client/src/components/LiveLeads.tsx");
    expect(list).toContain('const BACK_TO: Record<string, string> = { Leads: "Zurück zu den Leads", "Gespräche": "Zurück zum Gespräch", Reklamationen: "Zurück zur Reklamation", Rohdaten: "Zurück zu den Rohdaten" };');
    const page = read("../client/src/components/LeadDetailPage.tsx");
    expect(page.match(/\{backLabel\}<\/button>/g)).toHaveLength(3); expect(page).not.toContain('<ArrowLeft aria-hidden="true" />Zurück zu den Leads</button>');
  });
});

describe("Version 424 – woher die Lead-Kategorie eines Gesprächs kommt", () => {
  const categories = [{ id: 1, name: "Photovoltaik", shortcode: "PV" }, { id: 2, name: "Wärmepumpe", shortcode: "WP" }];
  it("laut Dialer (Feld „category“), aus seinen Feldern (pv_…/wp_…) oder aus dem Gespräch erkannt", () => {
    expect(callCategorySource({ phone: "+49 30 1234567", category: "PV" }, {}, categories, 1)).toBe("dialer");
    expect(callCategorySource({ phone: "+49 30 1234567", contact: { first_name: "Nora", fields: { pv_dachart: "Satteldach", pv_hausart: "Einfamilienhaus" } } }, {}, categories, 1)).toBe("dialer-felder");
    expect(callCategorySource({ phone: "+49 30 1234567" }, {}, categories, 1)).toBe("gespraech");
    expect(callCategorySource({ phone: "+49 30 1234567", category: "WP" }, {}, categories, 1)).toBe("gespraech"); // der Dialer sagt etwas anderes – die Kategorie kam aus dem Gespräch
    expect(callCategorySource({ category: "PV" }, {}, categories, null)).toBeNull();
    expect(CALL_CATEGORY_SOURCE_LABEL).toEqual({ dialer: "laut Dialer", "dialer-felder": "aus den Feldern des Dialers", gespraech: "aus dem Gespräch erkannt" });
  });

  it("Gespräch zeigt die Herkunft – und die Kategorie des Leads vorn, wenn sie anders ist (Server und Vorschau)", () => {
    const qa = read("./call-qa.ts");
    expect(qa).toContain("const categorySource = callCategorySource(row.call.payload,");
    expect(qa).toContain("leadCategory: ownLeadCategory ? { id: ownLeadCategory.id, name: ownLeadCategory.name, emoji: ownLeadCategory.emoji ?? null } : null");
    expect(read("../client/src/demo/" + "back" + "end.ts")).toContain("categorySource: callCategorySource((row as { payload?: unknown }).payload,");
    const view = read("../client/src/components/CallQaWorkspace.tsx");
    expect(view).toContain("<CategoryFact category={data.category} leadCategory={data.leadCategory ?? null}");
    expect(view).toContain("im Gespräch: {label(category)}{note}");
  });
});

describe("Version 424 – Hilfe", () => {
  it("erklärt Opt-in-Angaben, Zurück und die Lead-Kategorie", () => {
    expect(helpAnswer("Was heißt Opt In Kind beim Lead?")).toContain("„Sprache“ = mündlich im aufgezeichneten Gespräch");
    expect(helpAnswer("Wird der Nachweis-Link an Wattfox gesendet?")).toContain("Sie gehen nie an Käufer, Lieferanten oder Partner – genau wie die Gesprächsdaten");
    expect(helpAnswer("Gehen Opt-in-Infos an Kunden?")).toContain("nicht über eigene Platzhalter wie {{opt_in_number}}");
    expect(helpAnswer("Bekommen Käufer die Gesprächsdaten?")).toContain("Seit Version 424 gilt dasselbe für die Opt-in-Angaben");
    expect(helpAnswer("Wenn ich auf der Lead-Seite zurück gehe, lande ich bei Gespräche")).toContain("„Zurück zum Gespräch“");
    expect(helpAnswer("Wie kommt die Lead-Kategorie zustande?")).toContain("aus den Feldern des Dialers");
    expect(helpAnswer("Wie kann ich die Lead-Kategorien der Kette speichern?")).toContain("Seit Version 391 gilt die Auswahl erst mit „Speichern“"); // bleibt
  });
});

describe("Version 424 – Käufer mit Bestellung bekommen die Leads der Kategorie nur über die Bestellung", () => {
  it("erkannt am Käufer-Konto, am Namen der Bestellung oder am Firmennamen – nur für die Kategorien der Bestellung, jede Bestellung zählt", () => {
    const rows = [
      { categoryId: 1, categoryIds: [1, 2], buyerUserId: 7, buyerName: "Sonnenfeld GmbH", company: "Sonnenfeld GmbH" },
      { categoryId: 3, categoryIds: null, buyerUserId: null, buyerName: "Dachwerk Nord", company: null },
      { categoryId: 1, categoryIds: null, buyerUserId: null, buyerName: ORDER_WITHOUT_BUYER, company: null },
    ];
    const pv = orderBuyersFor(rows, 1); const wp = orderBuyersFor(rows, 2); const other = orderBuyersFor(rows, 3);
    expect(pv.has({ buyerUserId: 7, buyerName: "irgendwer" })).toBe(true); expect(pv.has({ buyerUserId: null, buyerName: "  sonnenfeld gmbh " })).toBe(true);
    expect(pv.has({ buyerUserId: 9, buyerName: "Dachwerk Nord" })).toBe(false); expect(pv.has({ buyerUserId: null, buyerName: ORDER_WITHOUT_BUYER })).toBe(false);
    expect(wp.has({ buyerUserId: 7, buyerName: "Sonnenfeld GmbH" })).toBe(true); // weitere Sparte der Bestellung
    expect(other.has({ buyerUserId: null, buyerName: "Dachwerk Nord" })).toBe(true); expect(other.has({ buyerUserId: 7, buyerName: "Sonnenfeld GmbH" })).toBe(false);
    expect(viaOrderReason(["Sonnenfeld GmbH", "Sonnenfeld GmbH"])).toBe("Sonnenfeld GmbH bekommt Leads dieser Kategorie nur über die Auslieferung");
  });

  it("Auslieferung (Server und Vorschau): In einer Kette ohne Bestellung fallen diese Käufer weg; eine zugeordnete alte Kette gibt an die Bestellung ab", () => {
    const pipeline = read("./lead-pipeline.ts");
    expect(pipeline).toContain("const viaOrder = chain.orderId ? [] : activeStops.filter((stop) => orderBuyers.has(stop));");
    expect(pipeline).toContain("if (!stops.length) eligibility = viaOrder.length ? { eligible: false, reason: viaOrderReason(viaOrder.map((stop) => stop.buyerName)), viaOrder: true }");
    expect(pipeline).toContain("&& !preferred[0].eligibility.viaOrder) failWith(`Die zugeordnete Lieferkette kann den Lead gerade nicht annehmen"); /* v550: failWith (mit dem Kontingent) */
    const demo = read("../client/src/demo/" + "back" + "end.ts");
    expect(demo).toContain("const viaOrder = chain.orderId ? [] : activeStops.filter((stop) => orderBuyers.has("); expect(demo).toContain("&& !preferred[0].eligibility.viaOrder) failWith(");
  });

  it("Bestellverteilung: Die Zeile einer Bestellung nennt den Käufer der Bestellung – auch für ältere Lieferungen mit dem Namen der Person", () => {
    const at = new Date("2026-12-02T09:00:00Z");
    const base = { orderNumber: "ORD-V424", orderName: "Sonnenfeld", supplierName: "OnDialer", categoryId: 1, categoryName: "Photovoltaik", categoryColor: null, chainName: "Bestellung ORD-V424", unitPrice: "40.00", occurredAt: at };
    const result = computeOrderDistribution([
      { ...base, leadId: 1, orderId: 5, orderBuyerName: "Sonnenfeld GmbH", buyerName: "Nora Neumann", result: "abgelehnt" },
      { ...base, leadId: 2, orderId: 5, orderBuyerName: "Sonnenfeld GmbH", buyerName: "Sonnenfeld GmbH", result: "angenommen" },
      { ...base, leadId: 3, orderId: null, orderNumber: null, orderName: null, orderBuyerName: null, buyerName: "Sonnenfeld GmbH", chainName: "Photovoltaik: OnDialer → Sonnenfeld GmbH", result: "angenommen" },
    ]);
    const forOrder = result.rows.filter((row) => row.orderId === 5);
    expect(forOrder).toHaveLength(1); expect(forOrder[0]).toMatchObject({ buyerName: "Sonnenfeld GmbH", pushed: 2, accepted: 1 });
    expect(result.rows.find((row) => row.orderId === null)).toMatchObject({ orderName: "Manuell ausgeliefert" /* seit v428 – vorher „Nicht zugeordnet“ */, orderNumber: "Ohne Nummer", hasChain: true });
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain("<td className=\"db-col-order\"><span className=\"db-order-name\" title={row.orderId ? `Auslieferung „${row.orderName}“ · ${row.orderNumber}` : notAssignedHint(row)}>{row.orderName}</span></td>"); // v492: die Auslieferung in ihrer eigenen Spalte // v483: der Name der Auslieferung steht beim Lieferanten (links die Kategorie) // seit v469 mit der Nummer beim Drüberfahren (die Zeile selbst zeigt den Namen in bis zu zwei Zeilen)
    expect(dashboard).toContain("diese Kette gehört zu keiner Auslieferung. Seit Version 424 bekommt ein Käufer mit Auslieferung seine Leads nur noch über die Auslieferung.");
    expect(helpAnswer("Wieso steht in der Bestellverteilung Nicht zugeordnet?")).toContain("Seit Version 424 bekommt ein Käufer, der eine Auslieferung für die Kategorie hat, deren Leads nur noch über die Auslieferung");
  });
});
