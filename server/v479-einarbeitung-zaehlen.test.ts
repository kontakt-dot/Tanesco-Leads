import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { berlinDayOf, isTeamPeriod, nextTrainingSince, TEAM_PERIOD_TITLE, TEAM_PERIODS, teamPeriodRange, trainingStartOfDay } from "../shared/call-training";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * Version 479 – Wunsch vom 10.12.: „Ich hab einmal den Einarbeitungsmodus ein- und ausgeschaltet – jetzt fängt er wieder an, von vorne zu zählen,
 * welcher Agent wie viel abgehört hat. Kann man das rückgängig machen, sodass ich wirklich alles sehe, was abgehört wurde – seit dieser Woche?“
 * Verloren war nichts (wer wann angehört und entschieden hat, ist gespeichert). Seitdem: Zeitraum über der Team-Tabelle, Beginn selbst einstellen,
 * und Aus- und wieder Einschalten setzt den Beginn nicht mehr zurück.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
// Donnerstag, 10.12.2026, 13:30 Uhr deutscher Zeit (Winterzeit: UTC+1)
const NOW = new Date("2026-12-10T12:30:00Z");

describe("v479: Zeitraum der Team-Tabelle", () => {
  it("Heute, Gestern, Diese Woche, Dieser Monat – in deutscher Zeit; „Seit Beginn“ = Beginn der Einarbeitung", () => {
    expect(TEAM_PERIODS.map(([, label]) => label)).toEqual(["Heute", "Gestern", "Diese Woche", "Dieser Monat", "Seit Beginn"]);
    const since = new Date("2026-12-10T11:04:00Z");
    expect(teamPeriodRange("heute", since, NOW)).toEqual({ from: new Date("2026-12-09T23:00:00Z"), to: null });
    expect(teamPeriodRange("gestern", since, NOW)).toEqual({ from: new Date("2026-12-08T23:00:00Z"), to: new Date("2026-12-09T23:00:00Z") });
    expect(teamPeriodRange("woche", since, NOW)).toEqual({ from: new Date("2026-12-06T23:00:00Z"), to: null }); // Montag, 07.12., 0 Uhr
    expect(teamPeriodRange("monat", since, NOW)).toEqual({ from: new Date("2026-11-30T23:00:00Z"), to: null });
    expect(teamPeriodRange("beginn", since, NOW)).toEqual({ from: since, to: null }); expect(teamPeriodRange(null, since, NOW)).toEqual({ from: since, to: null });
    expect(isTeamPeriod("woche")).toBe(true); expect(isTeamPeriod("7")).toBe(false); expect(isTeamPeriod(null)).toBe(false);
    expect(TEAM_PERIOD_TITLE.woche).toBe("Team diese Woche"); expect(TEAM_PERIOD_TITLE.beginn).toBe("Team seit Beginn der Einarbeitung");
  });
  it("die Karte zählt das Team im gewählten Zeitraum – die eigenen Zahlen oben bleiben „seit Beginn“; die Tabelle steht immer da", () => {
    const server = read("./call-training.ts");
    expect(server).toContain("const team = teamPeriod === \"beginn\" ? sinceTeam : await teamOf(teamRange.from, teamRange.to);"); expect(server).toContain("const mine = sinceTeam.find((row) => row.me);");
    expect(server).toContain("...(to ? [lt(callListens.heardAt, to)] : [])"); expect(server).toContain("...(to ? [lt(callRecords.reviewedAt, to)] : [])");
    expect(read("./routers.ts")).toContain("/* v479: Zeitraum der Team-Tabelle */ teamPeriod: z.enum(TEAM_PERIOD_KEYS).nullable().optional()");
    const card = read("../client/src/components/CallTraining.tsx");
    expect(card).toContain('<div className="tr-team-periods" role="group" aria-label="Zeitraum der Team-Tabelle">'); expect(card).toContain('const TEAM_PERIOD_KEY = "tanesco.einarbeitung.team-zeitraum";');
    expect(card).not.toContain("{data.team.length > 0 && <div className=\"tr-team\">"); // sonst ließe sich der Zeitraum bei leerer Tabelle nicht mehr wechseln
    const demo = read("../client/src/demo/" + "back" + "end.ts"); expect(demo).toContain("input?.teamPeriod ?? null"); expect(demo).toContain("teamPeriodRange(period,");
  });
});

describe("v479: Beginn der Einarbeitung", () => {
  it("ein Tag gilt ab 0 Uhr deutscher Zeit – nicht in der Zukunft, höchstens ein Jahr zurück", () => {
    expect(trainingStartOfDay("2026-12-07", NOW)).toEqual({ at: new Date("2026-12-06T23:00:00Z") });
    expect(trainingStartOfDay("2026-07-01", NOW)).toEqual({ at: new Date("2026-06-30T22:00:00Z") }); // Sommerzeit
    expect(trainingStartOfDay("2026-12-11", NOW)).toEqual({ error: "Der Beginn der Einarbeitung kann nicht in der Zukunft liegen." });
    expect(trainingStartOfDay("2025-12-01", NOW)).toEqual({ error: "Der Beginn der Einarbeitung kann höchstens ein Jahr zurückliegen." });
    expect(trainingStartOfDay("07.12.2026", NOW)).toEqual({ error: "Bitte einen Tag für den Beginn der Einarbeitung wählen." });
    expect(berlinDayOf(new Date("2026-12-09T23:30:00Z"))).toBe("2026-12-10");
  });
  it("Aus- und wieder Einschalten behält den Beginn; ein anderer Tag oder „Ab jetzt neu beginnen“ setzt ihn neu", () => {
    const stored = new Date("2026-12-07T08:15:00Z");
    expect(nextTrainingSince({ trainingMode: false }, stored, NOW)).toEqual(stored); // aus: bleibt gespeichert (bis v478: gelöscht)
    expect(nextTrainingSince({ trainingMode: true }, stored, NOW)).toEqual(stored); // wieder an: zählt weiter (bis v478: ab jetzt)
    expect(nextTrainingSince({ trainingMode: true, startDay: "2026-12-07" }, stored, NOW)).toEqual(stored); // derselbe Tag ändert nichts
    expect(nextTrainingSince({ trainingMode: true, startDay: "2026-12-01" }, stored, NOW)).toEqual(new Date("2026-11-30T23:00:00Z"));
    expect(nextTrainingSince({ trainingMode: true, startDay: "", restart: true }, stored, NOW)).toEqual(NOW);
    expect(nextTrainingSince({ trainingMode: true }, null, NOW)).toEqual(NOW); expect(nextTrainingSince({ trainingMode: false }, null, NOW)).toBeNull();
    expect(() => nextTrainingSince({ trainingMode: true, startDay: "2026-12-24" }, stored, NOW)).toThrow("Der Beginn der Einarbeitung kann nicht in der Zukunft liegen.");
  });
  it("Server und Vorschau rechnen gleich; der Beginn bleibt auf die Sekunde abgerundet (v411)", () => {
    const save = read("./call-qa.ts");
    expect(save).toContain("trainingSince: nextTrainingSince({ trainingMode: input.trainingMode, startDay: input.trainingStartDay, restart: input.trainingRestart }, config.trainingSince, /* v411: auf die Sekunde abgerundet");
    expect(save).toContain("new Date(Math.floor(Date.now() / 1000) * 1000)"); expect(save).not.toContain("config.trainingMode && config.trainingSince ? config.trainingSince");
    expect(read("./routers.ts")).toContain("trainingStartDay: z.string().regex(/^(\\d{4}-\\d{2}-\\d{2})?$/).nullable().optional(), trainingRestart: z.boolean().optional()");
    const demo = read("../client/src/demo/" + "back" + "end.ts"); expect(demo).toContain("nextSince = nextTrainingSince({ trainingMode: input.trainingMode, startDay: trainingStartDay, restart: trainingRestart }");
    expect(demo).toContain("update(store, \"callQaConfigs\", (row) => row.id === config.id, { ...fields, ...training,"); // die neuen Felder landen nicht in der Einstellung
    const settings = read("../client/src/components/CallQaWorkspace.tsx");
    expect(settings).toContain("{form.trainingMode && <TrainingStart savedSince={data.trainingSince ?? null}"); expect(settings).toContain('"trainingStartDay", "trainingRestart"');
    expect(settings).toContain("trainingStartDay: data.trainingSince ? berlinDayOf(data.trainingSince) : \"\", trainingRestart: false");
  });
  it("Farben nur aus dem Design (hell rot, dunkel lila über die Variablen)", () => {
    const css = read("../client/src/gespraeche.css").split("\n").filter((line) => /tr-team-periods|tr-team-head|tr-team-empty|gs-training-start|gs-start-/.test(line));
    expect(css.length).toBeGreaterThanOrEqual(10);
    for (const line of css) expect(line, line).not.toMatch(/#(bc001d|a39bff|9d95ff|b3abff)|rgba\((188|163|157),/i);
  });
});

describe("v479: Hilfe", () => {
  it("erklärt Zeitraum, Beginn und Aus- und Einschalten", () => {
    for (const question of ["Ich habe die Einarbeitung ein- und ausgeschaltet, jetzt zählt er von vorne", "Wer hat wie viel abgehört seit dieser Woche?", "Wie stelle ich den Beginn der Einarbeitung zurück?"]) expect(helpAnswer(question), question).toContain("Einarbeitung zählen (seit Version 479");
    expect(helpAnswer("Wie schalte ich die Einarbeitung ein?")).toContain("Einarbeitung (für neue Leute im Team)");
    expect(HELP_TOPICS.at(-2)!.id).toBe("einstellungen");
  });
});
