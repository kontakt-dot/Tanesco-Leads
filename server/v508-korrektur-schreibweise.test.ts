import { describe, expect, it } from "vitest";
import { correctionHints } from "../shared/api-correction";
import { buildApiErrorOverview, type ApiEventRow, type ApiLeadRow } from "../shared/api-errors";

/**
 * Version 508 – zweite Datei „API-Fehler“ vom 14.12. (13:48: „was ist hier mit? … sag, was ich korrigieren soll“): Bei den Photovoltaik-Leads mit
 * „PV Eigentümer: Nein“ fehlte der Hinweis in „Korrektur“ – OnDialer schreibt den Namen der Angabe anders, als die Korrektur suchte. Aroundhome las sie trotzdem
 * (dort zählt nur Buchstaben und Ziffern). Dazu: Wärmepumpe in einer Eigentumswohnung – zwei Absagen trotz sonst passender Angaben. Alle Werte sind erfunden.
 */
const CRITERIA = { status: 422, body: '{"code":4,"error":"no partner due to response criteria"}' };

describe("v508 – Angaben in jeder Schreibweise (wie Aroundhome sie liest)", () => {
  it("„PV Eigentümer: Nein“ – egal ob pv_ist_eigentuemer, PV_Ist_Eigentümer, „pv ist eigentümer“ oder PV-Eigentümer", () => {
    for (const key of ["pv_ist_eigentuemer", "PV_Ist_Eigentümer", "pv ist eigentümer", "PV-Eigentümer", "pv_eigentümer"]) {
      const hints = correctionHints({ categoryName: "Photovoltaik", metadata: { [key]: "Nein", "PV Selbst Behownt": "ja" }, refusal: CRITERIA, buyerName: "Aroundhome" });
      expect(hints.map((hint) => [hint.key, hint.label, hint.from, hint.to, hint.action]), key).toEqual([[key, "PV Eigentümer", "Nein", null, "pruefen"]]);
    }
  });
  it("Reihenfolge wie bei Aroundhome: bei Photovoltaik das Feld der Photovoltaik vor dem der Wärmepumpe – auch in anderer Schreibweise", () => {
    expect(correctionHints({ categoryName: "Photovoltaik", metadata: { "WP_Ist_Eigentümer": "Ja", "PV_Ist_Eigentümer": "Nein" } }).map((hint) => hint.key)).toEqual(["PV_Ist_Eigentümer"]);
    expect(correctionHints({ categoryName: "Wärmepumpe", metadata: { "WP Ist Eigentümer": "Ja", "PV Ist Eigentümer": "Nein" } })).toEqual([]);
    expect(correctionHints({ categoryName: "Wärmepumpe", metadata: { "WP-Ist-Neubau": "Ja", "WP Aktuelles Heizsystem": "Erdgas" } }).map((hint) => [hint.key, hint.to])).toEqual([["WP-Ist-Neubau", "Nein"]]);
  });
});

describe("v508 – Wärmepumpe in einer Eigentumswohnung: nur prüfen", () => {
  it("Hinweis mit dem Gebäudetyp, kein Wert zum Übernehmen; bei Photovoltaik oder einem Haus nicht", () => {
    const [hint] = correctionHints({ categoryName: "Wärmepumpe", metadata: { wp_gebaeudetyp: "Eigentumswohnung", wp_ist_eigentuemer: "Ja", wp_geplantes_heizsystem: "Wärmepumpe" }, refusal: CRITERIA, buyerName: "Aroundhome" });
    expect(hint).toEqual({ key: "wp_gebaeudetyp", label: "WP Gebäudetyp", from: "Eigentumswohnung", to: null, action: "pruefen", why: "Für eine Wärmepumpe in einer Wohnung findet Aroundhome meist keinen Fachbetrieb. Gespräch anhören: Ist es doch ein Haus, den Gebäudetyp ändern – sonst abhaken oder an einen anderen Käufer geben." });
    expect(correctionHints({ categoryName: "Wärmepumpe", metadata: { wp_gebaeudetyp: "Ein-/Zweifamilienhaus" } })).toEqual([]);
    expect(correctionHints({ categoryName: "Wärmepumpe", metadata: { wp_gebaeudetyp: "Mehrfamilienhaus mit 6 Wohnungen" } })).toEqual([]);
    expect(correctionHints({ categoryName: "Photovoltaik", metadata: { wp_gebaeudetyp: "Eigentumswohnung" } })).toEqual([]);
  });
  it("auf der Seite „API-Fehler“ und im Download (dieselbe Rechnung)", () => {
    const now = new Date("2026-12-14T13:00:00Z");
    const lead: ApiLeadRow = { id: 1, publicId: "L1", firstName: "Vor", lastName: "Nach", email: "vor.nach@beispiel.de", phone: "+4915112340071", postcode: "48249", city: "Dülmen", country: "DE", status: "genehmigt", categoryId: 2, supplierName: "OnDialer", metadata: { "WP Gebäudetyp": "Eigentumswohnung", "PV_Ist_Eigentümer": "Nein" }, createdAt: new Date(now.getTime() - 3_600_000) };
    const event: ApiEventRow = { id: 1, leadId: 1, integrationId: null, endpointId: 10, eventType: "abgelehnt", responseStatus: 422, responseBody: CRITERIA.body, externalReference: null, occurredAt: new Date(now.getTime() - 600_000) };
    const overview = buildApiErrorOverview({ now, days: 30, categories: [{ id: 2, name: "Wärmepumpe" }], integrations: [], deliveries: [], notes: [], endpoints: [{ id: 10, url: "https://api.aroundhome.example/inquiries", enabled: true, buyerName: "Aroundhome", categoryName: "Wärmepumpe", membershipId: 7 }], leads: [lead], events: [event] });
    // Bei der Wärmepumpe zählt das Feld der Photovoltaik nur, wenn sonst nichts da ist (wie bei Aroundhome, v499) – hier steht kein WP-Eigentümer, also gilt „PV Eigentümer: Nein“
    expect(overview.problems[0].fixes!.map((fix) => [fix.label, fix.action])).toEqual([["PV Eigentümer", "pruefen"], ["WP Gebäudetyp", "pruefen"]]);
  });
});
