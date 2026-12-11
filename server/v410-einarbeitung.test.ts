import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { agreementPercent, CHOICE_DONE, CHOICE_LABEL, FULL_LISTEN, listenMissingText, HEARD_SHARE, heardPercent, heldByTraining, isHeard, isListenMilestone, mergeRanges, milestoneBadges, milestoneMessage, nextListenMilestone, previousListenMilestone, readRanges, shownDecision, toNextMilestone, waitsForDecision } from "../shared/call-training";

/**
 * Version 410 (Wunsch vom 30.11.): Eine neue Mitarbeiterin soll alle Gespräche anhören und selbst freigeben – „Einarbeitung“.
 * Die Software gibt dann nichts automatisch frei, die Auswertung der Gespräche bleibt. Belohnung: Erfolgsmeldung bei 10, 50, 100 … angehörten Gesprächen.
 * Der Ablauf mit Datenbank steht im Ablauf-Test („v410.“), die Oberfläche im Vorschau-Test (client/src/demo/__tests__/v410.test.tsx).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 410 – Einarbeitung", () => {
  it("abgespielte Stellen: zusammenfassen, auf die Aufnahme begrenzen, Ungültiges verwerfen", () => {
    expect(mergeRanges([[10, 20], [0, 5], [19.5, 30], [5.4, 9.8]], 100)).toEqual([[0, 30]]); // Lücken bis 0,5 s (zwischen zwei Meldungen des Abspielers) schließen sich
    expect(mergeRanges([[0, 10], [11, 12]], 100)).toEqual([[0, 10], [11, 12]]); // eine Sekunde übersprungen: bleibt getrennt
    expect(mergeRanges([[-5, 3], [90, 150], [40, 40], [50, 45], [Number.NaN, 4]], 100)).toEqual([[0, 3], [90, 100]]);
    expect(mergeRanges([[1.234, 2.001]])).toEqual([[1.2, 2.1]]); // auf Zehntel – zu Gunsten der Hörerin
    expect(readRanges("[[0,10],[5,20]]")).toEqual([[0, 20]]); expect(readRanges({ x: 1 })).toEqual([]); expect(readRanges([[1, "a"], [2, 3], "x"])).toEqual([[2, 3]]); expect(readRanges(null)).toEqual([]);
  });

  it("angehört ist die ganze Aufnahme (seit v413, vorher 80 %) – in ganzen Prozent abgerundet, zwei Stücke zählen zusammen", () => {
    expect(heardPercent([[0, 159]], 200)).toBe(79); expect(isHeard([[0, 159]], 200)).toBe(false);
    expect(heardPercent([[0, 160]], 200)).toBe(80); expect(isHeard([[0, 160]], 200)).toBe(false); // 80 % reichen seit v413 nicht mehr
    expect(isHeard(mergeRanges([[0, 100], [100.3, 200]], 200), 200)).toBe(true); // an zwei Tagen je ein Stück
    expect(isHeard(mergeRanges([[0, 100], [120, 200]], 200), 200)).toBe(false); // 20 Sekunden fehlen
    expect(isHeard([[0, 50]], null)).toBe(false); expect(heardPercent([[0, 50]], 0)).toBe(0); // ohne Länge kein Anteil
    expect(heardPercent([[0, 500]], 200)).toBe(100);
    expect(HEARD_SHARE).toBe(1);
  });

  it("Erfolgsmeldungen bei 10, 25, 50, 100, 200 … 1000 – danach alle 500", () => {
    expect([10, 25, 50, 100, 200, 300, 400, 500, 750, 1000, 1500, 2000].every(isListenMilestone)).toBe(true);
    expect([0, 1, 9, 11, 24, 60, 150, 600, 1250, 1600].some(isListenMilestone)).toBe(false);
    expect([0, 9, 10, 37, 100, 999, 1000, 1499, 1500].map(nextListenMilestone)).toEqual([10, 10, 25, 50, 200, 1000, 1500, 1500, 2000]);
    expect([0, 9, 10, 37, 100, 999, 1000, 1499, 1500].map(previousListenMilestone)).toEqual([0, 0, 10, 25, 100, 750, 1000, 1000, 1500]);
    expect(milestoneBadges(37).slice(0, 4)).toEqual([{ value: 10, reached: true, next: false, tier: "bronze" }, { value: 25, reached: true, next: false, tier: "bronze" }, { value: 50, reached: false, next: true, tier: "bronze" }, { value: 100, reached: false, next: false, tier: "silber" }]); // seit v429 alle Etappen bis 1.000 in Stufen
    expect(milestoneBadges(0).map((badge) => badge.value)).toEqual([10, 25, 50, 100, 200, 300, 400, 500, 750, 1000]); expect(milestoneBadges(0)[0].next).toBe(true);
    expect(milestoneBadges(1200).map((badge) => [badge.value, badge.reached])).toEqual([[10, true], [25, true], [50, true], [100, true], [200, true], [300, true], [400, true], [500, true], [750, true], [1000, true], [1500, false], [2000, false]]);
    expect(milestoneMessage(10)).toEqual({ title: "Die ersten 10 Gespräche angehört!", text: "Guter Start – du bekommst ein Gefühl dafür, was einen guten Lead ausmacht." });
    expect(milestoneMessage(50)).toEqual({ title: "50 Gespräche angehört!", text: "Stark – ein halbes Hundert." });
    expect(milestoneMessage(1000).title).toBe("1.000 Gespräche angehört!"); expect(milestoneMessage(2500).text).toContain("Wahnsinn");
    expect(toNextMilestone(37)).toBe("Noch 13 bis 50."); expect(toNextMilestone(998)).toBe("Noch 2 bis 1.000.");
  });

  it("Warteschlange und Ampel: angehalten ist nur, was die KI anders entschieden hätte; Proben und ältere Gespräche gehören nicht dazu", () => {
    const held = { status: "bewertet", decision: "pruefen", decidedBy: "automatisch", aiDecision: "freigegeben", provider: "ondialer", createdAt: "2026-11-30T10:00:00Z" };
    expect(heldByTraining(held)).toBe(true);
    expect([{ ...held, aiDecision: "pruefen" }, { ...held, decidedBy: "manuell" }, { ...held, decision: "freigegeben" }, { ...held, aiDecision: null }].some(heldByTraining)).toBe(false);
    expect(waitsForDecision(held, "2026-11-30T09:00:00Z")).toBe(true); expect(waitsForDecision({ ...held, aiDecision: "pruefen" }, null)).toBe(true); // die KI war selbst unsicher – wartet trotzdem auf einen Menschen
    expect(waitsForDecision(held, "2026-11-30T11:00:00Z")).toBe(false); // vor Beginn der Einarbeitung
    expect(["test", "datei", "link"].some((provider) => waitsForDecision({ ...held, provider }, null))).toBe(false);
    expect([{ ...held, decidedBy: "manuell" }, { ...held, status: "transkribiert" }, { ...held, decision: "zurueckgewiesen" }].some((call) => waitsForDecision(call, null))).toBe(false);
    expect(shownDecision(held).decision).toBe("freigegeben"); const plain = { ...held, decision: "freigegeben" }; expect(shownDecision(plain)).toBe(plain);
    expect(agreementPercent(28, 30)).toBe(93); expect(agreementPercent(0, 0)).toBeNull();
    expect(CHOICE_LABEL).toEqual({ freigegeben: "Freigeben", pruefen: "Zur Prüfung", zurueckgewiesen: "Zurückweisen" }); expect(CHOICE_DONE.pruefen).toBe("zur Prüfung gelegt");
  });

  it("Datenbank: Schalter und „seit“ in den Einstellungen, Vorschlag der KI am Gespräch, Anhören je Gespräch und Person (Migration 0133)", () => {
    const sql = read("../drizzle/0133_einarbeitung.sql");
    expect(sql).toContain("ALTER TABLE `callQaConfigs` ADD `trainingMode` boolean DEFAULT false NOT NULL;"); expect(sql).toContain("ALTER TABLE `callQaConfigs` ADD `trainingSince` timestamp NULL;");
    expect(sql).toContain("ALTER TABLE `callRecords` ADD `aiDecision` enum('freigegeben','pruefen','zurueckgewiesen');");
    expect(sql).toContain("UPDATE `callRecords` SET `aiDecision` = `decision` WHERE `decidedBy` = 'automatisch'"); // bisherige automatische Entscheidungen sind der Vorschlag
    expect(sql).toContain("CREATE TABLE `callListens`"); expect(sql).toContain("CONSTRAINT `call_listens_call_user_unique` UNIQUE(`callId`,`userId`)");
    expect(read("../drizzle/meta/_journal.json")).toContain('"tag": "0133_einarbeitung"');
    const schema = read("../drizzle/schema.ts");
    expect(schema).toContain('trainingMode: boolean("trainingMode").default(false).notNull()'); expect(schema).toContain('aiDecision: mysqlEnum("aiDecision", ["freigegeben", "pruefen", "zurueckgewiesen"])');
    expect(schema).toContain('export const callListens = mysqlTable("callListens"'); expect(read("../client/src/demo/store.ts")).toContain('"callListens"');
  });

  it("Server: In der Einarbeitung wird nichts von selbst entschieden – weder bei der Bewertung noch bei geänderten Antworten oder der Nachprüfung; Freigeben erst nach dem Anhören", () => {
    const qa = read("./call-qa.ts");
    expect(qa).toContain('const aiDecision = decision; if (trainingCovers(config, call.campaign)) { const stage = await trainingLevelOf(db, call.tenantId, call.campaign); if (!(decision === "freigegeben" && greenGoesAlone(stage.level, stage.since, call.createdAt))) decision = "pruefen"; }'); // v451: nur in den Kampagnen der Einarbeitung (ohne Auswahl: alle) – v493: in Stufe 2 geht Grün (nach dem Umschalten angekommen) von selbst
    expect(qa).toContain("training ? { aiDecision: byQuestions.decision, nextStep: byQuestions.reason.slice(0, 320) }");
    expect(qa).toContain("die Nachprüfung ändert nur den Vorschlag der KI");
    // seit v413 immer (auch ohne Einarbeitung) und für alle drei Entscheidungen – Inhaber und Admins ausgenommen (Test v413)
    // v493: die Sperre fragt listenGate – in Stufe 1 (und ohne Einarbeitung) die ganze Aufnahme mit demselben Satz wie bisher, in Stufe 2 die roten und orangen Stellen
    expect(qa).toContain('if (call.recordingUrl && !options.mayDecideUnheard && !(await listenerSkips(db, tenantId, userId, call.campaign)) /* v466: Sonderrecht „darf vorspulen“ */) { const missing = await listenGate(db, tenantId, call, userId, "entscheiden"); if (missing) throw new Error(missing); }');
    expect(listenMissingText(FULL_LISTEN, "entscheiden")).toBe("Bitte das Gespräch erst anhören – die ganze Aufnahme (100 %). Danach kannst du entscheiden.");
    const routers = read("./routers.ts");
    expect(routers).toContain('return context?.membership.role === "inhaber" || context?.membership.role === "admin";'); // Inhaber und Admins dürfen ohne Anhören entscheiden
    expect(routers).toContain('const LISTEN_MUTATIONS = new Set(["reportCallListening", "markCallListened"]);'); // Anhören melden: jeder interne Zugang
    expect(routers).toMatch(/const OPERATOR_MUTATIONS = new Set\(\[[^\]]*"reviewCall", "reportCallListening", "markCallListened", "setCallQualificationAnswer"/); // Vertrieb und Support: anhören, Antworten korrigieren, entscheiden
    expect(routers).toMatch(/const INTERNAL_QUERIES = new Set\(\[[^\]]*"callTraining"/); // Käufer und Lieferanten sehen davon nichts
    // die Vorschau rechnet genauso
    const demo = read("../client/src/demo/" + "back" + "end.ts");
    expect(demo).toContain('const aiDecision = decision; if (trainingCovers(config, (row.campaign ?? null) as string | null)) { const stage = demoTrainingLevel((row.campaign ?? null) as string | null); if (!(decision === "freigegeben" && greenGoesAlone(stage.level, stage.since, row.createdAt as Date))) decision = "pruefen"; }'); // v451 – v493: Stufe 2 expect(demo).toContain('"leadops.callTraining"'); expect(demo).toContain('"leadops.reportCallListening"');
  });

  it("Oberfläche: Karte über der Liste, Anzeige unter dem Abspieler, gesperrte Knöpfe, Erfolgsmeldung – der Abspieler meldet nur, was wirklich lief", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain("<TrainingCard onOpen={(id) => go(\"liste\", id)} onDeviations="); // v444: mit dem Weg zu den KI-Abweichungen (nur Admins) expect(page).toContain("<CallDetail key={selected}"); // jedes Gespräch frisch – Anhören gilt je Gespräch
    expect(page).toContain("const locked = !agentView && Boolean(data.recordingUrl) && !data.mayDecideUnheard && !listen.heard;"); // seit v413 auch ohne Einarbeitung; v438: Agenten entscheiden ohnehin nicht
    expect(page).toContain('disabled={review.isPending || locked}'); expect(page).toContain("<MilestoneParty value={listen.party} onClose={listen.closeParty} />");
    expect(page).toContain("Einarbeitung: nur von Hand freigeben");
    const player = read("../client/src/components/CallPlayer.tsx");
    expect(player).toContain("if (!element.paused && !element.seeking) tellHeard(element.currentTime); else playedAt.current = null;");
    expect(player).toContain("playedAt.current = null; // gesprungen: zählt nicht als gehört");
    const css = read("../client/src/gespraeche.css");
    expect(css).toContain("@media(prefers-reduced-motion:reduce){.tr-confetti{display:none}}");
    const block = css.slice(css.indexOf("Version 410 – Einarbeitung"));
    for (const rule of block.split("}")) { if (/#(bc001d|fb2c36|e3172c)/i.test(rule)) expect(rule).toMatch(/html:not\(\.dark\)|@keyframes/); if (/#(9d95ff|b3abff|a79fff|6d61ff|c4bdff|8b7dff)/i.test(rule)) expect(rule).toMatch(/html\.dark/); } // Rot nur hell, Lila nur dunkel
  });

  it("Hilfe: Einarbeitung erklärt – ohne die Frage nach neuen Teammitgliedern zu kapern", () => {
    expect(HELP_TOPICS.filter((topic) => topic.id === "einarbeitung")).toHaveLength(1);
    const answer = helpAnswer("Wie schalte ich die Einarbeitung ein? Sie soll alle Gespräche anhören und selbst freigeben.");
    expect(answer).toContain("Einarbeitung (für neue Leute im Team)"); expect(answer).toContain("wenn die ganze Aufnahme gelaufen ist – 100 %"); // seit v413 (vorher 80 %) expect(answer).toContain("bei 10, 25, 50, 100, 200 … Gesprächen eine Erfolgsmeldung");
    expect(helpAnswer("Bekommt sie eine Erfolgsmeldung, wenn sie viele Gespräche abhört?")).toContain("Einarbeitung (für neue Leute im Team)");
    expect(helpAnswer("Wie lade ich einen neuen Mitarbeiter ins Team ein?")).not.toContain("Einarbeitung (für neue Leute im Team)");
  });
});
