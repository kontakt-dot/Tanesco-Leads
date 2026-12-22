import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NOT_POSSIBLE_PREFIX, STREET_MISSING_REFUSAL, STREET_MISSING_TITLE, buildApiErrorOverview, explainNoBuyer, isStreetMissingNote, leadDataProblems, leadStreetMissing, leadStreetOf, type ApiLeadRow } from "../shared/api-errors";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * Version 545 – Wunsch vom 22.12., 18:45 (Screenshot: ausgelieferter Lead, „Es fehlt: Straße und Hausnummer“):
 * „Ohne Straße und Hausnummer muss der auch bei API Controlling landen als Fehlermeldung.“
 * Alle Namen und Anschriften sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const phone = "+4915112340071";

describe("Version 545 – Straße und Hausnummer sind Pflicht beim Ausliefern", () => {
  it("Regel: der Wert, der beim Käufer ankäme („street“, sonst „strasse“) – leer und Platzhalter zählen als fehlend", () => {
    expect(leadStreetOf({ street: "  Hauptstraße   12 " })).toBe("Hauptstraße 12"); expect(leadStreetMissing({ street: "Hauptstraße 12" })).toBe(false);
    expect(leadStreetOf({ strasse: "Gartenweg 3" })).toBe("Gartenweg 3"); // Name des Dialers
    for (const metadata of [null, undefined, {}, [], { street: "" }, { street: "   " }, { street: "unbekannt" }, { street: "-" }, { street: "<UNKNOWN>" }, { street: 12 }]) expect(leadStreetMissing(metadata)).toBe(true);
    expect(leadStreetMissing({ street: "", strasse: "Gartenweg 3" })).toBe(true); // wie leadTemplateValues: ein leeres „street“ ginge leer raus
  });

  it("API Controlling: der Vermerk wird zu „Angaben fehlen“ mit dem Feld „Straße und Hausnummer“ – nicht zu „Kein Käufer hat den Lead genommen“", () => {
    const note = `${NOT_POSSIBLE_PREFIX}${STREET_MISSING_REFUSAL}`; expect(isStreetMissingNote(note)).toBe(true);
    expect(explainNoBuyer(note)).toEqual({ kind: "daten", title: STREET_MISSING_TITLE, advice: "Ohne Straße und Hausnummer geht der Lead an keinen Käufer. „Korrigieren“ → Straße und Hausnummer eintragen → „Speichern und ausliefern“.", fix: "lead", field: "street" });
    expect(explainNoBuyer("Auslieferung ohne Abnehmer: Nordlicht Energie (Gebiet passt nicht)").kind).toBe("kein_abnehmer"); // alles andere wie bisher
    expect(leadDataProblems({ email: "l.sommer@example.de", phone }, { missing: true })).toEqual([{ field: "street", missing: true, title: "Straße und Hausnummer fehlen.", hint: "Ohne Straße und Hausnummer geht der Lead an keinen Käufer." }]);
    expect(leadDataProblems({ email: "l.sommer@example.de", phone })).toEqual([]); // ohne „missing“ (Download) wie bisher

    const now = new Date("2026-12-22T18:00:00Z");
    const base: ApiLeadRow = { id: 1, publicId: "AAAA1111", firstName: "Laura", lastName: "Sommer", email: "l.sommer@example.de", phone, postcode: "48249", city: "Dülmen", country: "DE", status: "genehmigt", categoryId: 1, supplierName: "OnDialer", metadata: {}, createdAt: new Date("2026-12-22T17:41:00Z") };
    const build = (leads: ApiLeadRow[], notes: Array<{ leadId: number; note: string; occurredAt: Date }> = []) => buildApiErrorOverview({ now, days: 30, leads, events: [], deliveries: [], notes, endpoints: [], integrations: [], categories: [{ id: 1, name: "Photovoltaik" }] });
    // nach dem Versuch: der Vermerk führt
    const tried = build([base], [{ leadId: 1, note, occurredAt: new Date("2026-12-22T17:41:30Z") }]);
    expect(tried.counts).toMatchObject({ open: 1, daten: 1 });
    expect(tried.problems[0]).toMatchObject({ kind: "daten", fix: "lead", field: "street", title: "Straße und Hausnummer fehlen." });
    expect(tried.problems[0].dataProblems.map((item) => item.field)).toEqual(["street"]);
    // schon vor dem Versuch (noch nicht ausgeliefert): vorab gemeldet
    const before = build([base]); expect(before.problems[0]).toMatchObject({ kind: "daten", field: "street", title: "Straße und Hausnummer fehlen." });
    // inzwischen nachgetragen (z. B. im Gespräch): Hinweis auf den neuen Versuch
    const filled = build([{ ...base, metadata: { street: "Hauptstraße 12" } }], [{ leadId: 1, note, occurredAt: new Date("2026-12-22T17:41:30Z") }]);
    expect(filled.problems[0]).toMatchObject({ kind: "daten", title: "Straße und Hausnummer sind jetzt eingetragen.", advice: "„Erneut ausliefern“ schickt den Lead los." });
    expect(filled.problems[0].lead.street).toBe("Hauptstraße 12");
    // mit Straße, ohne Vermerk: nichts
    expect(build([{ ...base, metadata: { strasse: "Gartenweg 3" } }]).problems).toEqual([]);
    // schon ausgeliefert: nichts rückwirkend
    expect(build([{ ...base, status: "zugewiesen" }]).problems).toEqual([]);
  });

  it("Server: kein Lead ohne Straße und Hausnummer an einen Käufer – Lieferkette/Zeitplan/Regeln, direkt an einen Käufer, „Käufer zuordnen“", () => {
    const pipeline = read("./lead-pipeline.ts");
    const core = pipeline.slice(pipeline.indexOf("async function deliverLeadCore("));
    expect(core.indexOf("if (leadStreetMissing(lead.metadata)) throw new Error(STREET_MISSING_REFUSAL);")).toBeGreaterThan(core.indexOf("throw new Error(blockRefusal(blockedBy));"));
    expect(core.indexOf("if (leadStreetMissing(lead.metadata)) throw new Error(STREET_MISSING_REFUSAL);")).toBeLessThan(core.indexOf("const settings = input.settings ?? await loadDeliverySettings(db, tenantId);"));
    expect(pipeline).toContain("export async function noteDeliveryFailure(db: Db, tenantId: number, lead: LeadRow, message: string, actorUserId: number | null) {");
    const direct = read("./direct-delivery.ts");
    expect(direct.indexOf("if (leadStreetMissing(lead.metadata)) { await noteDeliveryFailure(db, tenantId, lead, STREET_MISSING_REFUSAL, input.actorUserId); return fail(STREET_MISSING_REFUSAL); }")).toBeLessThan(direct.indexOf("const handOver = await handOverToBuyerEndpoints("));
    const routers = read("./routers.ts");
    expect(routers).toContain("if (buyer) for (const lead of open.slice()) { if (!ASSIGNABLE_TO_BUYER.has(lead.status) || !leadStreetMissing(lead.metadata)) continue; open.splice(open.indexOf(lead), 1); noStreet += 1; await noteDeliveryFailure(db, tenant.id, lead, STREET_MISSING_REFUSAL, ctx.user.id); }");
    expect(routers).toContain("/** v545: ohne Straße und Hausnummer – nicht zugeordnet */ ...(noStreet ? { noStreet } : {}) };");
  });

  it("Oberfläche: Hinweis im Gespräch und nach „Käufer zuordnen“; Vorschau wie am Server", () => {
    const box = read("../client/src/components/CallLeadData.tsx");
    expect(box).toContain('{!data.delivered && missingKeys.has("street") ? <> <span className="gq-ld-street">Ohne Straße und Hausnummer geht der Lead an keinen Käufer – er steht dann als Fehler unter „API Controlling“.</span></> : null /* v545 */}');
    expect(read("../client/src/components/LiveLeads.tsx")).toContain("keine Straße und Hausnummer – nicht zugeordnet. Nachtragen unter „API Controlling“.");
    const backend = read("../client/src/demo/backend.ts");
    expect(backend).toContain("if (leadStreetMissing(lead.metadata)) fail(STREET_MISSING_REFUSAL); // v545 wie am Server");
    expect(backend).toContain("registerStreetRequired({ store: () => store, statusEvent: (leadId, previous, next, note) => statusEvent(leadId, previous, next, note), procedures });");
    expect(read("../client/src/demo/seed.ts")).toContain('metadata.street = `${["Hauptstraße", "Gartenweg", "Lindenallee", "Bahnhofstraße", "Schillerstraße", "Goethestraße", "Rosenweg", "Bergstraße", "Kirchgasse", "Am Markt"][index % 10]} ${1 + ((index * 13) % 87)}`;');
    expect(read("../client/src/demo/store.ts")).toContain("export const STORE_VERSION = 61;");
  });

  it("Hilfe: „strasse-pflicht-545“ – und „Lead-Daten prüfen“ nennt die Ausnahme", () => {
    const help = HELP_TOPICS.find((item) => item.id === "strasse-pflicht-545")!; expect(help).toBeTruthy();
    for (const question of ["Was passiert ohne Straße und Hausnummer?", "Warum geht ein Lead mit fehlender Hausnummer nicht raus?", "Straße fehlt – wo sehe ich das?"]) expect(help.keys.test(question)).toBe(true);
    expect(help.keys.test("Was passiert, wenn die E-Mail-Adresse fehlt?")).toBe(false);
    expect(helpAnswer("Was passiert ohne Straße und Hausnummer?")).toContain("Straße und Hausnummer sind Pflicht (seit Version 545)");
    expect(HELP_TOPICS.find((item) => item.id === "lead-daten-im-gespraech")!.answer).toContain("Ausnahme seit Version 545: Ohne Straße und Hausnummer geht der Lead an keinen Käufer");
  });
});
