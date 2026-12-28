import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_PRESET, PV_HAUSKOMPASS_PRESET, WATTFOX_PRESET, dataOriginFollowUpOf } from "../shared/call-qa-presets";
import { DATA_ORIGIN_FOLLOW_UP_QUESTION, DATA_ORIGIN_KEY, DATA_ORIGIN_QUESTION, applyBuiltInRules, applyDataOriginRule, decideByQuestions, withDataOriginCheck, type QualificationAnswer } from "../shared/call-qualification";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * v454 – Wunsch vom 08.12.: „Bei Aroundhome darf der Agent einmal nachhaken, wenn er fragt, woher die Daten sind – bei Wattfox nicht. Bau das noch so um.“
 * Dazu (selber Tag): „Für den Testlead nutze einfach test@aroundhome.de als E-Mail“ (Test v453-aroundhome-testlead) und der Kasten „Rückgabe an den
 * Lieferanten“ bleibt zugeklappt, solange nichts eingerichtet ist (er sah aus wie die Schnittstelle zum Käufer). Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ASKED = "Mitarbeiter: Guten Tag, hier ist HausKompass. Kunde: Moment – woher haben Sie meine Daten? Mitarbeiter: Sie hatten sich bei uns über Photovoltaik informiert. Kunde: Ach ja, stimmt.";
const ai = (answer: QualificationAnswer["answer"], note = "Kunde erinnert sich nach der Erklärung."): Record<string, QualificationAnswer> => ({ [DATA_ORIGIN_KEY]: { answer, note } });

describe("v454: welche Kampagne einmal nachhaken darf", () => {
  it("Vorlage Aroundhome ja – Wattfox und HausKompass nein", () => {
    expect(AROUNDHOME_PRESET.dataOriginFollowUp).toBe(true);
    expect(WATTFOX_PRESET.dataOriginFollowUp).toBeUndefined(); expect(PV_HAUSKOMPASS_PRESET.dataOriginFollowUp).toBeUndefined();
  });
  it("eigene Einstellung der Kampagne geht vor – sonst Vorlagen-Bezug oder Name", () => {
    expect(dataOriginFollowUpOf({ dataOriginFollowUp: null, presetKey: "aroundhome-pv-wp" }, "AH Süd")).toBe(true);
    expect(dataOriginFollowUpOf(null, "Aroundhome")).toBe(true); // Kampagne vom Dialer ohne eigene Einstellungen
    expect(dataOriginFollowUpOf({ dataOriginFollowUp: null, presetKey: null }, "Around Home PV")).toBe(true);
    expect(dataOriginFollowUpOf({ dataOriginFollowUp: null, presetKey: "wattfox-pv-wp" }, "Wattfox PV und WP")).toBe(false);
    expect(dataOriginFollowUpOf({ dataOriginFollowUp: null, presetKey: "pv-hauskompass" }, "Photovoltaik")).toBe(false);
    expect(dataOriginFollowUpOf({ dataOriginFollowUp: false, presetKey: "aroundhome-pv-wp" }, "Aroundhome")).toBe(false); // selbst ausgeschaltet
    expect(dataOriginFollowUpOf({ dataOriginFollowUp: true, presetKey: "wattfox-pv-wp" }, "Wattfox")).toBe(true); // selbst eingeschaltet
    expect(dataOriginFollowUpOf(undefined, null)).toBe(false); expect(dataOriginFollowUpOf(undefined, "")).toBe(false);
  });
});

describe("v454: dieselbe Frage – nur der Hinweis für die KI ist anders", () => {
  it("gleicher Schlüssel, gleiche Regel, gleicher Text; der Hinweis erlaubt genau einmal nachhaken", () => {
    expect(DATA_ORIGIN_FOLLOW_UP_QUESTION).toMatchObject({ key: DATA_ORIGIN_KEY, rule: "ko", label: DATA_ORIGIN_QUESTION.label });
    // v484 (Wunsch vom 10.12.: „bei Aroundhome können wir etwas lockerer sein“): nachhaken ist erlaubt – macht der Kunde danach mit Interesse weiter, gilt Ja
    expect(DATA_ORIGIN_FOLLOW_UP_QUESTION.hint).toContain("darf der Mitarbeiter in dieser Kampagne nachhaken");
    expect(DATA_ORIGIN_FOLLOW_UP_QUESTION.hint).toContain("oder einfach mit Interesse weitermacht");
    expect(DATA_ORIGIN_QUESTION.hint).not.toContain("nachhaken");
  });
  it("neues Gespräch: mit dem passenden Hinweis – ältere Gespräche bekommen die Frage weiter nicht", () => {
    const own = AROUNDHOME_PRESET.questions;
    const origin = (questions: ReturnType<typeof withDataOriginCheck>) => questions.find((question) => question.key === DATA_ORIGIN_KEY); // v484: danach kommen Kontakt, Reetdach, Stimmung
    expect(origin(withDataOriginCheck(own, undefined, { followUp: true }))).toBe(DATA_ORIGIN_FOLLOW_UP_QUESTION);
    expect(origin(withDataOriginCheck(own, undefined))).toBe(DATA_ORIGIN_QUESTION);
    expect(withDataOriginCheck(own, {}, { followUp: true }).some((question) => question.key === DATA_ORIGIN_KEY)).toBe(false); // nie rückwirkend
  });
});

describe("v454: Antwort festlegen", () => {
  it("Aroundhome: Kunde fragt, nach einem Nachhaken geklärt → Ja (mit der Stelle als Beleg)", () => {
    const out = applyDataOriginRule(ai("ja"), ASKED, { followUp: true })[DATA_ORIGIN_KEY];
    expect(out).toEqual({ answer: "ja", note: "Der Kunde fragt, woher wir seine Daten haben: „woher haben Sie meine Daten“. Nach einem Nachhaken geklärt: Kunde erinnert sich nach der Erklärung." });
  });
  it("Aroundhome: auch danach nicht geklärt → Nein; ohne klares Urteil der KI → unklar (bitte reinhören)", () => {
    expect(applyDataOriginRule(ai("nein", "Kunde bleibt dabei, nie angefragt zu haben."), ASKED, { followUp: true })[DATA_ORIGIN_KEY]).toEqual({ answer: "nein", note: "Der Kunde fragt, woher wir seine Daten haben: „woher haben Sie meine Daten“. Auch nach dem Nachhaken nicht geklärt: Kunde bleibt dabei, nie angefragt zu haben." });
    expect(applyDataOriginRule(ai("unklar"), ASKED, { followUp: true })[DATA_ORIGIN_KEY]).toEqual({ answer: "unklar", note: "Der Kunde fragt, woher wir seine Daten haben: „woher haben Sie meine Daten“. Ob das eine Nachhaken gereicht hat, bitte reinhören." });
    expect(applyDataOriginRule({}, ASKED, { followUp: true })[DATA_ORIGIN_KEY].answer).toBe("unklar"); // keine Antwort der KI (z. B. nicht erreichbar)
  });
  // v496 (Punkt 7 der Auswertung vom 11.12., Go vom 12.12.): einmal gefragt und freundlich weiter = unklar (Zur Prüfung); noch einmal gefragt = Nein
  // v573 (A5, Auswertung vom 28.12.): erklärt (Ja der KI) und der Kunde macht weiter mit → Ja; ohne klares Ja der KI weiter Zur Prüfung
  it("Wattfox (und alle ohne Häkchen): einmal gefragt und freundlich weiter → Zur Prüfung (seit v573: mit Ja der KI → Ja); fragt er noch einmal, bleibt es K.-o.", () => {
    expect(applyDataOriginRule(ai("unklar"), ASKED)[DATA_ORIGIN_KEY]).toEqual({ answer: "unklar", note: "Der Kunde fragt einmal, woher wir seine Daten haben („woher haben Sie meine Daten“), und macht danach weiter – bitte reinhören." });
    expect(applyDataOriginRule(ai("ja"), ASKED)[DATA_ORIGIN_KEY].answer).toBe("ja");
    expect(applyDataOriginRule(ai("ja"), ASKED)[DATA_ORIGIN_KEY].note).toContain("es wird erklärt, und er macht danach weiter mit – das zählt als Ja.");
    const again = `${ASKED} Mitarbeiter: Dann zum Dach: Ist es nach Süden ausgerichtet und wie groß ist es ungefähr? Kunde: Ja, Süden, ungefähr achtzig Quadratmeter, das Haus ist von 1990 und wir heizen mit Gas. Mitarbeiter: Danke. Kunde: Aber noch mal: Woher haben Sie meine Nummer?`;
    expect(applyDataOriginRule(ai("ja"), again)[DATA_ORIGIN_KEY].answer).toBe("nein");
  });
  it("fragt der Kunde gar nicht, bleibt alles wie bisher – auch mit Häkchen", () => {
    const plain = "Mitarbeiter: Guten Tag. Kunde: Ja gerne, ich bin Eigentümer und einverstanden.";
    expect(applyDataOriginRule({}, plain, { followUp: true })[DATA_ORIGIN_KEY]).toEqual({ answer: "ja", note: "Der Kunde hat nicht gefragt, woher wir seine Daten haben." });
    expect(applyDataOriginRule({}, plain)[DATA_ORIGIN_KEY]).toEqual(applyDataOriginRule({}, plain, { followUp: true })[DATA_ORIGIN_KEY]);
  });
  it("Entscheidung: Ja lässt die anderen Punkte entscheiden, Nein weist zurück, unklar → zur Prüfung", () => {
    const questions = withDataOriginCheck(AROUNDHOME_PRESET.questions, undefined, { followUp: true });
    const allYes = Object.fromEntries(AROUNDHOME_PRESET.questions.map((question) => [question.key, { answer: "ja" as const }]));
    const decide = (answer: QualificationAnswer["answer"]) => decideByQuestions(questions, applyBuiltInRules(questions, { ...allYes, ...ai(answer) }, ASKED, { followUp: true })); // v484: alle eingebauten Regeln
    expect(decide("ja")?.decision).toBe("freigegeben");
    expect(decide("nein")).toMatchObject({ decision: "zurueckgewiesen", reason: "K.-o.: „Weiß der Kunde, woher wir seine Daten haben?“ = Nein" });
    expect(decide("unklar")?.decision).toBe("pruefen");
  });
});

describe("v454: Server, Speicher, Oberfläche, Hilfe", () => {
  it("Spalte je Kampagne (Migration 0145), Bewertung und Anzeige nutzen die Einstellung", () => {
    expect(read("../drizzle/0145_woher_nachhaken_je_kampagne.sql").trim()).toBe("ALTER TABLE `callQaCampaigns` ADD `dataOriginFollowUp` boolean;");
    expect(JSON.parse(read("../drizzle/meta/_journal.json")).entries.find((entry: { idx: number }) => entry.idx === 145)).toMatchObject({ idx: 145, tag: "0145_woher_nachhaken_je_kampagne" });
    expect(read("../drizzle/schema.ts")).toContain('dataOriginFollowUp: boolean("dataOriginFollowUp")');
    const server = read("./call-qa.ts");
    expect(server).toContain("const followUp = await dataOriginFollowUpFor(db, call.tenantId, call.campaign);");
    expect(server).toContain("withDataOriginCheck(await questionsForCampaign(db, call.tenantId, call.campaign), storedAnswers(call.qualificationAnswers), { followUp, createdAt: call.createdAt })"); // v459: mit dem Alter des Gesprächs
    expect(server).toContain("applyBuiltInRules(questions, answered, judged, { followUp })"); // v484: darin applyDataOriginRule
    expect(server).toContain("presetKey: preset.key, dataOriginFollowUp: null /* v454: wieder wie die Vorlage */");
    expect(server).toContain("const followUp = input.dataOriginFollowUp === undefined ? {} : { dataOriginFollowUp: input.dataOriginFollowUp };");
    expect(read("./routers.ts")).toContain("dataOriginFollowUp: z.boolean().nullable().optional() })).mutation(async ({ ctx, input }) => { const tenant = await requireTenant(ctx.user.id); const db = await getDb(); if (!db) throw new Error(\"Die Datenbank ist nicht verfügbar.\"); return callQa.saveCampaign(db, tenant.id, input); })");
  });
  it("Prüffragen: Häkchen „Mitarbeiter darf einmal nachhaken“ beim Kasten „immer dabei“ – nur bei Kampagnen, gespeichert nur bei Änderung", () => {
    const ui = read("../client/src/components/CallQaWorkspace.tsx");
    expect(ui).toContain('{campaign && <label className="cq-builtin-followup"><input type="checkbox" checked={followUpDraft} onChange={(event) => setFollowUpDraft(event.target.checked)} /><span>Mitarbeiter darf einmal nachhaken</span></label>}');
    expect(ui).toContain("...(followUpDirty ? { dataOriginFollowUp: followUpDraft } : {})");
    expect(ui).toContain("In dieser Kampagne darf der Mitarbeiter einmal nachhaken");
  });
  it("„Rückgabe an den Lieferanten“ bleibt zugeklappt, solange nichts eingerichtet ist", () => {
    const tab = read("../client/src/components/IntegrationTab.tsx");
    expect(tab).toContain("const [shown, setShown] = useState(anySet);");
    expect(tab).toContain('<h3 className="fx-h">Rückgabe an den Lieferanten</h3>'); // Überschrift bleibt (v383)
    expect(tab).toContain("{shown && <div className=\"mt-3 grid grid-cols-[minmax(0,1fr)] gap-2\">{data.categories.map((category) => { const hook = data.returnWebhooks");
  });
  it("Hilfe kennt das Nachhaken je Kampagne", () => {
    const answer = helpAnswer("Darf der Agent nachhaken, wenn der Kunde fragt, woher wir die Daten haben?");
    expect(answer).toContain("Einmal nachhaken (seit Version 454, je Kampagne): Bei Aroundhome darf der Mitarbeiter einmal nachhaken");
    expect(answer).toContain("Bei Wattfox und allen anderen Kampagnen bleibt die Frage sofort K.-o.");
    expect(helpAnswer("Wie lege ich die neue Kampagne für Aroundhome an?")).toContain("bei Aroundhome darf der Mitarbeiter dabei einmal nachhaken (seit Version 454), bei Wattfox nicht");
  });
});
