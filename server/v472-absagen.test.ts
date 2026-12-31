import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApiErrorOverview, explainApiError, refusalCause, type ApiEventRow, type ApiLeadRow } from "../shared/api-errors";
import { AROUNDHOME_TEMPLATE, aroundhomeTemplateWith } from "../shared/aroundhome";
import { AROUNDHOME_SOLAR_QUESTIONS, aroundhomeAnswers } from "../shared/aroundhome-questions";
import { groupOrderRows } from "../shared/order-groups";
import { NOTABLE_ABOVE, NOTABLE_MIN_ANSWERED, NOTABLE_MIN_REFUSED, REFUSAL_CAUSES, buildRefusalAnalysis, refusalHour, refusalRegion, refusalWording, type RefusalInput } from "../shared/refusal-analysis";
import { aroundhomePicked } from "./outbound-templates";

/**
 * Version 472 (09.12.) – zwei Aufträge:
 *  1. „Kontrollier mal noch mal wirklich, ob das so ist, ob da irgendwo ein Fehler ist, woran das liegt“ (viele Absagen „kein Partner“ bei Aroundhome):
 *     Aroundhome nennt bei „kein Partner“ zwei Gründe – die Software zeigte beide gleich. Jetzt getrennt, dazu die Auswertung der Absagen.
 *  2. „Mach die Push-Versuche raus, ich will die tatsächlich ausgelieferte Zahl nur sehen … mach die Push-Versuche bei API-Fehler rein …
 *     und mach eine klare Trennlinie beim Dashboard zwischen den Kunden.“
 * Alle Namen und Nummern sind erfunden.
 */
const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");
const AVAILABLE = '{"code":4,"error":"no partner available"}';
const CRITERIA = '{"code":4,"error":"no partner due to response criteria"}';

describe("v472: Aroundhome – „kein Partner“ hat zwei Gründe", () => {
  it("„no partner due to response criteria“: die Antworten des Kunden passen nicht – später noch einmal senden hilft nicht", () => {
    const info = explainApiError({ status: 422, body: CRITERIA });
    expect(info.kind).toBe("abgelehnt");
    expect(info.title).toBe("Die Antworten des Kunden passen zu keinem Fachbetrieb des Empfängers.");
    expect(info.advice).toContain("Später noch einmal senden hilft nicht");
    expect(info.fix).toBe("keine");
  });
  it("„no partner available“ bleibt „gerade kein Platz“ – später noch einmal ausliefern", () => {
    const info = explainApiError({ status: 422, body: AVAILABLE });
    expect(info.title).toBe("Der Empfänger hat gerade keinen Platz für diesen Lead.");
    expect(info.fix).toBe("warten");
  });
  it("Grund als Schlüssel – in derselben Reihenfolge wie die Erklärung", () => {
    expect(refusalCause({ status: 422, body: CRITERIA })).toBe("antworten");
    expect(refusalCause({ status: 422, body: AVAILABLE })).toBe("kein_partner");
    expect(refusalCause({ status: 422, body: '{"error":"Für Aroundhome fehlt: PLZ – nicht gesendet"}' })).toBe("nicht_gesendet");
    expect(refusalCause({ status: 422, body: '{"code":6,"error":"email is blacklisted"}' })).toBe("gesperrt");
    expect(refusalCause({ status: 422, body: '{"code":2,"error":"invalid phone number"}' })).toBe("angabe");
    expect(refusalCause({ status: 400, body: '{"error":"postal_code_not_serviceable"}' })).toBe("gebiet");
    expect(refusalCause({ status: 422, body: '{"code":2,"error":"spam detected"}' })).toBe("sonstiges");
    for (const cause of ["antworten", "kein_partner", "nicht_gesendet", "gesperrt", "angabe", "gebiet", "sonstiges"] as const) expect(REFUSAL_CAUSES[cause].label.length).toBeGreaterThan(5);
  });
});

describe("v472: Bausteine der Auswertung", () => {
  it("Wortlaut: der Satz aus der Antwort – ohne Rufnummer und E-Mail-Adresse, gekürzt", () => {
    expect(refusalWording(CRITERIA)).toBe("no partner due to response criteria");
    expect(refusalWording('{"message":"4032: Sorry, we already know this lead"}')).toBe("4032: Sorry, we already know this lead");
    expect(refusalWording('{"error":"invalid phone number +49 151 4720001 for kunde@beispiel.example"}')).toBe("invalid phone number … for …");
    expect(refusalWording("  Gateway   Timeout ")).toBe("Gateway Timeout");
    expect(refusalWording("x".repeat(400)).length).toBeLessThanOrEqual(140);
    expect(refusalWording(null)).toBe("");
  });
  it("Bundesland aus der PLZ (fehlende Null vorn wird mitgedacht), sonst das Land", () => {
    expect(refusalRegion("48249", "DE")).toBe("Nordrhein-Westfalen");
    expect(refusalRegion("1067", "DE")).toBe("Sachsen");
    expect(refusalRegion("80331", null)).toBe("Bayern");
    expect(refusalRegion("", "DE")).toBe("Ohne PLZ");
    expect(refusalRegion("1010", "AT")).toBe("Österreich");
    expect(refusalRegion("8001", "ch")).toBe("Schweiz");
  });
  it("Uhrzeit in Berlin – Winter- und Sommerzeit", () => {
    expect(refusalHour(new Date("2026-12-09T13:30:00Z"))).toBe("14 bis 16 Uhr");
    expect(refusalHour(new Date("2026-12-09T22:10:00Z"))).toBe("ab 20 Uhr");
    expect(refusalHour(new Date("2026-07-01T07:30:00Z"))).toBe("vor 10 Uhr");
    expect(refusalHour("2026-07-01T08:05:00Z")).toBe("10 bis 12 Uhr");
  });
});

describe("v472: Absagen je Käufer auswerten", () => {
  const consumption = AROUNDHOME_SOLAR_QUESTIONS.find((question) => question.label.includes("jährlicher Stromverbrauch"))!;
  const owner = AROUNDHOME_SOLAR_QUESTIONS.find((question) => question.label.includes("Eigentümer/Entscheider"))!;
  const full = (start: string) => consumption.answers.find((answer) => answer.label.startsWith(start))!.label; // mit dem Zusatz „/ Abschlag …“, wie er gesendet wird
  const sheet = (kwh: string | null) => ({ product: 30, picked: [...(kwh ? [{ question: consumption.label, answer: full(kwh) }] : []), { question: owner.label, answer: "Ja" }] });
  const row = (values: Partial<RefusalInput>): RefusalInput => ({ buyerKey: "m1", buyerName: "Haus Portal GmbH", membershipId: 1, outcome: "angenommen", cause: null, body: '{"id":1}', at: new Date("2026-12-09T09:30:00Z"), postcode: "48249", country: "DE", categoryName: "Photovoltaik", questionnaire: sheet("4.001 - 6.000 kWh"), ...values });
  const refusedRow = (cause: RefusalInput["cause"], values: Partial<RefusalInput> = {}) => row({ outcome: "abgelehnt", cause, body: cause === "antworten" ? CRITERIA : AVAILABLE, ...values });
  const rows: RefusalInput[] = [
    ...Array.from({ length: 18 }, () => row({})),
    // Sachsen am Abend: 5 von 6 abgelehnt („kein Fachbetrieb frei“)
    row({ postcode: "01067", at: new Date("2026-12-09T19:30:00Z") }),
    ...Array.from({ length: 5 }, () => refusedRow("kein_partner", { postcode: "01067", at: new Date("2026-12-09T19:30:00Z") })),
    // Verbrauch bis 3.000 kWh: 4 von 6 abgelehnt („Antworten passen nicht“), einer ohne Antwort
    ...Array.from({ length: 2 }, () => row({ questionnaire: sheet("Bis 3.000 kWh") })),
    ...Array.from({ length: 4 }, () => refusedRow("antworten", { questionnaire: sheet("Bis 3.000 kWh") })),
    refusedRow("kein_partner", { questionnaire: sheet(null) }),
    // Dubletten, ein technischer Fehler, ein zurückgehaltener Lead
    ...Array.from({ length: 3 }, () => row({ outcome: "dublette", body: '{"code":5,"error":"customer already exists"}' })),
    row({ outcome: "fehler", body: "timeout" }),
    row({ outcome: "abgelehnt", cause: "nicht_gesendet", body: '{"error":"Für Aroundhome fehlt: PLZ – nicht gesendet"}' }),
    // zweiter Käufer: alles angenommen bis auf eine Dublette
    ...Array.from({ length: 4 }, () => row({ buyerKey: "m2", buyerName: "Energie Fuchs GmbH", membershipId: 2, questionnaire: null })),
    row({ buyerKey: "m2", buyerName: "Energie Fuchs GmbH", membershipId: 2, outcome: "dublette", body: '{"message":"4032: Sorry, we already know this lead"}', questionnaire: null }),
  ];
  const analysis = buildRefusalAnalysis(rows);
  const first = analysis.buyers[0];

  it("Zahlen je Käufer – wer am meisten ablehnt, steht oben", () => {
    expect(analysis.buyers.map((buyer) => buyer.buyerName)).toEqual(["Haus Portal GmbH", "Energie Fuchs GmbH"]);
    expect(first).toMatchObject({ sent: 36, accepted: 21, duplicates: 3, refused: 11, faults: 1 });
    // Anteil: 10 Absagen des Käufers von 31 Antworten (21 angenommen + 10) – der zurückgehaltene Lead und die Dubletten zählen nicht mit
    expect(first.percent).toBe(32);
    expect(analysis.buyers[1]).toMatchObject({ sent: 5, accepted: 4, duplicates: 1, refused: 0, percent: 0 });
    expect(analysis).toMatchObject({ sent: 41, accepted: 25, duplicates: 4, refused: 11, faults: 1 });
  });
  it("Gründe mit Wortlaut – der häufigste zuerst", () => {
    expect(first.reasons.map((reason) => [reason.cause, reason.count])).toEqual([["kein_partner", 6], ["antworten", 4], ["nicht_gesendet", 1]]);
    expect(first.reasons[0].wordings).toEqual([{ text: "no partner available", count: 6 }]);
    expect(first.reasons[1].label).toBe("Antworten des Kunden passen zu keinem Fachbetrieb");
    expect(first.reasons[1].wordings[0].text).toBe("no partner due to response criteria");
  });
  it("nach Bundesland, Uhrzeit und Antwort – auffällig ist nur, was deutlich über dem Schnitt liegt", () => {
    const saxony = first.regions.find((item) => item.label === "Sachsen")!;
    expect(saxony).toMatchObject({ answered: 6, refused: 5, percent: 83, notable: true });
    expect(first.regions.find((item) => item.label === "Nordrhein-Westfalen")).toMatchObject({ answered: 25, refused: 5, notable: false });
    expect(first.hours.map((item) => item.label)).toEqual(["10 bis 12 Uhr", "ab 20 Uhr"]);
    expect(first.hours[1]).toMatchObject({ answered: 6, refused: 5, notable: true });
    const solar = first.questionnaires[0]; expect(solar).toMatchObject({ product: 30, name: "Solaranlagen", answered: 31 });
    const kwh = solar.questions.find((question) => question.question.includes("Stromverbrauch"))!;
    expect(kwh.answers.map((item) => [item.label, item.answered, item.refused, item.notable])).toEqual([["Bis 3.000 kWh", 6, 4, true], ["4.001 - 6.000 kWh", 24, 5, false], ["Keine Antwort mitgesendet", 1, 1, false]]);
    expect(solar.questions.find((question) => question.question.includes("Eigentümer/Entscheider"))!.answers).toHaveLength(1);
    expect(solar.never.length).toBe(AROUNDHOME_SOLAR_QUESTIONS.length - 2);
    expect(first.notable.map((item) => `${item.area}: ${item.label}`)).toEqual(["Bundesland: Sachsen", "Uhrzeit: ab 20 Uhr", `Antwort: ${kwh.question} – Bis 3.000 kWh`]);
    expect([NOTABLE_MIN_ANSWERED, NOTABLE_MIN_REFUSED, NOTABLE_ABOVE]).toEqual([6, 4, 25]);
  });
  it("ohne Übergaben: leer", () => {
    expect(buildRefusalAnalysis([])).toEqual({ buyers: [], sent: 0, attempts: 0 /* v473 */, accepted: 0, duplicates: 0, refused: 0, faults: 0 });
  });
});

describe("v472: Übersicht „API-Fehler“ liefert die Auswertung mit", () => {
  const now = new Date("2026-12-09T20:00:00Z"); const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const lead = (id: number, values: Partial<ApiLeadRow> = {}): ApiLeadRow => ({ id, publicId: `L${id}`, firstName: "Vor", lastName: `Nach${id}`, email: `lead${id}@beispiel.example`, phone: "+4915114720000", postcode: "48249", city: "Dülmen", country: "DE", status: "vorab_abgelehnt", categoryId: 1, supplierName: "Dialer", metadata: {}, createdAt: ago(600), ...values });
  const event = (id: number, values: Partial<ApiEventRow>): ApiEventRow => ({ id, leadId: 1, integrationId: null, endpointId: 10, eventType: "abgelehnt", responseStatus: 422, responseBody: CRITERIA, externalReference: `L${id}`, occurredAt: ago(60 - id), ...values });
  const base = { now, days: 30, notes: [], deliveries: [], integrations: [], categories: [{ id: 1, name: "Photovoltaik" }, { id: 2, name: "Wärmepumpe" }],
    endpoints: [{ id: 10, url: "https://partner.hausportal.example/api", enabled: true, buyerName: "Haus Portal GmbH", categoryName: "Photovoltaik", membershipId: 77, categoryId: 1 }, { id: 11, url: "https://partner.hausportal.example/api", enabled: true, buyerName: "Haus Portal GmbH", categoryName: "Wärmepumpe", membershipId: 77, categoryId: 2 }],
    leads: [lead(1), lead(2, { postcode: "1067" }), lead(3, { status: "ausgeliefert" }), lead(4, { categoryId: 2 })] };
  const events = [
    event(1, { leadId: 1 }), event(2, { leadId: 2, responseBody: AVAILABLE }), event(3, { leadId: 3, eventType: "geliefert", responseStatus: 200, responseBody: '{"id":4711}' }),
    event(4, { leadId: 4, endpointId: 11, responseBody: '{"code":5,"error":"customer already exists"}' }),
    event(5, { leadId: null, externalReference: "healthcheck", eventType: "geliefert", responseStatus: 200, responseBody: "Erreichbar" }), // Probe der Erreichbarkeit
    event(6, { leadId: null, responseBody: AVAILABLE }), // Testlead ohne Lead
    event(7, { leadId: 3, eventType: "storniert", responseStatus: null, responseBody: "storniert" }),
  ];
  it("beide Schnittstellen eines Käufers zählen zusammen; Proben, Testleads und Stornos zählen nicht", () => {
    const overview = buildApiErrorOverview({ ...base, events, questionnaires: [{ leadId: 1, endpointId: 10, product: 30, picked: [{ question: AROUNDHOME_SOLAR_QUESTIONS[0].label, answer: AROUNDHOME_SOLAR_QUESTIONS[0].answers[0].label }] }] });
    const buyer = overview.refusals!.buyers[0];
    expect(overview.refusals!.buyers).toHaveLength(1);
    expect(buyer).toMatchObject({ key: "m77", buyerName: "Haus Portal GmbH", sent: 4, accepted: 1, duplicates: 1, refused: 2 });
    expect(buyer.reasons.map((reason) => reason.cause).sort()).toEqual(["antworten", "kein_partner"]);
    expect(buyer.regions.map((item) => item.label).sort()).toEqual(["Nordrhein-Westfalen", "Sachsen"]);
    expect(buyer.questionnaires[0]).toMatchObject({ product: 30, answered: 1 }); // nur Lead 1 hat hier einen Fragebogen mitbekommen
    // die Liste der offenen Probleme erklärt die beiden Gründe verschieden
    expect(overview.problems.find((problem) => problem.publicId === "L1")!.title).toContain("Antworten des Kunden passen");
    expect(overview.problems.find((problem) => problem.publicId === "L2")!.title).toContain("keinen Platz");
  });
  it("die Auswahl der Lead-Kategorie gilt auch für die Auswertung", () => {
    const overview = buildApiErrorOverview({ ...base, events, categoryIds: [2] });
    expect(overview.refusals!.buyers[0]).toMatchObject({ sent: 1, duplicates: 1, refused: 0, accepted: 0 });
  });
});

describe("v472: Antworten für den Fragebogen – wie beim Senden", () => {
  const solar = aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "12345", product_id: "30" });
  const lead = (metadata: Record<string, unknown>) => ({ id: 472, publicId: "V472A", firstName: "Erika", lastName: "Beispiel", email: "erika@beispiel.example", phone: "+49 761 4720001", postcode: "79110", city: "Freiburg", country: "DE", metadata, createdAt: new Date("2026-12-09T10:00:00Z") });
  const answer = (picked: Array<{ question: string; answer: string }>, part: string) => picked.find((item) => item.question.includes(part))?.answer ?? null;
  it("aroundhomePicked rechnet nur – Produkt und Antworten wie in der Anfrage", () => {
    const sheet = aroundhomePicked({ bodyTemplate: solar, valueMappings: [] }, lead({ hausart: "Ein-/Zweifamilienhaus", stromverbrauch: "0 - 3.000 kWh", entscheider: "Ja", gespraechsnotiz: "bitte nicht weitergeben" }), { name: "Photovoltaik", shortcode: "PV" })!;
    expect(sheet.product).toBe(30);
    expect(answer(sheet.picked, "Wo möchten Sie die Photovoltaik installieren")).toBe("Ein-/Zweifamilienhaus");
    expect(answer(sheet.picked, "jährlicher Stromverbrauch")).toContain("Bis 3.000 kWh");
    expect(answer(sheet.picked, "Eigentümer/Entscheider")).toBe("Ja");
    expect(JSON.stringify(sheet)).not.toContain("nicht weitergeben");
    expect(aroundhomePicked({ bodyTemplate: '{"email":"{{email}}"}', valueMappings: [] }, lead({}), { name: "Photovoltaik", shortcode: "PV" })).toBeNull();
  });
  const custom = (data: Record<string, unknown>) => Object.fromEntries(Object.entries(data).map(([key, value]) => [`custom_data.${key}`, value]));
  it("Solar: Steht ein Wohnhaus dabei, ist das Haus gemeint", () => {
    const where = (hausart: string) => answer(aroundhomeAnswers(custom({ hausart }), 30).picked, "Wo möchten Sie die Photovoltaik installieren");
    expect(where("Einfamilienhaus mit Einliegerwohnung")).toBe("Ein-/Zweifamilienhaus");
    expect(where("Einfamilienhaus mit Garage")).toBe("Ein-/Zweifamilienhaus");
    expect(where("Garage")).toBe("Sonstiges");
    expect(where("Mehrfamilienhaus")).toBe("Mehrfamilienhaus");
    expect(where("Eigentumswohnung im Zweifamilienhaus")).toBe("Mehrfamilienhaus");
    expect(where("Ein-/Zweifamilienhaus")).toBe("Ein-/Zweifamilienhaus");
    expect(where("Firmengebäude")).toBe("Firmengebäude");
  });
  it("Heizung: Baujahr „vor 1978“ / „nach 2001“ und Wohnhaus mit Einliegerwohnung", () => {
    const year = (baujahr: string) => answer(aroundhomeAnswers({ lead_type: "Wärmepumpe", ...custom({ baujahr }) }, 586).picked, "Baujahr");
    expect(year("vor 1978")).toBe("vor 1978");
    expect(year("1978")).toBe("1978 - 1994");
    expect(year("1985")).toBe("1978 - 1994");
    expect(year("nach 2001")).toBe("2002 - 2024");
    expect(year("1995 - 2001")).toBe("1995 - 2001");
    const house = (gebaeudetyp: string) => answer(aroundhomeAnswers({ lead_type: "Wärmepumpe", ...custom({ gebaeudetyp }) }, 586).picked, "Gebäudetyp");
    expect(house("Einfamilienhaus mit Einliegerwohnung")).toBe("Einfamilienhaus / Zweifamilienhaus");
    expect(house("Ein-/Zweifamilienhaus")).toBe("Einfamilienhaus / Zweifamilienhaus");
    expect(house("Eigentumswohnung")).toBe("Eigentumswohnung");
    expect(house("Doppel-Reihenhaus")).toBe("Doppelhaus / Reihenhaus");
    expect(house("Mehrfamilienhaus")).toBe("Mehrfamilienhaus");
  });
});

describe("v472: Dashboard zeigt nur, was ankam – Push-Versuche stehen unter „API-Fehler“", () => {
  const dashboard = read("../client/src/components/LiveDashboard.tsx");
  it("Spalten der Auslieferungsverteilung: Ausgeliefert, (seit v476 wieder) Dublette und Abgelehnt, Reklamiert, Übrig, Storno, Umsatz", () => {
    const figures = /const ORDER_FIGURES:[^\n]*?\}> = \[([\s\S]*?)\n\];/.exec(dashboard)![1]; // v480: im Typ steht jetzt auch „op?: "−" | "="“
    expect(Array.from(figures.matchAll(/key: "(\w+)", group: "\w+"(?:, op: "[−=]")?, label: "([^"]+)"/g)).map((match) => `${match[1]}=${match[2]}`)).toEqual(["accepted=Ausgeliefert", "duplicates=Dublette", "refused=Abgelehnt", "storno=Storno", "revenue=Umsatz", "quota=diese Woche" /* v527: Kontingent aus „Plattformen“ – v584: ganz rechts */]); // v480: drei Blöcke; v481: ohne Reklamiert und Übrig („Lass Reklamiert weg“)
    const cells = /function OrderFigureCells[\s\S]*?\n}\n/.exec(dashboard)![0];
    expect(cells).not.toContain('figure="pushed"'); expect(cells).toContain('figure="duplicates"'); expect(cells).toContain('figure="refused"'); // v476: Dublette und Abgelehnt wieder im Dashboard
    expect(cells).not.toContain("rate(row.accepted, row.pushed)");
    expect(dashboard).not.toContain("gepusht ·"); expect(dashboard).toContain("<span>ausgeliefert</span>");
    expect(dashboard).toContain('accepted: "Ausgeliefert"');
    expect(dashboard).toContain('setPage("API-Fehler", "fenster", "absagen")'); // v476: öffnet „Absagen auswerten“ als Fenster
  });
  it("Kunden stehen nach dem, was ankam – nicht mehr nach den Push-Versuchen", () => {
    const figures = { rejected: 0, duplicates: 0, claims: 0, claimsOlder: 0, cancelled: 0, remaining: 0, revenue: 0 };
    const row = (key: string, buyerName: string, pushed: number, accepted: number, categoryName = "Photovoltaik") => ({ ...figures, key, orderId: 1, buyerName, supplierName: "Dialer", categoryId: 1, categoryName, pushed, accepted });
    const groups = groupOrderRows([row("a", "Viel Gepusht GmbH", 50, 10), row("b", "Viel Ausgeliefert GmbH", 20, 15, "Wärmepumpe"), row("c", "Viel Ausgeliefert GmbH", 30, 18)]);
    expect(groups.map((group) => group.buyerName)).toEqual(["Viel Ausgeliefert GmbH", "Viel Gepusht GmbH"]);
    expect(groups[0].rows.map((item) => item.key)).toEqual(["c", "b"]);
    expect(groups[0].totals).toMatchObject({ pushed: 50, accepted: 33 });
  });
  it("„API-Fehler“ zeigt die Auswertung der Absagen – seit v476 als eigenes Fenster; die Push-Versuche (v472 bis v475) sind wieder raus", () => {
    const page = read("../client/src/components/ApiErrorsWorkspace.tsx"); const refusals = read("../client/src/components/RefusalPanel.tsx");
    expect(page).not.toContain("PushAttemptsPanel"); expect(existsSync(new URL("../client/src/components/PushAttemptsPanel.tsx", import.meta.url))).toBe(false);
    expect(page).toContain("<RefusalPanel analysis={data?.refusals} loading={overview.isLoading} periodText={periodText} onClose={closeRefusals}"); // v497: dahinter der Download der Absagen
    for (const part of ["Warum abgelehnt?", "Auffällig oft abgelehnt", "Nach Bundesland", "Nach Uhrzeit", "Nach den Antworten des Kunden", "Wortlaut des Käufers"]) expect(refusals).toContain(part);
  });
  it("klare Trennlinie zwischen den Kunden – in der Tabelle und auf dem Handy", () => {
    const css = read("../client/src/bausteine.css");
    expect(css).toContain(".db .db-orders.is-grouped tbody.db-group+tbody.db-group>tr:first-child>td{border-top:2px solid var(--lt-faint);padding-top:17px}");
    expect(css).toContain(".db .order-cards .order-group-head:not(:first-child){margin-top:12px;padding-top:16px;border-top:2px solid var(--lt-faint)}");
    expect(css).not.toContain("tbody.db-group+tbody.db-group>tr:first-child>td{border-top:1px solid");
  });
});
