import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { explainApiError } from "../shared/api-errors";
import { helpAnswer } from "../shared/help-knowledge";
import { WATTFOX_HEAT_PUMP_USE, WATTFOX_TEMPLATE, WATTFOX_TEST_NOTE, wattfoxPayload, wattfoxPumpType, wattfoxTestLeads, wattfoxWithoutField } from "../shared/wattfox";
import { buildEndpointBody, leadTemplateValues } from "./outbound-templates";

/**
 * Version 475 (10.12.) – Mail von Wattfox, mit ihrer Qualitätskontrolle abgestimmt: „Optimal würden die Textfelder dann folgendermaßen aussehen:
 * PV – Erreichbarkeit, Eigentümer, Dachmaterial; WP – Erreichbarkeit, Eigentümer. Dadurch ist das ganze deutlich übersichtlicher für den
 * Quali-Mitarbeiter, der nur wenige Sekunden hat, um die Infos zu lesen, bevor der Kunde ans Telefon geht.“
 * Dazu: geplantes Heizsystem → wp_artderpumpe (Standard Luft-Wärmepumpe), Warmwasser → wp_nutzung („zum Heizen“ und „zur Brauchwassererwärmung“),
 * Gasanschluss → Feld hz_gasanschluss. Alle Namen und Werte sind erfunden.
 */
const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");
const lines = (payload: Record<string, unknown>) => (typeof payload.notes === "string" ? payload.notes.split("\n") : []);
const custom = (data: Record<string, unknown>) => Object.fromEntries(Object.entries(data).map(([key, value]) => [`custom_data.${key}`, value]));
const base = { lead_id: "V475", lead_number: 475, salutation: "Frau", first_name: "Erika", last_name: "Beispiel", email: "erika@beispiel.example", phone: "+49 761 4750001", street: "Musterweg 5", postal_code: "79110", city: "Freiburg", country_code: "DE" };
const pv = { ...base, lead_type: "Photovoltaik", lead_type_shortcode: "PV" };
const wp = { ...base, lead_type: "Wärmepumpe", lead_type_shortcode: "WP" };
/** Was bis v474 im Freitext stand und jetzt nicht mehr – laut Mail „unnötige Infos“ */
const GONE = ["Monatliche Stromkosten", "Dachart", "Bestandsanlage", "Wallbox", "Finanzierung", "Hauptmotivation", "Hinweis", "Gebäude", "Kundenalter", "Wie viele Angebote", "Personen", "Termin", "Beheizte Fläche", "Geplantes Heizsystem", "Warmwasser", "Gasanschluss", "Weitere Rufnummer", "laut Kunde", "Eigentümer/Entscheider"];

describe("Version 475 – Wattfox: Im Freitext nur noch Erreichbarkeit, Eigentümer und bei Photovoltaik das Dachmaterial", () => {
  it("Photovoltaik: genau drei Zeilen in dieser Reihenfolge – auch wenn der Lead die Angaben anders sortiert hat; alles andere geht nicht mehr mit", () => {
    const { payload } = wattfoxPayload({ ...pv, ...custom({ umsetzung: "1-3 Monate", dachmaterial: "Unbefestigte Dachziegel / Dachpfannen", entscheider: "Ja", monatliche_stromkosten: "95", dachart: "Flachdach", bestandsanlage: "Nein", wallbox: "Ja",
      finanzierung: "Nein", hauptmotivation: "Förderung nutzen", info: "nein", gebaeudetyp: "Freistehendes Haus", kundenalter: "61", wie_viele_angebote: "1", personen_im_haushalt: "3", dachalter: "Unter 30 Jahre", stromverbrauch: "4.000 - 6.000 kWh", festnetz: "0761 4750099", erreichbarkeit: "ab 16 Uhr" }) });
    expect(lines(payload)).toEqual(["Erreichbarkeit: ab 16 Uhr", "Eigentümer: Ja", "Dachmaterial: Unbefestigte Dachziegel / Dachpfannen"]);
    for (const label of GONE) expect(String(payload.notes), label).not.toContain(label);
    // die Felder von Wattfox bleiben, wie sie sind – „Flachdach“ füllt weiter die Dachneigung, der Stromverbrauch geht als Zahl
    expect(payload).toMatchObject({ productId: 2, implementation: "1 bis 3 Monate", ph_neigungderflaeche: "0° bis 15°", ph_artdesgebaeude: "Ein-/Zweifamilienhaus", stromverbrauch: 5000 });
    expect(payload.wp_nutzung).toBeUndefined(); expect(payload.wp_artderpumpe).toBeUndefined(); // reine Photovoltaik: keine Felder der Wärmepumpe
  });

  it("Wärmepumpe: zwei Zeilen – geplantes Heizsystem, Warmwasser und Gasanschluss stehen in ihren Feldern, Termin, Hauptmotivation und Fläche nicht mehr im Freitext", () => {
    const { payload } = wattfoxPayload({ ...wp, ...custom({ installationszeitraum: "1-3 Monate", gebaeudetyp: "Ein-/Zweifamilienhaus", aktuelles_heizsystem: "Erdgas", beheizte_flaeche: "141-180 qm", geplantes_heizsystem: "Wärmepumpe",
      warmwasser_system: "Zentral über Heizung", termin_erwuenscht: "Ja", ist_eigentuemer: "Ja", hauptmotivation: "Unabhängigkeit", erreichbarkeit: "vormittags" }) });
    expect(lines(payload)).toEqual(["Erreichbarkeit: vormittags", "Eigentümer: Ja"]);
    for (const label of GONE) expect(String(payload.notes), label).not.toContain(label);
    expect(payload).toMatchObject({ productId: 20, childinterests: [6], hz_groessederflaeche: 161, hz_bisherigeheizung: ["Gasheizung"], wp_artderpumpe: "Luft-Wärmepumpe", wp_nutzung: ["zum Heizen", "zur Brauchwassererwärmung"] });
    expect(payload.hz_gasanschluss).toBeTruthy(); // der Gasanschluss geht ins Feld – nicht in den Freitext
    expect(WATTFOX_HEAT_PUMP_USE).toEqual(["zum Heizen", "zur Brauchwassererwärmung"]);
  });

  it("Art der Wärmepumpe: immer Luft-Wärmepumpe – eine andere Art nur, wenn der Kunde ausdrücklich nur sie will", () => {
    const cases: Array<[string | null, string | null, string]> = [
      [null, null, "Luft-Wärmepumpe"], ["Luftwärmepumpe", null, "Luft-Wärmepumpe"], ["Beides Interessant", null, "Luft-Wärmepumpe"], [null, "Wärmepumpe", "Luft-Wärmepumpe"], ["weiß nicht", null, "Luft-Wärmepumpe"],
      ["Beratung erwünscht", null, "Luft-Wärmepumpe"], ["Luft oder Erde", null, "Luft-Wärmepumpe"], ["Erdwärmepumpe", "Luft-Wasser-Wärmepumpe", "Luft-Wärmepumpe"], [null, "Erdgas", "Luft-Wärmepumpe"], [null, "Holz/Pellets", "Luft-Wärmepumpe"],
      ["Erdwärmepumpe", null, "Sole-/Erd-Wärmepumpe"], [null, "Erdwärme", "Sole-/Erd-Wärmepumpe"], ["Sole-Wasser-Wärmepumpe", null, "Sole-/Erd-Wärmepumpe"], ["Erdwärmepumpe", "Wärmepumpe", "Sole-/Erd-Wärmepumpe"],
      ["Grundwasser-Wärmepumpe", null, "Grundwasser-Wärmepumpe"], ["Wasser-Wasser", null, "Grundwasser-Wärmepumpe"],
    ];
    for (const [preferred, planned, expected] of cases) expect(wattfoxPumpType(preferred, planned), `${preferred} / ${planned}`).toBe(expected);
    // am Lead: ohne Angabe Luft, „Erdwärmepumpe“ als bevorzugte Wärmepumpe → Erd – Nutzung immer beides
    expect(wattfoxPayload({ ...wp, ...custom({ installationszeitraum: "1-3 Monate" }) }).payload).toMatchObject({ wp_artderpumpe: "Luft-Wärmepumpe", wp_nutzung: ["zum Heizen", "zur Brauchwassererwärmung"] });
    expect(wattfoxPayload({ ...wp, ...custom({ installationszeitraum: "1-3 Monate", bevorzugte_waermepumpe: "Erdwärmepumpe" }) }).payload).toMatchObject({ wp_artderpumpe: "Sole-/Erd-Wärmepumpe" });
  });

  it("Photovoltaik mit Wärmepumpe als Zusatzinteresse: drei Zeilen (mit Dachmaterial) – und die Felder der Wärmepumpe", () => {
    const { payload } = wattfoxPayload({ ...pv, ...custom({ umsetzung: "1-3 Monate", waermepumpe: "Ja", dachmaterial: "Blechdach / Metalldach", entscheider: "Ja, Eigentümergemeinschaft", erreichbarkeit: "abends" }) });
    expect(payload).toMatchObject({ productId: 2, childinterests: [6], otherinterests: [20], wp_artderpumpe: "Luft-Wärmepumpe", wp_nutzung: ["zum Heizen", "zur Brauchwassererwärmung"] });
    expect(lines(payload)).toEqual(["Erreichbarkeit: abends", "Eigentümer: Ja, Eigentümergemeinschaft", "Dachmaterial: Blechdach / Metalldach"]);
  });

  it("ohne diese Angaben kein Freitext; Testleads tragen weiter den Vermerk in der ersten Zeile, danach dieselben Zeilen", () => {
    expect(wattfoxPayload({ ...pv, ...custom({ umsetzung: "1-3 Monate", dachart: "Satteldach", kundenalter: "61" }) }).payload.notes).toBeUndefined();
    for (const test of wattfoxTestLeads({ all: true })) {
      const sent = lines(wattfoxPayload(test.values).payload);
      expect(sent[0], test.label).toBe(WATTFOX_TEST_NOTE);
      for (const line of sent.slice(1)) expect(/^(Erreichbarkeit|Eigentümer|Dachmaterial): /.test(line), `${test.label}: ${line}`).toBe(true);
    }
  });

  it("die Prüfung jeder Zeile bleibt: nichts zu Agent, Aufnahme, Gespräch, Opt-in, Bewertung – auch nicht in der Erreichbarkeit", () => {
    const lead = { id: 475, publicId: "V475LEAD", firstName: "Erika", lastName: "Beispiel", email: "erika@beispiel.example", phone: "+49 761 4750001", postcode: "79110", city: "Freiburg", country: "DE",
      metadata: { anrede: "Frau", street: "Musterweg 5", umsetzung: "1-3 Monate", dachmaterial: "Naturschiefer", entscheider: "Ja", erreichbarkeit: "laut Telefonat ab 17 Uhr", recording: "https://aufnahme.example/v475.mp3", agentName: "Alex Beispielagent", optInNumber: "OPT-2026-000475", callScore: 91 },
      createdAt: new Date("2026-12-10T09:00:00Z") };
    const built = buildEndpointBody({ bodyTemplate: WATTFOX_TEMPLATE, omitAutoFields: true, valueMappings: [] }, leadTemplateValues(lead, { name: "Photovoltaik", shortcode: "PV" }));
    expect(lines(built.payload as Record<string, unknown>)).toEqual(["Eigentümer: Ja", "Dachmaterial: Naturschiefer"]); // die Erreichbarkeit nennt das Telefonat – die ganze Zeile bleibt weg
    for (const part of ["Telefonat", "aufnahme.example", "Beispielagent", "OPT-2026", "callScore"]) expect(built.body, part).not.toContain(part);
  });
});

describe("Version 475 – kennt Wattfox einen Wert nicht, fällt nur das Feld weg (nichts mehr im Freitext)", () => {
  it("wattfoxWithoutField: das Feld fällt weg, der Freitext bleibt, wie er ist", () => {
    expect(wattfoxWithoutField({ firstname: "Max", hz_gasanschluss: "Ja, im Haus", notes: "Erreichbarkeit: abends" }, "hz_gasanschluss")).toEqual({ payload: { firstname: "Max", notes: "Erreichbarkeit: abends" }, label: "Gasanschluss", value: "Ja, im Haus" });
    expect(wattfoxWithoutField({ wp_nutzung: ["zum Heizen", "zur Brauchwassererwärmung"] }, "wp_nutzung")).toEqual({ payload: {}, label: "Nutzung der Wärmepumpe", value: "zum Heizen, zur Brauchwassererwärmung" });
    expect(wattfoxWithoutField({ firstname: "Max", notes: "Eigentümer: Ja" }, "firstname")).toBeNull(); // Pflichtangaben bleiben
  });

  it("Lead-Log, Seite „API-Fehler“, Endpoint und Hilfe sagen es so", () => {
    const sender = read("./outbound-endpoints.ts");
    expect(sender).toContain("export type DroppedField = { field: string; label: string; value: string };"); expect(sender).not.toContain("noted: without.noted"); expect(sender).not.toContain("item.noted");
    expect(sender).toContain("note: `Wattfox kennt den Wert ${list} nicht – ohne ${one ? \"dieses Feld\" : \"diese Felder\"} gesendet.`.slice(0, 900) });");
    const explained = explainApiError({ status: 400, body: JSON.stringify({ status: "error", error: "4013: Invalid option \"Ja, im Haus\" for field hz_gasanschluss" }) });
    expect(explained).toMatchObject({ kind: "daten", fix: "warten", advice: "Seit Version 414 geht der Lead dann ohne dieses Feld raus. Einfach noch einmal ausliefern." });
    expect(read("../client/src/components/IntegrationTab.tsx")).toContain("Im Hinweisfeld steht nur, was die Qualitätskontrolle von Wattfox vor dem Anruf braucht: Erreichbarkeit, Eigentümer und bei Photovoltaik das Dachmaterial. Nie dabei: Agent, Aufnahme, Gespräch, Opt-in, Bewertung und Herkunft der Anzeige.");
    const help = helpAnswer("Was steht bei Wattfox im Hinweisfeld?");
    expect(help).toContain("Dort stehen nur noch drei Angaben, in dieser Reihenfolge: Erreichbarkeit, Eigentümer und – bei Photovoltaik – das Dachmaterial.");
    expect(help).toContain("Art der Wärmepumpe (immer „Luft-Wärmepumpe“ – eine Erd-Wärmepumpe nur, wenn der Kunde ausdrücklich nur sie will");
    expect(help).toContain("Nutzung („zum Heizen“ und „zur Brauchwassererwärmung“");
    expect(help).toContain("Die Änderung gilt für Leads, die ab Version 475 rausgehen"); expect(help).not.toContain("Freitext (notes): Alles, wofür Wattfox ein Feld hat");
    expect(helpAnswer("Kennt Wattfox einen Wert nicht – was passiert bei API-Fehler?")).not.toContain("der Wert steht seit Version 471 wieder im Hinweisfeld");
  });

  it("im Code: genau drei Zeilen fürs Hinweisfeld, in dieser Reihenfolge – kein zweiter Weg", () => {
    const source = read("../shared/wattfox.ts");
    const first = source.indexOf('note("Erreichbarkeit", '); const second = source.indexOf('note("Eigentümer", '); const third = source.indexOf('if (withPv) note("Dachmaterial", ');
    expect(first).toBeGreaterThan(0); expect(second).toBeGreaterThan(first); expect(third).toBeGreaterThan(second);
    expect(source.match(/\bnote\("/g)).toHaveLength(3); expect(source.match(/notes\.push\(/g)).toHaveLength(1); expect(source).not.toContain("exactOr(");
    expect(source).toContain("wp_nutzung: [...WATTFOX_HEAT_PUMP_USE],"); expect(source).toContain("wp_artderpumpe: wattfoxPumpType(pumpRaw, plannedRaw),");
  });
});
