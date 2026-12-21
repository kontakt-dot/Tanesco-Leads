/**
 * v527 – Hyper Energie (GoHighLevel): alle Angaben, die OnDialer schickt, lassen sich Feldern bei Hyper zuordnen (Wünsche vom 21.12., 14:59–15:06:
 * „Wir müssen halt Postleitzahl zu Zip-Code machen. Straße, Hausnummer zu Street-Number“, „Du musst jetzt nicht nochmal PV nennen, aber halt, was danach
 * steht“, „Quali-Notizen kann leer bleiben“, Beispiel-Lead von OnDialer). Dazu feste Werte (telefonischqualifiziert = ja, anfragenart = privat).
 * Alle Namen, Adressen und Werte hier sind erfunden.
 */
import { describe, expect, it } from "vitest";
import { leadTemplateValues } from "./outbound-templates";
import { buyerPushItem } from "../shared/buyer-pull";
import { HYPER_LEAD_FIELDS, HYPER_PRESET } from "../shared/call-qa-presets";
import { GHL_CONTACT_KEY, ghlAnswerLookup, ghlConfigOf, ghlContactBody, ghlFixedSuggestions, ghlMappingAnswers, ghlNoteText, ghlSuggestFor, ghlTemplateWith, type GhlField } from "../shared/gohighlevel";
import { isConversationKey } from "../shared/lead-fields";
import { buyerTestItems } from "./buyer-pull";
import { helpAnswer } from "../shared/help-knowledge";

/** So heißen die Angaben beim Dialer (Liste vom 21.12., 15:02) – Werte erfunden, wie im Beispiel-Lead durchnummeriert */
const DIALER: Record<string, string> = {
  pv_stromverbrauch: "7500", pv_monatliche_stromkosten: "wert3", pv_waermepumpe: "Ja", pv_wallbox: "Ja", pv_dachart: "Pultdach", pv_hausart: "Ein-/Zweifamilienhaus",
  pv_dachflaeche: "wert4", pv_dachalter: "Unter 30 Jahre", pv_finanzierung: "Ja", pv_umsetzung: "So schnell wie möglich", pv_erreichbarkeit: "wert5",
  pv_recording_1: "https://aufnahme.invalid/getSound.aspx?token=erfunden", pv_lieferant: "wert6", pv_kundenalter: "wert7", pv_personen_im_haushalt: "wert8",
  pv_wie_viele_angebote: "wert9", pv_hauptmotivation: "Unabhängigkeit", pv_dach_aelter_als_30_jahre: "wert10", pv_dachausrichtung: "West", pv_info: "wert11",
  pv_stromspeicher: "Ja", pv_dachmaterial: "Unbefestigte Dachziegel / Dachpfannen", pv_entscheider: "Ja", pv_bestandsanlage: "Ja, wird aber vor der Neuinstallation selbst demontiert.",
  pv_gebaeudetyp: "Freistehendes",
};
const lead = (metadata: Record<string, unknown>) => ({ id: 527, publicId: "HY527Z", firstName: "Mara", lastName: "Beispiel", email: "mara@beispiel.invalid", phone: "0171 0000527", postcode: "10115", city: "Berlin", country: "DE", metadata, createdAt: new Date("2026-12-21T14:00:00Z") });
const item = (extra: Record<string, unknown> = {}) => buyerPushItem(leadTemplateValues(lead({ salutation: "Frau", street: "Vogelweg 12", ...DIALER, wp_record_file: "https://aufnahme.invalid/getSound.aspx?token=erfunden", ...extra }), { name: "PV", shortcode: "PV" }, { unit_price: "40.00", order_number: "B-527" }));
/** Felder wie bei Hyper (Namen aus den Bildschirmfotos vom 21.12., IDs erfunden) */
const HYPER_FIELDS: GhlField[] = [
  { id: "cf_nr", name: "T Lead Nummer", fieldKey: "contact.t_lead_nummer" }, { id: "cf_zip", name: "zip_code", fieldKey: "contact.zip_code" }, { id: "cf_street", name: "street_no", fieldKey: "contact.street_no" },
  { id: "cf_strom", name: "stromverbrauch", fieldKey: "contact.stromverbrauch" }, { id: "cf_kosten", name: "monatlichestromkosten", fieldKey: "contact.monatlichestromkosten" },
  { id: "cf_dachflaeche", name: "Dachfläche", fieldKey: "contact.dachflche" }, { id: "cf_zeitraum", name: "installationszeitraum", fieldKey: "contact.installationszeitraum" },
  { id: "cf_pv", name: "pvinstalliert", fieldKey: "contact.pvinstalliert" }, { id: "cf_tel", name: "telefonischqualifiziert", fieldKey: "contact.telefonischqualifiziert" },
  { id: "cf_art", name: "anfragenart", fieldKey: "contact.anfragenart" }, { id: "cf_quali", name: "qualinotizen", fieldKey: "contact.qualinotizen" }, { id: "cf_anrede", name: "anrede", fieldKey: "contact.anrede" },
];
const WANTED = ["stromverbrauch", "monatliche_stromkosten", "waermepumpe", "wallbox", "dachart", "hausart", "dachflaeche", "dachalter", "finanzierung", "umsetzung", "erreichbarkeit", "lieferant", "kundenalter", "personen_im_haushalt", "wie_viele_angebote", "hauptmotivation", "dach_aelter_als_30_jahre", "dachausrichtung", "stromspeicher", "dachmaterial", "entscheider", "bestandsanlage", "gebaeudetyp"];

describe("Version 527 – Hyper: Angaben von OnDialer zuordnen, PLZ, Straße, feste Werte", () => {
  it("die Vorlage hat alle Angaben, die OnDialer schickt – ohne „pv_“, ohne Aufnahme und ohne „Info“", () => {
    expect(HYPER_PRESET.leadFields).toBe(HYPER_LEAD_FIELDS);
    expect(HYPER_LEAD_FIELDS.map((field) => field.fieldKey)).toEqual(WANTED);
    const fromDialer = Object.keys(DIALER).map((key) => key.replace(/^pv_/, "")).filter((key) => !["recording_1", "info"].includes(key));
    expect([...fromDialer].sort()).toEqual([...WANTED].sort());
    for (const field of HYPER_LEAD_FIELDS) { expect(field.label.length, field.fieldKey).toBeGreaterThan(2); expect(isConversationKey(field.fieldKey), field.fieldKey).toBe(false); }
  });

  it("jede Angabe vom Dialer („pv_…“) findet die Zuordnung ohne „pv_“ – Werte 1:1", () => {
    const pushed = item();
    const answer = ghlAnswerLookup(pushed.answers);
    for (const key of WANTED) expect(answer(key), key).toBe(DIALER[`pv_${key}`]);
    // nie beim Käufer: Aufnahmen
    expect(Object.keys(pushed.answers).some((key) => /record/.test(key))).toBe(false);
    expect(JSON.stringify(pushed)).not.toContain("aufnahme.invalid");
  });

  it("Kontakt bei GoHighLevel: PLZ → zip_code, Straße und Hausnummer → street_no, feste Werte; „Info“ nie", () => {
    const config = ghlConfigOf(ghlTemplateWith(null, { location_id: "loc_test", pipeline_id: "pl", stage_id: "st", lead_number_field: "cf_nr", fields: { [GHL_CONTACT_KEY.plz]: "cf_zip", [GHL_CONTACT_KEY.strasse]: "cf_street", stromverbrauch: "cf_strom", monatliche_stromkosten: "cf_kosten", umsetzung: "cf_zeitraum", info: "cf_quali", pv_info: "cf_quali" }, fixed: { cf_tel: "ja", cf_art: " privat ", cf_strom: "fest", cf_nr: "nie", cf_leer: "  " } }))!;
    const body = ghlContactBody(item(), config) as { customFields: Array<{ id: string; fieldValue: string }>; postalCode?: string; address1?: string };
    const byId = Object.fromEntries(body.customFields.map((field) => [field.id, field.fieldValue]));
    expect(byId).toMatchObject({ cf_zip: "10115", cf_street: "Vogelweg 12", cf_strom: "7500", cf_kosten: "wert3", cf_zeitraum: "So schnell wie möglich", cf_tel: "ja", cf_art: "privat" });
    expect(byId.cf_quali).toBeUndefined(); // Quali-Notizen bleiben leer
    expect(byId.cf_nr).not.toBe("nie"); // die Lead-Nummer überschreibt kein fester Wert
    expect(byId.cf_leer).toBeUndefined(); // leere feste Werte gehen nicht mit
    expect(body.customFields.filter((field) => field.id === "cf_strom")).toHaveLength(1); // die Angabe des Leads hat Vorrang vor dem festen Wert
    expect(body.postalCode).toBe("10115"); expect(body.address1).toBe("Vogelweg 12"); // die Anschrift am Kontakt bleibt wie bisher
    // ohne Hausnummer (wie im Beispiel-Lead): nur die Straße
    const bare = ghlContactBody(item({ street: "Vogel" }), config) as { customFields: Array<{ id: string; fieldValue: string }> };
    expect(bare.customFields.find((field) => field.id === "cf_street")?.fieldValue).toBe("Vogel");
  });

  it("Notiz: alle Angaben außer „Info“ – und nie eine Aufnahme", () => {
    const note = ghlNoteText(item());
    expect(note).toContain("pv_monatliche_stromkosten: wert3"); expect(note).toContain("pv_dachmaterial: Unbefestigte Dachziegel / Dachpfannen");
    expect(note).not.toContain("wert11"); expect(note).not.toMatch(/info:/i); expect(note).not.toContain("aufnahme.invalid");
  });

  it("Vorschläge: gleiche Namen, dazu PLZ → zip_code, Straße → street_no, Umsetzung → installationszeitraum, Bestandsanlage → pvinstalliert", () => {
    const suggest = (key: string, label = key) => ghlSuggestFor(key, label, HYPER_FIELDS)?.id ?? null;
    expect(suggest(GHL_CONTACT_KEY.plz, "PLZ (aus den Kontaktdaten)")).toBe("cf_zip");
    expect(suggest(GHL_CONTACT_KEY.strasse, "Straße und Hausnummer (aus den Kontaktdaten)")).toBe("cf_street");
    expect(suggest(GHL_CONTACT_KEY.ort, "Ort (aus den Kontaktdaten)")).toBeNull(); // Hyper hat kein eigenes Feld dafür
    expect(suggest("stromverbrauch", "Stromverbrauch pro Jahr in kWh")).toBe("cf_strom");
    expect(suggest("monatliche_stromkosten", "Monatliche Stromkosten")).toBe("cf_kosten");
    expect(suggest("dachflaeche", "Dachfläche")).toBe("cf_dachflaeche");
    expect(suggest("umsetzung", "Umsetzung")).toBe("cf_zeitraum");
    expect(suggest("bestandsanlage", "Bestandsanlage")).toBe("cf_pv");
    expect(suggest("pv_umsetzung")).toBe("cf_zeitraum");
    expect(suggest("wallbox", "Wallbox")).toBeNull();
    expect(ghlFixedSuggestions(HYPER_FIELDS)).toEqual({ cf_tel: "ja", cf_art: "privat" });
    expect(ghlFixedSuggestions([])).toEqual({});
  });

  it("Liste zum Zuordnen: zuerst PLZ, Straße, Ort – ohne „Info“, jede Angabe einmal", () => {
    const list = ghlMappingAnswers([{ key: "stromverbrauch", label: "Stromverbrauch" }, { key: "pv_info", label: "Info" }, { key: "info", label: "Info" }, { key: "stromverbrauch", label: "doppelt" }, { key: GHL_CONTACT_KEY.plz, label: "doppelt" }]);
    expect(list).toEqual([{ key: "@plz", label: "PLZ (aus den Kontaktdaten)" }, { key: "@strasse", label: "Straße und Hausnummer (aus den Kontaktdaten)" }, { key: "@ort", label: "Ort (aus den Kontaktdaten)" }, { key: "stromverbrauch", label: "Stromverbrauch" }]);
  });

  it("Einstellungen: feste Werte bleiben beim Tippen wie getippt (auch leer); frühere Zuordnung „anzahl_angebote“ gilt für „wie_viele_angebote“", () => {
    const config = ghlConfigOf(ghlTemplateWith(null, { fixed: { cf_art: "privat kunde ", cf_neu: "" }, fields: { anzahl_angebote: "cf_angebote" } }))!;
    expect(config.fixed).toEqual({ cf_art: "privat kunde ", cf_neu: "" });
    expect(config.fields.wie_viele_angebote).toBe("cf_angebote");
    expect(ghlConfigOf(ghlTemplateWith(null, { fixed: {} }))!.fixed).toEqual({}); // bewusst leer: nicht neu vorschlagen
    expect(ghlConfigOf(ghlTemplateWith(null, {}))!.fixed).toBeUndefined();
    expect(ghlConfigOf(ghlTemplateWith(null, { fixed: { cf_lang: "x".repeat(400) } }))!.fixed!.cf_lang).toHaveLength(300);
    const pushed = ghlContactBody(item(), config) as { customFields: Array<{ id: string; fieldValue: string }> };
    expect(pushed.customFields.find((field) => field.id === "cf_angebote")?.fieldValue).toBe("wert9");
  });

  it("Testleads für Hyper haben alle Angaben der Vorlage – ohne Aufnahme und ohne „Info“", () => {
    const [first] = buyerTestItems({ category: { name: "PV", shortcode: "PV" }, fields: HYPER_LEAD_FIELDS.map((field) => ({ fieldKey: field.fieldKey, label: field.label, fieldType: field.fieldType, options: field.testValues ? [...field.testValues] : field.options ? [...field.options] : null, example: field.example })), price: 40, now: new Date("2026-12-21T14:00:00Z") });
    expect(Object.keys(first.answers)).toEqual(WANTED);
    expect(first.answers.entscheider).toBe("Ja");
  });

  it("Hilfe: „Wie ordne ich bei Hyper die PLZ zu?“", () => {
    for (const ask of ["Wie ordne ich bei Hyper die PLZ zu?", "hyper zip code", "feste werte gohighlevel", "pv_monatliche_stromkosten an hyper"]) expect(helpAnswer(ask), ask).toContain("Hyper Energie (GoHighLevel): Angaben zuordnen (seit Version 527)");
  });
});
