import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { ENPAL, ENPAL_TEMPLATE, ENPAL_TEST_TEXT, enpalHeatingAge, enpalHeatingLocation, enpalHeatingType, enpalHouseType, enpalInstallationTime, enpalPayload, enpalProduct, enpalResidents, enpalRoofCovering, enpalRoofSize, enpalRoofType, enpalSalutation, enpalStreet, enpalTemplateOptions, enpalTemplateWith, isEnpalTemplate } from "../shared/enpal";
import { endpointTestKind, endpointTestNote } from "../shared/endpoint-test";
import { buildEndpointBody, leadTemplateValues } from "./outbound-templates";
import { encryptJson, sendToEndpoint } from "./outbound-endpoints";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 574 – Wunsch vom 28.12., 19:24: „Bau eine API-Schnittstelle zu Enpal auf – hier die Doku, der Kunde Enpal ist bereits angelegt.“
 * Felder und erlaubte Werte wie in der Affiliate-API-Dokumentation von Enpal. Alle Namen, Nummern und Adressen sind erfunden – keine echte Adresse von Enpal.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const STUB_URL = "https://enpal-stub.example/hook";
const options = (patch: Partial<{ utmCampaign: string; product: "DE_PV" | "DE_HP" | "DE_PV_HP" | null }> = {}) => ({ utmCampaign: "partner-test", product: null, ...patch });
const lead = (category: string, metadata: Record<string, unknown>) => leadTemplateValues({ id: 574, publicId: "EN574AB1", firstName: "Lena", lastName: "Beispiel", email: "Lena.Beispiel@example.org", phone: "0171 5740001", postcode: "10115", city: "Berlin", country: "DE", metadata: { salutation: "Frau", street: "Beispielweg 12a", ...metadata }, createdAt: new Date("2026-12-28T10:00:00Z") } as never, { name: category, shortcode: category.slice(0, 3).toUpperCase() });

describe("Version 574 – Enpal: Vorlage und Format", () => {
  it("die Vorlage: Partner-ID und Produkt im Body; die Anfrage baut die Software", () => {
    expect(JSON.parse(ENPAL_TEMPLATE)).toEqual({ vorlage: "enpal", utm_campaign: "", produkt: "" });
    expect(enpalTemplateOptions(enpalTemplateWith(ENPAL_TEMPLATE, { utm_campaign: " partner-test ", produkt: "DE_HP" }))).toEqual({ utmCampaign: "partner-test", product: "DE_HP" });
    expect(isEnpalTemplate('{"vorlage":"aroundhome"}')).toBe(false); expect(isEnpalTemplate("Enpal")).toBe(false);
    expect(ENPAL).toMatchObject({ header: "x-make-apikey", entryPoint: "POST_API", salesChannel: "VIDEO_SALES", channel: { DE_PV: "Affiliate", DE_HP: "Affiliate", DE_PV_HP: "HEATX_Affiliate" } });
  });

  it("Photovoltaik (DE_PV): Felder in der Reihenfolge der Doku, Werte wie erlaubt; freiwillige nur, wenn bekannt", () => {
    const built = enpalPayload(lead("Photovoltaik", { personen_im_haushalt: "4", dachart: "Satteldach", hausart: "Ein-/Zweifamilienhaus", dachmaterial: "Unbefestigte Dachziegel / Dachpfannen", dachflaeche: "45 m²", umsetzung: "1-3 Monate", stromverbrauch: "4.000 - 6.000 kWh", monatliche_stromkosten: "120 €", recording_1: "https://example.org/aufnahme.mp3", lieferant: "Beispiel" }), options());
    expect(built.missing).toEqual([]); expect(built.product).toBe("DE_PV");
    expect(built.payload).toEqual({
      uuid: "EN574AB1", product: "DE_PV", lead_entry_point: "POST_API", sales_channel: "VIDEO_SALES", channel: "Affiliate", utm_campaign: "partner-test",
      "contact[salutation]": "Frau", "contact[email]": "lena.beispiel@example.org", "contact[first_name]": "Lena", "contact[last_name]": "Beispiel", "contact[phone]": "+491715740001",
      "contact[street]": "Beispielweg", "contact[streetNumber]": "12a", "contact[zipcode]": "10115", "contact[city]": "Berlin",
      house_residents_number: "3-4", house_owner: "yes", roof_type: "gable_roof", house_type: "detached_house", roof_covering: "roof_tiles", roof_size: "30_to_50", installation_time: "next_3_months",
      avg_electricity_use_per_year_kwh: 5000, monthly_energy_cost: 120,
    });
    expect(JSON.stringify(built.payload)).not.toMatch(/aufnahme|recording|lieferant/i); // Aufnahme, Lieferant – nie
  });

  it("Wärmepumpe (DE_HP): Pflichtfelder immer – unbekannt leer bzw. „dont_know“", () => {
    const full = enpalPayload(lead("Wärmepumpe", { gebaeudetyp: "Doppel-Reihenhaus", installationszeitraum: "sofort", aktuelles_heizsystem: "Heizöl", alter_heizung: "2003", installationsort: "Keller", personen_im_haushalt: "2" }), options()).payload;
    expect(full).toMatchObject({ product: "DE_HP", channel: "Affiliate", house_residents_number: "1-2", house_owner: "yes", house_type: "other", installation_time: "Sofort", heating_system_location: "basement", type_of_heating: "oil_gas" });
    expect(["20-25", "25+"]).toContain(full.heating_system_age); // je nach Jahr
    const empty = enpalPayload(lead("Wärmepumpe", {}), options()).payload;
    expect(empty).toMatchObject({ house_residents_number: "dont_know", house_type: "", installation_time: "", heating_system_age: "dont_know", heating_system_location: "", type_of_heating: "" });
    expect(Object.keys(empty)).toEqual(["uuid", "product", "lead_entry_point", "sales_channel", "channel", "utm_campaign", "contact[salutation]", "contact[email]", "contact[first_name]", "contact[last_name]", "contact[phone]", "contact[street]", "contact[streetNumber]", "contact[zipcode]", "contact[city]", "house_residents_number", "house_owner", "house_type", "installation_time", "heating_system_age", "heating_system_location", "type_of_heating"]);
  });

  it("Kombi (DE_PV_HP): aus „Kombi-Leads“ oder PV mit Interesse an einer Wärmepumpe – HEATX_Affiliate, hp_pv, pv_system „no“", () => {
    const kombi = enpalPayload(lead("Kombi-Leads", { hausart: "Doppelhaushälfte", umsetzung: "So schnell wie möglich" }), options()).payload;
    expect(kombi).toMatchObject({ product: "DE_PV_HP", channel: "HEATX_Affiliate", house_type: "semi_detached_house", installation_time: "asap", heating_system_age: "dont_know", other_product_interest: "hp_pv", pv_system: "no" });
    expect(enpalProduct({ lead_type: "Photovoltaik", "custom_data.waermepumpe": "Ja" }, { product: null })).toBe("DE_PV_HP");
    expect(enpalProduct({ lead_type: "Photovoltaik" }, { product: null })).toBe("DE_PV");
    expect(enpalProduct({ lead_type: "Wärmepumpe" }, { product: null })).toBe("DE_HP");
    expect(enpalProduct({ lead_type: "Photovoltaik" }, { product: "DE_HP" })).toBe("DE_HP"); // fest in der Vorlage
  });

  it("Übersetzung unserer Angaben in die erlaubten Werte", () => {
    expect([enpalSalutation("Herr"), enpalSalutation("frau"), enpalSalutation("")]).toEqual(["Herr", "Frau", "Frau/Herr"]);
    expect([enpalResidents("1", "DE_PV"), enpalResidents("3 Personen", "DE_PV"), enpalResidents("6", "DE_PV"), enpalResidents(null, "DE_PV"), enpalResidents(null, "DE_HP")]).toEqual(["1-2", "3-4", "5", "", "dont_know"]);
    expect([enpalHouseType("Reihenhaus", "DE_PV"), enpalHouseType("Mehrfamilienhaus", "DE_HP"), enpalHouseType("Firmengebäude", "DE_PV"), enpalHouseType("Doppelhaus", "DE_HP")]).toEqual(["townhouse", "multi_family_house", "other", "other"]);
    expect([enpalRoofType("Satteldach"), enpalRoofType("Walmdach"), enpalRoofType("Flachdach"), enpalRoofType("Sonstiges")]).toEqual(["gable_roof", "pitched_roof", "flat_roof", "other"]);
    expect([enpalRoofCovering("Biberschwanz"), enpalRoofCovering("Bitumen / Teerpappe"), enpalRoofCovering("Blechdach / Metalldach"), enpalRoofCovering("Naturschiefer"), enpalRoofCovering("Asbest / Faserzementwolle / Eternit")]).toEqual(["beaver_tail", "bitumen", "metal_plate", "shale_or_shingle", "other"]);
    expect([enpalRoofSize("25"), enpalRoofSize("30-50 qm"), enpalRoofSize("80 m²")]).toEqual(["under_30", "30_to_50", "over_50"]);
    expect([enpalInstallationTime("4-6 Monate", "DE_PV"), enpalInstallationTime("Mehr als 6 Monate", "DE_PV"), enpalInstallationTime("7-12 Monate", "DE_HP"), enpalInstallationTime("später als 12 Monate", "DE_HP"), enpalInstallationTime("Mehr als 6 Monate", "DE_HP")]).toEqual(["next_6_months", "dont_know", "6-12", "Heizungswechsel nicht geplant", null]);
    const now = new Date("2026-12-28T10:00:00Z");
    expect([enpalHeatingAge("5", now), enpalHeatingAge("12 Jahre", now), enpalHeatingAge("2008", now), enpalHeatingAge("30", now), enpalHeatingAge(null, now)]).toEqual(["0-10", "10-15", "15-20", "25+", "dont_know"]);
    expect([enpalHeatingLocation("im Keller"), enpalHeatingLocation("EG"), enpalHeatingLocation("Dachboden"), enpalHeatingLocation("weiß nicht")]).toEqual(["basement", "ground_floor", "attic", ""]);
    expect([enpalHeatingType("Erdgas"), enpalHeatingType("Holz/Pellets"), enpalHeatingType("Nachtspeicher"), enpalHeatingType("Fernwärme")]).toEqual(["oil_gas", "wood", "electricity", "other"]);
    expect(enpalStreet({ street: "Am Hang 3 - 5", street_name: "Am Hang 3 - 5", house_number: "" })).toEqual({ street: "Am Hang", number: "3-5" });
  });

  it("ohne Partner-ID, Name, Telefon oder PLZ geht nichts raus", () => {
    const values = { ...lead("Photovoltaik", {}), first_name: "", last_name: "", phone: "", phone_e164: "", postal_code: "" };
    expect(enpalPayload(values, options({ utmCampaign: "" })).missing).toEqual(["Partner-ID (utm_campaign)", "Name", "Telefon", "PLZ"]);
  });
});

describe("Version 574 – Senden, Test und Oberfläche", () => {
  beforeAll(() => { process.env.JWT_SECRET = process.env.JWT_SECRET || "enpal-test-secret"; });
  const row = (template: string) => ({ id: 99574, url: STUB_URL, method: "POST", headersEncrypted: encryptJson([{ name: "x-make-apikey", value: "key-test-0000" }]), authEnabled: false, authConfigEncrypted: null, bodyTemplate: template, omitAutoFields: true, valueMappings: [] } as unknown as Parameters<typeof sendToEndpoint>[0]);

  it("buildEndpointBody und sendToEndpoint: der Schlüssel in „x-make-apikey“, der Inhalt wie gebaut – ohne lead_id dazu", async () => {
    const template = enpalTemplateWith(ENPAL_TEMPLATE, { utm_campaign: "partner-test" });
    const built = buildEndpointBody({ bodyTemplate: template, omitAutoFields: false, valueMappings: [] }, lead("Photovoltaik", {}));
    expect(built.json).toBe(true); expect(Object.keys(built.payload as object)[0]).toBe("uuid"); expect((built.payload as Record<string, unknown>).lead_id).toBeUndefined();
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => { calls.push({ url, headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) }); return new Response("Accepted", { status: 200 }); }) as unknown as typeof fetch;
    const result = await sendToEndpoint(row(template), lead("Wärmepumpe", {}), { fetchImpl, skipEmptyFields: true });
    expect(result).toMatchObject({ ok: true, status: 200 }); expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(STUB_URL); expect(calls[0].headers["x-make-apikey"]).toBe("key-test-0000"); expect(calls[0].headers["content-type"]).toBe("application/json");
    expect(calls[0].body).toMatchObject({ product: "DE_HP", utm_campaign: "partner-test", house_type: "", heating_system_location: "" }); // leere Pflichtfelder gehen mit – auch mit „leere Felder weglassen“
    const none: unknown[] = [];
    const missing = await sendToEndpoint(row(ENPAL_TEMPLATE), lead("Photovoltaik", {}), { fetchImpl: (async () => { none.push(1); return new Response("Accepted"); }) as unknown as typeof fetch });
    expect(missing).toMatchObject({ ok: false, status: 422, error: "Für Enpal fehlt: Partner-ID (utm_campaign) – nicht gesendet" }); expect(none).toHaveLength(0);
  });

  it("„Test senden“ sendet nie – nur Vorschau (Endpoint beim Käufer und „Testlead senden“ unter Leads)", () => {
    expect(endpointTestKind({ url: STUB_URL, bodyTemplate: ENPAL_TEMPLATE })).toBe("enpal");
    expect(endpointTestNote("enpal")).toMatch(/^Enpal hat keine Testumgebung\. Dorthin geht kein erfundener Lead/);
    const admin = read("./integration-admin.ts");
    expect(admin).toContain('if (enpalTemplateOptions(endpoint.bodyTemplate)) {');
    expect(admin.indexOf('if (enpalTemplateOptions(endpoint.bodyTemplate)) {')).toBeLessThan(admin.indexOf("const result = await sendToEndpoint(endpoint, values, { fetchImpl });"));
    expect(ENPAL_TEST_TEXT).toMatch(/^Enpal hat keine Testumgebung – es wurde nichts gesendet/);
    expect(read("../client/src/demo/enpal.ts")).toContain('partner: "enpal" as const');
  });

  it("Oberfläche: „Vorlage Enpal“, Partner-ID, Produkt, Schlüssel; „Vorschau zeigen“", () => {
    const tab = read("../client/src/components/IntegrationTab.tsx");
    for (const part of ['className="ig-enpal-template" onClick={applyEnpal}>Vorlage Enpal</Button>', 'Partner-ID von Enpal (utm_campaign)', "Schlüssel (Kopfzeile x-make-apikey)", '<option value="">aus der Lead-Kategorie</option>{ENPAL_PRODUCTS.map(', 'savedEnpal /* v574 */ ? (test.isPending ? "Baut die Vorschau …" : "Vorschau zeigen")']) expect(tab, part).toContain(part);
    expect(tab).not.toMatch(/hook\.eu1\.make\.com/); // die Adresse von Enpal steht nie im Code – der Nutzer trägt sie ein
    expect(read("../shared/enpal.ts")).not.toMatch(/https:\/\/hook\./);
  });

  it("Hilfe", () => {
    expect(helpAnswer("Wie richte ich die Schnittstelle zu Enpal ein?")).toContain("Vorlage Enpal");
  });
});
