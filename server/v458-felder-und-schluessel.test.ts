import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_FIELD_QUESTIONS, AROUNDHOME_HEATING_QUESTIONS, AROUNDHOME_SOLAR_QUESTIONS, aroundhomeAnswers, aroundhomeFieldQuestion, aroundhomeHasQuestionnaire } from "../shared/aroundhome-questions";
import { AROUNDHOME_TEST_FIELDS } from "../shared/aroundhome";
import { headerSecretValue } from "../shared/credentials";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { heatPumpCategoryFields, pvCategoryFields } from "./category-fields";

/**
 * v458 – Fragen vom 08.12.: „Was ist mit den benutzerdefinierten Feldern?“ und (zum Bild des Endpoints) „Passt das?“
 *  • Übersicht im Endpoint: welche Felder der Lead-Kategorie in den Fragebogen von Aroundhome gehen – und welche nicht.
 *  • Das Feld „Schlüssel“ der Aroundhome-Vorlage war ein Passwortfeld, in das der Browser sein gespeichertes Passwort einsetzen konnte. Jetzt nicht
 *    mehr – und das eigene Passwort für diese Software wird auch als Schlüssel in einer Kopfzeile nie gespeichert oder gesendet.
 * Alle Namen sind erfunden.
 */
const source = readFileSync("shared/aroundhome-questions.ts", "utf8");
const part = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to));
const keysRead = (text: string) => { const out = new Set<string>(); for (const call of Array.from(text.matchAll(/fields\.get\(([^)]*)\)/g))) for (const key of Array.from(call[1].matchAll(/"([a-z0-9_]+)"/g))) out.add(key[1]); return out; };
const sorted = (values: Iterable<string>) => Array.from(values).sort();

describe("v458 – welches Feld zu welcher Frage von Aroundhome gehört", () => {
  it("die Liste nennt genau die Felder, die die Zuordnung liest – für Solaranlagen und Heizung", () => {
    expect(sorted(new Set(AROUNDHOME_FIELD_QUESTIONS[30].flatMap((item) => item.keys)))).toEqual(sorted(keysRead(part("function solarAnswers", "function heatingAnswers"))));
    expect(sorted(new Set(AROUNDHOME_FIELD_QUESTIONS[586].flatMap((item) => item.keys)))).toEqual(sorted(keysRead(part("function heatingAnswers", "export const AROUNDHOME_FIELD_QUESTIONS"))));
    expect(Object.keys(AROUNDHOME_FIELD_QUESTIONS)).toEqual(["30", "586"]);
  });

  it("jede genannte Frage gibt es im Fragebogen von Aroundhome", () => {
    const lists: Record<number, typeof AROUNDHOME_SOLAR_QUESTIONS> = { 30: AROUNDHOME_SOLAR_QUESTIONS, 586: AROUNDHOME_HEATING_QUESTIONS };
    for (const product of [30, 586]) for (const item of AROUNDHOME_FIELD_QUESTIONS[product]) {
      const base = item.question.replace(/\s*\((und der Gebäudetyp|Kaufen oder Mieten)\)$/, "");
      expect(lists[product].some((question) => question.label.replace(/^\[[^\]]+\]\s*/, "").startsWith(base)), `${product}: ${item.question}`).toBe(true);
    }
  });

  it("einzelne Felder: Schreibweise egal, „pv_“/„wp_“ vom Dialer zählt; ohne Frage bei Aroundhome: null", () => {
    expect(aroundhomeFieldQuestion(30, "dachart")).toBe("Welche Dachform hat Ihr Haus?");
    expect(aroundhomeFieldQuestion(30, "Dach-Art")).toBe("Welche Dachform hat Ihr Haus?"); expect(aroundhomeFieldQuestion(30, "pv_dachart")).toBe("Welche Dachform hat Ihr Haus?");
    expect(aroundhomeFieldQuestion(30, "monatliche_stromkosten")).toBe("Wie hoch ist Ihr jährlicher Stromverbrauch?");
    expect(aroundhomeFieldQuestion(30, "dach_aelter_als_30_jahre")).toBe("Wie alt ist Ihr Dach?");
    expect(aroundhomeFieldQuestion(586, "baujahr")).toBe("Welches Baujahr hat das Gebäude?"); expect(aroundhomeFieldQuestion(586, "wp_ist_neubau")).toBe("Womit heizen Sie aktuell?");
    for (const key of ["wallbox", "finanzierung", "erreichbarkeit", "recording_1", "lieferant", "info", "ghl_id", ""]) expect(aroundhomeFieldQuestion(30, key), key).toBeNull();
    expect(aroundhomeFieldQuestion(586, "dachart")).toBeNull(); // das Dach gehört nicht zum Fragebogen „Heizung“
    for (const product of [450, 441, null, undefined]) { expect(aroundhomeFieldQuestion(product, "dachart")).toBeNull(); expect(aroundhomeHasQuestionnaire(product)).toBe(false); }
    expect(aroundhomeHasQuestionnaire(30)).toBe(true); expect(aroundhomeHasQuestionnaire(586)).toBe(true);
  });

  it("die Felder unserer Lead-Kategorien: was mitgeht und was nicht (so steht es dann im Endpoint)", () => {
    const split = (fields: ReadonlyArray<{ label: string; fieldKey: string }>, product: number) => ({ yes: fields.filter((field) => aroundhomeFieldQuestion(product, field.fieldKey)).map((field) => field.label), no: fields.filter((field) => !aroundhomeFieldQuestion(product, field.fieldKey)).map((field) => field.label) });
    expect(split(pvCategoryFields, 30)).toEqual({
      yes: ["Stromverbrauch", "Monatliche Stromkosten", "Dachart", "Hausart", "Dachfläche", "Dachalter", "Umsetzung", "Dach älter als 30 Jahre", "Stromspeicher", "Dachmaterial", "Entscheider", "Bestandsanlage"],
      no: ["Wärmepumpe", "Wallbox", "Finanzierung", "Erreichbarkeit", "Recording", "Lieferant", "Kundenalter", "Personen im Haushalt", "Wie viele Angebote", "Hauptmotivation", "Dachausrichtung", "Info", "GHL ID"],
    });
    expect(split(heatPumpCategoryFields, 586)).toEqual({
      yes: ["Geplantes Heizsystem", "Aktuelles Heizsystem", "Beheizte Fläche", "Aktuelle Wärmeverteilung", "Warmwasser System", "Installationszeitraum", "Bevorzugte Wärmepumpe", "Gebäudetyp", "Ist Eigentümer", "Ist Neubau"],
      no: ["Kommentare", "Erreichbarkeit", "Installationsort", "Termin erwünscht", "Info", "Record File", "Sprachaufzeichnung", "Hauptmotivation", "Interesse Photovoltaikanlage", "Kombi Lead"],
    });
  });

  it("die Beispiel-Angaben des Testleads (v457) stehen alle in der Liste – und die Liste verspricht nichts, was die Zuordnung nicht kann", () => {
    for (const product of [30, 586]) for (const key of Object.keys(AROUNDHOME_TEST_FIELDS[product])) expect(aroundhomeFieldQuestion(product, key), `${product}: ${key}`).toBeTruthy();
    // jedes Feld der Liste liefert mit einem passenden Wert wirklich eine Antwort (Stichprobe je Frage über den ersten Schlüssel der Beispiel-Angaben)
    for (const product of [30, 586]) for (const [key, value] of Object.entries(AROUNDHOME_TEST_FIELDS[product])) expect(aroundhomeAnswers({ [`custom_data.${key}`]: value, lead_type: product === 586 ? "Wärmepumpe" : "Photovoltaik" }, product).picked.length, `${product}: ${key}`).toBeGreaterThan(0);
  });
});

describe("v458 – Schlüssel-Feld und Kopfzeilen: nie das eigene Passwort", () => {
  const tab = readFileSync("client/src/components/IntegrationTab.tsx", "utf8");
  const server = readFileSync("server/integration-admin.ts", "utf8");
  const router = readFileSync("server/routers.ts", "utf8");

  it("Wert einer Kopfzeile ohne das Wort davor", () => {
    expect(headerSecretValue("Bearer abc123")).toBe("abc123"); expect(headerSecretValue("  bearer   abc 123 ")).toBe("abc 123"); expect(headerSecretValue("Basic QWxhZGRpbg==")).toBe("QWxhZGRpbg==");
    expect(headerSecretValue("Token xyz")).toBe("xyz"); expect(headerSecretValue("abc123")).toBe("abc123"); expect(headerSecretValue("")).toBe(""); expect(headerSecretValue(null)).toBe("");
  });

  it("Fenster: Das Feld „Schlüssel“ gibt dem Browser nichts zum Ausfüllen – der Schutz des Eingabefelds greift (kein eigenes autoComplete)", () => {
    const key = tab.slice(tab.indexOf('<Input className="ig-aroundhome-key mt-1"'), tab.indexOf("onChange={(event) => setAroundhomeKey(event.target.value)}"));
    expect(key).toContain('type="password"'); expect(key).not.toMatch(/autoComplete=/);
    const input = readFileSync("client/src/components/ui/input.tsx", "utf8");
    expect(input).toContain('const secret = type === "password" && props.autoComplete === undefined;'); // nur dann: Textfeld mit Punkten bzw. „new-password“, Passwort-Manager ausgeschlossen
    // sonst kein Passwortfeld mehr mit „autoComplete off“ (das beachten Browser bei Passwortfeldern nicht)
    for (const file of ["client/src/components/IntegrationTab.tsx", "client/src/components/AroundhomeTestLead.tsx"]) expect(readFileSync(file, "utf8")).not.toMatch(/type="password"\s+autoComplete="off"/);
    expect(tab).toContain("Im Feld „Schlüssel“ steht dein Passwort für diese Software – das hat der Browser eingesetzt.");
    expect(tab).toContain('className="ig-header-own');
  });

  it("Server: beim Speichern, bei „Zugang prüfen“/„Test senden“, bei Testleads – und markiert beim Anzeigen", () => {
    expect(server).toContain("await assertNoOwnPassword(db, options.actorUserIds, headerSecrets(headers, input.bodyTemplate)); // v458");
    expect(server.match(/await assertNoOwnPassword\(db, (options\.)?actorUserIds, headerSecrets\(decryptHeaders\(endpoint\.headersEncrypted\), endpoint\.bodyTemplate\), "senden"\); \/\/ v458/g)).toHaveLength(3);
    expect(server).toContain('name: aroundhome && /^authorization$/i.test(pair.name.trim()) ? "Schlüssel" : `Kopfzeile ${pair.name.trim()}`');
    expect(server).toContain("if (secret) for (const hash of ownHashes) if (await verifyPassword(secret, hash)) return { name: pair.name, value: SAVED_SECRET, ownPassword: true as const };");
    expect(server).toContain("headers: await presentEndpointHeaders(decryptHeaders(endpoint.headersEncrypted), ownHashes)");
    expect(router).toContain("withAnswers: input.withAnswers }, { actorUserIds: await actingUserIds(ctx) }); }),");
  });

  it("Fenster: Übersicht „Felder dieser Kategorie“ in der Aroundhome-Vorlage", () => {
    expect(tab).toContain('import { aroundhomeFieldQuestion, aroundhomeHasQuestionnaire } from "../../../shared/aroundhome-questions";');
    expect(tab).toContain('<summary className="cursor-pointer text-slate-100"><b>Felder dieser Kategorie:</b> {yes.length} {yes.length === 1 ? "geht" : "gehen"} in den Fragebogen „{productName}“, {no.length} nicht</summary>');
    expect(tab).toContain("Gehen nicht mit – dazu hat Aroundhome keine Frage: {no.map((item) => item.label).join(\", \")}.");
    expect(tab).toContain("gibt es bei Aroundhome keinen Fragebogen – es gehen Kontaktdaten, URL und Notiz mit, die Felder der Kategorie nicht.");
    expect(tab).toContain("const fields = data.customFields.filter((item) => item.categoryId === form.categoryId)");
  });

  it("Hilfe: benutzerdefinierte Felder bei Aroundhome", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "schnittstelle-aroundhome")!;
    expect(topic.answer).toContain("Seit Version 458 steht im Endpoint die Übersicht „Felder dieser Kategorie“");
    const answer = helpAnswer("Was ist mit den benutzerdefinierten Feldern bei Aroundhome?");
    expect(answer).toContain("Felder dieser Kategorie"); expect(answer).toContain("Gehen nicht mit");
  });
});
