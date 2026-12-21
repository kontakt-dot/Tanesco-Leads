import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CALL_QA_PRESETS, HYPER_LEAD_FIELDS, HYPER_MIRROR, HYPER_PRESET, WAERMEKRAFT_MIRROR, WAERMEKRAFT_PRESET, presetMatchingName } from "../shared/call-qa-presets";
import { answerQuestionsHeuristically, applyBuiltInRules, applyWaermekraftSound, decideByQuestions, lateWaermekraftMentions, powerUseAnswer, powerUseOf, waermekraftMentions, withDataOriginCheck, type QualificationQuestion } from "../shared/call-qualification";
import { brandSoundSpots, soundCode, wordsCode } from "../shared/brand-sound";
import { helpAnswer } from "../shared/help-knowledge";
import { PARTNER_BRAND, dominantColor } from "../client/src/lib/image-color";
import { AROUNDHOME_SOUND_RULE, crossCheckAnswers } from "./call-qa";

/**
 * Version 498 – die Wünsche vom 13.12. (ohne den Download, der kam mit v497):
 *  - Wärmekraft: am Anfang HausKompass, am Ende die Firma Wärmekraft – beides nach dem Klang, beides Pflicht.
 *  - neue Vorlage „Hyper Energie Solutions – Photovoltaik“ mit den acht Fragen (K.-o.: Stromverbrauch ab 2.500 kWh, Entscheider).
 *  - Plattformen im Dashboard: Logo = Profilbild des Käufers, Farbe der Karte = Farbe des Logos (sonst aus dem Netz).
 *  - Handy: Posteingang, Vertriebspipeline, Dashboard-Karte, Menü „Darstellung“; Vorschau unterschriebener Verträge.
 * Alle Namen und Gespräche sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const DAY = new Date("2026-12-13T10:00:00+01:00");
const decideWith = (questions: QualificationQuestion[]) => (transcript: string) => {
  const all = withDataOriginCheck(questions);
  const answers = applyBuiltInRules(all, answerQuestionsHeuristically(all, transcript, { callDate: DAY }), transcript);
  return { answers, decision: decideByQuestions(all, answers) };
};

const WK_GOOD = [
  "Mitarbeiter: Guten Tag, hier ist Lena Berg von HausKompass. Sie hatten sich für eine Wärmepumpe interessiert – besteht noch Interesse?",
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
  "Mitarbeiter: Ein Fachbetrieb für Wärmepumpen, die Firma Wärmekraft, meldet sich dann telefonisch bei Ihnen. Ist das in Ordnung?",
  "Kunde: Ja, okay.",
].join("\n");
const wk = decideWith(WAERMEKRAFT_PRESET.questions);

describe("Version 498 – Wärmekraft: am Anfang HausKompass, am Ende Wärmekraft (Wunsch vom 13.12.)", () => {
  it("zwei Pflichtfragen dazu – vorne HausKompass, hinten Wärmekraft; Kriterien gespiegelt, Gewichte 100, alte Gewichte ziehen nach", () => {
    expect(WAERMEKRAFT_PRESET.questions.map((question) => [question.key, question.rule])).toEqual([["hauskompass_genannt", "required"], ["interesse_waermepumpe", "ko"], ["eigentuemer", "ko"], ["umsetzung_6_monate", "ko"], ["angaben_haus", "info"], ["angaben_heizung", "info"], ["angaben_wunsch", "info"], ["uebergabe_fachbetrieb", "info"], ["waermekraft_genannt", "required"]]);
    expect(WAERMEKRAFT_MIRROR.map(([question]) => question)).toEqual(WAERMEKRAFT_PRESET.questions.map((question) => question.key));
    expect(WAERMEKRAFT_MIRROR.map(([, criterion]) => criterion)).toEqual(WAERMEKRAFT_PRESET.criteria.map((criterion) => criterion.key));
    expect(WAERMEKRAFT_PRESET.criteria.map((criterion) => [criterion.key, criterion.weight])).toEqual([["hauskompass", 10], ["interesse", 15], ["eigentuemer", 15], ["zeitrahmen", 20], ["angaben_haus", 10], ["angaben_heizung", 10], ["angaben_wunsch", 5], ["uebergabe", 5], ["waermekraft", 10]]);
    expect(WAERMEKRAFT_PRESET.previousWeights).toEqual([{ interesse: 20, eigentuemer: 20, zeitrahmen: 25, angaben_haus: 10, angaben_heizung: 10, angaben_wunsch: 5, uebergabe: 10 }]);
    expect(WAERMEKRAFT_PRESET.instructions).not.toContain("der Firmenname, mit dem sich der Mitarbeiter meldet");
    expect(WAERMEKRAFT_PRESET.instructions).toContain("8) Am Ende die Firma Wärmekraft:");
    expect(WAERMEKRAFT_PRESET.questions.at(-1)!.hint).toContain("„Werme Kraft“");
    expect(WAERMEKRAFT_PRESET.description).toContain("Am Anfang HausKompass nennen"); expect(WAERMEKRAFT_PRESET.description.endsWith("Am Ende die Firma Wärmekraft nennen")).toBe(true);
  });

  it("ohne KI: beide Namen → freigegeben; Wärmekraft fehlt oder fällt nur am Anfang → zurückgewiesen; nach dem Klang zählt „Werme Kraft“ und „Haus Campus“", () => {
    const good = wk(WK_GOOD);
    expect(good.decision?.decision).toBe("freigegeben");
    expect(good.answers.waermekraft_genannt).toEqual({ answer: "ja", note: "Am Ende genannt: „Wärmekraft“" });
    expect(wk(WK_GOOD.replace("die Firma Wärmekraft,", "die Firma Werme Kraft,")).answers.waermekraft_genannt.answer).toBe("ja");
    expect(wk(WK_GOOD.replace("Ein Fachbetrieb für Wärmepumpen, die Firma Wärmekraft, meldet sich", "Die Firma Wärme Craft meldet sich")).answers.waermekraft_genannt.note).toContain("das klingt nach Wärmekraft");
    expect(wk(WK_GOOD.replace("von HausKompass", "von Haus Campus")).answers.hauskompass_genannt.answer).toBe("ja");
    const without = wk(WK_GOOD.replace(", die Firma Wärmekraft,", ""));
    expect(without.decision).toMatchObject({ decision: "zurueckgewiesen", reason: "Pflichtfrage „Hat der Mitarbeiter am Ende die Firma Wärmekraft genannt?“ = Nein" });
    const early = wk(WK_GOOD.replace(", die Firma Wärmekraft,", "").replace("von HausKompass", "von Wärmekraft"));
    expect(early.answers.waermekraft_genannt).toEqual({ answer: "nein", note: "Wärmekraft fällt nur am Anfang („Wärmekraft“), nicht am Ende" });
    expect(wk(WK_GOOD.replace(" von HausKompass", "")).decision).toMatchObject({ decision: "zurueckgewiesen", reason: "Pflichtfrage „Hat der Mitarbeiter am Anfang HausKompass genannt?“ = Nein" });
    expect(wk(WK_GOOD.replace(" von HausKompass", ", ich rufe zurück, wie besprochen")).answers.hauskompass_genannt.answer).toBe("ja"); // Rückruf: ohne Namen in Ordnung
  });

  it("Klang: „Wärme Kraft“, „Werme Kraft“, „Warmekraft“ haben den Code von Wärmekraft; ein entfernter Klang zählt nur im Satz „… meldet sich“; nie „Wärmepumpe“", () => {
    for (const said of ["Wärmekraft", "Werme Kraft", "Warmekraft", "Wärme Kraft"]) expect(soundCode(said.replace(/\s+/g, "")), said).toBe(wordsCode(["Wärme", "Kraft"]));
    expect(brandSoundSpots("Mitarbeiter: Die Firma Wärme Craft meldet sich bei Ihnen.", "waermekraft").map((spot) => spot.said)).toEqual(["Wärme Craft"]);
    expect(brandSoundSpots("Mitarbeiter: Werner Kraft meldet sich bei Ihnen.", "waermekraft").map((spot) => spot.said)).toEqual(["Werner Kraft"]);
    expect(brandSoundSpots("Kunde: Werner Kraft ist mein Nachbar.", "waermekraft")).toEqual([]); // anderswo nur genau derselbe Klang
    expect(waermekraftMentions("Mitarbeiter: Die Wärmepumpe meldet sich nicht.")).toEqual([]);
    const text = `${"Mitarbeiter: Hallo von Wärmekraft. ".padEnd(300, "x")} Mitarbeiter: Werme Kraft meldet sich bei Ihnen.`;
    expect(waermekraftMentions(text).map((spot) => spot.said)).toEqual(["Wärmekraft", "Werme Kraft"]);
    expect(lateWaermekraftMentions(text).map((spot) => spot.said)).toEqual(["Werme Kraft"]); // am Ende = nach dem ersten Drittel
  });

  it("mit KI: überhört sie den verzerrten Namen am Ende, gilt Ja; sagt sie „nur am Anfang“ oder nennt sie einen anderen Grund, bleibt ihre Antwort – auch in der Gegenprüfung nach der KI", () => {
    const questions = WAERMEKRAFT_PRESET.questions.filter((question) => question.key === "waermekraft_genannt");
    const late = WK_GOOD.replace("die Firma Wärmekraft,", "die Firma Werme Kraft,");
    const fixed = applyWaermekraftSound(questions, { waermekraft_genannt: { answer: "nein", note: "Die Firma Wärmekraft wird am Ende nicht genannt." } }, late).waermekraft_genannt;
    expect(fixed.answer).toBe("ja"); expect(fixed.note).toMatch(/^Im Gesprächstext steht am Ende „Werme Kraft“\. Es reicht, wenn vermutlich diese Firma gemeint ist\. Einschätzung der KI: /); // eine Schreibweise von Wärmekraft
    const distorted = applyWaermekraftSound(questions, { waermekraft_genannt: { answer: "nein", note: "Die Firma Wärmekraft wird am Ende nicht genannt." } }, WK_GOOD.replace("Ein Fachbetrieb für Wärmepumpen, die Firma Wärmekraft, meldet sich", "Die Firma Werner Kraft meldet sich")).waermekraft_genannt;
    expect(distorted.note).toMatch(/^Im Gesprächstext steht am Ende „Werner Kraft“ – das klingt nach Wärmekraft \(von der Abschrift verzerrt\)\. /); // nur nach dem Klang
    const onlyEarly = { waermekraft_genannt: { answer: "nein" as const, note: "Wärmekraft wird nur am Anfang genannt, nicht am Ende." } };
    expect(applyWaermekraftSound(questions, onlyEarly, late)).toEqual(onlyEarly);
    const other = { waermekraft_genannt: { answer: "unklar" as const, note: "Die Aufnahme bricht vorher ab." } };
    expect(applyWaermekraftSound(questions, other, late)).toEqual(other);
    expect(applyWaermekraftSound(questions, { waermekraft_genannt: { answer: "nein", note: "Wärmekraft wird nicht genannt." } }, WK_GOOD.replace(", die Firma Wärmekraft,", "")).waermekraft_genannt.answer).toBe("nein"); // nichts im Text
    const all = Object.fromEntries(WAERMEKRAFT_PRESET.questions.map((question) => [question.key, { answer: "ja" as const, note: "Beleg der KI." }]));
    expect(crossCheckAnswers(WAERMEKRAFT_PRESET.questions, { ...all, waermekraft_genannt: { answer: "nein", note: "Der Firmenname Wärmekraft fehlt am Ende." } }, late, { callDate: DAY }).waermekraft_genannt.answer).toBe("ja");
    expect(AROUNDHOME_SOUND_RULE).toContain("Ebenso bei „Wärmekraft“ (am Ende: „… meldet sich bei Ihnen“): „Wärme Kraft“, „Werme Kraft“, „Warmekraft“");
    expect(read("./call-qa.ts")).toContain("return applyHeartQuestionRule(questions, applyAgreedTimeframe(questions, applyHeatPumpAskedRule(questions, applyWaermekraftSound(questions, applyInterestRule(questions, applyOwnerRule(questions, checked, transcript), transcript), transcript), transcript), transcript, options), transcript);"); // v513: am Ende die Frage nach der Wärmepumpe; v529: danach Zeitrahmen-Zustimmung und „am Herzen“
  });
});

const HY_GOOD = [
  "Mitarbeiter: Guten Tag, hier ist Tom Weber. Sie hatten sich für eine Photovoltaikanlage interessiert.",
  "Kunde: Ja, genau.",
  "Mitarbeiter: Wie hoch ist Ihr Stromverbrauch im Jahr ungefähr?",
  "Kunde: So etwa 4.000 Kilowattstunden.",
  "Mitarbeiter: Was für ein Dach haben Sie – Satteldach oder Flachdach?",
  "Kunde: Ein Satteldach.",
  "Mitarbeiter: Ist das Haus freistehend oder eine Doppelhaushälfte?",
  "Kunde: Freistehend, ein Einfamilienhaus, Baujahr 1985.",
  "Mitarbeiter: Gibt es schon eine Photovoltaikanlage auf dem Dach?",
  "Kunde: Nein, noch keine.",
  "Mitarbeiter: Sind Sie Eigentümer des Hauses?",
  "Kunde: Ja, ich bin Eigentümer.",
  "Mitarbeiter: Wann möchten Sie die Anlage umsetzen?",
  "Kunde: So schnell wie möglich.",
  "Mitarbeiter: Wie viele Angebote möchten Sie bekommen?",
  "Kunde: Zwei oder drei Angebote wären gut.",
].join("\n");
const hy = decideWith(HYPER_PRESET.questions);

describe("Version 498 – Vorlage „Hyper Energie Solutions – Photovoltaik“ (Wunsch vom 13.12.)", () => {
  it("steht als sechste Vorlage bereit, für eine eigene Kampagne – die acht Fragen in der Reihenfolge des Wunsches, K.-o.: Stromverbrauch und Entscheider", () => {
    expect(CALL_QA_PRESETS).toHaveLength(7) /* v526: dazu Aroundhome – Alarmanlage & Treppenlift */; expect(CALL_QA_PRESETS.at(-1)).toBe(HYPER_PRESET);
    expect(HYPER_PRESET).toMatchObject({ key: "hyper-energie-pv", label: "Hyper Energie Solutions – Photovoltaik", campaignName: "Hyper Energie Solutions" });
    for (const name of ["Hyper Energie Solutions", "Hyper Energy", "HYPER PV"]) expect(presetMatchingName(name), name).toBe(HYPER_PRESET);
    expect(presetMatchingName("Wärmekraft")).toBe(WAERMEKRAFT_PRESET);
    expect(HYPER_PRESET.questions.map((question) => [question.key, question.rule])).toEqual([["stromverbrauch_2500", "ko"], ["dachart_abgefragt", "info"], ["hausart_abgefragt", "info"], ["umsetzung_abgefragt", "info"], ["angebote_abgefragt", "info"], ["entscheider", "ko"], ["bestandsanlage_abgefragt", "info"], ["gebaeudetyp_abgefragt", "info"]]);
    expect(HYPER_MIRROR.map(([question]) => question)).toEqual(HYPER_PRESET.questions.map((question) => question.key));
    expect(HYPER_MIRROR.map(([, criterion]) => criterion)).toEqual(HYPER_PRESET.criteria.map((criterion) => criterion.key));
    expect(HYPER_PRESET.criteria.reduce((sum, criterion) => sum + criterion.weight, 0)).toBe(100);
    for (const question of HYPER_PRESET.questions) { expect(question.label.length).toBeLessThanOrEqual(200); expect((question.hint ?? "").length).toBeLessThanOrEqual(500); }
    for (const criterion of HYPER_PRESET.criteria) { expect(criterion.key.length).toBeLessThanOrEqual(48); expect(criterion.label.length).toBeLessThanOrEqual(160); expect(criterion.description.length).toBeLessThanOrEqual(2000); }
    expect(HYPER_PRESET.instructions.length).toBeLessThanOrEqual(4000);
    expect(HYPER_PRESET.leadFields).toBe(HYPER_LEAD_FIELDS);
    // v527: seitdem alle Angaben, die OnDialer für Hyper schickt (ohne „pv_“) – die acht Fragen vom 13.12. sind weiter dabei, „anzahl_angebote“ heißt wie beim Dialer
    for (const key of ["stromverbrauch", "dachart", "hausart", "umsetzung", "wie_viele_angebote", "entscheider", "bestandsanlage", "gebaeudetyp"]) expect(HYPER_LEAD_FIELDS.map((field) => field.fieldKey), key).toContain(key);
  });

  it("ohne KI: 4.000 kWh und Eigentümer → freigegeben; 2.000 oder „unter 2.500“ → zurückgewiesen; Mieter → zurückgewiesen; ohne Zahl → bitte reinhören", () => {
    const good = hy(HY_GOOD);
    expect(good.decision?.decision).toBe("freigegeben");
    for (const key of ["dachart_abgefragt", "hausart_abgefragt", "umsetzung_abgefragt", "angebote_abgefragt", "bestandsanlage_abgefragt", "gebaeudetyp_abgefragt"]) expect(good.answers[key]?.answer, key).toBe("ja");
    expect(good.answers.stromverbrauch_2500.note).toBe("Der Kunde sagt „So etwa 4.000 Kilowattstunden.“ – das sind mindestens 2.500 kWh im Jahr");
    expect(hy(HY_GOOD.replace("So etwa 4.000 Kilowattstunden.", "Ungefähr 2000.")).decision).toMatchObject({ decision: "zurueckgewiesen", reason: "K.-o.: „Liegt der Stromverbrauch des Kunden bei mindestens 2.500 kWh im Jahr?“ = Nein" });
    expect(hy(HY_GOOD.replace("So etwa 4.000 Kilowattstunden.", "Eher unter 2.500 kWh.")).answers.stromverbrauch_2500.answer).toBe("nein");
    expect(hy(HY_GOOD.replace("Ja, ich bin Eigentümer.", "Nein, ich bin Mieter.")).decision?.decision).toBe("zurueckgewiesen");
    expect(hy(HY_GOOD.replace("So etwa 4.000 Kilowattstunden.", "Das weiß ich nicht genau.")).decision?.decision).toBe("pruefen");
    const bare = hy(["Mitarbeiter: Wie hoch ist Ihr Stromverbrauch?", "Kunde: Etwa 3500.", "Mitarbeiter: Sind Sie Eigentümer?", "Kunde: Ja, ich bin Eigentümer."].join("\n"));
    expect(bare.decision?.decision).toBe("freigegeben"); expect(bare.answers.dachart_abgefragt.answer).toBe("nein"); // nicht gefragt: nur die Qualitätsnote sinkt
  });

  it("Stromverbrauch: es zählt, was der Kunde nennt – ein Baujahr oder Quadratmeter nie; „im Monat“ mal zwölf; korrigiert er sich, gilt die letzte Zahl", () => {
    expect(powerUseOf("Kunde: Das Haus ist von 1985 und hat 140 Quadratmeter.")).toBeNull();
    expect(powerUseOf("Mitarbeiter: Und der Stromverbrauch?\nKunde: 3000, nein Moment, eher 2000.")).toMatchObject({ kwh: 2000 });
    expect(powerUseOf("Kunde: Wir verbrauchen etwa 300 kWh im Monat.")).toMatchObject({ kwh: 3600 });
    expect(powerUseOf("Mitarbeiter: Und der Stromverbrauch?\nKunde: Zweieinhalbtausend.")).toMatchObject({ kwh: 2500 });
    expect(powerUseOf("Mitarbeiter: Und der Stromverbrauch?\nKunde: 2,5 tausend kWh.")).toMatchObject({ kwh: 2500 });
    expect(powerUseOf("Mitarbeiter: Und der Verbrauch?\nKunde: Der Abschlag ist 100 Euro.")).toBeNull();
    expect(powerUseAnswer("Mitarbeiter: Liegt Ihr Verbrauch über 2.500 kWh im Jahr?\nKunde: Ja, deutlich drüber.")).toMatchObject({ answer: "ja" });
    expect(powerUseAnswer("Mitarbeiter: Liegt Ihr Verbrauch über 2500 kWh?\nKunde: Nein, eher weniger.")).toMatchObject({ answer: "nein" });
    expect(powerUseAnswer("Mitarbeiter: Guten Tag.\nKunde: Hallo.")).toEqual({ answer: "unklar", note: "Der Stromverbrauch wurde nicht abgefragt" });
  });
});

describe("Version 498 – Plattformen im Dashboard: Logo und Farbe aus dem Profilbild (Wunsch vom 13.12.)", () => {
  const pixels = (colors: Array<[number, number, number, number]>, each: number) => colors.flatMap((color) => Array.from({ length: each }, () => color)).flat();
  it("die Farbe eines Logos: die kräftigste Farbe – Weiß, Schwarz, Grau und Durchsichtiges zählen nicht; ein Logo ohne Farbe gibt keine", () => {
    const green = dominantColor(pixels([[255, 255, 255, 255], [2, 128, 98, 255], [20, 20, 20, 255]], 100))!;
    expect(green).toBe("#028062");
    expect(dominantColor(pixels([[255, 255, 255, 255], [128, 128, 128, 255], [0, 0, 0, 255]], 100))).toBeNull();
    expect(dominantColor(pixels([[2, 128, 98, 0]], 100))).toBeNull();
    const mixed = dominantColor(pixels([[234, 179, 8, 255], [2, 128, 98, 255]], 10).concat(pixels([[234, 179, 8, 255]], 200)))!; // mehr Gelb als Grün
    expect(mixed.startsWith("#e")).toBe(true);
    expect(PARTNER_BRAND.aroundhome).toBe("#028062"); // das Grün der Website aroundhome.de, wenn es kein Profilbild gibt
  });
  it("die Karte: Logo als Bild im Kästchen statt „Ar“/„Wa“, Farbe aus dem Logo, sonst die der Plattform; Käufer mit eigener Schnittstelle behalten ihr Zeichen", () => {
    const report = read("../client/src/components/PartnerReport.tsx"); const css = read("../client/src/bausteine.css");
    expect(report).toContain("const picture = own ? null : avatarOf(account.buyerUserId, account.buyerName ?? partner, true) ?? avatarOf(null, partner, true); const pictureColor = useImageColor(picture);");
    expect(read("../client/src/components/AvatarUpload.tsx")).toContain("for (const [known, url] of Array.from(byName)) if (known.startsWith(`${key} `)) return url;"); // „WattFox GmbH“ passt zu „WattFox“
    expect(report).toContain("{own ? <Cable /> : <AvatarContent avatarUrl={picture} initials={partner.slice(0, 2)} />}");
    expect(report).toContain("const brand = pictureColor ?? BRAND[account.provider] ?? null;");
    expect(css).toContain(".pr-card.has-brand{border-color:color-mix(in srgb,var(--brand) 30%,var(--lt-line));");
    expect(css).toContain(".pr-mark.has-picture,.pr-card.has-brand .pr-mark.has-picture{overflow:hidden;padding:0;background:#ffffff;");
  });
});

describe("Version 498 – Handy und Verträge (Bilder vom 13.12.)", () => {
  it("Posteingang: die Mail ganz im Bild; Pipeline: die Zeile bleibt oben, die Karten darunter; Dashboard: die Kategorie oben; „Darstellung“ ganz im Bild", () => {
    const inbox = read("../client/src/components/InboxPanel.tsx"); const pipeline = read("../client/src/components/SalesPipelineWorkspace.tsx"); const dashboard = read("../client/src/components/LiveDashboard.tsx"); const css = read("../client/src/bausteine.css");
    expect(inbox).toContain('<section className="surface-panel inbox-read" aria-label="Nachricht" ref={readRef}>');
    expect(inbox).toContain('if (window.matchMedia?.("(max-width: 1000px)")?.matches) readRef.current?.scrollIntoView({ block: "start" });');
    expect(css).toContain(".inbox-shell .inbox-grid{grid-template-columns:minmax(0,1fr)}");
    expect(pipeline).toContain("onClick={(event) => pickMobileStage(stage.key, event.currentTarget)}");
    expect(css).toContain(".pipeline-page .pipeline-board{min-height:calc(100vh - 120px)}");
    expect(dashboard).toContain("order-card-cat"); expect(css).toContain(".order-cards .order-card-head .order-card-cat{display:flex;margin-top:8px}");
    expect(css).toContain(".appearance-popover{position:fixed;left:12px;right:12px;top:64px;width:auto;max-height:calc(100vh - 150px);overflow:auto}");
    expect(css).toContain("html:not(.dark) .appearance-popover .appearance-options button.active{background:#ffffff!important;border-color:#bc001d!important}");
  });
  it("Verträge: die Ansicht schickt nur die Nummer – der Server zeichnet den gespeicherten Vertrag (auch mit Unterschrift) und neu, sobald er unterschrieben ist", () => {
    const view = read("../client/src/components/ContractsWorkspace.tsx"); const server = read("./contracts.ts");
    expect(view).toContain('trpc.leadops.contractPreviewHtml.useQuery({ id, title: data?.title ?? "", blocks: [], values: null }');
    expect(view).toContain("const previewStand = data ? `${data.status}|${data.signedAt ? String(data.signedAt) : \"\"}|${data.blocks.length}` : \"\";");
    expect(server).toContain("if (row && !input.blocks?.length) return renderContractHtml({ title: row.title, blocks: blocksOf(row) }");
  });
});

describe("Version 498 – Hilfe", () => {
  it("Hyper, Wärmekraft, Plattformen und Handy – in einfachen Worten", () => {
    expect(helpAnswer("Wie lege ich Hyper Energie Solutions an?")).toContain("„Hyper Energie Solutions – Photovoltaik“ → „Als Kampagne anlegen“");
    expect(helpAnswer("Welche Leads nimmt Hyper?")).toContain("Stromverbrauch mindestens 2.500 kWh im Jahr");
    expect(helpAnswer("Was muss bei Wärmekraft im Gespräch gesagt werden?")).toContain("Pflicht (seit Version 498): Am Anfang nennt der Mitarbeiter HausKompass, am Ende die Firma Wärmekraft");
    expect(helpAnswer("Woher kommt die Farbe der Karte bei den Plattformen?")).toContain("das Profilbild des Käufers");
    expect(helpAnswer("Der Posteingang am Handy zeigt die Mail nicht")).toContain("Posteingang am Handy");
  });
});
