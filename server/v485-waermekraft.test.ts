import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_AT_PRESET, AROUNDHOME_EW_PRESET, AROUNDHOME_PRESET, CALL_QA_PRESETS, PV_HAUSKOMPASS_PRESET, WAERMEKRAFT_MIRROR, WAERMEKRAFT_PRESET, WATTFOX_PRESET, dataOriginFollowUpOf, presetForCampaign, presetMatchingName } from "../shared/call-qa-presets";
import { answerQuestionsHeuristically, applyBuiltInRules, decideByQuestions, isTimeframeQuestion, timeframeFacts, withDataOriginCheck } from "../shared/call-qualification";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * v485 – neuer Kunde Wärmekraft GmbH (11.12.): eine eigene Vorlage für die Gespräche nach den Filterkriterien des Kunden.
 * Wärmekraft nimmt nur Eigentümer und einen Projektstart in höchstens 6 Monaten; alles andere nimmt Wärmekraft in jeder Antwort.
 * Alle Namen in den Gesprächen sind erfunden.
 */
const DAY = new Date("2026-12-11T10:00:00+01:00");
const GOOD = [
  "Mitarbeiter: Guten Tag, hier ist Lena Berg von HausKompass. Sie hatten sich für eine Wärmepumpe interessiert – besteht noch Interesse?", // v498: HausKompass am Anfang ist Pflicht
  "Kunde: Ja, gerne.",
  "Mitarbeiter: Sind Sie Eigentümer des Hauses?",
  "Kunde: Ja, das Haus gehört uns.",
  "Mitarbeiter: Ist es ein Einfamilienhaus, freistehend?",
  "Kunde: Ja, ein freistehendes Einfamilienhaus, Baujahr 1985, etwa 140 Quadratmeter.",
  "Mitarbeiter: Womit heizen Sie heute, und wie alt ist die Heizung?",
  "Kunde: Mit Gas, die Heizung ist 20 Jahre alt.",
  "Mitarbeiter: Wie viele Personen leben im Haushalt, und soll Solar dazukommen?",
  "Kunde: Vier Personen. Solar weiß ich noch nicht.",
  "Mitarbeiter: Wann möchten Sie starten?",
  "Kunde: So schnell wie möglich.",
  "Mitarbeiter: Ein Fachbetrieb für Wärmepumpen, die Firma Wärmekraft, meldet sich dann telefonisch bei Ihnen. Ist das in Ordnung?", // v498: Wärmekraft am Ende ist Pflicht
  "Kunde: Ja, okay.",
].join("\n");
const questions = withDataOriginCheck(WAERMEKRAFT_PRESET.questions);
const decide = (transcript: string) => { const answers = applyBuiltInRules(questions, answerQuestionsHeuristically(questions, transcript, { callDate: DAY }), transcript); return { answers, decision: decideByQuestions(questions, answers) }; };

describe("Version 485 – Vorlage „Wärmekraft – Wärmepumpe“", () => {
  it("steht als fünfte Vorlage bereit, für eine eigene Kampagne „Wärmekraft“ – die vier bisherigen bleiben an ihrem Platz", () => {
    expect(CALL_QA_PRESETS.slice(0, 6)).toEqual([PV_HAUSKOMPASS_PRESET, WATTFOX_PRESET, AROUNDHOME_PRESET, AROUNDHOME_EW_PRESET, AROUNDHOME_AT_PRESET /* v526: bei den anderen Aroundhome-Vorlagen */, WAERMEKRAFT_PRESET]); // v498: dahinter Hyper Energie Solutions
    expect(WAERMEKRAFT_PRESET).toMatchObject({ key: "waermekraft-wp", label: "Wärmekraft – Wärmepumpe", campaignName: "Wärmekraft" });
    expect(WAERMEKRAFT_PRESET.description.startsWith("Für eine eigene Kampagne – die Leads gehen an die Wärmekraft GmbH. ")).toBe(true);
    for (const name of ["Wärmekraft", "Waermekraft WP", "WÄRMEKRAFT GmbH"]) expect(presetMatchingName(name), name).toBe(WAERMEKRAFT_PRESET);
    expect(presetMatchingName("Aroundhome")).toBe(AROUNDHOME_PRESET); expect(presetMatchingName("Wattfox")).toBe(WATTFOX_PRESET); expect(presetForCampaign("Golden Leads")).toBe(PV_HAUSKOMPASS_PRESET);
    expect(dataOriginFollowUpOf(null, "Wärmekraft")).toBe(false); // „Woher haben Sie meine Daten?“ streng wie bei Wattfox
  });

  it("drei K.-o.-Fragen nach den Filterkriterien, vier Punkte nur zur Auswertung – Kriterien und Prüffragen sind dieselben Punkte, Längen passen in die Felder", () => {
    // v498: vorne „HausKompass am Anfang“, hinten „Wärmekraft am Ende“ (Pflicht)
    expect(WAERMEKRAFT_PRESET.questions.map((question) => [question.key, question.rule])).toEqual([["hauskompass_genannt", "required"], ["interesse_waermepumpe", "ko"], ["eigentuemer", "ko"], ["umsetzung_6_monate", "ko"], ["angaben_haus", "info"], ["angaben_heizung", "info"], ["angaben_wunsch", "info"], ["uebergabe_fachbetrieb", "info"], ["waermekraft_genannt", "required"]]);
    expect(WAERMEKRAFT_MIRROR.map(([question]) => question)).toEqual(WAERMEKRAFT_PRESET.questions.map((question) => question.key));
    expect(WAERMEKRAFT_MIRROR.map(([, criterion]) => criterion)).toEqual(WAERMEKRAFT_PRESET.criteria.map((criterion) => criterion.key));
    expect(WAERMEKRAFT_PRESET.criteria.reduce((sum, criterion) => sum + criterion.weight, 0)).toBe(100);
    for (const question of WAERMEKRAFT_PRESET.questions) { expect(question.label.length).toBeLessThanOrEqual(200); expect((question.hint ?? "").length).toBeLessThanOrEqual(500); }
    for (const criterion of WAERMEKRAFT_PRESET.criteria) { expect(criterion.key.length).toBeLessThanOrEqual(48); expect(criterion.label.length).toBeLessThanOrEqual(160); expect(criterion.description.length).toBeLessThanOrEqual(2000); }
    expect(WAERMEKRAFT_PRESET.instructions.length).toBeLessThanOrEqual(4000);
    const byKey = (key: string) => WAERMEKRAFT_PRESET.questions.find((question) => question.key === key)!; // v498: nach Schlüssel statt nach Stelle
    expect(isTimeframeQuestion(byKey("umsetzung_6_monate"))).toBe(true); // dieselben Regeln für Fristen wie bei Wattfox und Aroundhome
    const time = byKey("umsetzung_6_monate").hint ?? "";
    for (const said of ["„so schnell wie möglich“", "„in 1 bis 3 Monaten“", "„in 3 bis 6 Monaten“ = Ja", "„In 6 bis 12 Monaten“ oder „in mehr als 12 Monaten“ = Nein"]) expect(time, said).toContain(said);
    expect(WAERMEKRAFT_PRESET.instructions).toContain("„In 6 bis 12 Monaten“, „in mehr als 12 Monaten“ oder ausdrücklich später = nicht verkaufbar.");
    expect(byKey("eigentuemer").hint).toContain("Wärmekraft nimmt nur Eigentümer.");
    for (const answer of ["Ein-/Zweifamilienhaus, Mehrfamilienhaus oder Firmengelände", "Gas, Öl, Strom, Holz/Pellets oder Sonstiges", "Luftwärmepumpe, Beratung benötigt, offen für alles"]) expect(WAERMEKRAFT_PRESET.questions.map((question) => question.hint).join(" "), answer).toContain(answer);
  });

  it("ohne KI (Stichworte): gutes Gespräch → freigegeben; Mieter, kein Interesse oder „in mehr als 12 Monaten“ → zurückgewiesen; „in 6 bis 12 Monaten“ nie freigegeben", () => {
    const good = decide(GOOD);
    expect(good.decision?.decision).toBe("freigegeben");
    for (const key of ["angaben_haus", "angaben_heizung", "angaben_wunsch", "uebergabe_fachbetrieb"]) expect(good.answers[key]?.answer, key).toBe("ja");
    expect(decide(GOOD.replace("So schnell wie möglich.", "In 3 bis 6 Monaten.")).decision?.decision).toBe("freigegeben");
    expect(decide(GOOD.replace("Ja, das Haus gehört uns.", "Nein, ich bin Mieter.")).decision).toMatchObject({ decision: "zurueckgewiesen", reason: "K.-o.: „Ist der Kunde Eigentümer der Immobilie?“ = Nein" });
    expect(decide(GOOD.replace("Kunde: Ja, gerne.", "Kunde: Nein danke, kein Interesse.")).decision?.decision).toBe("zurueckgewiesen");
    expect(decide(GOOD.replace("So schnell wie möglich.", "In mehr als 12 Monaten.")).decision).toMatchObject({ decision: "zurueckgewiesen", reason: "K.-o.: „Ist der Projektstart innerhalb von höchstens 6 Monaten geplant?“ = Nein" });
    expect(decide(GOOD.replace("So schnell wie möglich.", "In 6 bis 12 Monaten.")).decision?.decision).not.toBe("freigegeben"); // die KI sagt Nein (Hinweis der Frage); ohne KI: bitte reinhören
    // Fehlen die Angaben, entscheidet das nichts – nur die Qualitätsnote sinkt
    const bare = decide(["Mitarbeiter: Hier ist HausKompass. Sie hatten sich für eine Wärmepumpe interessiert?", "Kunde: Ja, gerne.", "Mitarbeiter: Sind Sie Eigentümer?", "Kunde: Ja, ich bin Eigentümer.", "Mitarbeiter: Wann soll es losgehen?", "Kunde: So schnell wie möglich.", "Mitarbeiter: Vielen Dank und einen schönen Tag noch – Ihr Team von Wärmekraft."].join("\n")); // v498: mit den beiden Namen (ohne die Übergabe)
    expect(bare.answers.angaben_haus?.answer).toBe("nein"); expect(bare.answers.uebergabe_fachbetrieb?.answer).toBe("nein"); expect(bare.decision?.decision).toBe("freigegeben");
  });

  it("Fristen: „mehr als 12 Monate“, „über ein Jahr“, „länger als sechs Monate“ liegen sicher nicht innerhalb – „mehr als 3 Monate“ bleibt offen; „12 Monate“ ist nicht „2 Monate“", () => {
    for (const said of ["In mehr als 12 Monaten.", "Über ein Jahr wird das noch dauern.", "Länger als sechs Monate."]) expect(timeframeFacts(`Kunde: ${said}`, 6, DAY).beyond, said).toHaveLength(1);
    expect(timeframeFacts("Kunde: Mehr als 3 Monate.", 6, DAY)).toEqual({ within: [], beyond: [], later: [] });
    expect(timeframeFacts("Kunde: Ich denke über drei Monate nach.", 6, DAY)).toEqual({ within: [], beyond: [], later: [] });
    const asked = [{ key: "umsetzung_6_monate", label: "Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?", rule: "ko" as const }];
    expect(answerQuestionsHeuristically(asked, "Kunde: Frühestens 12 Monate, eher später.", { callDate: DAY }).umsetzung_6_monate.answer).not.toBe("ja");
  });

  it("Hilfe: „Wie lege ich Wärmekraft an?“ – Vorlage, die drei K.-o.-Fragen, Käufer der Kampagne; seit v487/v488 Abholen, Testleads und die Feldnamen für OnDialer", () => {
    for (const question of ["Wie lege ich Wärmekraft an?", "Welche Leads nimmt Waermekraft?"]) {
      const answer = helpAnswer(question);
      expect(answer, question).toContain("„Wärmekraft – Wärmepumpe“ → „Als Kampagne anlegen“");
      expect(answer).toContain("„In 6 bis 12“ oder „in mehr als 12 Monaten“ nimmt Wärmekraft nicht.");
      expect(answer).toContain("Wärmekraft holt die Leads selbst ab (seit Version 487)"); // v488: statt „Schnittstelle kommt mit der Doku“
      expect(answer).toContain("Testleads mit „?test=1“");
      expect(answer).toContain("gebaeudetyp, haustyp, ist_eigentuemer, baujahr, beheizte_flaeche, aktuelles_heizsystem, alter_heizung, bevorzugte_waermepumpe, personen_im_haushalt, installationszeitraum, waermepumpe_solar");
    }
  });

  it("Dashboard (Wünsche vom 11.12.): „Kunde“ und „Lieferant & Auslieferung“ oben wie die Blöcke rechts; Kunde mit einer Zeile: Lieferant und Auslieferung in der Mittelspalte", () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    const dashboard = read("../client/src/components/LiveDashboard.tsx"); const css = read("../client/src/bausteine.css");
    expect(dashboard).toContain('<th key={head.label} rowSpan={2} className="db-th-top">');
    expect(css).toContain(".db .db-orders thead tr.db-head-groups th.db-th-top{vertical-align:top;padding:8px 0 0}");
    expect(css).toContain(".db .db-orders thead th.db-th-top>.db-th{display:flex;margin:0 8px 0 12px;padding-bottom:5px;border-bottom:2px solid var(--lt-line-2);font-size:11px;font-weight:700;color:var(--lt-ink-2);white-space:nowrap}"); // wie „.db-gh>span“, nur Variablen
    const single = dashboard.slice(dashboard.indexOf('if (single) return <tr key={row.key} className="db-group-head db-group-only">')); const row = single.slice(0, single.indexOf("</tr>;"));
    expect(row).toContain("<td><span className=\"db-order db-customer\">"); expect(row).not.toContain("colSpan"); expect(row).toContain("{supply}<OrderFigureCells");
    expect(row).not.toContain("db-supply-name"); // nicht mehr links unter dem Namen
    expect(dashboard.match(/\{supply\}/g)).toHaveLength(2); // dieselbe Mittelspalte für die einzige Zeile und die Unterzeilen
    expect(helpAnswer("Wie lese ich die Auslieferungsverteilung je Kunde?")).toContain("links sein Name und darunter die Kategorie, in der Mitte Lieferant und Auslieferung");
  });
});
