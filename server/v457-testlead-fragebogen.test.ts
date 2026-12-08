import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_TEMPLATE, AROUNDHOME_TEST_FIELDS, aroundhomePayload, aroundhomeReadableAnswers, aroundhomeSentAnswers, aroundhomeTemplateOptions, aroundhomeTemplateWith, aroundhomeTestAnswers, aroundhomeTestFields, aroundhomeTestMessage, aroundhomeTestTemplate } from "../shared/aroundhome";
import { AROUNDHOME_HEATING_QUESTIONS, AROUNDHOME_SOLAR_QUESTIONS, aroundhomeAnswers } from "../shared/aroundhome-questions";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * v457 – Frage vom 08.12.: „Kann ich Testleads schicken?“ Ein Testlead an Aroundhome hatte nur Kontaktdaten – der Fragebogen (v455) blieb leer und damit
 * ungeprüft. Jetzt gehen auf Wunsch Beispiel-Angaben mit: bei Solaranlagen (30) und Heizung (586), so wie sie in den Feldern der Lead-Kategorien stehen.
 * Echte Leads sind davon nicht betroffen. Alle Namen und Nummern sind erfunden.
 */
const custom = (fields: Record<string, string>) => Object.fromEntries(Object.entries(fields).map(([key, value]) => [`custom_data.${key}`, value]));
const contact = { lead_id: "TEST-ABC123", first_name: "Max", last_name: "Beispiel", email: "test@aroundhome.de", phone: "030 1234567", phone_e164: "+49301234567", postal_code: "10115", country_code: "DE" };

describe("v457 – Beispiel-Angaben für den Testlead", () => {
  it("Solaranlagen: 14 Angaben ergeben 15 Antworten – jede Angabe landet im Fragebogen", () => {
    const fields = aroundhomeTestFields(30); expect(Object.keys(fields)).toHaveLength(14);
    const answers = aroundhomeTestAnswers(30);
    expect(answers).toEqual([
      { question: "Wie groß ist Ihre nutzbare Dachfläche?", answer: "Dachfläche in Quadratmeteranzahl (Alternativ)", text: "60" },
      { question: "Leistung in kWp:", answer: "7 bis 13 kWp" },
      { question: "Wo möchten Sie die Photovoltaik installieren?", answer: "Ein-/Zweifamilienhaus" },
      { question: "Um welchen Gebäudetyp* handelt es sich?", answer: "Freistehendes Haus" },
      { question: "Wie alt ist Ihr Dach?", answer: "Unter 30 Jahre" },
      { question: "Welche Dachform hat Ihr Haus?", answer: "Satteldach" },
      { question: "Womit ist ihr Dach gedeckt?", answer: "Befestigte Dachziegel / Dachpfannen (zb. vermörtelt)" },
      { question: "Haben Sie bereits eine Bestandsanlage?", answer: "Nein" },
      { question: "Handelt es sich bei dem Interessenten um den Eigentümer/Entscheider?", answer: "Ja" },
      { question: "Sind Sie alleiniger Eigentümer der Immobilie?", answer: "Ja" },
      { question: "Bewohnt der Interessent die Immobilie selbst?", answer: "Ja" },
      { question: "Wann soll die Photovoltaik installiert werden?", answer: "So schnell wie möglich" },
      { question: "Welche Finanzierung kommt für Sie in Frage?", answer: "Kaufen" },
      { question: "Wie hoch ist Ihr jährlicher Stromverbrauch?", answer: "4.001 - 6.000 kWh" },
      { question: "Möchten Sie Ihre Photovoltaik Anlage durch einen Stromspeicher ergänzen?", answer: "Ja" },
    ]);
    // jede einzelne Angabe trägt mindestens eine Antwort bei – fällt eine weg, fehlt etwas
    for (const key of Object.keys(fields)) { const rest = { ...fields }; delete rest[key]; expect(aroundhomeAnswers(custom(rest), 30).picked.length, key).toBeLessThan(15); }
  });

  it("Heizung: 10 Angaben ergeben 10 Antworten – auch die Art der Wärmepumpe", () => {
    const fields = aroundhomeTestFields(586); expect(Object.keys(fields)).toHaveLength(10);
    expect(aroundhomeTestAnswers(586)).toEqual([
      { question: "Womit möchten Sie in Zukunft heizen?", answer: "Wärmepumpe" },
      { question: "Womit heizen Sie aktuell?", answer: "Erdgas" },
      { question: "Wie groß ist die zu beheizende Fläche?", answer: "101 - 140 m²" },
      { question: "Wie werden die Räume derzeit beheizt?", answer: "Heizkörper" },
      { question: "Wie wird aktuell bei Ihnen Warmwasser erzeugt?", answer: "Zentral über Heizung" },
      { question: "Wann wären Sie bereit die neue Heizung einbauen zu lassen?", answer: "1 bis 3 Monate" },
      { question: "Handelt es sich bei dem Interessenten um den Eigentümer/Entscheider?", answer: "Ja" },
      { question: "Welches Baujahr hat das Gebäude?", answer: "1995 - 2001" },
      { question: "Um welchen Gebäudetyp handelt es sich?", answer: "Einfamilienhaus / Zweifamilienhaus" },
      { question: "Für welche Art von Wärmepumpe interessieren Sie sich?", answer: "Luftwärmepumpe" },
    ]);
    for (const key of Object.keys(fields)) { const rest = { ...fields }; delete rest[key]; expect(aroundhomeAnswers(custom(rest), 586).picked.length, key).toBeLessThan(10); }
  });

  it("andere Produkte haben keinen Fragebogen – keine Beispiel-Angaben", () => {
    for (const product of [450, 441, 538, null, undefined]) { expect(aroundhomeTestFields(product)).toEqual({}); expect(aroundhomeTestAnswers(product)).toEqual([]); }
    expect(Object.keys(AROUNDHOME_TEST_FIELDS)).toEqual(["30", "586"]);
  });

  it("in der Anfrage: Kennungen aus den Listen von Aroundhome, der freie Text bei der Dachfläche – Markierung, URL und Notiz wie bisher", () => {
    const template = aroundhomeTestTemplate(aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "98765", product_id: "30" }));
    const options = aroundhomeTemplateOptions(template)!;
    const { payload, product, missing } = aroundhomePayload({ ...contact, ...custom(aroundhomeTestFields(30)) }, options, new Date("2026-12-08T16:00:00Z"));
    expect(missing).toEqual([]); expect(product).toBe(30);
    const inquiry = payload.inquiry as { questions: Record<string, string[]>; texts: Record<string, string>; note: string; tracking: Record<string, unknown> };
    expect(Object.keys(inquiry.questions)).toHaveLength(15);
    for (const [question, answers] of Object.entries(inquiry.questions)) { const known = AROUNDHOME_SOLAR_QUESTIONS.find((item) => item.uuid === question)!; expect(known, question).toBeTruthy(); expect(answers).toHaveLength(1); expect(known.answers.some((answer) => answer.uuid === answers[0])).toBe(true); }
    expect(Object.values(inquiry.texts)).toEqual(["60"]);
    expect(inquiry.note).toBe("TESTLEAD – bitte nicht an Fachbetriebe weitergeben (mit Aroundhome abgesprochen).\nQuelle: Meta\nTelefonische Vorqualifizierung: Ja\nTimestamp des Calls: 08.12.2026");
    expect(inquiry.tracking).toMatchObject({ subid: "TEST-ABC123", origin_url: "https://hauskompass.org/" });
    // Heizung ebenso
    const heating = aroundhomePayload({ ...contact, ...custom(aroundhomeTestFields(586)) }, aroundhomeTemplateOptions(aroundhomeTestTemplate(aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "98765", product_id: "586" })))!, new Date("2026-12-08T16:00:00Z"));
    const heatingQuestions = (heating.payload.inquiry as { questions: Record<string, string[]> }).questions; expect(Object.keys(heatingQuestions)).toHaveLength(10);
    for (const question of Object.keys(heatingQuestions)) expect(AROUNDHOME_HEATING_QUESTIONS.some((item) => item.uuid === question)).toBe(true);
    expect((heating.payload.inquiry as { texts?: unknown }).texts).toBeUndefined();
    // ohne Beispiel-Angaben: kein Fragebogen (wie bis v456)
    expect((aroundhomePayload(contact, options).payload.inquiry as { questions?: unknown }).questions).toBeUndefined();
  });

  it("lesbar fürs Fenster: ohne „[EIGNUNG …]“, ohne Klammer-Zusatz, ohne den Abschlag hinter dem Verbrauch", () => {
    expect(aroundhomeReadableAnswers([{ question: "[EIGNUNG DACH] Wie groß ist Ihre nutzbare Dachfläche? (Adresse erfragen für Berechnung mit Dachflächen Tool)", answer: "Länge x Breite (in Meter):", text: "6 x 10" }, { question: "[EIGNUNG KUNDE] Wie hoch ist Ihr jährlicher Stromverbrauch?", answer: "3.001 - 4.000 kWh / Abschlag zwischen 80€ - 120€ monatlich bzw. 1.000€ - 1.400€ jährlich" }, { question: "[EIGNUNG DACH] Womit ist ihr Dach gedeckt? (Dachdeckungstyp)", answer: "Naturschiefer" }]))
      .toEqual([{ question: "Wie groß ist Ihre nutzbare Dachfläche?", answer: "Länge x Breite (in Meter)", text: "6 x 10" }, { question: "Wie hoch ist Ihr jährlicher Stromverbrauch?", answer: "3.001 - 4.000 kWh" }, { question: "Womit ist ihr Dach gedeckt?", answer: "Naturschiefer" }]);
    expect(aroundhomeSentAnswers(contact, 30)).toEqual([]);
    expect(aroundhomeSentAnswers({ ...contact, "custom_data.dachart": "Flachdach" }, 30)).toEqual([{ question: "Welche Dachform hat Ihr Haus?", answer: "Flachdach" }]);
  });

  it("Text für Slack nennt die Beispiel-Antworten – ohne sie bleibt er wie bisher", () => {
    expect(aroundhomeTestMessage("ah-1", "TEST-ABC123")).toBe("Unser Testlead ist raus – Nummer bei euch: ah-1, Sub-ID TEST-ABC123, E-Mail test@aroundhome.de. Bitte herausnehmen, damit er nicht an Fachbetriebe geht. Danke!");
    expect(aroundhomeTestMessage("ah-1", "TEST-ABC123", 0)).toBe(aroundhomeTestMessage("ah-1", "TEST-ABC123"));
    expect(aroundhomeTestMessage("ah-1", "TEST-ABC123", 15)).toBe("Unser Testlead ist raus – Nummer bei euch: ah-1, Sub-ID TEST-ABC123, E-Mail test@aroundhome.de. Im Fragebogen stehen 15 Beispiel-Antworten – schaut bitte, ob sie richtig bei euch ankommen. Bitte herausnehmen, damit er nicht an Fachbetriebe geht. Danke!");
  });
});

describe("v457 – Einbau", () => {
  const server = readFileSync("server/integration-admin.ts", "utf8");
  const router = readFileSync("server/routers.ts", "utf8");
  const panel = readFileSync("client/src/components/AroundhomeTestLead.tsx", "utf8");
  const tab = readFileSync("client/src/components/IntegrationTab.tsx", "utf8");
  const demo = readFileSync(["client/src/demo/", "back", "end.ts"].join(""), "utf8");

  it("Server: Beispiel-Angaben nur auf Wunsch und nur beim Testlead – je Produkt; die Antwort nennt, was im Fragebogen steht", () => {
    expect(server).toContain("const sample = input.withAnswers ? aroundhomeTestFields(product) : {};"); expect(server).toContain("const values = valuesWith(sample);");
    expect(server).toContain("const templateOptions = aroundhomeTemplateOptions(template); const product = templateOptions ? aroundhomeProduct(valuesWith({}), templateOptions) : null;");
    expect(server).toContain("const answers = aroundhomeSentAnswers(values, product);");
    expect(server).toContain("const sampleCount = Object.keys(sample).length ? answers.length : 0;");
    expect(server).toContain("aroundhomeTestMessage(readable.reference, publicId, sampleCount)"); expect(server).toContain("answers: held ? [] : answers };");
    expect(server).toContain("metadata: { ...fields, salutation: contact.salutation?.trim() || \"\", street: contact.street?.trim() || \"\", test: true }"); // Kontakt geht vor
    expect(router).toContain("withAnswers: z.boolean().optional() })).mutation("); expect(router).toContain("testPartnerId: input.testPartnerId, withAnswers: input.withAnswers }, { actorUserIds: await actingUserIds(ctx) });"); // seit v458 mit dem Handelnden (eigenes Passwort in einer Kopfzeile?)
    // sonst nirgends: echte Leads schicken nie Beispiel-Angaben
    for (const file of ["server/outbound-endpoints.ts", "server/lead-pipeline.ts", "server/direct-delivery.ts"]) expect(readFileSync(file, "utf8")).not.toContain("aroundhomeTestFields");
  });

  it("Vorschau rechnet genauso", () => {
    expect(demo).toContain("const sample = (input as { withAnswers?: boolean }).withAnswers ? aroundhomeTestFields(product) : {}; const values = valuesWith(sample); const answers = aroundhomeSentAnswers(values, product); const sampleCount = Object.keys(sample).length ? answers.length : 0;");
    expect(demo).toContain("aroundhomeTestMessage(readable.reference, publicId, sampleCount) : null, requestBody: built.body, responseBody: answer, answers };");
  });

  it("Fenster: Haken (vorbelegt) mit der Zahl der Antworten, Liste vorher und nachher; ohne Fragebogen ein Satz", () => {
    expect(panel).toContain("const [withAnswers, setWithAnswers] = useState(true);"); expect(panel).toContain("const sample = aroundhomeTestAnswers(product);");
    expect(panel).toContain("withAnswers: sample.length > 0 && withAnswers,");
    expect(panel).toContain("<span>Beispiel-Angaben für den Fragebogen mitsenden ({sample.length} Antworten)</span>");
    expect(panel).toContain('<summary className="cursor-pointer text-slate-300">Welche Antworten gehen mit?</summary>');
    expect(panel).toContain("Für dieses Produkt gibt es bei Aroundhome keinen Fragebogen – der Testlead geht mit Kontaktdaten, URL und Notiz raus.");
    expect(panel).toContain('Im Fragebogen mitgeschickt: {result.answers!.length} {result.answers!.length === 1 ? "Antwort" : "Antworten"}');
    expect(panel).toContain("Im Fragebogen: keine Antworten mitgeschickt.");
    expect(tab).toContain("product={aroundhomeTestProduct} />");
    expect(tab).toContain('return aroundhomeProduct({ lead_type: category?.name ?? "", lead_type_shortcode: category?.shortcode ?? "" }, options); })();');
  });

  it("Hilfe nennt die Beispiel-Angaben", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "testlead-aroundhome")!;
    expect(topic.answer).toContain("Seit Version 457 mit Beispiel-Angaben für den Fragebogen"); expect(topic.answer).toContain("bei Solaranlagen 15 und bei Heizung 10 typische Antworten");
    expect(topic.answer).toContain("Echte Leads schicken nie Beispiel-Angaben – nur das, was am Lead steht.");
    expect(helpAnswer("Gehen im Testlead auch die Antworten für den Fragebogen mit?")).toContain("Beispiel-Angaben für den Fragebogen mitsenden");
    expect(helpAnswer("Wie sende ich einen Testlead an Aroundhome?")).toContain("Seit Version 457");
  });
});
