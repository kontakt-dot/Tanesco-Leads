/**
 * v517 – Meldung vom 16.12. (13:07): „Der ist als PV angekommen, aber eigentlich ist das WP.“
 * OnDialer hatte „category“: „WP“ geschickt. Die Software kannte die Rufnummer aber schon als Kontakt mit Photovoltaik (früherer Anrufversuch
 * oder hochgeladene Liste) – bei der Freigabe bekam der Lead die Kategorie des Kontakts. Seit v517 gilt die Kategorie, die der Dialer im
 * freigegebenen Gespräch ausdrücklich nennt. Alle Namen, Nummern und Felder hier sind erfunden.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { callCategorySource, matchDialerCategory } from "../shared/dialer-contact";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const categories = [{ id: 1, name: "Photovoltaik", shortcode: "PV" }, { id: 2, name: "Wärmepumpe", shortcode: "WP" }, { id: 3, name: "Photovoltaik & Wärmepumpe", shortcode: "PVWP" }];

describe("v517 Kategorie laut Dialer bei der Freigabe", () => {
  it("eine Meldung wie am 16.12.: „WP“ ist ausdrücklich genannt – leere pv_-Felder aus dem Formular ändern daran nichts", () => {
    const payload = { call_id: "erfunden-517", phone: "+49 30 5170000", agent: "Agent Beispiel", category: "WP", campaign: "FB PV & WP - FOX", consent: true, contact: { id: 517, first_name: "Erik", last_name: "Erfunden", fields: { pv_stromverbrauch: null, pv_monatliche_stromkosten: null, pv_dachart: null, wp_aktuelles_heizsystem: "Gas" } } };
    expect(matchDialerCategory(categories, "WP")?.id).toBe(2);
    expect(callCategorySource(payload, {}, categories, 2)).toBe("dialer");
    // nur aus den Feldnamen geschlossen (kein „category“) – das zählt nicht als ausdrücklich genannt
    expect(callCategorySource({ phone: "+49 30 5170000", contact: { first_name: "Erik", fields: { wp_a: "1", wp_b: "2" } } }, {}, categories, 2)).toBe("dialer-felder");
    // etwas, das zu keiner Kategorie passt: Die Kategorie kommt aus dem Gespräch
    expect(matchDialerCategory(categories, "Heizung")).toBeNull();
    expect(callCategorySource({ category: "Heizung" }, {}, categories, 1)).toBe("gespraech");
  });

  it("bei der Freigabe gilt die ausdrücklich genannte Kategorie – vor der des Kontakts und der Liste", () => {
    const qa = read("./call-qa.ts");
    const helper = qa.slice(qa.indexOf("async function explicitDialerCategory("), qa.indexOf("async function dialerContactCategory("));
    expect(helper).toContain('=== "dialer" ? call.leadCategoryId : null;'); // nur „laut Dialer“, nicht aus den Feldern oder dem Gespräch
    const body = qa.slice(qa.indexOf("async function dialerContactCategory("), qa.indexOf("/** Kampagne bei uns für einen Kampagnennamen vom Dialer"));
    expect(body).toContain("const named = await explicitDialerCategory(db, tenantId, callId)");
    expect(body).toContain("if (named) { if (named === contact.categoryId) return null; await allowBatchCategory(db, batch, named); return named; }");
    expect(body.indexOf("const named")).toBeLessThan(body.indexOf("if (contact.categoryId || !isDialerBatch(batch)) return null;")); // bis v516 stand die Kategorie des Kontakts davor
    // alle vier Wege der Freigabe (KI, von Hand, Prüffrage geändert, Lead nachgeholt) holen die Kategorie hier
    expect(qa.match(/const categoryId = await dialerContactCategory\(/g)).toHaveLength(4);
    // ein schon vorhandener Lead bleibt, wie er ist (meist schon beim Käufer)
    expect(qa).toContain("if (call.leadId) return (await db.select().from(leads).where(eq(leads.id, call.leadId)).limit(1))[0];");
  });

  it("Gespräch: nennt der Dialer etwas Unbekanntes, steht es hinter der Kategorie", () => {
    const ui = read("../client/src/components/CallQaWorkspace.tsx");
    expect(ui).toContain("const unmatched = source === \"gespraech\" && dialerCategory ? dialerCategory : null;");
    expect(ui).toContain("vom Dialer passt zu keiner Kategorie");
  });

  it("Hilfe erklärt die Kategorie laut Dialer", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "kategorie-laut-dialer-517")!;
    expect(topic.answer).toContain("seit Version 517"); expect(topic.answer).toContain("Nichts ändert sich rückwirkend");
    for (const said of ["Der Lead ist als PV angekommen, aber eigentlich ist das WP", "Warum Photovoltaik statt Wärmepumpe?", "Gilt die Kategorie laut Dialer?"]) expect(topic.keys.test(said), said).toBe(true);
    expect(helpAnswer("Der Lead ist als PV angekommen, aber eigentlich ist das WP – warum?")).toContain("seit Version 517");
    const older = HELP_TOPICS.find((item) => item.id === "kategorie-aus-gespraech")!;
    expect(older.answer).toContain("bekommt der Lead seit Version 517 genau diese");
  });
});
