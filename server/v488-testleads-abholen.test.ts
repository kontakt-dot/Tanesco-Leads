import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUYER_PULL_TEST_COUNT, buyerPullItem, findBuyerTestItem, isBuyerPullTest, pageBuyerItems } from "../shared/buyer-pull";
import { isConversationKey, isOptInKey } from "../shared/lead-fields";
import { helpAnswer } from "../shared/help-knowledge";
import { contractStarter } from "../shared/contracts";
import { leadTemplateValues } from "./outbound-templates";
import { buyerTestItems } from "./buyer-pull";
import { WAERMEKRAFT_LEAD_FIELDS, presetByKey } from "../shared/call-qa-presets";
import { campaignKey, resolveDialerCampaign } from "../shared/dialer-campaign";

/**
 * Version 488 – Testleads zum Abholen (Wunsch vom 11.12.: „Wir brauchen da Testleads auch für die“ – die IT von Wärmekraft soll das Abholen
 * ausprobieren können). Mit „?test=1“ gibt es drei erfundene Leads; nichts wird berechnet oder gespeichert. Alle Namen und Angaben sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const category = { name: "Wärmepumpe", shortcode: "WP", conversationKeys: ["agent_notiz"] };
const fields = [
  { fieldKey: "gebaeudetyp", label: "Gebäudetyp", fieldType: "auswahl", options: ["Ein-/Zweifamilienhaus", "Mehrfamilienhaus"] },
  { fieldKey: "wohnflaeche", label: "Wohnfläche", fieldType: "zahl", options: null },
  { fieldKey: "foerderung", label: "Förderung gewünscht", fieldType: "ja_nein", options: null },
  { fieldKey: "projektstart", label: "Projektstart", fieldType: "text", options: [] },
  { fieldKey: "agent_notiz", label: "Notiz des Agenten", fieldType: "notiz", options: null },
];
const now = new Date("2026-12-11T14:00:00.000Z");

describe("v488 – Testleads zum Abholen", () => {
  it("drei Testleads wie echte abgeholte Leads: Nummern 1–3, test: true, Kontakt erfunden, Felder der Kategorie – ohne Gespräch und Einwilligung", () => {
    const items = buyerTestItems({ category, fields, price: "45.00", now });
    expect(items).toHaveLength(BUYER_PULL_TEST_COUNT);
    expect(items.map((item) => [item.delivery_id, item.lead_number, item.lead_id, item.test, item.reported])).toEqual([[1, 1, "TEST-1", true, null], [2, 2, "TEST-2", true, null], [3, 3, "TEST-3", true, "duplicate"]]);
    expect(items[0]).toMatchObject({ category: "Wärmepumpe", price_net: "45.00", salutation: "Herr", first_name: "Max", last_name: "Mustermann", email: "max.mustermann@example.com", street: "Musterstraße", house_number: "1", postal_code: "60311", city: "Frankfurt am Main", country_code: "DE", delivered_at: "2026-12-11T13:30:00.000Z" });
    expect(items[1]).toMatchObject({ salutation: "Frau", first_name: "Erika", street: "Beispielweg", house_number: "12a", postal_code: "64283", city: "Darmstadt" });
    expect(items[0].answers).toEqual({ gebaeudetyp: "Ein-/Zweifamilienhaus", wohnflaeche: "120", foerderung: "Ja", projektstart: "Beispiel Projektstart" });
    expect(items[1].answers).toMatchObject({ gebaeudetyp: "Mehrfamilienhaus", wohnflaeche: "150", foerderung: "Nein" });
    for (const item of items) {
      expect(item.email.endsWith("@example.com")).toBe(true);
      expect(item.phone.startsWith("+49")).toBe(true); // erfundene Nummer, gleiche Form wie echte
      for (const key of Object.keys(item.answers)) { expect(isConversationKey(key), key).toBe(false); expect(isOptInKey(key), key).toBe(false); }
      expect(item.answers).not.toHaveProperty("agent_notiz"); // Gesprächsfeld der Kategorie geht nie mit
    }
    // gleiche Form wie ein echter Lead (gleiche Schlüssel)
    const real = buyerPullItem({ deliveryId: 9, deliveredAt: now, price: "45", categoryName: "Wärmepumpe", reported: null, values: leadTemplateValues({ id: 9, publicId: "WK1", firstName: "A", lastName: "B", email: null, phone: null, postcode: "60311", city: "Frankfurt am Main", country: "DE", metadata: {}, createdAt: now }, category) });
    expect(Object.keys(items[0]).sort()).toEqual(Object.keys(real).sort());
    expect(real.test).toBe(false);
  });

  it("Wärmekraft: Testleads mit genau den Angaben, die OnDialer schickt (Vorlage) – nur Antworten, die Wärmekraft nimmt", () => {
    const preset = presetByKey("waermekraft-wp")!;
    expect(preset.leadFields).toBe(WAERMEKRAFT_LEAD_FIELDS);
    expect(WAERMEKRAFT_LEAD_FIELDS.map((field) => field.fieldKey)).toEqual(["gebaeudetyp", "haustyp", "ist_eigentuemer", "baujahr", "beheizte_flaeche", "aktuelles_heizsystem", "alter_heizung", "bevorzugte_waermepumpe", "personen_im_haushalt", "installationszeitraum", "waermepumpe_solar"]);
    const fields = WAERMEKRAFT_LEAD_FIELDS.map((field) => ({ fieldKey: field.fieldKey, label: field.label, fieldType: field.fieldType, options: field.testValues ? [...field.testValues] : field.options ? [...field.options] : null, example: field.example }));
    const items = buyerTestItems({ category, fields, price: "45.00", now });
    expect(items[0].answers).toEqual({ gebaeudetyp: "Ein-/Zweifamilienhaus", haustyp: "freistehend", ist_eigentuemer: "Ja", baujahr: "1985", beheizte_flaeche: "140", aktuelles_heizsystem: "Gas", alter_heizung: "18", bevorzugte_waermepumpe: "Luftwärmepumpe", personen_im_haushalt: "4", installationszeitraum: "so schnell wie möglich", waermepumpe_solar: "Ja" });
    expect(items.map((item) => [item.answers.ist_eigentuemer, item.answers.installationszeitraum])).toEqual([["Ja", "so schnell wie möglich"], ["Ja", "in 1 bis 3 Monaten"], ["Ja", "in 3 bis 6 Monaten"]]);
    for (const field of WAERMEKRAFT_LEAD_FIELDS) { expect(isConversationKey(field.fieldKey), field.fieldKey).toBe(false); expect(isOptInKey(field.fieldKey), field.fieldKey).toBe(false); }
    // Server: Ist der Käufer der feste Käufer einer Kampagne mit solcher Vorlage, gelten deren Angaben
    expect(read("server/buyer-pull.ts")).toContain("eq(callQaCampaigns.buyerUserId, membership.userId)");
  });

  it("Kampagne vom Dialer: „Waermekraft“ (ohne Umlaut) landet in der Kampagne „Wärmekraft“", () => {
    expect(campaignKey("Waermekraft")).toBe(campaignKey("Wärmekraft"));
    expect(resolveDialerCampaign("WAERMEKRAFT", [{ name: "Wattfox" }, { name: "Wärmekraft" }], null)).toEqual({ campaign: "Wärmekraft", via: "name" });
    expect(resolveDialerCampaign("Wärmekraft", [{ name: "Wärmekraft" }], null)).toEqual({ campaign: "Wärmekraft", via: "name" });
  });

  it("ohne Bestellung: Testleads trotzdem – ohne Kategorie und Angaben, Preis 0", () => {
    const items = buyerTestItems({ category: null, fields: [], price: 0, now });
    expect(items.map((item) => [item.category, item.price_net, Object.keys(item.answers).length])).toEqual([[null, "0.00", 0], [null, "0.00", 0], [null, "0.00", 0]]);
  });

  it("Testmodus: ?test=1 (auch true, ja); Seiten wie beim echten Abholen; Testlead per Nummer oder Kennung", () => {
    expect(["1", "true", "TRUE", "ja", "yes", ["1"]].map(isBuyerPullTest)).toEqual([true, true, true, true, true, true]);
    expect(["", "0", "false", "nein", undefined, null].map(isBuyerPullTest)).toEqual([false, false, false, false, false, false]);
    const items = buyerTestItems({ category, fields, price: "45.00", now });
    expect(pageBuyerItems(items, {})).toMatchObject({ next_after: 3, has_more: false });
    const second = pageBuyerItems(items, { after: 1, limit: 1 });
    expect(second.leads.map((item) => item.delivery_id)).toEqual([2]); expect(second).toMatchObject({ next_after: 2, has_more: true });
    expect(pageBuyerItems(items, { after: 3 })).toEqual({ leads: [], next_after: 3, has_more: false });
    expect(findBuyerTestItem(items, "2")?.lead_id).toBe("TEST-2");
    expect(findBuyerTestItem(items, "test-3")?.lead_number).toBe(3);
    expect(findBuyerTestItem(items, "99")).toBeUndefined(); expect(findBuyerTestItem(items, "")).toBeUndefined();
  });

  it("Server: Testmodus vor dem echten Abholen; die Dubletten-Meldung im Testmodus speichert nichts und geht nicht an /api/reclaim", () => {
    const api = read("server/publicApi.ts");
    const get = api.slice(api.indexOf("app.get(BUYER_PULL_PATH"), api.indexOf("app.post(`${BUYER_PULL_PATH}/:leadId/duplicate`"));
    expect(get.indexOf("isBuyerPullTest(req.query.test)")).toBeGreaterThan(0);
    expect(get.indexOf("buyerTestLeadsPage(")).toBeLessThan(get.indexOf("buyerLeadsPage(auth.db"));
    const post = api.slice(api.indexOf("app.post(`${BUYER_PULL_PATH}/:leadId/duplicate`"), api.indexOf('app.post("/api/leads"'));
    const testBranch = post.slice(post.indexOf("if (isBuyerPullTest(req.query.test))"), post.indexOf("req.body = {"));
    expect(testBranch).toContain("verifyBearer(req, BUYER_PULL_SCOPE)"); expect(testBranch).toContain("buyerTestDuplicate("); expect(testBranch).not.toContain("reclaimHandler");
    const pull = read("server/buyer-pull.ts"); const testPart = pull.slice(pull.indexOf("v488 – Testleads zum Abholen"));
    expect(testPart.length).toBeGreaterThan(500);
    expect(testPart).not.toMatch(/\.insert\(|\.update\(|\.delete\(/); // liest nur
  });

  it("Anzeige, API-Dokumentation, Hilfe und Vertrag", () => {
    const tab = read("client/src/components/IntegrationTab.tsx");
    expect(tab).toContain("<dt>Testleads</dt>"); expect(tab).toContain("`${url}?${BUYER_PULL_TEST_PARAM}=1`");
    expect(read("client/src/components/ApiDocsPanel.tsx")).toContain('code="test=1"');
    const help = helpAnswer("Wie bekommt Wärmekraft Testleads zum Abholen?");
    expect(help).toContain("?test=1"); expect(help).toContain("Nichts wird berechnet oder gespeichert");
    // v488: Die Adresse im Vertrag ist die, unter der die Software läuft (die Wärmekraft bekommen hat)
    expect(JSON.stringify(contractStarter("waermekraft"))).toContain("https://tanesco-leads-production.up.railway.app/api/v1/buyer/leads");
    expect(JSON.stringify(contractStarter("waermekraft"))).not.toContain("leads.tanesco.digital");
  });
});
