import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isCallNoteText, isConversationValue, outboundMeta, withoutConversation } from "../shared/lead-fields";
import { wattfoxExtraAllowed } from "../shared/wattfox";
import { leadExportTable } from "../shared/lead-export";
import { leadTemplateValues, renderTemplate } from "./outbound-templates";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * v435 (Wunsch vom 03.12.: „Okay, mach das“ – den Inhalt freier Felder wie „Info“ oder „Kommentare“ auf Gesprächsnotizen prüfen und diese Felder
 * zurückhalten). Alle Namen und Texte sind erfunden.
 */
describe("v435 – Gesprächsnotizen in freien Feldern gehen nicht an Kunden", () => {
  it("erkennt Notizen aus dem Gespräch – am Inhalt, egal wie das Feld heißt", () => {
    for (const text of [
      "Agent: Kunde will Termin nächste Woche",
      "Laut Telefonat ist das Dach 60 qm groß",
      "lt. Gespräch Eigentümer, Frau entscheidet mit",
      "Im Gespräch sehr interessiert",
      "Telefonat vom 03.12.: Interesse an PV",
      "Gesprächsnotiz: Rückruf Freitag",
      "Telefonnotiz – will Angebot",
      "Gesprächsdauer 12 Minuten",
      "Mitschnitt liegt vor",
      "Das Gespräch wurde aufgezeichnet",
      "KI-Bewertung: gut",
      "Bewertung der KI: verkaufbar",
      "7 von 10 Punkten",
      "Opt-in per Telefon liegt vor",
      "Einwilligung mündlich erteilt",
      "Einwilligungserklärung vorhanden",
      "Callcenter Nord, Telefonistin Anna",
      "2x nicht erreicht, dann Anrufbeantworter",
      "Wiedervorlage 05.12.",
      "Notiz der Agentin: wirkt unsicher",
      "MA: Kunde fragt nach Förderung",
      "Dialer-Ergebnis Termin",
    ]) expect(isCallNoteText(text), text).toBe(true);
  });

  it("Angaben des Kunden bleiben – auch wenn ein Wort so ähnlich aussieht", () => {
    for (const text of [
      "Kunde wünscht ein Beratungsgespräch vor Ort",
      "telefonisch erreichbar ab 17 Uhr",
      "Rückruf erwünscht, bitte nicht vor 9 Uhr anrufen",
      "Kunde möchte nicht angerufen werden",
      "Agentur Müller hat das Dach geplant",
      "Bestandsaufnahme der Heizung vorhanden",
      "Aufnahme ins Pflegeheim geplant",
      "Kontaktaufnahme bitte per E-Mail",
      "Optionale Batterie, optimal nach Süden",
      "Süd-Dach, 45 Grad, 60 qm",
      "Schufa-Score 98",
      "Firma: Dachwerk Süd",
      "Anrufzeit: abends",
      "ja",
    ]) expect(isCallNoteText(text), text).toBe(false);
    expect(isCallNoteText("")).toBe(false);
  });

  it("das ganze Feld geht nicht mit – bei Auslieferung, Vorlagen, Wattfox-Hinweisfeld und Lead-Tabelle; intern bleibt es", () => {
    const metadata = { dachneigung: "30°", info: "Laut Telefonat: Dach 60 qm – Agent Lisa", kommentar: "Rückruf erwünscht ab 17 Uhr", hinweis: "Opt-in per Telefon liegt vor", wunsch: "Kunde wünscht ein Beratungsgespräch vor Ort", liste: ["Süddach", "Agent: interessiert"] };
    expect(Object.keys(withoutConversation(metadata)).sort()).toEqual(["dachneigung", "kommentar", "wunsch"]);
    expect(Object.keys(outboundMeta(metadata)).sort()).toEqual(["dachneigung", "kommentar", "wunsch"]);
    expect(isConversationValue(["Süddach", "Agent: interessiert"])).toBe(true); expect(isConversationValue(42)).toBe(false); expect(isConversationValue(true)).toBe(false);
    // Vorlage eines Käufers: Platzhalter für zurückgehaltene Felder bleiben leer
    const lead = { id: 7, publicId: "L-V435", firstName: "Gerda", lastName: "Beispiel", email: "gerda@example.de", phone: "+49 151 0000000", postcode: "60311", city: "Frankfurt am Main", country: "DE", metadata, createdAt: new Date("2026-12-03T10:00:00Z") };
    const values = leadTemplateValues(lead, { name: "Solar", shortcode: "PV" });
    expect(JSON.parse(renderTemplate(JSON.stringify({ info: "{{custom_data.info}}", kommentar: "{{custom_data.kommentar}}", hinweis: "{{custom_data.hinweis}}", dach: "{{custom_data.dachneigung}}" }), values))).toEqual({ info: "", kommentar: "Rückruf erwünscht ab 17 Uhr", hinweis: "", dach: "30°" });
    // Wattfox: nichts davon ins Hinweisfeld
    expect(wattfoxExtraAllowed("info", metadata.info)).toBe(false); expect(wattfoxExtraAllowed("kommentar", metadata.kommentar)).toBe(true);
    // Lead-Tabelle zum Herunterladen: weder als Feld der Kategorie noch als weiteres Feld
    const table = leadExportTable([{ publicId: "L-V435", categoryId: 1, status: "zugewiesen", firstName: "Gerda", lastName: "Beispiel", postcode: "60311", city: "Frankfurt am Main", country: "DE", createdAt: new Date("2026-12-03T10:00:00Z"), cost: "0", metadata }], [{ id: 1, name: "Solar" }], [{ categoryId: 1, fieldKey: "info", label: "Info" }]);
    const text = JSON.stringify(table); expect(text).not.toContain("Agent Lisa"); expect(text).not.toContain("Opt-in per Telefon"); expect(text).toContain("Rückruf erwünscht ab 17 Uhr"); expect(text).toContain("30°");
  });

  it("Lead-Seite: solche Felder tragen „bleibt intern“; die Hilfe erklärt es", () => {
    const page = readFileSync(new URL("../client/src/components/LeadDetailPage.tsx", import.meta.url), "utf8");
    expect(page).toContain("const staysInternal = (key: string, label: string, value: unknown) => isConversationKey(key) || isConversationKey(label) || isOptInKey(key) || isConversationValue(value) || isOptInValue(value);");
    expect(page).toContain(">bleibt intern</em>");
    for (const question of ["Gehen Notizen vom Agenten in Info an den Kunden?", "Was passiert, wenn der Agent etwas ins Feld Kommentare schreibt?"]) {
      const answer = helpAnswer(question); expect(answer, question).toContain("Seit Version 435 prüft die Software auch den Inhalt freier Felder");
    }
  });
});
