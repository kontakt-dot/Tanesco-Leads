import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { CHECK_KEYS, CHECK_LABEL, checkConsentText, checkResult, consentScript, EMPTY_CHECKS, FULL_CHECKS, missingOf, normalizeOptInSettings, statusFromChecks, type OptInChecks } from "../shared/opt-in";
import { buildOptInPdf, type ProofOptIn } from "../shared/opt-in-pdf";
import { builderFieldKey, finishBuilderDraft, numericConditionFrom, orderFromDescription, splitOtherwise, STANDARD_RULE_FIELDS, type BuilderContext } from "../shared/automation-builder";
import { deleteQuestion } from "../client/src/components/RawDataWorkspace";
import { computeOrderDistribution, ORDER_PICK_FIGURES, orderPickNote, orderRowKey, type OrderDistributionEvent } from "./statistics";
import { conditionsMatch, numericValue } from "./routing";

/**
 * Version 430 (02.12.) – Wünsche:
 *  „bau die Opt-ins so um, dass nur die Felder, die fehlen, auch tatsächlich im Opt-in dabei stehen – passe das an die Vorgaben der Bundesnetzagentur an“ ·
 *  „das Anklicken der Zahlen wie Dubletten etc. bei der Bestellverteilung?“ · „entferne hier das ‚(Ausliefern)‘ in Klammern“ · „Schatten nach unten auch im hellen Modus“ ·
 *  „mach bei Team auch die Kacheln- und Listen-Funktion“ · „ich hab dem Builder erklärt, welcher Auslieferung er es zuordnen soll – es greift nicht“ ·
 *  „liefer alle Leads, die über 140 kg wiegen, an Around[home], wenn nicht, dann an Wattfox – er wählt nichts aus“ · „beide Builder sollen gleich starten“.
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");
const component = (name: string) => read(`../client/src/components/${name}`);
const settings = normalizeOptInSettings({ companyName: "Beispiel Leads GbR", companyAddress: "Musterweg 1, 12345 Musterstadt", revokeEmail: "widerruf@beispiel.test", privacyUrl: "https://beispiel.test/datenschutz" });
const values = { now: new Date("2026-12-02T15:20:00Z"), name: "Erna Erfunden", firstName: "Erna", phone: "0171 0000000", city: "Musterstadt", category: "Wärmepumpe", buyerName: "Sonnenfeld Haustechnik, Musterstadt" };
const spoken = (script = consentScript(settings, values)) => `${script.steps[0].text}\nKunde: Ja.\n${script.steps[1].text}\nKunde: Ja, einverstanden.\n${script.steps[2].text}`;
const expectAll = { buyerName: values.buyerName, companyName: settings.companyName, customerName: values.name, category: values.category };

describe("Version 430 – Opt-in: Prüfpunkte nach der Bundesnetzagentur", () => {
  it("zehn Pflichtbestandteile: vier neu (Datum und Uhrzeit, Name des Kunden, unsere Firma, Leistung) – die sechs bisherigen behalten ihren Namen", () => {
    expect([...CHECK_KEYS]).toEqual(["aufnahme", "datum", "name", "anrufer", "leistung", "firma", "zweck", "kanaele", "widerruf", "ja"]);
    expect(CHECK_LABEL).toMatchObject({ aufnahme: "Zustimmung zur Aufnahme", datum: "Datum und Uhrzeit genannt", name: "Name des Kunden genannt", anrufer: "Unsere Firma genannt", leistung: "Leistung genannt (z. B. Photovoltaik)", firma: "Fachbetrieb genannt", zweck: "Zweck (Anfrage und Weitergabe)", kanaele: "Kanäle (Telefon, E-Mail)", widerruf: "Widerrufshinweis", ja: "Eindeutiges „Ja“" });
    const checks = checkConsentText(spoken(), expectAll); expect(CHECK_KEYS.every((key) => checks[key] === true)).toBe(true); expect(statusFromChecks(checks)).toBe("gueltig"); expect(missingOf(checks)).toEqual([]);
  });
  it("findet, was fehlt: ohne Datum und Uhrzeit, anderer Name, andere Firma, andere Leistung – „Fotovoltaik“ zählt als Photovoltaik", () => {
    const script = consentScript(settings, values); const withoutDate = spoken(script).replace(/Heute ist der .+? Uhr\. /, ""); expect(withoutDate).not.toContain("Heute ist der");
    expect(missingOf(checkConsentText(withoutDate, expectAll))).toEqual(["Datum und Uhrzeit genannt"]);
    expect(missingOf(checkConsentText(spoken(), { ...expectAll, customerName: "Otto Anders" }))).toEqual(["Name des Kunden genannt"]);
    expect(missingOf(checkConsentText(spoken(), { ...expectAll, companyName: "Ganz Andere AG" }))).toEqual(["Unsere Firma genannt"]);
    expect(missingOf(checkConsentText(spoken(), { ...expectAll, category: "Photovoltaik" }))).toEqual(["Leistung genannt (z. B. Photovoltaik)"]);
    const pv = consentScript(settings, { ...values, category: "Fotovoltaik" }); expect(checkConsentText(spoken(pv), { ...expectAll, category: "Photovoltaik" }).leistung).toBe(true);
    expect(checkConsentText(spoken(), { ...expectAll, companyName: "HausKompass" }).anrufer).toBe(false);
    expect(checkConsentText(`${spoken()} Haus Kompass`, { ...expectAll, companyName: "HausKompass GbR" }).anrufer).toBe(true); // zusammengeschrieben oder getrennt
  });
  it("ohne Abschrift nichts prüfbar: Status „offen“, nichts „fehlt“ (bis v429: unvollständig mit allen sechs Punkten)", () => {
    const none = checkConsentText("", expectAll); expect(none).toEqual(EMPTY_CHECKS); expect(statusFromChecks(none)).toBe("offen"); expect(missingOf(none)).toEqual([]);
    expect(checkResult({ kind: "sprache", checks: none, missing: [], source: { via: "gespraech" }, hasTranscript: false })).toMatchObject({ state: "nicht_pruefbar", missing: [], text: "Nicht prüfbar – keine Abschrift des Gesprächs" });
  });
  it("ältere Nachweise: was damals nicht geprüft wurde, fehlt nicht; aus einem Gespräch ohne Abschrift steht „Nicht prüfbar“ statt aller sechs Punkte", () => {
    const oldSix = { aufnahme: true, firma: true, zweck: true, kanaele: true, widerruf: true, ja: true, by: "regeln" } as OptInChecks;
    expect(missingOf(oldSix)).toEqual([]); expect(statusFromChecks(oldSix)).toBe("gueltig"); expect(checkResult({ kind: "sprache", checks: oldSix, missing: [], hasTranscript: true, source: { via: "dialer" } }).state).toBe("vollstaendig");
    const oldEmpty = { aufnahme: false, firma: false, zweck: false, kanaele: false, widerruf: false, ja: false, by: "regeln" } as OptInChecks;
    const stored = ["Zustimmung zur Aufnahme", "Fachbetrieb genannt", "Zweck (Anfrage und Weitergabe)", "Kanäle (Telefon, E-Mail)", "Widerrufshinweis", "Eindeutiges „Ja“"];
    expect(checkResult({ kind: "sprache", checks: oldEmpty, missing: stored, hasTranscript: false, source: { via: "gespraech" } })).toMatchObject({ state: "nicht_pruefbar", missing: [] });
    // Bestätigung des Agenten betrifft nur „Aufnahme“ und „Ja“ – früher standen dabei alle übrigen Punkte als fehlend da
    const agentOld = { aufnahme: true, firma: false, zweck: false, kanaele: false, widerruf: false, ja: false, by: "agent" } as OptInChecks;
    expect(checkResult({ kind: "sprache", checks: agentOld, missing: stored.slice(1), hasTranscript: false, source: { via: "dialer" } })).toMatchObject({ state: "fehlt", missing: ["Eindeutiges „Ja“"], text: "Fehlt: Eindeutiges „Ja“", by: "Bestätigung des Agenten" });
    expect(checkResult({ kind: "sprache", checks: { aufnahme: true, ja: true, by: "agent" }, missing: [], hasTranscript: false, source: { via: "dialer" } }).state).toBe("agent");
  });
  it("Anzeige: nur, was fehlt – sonst ein Satz; SMS wartet auf den Klick; Formular mit eigenem Hinweis", () => {
    const missing = checkConsentText(spoken().replace("Kunde: Ja, einverstanden.", "Kunde: Mhm."), expectAll);
    expect(checkResult({ kind: "sprache", checks: missing, missing: missingOf(missing), hasTranscript: true, source: { via: "dialer" } })).toMatchObject({ state: "fehlt", text: "Fehlt: Eindeutiges „Ja“", by: "Regelprüfung" });
    expect(checkResult({ kind: "sprache", checks: FULL_CHECKS("ki"), missing: [], hasTranscript: true, source: { via: "dialer" } })).toMatchObject({ state: "vollstaendig", text: "Alle Pflichtbestandteile gefunden", by: "KI-Prüfung der Abschrift" });
    expect(checkResult({ kind: "sms", checks: EMPTY_CHECKS, missing: ["Bestätigung per Klick"] })).toMatchObject({ state: "offen", missing: ["Bestätigung per Klick"], text: "Wartet auf die Bestätigung per Klick" });
    expect(checkResult({ kind: "formular", checks: { ...FULL_CHECKS("regeln"), ja: false }, missing: ["Einwilligungstext oder Häkchen im Formular"] }).text).toBe("Fehlt: Einwilligungstext oder Häkchen im Formular");
  });
  it("Nachweis-PDF: „Fehlt:“ mit nur den fehlenden Punkten, sonst „Alle Pflichtbestandteile gefunden“, ohne Abschrift „Nicht prüfbar“", () => {
    const base: ProofOptIn = { number: "OPT-2026-000430", kind: "sprache", status: "gueltig", grantedTo: "kaeufer", buyerName: values.buyerName, companyName: settings.companyName, consentText: "Einwilligungstext", channels: settings.channels, givenAt: values.now, collectedBy: "Agent Beispiel", source: { via: "dialer" }, recordingUrl: null, recordingStartSec: null, recordingEndSec: null, quote: null, checks: FULL_CHECKS("regeln"), missing: [], hasTranscript: true, warning: null, attest: null, smsPhone: null, smsSentAt: null, confirmedAt: null, confirmIp: null, revokedAt: null, revokeNote: null, usages: [], lastUsedAt: null, retainUntil: null, hash: null, createdAt: values.now };
    const lead = { name: "Erna Erfunden", publicId: "AB12CD34", phone: null, email: null, street: null, postcode: "12345", city: "Musterstadt", category: "Wärmepumpe" }; const company = { name: settings.companyName, address: settings.companyAddress, revokeEmail: settings.revokeEmail, privacyUrl: settings.privacyUrl };
    const text = (optIn: ProofOptIn) => Buffer.from(buildOptInPdf({ optIn, lead, company })).toString("latin1");
    const full = text(base); expect(full).toContain("Alle Pflichtbestandteile gefunden"); expect(full).not.toContain("Fehlt:"); expect(full).not.toContain("Fachbetrieb genannt"); expect(full).not.toContain("erf\\374llt:");
    const gaps = text({ ...base, status: "unvollstaendig", checks: { ...FULL_CHECKS("regeln"), datum: false, ja: false }, missing: ["Datum und Uhrzeit genannt", "Eindeutiges „Ja“"] });
    expect(gaps).toContain("Fehlt:"); expect(gaps).toContain("Datum und Uhrzeit genannt"); expect(gaps).not.toContain("Fachbetrieb genannt"); expect(gaps).not.toContain("Widerrufshinweis");
    const none = text({ ...base, status: "offen", checks: EMPTY_CHECKS, hasTranscript: false, source: { via: "gespraech" } }); expect(none).toContain("Nicht pr"); expect(none).not.toContain("Fehlt:");
  });
  it("Server, Vorschau und Oberfläche: Erwartung mit Name und Leistung, KI-Prüfung mit allen zehn Punkten, ohne Abschrift „offen“; Panel ohne Haken-Liste", () => {
    const server = read("./opt-in.ts");
    expect(server).toContain('"datum":bool,"name":bool,"anrufer":bool,"leistung":bool'); expect(server).toContain("customerName: lead ? nameOf(lead) : null, category: lead ? await categoryName(db, lead.categoryId) : null");
    expect(server).toContain(': { checks: { ...EMPTY_CHECKS }, quote: null };'); expect(server).toContain('"Bitte die Aufnahme anhören oder per SMS bestätigen lassen."');
    expect(server).toContain('const checks: OptInChecks = { aufnahme: input.attest.aufnahme, ja: input.attest.ja, by: "agent" };'); expect(server).toContain('FULL_CHECKS("regeln")');
    const panel = component("OptInPanel.tsx"); expect(panel).toContain("checkResult("); expect(panel).not.toContain("opt-in-checks"); expect(panel).toContain("opt-in-check is-${result.state}");
    expect(read("./call-qa.ts")).toContain("missing: checkResult({ kind: best.kind"); // Schild in der Gesprächsliste
  });
});

describe("Version 430 – Auslieferungsverteilung: Leads hinter den Zahlen", () => {
  const at = (day: number, hour = 10) => new Date(Date.UTC(2026, 11, day, hour));
  const event = (leadId: number, result: string, extra: Partial<OrderDistributionEvent> = {}): OrderDistributionEvent => ({ leadId, orderId: 7, orderNumber: "ORD-430", orderName: "Beispiel PV", buyerName: "Sonnenfeld GmbH", supplierName: "Dialer", categoryId: 1, categoryName: "Photovoltaik", categoryColor: null, chainName: "Auslieferung ORD-430", result, unitPrice: 40, occurredAt: at(2), ...extra });
  const events = [
    event(1, "angenommen"), event(2, "angenommen", { claimId: 91, claimStatus: "offen", claimCreatedAt: at(2, 12) }), event(3, "abgelehnt", { skipReason: "Dublette bei Sonnenfeld GmbH" }),
    event(4, "abgelehnt", { skipReason: "Gebiet passt nicht" }), event(5, "abgelehnt", { duplicateBuyer: "Sonnenfeld GmbH" }), event(6, "reklamiert"),
    event(7, "angenommen", { orderId: null, orderNumber: null, orderName: null, chainName: null, buyerName: "Ohne Auftrag AG" }), event(8, "angenommen", { occurredAt: at(1) /* vor dem Zeitraum */ }),
  ];
  const options = { from: at(2, 0), until: at(2, 23), cancelledLeadIds: new Set([1]) };
  it("jede Zahl der Tabelle hat genau so viele Leads dahinter – je Zeile und für „Gesamt“", () => {
    const { rows, totals } = computeOrderDistribution(events, options); const row = rows.find((item) => item.orderId === 7)!;
    expect(row.key).toBe(orderRowKey(row)); expect(row.key).toBe("7|Sonnenfeld GmbH|Dialer|Auslieferung ORD-430|1");
    const count = (key: string | null, figure: (typeof ORDER_PICK_FIGURES)[number]) => computeOrderDistribution(events, { ...options, pick: { key, figure } }).picked.length;
    const shown = { pushed: row.pushed, duplicates: row.duplicates, refused: row.rejected - row.duplicates, accepted: row.accepted, claims: row.claims, /* v480: „Reklamiert“ = Ausgeliefert − Übrig */ claimed: row.accepted - row.remaining, remaining: row.remaining, cancelled: row.cancelled };
    expect(shown).toEqual({ pushed: 6, duplicates: 2, refused: 1, accepted: 3, claims: 2, claimed: 2, remaining: 1, cancelled: 1 });
    for (const figure of ORDER_PICK_FIGURES) if (figure !== "validated" /* v559: Geld der Plattformen, keine Zahl der Tabelle */) expect(count(row.key, figure), figure).toBe(shown[figure]);
    expect(count(null, "accepted")).toBe(totals.accepted); expect(count(null, "pushed")).toBe(totals.pushed);
    expect(computeOrderDistribution(events, { ...options, pick: { key: row.key, figure: "duplicates" } }).picked.map((item) => item.leadId).sort()).toEqual([3, 5]);
    expect(computeOrderDistribution(events, { ...options, pick: { key: row.key, figure: "refused" } }).picked.map((item) => item.leadId)).toEqual([4]);
    expect(computeOrderDistribution(events, options).picked).toEqual([]); // ohne Wunsch wird nichts mitgeschrieben
  });
  it("Grund je Lead in einfachen Worten", () => {
    const pick = (result: string, extra: Partial<{ skipReason: string | null; claimStatus: string | null; duplicate: boolean }> = {}) => ({ leadId: 1, at: at(2), result, buyerName: "Sonnenfeld GmbH", skipReason: null, claimStatus: null, duplicate: false, rowKey: "x", ...extra });
    expect(orderPickNote(pick("abgelehnt", { duplicate: true }), "duplicates")).toBe("Dublette bei Sonnenfeld GmbH");
    expect(orderPickNote(pick("abgelehnt", { duplicate: true, skipReason: "Dublette bei Sonnenfeld GmbH (Telefon)" }), "duplicates")).toBe("Dublette bei Sonnenfeld GmbH (Telefon)");
    expect(orderPickNote(pick("abgelehnt", { skipReason: "Gebiet passt nicht" }), "refused")).toBe("abgelehnt: Gebiet passt nicht");
    expect(orderPickNote(pick("angenommen", { claimStatus: "in_prüfung" }), "claims")).toBe("Reklamation in Prüfung");
    expect(orderPickNote(pick("reklamiert"), "accepted")).toBe("angenommen, reklamiert"); expect(orderPickNote(pick("angenommen"), "cancelled")).toBe("vom Käufer storniert");
  });
  it("Server, Vorschau und Dashboard: eigene Abfrage, Zahlen als Knöpfe, Fenster mit den Leads (Klick öffnet den Lead)", () => {
    const routers = read("./routers.ts"); expect(routers).toContain("orderDistributionLeads: leadopsProcedure.input(z.object({"); expect(routers).toContain("figure: z.enum(ORDER_PICK_FIGURES)"); expect(routers).toContain("function orderDistributionData("); expect(routers).toContain("async function readOrderDistributionData("); // v555: gleichzeitige Abfragen laden die Auslieferungen einmal
    expect(read("../client/src/demo/backend.ts")).toContain('"leadops.orderDistributionLeads": (input) => {');
    const dashboard = component("LiveDashboard.tsx"); expect(dashboard).toContain('className="db-pick"'); expect(dashboard).toContain("function OrderLeadsDialog("); expect(dashboard).toContain("onOpenLead={(publicId) => { setPick(null); setPage(\"Leads\", \"lead\", publicId); }}");
    expect(dashboard).toContain('onPick={(figure) => openFigure({ rowKey: null, figure, context: "Alle Auslieferungen" })}'); // v481: über openFigure – Abgelehnt führt zu „API-Fehler“, Storno zu „Reklamationen“, sonst das Fenster
    expect(dashboard).toContain('if (state.figure !== "refused" && state.figure !== "cancelled") { setPick(state); return; }');
  });
});

describe("Version 430 – Automatisierungsbuilder: Auslieferung, Sonst-Zweig, echte Felder", () => {
  const context: BuilderContext = {
    fields: [...STANDARD_RULE_FIELDS, { key: "gewicht_kg", label: "Gewicht (kg)" }, { key: "dachart", label: "Dachart", options: ["Satteldach", "Flachdach"] }],
    orders: [{ id: 11, orderNumber: "ORD-2026-0011", name: "Aroundhome Treppenlift", buyerName: "Aroundhome GmbH", categories: ["Treppenlift"] }, { id: 12, orderNumber: "ORD-2026-0012", name: "Wattfox Treppenlift", buyerName: "Wattfox GmbH", categories: ["Treppenlift"] }, { id: 13, orderNumber: "ORD-2026-0013", name: "Nordlicht PV", buyerName: "Nordlicht Solar GmbH", categories: ["Photovoltaik"] }],
    tags: [{ id: 3, name: "Rückruf" }], statuses: ["neu", "genehmigt", "hängend"], categories: [{ id: 1, name: "Treppenlift" }, { id: 2, name: "Photovoltaik" }],
  };
  const wish = "Liefer alle Leads, die über 140 kg wiegen, an Around – wenn nicht, dann an Wattfox";
  it("der Wunsch vom 02.12.: Bedingung auf das Gewichtsfeld, Dann-Zweig Aroundhome, Sonst-Zweig Wattfox – auch wenn die KI keine ID nennt", () => {
    const finished = finishBuilderDraft({ actionType: "lead_bestellung_zuordnen", actionConfig: {}, falseActionType: "lead_bestellung_zuordnen", falseActionConfig: {}, conditions: [{ field: "Gewicht (kg)", operator: "größer_als", value: "140" }] }, context, wish, "Treppenlift");
    expect(finished).toEqual({ conditions: [{ field: "gewicht_kg", operator: "größer_als", value: "140" }], actionConfig: { orderId: "11" }, falseActionType: "lead_bestellung_zuordnen", falseActionConfig: { orderId: "12" }, notes: [] });
    expect(splitOtherwise(wish)).toEqual({ then: "Liefer alle Leads, die über 140 kg wiegen, an Around – ", otherwise: "wenn nicht, dann an Wattfox" });
    expect(numericConditionFrom(wish, context.fields)).toEqual({ field: "gewicht_kg", operator: "größer_als", value: "140" });
  });
  it("IDs nur aus der Liste: ID, Nummer oder Name; unbekannte Auslieferung bleibt leer – mit Hinweis; erfundene Felder werden gemeldet", () => {
    const run = (config: Record<string, unknown>, description = "ordne den Lead zu") => finishBuilderDraft({ actionType: "lead_bestellung_zuordnen", actionConfig: config, conditions: [] }, context, description);
    expect(run({ orderId: 12 }).actionConfig).toEqual({ orderId: "12" }); expect(run({ orderId: "ORD-2026-0013" }).actionConfig).toEqual({ orderId: "13" });
    expect(run({ orderId: "999" }).actionConfig).toEqual({}); expect(run({ orderId: "999" }).notes[0]).toMatch(/^Welche Auslieferung\? Der Builder hat keine eindeutig gefunden/);
    expect(run({}, "an die Auslieferung ORD-2026-0011").actionConfig).toEqual({ orderId: "11" }); expect(run({}, "an Nordlicht").actionConfig).toEqual({ orderId: "13" });
    const odd = finishBuilderDraft({ actionType: "lead_freigeben", conditions: [{ field: "Körpergröße", operator: "größer_als", value: "2" }, { field: "PLZ", operator: "enthält", value: "6xxxx" }] }, context, "x");
    expect(odd.conditions).toEqual([{ field: "Körpergröße", operator: "größer_als", value: "2" }, { field: "postcode", operator: "zwischen", value: "60000|69999" }]); expect(odd.notes).toEqual(["Das Feld „Körpergröße“ gibt es nicht – bitte in der Bedingung ein Feld aus der Liste wählen."]);
    expect(builderFieldKey("Postleitzahl", context.fields)).toBe("postcode"); expect(builderFieldKey("dachart", context.fields)).toBe("dachart"); expect(builderFieldKey("Größe", context.fields)).toBeNull();
    expect(orderFromDescription("an Wattfox oder Aroundhome", context.orders)).toBeNull(); // mehrdeutig → leer
    expect(finishBuilderDraft({ actionType: "lead_tags_setzen", actionConfig: { tagId: "Rückruf" }, conditions: [] }, context, "x").actionConfig).toEqual({ tagId: "3" });
    expect(finishBuilderDraft({ actionType: "lead_status_aendern", actionConfig: { status: "Genehmigt" }, conditions: [] }, context, "x").actionConfig).toEqual({ status: "genehmigt" });
  });
  it("Bedingungen greifen auch mit Einheit („150 kg“) und ohne Rücksicht auf Groß-/Kleinschreibung – leere Felder zählen wie bisher als 0", () => {
    expect([numericValue("150 kg"), numericValue("1.200 kWh"), numericValue("12,5"), numericValue("ca. 3.500,75 €"), numericValue(""), numericValue("1.5")]).toEqual([150, 1200, 12.5, 3500.75, 0, 1.5]);
    const over = [{ field: "gewicht_kg", operator: "größer_als" as const, value: "140" }];
    expect(conditionsMatch({ gewicht_kg: "150 kg" }, over, "alle")).toBe(true); expect(conditionsMatch({ gewicht_kg: "120" }, over, "alle")).toBe(false); expect(conditionsMatch({}, over, "alle")).toBe(false);
    expect(conditionsMatch({ dachart: "Satteldach " }, [{ field: "dachart", operator: "gleich", value: "satteldach" }], "alle")).toBe(true);
    expect(conditionsMatch({ postcode: "60311" }, [{ field: "postcode", operator: "zwischen", value: "60000|69999" }], "alle")).toBe(true);
  });
  it("Server und Vorschau: der Builder bekommt Felder, Auslieferungen, Tags, Status und Kategorien und darf Sonst-Zweig und Auswahl setzen; die Regel öffnet sich danach", () => {
    const routers = read("./routers.ts"); expect(routers).toContain("builderContextText(context)"); expect(routers).toContain("falseActionType: finished.falseActionType"); expect(routers).toContain("actionConfig: { builderSummary: draft.data.summary, ...finished.actionConfig }");
    expect(routers).not.toContain("Erfinde keine IDs, Webhooks, Zugangsdaten, Auslieferungen, Lieferketten oder Tags. Wenn für eine Aktion später eine konkrete Zuordnung nötig ist, verwende trotzdem die passende Aktion ohne Konfiguration");
    expect(read("./automation-builder.ts")).toContain("export async function builderContextFor(");
    const demo = read("../client/src/demo/backend.ts"); expect(demo).toContain("const context = demoBuilderContext(Number(input.sourceCategoryId));"); expect(demo).toContain("notes: finished.notes");
    expect(component("LiveRouting.tsx")).toContain("if (created) editRule(created);");
    expect(component("AutomationWorkspace.tsx")).toContain("label: `Fachfeld · ${field.label}`"); // Fachfelder in der Feldauswahl der Bedingung
  });
});

describe("Version 430 – Builder starten gleich, Team als Kacheln, kleinere Wünsche", () => {
  it("Automatisierungs- und Integrationsbuilder öffnen wie der Kategorien-Builder: Karte mit Knopf, dann Fenster mit „Schließen“ – kein Aufklappen mehr", () => {
    const inline = component("InlineBuilder.tsx"); expect(inline).toContain("function BuilderShell("); expect(inline).not.toContain("ChevronDown"); expect(inline).not.toContain("inline-builder-body");
    expect(inline).toContain('<section className="category-builder builder-shell surface-panel mb-4 overflow-hidden"'); expect(inline).toContain("<AutomationBuilder {...props} bare />"); expect(inline).toContain("<IntegrationBuilder bare");
    expect(component("AutomationBuilder.tsx")).toContain('if (bare) return <div className="automation-builder-bare">{form}</div>;');
  });
  it("Team: Kacheln oder Liste wie bei den Kunden – eigene Merkstelle, Start als Liste", () => {
    const page = component("MemberDirectory.tsx"); expect(page).toContain('const TEAM_VIEW_KEY = "tanesco-team-view"'); expect(page).toContain('{viewSwitch("Ansicht des Teams", "Person")}'); expect(page).toContain('<div className="bn-cards is-team" aria-label="Team als Kacheln">{team.map(cardOf)}</div>');
    expect(page).toContain('const fallback: CustomerView = audience === "team" ? "liste" : "kacheln";');
  });
  it("Lead-Aktion ohne „(Ausliefern)“, Fläche unter den Graphen auch hell, Rohdaten-Rückfrage mit „Leads“, Vorschau-Liste vom Dialer", () => {
    const leads = component("LiveLeads.tsx"); expect(leads).toContain('<option value="order">Auslieferung zuordnen</option>'); expect(leads).not.toContain("(Ausliefern)");
    const css = read("../client/src/bausteine.css"); expect(css).not.toContain("html:not(.dark) .lg-area{display:none}"); expect(css).toContain("html:not(.dark) .lg-area-top{stop-opacity:.2}"); expect(css).toContain(".bn-card-foot{min-height:58px}");
    expect(component("LiveDashboard.tsx")).toContain("AUSLIEFERUNGSVERTEILUNG</span>"); expect(component("LiveDashboard.tsx")).not.toContain("BESTELLVERTEILUNG");
    expect(deleteQuestion({ name: "Liste A", counts: { total: 3, konvertiert: 2 } })).toBe("Liste „Liste A“ mit 3 Kontakten löschen? 2 Kontakte sind schon Leads – diese Leads bleiben unverändert, mit Gesprächen und Lead-Log.");
    expect(deleteQuestion({ name: "Liste B", counts: { total: 1, konvertiert: 1 } })).toBe("Liste „Liste B“ mit 1 Kontakt löschen? 1 Kontakt ist schon ein Lead – dieser Lead bleibt unverändert, mit Gesprächen und Lead-Log.");
    expect(read("../client/src/demo/seed.ts")).toContain('sourceName: "OnDialer", mapping: { auto: "dialer" }');
  });
  it("Hilfe: Opt-in-Prüfung nach der Bundesnetzagentur", () => {
    const answer = helpAnswer("Welche Pflichtbestandteile prüft das Opt-in?"); expect(answer).toContain("Opt-in-Prüfung (seit Version 430 nach den Auslegungshinweisen der Bundesnetzagentur");
    expect(answer).toContain("Nicht prüfbar – keine Abschrift des Gesprächs"); expect(helpAnswer("Was verlangt die Bundesnetzagentur beim Opt-in?")).toContain("Datum und Uhrzeit, Name des Kunden, unsere Firma");
  });
});
