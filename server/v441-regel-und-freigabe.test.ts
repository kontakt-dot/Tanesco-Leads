import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { checkRule, leadFieldFilled, type CheckInput } from "../shared/automation-check";
import { finishBuilderDraft, type BuilderContext } from "../shared/automation-builder";
import { berlinMoment, berlinWallToDate, decisionMoment, defaultPlanInputs, planWindowError, untilText } from "../shared/call-release";
import { QUALITY_MUTATIONS } from "../shared/quality-role";
import { agentMay } from "../shared/agent-role";

/**
 * Version 441 – Wünsche vom 04.12.:
 *  1. „Der Automatisierungsbuilder funktioniert nicht“ → auf die Rückfrage: „Die Regel greift nicht“. Gefunden: Ohne gewählte Kategorie nahm der Builder die
 *     erste der Liste, eine geänderte Kategorie wurde beim Speichern nicht übernommen, und eine Auslieferung ohne die Kategorie des Leads lieferte still an eine
 *     andere. Dazu der Regel-Check.
 *  2. Gespräche: Freigeben / Zur Prüfung / Zurückweisen direkt unter der Memo des Agenten; „Timer“ beim Freigeben → „Beides“: Zeitpunkt anzeigen und
 *     Freigabe planen. Abläufe mit Datenbank: „v441.“; Oberfläche: Vorschau v441. Alle Namen erfunden.
 */
const read = (path: string) => readFileSync(path, "utf8");
const base = (over: Partial<CheckInput> = {}): CheckInput => ({
  categories: [{ id: 1, name: "Treppenlifte" }, { id: 2, name: "Photovoltaik" }],
  fieldsOf: (categoryId) => (categoryId === 1 ? [{ key: "gewicht_kg", label: "Gewicht (kg)" }] : []),
  leadsIn14Days: new Map([[1, 12], [2, 40]]),
  filled: () => ({ filled: 8, of: 12 }),
  orders: [{ id: 7, orderNumber: "ORD-AROUND", status: "aktiv", categoryIds: [1], active: true, hasBuyer: true }, { id: 8, orderNumber: "ORD-WATT", status: "aktiv", categoryIds: [2], active: true, hasBuyer: true }],
  tagIds: new Set([3]), statuses: ["neu", "genehmigt"], callsRunRules: true, runs: { executed: 5, skipped: 1, lastSkipped: null }, ...over,
});
const rule = (over: Record<string, unknown> = {}) => ({ id: 1, status: "aktiv", triggerType: "lead_erstellt", sourceCategoryId: 1, conditions: [{ field: "gewicht_kg", operator: "größer_als", value: "140" }], actionType: "lead_bestellung_zuordnen", actionConfig: { orderId: "7" }, falseActionType: null, falseActionConfig: null, ...over });

describe("Version 441 – Regel-Check", () => {
  it("eine Regel ohne Probleme: was sie in 14 Tagen getan hat", () => {
    const check = checkRule(rule(), base());
    expect(check.problems).toEqual([]);
    expect(check.hints).toEqual(["Letzte 14 Tage: 12 neue Leads in „Treppenlifte“ – die Regel lief 6-mal (5 ausgeführt, 1 übersprungen)."]);
  });

  it("was sie aufhält: pausiert, gelöschte Kategorie, unbekanntes Feld, Auslieferung ohne die Kategorie, fehlender Tag oder Status", () => {
    expect(checkRule(rule({ status: "pausiert" }), base()).problems[0]).toBe("Pausiert – die Regel läuft erst, wenn du sie einschaltest.");
    expect(checkRule(rule({ sourceCategoryId: 99 }), base()).problems).toContain("Die Ausgangs-Kategorie gibt es nicht mehr – bitte in der Regel eine Kategorie wählen.");
    // seit v442: nur „trifft nie zu“, wenn die letzten Leads es auch nicht in ihren Angaben haben
    expect(checkRule(rule({ conditions: [{ field: "Körpergröße", operator: "größer_als", value: "1" }] }), base({ filled: (_, key) => ({ filled: key === "Körpergröße" ? 0 : 8, of: 12 }) })).problems).toEqual(["Das Feld „Körpergröße“ gibt es in „Treppenlifte“ nicht, und es stand bei keinem der letzten 12 Leads in den Angaben – diese Bedingung trifft nie zu."]);
    expect(checkRule(rule({ actionConfig: { orderId: "8" } }), base()).problems).toEqual(["Auslieferung ORD-WATT nimmt keine Leads der Kategorie „Treppenlifte“ (nur Photovoltaik) – bitte dort die Kategorie ergänzen oder eine andere Auslieferung wählen."]);
    expect(checkRule(rule({ actionConfig: {} }), base()).problems).toEqual(["Keine Auslieferung gewählt – bitte in der Regel unter „Offene Auslieferung“ wählen."]);
    expect(checkRule(rule({ falseActionType: "lead_bestellung_zuordnen", falseActionConfig: { orderId: "55" } }), base()).problems).toEqual(["Die gewählte Auslieferung (sonst) gibt es nicht mehr – bitte eine andere wählen."]);
    const closed = base({ orders: [{ id: 7, orderNumber: "ORD-AROUND", status: "erfüllt", categoryIds: [1], active: true, hasBuyer: true }] });
    expect(checkRule(rule(), closed).problems).toEqual(["Auslieferung ORD-AROUND ist erfüllt – sie nimmt keine Leads mehr."]);
    const off = base({ orders: [{ id: 7, orderNumber: "ORD-AROUND", status: "aktiv", categoryIds: [1], active: false, hasBuyer: false }] });
    expect(checkRule(rule(), off).problems).toEqual(["Auslieferung ORD-AROUND ist ausgeschaltet.", "Auslieferung ORD-AROUND hat noch keinen Käufer."]);
    expect(checkRule(rule({ actionType: "lead_tags_setzen", actionConfig: { tagId: "9" } }), base()).problems).toEqual(["Kein Tag gewählt – bitte in der Regel einen wählen."]);
    expect(checkRule(rule({ actionType: "lead_status_aendern", actionConfig: {} }), base()).problems).toEqual(["Kein Status gewählt – bitte in der Regel einen wählen."]);
  });

  it("Hinweise: Feld nie ausgefüllt, keine Leads in der Kategorie, Regel lief nie, Gespräche ohne „Freigeben & verkaufen“, zuletzt übersprungen", () => {
    expect(checkRule(rule(), base({ filled: () => ({ filled: 0, of: 12 }) })).hints[0]).toBe("„Gewicht (kg)“ war bei keinem der letzten 12 Leads aus „Treppenlifte“ ausgefüllt – ohne Wert entscheidet die Regel so, als stünde dort nichts (bei Zahlen: 0).");
    expect(checkRule(rule(), base({ leadsIn14Days: new Map([[2, 40]]) })).hints).toEqual(["In den letzten 14 Tagen kam kein neuer Lead in „Treppenlifte“ – die Regel gilt nur für Leads dieser Kategorie. Die meisten kamen in „Photovoltaik“ (40)."]);
    expect(checkRule(rule(), base({ runs: { executed: 0, skipped: 0, lastSkipped: null } })).hints).toEqual(["Letzte 14 Tage: 12 neue Leads in „Treppenlifte“ – die Regel lief nie (sie läuft, wenn ein Lead neu entsteht)."]);
    expect(checkRule(rule(), base({ callsRunRules: false })).hints).toContain("Leads aus Gesprächen: „Freigeben & verkaufen“ ist aus – bei ihnen läuft keine Regel.");
    expect(checkRule(rule(), base({ runs: { executed: 1, skipped: 1, lastSkipped: "Bedingungen nicht erfüllt; kein Negativzweig konfiguriert." } })).hints).toContain("Zuletzt übersprungen: Bedingungen nicht erfüllt; kein Negativzweig konfiguriert.");
  });

  it("Feld ausgefüllt? wie die Regel es liest: Fachfelder aus den Angaben, dazu Name, PLZ, Ort …", () => {
    expect(leadFieldFilled({ metadata: { gewicht_kg: "150 kg" } }, "gewicht_kg")).toBe(true);
    expect(leadFieldFilled({ metadata: { gewicht_kg: " " } }, "gewicht_kg")).toBe(false);
    expect(leadFieldFilled({ metadata: null, postcode: "10115" }, "postcode")).toBe(true);
  });

  it("der Builder sagt gleich, wenn die Auslieferung die Kategorie der Regel nicht nimmt", () => {
    const context: BuilderContext = { fields: [{ key: "postcode", label: "PLZ" }], orders: [{ id: 8, orderNumber: "ORD-WATT", name: "Wattfox", buyerName: "Wattfox GmbH", categories: ["Photovoltaik"] }], tags: [], statuses: ["neu"], categories: [{ id: 1, name: "Treppenlifte" }] };
    const done = finishBuilderDraft({ actionType: "lead_bestellung_zuordnen", actionConfig: { orderId: "8" }, conditions: [] }, context, "Alle an Wattfox", "Treppenlifte");
    expect(done.actionConfig).toEqual({ orderId: "8" });
    expect(done.notes).toEqual(["Die Auslieferung ORD-WATT nimmt keine Leads der Kategorie „Treppenlifte“ (nur Photovoltaik) – bitte dort die Kategorie ergänzen oder eine andere Auslieferung wählen."]);
  });

  it("die Ursachen sind behoben: Kategorie wird gespeichert, Builder ohne stille erste Kategorie, Auslieferung ohne die Kategorie liefert nicht woandershin", () => {
    const routers = read("server/routers.ts");
    expect(routers).toContain("sourceCategoryId: z.number().int().positive().optional(), targetCategoryId: z.number().int().positive().optional(),");
    expect(routers).toContain("automationRuleChecks: leadopsProcedure.query(");
    const routing = read("client/src/components/LiveRouting.tsx");
    expect(routing).toContain("sourceCategoryId: data.sourceCategoryId || undefined, targetCategoryId: data.targetCategoryId,");
    expect(routing).toContain("createRuleFromBuilder.mutateAsync(request).then(() => true, () => false)");
    const builder = read("client/src/components/AutomationBuilder.tsx");
    expect(builder).not.toContain("categories[0]?.id"); expect(builder).toContain("disabled={description.trim().length < 12 || !source || isBuilding}");
    expect(read("client/src/components/AutomationWorkspace.tsx")).toContain("onClick={() => onSave()}>Regel speichern</Button>"); // nie das Klick-Ereignis als „einschalten“
    expect(read("server/lead-pipeline.ts")).toContain("throw new Error(`Die zugeordnete Auslieferung ${assigned.order.orderNumber} nimmt keine Leads der Kategorie „${categoryName}“");
  });
});

describe("Version 441 – Zeitpunkt der Entscheidung und Freigabe planen", () => {
  const now = new Date("2026-12-04T11:52:00Z"); // Freitag, 12:52 Uhr in Deutschland

  it("Zeitpunkt in deutscher Zeit – „Freitag, 4. Dezember 2026 um 12:52 Uhr“; Restzeit als Timer", () => {
    expect(berlinMoment(now)).toBe("Freitag, 4. Dezember 2026 um 12:52 Uhr");
    expect(berlinMoment("2026-07-06T06:00:00Z")).toBe("Montag, 6. Juli 2026 um 08:00 Uhr"); // Sommerzeit
    expect(untilText(new Date(now.getTime() + 2 * 86_400_000 + 19 * 3_600_000), now)).toBe("in 2 Tagen 19 Std");
    expect(untilText(new Date(now.getTime() + 3 * 3_600_000 + 5 * 60_000), now)).toBe("in 3 Std 5 Min");
    expect(untilText(new Date(now.getTime() + 4 * 60_000), now)).toBe("in 4 Min");
    expect(untilText(new Date(now.getTime() + 10_000), now)).toBe("gleich");
  });

  it("Eingabe Tag und Uhrzeit (deutsche Zeit) → Zeitpunkt; Vorschlag morgen 08:00", () => {
    expect(berlinWallToDate("2026-12-07", "08:00").toISOString()).toBe("2026-12-07T07:00:00.000Z");
    expect(berlinWallToDate("2026-07-06", "08:00").toISOString()).toBe("2026-07-06T06:00:00.000Z");
    expect(Number.isNaN(berlinWallToDate("", "08:00").getTime())).toBe(true);
    expect(defaultPlanInputs(now)).toEqual({ date: "2026-12-05", time: "08:00" });
    expect(defaultPlanInputs(new Date("2026-12-31T23:30:00Z"))).toEqual({ date: "2027-01-02", time: "08:00" }); // in Deutschland schon der 1. Januar
  });

  it("geplanter Zeitpunkt: in der Zukunft, höchstens 60 Tage", () => {
    expect(planWindowError(new Date(now.getTime() + 2 * 3_600_000), now)).toBeNull();
    expect(planWindowError(new Date(now.getTime() - 60_000), now)).toBe("Der Zeitpunkt liegt nicht in der Zukunft – zum sofortigen Freigeben „Freigeben“ nehmen.");
    expect(planWindowError(new Date(now.getTime() + 61 * 86_400_000), now)).toBe("Höchstens 60 Tage im Voraus.");
    expect(planWindowError(new Date(NaN), now)).toBe("Bitte Tag und Uhrzeit wählen.");
  });

  it("wann entschieden: neu gespeichert – bei älteren Gesprächen nur die Zeit einer Entscheidung von Hand (nichts nachträglich)", () => {
    expect(decisionMoment({ decidedAt: now, decidedBy: "automatisch" })?.toISOString()).toBe(now.toISOString());
    expect(decisionMoment({ decidedAt: null, reviewedAt: now, decidedBy: "manuell" })?.toISOString()).toBe(now.toISOString());
    expect(decisionMoment({ decidedAt: null, reviewedAt: null, decidedBy: "automatisch" })).toBeNull();
  });

  it("Server, Takt, Rollen und Oberfläche", () => {
    expect(read("drizzle/0142_freigabe_geplant.sql")).toContain("ALTER TABLE `callRecords` ADD `plannedReleaseAt` timestamp NULL;");
    expect(read("server/call-qa.ts")).toContain("decidedAt: decisionAt, /* v441: eine Entscheidung von Hand hebt eine geplante Freigabe auf */ plannedReleaseAt: null,"); // v477: ein Zeitpunkt für beide, weil der Schritt wiederholt werden kann
    expect(read("server/delivery-scheduler.ts")).toContain("runPlannedReleases(db)");
    expect(QUALITY_MUTATIONS.has("planCallRelease")).toBe(true); expect(agentMay("planCallRelease", true)).toBe(false);
    const calls = read("client/src/components/CallQaWorkspace.tsx");
    // die Memo steht direkt über den drei Knöpfen
    const memo = calls.indexOf('{dialer?.note && <div className="gq-memo"'); const row = calls.indexOf('<div className="gq-decide-row">');
    expect(memo).toBeGreaterThan(0); expect(row).toBeGreaterThan(memo); expect(calls.slice(memo, row)).not.toContain("<section");
    expect(calls).toContain("{dialer.note && agentView && <p className=\"gq-dialer-note\"><b>Memo des Agenten</b>");
  });
});
