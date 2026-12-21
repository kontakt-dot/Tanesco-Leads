import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_FIELD_QUESTIONS, aroundhomeAnswers } from "../shared/aroundhome-questions";
import { wattfoxPayload, wattfoxTestLeads } from "../shared/wattfox";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 499 – aus der Datei „API-Fehler“ vom 13.12. (21 Leads, alle von Aroundhome mit „no partner due to response criteria“ abgelehnt):
 *  - Photovoltaik: Bei allen 15 ging „Eigentümer: Nein“ an Aroundhome, obwohl 13 „PV Eigentümer: Ja“ hatten. OnDialer schickt bei Photovoltaik auch
 *    die Felder der Wärmepumpe mit (dort „Nein“), und bis v498 kam „wp_ist_eigentuemer“ vor dem Feld der Photovoltaik dran.
 *  - Wärmepumpe: Dort lag es an den Antworten aus dem Dialer (kein Eigentümer, künftig Öl oder Holz, Mehrfamilienhaus) – daran ändert v499 nichts.
 * Alle Werte sind erfunden.
 */
const ownerOf = (values: Record<string, unknown>, product: number) => aroundhomeAnswers(values, product).picked.find((item) => /Eigentümer\/Entscheider/.test(item.question))?.answer ?? null;
const livesOf = (values: Record<string, unknown>) => aroundhomeAnswers(values, 30).picked.find((item) => /Immobilie selbst/.test(item.question))?.answer ?? null;

describe("Version 499 – Eigentümer: bei Photovoltaik das Feld der Photovoltaik, nicht das der Wärmepumpe", () => {
  it("Aroundhome Solaranlagen (30): „PV Eigentümer: Ja“ gewinnt gegen „WP Eigentümer: Nein“ – egal wie OnDialer das Feld schreibt", () => {
    for (const key of ["pv_eigentuemer", "pv_ist_eigentuemer", "pv_eigentümer"]) {
      expect(ownerOf({ lead_type: "Photovoltaik", [`custom_data.${key}`]: "Ja", "custom_data.wp_ist_eigentuemer": "Nein" }, 30), key).toBe("Ja");
      expect(ownerOf({ lead_type: "Photovoltaik", "custom_data.wp_ist_eigentuemer": "Ja", [`custom_data.${key}`]: "Nein" }, 30), key).toBe("Nein"); // wirklich kein Eigentümer
    }
    expect(ownerOf({ lead_type: "Photovoltaik", "custom_data.wp_ist_eigentuemer": "Ja" }, 30)).toBe("Ja"); // ohne Feld der Photovoltaik: wie bisher
    expect(ownerOf({ lead_type: "Photovoltaik", "custom_data.eigentuemer": "Ja", "custom_data.wp_ist_eigentuemer": "Nein" }, 30)).toBe("Ja"); // das allgemeine Feld vor dem der Wärmepumpe
  });
  it("Aroundhome Heizung (586): bei der Wärmepumpe bleibt deren Feld vorn – das der Photovoltaik nur, wenn sonst nichts da ist", () => {
    expect(ownerOf({ lead_type: "Wärmepumpe", "custom_data.wp_ist_eigentuemer": "Nein", "custom_data.pv_eigentuemer": "Ja" }, 586)).toBe("Nein");
    expect(ownerOf({ lead_type: "Wärmepumpe", "custom_data.pv_eigentuemer": "Ja" }, 586)).toBe("Ja");
  });
  it("„selbst behownt“ (so verschrieben kommt es von OnDialer) zählt als „bewohnt selbst“", () => {
    expect(livesOf({ lead_type: "Photovoltaik", "custom_data.pv_selbst_behownt": "ja" })).toBe("Ja");
    expect(livesOf({ lead_type: "Photovoltaik", "custom_data.pv_selbst_behownt": "nein" })).toBe("Nein");
  });
  it("die Übersicht „geht in den Fragebogen“ nennt dieselben Felder (Endpoint-Ansicht)", () => {
    const owner30 = AROUNDHOME_FIELD_QUESTIONS[30].find((item) => /Eigentümer\/Entscheider/.test(item.question))!.keys;
    expect(owner30.indexOf("pv_eigentuemer")).toBeLessThan(owner30.indexOf("wp_ist_eigentuemer"));
    expect(owner30.indexOf("pv_ist_eigentuemer")).toBeLessThan(owner30.indexOf("wp_ist_eigentuemer"));
    expect(AROUNDHOME_FIELD_QUESTIONS[30].find((item) => /selbst/.test(item.question))!.keys).toContain("pv_selbst_behownt");
    const owner586 = AROUNDHOME_FIELD_QUESTIONS[586].find((item) => /Eigentümer\/Entscheider/.test(item.question))!.keys;
    expect(owner586.indexOf("wp_ist_eigentuemer")).toBeLessThan(owner586.indexOf("pv_eigentuemer"));
  });
  it("Wattfox: im Hinweisfeld steht bei Photovoltaik der Eigentümer aus dem Feld der Photovoltaik", () => {
    // der Testlead ohne seine eigenen Angaben zum Eigentümer – dann zählen nur die Felder dieses Tests
    const base = Object.fromEntries(Object.entries(wattfoxTestLeads()[0].values).filter(([key]) => !/eigent|entscheid/i.test(key)));
    const notes = (leadType: string, extra: Record<string, unknown>) => String(wattfoxPayload({ ...base, lead_type: leadType, lead_type_shortcode: leadType === "Wärmepumpe" ? "WP" : "PV", ...extra }).payload.notes ?? "");
    const mixed = { "custom_data.pv_eigentuemer": "Ja", "custom_data.wp_ist_eigentuemer": "Nein" };
    expect(notes("Photovoltaik", mixed)).toContain("Eigentümer: Ja"); expect(notes("Photovoltaik", mixed)).not.toContain("Eigentümer: Nein");
    expect(notes("Wärmepumpe", mixed)).toContain("Eigentümer: Nein"); // bei der Wärmepumpe zählt deren Feld
  });
});

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
describe("Version 499 – „KI heute“ und „Speicher“ in „Dialer & Bewertung“ (Wunsch vom 13.12.: „das bei Dialer und Bewertung soll gehen“)", () => {
  // v501 (Wunsch vom 13.12., 22:09: „den Verbrauch und den Speicher in ein eigenes Menü“): nicht mehr über jedem Abschnitt, sondern im Punkt „Verbrauch & Speicher“
  it("in „Dialer & Bewertung“ (seit v501 im eigenen Punkt) – in der Liste nur noch die Warnung, wenn die KI-Grenze erreicht ist", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx"); const chip = read("../client/src/components/CallAiChip.tsx"); const css = read("../client/src/bausteine.css");
    expect(page).not.toContain('className="gs-usage"'); expect(css).not.toContain(".gq-settings .gs-usage{");
    expect(page).toContain('["verbrauch", Activity, USAGE_AREA]'); expect(page).toContain("<UsageStoragePanel />");
    expect(page).toContain("<CallAiChip onlyWhenFull /><button type=\"button\" className=\"cq-tool\"");
    expect(chip).toContain("if (!usage || (onlyWhenFull && !usage.reached && !outage)) return null;"); // v507: auch, wenn der KI-Dienst ausfällt
  });
  it("die Hilfe nennt den neuen Ort", () => {
    expect(helpAnswer("Wo sehe ich den Speicher?")).toContain("Qualitätskontrolle → „Controlling“ → links der Punkt „Verbrauch & Speicher“"); // v524: neuer Name
    expect(helpAnswer("Was kostet die KI bei den Gesprächen?")).toContain("Qualitätskontrolle → „Controlling“ → links der Punkt „Verbrauch & Speicher“"); // v524: neuer Name
  });
});

describe("Version 499 – Hilfe", () => {
  it("Warum Aroundhome Photovoltaik-Leads mit „kein Fachbetrieb passt“ abgelehnt hat – und was jetzt zu tun ist", () => {
    const answer = helpAnswer("Warum lehnt Aroundhome meine Photovoltaik-Leads ab – kein Partner passt?");
    expect(answer).toContain("seit Version 499"); expect(answer).toContain("„Erneut ausliefern“");
  });
});
