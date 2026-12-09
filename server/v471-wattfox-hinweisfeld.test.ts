import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { explainApiError } from "../shared/api-errors";
import { helpAnswer } from "../shared/help-knowledge";
import { WATTFOX_NOTES_MAX, WATTFOX_TEMPLATE, WATTFOX_TEST_NOTE, wattfoxNoteAllowed, wattfoxNotesText, wattfoxPayload, wattfoxTestLeads, wattfoxWithoutField } from "../shared/wattfox";
import { buildEndpointBody, leadTemplateValues } from "./outbound-templates";

/**
 * Version 471 (09.12.) – Wunsch: „Baue außerdem auch bei Wattfox das wieder um, dass diese Informationen, die wir zusätzlich abfragen, aber nicht
 * kompatibel sind mit der API-Doku von Wattfox, in das Notizfeld bzw. in das Freitextfeld nochmal reinkommen. Beachte aber auch, dass die ganzen
 * Sachen bezüglich Agenten, Aufnahme, Opt-in, Lead-Gespräch … nie weitergeleitet werden dürfen. Vergiss das nicht, beachte das immer.“
 *
 * Das Hinweisfeld (notes) ist wieder gefüllt – von v428 bis v470 blieb es leer. Jede Zeile wird geprüft. Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");
const lines = (payload: Record<string, unknown>) => (typeof payload.notes === "string" ? payload.notes.split("\n") : []);
const custom = (data: Record<string, unknown>) => Object.fromEntries(Object.entries(data).map(([key, value]) => [`custom_data.${key}`, value]));
const pvBase = { lead_id: "V471PV", lead_number: 471, salutation: "Frau", first_name: "Erika", last_name: "Beispiel", email: "erika@beispiel.example", phone: "+49 761 4710001", street: "Musterweg 1", postal_code: "79110", city: "Freiburg", country_code: "DE", lead_type: "Photovoltaik", lead_type_shortcode: "PV" };
const wpBase = { ...pvBase, lead_id: "V471WP", lead_type: "Wärmepumpe", lead_type_shortcode: "WP" };
/** Der ganze Weg wie bei der Auslieferung: Lead → Werte für die Vorlage (ohne Gesprächs- und Opt-in-Angaben) → Nachricht an Wattfox. */
const sentFor = (metadata: Record<string, unknown>, category = { name: "Photovoltaik", shortcode: "PV" }) => {
  const lead = { id: 471, publicId: "V471LEAD", firstName: "Erika", lastName: "Beispiel", email: "erika@beispiel.example", phone: "+49 761 4710001", postcode: "79110", city: "Freiburg", country: "DE", metadata: { anrede: "Frau", street: "Musterweg 1", ...metadata }, createdAt: new Date("2026-12-09T15:00:00Z") };
  const built = buildEndpointBody({ bodyTemplate: WATTFOX_TEMPLATE, omitAutoFields: true, valueMappings: [] }, leadTemplateValues(lead, category));
  return { payload: built.payload as Record<string, unknown>, body: built.body };
};

describe("Version 471 – Wattfox: Das Hinweisfeld ist wieder gefüllt", () => {
  it("Photovoltaik: Angaben ohne eigenes Feld bei Wattfox und die genaue Antwort bei ungefähren Werten stehen als „Bezeichnung: Wert“ im Hinweisfeld", () => {
    const { payload } = wattfoxPayload({ ...pvBase, ...custom({ umsetzung: "1-3 Monate", hausart: "Freistehendes Haus", dachausrichtung: "Süd", dachalter: "Unter 30 Jahre", dachflaeche: "60", stromspeicher: "Ja", stromverbrauch: "4.000 - 6.000 kWh",
      monatliche_stromkosten: "120", dachart: "Satteldach", dachmaterial: "Ziegel", bestandsanlage: "Nein", wallbox: "Ja", finanzierung: "Nein", entscheider: "Ja", hauptmotivation: "Unabhängigkeit vom Strompreis", erreichbarkeit: "nachmittags", info: "Dach wurde 2019 neu gedeckt", festnetz: "0761 4710099", kundenalter: "58", wie_viele_angebote: "3" }) });
    // die Felder von Wattfox bleiben Felder
    expect(payload).toMatchObject({ productId: 2, implementation: "1 bis 3 Monate", ph_artdesgebaeude: "Ein-/Zweifamilienhaus", ph_ausrichtungderflaeche: "Süd", ph_alterderflaeche: "bis 25 Jahre alt", ph_dachflaeche: "60", ph_stromspeicher: "Ja", stromverbrauch: 5000 });
    expect(lines(payload)).toEqual([
      "Gebäude laut Kunde: Freistehendes Haus", "Dachalter laut Kunde: Unter 30 Jahre", "Stromverbrauch laut Kunde: 4.000 - 6.000 kWh", "Monatliche Stromkosten: 120 € im Monat",
      "Dachart: Satteldach", "Dachmaterial: Ziegel", "Bestandsanlage: Nein", "Wallbox: Ja", "Finanzierung gewünscht: Nein", "Eigentümer/Entscheider: Ja", "Hauptmotivation: Unabhängigkeit vom Strompreis",
      "Erreichbarkeit: nachmittags", "Hinweis: Dach wurde 2019 neu gedeckt", "Weitere Rufnummer: +497614710099", "Kundenalter: 58", "Wie viele Angebote: 3",
    ]);
    // was schon in einem Feld steht (und genau passt), steht nicht noch einmal im Hinweisfeld
    expect(String(payload.notes)).not.toMatch(/^Dachausrichtung|^Dachfläche|^Stromspeicher|^Umsetzung/m); expect(String(payload.notes)).not.toContain("TESTLEAD");
  });

  it("Wärmepumpe: geplantes Heizsystem, Warmwasser, Termin – und die genaue Antwort zur Fläche", () => {
    const { payload } = wattfoxPayload({ ...wpBase, ...custom({ installationszeitraum: "1-3 Monate", gebaeudetyp: "Ein-/Zweifamilienhaus", aktuelles_heizsystem: "Erdgas", beheizte_flaeche: "141-180 qm", geplantes_heizsystem: "Luft-Wasser-Wärmepumpe", warmwasser_system: "über die Heizung", termin_erwuenscht: "Ja", ist_eigentuemer: "Ja" }) });
    expect(payload).toMatchObject({ productId: 20, childinterests: [6], hz_groessederflaeche: 161, hz_bisherigeheizung: ["Gasheizung"] });
    expect(lines(payload)).toEqual(["Beheizte Fläche laut Kunde: 141-180 qm", "Geplantes Heizsystem: Luft-Wasser-Wärmepumpe", "Warmwasser: über die Heizung", "Termin erwünscht: Ja", "Eigentümer/Entscheider: Ja"]);
  });

  it("ohne zusätzliche Angaben bleibt das Hinweisfeld weg – Testleads tragen den Vermerk in der ersten Zeile", () => {
    const bare = wattfoxPayload({ ...pvBase, ...custom({ umsetzung: "1-3 Monate", hausart: "Ein-/Zweifamilienhaus", dachausrichtung: "Süd" }) }).payload;
    expect(bare.notes).toBeUndefined(); expect(JSON.stringify(bare)).not.toContain('"notes"');
    expect(WATTFOX_TEST_NOTE).toBe("TESTLEAD – bitte nicht bearbeiten");
    for (const test of wattfoxTestLeads({ all: true })) expect(lines(wattfoxPayload(test.values).payload)[0], test.label).toBe(WATTFOX_TEST_NOTE);
    expect(lines(wattfoxPayload({ ...pvBase, test: true }).payload)).toEqual([WATTFOX_TEST_NOTE]);
  });
});

describe("Version 471 – nie im Hinweisfeld: Agent, Aufnahme, Opt-in, Gespräch, Bewertung", () => {
  const customer = { umsetzung: "1-3 Monate", hausart: "Ein-/Zweifamilienhaus", dachausrichtung: "Süd", dachart: "Satteldach", erreichbarkeit: "ab 17 Uhr, bitte nicht vor 10 Uhr anrufen", kommentare: "Kunde wünscht ein Beratungsgespräch vor Ort", kundenalter: "58" };

  it("Felder des Gesprächs und der Einwilligung gehen gar nicht erst mit – egal wie viele es sind", () => {
    const internal = { recording: "https://aufnahme.example/v471.mp3", recordingUrl: "https://dialer.example/records/471", transcript: "Agent: Guten Tag …", zusammenfassung: "Kunde will Angebot", callScore: 87, callVerdict: "verkaufbar", callDecision: "freigegeben", callRecordId: 4711, agentName: "Alex Beispielagent", agent: "Alex Beispielagent",
      dialerNote: "Kunde war freundlich", dialerResult: "Abschluss", dialerContactId: "C-471", optInNumber: "OPT-2026-000471", optInStatus: "bestätigt", optInKind: "Sprache", optInGivenAt: "2026-12-09T14:00:00Z", optInProofUrl: "https://app.example/api/opt-in/nachweis/v471.pdf", opt_in: "ja",
      einwilligung: "mündlich erteilt", consent: "ja", datenschutz: "akzeptiert", notiz_vom_telefonat: "will schnell umsetzen", gespraechsnotiz: "freundlich", bewertung: "sehr gut", utm_campaign: "Herbstaktion", utm_source: "facebook", lieferant: "Signalquelle Nord", preis: "29,50", partnerReference: "WF-99", assignedOrderNumber: "ORD-1" };
    const { payload, body } = sentFor({ ...customer, ...internal });
    expect(lines(payload)).toEqual(["Dachart: Satteldach", "Erreichbarkeit: ab 17 Uhr, bitte nicht vor 10 Uhr anrufen", "Hinweis: Kunde wünscht ein Beratungsgespräch vor Ort", "Kundenalter: 58"]);
    for (const part of ["aufnahme.example", "dialer.example", ".mp3", "Guten Tag", "Kunde will Angebot", "verkaufbar", "freigegeben", "4711", "Beispielagent", "freundlich", "Abschluss", "C-471", "OPT-2026", "bestätigt", "Sprache", "nachweis", "mündlich", "akzeptiert", "will schnell", "sehr gut", "Herbstaktion", "facebook", "Signalquelle", "29,50", "WF-99", "ORD-1"]) expect(body, part).not.toContain(part);
  });

  it("auch nicht als Inhalt harmlos benannter Felder („Info“, „Kommentare“, „Hinweis“ …) – die ganze Zeile bleibt weg", () => {
    const texts = ["Laut Telefonat: Dach 60 qm – Agent Alex", "Aufnahme liegt vor", "Die Sprachaufnahme ist gespeichert", "Opt-in per SMS bestätigt", "Double-Opt-in liegt vor", "Einwilligung zur Weitergabe erteilt", "Kunde hat zugestimmt", "mit der Weitergabe einverstanden",
      "Gespräch am 09.12. um 14 Uhr", "im Gespräch sehr freundlich", "Telefonat war kurz", "wurde zweimal angerufen", "Bewertung: 9 von 10 Punkten", "vom Agenten geprüft", "Telefonistin hat nachgefragt", "siehe Transkript", "aufgezeichnet am 09.12.", "Mitschnitt vorhanden",
      "Lead freigegeben", "KI-Bewertung gut", "Score 87", "nicht erreicht, Wiedervorlage", "Mitarbeiter: bitte Rückruf", "Callcenter Nord", "laut Dialer interessiert", "Datenschutz akzeptiert", "https://aufnahme.example/v471.mp3", "www.beispiel.example/nachweis"];
    for (const text of texts) {
      expect(wattfoxNoteAllowed("Hinweis", text), text).toBe(false);
      // als Feld „Kommentare“ am Lead (geht sonst als „Hinweis: …“ ins Hinweisfeld) und als Feld mit beliebigem Namen
      const { payload, body } = sentFor({ ...customer, kommentare: text, sonstiges: text, hauptmotivation: text });
      expect(lines(payload), text).toEqual(["Dachart: Satteldach", "Erreichbarkeit: ab 17 Uhr, bitte nicht vor 10 Uhr anrufen", "Kundenalter: 58"]); expect(body, text).not.toContain(text);
      // und selbst wenn so ein Text die erste Prüfung überspringt (Werte direkt an wattfoxPayload): keine Zeile damit
      const direct = wattfoxPayload({ ...pvBase, ...custom({ ...customer, kommentare: text, erreichbarkeit: text, hauptmotivation: text, dachart: text, freies_feld: text }) }).payload;
      expect(String(direct.notes ?? ""), text).not.toContain(text);
    }
    // ein langer Text (so lang ist keine Angabe des Kunden) bleibt ebenfalls weg
    expect(wattfoxNoteAllowed("Hinweis", "Dach ".repeat(120))).toBe(false); expect(wattfoxNoteAllowed("Hinweis", "")).toBe(false); expect(wattfoxNoteAllowed("Hinweis", "   ")).toBe(false);
    // am Namen erkannt
    for (const label of ["Gesprächsnotiz", "Notiz vom Telefonat", "Agent", "Aufnahme", "Opt In Status", "Bewertung", "Transkript"]) expect(wattfoxNoteAllowed(label, "Ja"), label).toBe(false);
  });

  it("Angaben des Kunden gehen mit – Wörter, die nur so ähnlich aussehen, halten nichts auf", () => {
    const fine: Array<[string, string]> = [["Erreichbarkeit", "ab 17 Uhr, bitte nicht vor 10 Uhr anrufen"], ["Erreichbarkeit", "telefonisch am besten vormittags"], ["Hinweis", "Kunde wünscht ein Beratungsgespräch vor Ort"], ["Hinweis", "Rückruf erwünscht"],
      ["Hinweis", "Bestandsaufnahme des Dachs nötig"], ["Hinweis", "Kontaktaufnahme gern per E-Mail"], ["Hinweis", "über eine Agentur gefunden"], ["Hauptmotivation", "Unabhängigkeit vom Strompreis"], ["Dachart", "Satteldach"], ["Finanzierung gewünscht", "Kreditaufnahme geplant"],
      ["Gebäude laut Kunde", "Freistehendes Haus"], ["Stromverbrauch laut Kunde", "4.000 - 6.000 kWh"], ["Weitere Rufnummer", "+497614710099"], ["Gasanschluss", "Ja, im Haus"], ["Nutzung der Wärmepumpe", "zum Heizen"], ["Kundenalter", "58"]];
    for (const [label, value] of fine) expect(wattfoxNoteAllowed(label, value), `${label}: ${value}`).toBe(true);
  });

  it("der Text des Hinweisfeldes: jede Zeile einmal, höchstens 2000 Zeichen – was nicht mehr passt, bleibt ganz weg (nie eine halbe Zeile)", () => {
    expect(WATTFOX_NOTES_MAX).toBe(2000);
    expect(wattfoxNotesText(["A: 1", "B: 2", "A: 1", "  ", "C:   3 "])).toBe("A: 1\nB: 2\nC: 3"); expect(wattfoxNotesText([])).toBe("");
    const long = Array.from({ length: 60 }, (_, index) => `Angabe ${index + 1}: ${"x".repeat(60)}`); const text = wattfoxNotesText(long);
    expect(text.length).toBeLessThanOrEqual(2000); expect(text.split("\n").every((line) => long.includes(line))).toBe(true); expect(text.split("\n").length).toBeLessThan(60); expect(text.split("\n")[0]).toBe(long[0]);
    // viele Angaben am Lead: das Hinweisfeld bleibt unter der Grenze und endet mit einer ganzen Zeile
    const many = wattfoxPayload({ ...pvBase, ...custom(Object.fromEntries(Array.from({ length: 80 }, (_, index) => [`zusatzfrage_${index + 1}`, `Antwort ${index + 1} ${"y".repeat(40)}`]))) }).payload;
    expect(String(many.notes).length).toBeLessThanOrEqual(2000); expect(lines(many).every((line) => /^Zusatzfrage \d+: Antwort \d+ y{40}$/.test(line))).toBe(true);
  });
});

describe("Version 471 – kennt Wattfox einen Wert nicht, steht er im Hinweisfeld", () => {
  it("das Feld fällt weg, die Zeile kommt dazu – einmal; eine Zeile, die die Prüfung nicht besteht, kommt nicht dazu", () => {
    const without = wattfoxWithoutField({ firstname: "Max", hz_gasanschluss: "Ja, im Haus", notes: "Erreichbarkeit: abends" }, "hz_gasanschluss")!;
    expect(without).toMatchObject({ label: "Gasanschluss", value: "Ja, im Haus", noted: true }); expect(without.payload).toEqual({ firstname: "Max", notes: "Erreichbarkeit: abends\nGasanschluss: Ja, im Haus" });
    expect(wattfoxWithoutField({ wp_nutzung: ["zum Heizen"] }, "wp_nutzung")).toMatchObject({ noted: true, payload: { notes: "Nutzung der Wärmepumpe: zum Heizen" } });
    const blocked = wattfoxWithoutField({ firstname: "Max", ph_dachflaeche: "laut Telefonat 60 qm" }, "ph_dachflaeche")!;
    expect(blocked.noted).toBe(false); expect(blocked.payload).toEqual({ firstname: "Max" });
    const full = wattfoxWithoutField({ firstname: "Max", hz_gasanschluss: "Ja, im Haus", notes: Array.from({ length: 40 }, (_, index) => `Angabe ${index + 1}: ${"x".repeat(38)}`).join("\n") }, "hz_gasanschluss")!;
    expect(full.noted).toBe(false); expect(String(full.payload.notes).length).toBeLessThanOrEqual(2000); expect(full.payload.hz_gasanschluss).toBeUndefined(); // kein Platz mehr – das Feld fällt trotzdem weg
  });

  it("der Sender schreibt es ins Lead-Log; die Seite „API-Fehler“ und die Hilfe sagen es", () => {
    const sender = read("./outbound-endpoints.ts");
    expect(sender).toContain("export type DroppedField = { field: string; label: string; value: string; noted?: boolean };");
    expect(sender.match(/noted: without\.noted/g)).toHaveLength(2);
    expect(sender).toContain("note: `Wattfox kennt den Wert ${list} nicht – ohne ${one ? \"dieses Feld\" : \"diese Felder\"} gesendet${where}.`.slice(0, 900) });");
    expect(explainApiError({ status: 400, body: JSON.stringify({ status: "error", error: "4013: Invalid option \"Ja, im Haus\" for field hz_gasanschluss" }) })).toMatchObject({ kind: "daten", fix: "warten", advice: expect.stringContaining("der Wert steht seit Version 471 wieder im Hinweisfeld") });
    const help = helpAnswer("Was steht bei Wattfox im Hinweisfeld?");
    expect(help).toContain("seit Version 471 wieder gefüllt"); expect(help).toContain("Nie im Hinweisfeld (und auch sonst nie bei Wattfox): alles zu Agent, Aufnahme, Abschrift, Gespräch, Opt-in und Einwilligung, Bewertung und Entscheidung");
    expect(help).toContain("gilt für Leads, die ab Version 471 rausgehen"); expect(helpAnswer("Was kommt bei Wattfox ins Notizfeld?")).toContain("Hinweisfeld (Notizfeld, Freitext");
  });

  it("im Code: jede Zeile läuft durch die Prüfung – und nichts liefert alte Leads nach", () => {
    const source = read("../shared/wattfox.ts");
    expect(source).toContain("const note = (label: string, value: string | null | undefined) => { if (value && wattfoxNoteAllowed(label, value)) notes.push(`${label}: ${value}`); };");
    expect(source).toContain("payload.notes = wattfoxNotesText(testLead ? [WATTFOX_TEST_NOTE, ...notes] : notes) || undefined;"); expect(source).not.toContain("void notes"); expect(source).not.toContain("void line");
    expect(source.match(/notes\.push\(/g)).toHaveLength(1); expect(source).not.toMatch(/notes\.unshift\(/); // es gibt nur einen Weg ins Hinweisfeld
    expect(read("../client/src/components/IntegrationTab.tsx")).toContain("Nie dabei: Agent, Aufnahme, Gespräch, Opt-in, Bewertung und Herkunft der Anzeige.");
    for (const file of ["./delivery-scheduler.ts", "./lead-pipeline.ts", "./direct-delivery.ts"]) expect(read(file), file).not.toMatch(/v471|wattfoxNotesText|WATTFOX_TEST_NOTE/); // kein Nachsenden, kein zweiter Weg
  });
});
