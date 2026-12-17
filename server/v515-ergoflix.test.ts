/**
 * v515 – ergoflix anbinden (Wunsch vom 15.12., 13:29: „kannst du alles bauen ohne dass ich was machen muss?“):
 * Format-Regeln in Vorlagen, leere Felder statt Platzhalter, Link zum Reklamieren, Preis je Lead, 3 Versuche im Abstand von 5 Minuten,
 * Testlead mit passenden Beispielwerten, Umlaute in Feldnamen und das Fenster „ergoflix einrichten“.
 * Alle Namen, Adressen und Nummern hier sind erfunden.
 */
import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildEndpointBody, leadCancelLink, leadTemplateValues, renderTemplate, unknownFormats, unknownPlaceholders, PLACEHOLDERS } from "./outbound-templates";
import { firstNumber, formatTemplateValue, germanDate, yesNo } from "../shared/template-format";
import { ERGOFLIX_CATEGORIES, ERGOFLIX_FIELDS, ERGOFLIX_VALUE_MAPPINGS, ergoflixProductOf, ergoflixTemplate, isErgoflixTemplate } from "../shared/ergoflix";
import { ergoflixPassword, ergoflixSetupProblem, setupErgoflix, type ErgoflixApi } from "../shared/ergoflix-setup";
import { QUICK_RETRY_MINUTES, QUICK_RETRY_TRIES, quickRetryNote, quickRetryOf, retryInfoOf } from "../shared/delivery-retry";
import { testFieldValue } from "../shared/endpoint-test";
import { fieldKeyFromText, typedFieldKey } from "../shared/field-key";
import { validatePasswordStrength } from "./_core/auth";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const lead = (metadata: Record<string, unknown>) => ({ id: 4711, publicId: "LXK7Q2", firstName: "Erika", lastName: "Beispiel", email: "erika@beispiel.invalid", phone: "0151 23456789", postcode: "10115", city: "Berlin", country: "DE", metadata, createdAt: new Date("2026-12-15T09:00:00Z") });

describe("v515 Format-Regeln", () => {
  it("bringt Zahlen, Größen, Daten und Ja/Nein in die verlangte Form – passt nichts, bleibt es leer", () => {
    expect(formatTemplateValue("80 kg", "zahl")).toBe("80");
    expect(formatTemplateValue("80,5", "zahl")).toBe("81");
    expect(formatTemplateValue("ca. 1.234", "zahl")).toBe("1234");
    expect(formatTemplateValue("keine Angabe", "zahl")).toBe("");
    expect(formatTemplateValue("1,75 m", "cm")).toBe("175");
    expect(formatTemplateValue("1.80", "cm")).toBe("180");
    expect(formatTemplateValue("175 cm", "cm")).toBe("175");
    expect(formatTemplateValue(168, "cm")).toBe("168");
    expect(formatTemplateValue("14.3.52", "datum", "custom_data.geburtsdatum", new Date("2026-12-15"))).toBe("14.03.1952");
    expect(formatTemplateValue("1952-03-14", "datum", "custom_data.geburtsdatum")).toBe("14.03.1952");
    expect(formatTemplateValue("14/03/1952", "datum")).toBe("14.03.1952");
    expect(formatTemplateValue("31.02.1950", "datum")).toBe("");
    expect(formatTemplateValue("morgen", "datum")).toBe("");
    expect(germanDate("5.1.27", { now: new Date("2026-12-15") })).toBe("05.01.2027");
    expect(germanDate("5.1.10", { birth: true, now: new Date("2026-12-15") })).toBe("05.01.2010");
    for (const yes of ["ja", "Ja, gerne", "yes", "true", "1", "x"]) expect(formatTemplateValue(yes, "janein")).toBe("Ja");
    for (const no of ["nein", "Nein danke", "no", "false", "0", "nö"]) expect(formatTemplateValue(no, "janein")).toBe("Nein");
    expect(formatTemplateValue("vielleicht", "janein")).toBe("");
    expect(formatTemplateValue("keine Angabe", "janein")).toBe("");
    expect(formatTemplateValue("ja", "bool")).toBe("true");
    expect(formatTemplateValue(false, "bool")).toBe("false");
    expect(formatTemplateValue("", "zahl")).toBe("");
    expect(firstNumber("Größe 1,68")).toBe(1.68);
    expect(yesNo("jein")).toBeNull();
  });

  it("leere Felder der Kategorie gehen leer raus, Tippfehler bleiben sichtbar, Regeln wirken nach der Werte-Ersetzung", () => {
    const values = leadTemplateValues(lead({ pflegegrad: "Pflegegrad 3", gewicht_kg: "82,4 kg" }), { name: "Rollatoren", shortcode: "ROLLA" });
    const out = JSON.parse(renderTemplate(JSON.stringify({ groesse: "{{custom_data.groesse|cm}}", fehlt: "{{custom_data.gibts_nicht}}", typo: "{{frist_name}}", pg: "{{custom_data.pflegegrad}}", kg: "{{ custom_data.gewicht_kg | zahl }}", name: "{{first_name}}" }), values, [{ field: "pflegegrad", ourValue: "Pflegegrad 3", customerCode: "3" }]));
    expect(out).toEqual({ groesse: "", fehlt: "", typo: "{{frist_name}}", pg: "3", kg: "82", name: "Erika" });
    expect(unknownPlaceholders('{"a":"{{frist_name}}","b":"{{custom_data.x}}","c":"{{cancel_link}}"}', PLACEHOLDERS)).toEqual(["frist_name"]);
    expect(unknownFormats('{"a":"{{custom_data.x|zahlen}}","b":"{{custom_data.y|cm}}"}')).toEqual(["zahlen"]);
  });

  it("Gesprächsfelder bleiben leer – auch mit Regel", () => {
    const values = leadTemplateValues(lead({ recording: "https://aufnahme.invalid/1.mp3", callScore: 87 }), { name: "Rollatoren", shortcode: "ROLLA" });
    expect(JSON.parse(renderTemplate(JSON.stringify({ a: "{{custom_data.recording|zahl}}", b: "{{custom_data.callScore|zahl}}" }), values))).toEqual({ a: "", b: "" });
  });
});

describe("v515 Vorlage ergoflix", () => {
  it("schickt Feldnamen und Formate genau wie ergoflix – mit Preis, Link zum Reklamieren und exklusiv", () => {
    const template = ergoflixTemplate("elektrorollstuhl");
    expect(isErgoflixTemplate(template)).toBe(true);
    const values = leadTemplateValues(lead({ salutation: "Frau", street: "Musterweg 3", groesse: "1,68 m", gewicht_kg: "64,6 kg", geburtsdatum: "3.7.41", pflegegrad: "Pflegegrad 2", rezept_krankenkasse: "ja", probefahrt_gewuenscht: "Nein", versicherung: "Privat versichert" }), { name: "Elektrorollstühle", shortcode: "EROLL" }, { unit_price: "45.00", order_number: "ORD-TEST1" });
    const built = buildEndpointBody({ bodyTemplate: template, omitAutoFields: true, valueMappings: ERGOFLIX_VALUE_MAPPINGS }, values);
    expect(built.json).toBe(true);
    const payload = built.payload as Record<string, unknown>;
    expect(payload).toMatchObject({ lead_number: "4711", lead_id: 4711, salutation: "Frau", first_name: "Erika", last_name: "Beispiel", phone: "+4915123456789", zip_code: "10115", city: "Berlin", street: "Musterweg 3", exclusive: "true", price: "45.00", wheelchair_type: "Elektrorollstuhl", groesse: "168", gewicht_kg: "65", geburtsdatum: "03.07.1941", pflegegrad: "2", rezept_krankenkasse: "Ja", probefahrt_gewuenscht: "Nein", modelle_schulung: "", versicherung: "privat", krankenkasse: "" });
    expect(String(payload.cancel_link)).toMatch(/\/\?page=Leads&lead=LXK7Q2$/);
    expect(Object.keys(payload)).not.toContain("lead_type");
    expect(JSON.parse(renderTemplate(ergoflixTemplate("rollator", { exclusive: false }), values))).toMatchObject({ wheelchair_type: "Rollator", exclusive: "false" });
  });

  it("Link zum Reklamieren: Adresse der Software, Lead-Nummer sicher kodiert", () => {
    expect(leadCancelLink("AB 12", "https://leads.beispiel.invalid/")).toBe("https://leads.beispiel.invalid/?page=Leads&lead=AB%2012");
    expect(PLACEHOLDERS).toContain("cancel_link"); expect(PLACEHOLDERS).toContain("unit_price");
  });

  it("Kategorien: alle Felder von ergoflix, Namen und Erkennung vorhandener Kategorien", () => {
    expect(ERGOFLIX_FIELDS.map((field) => field.fieldKey)).toEqual(["groesse", "gewicht_kg", "geburtsdatum", "pflegegrad", "rezept_krankenkasse", "probefahrt_gewuenscht", "modelle_schulung", "versicherung", "krankenkasse"]);
    expect(ERGOFLIX_FIELDS.find((field) => field.fieldKey === "pflegegrad")?.options).toEqual(["kein", "1", "2", "3", "4", "5", "beantragt"]);
    expect(ERGOFLIX_FIELDS.find((field) => field.fieldKey === "modelle_schulung")?.fieldType).toBe("ja_nein");
    expect(ERGOFLIX_CATEGORIES.map((item) => item.name)).toEqual(["Elektrorollstühle", "Rollatoren"]);
    expect(ergoflixProductOf("Elektrorollstuhl")).toBe("elektrorollstuhl"); expect(ergoflixProductOf("E-Rollstühle")).toBe("elektrorollstuhl"); expect(ergoflixProductOf("Rollatoren")).toBe("rollator"); expect(ergoflixProductOf("Photovoltaik")).toBeNull(); expect(ergoflixProductOf("Rollstuhl")).toBeNull();
  });
});

describe("v515 Testlead und Feldnamen", () => {
  it("Testlead: Beispielwerte passend zur Art des Feldes", () => {
    expect(testFieldValue({ fieldKey: "groesse", fieldType: "zahl", label: "Körpergröße (cm)" })).toBe("175");
    expect(testFieldValue({ fieldKey: "gewicht_kg", fieldType: "zahl", label: "Gewicht (kg)" })).toBe("80");
    expect(testFieldValue({ fieldKey: "geburtsdatum", fieldType: "datum" })).toBe("14.03.1952");
    expect(testFieldValue({ fieldKey: "termin", fieldType: "datum" }, new Date(2026, 11, 15))).toBe("22.12.2026");
    expect(testFieldValue({ fieldKey: "rezept", fieldType: "ja_nein", options: ["Ja", "Nein"] })).toBe("Ja");
    expect(testFieldValue({ fieldKey: "pflegegrad", fieldType: "auswahl", options: ["kein", "1", "2", "3"] })).toBe("3");
    expect(testFieldValue({ fieldKey: "dach", fieldType: "auswahl", options: ["Satteldach", "Flachdach"] })).toBe("Satteldach");
    expect(testFieldValue({ fieldKey: "krankenkasse", fieldType: "text", label: "Krankenkasse" })).toBe("Beispiel Krankenkasse");
    const admin = read("./integration-admin.ts");
    expect(admin).toContain("metadata[field.fieldKey] = testFieldValue(field)"); expect(admin).toContain('unit_price: "0.00" /* Testlead: wird nicht berechnet */');
  });

  it("Umlaute in Feldnamen werden umgeschrieben statt verschluckt", () => {
    expect(fieldKeyFromText("Größe")).toBe("groesse"); expect(fieldKeyFromText("Gewicht (kg)")).toBe("gewicht_kg"); expect(fieldKeyFromText("Probefahrt gewünscht")).toBe("probefahrt_gewuenscht"); expect(fieldKeyFromText("Straße")).toBe("strasse");
    expect(typedFieldKey("Größe ")).toBe("groesse_");
    expect(read("../client/src/components/LeadCategoryBuilder.tsx")).toContain("const normalized = fieldKeyFromText(value);");
    expect(read("../client/src/components/LiveCategories.tsx")).toContain("fieldKey: typedFieldKey(event.target.value)");
  });
});

describe("v515 Drei Versuche im Abstand von 5 Minuten", () => {
  it("Vermerk am Lead: lesen, anzeigen, Texte", () => {
    const meta = { assignedOrderId: 9, quickRetry: { orderId: 9, since: "2026-12-15T10:00:00.000Z", tries: 1, next: "2026-12-15T10:05:00.000Z", buyerName: "Beispiel GmbH" } };
    expect(quickRetryOf(meta)).toMatchObject({ orderId: 9, tries: 1, next: "2026-12-15T10:05:00.000Z" });
    expect(quickRetryOf(meta, 8)).toBeNull();
    const info = retryInfoOf(meta, "genehmigt");
    expect(info?.kind).toBe("kurz"); expect(info?.short).toBe("neuer Versuch 11:05 (2/3)");
    expect(retryInfoOf(meta, "zugewiesen")).toBeNull();
    expect(quickRetryNote({ tries: 1, next: "2026-12-15T10:05:00.000Z", buyerName: "Beispiel GmbH" })).toBe("Der Lead kam bei Beispiel GmbH nicht an (Versuch 1 von 3). Die Software versucht es um 11:05 Uhr noch einmal – Regel der Schnittstelle: höchstens 3 Versuche im Abstand von 5 Minuten.");
    expect(quickRetryNote({ tries: 3, next: null, buyerName: "" })).toContain("auch beim 3. Versuch nicht an");
    expect(QUICK_RETRY_TRIES).toBe(3); expect(QUICK_RETRY_MINUTES).toBe(5);
  });

  it("ist an Auslieferung, Zeitplaner und Minutentakt angeschlossen", () => {
    const pipeline = read("./lead-pipeline.ts"); const scheduler = read("./delivery-scheduler.ts"); const endpoints = read("./outbound-endpoints.ts");
    expect(endpoints).toContain("retryPolicy === QUICK_RETRY_POLICY");
    expect(pipeline).toContain("const refusedAs = quickHere && !duplicateAnswer ? null :"); // v516: eine ausdrückliche Dublette bleibt eine Dublette
    expect(pipeline).toContain("await noteQuickRetry(db, tenantId, lead.id, quickFailure, now, input.actorUserId != null)");
    expect(scheduler).toContain('if (lead.status !== "vorab_abgelehnt" && quickRetryOf(lead.metadata, orderId)?.next) { summary.skipped += 1; continue; }');
    expect(scheduler).toContain("const quick = await runQuickRetries(db)");
    expect(existsSync(new URL("../drizzle/0153_schnittstelle_kurz_wiederholen.sql", import.meta.url))).toBe(true);
    expect(read("../drizzle/0153_schnittstelle_kurz_wiederholen.sql")).toContain("ALTER TABLE `deliveryEndpoints` ADD `retryPolicy` varchar(16) NULL;");
    expect(JSON.parse(read("../drizzle/meta/_journal.json")).entries.find((entry: { tag: string }) => entry.tag === "0153_schnittstelle_kurz_wiederholen")).toMatchObject({ idx: 153 }); // v525: danach kommt 0154
    expect(read("../drizzle/schema.ts")).toContain('retryPolicy: varchar("retryPolicy", { length: 16 })');
    expect(read("./routers.ts")).toContain('retryPolicy: z.enum(["kurz"]).nullable().optional()');
    expect(read("../client/src/components/IntegrationTab.tsx")).toContain('label="Bei einem Fehler: 3 Versuche im Abstand von 5 Minuten"');
  });
});

describe("v515 Fenster „ergoflix einrichten“", () => {
  const fakeApi = () => {
    const state = { categories: [{ id: 1, name: "Photovoltaik", shortcode: "EROLL" }] as Array<{ id: number; name: string; shortcode: string }>, fields: [] as Array<{ categoryId: number; fieldKey: string }>, members: [] as Array<{ membershipId: number; userId: number; company: string; email: string; partnerType: string; status: string }>, orders: [] as Array<{ id: number; name: string; buyerName: string; categoryId: number; status: string; buyerUserId?: number; unitPrice?: number }>, endpoints: [] as Array<Record<string, unknown> & { id: number; categoryId: number; membershipId: number }>, mails: 0 };
    let next = 100;
    const api: ErgoflixApi = {
      listCategories: async () => state.categories.map((row) => ({ ...row })),
      createCategoryFromBuilder: async ({ draft }) => { if (state.categories.some((row) => row.shortcode === draft.shortcode)) throw new Error("Shortcode vergeben"); const id = next += 1; state.categories.push({ id, name: draft.name, shortcode: draft.shortcode }); for (const field of draft.fields) state.fields.push({ categoryId: id, fieldKey: field.fieldKey }); return { categoryId: id }; },
      listCategoryFields: async ({ categoryId }) => state.fields.filter((row) => row.categoryId === categoryId).map((row) => ({ ...row })),
      addCategoryField: async (input) => { state.fields.push({ categoryId: input.categoryId, fieldKey: input.fieldKey }); return { success: true }; },
      listMembers: async () => state.members.map((row) => ({ ...row })),
      createMember: async (input) => { const membershipId = next += 1; state.members.push({ membershipId, userId: membershipId + 1000, company: input.company, email: input.email, partnerType: "käufer", status: "aktiv" }); if (input.welcomeMail) state.mails += 1; return { membershipId, userId: membershipId + 1000 }; },
      listOrders: async () => state.orders.map((row) => ({ ...row })),
      createOrder: async (input) => { const id = next += 1; state.orders.push({ id, name: input.name, buyerName: input.buyerName, categoryId: input.categoryId, status: input.status, unitPrice: input.unitPrice }); return { orderId: id, orderNumber: `ORD-${id}` }; },
      saveOrderWorkspace: async (input) => { const order = state.orders.find((row) => row.id === input.orderId)!; order.buyerUserId = input.buyerUserId as number; return { success: true }; },
      setOrderWorkspaceActive: async (input) => { state.orders.find((row) => row.id === input.orderId)!.status = input.active ? "aktiv" : "pausiert"; return { success: true }; },
      getMemberIntegration: async ({ membershipId }) => ({ endpoints: state.endpoints.filter((row) => row.membershipId === membershipId) as never }),
      saveDeliveryEndpoint: async (input) => { const existing = input.id ? state.endpoints.find((row) => row.id === input.id) : undefined; if (existing) { Object.assign(existing, input); return { id: existing.id }; } const id = next += 1; state.endpoints.push({ ...input, id, membershipId: input.membershipId as number, categoryId: input.categoryId as number }); return { id }; },
    };
    return { api, state };
  };
  const input = { url: "https://hook.beispiel.invalid/abc", price: 45, contactEmail: "Kontakt@Beispiel.invalid", contactFirstName: "Max", contactLastName: "Muster", exclusive: true, password: "Beispiel-Passwort-12", welcomeMail: true, activate: false };

  it("legt mit einem Klick alles an – Auslieferungen bleiben aus, Schnittstellen mit Vorlage und 3 Versuchen", async () => {
    const { api, state } = fakeApi();
    const result = await setupErgoflix(api, input);
    expect(state.categories.map((row) => [row.name, row.shortcode])).toEqual([["Photovoltaik", "EROLL"], ["Elektrorollstühle", "EROLL2"], ["Rollatoren", "ROLLA"]]);
    expect(state.fields.filter((row) => row.categoryId === result.categories[0].id).map((row) => row.fieldKey)).toEqual(ERGOFLIX_FIELDS.map((field) => field.fieldKey));
    expect(state.members).toEqual([{ membershipId: result.membershipId, userId: result.userId, company: "ergoflix Group GmbH", email: "kontakt@beispiel.invalid", partnerType: "käufer", status: "aktiv" }]);
    expect(state.mails).toBe(1);
    expect(state.orders.map((row) => [row.name, row.status, row.unitPrice, row.buyerUserId])).toEqual([["ergoflix Elektrorollstühle", "pausiert", 45, result.userId], ["ergoflix Rollatoren", "pausiert", 45, result.userId]]);
    expect(state.endpoints).toHaveLength(2);
    expect(state.endpoints[0]).toMatchObject({ url: input.url, method: "POST", enabled: true, omitAutoFields: true, retryPolicy: "kurz", categoryId: result.categories[0].id });
    expect(String(state.endpoints[0].bodyTemplate)).toContain('"wheelchair_type": "Elektrorollstuhl"'); expect(String(state.endpoints[1].bodyTemplate)).toContain('"wheelchair_type": "Rollator"');
    expect(result.steps.every((step) => step.done === "neu")).toBe(true);
    expect(JSON.stringify(result.steps)).not.toContain(input.url); // die Adresse ist vertraulich – nie in Texten
  });

  it("zweimal klicken legt nichts doppelt an – vorhandene Teile werden genommen, die Schnittstellen aktualisiert", async () => {
    const { api, state } = fakeApi();
    await setupErgoflix(api, input);
    const again = await setupErgoflix(api, { ...input, url: "https://hook.beispiel.invalid/neu", activate: true });
    expect(state.categories).toHaveLength(3); expect(state.members).toHaveLength(1); expect(state.orders).toHaveLength(2); expect(state.endpoints).toHaveLength(2);
    expect(state.endpoints.every((row) => row.url === "https://hook.beispiel.invalid/neu")).toBe(true);
    expect(state.orders.every((row) => row.status === "aktiv")).toBe(true);
    expect(again.createdMember).toBe(false);
    expect(again.steps.map((step) => step.done)).toEqual(["da", "da", "da", "da", "da", "geändert", "geändert"]);
  });

  it("eine vorhandene Kategorie bekommt nur die fehlenden Felder von ergoflix", async () => {
    const { api, state } = fakeApi();
    state.categories.push({ id: 50, name: "Rollatoren", shortcode: "ROL" }); state.fields.push({ categoryId: 50, fieldKey: "groesse" }, { categoryId: 50, fieldKey: "eigenes_feld" });
    const result = await setupErgoflix(api, input);
    expect(result.categories.find((item) => item.product === "rollator")).toEqual({ product: "rollator", id: 50, name: "Rollatoren" });
    expect(state.fields.filter((row) => row.categoryId === 50).map((row) => row.fieldKey)).toEqual(["groesse", "eigenes_feld", ...ERGOFLIX_FIELDS.map((field) => field.fieldKey).filter((key) => key !== "groesse")]);
    expect(result.steps[1]).toEqual({ what: "Lead-Kategorie „Rollatoren“ – 8 Felder von ergoflix ergänzt", done: "geändert" });
  });

  it("prüft die Angaben vorher – in Worten", () => {
    expect(ergoflixSetupProblem({ ...input, url: "" })).toContain("Adresse von ergoflix");
    expect(ergoflixSetupProblem({ ...input, url: "http://hook.beispiel.invalid/x" })).toContain("https://");
    expect(ergoflixSetupProblem({ ...input, url: "https://a.invalid/xhttps://b.invalid/y" })).toContain("zwei Adressen");
    expect(ergoflixSetupProblem({ ...input, price: 0 })).toContain("Preis je Lead");
    expect(ergoflixSetupProblem({ ...input, contactEmail: "kein-at" })).toContain("E-Mail");
    expect(ergoflixSetupProblem({ ...input, contactLastName: " " })).toContain("Vor- und Nachname");
    expect(ergoflixSetupProblem(input)).toBeNull();
  });

  it("Passwort für den neuen Zugang ist stark genug", () => {
    for (let round = 0; round < 50; round += 1) expect(validatePasswordStrength(ergoflixPassword())).toBeNull();
    expect(ergoflixPassword()).toHaveLength(16);
  });

  it("Knopf auf der Kundenseite, Link zum Reklamieren im Kundenbereich", () => {
    expect(read("../client/src/components/MemberDirectory.tsx")).toContain('<Plug /> ergoflix einrichten</Button>');
    const customer = read("../client/src/components/CustomerWorkspace.tsx");
    expect(customer).toContain('get("lead")'); expect(customer).toContain("setClaimFor({ id: linkedLead.id, publicId: linkedLead.publicId })");
  });
});

describe("v515 Hilfe", () => {
  it("die Hilfe erklärt ergoflix, Formate, Link zum Reklamieren und die 3 Versuche", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "ergoflix-515")!;
    expect(topic.answer).toContain("seit Version 515"); expect(topic.answer).toContain("Nichts wirkt rückwirkend"); expect(topic.answer).toContain("3 Versuche im Abstand von 5 Minuten");
    for (const said of ["Wie richte ich ergoflix ein?", "Was ist der cancel_link?", "Wie funktionieren Format-Regeln?", "Warum heißt das Feld gr_e?", "Drei Versuche bei Fehler?"]) expect(topic.keys.test(said), said).toBe(true);
    expect(helpAnswer("Wie richte ich ergoflix ein?")).toContain("seit Version 515");
  });
});
