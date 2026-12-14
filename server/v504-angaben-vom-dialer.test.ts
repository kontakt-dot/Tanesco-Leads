import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { editableExtraFields, extraFieldText } from "../shared/lead-fields";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { aroundhomeAnswers } from "../shared/aroundhome-questions";
import { wattfoxPayload, wattfoxTestLeads } from "../shared/wattfox";

/**
 * Version 504 – Wunsch vom 14.12. (Aroundhome-Absagen korrigieren, Bild: „geht nicht“): Die Antworten vom Dialer (künftige Heizung, Neubau,
 * Eigentümer) ließen sich unter „API-Fehler“ → „Angaben korrigieren“ nicht ändern – dort standen nur die Felder der Kategorie. Alle Werte sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("v504 – welche Angaben sich zusätzlich korrigieren lassen", () => {
  const meta = {
    wp_geplantes_heizsystem: "Holz/pallets", wp_ist_neubau: "Ja", pv_eigentuemer: false, wp_beheizte_flaeche: 120, dachart: "Satteldach",
    street: "Musterweg 1", anrede: "Herr", company: "Beispiel GmbH", // stehen oben bei den Kontaktdaten
    recording_url: "https://aufnahmen.example/1.mp3", callScore: 81, dialerNote: "zurückrufen", optInNumber: "OI-123", apiErrorsDismissedAt: "2026-12-14T08:00:00Z", // Gespräch, Opt-in, Vermerke
    info: "https://beispiel.ondialer.example/records/9.mp3", // ein Aufnahme-Link unter harmlosem Namen
    pv_wunsch: ["Speicher", "Wallbox"], extra: { a: 1 }, leer: "",
  };
  const fields = editableExtraFields(meta, ["dachart"]);

  it("nur einfache Antworten ohne eigenes Feld der Kategorie – mit lesbarem Namen, Ja/Nein als Auswahl", () => {
    expect(fields).toEqual([
      { key: "wp_geplantes_heizsystem", label: "WP Geplantes Heizsystem", value: "Holz/pallets", yesNo: false },
      { key: "wp_ist_neubau", label: "WP Neubau", value: "Ja", yesNo: true },
      { key: "pv_eigentuemer", label: "PV Eigentümer", value: "Nein", yesNo: true },
      { key: "wp_beheizte_flaeche", label: "WP Beheizte Fläche", value: "120", yesNo: false },
    ]);
  });
  it("nie: Feld der Kategorie (steht schon oben), Kontaktdaten, Gesprächsdaten, Opt-in, Vermerke der Software, Listen und leere Werte", () => {
    const keys = fields.map((field) => field.key);
    for (const never of ["dachart", "street", "anrede", "company", "recording_url", "callScore", "dialerNote", "optInNumber", "apiErrorsDismissedAt", "info", "pv_wunsch", "extra", "leer"]) expect(keys, never).not.toContain(never);
    expect(editableExtraFields(null)).toEqual([]); expect(editableExtraFields(["a"])).toEqual([]);
  });
  it("Vergleichswert wie in der Maske", () => { expect(extraFieldText(true)).toBe("Ja"); expect(extraFieldText(false)).toBe("Nein"); expect(extraFieldText(120)).toBe("120"); expect(extraFieldText(null)).toBe(""); });
});

describe("v504 – heutige Heizung auch als „wp_aktuelle_heizsystem“ (ohne s), so schickt es OnDialer oft", () => {
  const answerOf = (values: Record<string, unknown>, question: RegExp) => aroundhomeAnswers(values, 586).picked.find((item) => question.test(item.question))?.answer ?? null;
  it("Aroundhome: „Womit heizen Sie aktuell?“ geht jetzt mit – bis v503 fehlte es", () => {
    const values = { "custom_data.wp_aktuelle_heizsystem": "Erdgas", "custom_data.wp_geplantes_heizsystem": "Wärmepumpe", "custom_data.wp_ist_neubau": "Nein" };
    expect(answerOf(values, /Womit heizen Sie aktuell/)).toBe("Erdgas");
    expect(answerOf(values, /Womit möchten Sie in Zukunft heizen/)).toBe("Wärmepumpe");
  });
  it("steht beides da, gilt die richtige Schreibweise; „Neubau: Ja“ bleibt Erstinstallation", () => {
    expect(answerOf({ "custom_data.wp_aktuelles_heizsystem": "Heizöl", "custom_data.wp_aktuelle_heizsystem": "Erdgas" }, /Womit heizen Sie aktuell/)).toBe("Heizöl");
    expect(answerOf({ "custom_data.wp_aktuelle_heizsystem": "Erdgas", "custom_data.wp_ist_neubau": "Ja" }, /Womit heizen Sie aktuell/)).toBe("Erstinstallation/ Neubauprojekt");
  });
  it("WattFox liest dieselbe Schreibweise", () => {
    const base = Object.fromEntries(Object.entries(wattfoxTestLeads({ all: true }).find((item) => item.label === "WP 1")!.values).filter(([key]) => !/heizsystem|bisherige_heizung|neubau/.test(key)));
    const withS = wattfoxPayload({ ...base, "custom_data.wp_aktuelles_heizsystem": "Erdgas" }).payload; const withoutS = wattfoxPayload({ ...base, "custom_data.wp_aktuelle_heizsystem": "Erdgas" }).payload;
    expect(withS.hz_bisherigeheizung).toBeTruthy(); expect(withoutS.hz_bisherigeheizung).toEqual(withS.hz_bisherigeheizung);
  });
});

describe("v504 – Server und Maske", () => {
  it("der Server nimmt nur Angaben an, die der Lead schon hat – Ja/Nein und Zahlen behalten ihre Art", () => {
    const api = read("./api-errors.ts");
    expect(api).toContain("const extras = new Map(editableExtraFields(meta, defs.map((field) => field.fieldKey)).map((field) => [field.key, field]));");
    expect(api).toContain("if (!def && !extra) throw new Error(`Das Feld „${key}“ gehört nicht zur Kategorie dieses Leads.`);");
    expect(api).toContain('const stored: unknown = extra && typeof meta[key] === "boolean" && /^(ja|nein)$/i.test(value) ? /^ja$/i.test(value)');
  });
  it("„API-Fehler“ → „Angaben korrigieren“: unter den Feldern der Kategorie die weiteren Angaben, die der eigenen Sparte zuerst", () => {
    const page = read("../client/src/components/ApiErrorsWorkspace.tsx");
    expect(page).toContain("editableExtraFields(detail.data.metadata, fields.map((field) => field.key))");
    expect(page).toContain('<div className="af-edit-extra" role="group" aria-label="Weitere Angaben des Leads">');
    expect(page).toContain("`Felder der Kategorie „${problem.categoryName}“ und Angaben vom Dialer bearbeiten`");
    expect(page).toContain(": !fields.length && !extras.length ? <p className=\"af-edit-note\">Diese Kategorie hat keine eigenen Felder.</p>");
    const css = read("../client/src/bausteine.css"); expect(css).toContain(".af-edit-extra{"); expect(css).toContain(".af-edit-sub{");
  });
  it("Hilfe", () => {
    expect(HELP_TOPICS.some((topic) => topic.id === "angaben-vom-dialer-korrigieren-504")).toBe(true);
    const answer = helpAnswer("Wie kann ich die Angaben vom Dialer korrigieren, z. B. Neubau auf Nein?");
    expect(answer).toContain("Angaben vom Dialer korrigieren (seit Version 504"); expect(answer).toContain("„Weitere Angaben des Leads“");
  });
});
