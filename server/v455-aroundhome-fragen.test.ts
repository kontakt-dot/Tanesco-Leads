import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_DEFAULTS, AROUNDHOME_TEMPLATE, AROUNDHOME_TEST_NOTE, aroundhomeDate, aroundhomeNote, aroundhomePayload, aroundhomeTemplateOptions, aroundhomeTemplateWith, aroundhomeTestTemplate } from "../shared/aroundhome";
import { AROUNDHOME_HEATING_QUESTIONS, AROUNDHOME_QUESTIONNAIRES, AROUNDHOME_SOLAR_QUESTIONS, aroundhomeAnswers } from "../shared/aroundhome-questions";
import { heatPumpCategoryFields, pvCategoryFields } from "./category-fields";
import { leadTemplateValues } from "./outbound-templates";

/**
 * v455 – Wünsche vom 08.12.: „Was ist mit den restlichen Feldern, wie werden die weitergeleitet?“ (Listen von Aroundhome für Solaranlagen und Heizung),
 * Ursprungs-URL https://hauskompass.org/ und im Notizfeld Quelle, telefonische Vorqualifizierung und das Datum der Auslieferung; im Gespräch die
 * Opt-in-Vorschau vor der Freigabe und „Transkript“ / „Vom Dialer gemeldet“ als Klappfenster (zu, Transkript zuerst). Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const NOW = new Date("2026-12-08T10:00:00Z");
const values = (category: { name: string; shortcode: string }, metadata: Record<string, unknown>) => leadTemplateValues({ id: 7, publicId: "API-AB12CD34", firstName: "Jonas", lastName: "Beispiel", email: "jonas.beispiel@example.com", phone: "0170 1234567", postcode: "10115", city: "Berlin", country: "DE", metadata, createdAt: NOW }, category);
const pv = { name: "Photovoltaik", shortcode: "PV" }; const wp = { name: "Wärmepumpe", shortcode: "WP" };
const picked = (category: { name: string; shortcode: string }, product: number, metadata: Record<string, unknown>) => Object.fromEntries(aroundhomeAnswers(values(category, metadata), product).picked.map((item) => [item.question.replace(/^\[[^\]]+\]\s*/, ""), item.text ? `${item.answer} ${item.text}` : item.answer]));
const options = (change: Record<string, string> = {}) => aroundhomeTemplateOptions(aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "98765", ...change }))!;

describe("v455: Fragebögen von Aroundhome", () => {
  it("Listen wie geschickt: Solaranlagen 16 Fragen, Heizung 15 – jede Kennung 32 Zeichen, keine Frage doppelt", () => {
    expect(Object.keys(AROUNDHOME_QUESTIONNAIRES)).toEqual(["30", "586"]);
    expect(AROUNDHOME_SOLAR_QUESTIONS).toHaveLength(16); expect(AROUNDHOME_SOLAR_QUESTIONS.flatMap((question) => question.answers)).toHaveLength(71);
    expect(AROUNDHOME_HEATING_QUESTIONS).toHaveLength(15); expect(AROUNDHOME_HEATING_QUESTIONS.flatMap((question) => question.answers)).toHaveLength(69);
    for (const list of [AROUNDHOME_SOLAR_QUESTIONS, AROUNDHOME_HEATING_QUESTIONS]) { const ids = list.map((question) => question.uuid); expect(new Set(ids).size).toBe(ids.length); for (const question of list) { expect(question.uuid).toMatch(/^[0-9a-f]{32}$/); for (const answer of question.answers) expect(answer.uuid).toMatch(/^[0-9a-f]{32}$/); } }
    expect(AROUNDHOME_SOLAR_QUESTIONS.find((question) => question.label.includes("Dachform"))!.answers[0]).toEqual({ uuid: "0b85f83079ba0135ce533ca82a128a24", label: "Satteldach" });
    expect(AROUNDHOME_HEATING_QUESTIONS[0]).toMatchObject({ uuid: "686c127006fa013567e43ca82a146178", label: "Wann wären Sie bereit die neue Heizung einbauen zu lassen?" });
    expect(AROUNDHOME_SOLAR_QUESTIONS.some((question) => question.label.includes("Beratungstermin"))).toBe(false); // steht nicht in der Liste aus der Slack-Gruppe
  });
  it("Solaranlagen: die Angaben eines Photovoltaik-Leads landen bei den passenden Antworten – Dachfläche als freier Text", () => {
    const answers = aroundhomeAnswers(values(pv, { entscheider: "Ja", umsetzung: "1-3 Monate", stromverbrauch: "4.000 - 6.000 kWh", dachart: "Satteldach", dachalter: "Unter 30 Jahre", dachmaterial: "Bitumen / Teerpappe", hausart: "Ein-/Zweifamilienhaus", stromspeicher: "Weiß nicht", dachflaeche: "ca. 52 qm", bestandsanlage: "Nein", wallbox: "Ja" }), 30);
    expect(Object.fromEntries(answers.picked.map((item) => [item.question.replace(/^\[[^\]]+\]\s*/, "").slice(0, 38), item.answer]))).toEqual({
      "Wie groß ist Ihre nutzbare Dachfläche?": "Dachfläche in Quadratmeteranzahl (Alternativ):", "Wo möchten Sie die Photovoltaik instal": "Ein-/Zweifamilienhaus", "Wie alt ist Ihr Dach?": "Unter 30 Jahre", "Welche Dachform hat Ihr Haus?": "Satteldach",
      "Womit ist ihr Dach gedeckt? (Dachdecku": "Bitumen / Teerpappe", "Haben Sie bereits eine Bestandsanlage?": "Nein", "Handelt es sich bei dem Interessenten ": "Ja", "Wann soll die Photovoltaik installiert": "1-3 Monate",
      "Wie hoch ist Ihr jährlicher Stromverbr": "4.001 - 6.000 kWh / Abschlag zwischen 121€ - 165€ monatlich bzw. 1.401€ - 2.000€ jährlich", "Möchten Sie Ihre Photovoltaik Anlage d": "Weiß nicht",
    });
    expect(answers.questions["feb36d3079b90135e9883ca82a146178"]).toEqual(["0b85f83079ba0135ce533ca82a128a24"]);
    expect(answers.texts).toEqual({ "3f573740b8af012d2fdd38ac6f7d89ab": "52" });
  });
  it("jede Auswahl unserer Photovoltaik-Felder hat eine Antwort bei Aroundhome", () => {
    const map: Record<string, string> = { umsetzung: "Wann soll", stromverbrauch: "Wie hoch", dachart: "Welche Dachform", hausart: "Wo möchten", dachalter: "Wie alt", dachmaterial: "Womit ist", entscheider: "Handelt es sich", bestandsanlage: "Haben Sie bereits", stromspeicher: "Möchten Sie" };
    for (const [key, start] of Object.entries(map)) { const field = pvCategoryFields.find((item) => item.fieldKey === key)!; expect(field, key).toBeTruthy();
      for (const option of (field.options ?? []) as string[]) expect(Object.keys(picked(pv, 30, { [key]: option })).some((question) => question.startsWith(start)), `${key}: ${option}`).toBe(true); }
  });
  it("Solar: Länge x Breite, „weiß nicht“, kWp, Stromkosten statt Verbrauch, Eigentümergemeinschaft, Felder vom Dialer („pv_…“)", () => {
    expect(aroundhomeAnswers(values(pv, { pv_dachflaeche: "10 x 6,5 m" }), 30).texts).toEqual({ "3f526740b8af012d2fdc38ac6f7d89ab": "10 x 6,5" });
    expect(picked(pv, 30, { dachflaeche: "weiß nicht" })).toEqual({ "Wie groß ist Ihre nutzbare Dachfläche? (Adresse erfragen für Berechnung mit Dachflächen Tool)": "Weiß nicht genau" });
    expect(picked(pv, 30, { kwp: "9,8 kWp" })).toEqual({ "Leistung in kWp:": "7 bis 13 kWp" });
    expect(Object.values(picked(pv, 30, { monatliche_stromkosten: "140 €" }))).toEqual(["4.001 - 6.000 kWh / Abschlag zwischen 121€ - 165€ monatlich bzw. 1.401€ - 2.000€ jährlich"]);
    expect(picked(pv, 30, { entscheider: "Ja, Eigentümergemeinschaft" })).toEqual({ "Handelt es sich bei dem Interessenten um den Eigentümer/Entscheider?": "Ja, Eigentümergemeinschaft", "Sind Sie alleiniger Eigentümer der Immobilie?": "Nein, Eigentümergemeinschaft" });
    expect(Object.values(picked(pv, 30, { hausart: "Mehrfamilienhaus", stromverbrauch: "18.000 kWh" }))).toEqual(["Mehrfamilienhaus", "[nur MFH/Gewerbe] bis 20.000 kWh - z.B. kleines Büro"]);
  });
  it("nur was eindeutig passt: „Ja“ beim Bestand, „Ziegel“ oder Unbekanntes geht nicht mit", () => {
    expect(picked(pv, 30, { bestandsanlage: "Ja", dachmaterial: "Ziegel", umsetzung: "mal sehen", stromspeicher: "eventuell später", hausart: "Schloss" })).toEqual({});
    expect(aroundhomeAnswers(values(pv, {}), 30)).toEqual({ questions: {}, texts: {}, picked: [] });
    expect(aroundhomeAnswers(values(pv, { entscheider: "Ja" }), 450).picked).toEqual([]); // anderes Produkt: kein Fragebogen
  });
  it("Heizung: Wärmepumpen-Lead mit allen Angaben – künftige Heizung aus der Kategorie", () => {
    expect(picked(wp, 586, { aktuelles_heizsystem: "Heizöl", beheizte_flaeche: "141-180 qm", aktuelle_waermeverteilung: "heizkörper & Fußbodenheizung", warmwasser_system: "Zentral über Heizung", installationszeitraum: "4-6 Monate", bevorzugte_waermepumpe: "Luftwärmepumpe", gebaeudetyp: "Doppel-Reihenhaus", ist_eigentuemer: "Ja", baujahr: "1986" })).toEqual({
      "Womit möchten Sie in Zukunft heizen?": "Wärmepumpe", "Womit heizen Sie aktuell?": "Heizöl", "Wie groß ist die zu beheizende Fläche?": "141 - 180 m²", "Wie werden die Räume derzeit beheizt?": "Heizkörper & Fußbodenheizung", "Wie wird aktuell bei Ihnen Warmwasser erzeugt?": "Zentral über Heizung",
      "Wann wären Sie bereit die neue Heizung einbauen zu lassen?": "4 bis 6 Monate", "Handelt es sich bei dem Interessenten um den Eigentümer/Entscheider?": "Ja", "Welches Baujahr hat das Gebäude?": "1978 - 1994", "Um welchen Gebäudetyp handelt es sich?": "Doppelhaus / Reihenhaus", "Für welche Art von Wärmepumpe interessieren Sie sich?": "Luftwärmepumpe",
    });
    expect(picked(wp, 586, { ist_neubau: "Ja" })).toMatchObject({ "Womit heizen Sie aktuell?": "Erstinstallation/ Neubauprojekt", "Welches Baujahr hat das Gebäude?": "Neubau" });
    expect(picked(wp, 586, { geplantes_heizsystem: "Erdgas", bevorzugte_waermepumpe: "Luftwärmepumpe" })).toEqual({ "Womit möchten Sie in Zukunft heizen?": "Erdgas" }); // Abschnitt Wärmepumpe nur bei Wärmepumpe
    expect(picked(wp, 586, { geplantes_heizsystem: "Flüssiggas" })).toEqual({}); // steht nicht in der Liste
  });
  it("jede Auswahl unserer Wärmepumpen-Felder hat eine Antwort – außer Flüssiggas und Brennstoffzelle als künftige Heizung", () => {
    const map: Record<string, string> = { geplantes_heizsystem: "Womit möchten", aktuelles_heizsystem: "Womit heizen", beheizte_flaeche: "Wie groß", aktuelle_waermeverteilung: "Wie werden", warmwasser_system: "Wie wird", installationszeitraum: "Wann wären", bevorzugte_waermepumpe: "Für welche Art", gebaeudetyp: "Um welchen", ist_eigentuemer: "Handelt es sich" };
    for (const [key, start] of Object.entries(map)) { const field = heatPumpCategoryFields.find((item) => item.fieldKey === key)!; expect(field, key).toBeTruthy();
      for (const option of (field.options ?? []) as string[]) { if (key === "geplantes_heizsystem" && /Flüssiggas|Brennstoff/.test(option)) continue; expect(Object.keys(picked(wp, 586, { [key]: option })).some((question) => question.startsWith(start)), `${key}: ${option}`).toBe(true); } }
  });
});

describe("v455: Anfrage an Aroundhome mit Fragen, Ursprungs-URL und Notiz", () => {
  it("Vorbelegung: https://hauskompass.org/, Quelle Meta, telefonisch vorqualifiziert – auch für ältere Vorlagen ohne diese Angaben", () => {
    expect(AROUNDHOME_DEFAULTS).toEqual({ originUrl: "https://hauskompass.org/", source: "Meta", prequalified: true });
    expect(JSON.parse(AROUNDHOME_TEMPLATE)).toEqual({ vorlage: "aroundhome", partner_id: "", product_id: "", subid: "{{lead_id}}", origin_url: "https://hauskompass.org/", quelle: "Meta", vorqualifiziert: "ja" });
    const old = aroundhomeTemplateOptions(JSON.stringify({ vorlage: "aroundhome", partner_id: "98765", product_id: "", subid: "{{lead_id}}" }))!; // Vorlage aus v451–v454
    expect(old).toMatchObject({ origin_url: "https://hauskompass.org/", source: "Meta", prequalified: true });
    expect(aroundhomeTemplateOptions(JSON.stringify({ vorlage: "aroundhome", partner_id: "1", origin_url: "", quelle: "", vorqualifiziert: "nein" }))).toMatchObject({ origin_url: "", source: "", prequalified: false });
  });
  it("Notiz: Quelle, telefonische Vorqualifizierung, Datum der Auslieferung (TT.MM.JJJJ, deutsche Zeit)", () => {
    expect(aroundhomeDate(new Date("2026-12-08T23:30:00Z"))).toBe("09.12.2026"); // in Deutschland schon der nächste Tag
    expect(aroundhomeNote({ note: "", source: "Meta", prequalified: true }, NOW)).toBe("Quelle: Meta\nTelefonische Vorqualifizierung: Ja\nTimestamp des Calls: 08.12.2026");
    expect(aroundhomeNote({ note: "", source: "TikTok", prequalified: false }, NOW)).toBe("Quelle: TikTok\nTelefonische Vorqualifizierung: Nein");
    expect(aroundhomeNote({ note: AROUNDHOME_TEST_NOTE, source: "", prequalified: true }, NOW)).toBe(`${AROUNDHOME_TEST_NOTE}\nTelefonische Vorqualifizierung: Ja\nTimestamp des Calls: 08.12.2026`);
  });
  it("ganze Anfrage: Kontakt, Fragen, Texte, Ursprungs-URL, Notiz – nie Aufnahme, Gespräch oder Agent", () => {
    const built = aroundhomePayload(values(pv, { entscheider: "Ja", umsetzung: "So schnell wie möglich", dachflaeche: "60", recording_1: "https://aufnahme.example/1.mp3", info: "Agent: Kunde will Rückruf" }), options(), NOW);
    expect(built.missing).toEqual([]);
    expect(built.payload.inquiry).toMatchObject({ partner_id: 98765, product: { id: 30 }, tracking: { subid: "API-AB12CD34", origin_url: "https://hauskompass.org/", cross_selling: false, door_to_door: false }, note: "Quelle: Meta\nTelefonische Vorqualifizierung: Ja\nTimestamp des Calls: 08.12.2026",
      questions: { "0b3655a072c201346c7344a8421949bc": ["3c646b3072c401346c7444a8421949bc"], "3f6413e0b8af012d2fdf38ac6f7d89ab": ["403619d0b8af012d2ff238ac6f7d89ab"], "3f4b73c0b8af012d2fdb38ac6f7d89ab": ["3f573740b8af012d2fdd38ac6f7d89ab"] }, texts: { "3f573740b8af012d2fdd38ac6f7d89ab": "60" } });
    expect(JSON.stringify(built.payload)).not.toMatch(/aufnahme\.example|Rückruf|recording/i);
    // Wärmepumpe → Heizung (586) mit ihrem Fragebogen; ohne Angaben keine Fragen
    const heat = aroundhomePayload(values(wp, { aktuelles_heizsystem: "Erdgas" }), options(), NOW);
    expect(heat.payload.inquiry).toMatchObject({ product: { id: 586 }, questions: { "b700de9006f9013567cb3ca82a146178": ["e6cf7950b32c013598023ca82a146178"], "9dc541f006f9013567c93ca82a146178": ["792b071010ad01367b533ca82a128a24"] } });
    expect("texts" in heat.payload.inquiry).toBe(false);
    expect("questions" in aroundhomePayload(values(pv, {}), options(), NOW).payload.inquiry).toBe(false);
  });
  it("Testlead: Vermerk zuerst, dann Quelle und Datum; Einstellungen des Endpoints (Quelle, URL) gelten", () => {
    const test = aroundhomeTemplateOptions(aroundhomeTestTemplate(aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "98765", quelle: "Direct", origin_url: "https://beispiel.test/solar" })))!;
    const built = aroundhomePayload(values(pv, {}), test, NOW);
    expect(built.payload.inquiry).toMatchObject({ note: `${AROUNDHOME_TEST_NOTE}\nQuelle: Direct\nTelefonische Vorqualifizierung: Ja\nTimestamp des Calls: 08.12.2026`, tracking: { origin_url: "https://beispiel.test/solar" } });
  });
});

describe("v455: Oberfläche", () => {
  it("Endpoint: Felder Quelle, Ursprungs-URL und „Telefonisch vorqualifiziert“ mit Hinweis zur Notiz", () => {
    const tab = read("../client/src/components/IntegrationTab.tsx");
    for (const name of ["ig-aroundhome-source", "ig-aroundhome-url", "ig-aroundhome-prequalified", "ig-aroundhome-note-hint"]) expect(tab, name).toContain(name);
    expect(tab).toContain("Bei Solaranlagen und Heizung gehen auch die Angaben aus dem Lead in den Fragebogen von Aroundhome");
  });
  it("Gespräch: Opt-in-Vorschau vor der Freigabe; „Transkript“ und „Vom Dialer gemeldet“ als Klappfenster – zu, Transkript zuerst", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain('{!data.leadPublicId && !quality && data.status !== "ohne_einwilligung" && data.decision !== "zurueckgewiesen" && <section id="gq-optins" className="surface-panel operations-panel gq-panel"><OptInPreview callId={data.id} /></section>}');
    expect(page).toContain(">Vorschau ansehen</button>");
    expect(page).toContain("const [open, setOpen] = useState(false);\n  return <section className={`surface-panel operations-panel gq-panel gq-fold");
    expect(page.indexOf('label="Transkript"')).toBeGreaterThan(-1); expect(page.indexOf('label="Transkript"')).toBeLessThan(page.indexOf('label="Vom Dialer gemeldet"'));
    expect(read("./opt-in.ts")).toContain("export async function callOptInPreview(");
    expect(read("./opt-in.ts").slice(read("./opt-in.ts").indexOf("export async function callOptInPreview("), read("./opt-in.ts").indexOf("/* ---------------------------------------------------------------- SMS-Bestätigung */"))).not.toMatch(/db\.(insert|update|delete)\(/); // gespeichert wird nichts
  });
});
