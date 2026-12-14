import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { correctionCell, correctionHints, correctionText } from "../shared/api-correction";
import { buildApiErrorOverview, suggestEmail, type ApiEventRow, type ApiLeadRow } from "../shared/api-errors";
import { API_EXPORT_HEAD, buildApiErrorExport } from "../shared/api-error-export";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * Version 505 – Wunsch vom 14.12., 11:11: „ich will, dass die Korrektur direkt dabei steht“. Auf „API-Fehler“ und im Download steht bei jedem
 * Lead, was zu ändern oder zu prüfen ist. Alle Namen, Adressen und Werte sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const CRITERIA = '{"code":4,"error":"no partner due to response criteria"}';
const SPAM = '{"code":2,"error":"spam detected"}';

describe("v505 – Vorschläge aus den Angaben des Leads", () => {
  it("Wärmepumpe: „Neubau: Ja“ trotz Gasheizung → Nein; künftige Heizung „Holz/Pellets“ → Wärmepumpe (mit dem Wunsch des Kunden)", () => {
    const hints = correctionHints({ categoryName: "Wärmepumpe", metadata: { wp_ist_neubau: "Ja", wp_aktuelle_heizsystem: "Erdgas", wp_geplantes_heizsystem: "Holz/pallets", wp_bevorzugte_waermepumpe: "Luftwärmepumpe", wp_ist_eigentuemer: "Ja" }, refusal: { status: 422, body: CRITERIA }, buyerName: "Aroundhome" });
    expect(hints.map((hint) => [hint.key, hint.label, hint.from, hint.to, hint.action])).toEqual([
      ["wp_ist_neubau", "WP Neubau", "Ja", "Nein", "setzen"],
      ["wp_geplantes_heizsystem", "WP Geplantes Heizsystem", "Holz/pallets", "Wärmepumpe", "setzen"],
    ]);
    expect(hints[0].why).toBe("Im Haus ist schon eine Heizung („Erdgas“) – ein Neubau hat noch keine. Mit „Ja“ geht der Lead als Neubau raus.");
    expect(hints[1].why).toBe("Der Lead ist für eine Wärmepumpe (gewünscht: „Luftwärmepumpe“) – als künftige Heizung steht aber „Holz/pallets“. So passt er zu keinem Wärmepumpen-Betrieb.");
  });
  it("nichts zu ändern: Wärmepumpe als künftige Heizung, Neubau ohne Heizung, Wahrheitswerte als Ja/Nein", () => {
    expect(correctionHints({ categoryName: "Wärmepumpe", metadata: { wp_ist_neubau: "Nein", wp_aktuelles_heizsystem: "Heizöl", wp_geplantes_heizsystem: "Luft-Wasser-Wärmepumpe", wp_ist_eigentuemer: "Ja" } })).toEqual([]);
    expect(correctionHints({ categoryName: "Wärmepumpe", metadata: { wp_ist_neubau: "Ja", wp_aktuelles_heizsystem: "Erstinstallation/ Neubauprojekt" } })).toEqual([]);
    const flag = correctionHints({ categoryName: "Wärmepumpe", metadata: { wp_ist_neubau: true, wp_aktuelles_heizsystem: "Erdgas" } });
    expect(flag.map((hint) => [hint.from, hint.to])).toEqual([["Ja", "Nein"]]);
    // künftige Heizung zählt nur bei Wärmepumpen-Leads
    expect(correctionHints({ categoryName: "Photovoltaik", metadata: { wp_geplantes_heizsystem: "Heizöl" } })).toEqual([]);
  });
  it("Eigentümer „Nein“: nur prüfen – nie ein Wert zum Übernehmen; die Angabe, die wirklich rausgeht (Reihenfolge wie bei Aroundhome)", () => {
    const pv = correctionHints({ categoryName: "Photovoltaik", metadata: { pv_ist_eigentuemer: "Nein" }, buyerName: "Aroundhome" });
    expect(pv).toEqual([{ key: "pv_ist_eigentuemer", label: "PV Eigentümer", from: "Nein", to: null, action: "pruefen", why: "Aroundhome nimmt nur Eigentümer. Gespräch anhören: Gehört das Haus dem Partner oder den Eltern und entscheidet der Kunde mit, auf „Ja“ setzen – sonst abhaken." }]);
    expect(correctionHints({ categoryName: "Wärmepumpe", metadata: { wp_ist_eigentuemer: false }, buyerName: "Solar Nord" })[0].why.startsWith("Die meisten Käufer nehmen nur Eigentümer.")).toBe(true);
    // Photovoltaik: „PV Eigentümer: Ja“ geht vor dem Feld der Wärmepumpe (v499) – kein Vorschlag
    expect(correctionHints({ categoryName: "Photovoltaik", metadata: { pv_ist_eigentuemer: "Ja", wp_ist_eigentuemer: "Nein" } })).toEqual([]);
    // Wärmepumpe: das eigene Feld zuerst
    expect(correctionHints({ categoryName: "Wärmepumpe", metadata: { wp_ist_eigentuemer: "Ja", pv_ist_eigentuemer: "Nein" } })).toEqual([]);
  });
  it("E-Mail: vertippter Anbieter (oft „spam detected“) → richtiger Anbieter; Spam ohne erkennbaren Fehler → prüfen", () => {
    const email = "max.muster@gmai.com";
    const typo = correctionHints({ categoryName: "Photovoltaik", metadata: {}, email, emailSuggestion: suggestEmail(email), refusal: { status: 400, body: SPAM } });
    expect(typo).toEqual([{ key: "email", label: "E-Mail-Adresse", from: email, to: "max.muster@gmail.com", action: "setzen", why: "Der Empfänger hält den Lead für Spam – der Anbieter ist vertippt („gmai.com“ statt „gmail.com“)." }]);
    expect(correctionHints({ categoryName: "Photovoltaik", metadata: {}, email, emailSuggestion: suggestEmail(email) })[0].why).toBe("Der Anbieter ist wahrscheinlich vertippt („gmai.com“ statt „gmail.com“).");
    const spam = correctionHints({ categoryName: "Photovoltaik", metadata: {}, email: "max.muster@beispiel.de", emailSuggestion: suggestEmail("max.muster@beispiel.de"), refusal: { status: 400, body: SPAM } });
    expect(spam.map((hint) => [hint.key, hint.to, hint.action])).toEqual([["email", null, "pruefen"]]);
  });
  it("Text für den Download", () => {
    const [neubau] = correctionHints({ categoryName: "Wärmepumpe", metadata: { wp_ist_neubau: "Ja", wp_aktuelles_heizsystem: "Erdgas" } });
    expect(correctionText(neubau)).toBe("WP Neubau: „Ja“ → „Nein“ (Im Haus ist schon eine Heizung („Erdgas“) – ein Neubau hat noch keine. Mit „Ja“ geht der Lead als Neubau raus.)");
    const [owner] = correctionHints({ categoryName: "Photovoltaik", metadata: { pv_ist_eigentuemer: "Nein" } });
    expect(correctionText(owner).startsWith("PV Eigentümer: „Nein“ – prüfen: Die meisten Käufer nehmen nur Eigentümer.")).toBe(true);
    expect(correctionCell([neubau, owner]).split(" | ")).toHaveLength(2); expect(correctionCell([])).toBe("");
  });
});

describe("v505 – Vorschläge auf der Seite und im Download", () => {
  const now = new Date("2026-12-14T10:00:00Z"); const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const lead = (id: number, values: Partial<ApiLeadRow> = {}): ApiLeadRow => ({ id, publicId: `L${id}`, firstName: "Vor", lastName: `Nach${id}`, email: `lead${id}@beispiel.de`, phone: "+4915112340071", postcode: "48249", city: "Dülmen", country: "DE", status: "genehmigt", categoryId: 2, supplierName: "OnDialer", metadata: {}, createdAt: ago(600), ...values });
  let eventId = 0;
  const event = (values: Partial<ApiEventRow>): ApiEventRow => ({ id: (eventId += 1), leadId: null, integrationId: null, endpointId: 10, eventType: "abgelehnt", responseStatus: null, responseBody: null, externalReference: null, occurredAt: ago(60), ...values });
  const answers = { wp_ist_neubau: "Ja", wp_aktuelles_heizsystem: "Erdgas", wp_geplantes_heizsystem: "Wärmepumpe", wp_ist_eigentuemer: "Ja" };
  const overview = buildApiErrorOverview({
    now, days: 30, categories: [{ id: 1, name: "Photovoltaik" }, { id: 2, name: "Wärmepumpe" }], integrations: [], deliveries: [], notes: [],
    endpoints: [{ id: 10, url: "https://api.aroundhome.example/inquiries", enabled: true, buyerName: "Aroundhome", categoryName: "Wärmepumpe", membershipId: 7 }],
    leads: [lead(1, { metadata: answers }), lead(2, { metadata: answers }), lead(3, { categoryId: 1, email: "anna.beispiel@gmai.com" })],
    events: [
      event({ leadId: 1, responseStatus: 422, responseBody: CRITERIA }),
      event({ leadId: 2, responseStatus: 503, responseBody: "Service Unavailable" }), // Störung: liegt nicht an den Angaben → keine Vorschläge
      event({ leadId: 3, responseStatus: 400, responseBody: SPAM }),
    ],
  });
  const problem = (publicId: string) => overview.problems.find((row) => row.publicId === publicId)!;

  it("je Lead in der Liste – nur, wenn es an den Angaben liegen kann", () => {
    expect(problem("L1").fixes!.map((fix) => [fix.label, fix.from, fix.to])).toEqual([["WP Neubau", "Ja", "Nein"]]);
    expect(problem("L2").kind).toBe("stoerung"); expect(problem("L2").fixes).toEqual([]);
    expect(problem("L3").fixes!.map((fix) => [fix.key, fix.to])).toEqual([["email", "anna.beispiel@gmail.com"]]);
  });
  it("Download: Spalte „Korrektur“ gleich nach „Was tun“ – bei den offenen Problemen und bei allen Absagen", () => {
    expect(API_EXPORT_HEAD.indexOf("Korrektur")).toBe(API_EXPORT_HEAD.indexOf("Was tun") + 1);
    const at = API_EXPORT_HEAD.indexOf("Korrektur");
    const input = { since: ago(60 * 24 * 30).getTime(), until: Number.POSITIVE_INFINITY, leads: [lead(1, { metadata: answers }), lead(3, { categoryId: 1, email: "anna.beispiel@gmai.com" })] as never, events: [event({ leadId: 1, responseStatus: 422, responseBody: CRITERIA }), event({ leadId: 3, responseStatus: 400, responseBody: SPAM })], endpoints: [{ id: 10, buyerName: "Aroundhome", membershipId: 7, host: "api.aroundhome.example" }], integrations: [], categories: [{ id: 1, name: "Photovoltaik" }, { id: 2, name: "Wärmepumpe" }], fields: [] };
    const open = buildApiErrorExport({ ...input, scope: "probleme", problems: [problem("L1"), problem("L3")] });
    expect(open.columns[at]).toBe("Korrektur");
    expect(open.rows[0][at]).toBe("WP Neubau: „Ja“ → „Nein“ (Im Haus ist schon eine Heizung („Erdgas“) – ein Neubau hat noch keine. Mit „Ja“ geht der Lead als Neubau raus.)");
    expect(open.rows[1][at]).toContain("E-Mail-Adresse: „anna.beispiel@gmai.com“ → „anna.beispiel@gmail.com“");
    const all = buildApiErrorExport({ ...input, scope: "absagen" });
    expect(all.rows.map((row) => row[at]).sort()).toEqual([open.rows[0][at], open.rows[1][at]].sort());
  });
});

describe("v505 – Seite, Formular und Hilfe", () => {
  it("„API-Fehler“: Block „Korrektur“ in jeder Zeile, „Korrektur übernehmen“ trägt die Werte ins Formular ein (gespeichert wird erst von Hand)", () => {
    const page = read("../client/src/components/ApiErrorsWorkspace.tsx");
    expect(page).toContain('<div className="af-fix" role="note" aria-label="Korrektur">');
    expect(page).toContain("Korrektur übernehmen</Button>");
    expect(page).toContain('<div className="af-edit-fix" role="group" aria-label="Vorgeschlagene Korrektur">');
    expect(page).toContain("Nur ändern, wenn du es im Gespräch gehört hast.");
    expect(page).toContain('const primary = settable && base !== "schnittstelle" && base !== "lieferkette" ? "uebernehmen" : base;');
    const css = read("../client/src/bausteine.css"); expect(css).toContain(".af-fix{"); expect(css).toContain(".af-edit-fix{");
    expect(css).not.toMatch(/\.af-fix[^{]*\{[^}]*background/); // keine farbige Fläche
  });
  it("Hilfe", () => {
    expect(HELP_TOPICS.some((topic) => topic.id === "korrektur-direkt-dabei-505")).toBe(true);
    const answer = helpAnswer("Wo steht die Korrektur direkt beim Lead?");
    expect(answer).toContain("Korrektur direkt beim Lead (seit Version 505"); expect(answer).toContain("„Korrektur übernehmen“");
  });
});
