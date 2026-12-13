import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApiErrorOverview, deliveryOutcome, type ApiEventRow, type ApiLeadRow } from "../shared/api-errors";
import { API_EXPORT_HEAD, API_EXPORT_TAIL, HIDDEN, buildApiErrorExport, maskSecretText, maskSecrets, maskedBody, problemKindLabel, type ApiExportLead } from "../shared/api-error-export";
import { AROUNDHOME_TEMPLATE, aroundhomeTemplateWith } from "../shared/aroundhome";
import { REFUSAL_CAUSES } from "../shared/refusal-analysis";
import { qualityMay } from "../shared/quality-role";
import { agentMay } from "../shared/agent-role";
import { aroundhomePicked, sentPreview } from "./outbound-templates";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * Version 497 (13.12.) – Wunsch: „Ich will, dass ich hier die Absagen auch runterladen kann … dass du den Lead siehst mit allen Infos, alle
 * Antworten, alles, was der Lead halt hat … als Excel oder CSV runterladen und dir dann hier geben, damit du den Fehler beheben kannst.“
 * Alle Namen, Nummern, Adressen und Schlüssel sind erfunden.
 */
const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");
const NOW = new Date("2026-12-13T12:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const PROJECT = "48151"; // erfundene Projekt-ID von Aroundhome
const SOLAR = aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: PROJECT, product_id: "30" });
const LONG = "x".repeat(700);
const AVAILABLE = JSON.stringify({ code: 4, error: "no partner available", detail: LONG, partner_id: Number(PROJECT), token: "abc123geheim" });

const categories = [{ id: 7, name: "Photovoltaik", shortcode: "PV" }, { id: 8, name: "Wärmepumpe", shortcode: "WP" }];
const fields = [
  { categoryId: 7, fieldKey: "stromverbrauch", label: "Stromverbrauch" },
  { categoryId: 7, fieldKey: "dachart", label: "Dachart" },
  { categoryId: 7, fieldKey: "recording", label: "Aufnahme" }, // Gespräch – nie in der Datei
  { categoryId: 7, fieldKey: "opt_in_link", label: "Opt-in-Link" }, // Opt-in – nie in der Datei
];
const meta = { salutation: "Frau", street: "Musterweg 3", stromverbrauch: "4500", dachart: "Satteldach", recording: "https://aufnahme.example.invalid/1.mp3", opt_in_link: "https://optin.example.invalid/1", optInNumber: "OI-4711", agentName: "Test-Agent" };
function lead(id: number, extra: Partial<ApiExportLead> = {}): ApiExportLead {
  return { id, publicId: `TST${id}AB`, categoryId: 7, status: "vorab_abgelehnt", firstName: "Erika", lastName: `Muster${id}`, email: `erika${id}@beispiel.example`, phone: "+49 151 00000000", postcode: "10115", city: "Berlin", country: "DE", supplierName: "Lieferant Test", cost: "10.00", createdAt: ago(600), metadata: meta, buyerName: null, deliveredAt: null, ...extra };
}
const endpoints = [
  { id: 1, buyerName: "Aroundhome Test GmbH", membershipId: 11, host: "api.aroundhome.example" },
  { id: 2, buyerName: "Wattfox Test GmbH", membershipId: 12, host: "api.wattfox.example" },
];
let nextId = 1;
const event = (leadId: number | null, endpointId: number | null, minutesAgo: number, status: number | null, body: string | null, extra: Partial<ApiEventRow> = {}): ApiEventRow => ({ id: nextId++, leadId, integrationId: null, endpointId, eventType: status && status < 300 ? "geliefert" : "abgelehnt", responseStatus: status, responseBody: body, externalReference: null, occurredAt: ago(minutesAgo), ...extra });
const sentFor = (row: ApiExportLead, endpointId: number) => sentPreview({ bodyTemplate: endpointId === 1 ? SOLAR : null, omitAutoFields: false, valueMappings: [] }, row, { name: "Photovoltaik", shortcode: "PV" }, [PROJECT]);

describe("v497: Geheimes steht nie in der Datei", () => {
  it("freier Text: Käufer-Token, Bearer, „token: …“, bekannte Werte (nur ganze Werte)", () => {
    expect(maskSecretText("Authorization: Bearer abcdefghijk123")).toBe(`Authorization: Bearer ${HIDDEN}`);
    expect(maskSecretText("Token fxb_ABCdef123 ungültig")).toBe(`Token fxb_${HIDDEN} ungültig`);
    expect(maskSecretText("token: abc123 abgelaufen")).toBe(`token: ${HIDDEN} abgelaufen`);
    expect(maskSecretText('{"api_key":"k-123","name":"x"}')).toBe(`{"api_key":"${HIDDEN}","name":"x"}`);
    expect(maskSecretText(`Partner ${PROJECT} ist voll`, [PROJECT])).toBe(`Partner ${HIDDEN} ist voll`);
    expect(maskSecretText(`Rufnummer 0${PROJECT}9`, [PROJECT])).toBe(`Rufnummer 0${PROJECT}9`); // Teil einer längeren Zahl bleibt
  });
  it("Daten: Felder mit Zugangs-Namen werden „•••“, alles andere bleibt", () => {
    expect(maskSecrets({ inquiry: { partner_id: 48151, contact: { first_name: "Erika", zip_code: "10115" }, tracking: { subid: "TST1AB" } }, api_key: "k", password: "" }, [PROJECT])).toEqual({ inquiry: { partner_id: HIDDEN, contact: { first_name: "Erika", zip_code: "10115" }, tracking: { subid: "TST1AB" } }, api_key: HIDDEN, password: "" });
    expect(maskSecrets([48151, 10115], [PROJECT])).toEqual([HIDDEN, 10115]);
  });
  it("Antwort des Empfängers: vollständig (nicht nur 600 Zeichen), JSON bleibt JSON, Geheimes verborgen", () => {
    const body = maskedBody(AVAILABLE, [PROJECT]);
    expect(body.length).toBeGreaterThan(700); expect(JSON.parse(body)).toMatchObject({ code: 4, error: "no partner available", partner_id: HIDDEN, token: HIDDEN });
    expect(body).not.toContain(PROJECT); expect(body).not.toContain("abc123geheim");
    expect(maskedBody("y".repeat(6000)).length).toBe(5000); expect(maskedBody(null)).toBe("");
  });
});

describe("v497: Was jetzt an den Empfänger ginge", () => {
  it("Aroundhome: gebaut wie beim Senden, ohne Projekt-ID – mit den Antworten im Fragebogen in Worten", () => {
    const row = lead(1); const sent = sentFor(row, 1);
    const payload = JSON.parse(sent.text) as { inquiry: Record<string, unknown> };
    expect(payload.inquiry.partner_id).toBe(HIDDEN); expect(sent.text).not.toContain(PROJECT);
    expect(payload.inquiry).toMatchObject({ product: { id: 30 }, contact: { first_name: "Erika", last_name: "Muster1", zip_code: "10115" } });
    expect(sent.text).not.toContain("aufnahme.example"); expect(sent.text).not.toContain("OI-4711"); // Gespräch und Opt-in gehen nie mit
    const sheet = aroundhomePicked({ bodyTemplate: SOLAR, valueMappings: [] }, row, { name: "Photovoltaik", shortcode: "PV" });
    expect(sent.questionnaire).toBe(sheet ? sheet.picked.map((item) => `${item.question}: ${item.answer}`).join(" | ") : "");
  });
});

describe("v497: Download der Liste (offene Probleme)", () => {
  it("je Lead: Fehler, volle Antwort, alle Angaben und Antworten (ohne Gespräch und Opt-in), was jetzt rausginge, Verlauf", () => {
    nextId = 1;
    const leads = [lead(1)];
    const events = [event(1, 1, 130, 422, AVAILABLE), event(1, 1, 120, 422, AVAILABLE), event(null, 1, 30, 200, "ok", { externalReference: "healthcheck" })];
    const overview = buildApiErrorOverview({ now: NOW, days: 30, leads: leads as unknown as ApiLeadRow[], events, deliveries: [], notes: [], endpoints: endpoints.map((row) => ({ id: row.id, url: `https://${row.host}/v1`, enabled: true, buyerName: row.buyerName, categoryName: "Photovoltaik", membershipId: row.membershipId, categoryId: 7 })), integrations: [], categories });
    expect(overview.problems.map((problem) => problem.publicId)).toEqual(["TST1AB"]);
    const table = buildApiErrorExport({ scope: "probleme", since: ago(30 * 1440).getTime(), until: Number.POSITIVE_INFINITY, problems: overview.problems, leads, events, endpoints, integrations: [], categories, fields, sentFor, secrets: [PROJECT] });
    expect(table.columns.slice(0, API_EXPORT_HEAD.length)).toEqual([...API_EXPORT_HEAD]); expect(table.columns.slice(-API_EXPORT_TAIL.length)).toEqual([...API_EXPORT_TAIL]);
    expect(table.columns).toEqual(expect.arrayContaining(["Kategorie", "Status", "Vorname", "Nachname", "E-Mail", "Telefon", "Straße", "PLZ", "Ort", "Lieferant", "Stromverbrauch", "Dachart"]));
    expect(table.columns).not.toContain("Aufnahme"); expect(table.columns).not.toContain("Opt-in-Link");
    expect(table.rows).toHaveLength(1); const row = Object.fromEntries(table.columns.map((column, index) => [column, table.rows[0][index]]));
    expect(row["Lead-Nummer"]).toBe("TST1AB"); expect(row.Art).toBe(problemKindLabel(overview.problems[0])); expect(row.Fehler).toBe(overview.problems[0].title);
    expect(row["Empfänger"]).toBe("Aroundhome Test GmbH"); expect(row.Schnittstelle).toBe("api.aroundhome.example"); expect(row["Antwort-Code"]).toBe("422"); expect(row.Versuche).toBe("2");
    expect(row["Antwort des Empfängers"].length).toBeGreaterThan(700); expect(row["Antwort des Empfängers"]).toContain("no partner available");
    expect(row.Stromverbrauch).toBe("4500"); expect(row.Dachart).toBe("Satteldach"); expect(row.Vorname).toBe("Erika");
    expect(row["Daten an den Empfänger (so würden sie jetzt gesendet)"]).toContain(`"partner_id":"${HIDDEN}"`);
    expect(row["Verlauf der Übergaben"].split("\n")).toHaveLength(2); expect(row["Verlauf der Übergaben"]).toMatch(/^\[1\] \d{2}\.\d{2}\.2026 \d{2}:\d{2} · Aroundhome Test GmbH · abgelehnt · 422 · /);
    const all = table.rows[0].join(" ");
    for (const secret of [PROJECT, "abc123geheim", "aufnahme.example", "optin.example", "OI-4711", "Test-Agent"]) expect(all).not.toContain(secret);
  });
});

describe("v497: Download der Absagen", () => {
  nextId = 100;
  const leads = [lead(1), lead(2, { status: "zugewiesen" }), lead(3, { status: "dublette" }), lead(4), lead(5), lead(6, { categoryId: 8 })];
  const events = [
    event(1, 1, 130, 422, AVAILABLE), event(1, 1, 120, 422, AVAILABLE), // A: zweimal von Aroundhome abgelehnt
    event(1, 2, 110, 400, '{"error":"postal_code_not_serviceable"}'), // A: auch von Wattfox – eigene Zeile
    event(2, 1, 100, 422, AVAILABLE), event(2, 1, 90, 200, '{"status":"ok"}'), // B: danach angenommen – keine Absage
    event(3, 2, 80, 409, '{"message":"4032: Sorry, we already know this lead"}'), // C: Dublette
    event(4, 1, 60, 500, '{"error":"internal error"}'), // D: technischer Fehler
    event(5, 1, 50, 422, AVAILABLE, { externalReference: "healthcheck" }), // Probe – zählt nie
    event(6, 1, 40, 422, AVAILABLE), // F: andere Kategorie
    event(1, 1, 20_000, 422, AVAILABLE), // vor dem Zeitraum
  ];
  const build = (categoryIds: number[] | null = null) => buildApiErrorExport({ scope: "absagen", since: ago(10_000).getTime(), until: Number.POSITIVE_INFINITY, categoryIds, leads, events, endpoints, integrations: [], categories, fields, sentFor, secrets: [PROJECT] });
  const rowsOf = (table: ReturnType<typeof build>) => table.rows.map((cells) => Object.fromEntries(table.columns.map((column, index) => [column, cells[index]])));

  it("je Lead und Käufer die letzte Antwort, die neueste oben; angenommen, Proben und Zeiten vor dem Zeitraum zählen nicht", () => {
    expect(deliveryOutcome(events[5])).toBe("dublette");
    const rows = rowsOf(build());
    expect(rows.map((row) => `${row["Lead-Nummer"]}|${row["Empfänger"]}|${row.Art}`)).toEqual(["TST6AB|Aroundhome Test GmbH|Abgelehnt", "TST4AB|Aroundhome Test GmbH|Technischer Fehler", "TST3AB|Wattfox Test GmbH|Dublette", "TST1AB|Wattfox Test GmbH|Abgelehnt", "TST1AB|Aroundhome Test GmbH|Abgelehnt"]);
    const aroundhome = rows[4];
    expect(aroundhome.Fehler).toBe(REFUSAL_CAUSES.kein_partner.label); expect(aroundhome["Was tun"]).toBe(REFUSAL_CAUSES.kein_partner.hint); expect(aroundhome.Versuche).toBe("2"); expect(aroundhome["Antwort-Code"]).toBe("422");
    expect(rows[3].Fehler).toBe(REFUSAL_CAUSES.gebiet.label); expect(rows[2].Fehler).toBe("Der Käufer kennt den Kontakt schon.");
    expect(aroundhome["Daten an den Empfänger (so würden sie jetzt gesendet)"]).toContain(`"partner_id":"${HIDDEN}"`); expect(aroundhome.Stromverbrauch).toBe("4500");
    expect(rows.map((row) => row["Verlauf der Übergaben"]).join(" ")).not.toContain("healthcheck");
  });
  it("Lead-Kategorie wie oben auf der Seite", () => {
    expect(rowsOf(build([7])).map((row) => row["Lead-Nummer"])).toEqual(["TST4AB", "TST3AB", "TST1AB", "TST1AB"]);
    expect(rowsOf(build([8])).map((row) => row["Lead-Nummer"])).toEqual(["TST6AB"]);
  });
});

describe("v497: Server, Rechte und Oberfläche", () => {
  const routers = read("routers.ts"); const errors = read("api-errors.ts");
  const workspace = read("../client/src/components/ApiErrorsWorkspace.tsx"); const refusals = read("../client/src/components/RefusalPanel.tsx");
  it("Mutation (lange Liste), nur für interne Zugänge, die ändern dürfen – wie „Leads exportieren“", () => {
    expect(routers).toMatch(/exportApiErrors: leadopsProcedure\.input\(z\.object\(\{ scope: z\.enum\(\["probleme", "absagen"\]\)[^\n]*\.mutation\(/);
    expect(routers).toMatch(/const OPERATOR_MUTATIONS = new Set\(\[[^\]]*"exportApiErrors"/);
    expect(/const PARTNER_MUTATIONS[^\n]*exportApiErrors/.test(routers)).toBe(false);
    expect(qualityMay("exportApiErrors", true, { leads: true })).toBe(false); expect(agentMay("exportApiErrors", true)).toBe(false);
  });
  it("Server: dieselbe Rechnung wie die Vorschau, ohne Zeitraum die letzten 30 Tage, nichts wird gesendet", () => {
    expect(errors).toContain("export async function apiErrorExport("); expect(errors).toContain("buildApiErrorExport({"); expect(errors).toContain("sentPreview(endpoint, row,");
    expect(errors).toMatch(/new Date\(now\.getTime\(\) - 30 \* 86_400_000\)/);
    const body = errors.slice(errors.indexOf("export async function apiErrorExport("), errors.indexOf("/** Zahl für das Menü"));
    expect(body).not.toMatch(/sendToEndpoint|handOverToBuyerEndpoints|\.insert\(|\.update\(/);
  });
  it("Oberfläche: „Herunterladen“ über der Liste (so gefiltert wie dort oder die Auswahl), „Absagen herunterladen“ im Fenster", () => {
    expect(workspace).toContain("const publicIds = scope === \"probleme\" ? (selected.length ? selected : shown.map((problem) => problem.publicId)) : undefined;");
    expect(workspace).toContain('<DownloadMenu label="Herunterladen" menuLabel="Liste herunterladen"');
    expect(workspace).toContain('onDownload={(format) => void download("absagen", format)}');
    expect(refusals).toContain('<DownloadMenu label="Absagen herunterladen"');
  });
  it("Hilfe: erklärt beide Knöpfe, was drinsteht und was nie drinsteht", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "api-fehler-herunterladen")!;
    expect(topic.answer).toContain("seit Version 497"); expect(topic.answer).toContain("„Absagen herunterladen“"); expect(topic.answer).toContain("Nie in der Datei: Gespräch, Aufnahme, Agent, Opt-in und Zugänge");
    for (const said of ["Wie kann ich die Absagen herunterladen?", "API-Fehler als Excel exportieren", "Download der API-Fehler", "abgelehnte Leads als CSV"]) expect(helpAnswer(said), said).toContain("API-Fehler und Absagen herunterladen (seit Version 497)");
  });
});
