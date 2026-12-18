import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_PRESET, CALL_QA_PRESETS, carriedFollowUp, dataOriginFollowUpOf, presetForCampaign, presetMatchingName } from "../shared/call-qa-presets";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * v456 – Frage vom 08.12.: „Wir bekommen jetzt Leads rein, die Golden Leads – die sollen mit der Aroundhome-Vorlage übereinstimmen. Wo kann ich das einstellen?“
 *  • Die Vorlage einer Kampagne wählt man selbst (Gespräche → Einstellen → Prüffragen → „Vorlage“) – der Name der Kampagne ist egal.
 *  • „Einmal nachhaken“ (v454) kommt mit der Vorlage von Aroundhome mit und stellt sich danach nie still um: nicht durch eigene Fragen oder
 *    Kriterien (der Vorlagen-Bezug fällt dabei weg), nicht durch Umbenennen und nicht, wenn eine neue Kampagne die Regeln einer anderen übernimmt.
 * Alle Namen sind erfunden.
 */
describe("v456 – „einmal nachhaken“ bleibt, wie es war (carriedFollowUp)", () => {
  it("Kampagne mit anderem Namen und der Vorlage von Aroundhome: nachhaken erlaubt – über den Vorlagen-Bezug", () => {
    expect(presetMatchingName("Golden Leads")).toBeNull(); expect(presetForCampaign("Golden Leads").key).toBe("pv-hauskompass");
    expect(dataOriginFollowUpOf({ presetKey: "aroundhome-pv-wp", dataOriginFollowUp: null }, "Golden Leads")).toBe(true);
    expect(dataOriginFollowUpOf({ presetKey: null, dataOriginFollowUp: null }, "Golden Leads")).toBe(false);
  });

  it("eigene Fragen oder Kriterien (Bezug fällt weg): der bisherige Stand wird als eigene Einstellung festgehalten", () => {
    expect(carriedFollowUp({ name: "Golden Leads", presetKey: "aroundhome-pv-wp", dataOriginFollowUp: null }, { name: "Golden Leads", presetKey: null })).toEqual({ dataOriginFollowUp: true });
    // heißt die Kampagne selbst „Aroundhome“, trägt der Name weiter – nichts festzuhalten
    expect(carriedFollowUp({ name: "Aroundhome", presetKey: "aroundhome-pv-wp", dataOriginFollowUp: null }, { name: "Aroundhome", presetKey: null })).toEqual({});
    // Wattfox und andere: es war aus und bleibt aus
    expect(carriedFollowUp({ name: "Wattfox PV", presetKey: "wattfox-pv-wp", dataOriginFollowUp: null }, { name: "Wattfox PV", presetKey: null })).toEqual({});
    // bleibt der Bezug bestehen, ändert sich nichts
    expect(carriedFollowUp({ name: "Golden Leads", presetKey: "aroundhome-pv-wp", dataOriginFollowUp: null }, { name: "Golden Leads", presetKey: "aroundhome-pv-wp" })).toEqual({});
  });

  it("Umbenennen: der neue Name schaltet nichts an oder aus", () => {
    expect(carriedFollowUp({ name: "Aroundhome", presetKey: null, dataOriginFollowUp: null }, { name: "Golden Leads", presetKey: null })).toEqual({ dataOriginFollowUp: true });
    expect(carriedFollowUp({ name: "Wattfox Nord", presetKey: "wattfox-pv-wp", dataOriginFollowUp: null }, { name: "Aroundhome Nord", presetKey: "wattfox-pv-wp" })).toEqual({ dataOriginFollowUp: false });
    expect(carriedFollowUp({ name: "Herbst", presetKey: null, dataOriginFollowUp: null }, { name: "Winter", presetKey: null })).toEqual({});
  });

  it("eine eigene Einstellung der Kampagne gilt weiter – und geht bei übernommenen Regeln mit", () => {
    expect(carriedFollowUp({ name: "Golden Leads", presetKey: "aroundhome-pv-wp", dataOriginFollowUp: false }, { name: "Golden Leads", presetKey: null })).toEqual({});
    expect(carriedFollowUp({ name: "Aroundhome", presetKey: "aroundhome-pv-wp", dataOriginFollowUp: false }, { name: "Gold Neu", presetKey: "aroundhome-pv-wp" })).toEqual({ dataOriginFollowUp: false });
    expect(carriedFollowUp({ name: "Sommer Leads", presetKey: null, dataOriginFollowUp: true }, { name: "Gold Neu", presetKey: null })).toEqual({ dataOriginFollowUp: true });
    expect(carriedFollowUp(undefined, { name: "Neu", presetKey: null })).toEqual({}); expect(carriedFollowUp(null, { name: "Neu" })).toEqual({});
  });
});

describe("v456 – Einbau", () => {
  const server = readFileSync("server/call-qa.ts", "utf8");
  const ui = readFileSync("client/src/components/CallQaWorkspace.tsx", "utf8");
  const demo = readFileSync(["client/src/demo/", "back", "end.ts"].join(""), "utf8");

  it("Server: Fragen speichern (auch mit neuem Namen), Kriterien speichern, umbenennen und „Neue Kampagne“ vom Dialer halten den Stand fest", () => {
    expect(server).toContain("const presetKey = keptPresetKey(own?.presetKey, questions); await db.update(callQaCampaigns).set({ name, questions, presetKey, ...carriedFollowUp(own, { name, presetKey }), ...followUp })");
    expect(server).toContain("const presetKey = keptPresetKey(existing.presetKey, questions); await db.update(callQaCampaigns).set({ questions, presetKey, ...carriedFollowUp(existing, { name, presetKey }), ...followUp })");
    expect(server).toContain("...(criteria.length ? { presetKey: null, ...carriedFollowUp(own, { name, presetKey: null })");
    expect(server).toContain("set({ name: to, ...carriedFollowUp(own, { name: to, presetKey: own.presetKey })");
    expect(server).toContain("presetKey: from.presetKey, ...carriedFollowUp(from, { name: target, presetKey: from.presetKey })");
    // was ausdrücklich gesetzt wird, geht vor
    expect(server.indexOf("...carriedFollowUp(own, { name, presetKey }), ...followUp")).toBeGreaterThan(0);
    // „Vorlage übernehmen“ nimmt weiter jede Vorlage für jede Kampagne und richtet sich wieder nach ihr
    expect(server).toContain("presetKey: preset.key, dataOriginFollowUp: null /* v454: wieder wie die Vorlage */");
  });

  it("Vorschau rechnet genauso", () => {
    expect(demo).toContain("update(store, \"callQaCampaigns\", (row) => row.id === existing.id, { name, questions, presetKey, ...carriedFollowUp(before, { name, presetKey })");
    expect(demo).toContain("...(criteria.length ? { presetKey: null, ...carriedFollowUp(own as unknown as");
    expect(demo).toContain("presetLabel: (presetByKey(String((input?.campaign ? (ownRow as { presetKey?: string | null } | undefined)?.presetKey : (callQaConfig() as { presetKey?: string | null }).presetKey) ?? \"\"))?.label ?? null) as string | null");
    expect(demo).toContain("Object.assign(own, carriedFollowUp(own as unknown as");
    expect(demo).toContain("presetKey: from.presetKey ?? null, ...carriedFollowUp(from as unknown as");
  });

  it("Oberfläche: Auswahl „Vorlage“ mit allen Vorlagen neben „Vorlage übernehmen“ – und darunter, welche die Kampagne nutzt", () => {
    expect(ui).toContain('className={`${selectClass} cq-preset-pick`} aria-label="Vorlage für diese Kampagne" value={pickedPreset.key}');
    expect(ui).toContain("{CALL_QA_PRESETS.map((preset) => <option key={preset.key} value={preset.key}>{preset.label}</option>)}");
    expect(ui).toContain("const pickedPreset = (presetPick ? presetByKey(presetPick) : null) ?? presetMatchingName(campaign) ?? boundPreset ?? presetForCampaign(campaign);");
    expect(ui).toContain("useEffect(() => { setPresetPick(null); }, [campaign]);");
    expect(ui).toContain("applyToCampaign.mutate({ preset: preset.key, campaign });");
    expect(ui).toContain('preset.dataOriginFollowUp ? " Bei „Woher haben Sie meine Daten?“ darf der Mitarbeiter dann einmal nachhaken." : ""');
    expect(ui).toContain('<p className="cq-preset-now">Diese Kampagne nutzt die Vorlage „{presetLabel}“.</p>');
    expect(ui).not.toContain("presetFor(campaign)");
    expect(CALL_QA_PRESETS.map((preset) => preset.label)).toEqual(["Photovoltaik & Wärmepumpe – HausKompass", "Wattfox – Photovoltaik & Wärmepumpe", "Aroundhome – Photovoltaik & Wärmepumpe", "Aroundhome – Energieberatung & Wintergarten" /* v467 */, "Aroundhome – Alarmanlage & Treppenlift" /* v526 */, "Wärmekraft – Wärmepumpe" /* v485 */, "Hyper Energie Solutions – Photovoltaik" /* v498 */]);
    expect(AROUNDHOME_PRESET.dataOriginFollowUp).toBe(true);
    const css = readFileSync("client/src/gespraeche.css", "utf8");
    expect(css).toContain(".cq-preset-apply{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px}"); expect(css).toContain(".cq-preset-now{");
  });

  it("Hilfe: die Frage vom 08.12. findet die Antwort", () => {
    const answer = helpAnswer("Golden Leads sollen mit der Aroundhome Vorlage übereinstimmen – wo kann ich das einstellen?");
    expect(answer).toContain("Gespräche → Einstellen → Kampagne wählen → Reiter „Prüffragen“ → rechts bei „Vorlage“ die gewünschte wählen");
    expect(answer).toContain("Mit der Vorlage von Aroundhome darf der Mitarbeiter bei „Woher haben Sie meine Daten?“ einmal nachhaken – auch wenn die Kampagne anders heißt.");
    expect(answer).toContain("unter „Kampagnen vom Dialer“ den Namen aus dem Dialer (z. B. „Golden Leads“) der Kampagne „Aroundhome“ zuordnen");
    expect(helpAnswer("Wo wähle ich die Vorlage für eine Kampagne?")).toContain("Jede Kampagne kann jede Vorlage bekommen");
    // die bisherigen Antworten bleiben
    expect(helpAnswer("Wie lege ich die neue Kampagne für Aroundhome an?")).toContain("Eine Kampagne mit anderem Namen (z. B. „Golden Leads“) bekommt dieselbe Vorlage unter Einstellen → Prüffragen → „Vorlage“ wählen");
    expect(HELP_TOPICS.find((topic) => topic.id === "kampagnen-vom-dialer")!.answer).toContain("Den Käufer übernimmt sie nicht; den wählst du selbst. Eine andere Vorlage gibst du ihr danach unter Prüffragen → „Vorlage“ (seit Version 456).");
  });
});
