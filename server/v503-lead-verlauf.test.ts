import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { autoSeriesUnit, computeDeliverySeries, computeHourlyDeliverySeries, seriesKeys } from "./statistics";
import { berlinDayKey, berlinHour, berlinStartOf, shiftDayKey, weekdayOfDayKey } from "../shared/berlin-time";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * Version 503 – Wunsch vom 13.12., 22:17: „Ich will beim Stundenverlauf außerdem noch ein Update haben … dass man quasi die Stunden der einzelnen Tage sieht,
 * wie jetzt gerade. Aber ich will auch, dass man die gesamte Woche sehen kann, den gesamten Monat, das gesamte Jahr, dass man filtern kann und dann
 * entsprechend die Graphen sieht.“ – 22:21: „Und benenne den Stundenverlauf auch sinnvoll um.“ → „Lead-Verlauf“. Alle Werte sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const event = (iso: string, result = "angenommen", extra: Record<string, unknown> = {}) => ({ occurredAt: new Date(iso), result, categoryId: 1, categoryName: "Photovoltaik", buyerName: "Firma Nord", ...extra });

describe("v503 – deutsche Tage im Kalender", () => {
  it("Mitternacht in deutscher Zeit – Winter (UTC+1), Sommer (UTC+2) und an den Tagen der Zeitumstellung", () => {
    expect(berlinStartOf("2026-12-13").toISOString()).toBe("2026-12-12T23:00:00.000Z");
    expect(berlinStartOf("2026-07-01").toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(berlinStartOf("2026-03-29").toISOString()).toBe("2026-03-28T23:00:00.000Z"); // Umstellung erst um 2 Uhr – Mitternacht ist noch Winterzeit
    expect(berlinStartOf("2026-10-25").toISOString()).toBe("2026-10-24T22:00:00.000Z"); // Rückstellung erst um 3 Uhr – Mitternacht ist noch Sommerzeit
    for (const day of ["2026-01-01", "2026-03-30", "2026-10-26", "2026-12-31"]) { const start = berlinStartOf(day); expect(berlinDayKey(start)).toBe(day); expect(berlinHour(start)).toBe(0); expect(berlinDayKey(new Date(start.getTime() - 1))).toBe(shiftDayKey(day, -1)); }
  });
  it("Tage zählen und Wochentage – über Monats- und Jahresgrenzen", () => {
    expect(shiftDayKey("2026-12-31", 1)).toBe("2027-01-01"); expect(shiftDayKey("2026-03-01", -1)).toBe("2026-02-28"); expect(shiftDayKey("2028-02-28", 1)).toBe("2028-02-29");
    expect(weekdayOfDayKey("2026-12-14")).toBe(0); // Montag
    expect(weekdayOfDayKey("2026-12-13")).toBe(6); // Sonntag
  });
});

describe("v503 – Lead-Verlauf: je Stunde, Tag oder Monat", () => {
  it("Schlüssel: 24 Stunden, jeder Tag, jeder Monat des Zeitraums – auch ohne Leads", () => {
    expect(seriesKeys(berlinStartOf("2026-12-07"), new Date(berlinStartOf("2026-12-14").getTime() - 1), "hour")).toHaveLength(24);
    expect(seriesKeys(berlinStartOf("2026-12-07"), new Date(berlinStartOf("2026-12-14").getTime() - 1), "day")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
    expect(seriesKeys(berlinStartOf("2026-02-01"), new Date(berlinStartOf("2026-03-01").getTime() - 1), "day")).toHaveLength(28);
    expect(seriesKeys(berlinStartOf("2026-01-01"), new Date(berlinStartOf("2027-01-01").getTime() - 1), "month")).toEqual(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
  });

  it("Woche: je Tag in deutscher Zeit – ein Lead um 0:30 Uhr am Dienstag zählt am Dienstag, nicht am Montag (UTC)", () => {
    const from = berlinStartOf("2026-12-07"); const until = new Date(berlinStartOf("2026-12-14").getTime() - 1);
    const events = [event("2026-12-07T09:00:00Z"), event("2026-12-07T23:30:00Z"), event("2026-12-09T10:00:00Z", "abgelehnt", { leadId: 7 }), event("2026-12-13T22:59:00Z"), event("2026-12-13T23:00:00Z"), event("2026-12-06T22:59:00Z")];
    const week = computeDeliverySeries(events, from, until, "day");
    expect(week.map((bucket) => [bucket.key, bucket.delivered, bucket.rejected])).toEqual([["2026-12-07", 1, 0], ["2026-12-08", 1, 0], ["2026-12-09", 0, 1], ["2026-12-10", 0, 0], ["2026-12-11", 0, 0], ["2026-12-12", 0, 0], ["2026-12-13", 1, 0]]);
    expect(week[0].breakdown).toEqual([{ category: "Photovoltaik", buyer: "Firma Nord", count: 1, result: "geliefert" }]);
  });

  it("gezählt wie der Stundenverlauf: dieselben Summen, Dubletten getrennt, eine frühere Absage desselben Leads zählt nicht", () => {
    const from = berlinStartOf("2026-12-10"); const until = new Date(berlinStartOf("2026-12-11").getTime() - 1);
    const events = [event("2026-12-10T08:15:00Z"), event("2026-12-10T08:45:00Z", "reklamiert"), event("2026-12-10T09:00:00Z", "abgelehnt", { leadId: 3, skipReason: "Dublette bei Firma Nord" }), event("2026-12-10T10:00:00Z", "abgelehnt", { leadId: 4 }), event("2026-12-10T11:00:00Z", "abgelehnt", { leadId: 4 }), event("2026-12-10T12:00:00Z", "uebersprungen")];
    const hours = computeDeliverySeries(events, from, until, "hour"); const old = computeHourlyDeliverySeries(events, from, undefined, until);
    expect(hours.map((bucket) => [bucket.delivered, bucket.rejected, bucket.duplicates])).toEqual(old.map((bucket) => [bucket.delivered, bucket.rejected, bucket.duplicates]));
    expect(hours[9]).toMatchObject({ key: "09", delivered: 2, claimed: 1 }); // 8:15 und 8:45 UTC = 9 Uhr in Berlin
    const day = computeDeliverySeries(events, from, until, "day")[0];
    expect(day).toMatchObject({ key: "2026-12-10", delivered: 2, rejected: 2, duplicates: 1 }); // Lead 4: nur die letzte Absage
    const month = computeDeliverySeries(events, berlinStartOf("2026-01-01"), new Date(berlinStartOf("2027-01-01").getTime() - 1), "month");
    expect(month.find((bucket) => bucket.key === "2026-12")).toMatchObject({ delivered: 2, rejected: 2, duplicates: 1 });
    expect(computeDeliverySeries(events, from, until, "day", 2)[0]).toMatchObject({ delivered: 0, rejected: 0 }); // andere Kategorie
  });

  it("„Gesamt“ (ab 1970): die Monate beginnen beim ersten Lead – bei sehr langen Zeiträumen höchstens 120 Monate bzw. 400 Tage, die neuesten", () => {
    const now = new Date("2026-12-13T12:00:00Z");
    const all = computeDeliverySeries([event("2026-10-05T10:00:00Z"), event("2026-12-01T10:00:00Z")], new Date(0), now, "month");
    expect(all.map((bucket) => [bucket.key, bucket.delivered])).toEqual([["2026-10", 1], ["2026-11", 0], ["2026-12", 1]]);
    const empty = computeDeliverySeries([], new Date(0), now, "month"); expect(empty.length).toBeLessThanOrEqual(120); expect(empty.at(-1)?.key).toBe("2026-12");
    const days = computeDeliverySeries([event("2020-01-01T10:00:00Z"), event("2026-12-12T10:00:00Z")], new Date(0), now, "day");
    expect(days.length).toBeLessThanOrEqual(400); expect(days.at(-1)).toMatchObject({ key: "2026-12-13" }); expect(days.at(-2)).toMatchObject({ key: "2026-12-12", delivered: 1 });
  });
});

describe("v503 – der kleine Graph in „Ausgelieferte Leads“: Einheit passend zum Zeitraum", () => {
  it("ein Tag je Stunde, bis 62 Tage je Tag, länger je Monat – bei „Gesamt“ gemessen ab dem ersten Lead", () => {
    const now = new Date("2026-12-13T12:00:00Z"); const day = 86_400_000; const recent = [event("2026-12-01T10:00:00Z"), event("2026-12-12T10:00:00Z")];
    expect(autoSeriesUnit(recent, berlinStartOf("2026-12-13"), now)).toBe("hour");
    expect(autoSeriesUnit(recent, new Date(now.getTime() - 7 * day), now)).toBe("day");
    expect(autoSeriesUnit([event("2026-09-20T10:00:00Z"), ...recent], new Date(now.getTime() - 90 * day), now)).toBe("month");
    expect(autoSeriesUnit(recent, new Date(now.getTime() - 90 * day), now)).toBe("day"); // langer Zeitraum, aber Leads nur in den letzten zwei Wochen
    expect(autoSeriesUnit(recent, new Date(0), now)).toBe("day"); // „Gesamt“, aber alle Leads aus den letzten zwei Wochen
    expect(autoSeriesUnit([event("2026-05-01T10:00:00Z"), ...recent], new Date(0), now)).toBe("month");
    const auto = computeDeliverySeries(recent, new Date(0), now, "auto");
    expect(auto[0].key).toBe("2026-12-01"); expect(auto.at(-1)?.key).toBe("2026-12-13"); expect(auto.reduce((sum, bucket) => sum + bucket.delivered, 0)).toBe(2);
  });
});

describe("v503 – Dashboard: „Lead-Verlauf“ mit Tag, Woche, Monat und Jahr", () => {
  const dashboard = read("../client/src/components/LiveDashboard.tsx"); const timeline = read("../client/src/components/LeadTimeline.tsx"); const css = read("../client/src/bausteine.css"); const routers = read("./routers.ts");

  it("eigener Baustein mit eigener Abfrage – der Server zählt je Stunde, Tag oder Monat", () => {
    expect(routers).toContain('deliverySeries: leadopsProcedure.input(z.object({ from: z.coerce.date(), until: z.coerce.date(), /** „auto“: der kleine Graph – Einheit passend zur Spanne */ unit: z.enum(["hour", "day", "month", "auto"]),');
    expect(dashboard).toContain('import LeadTimeline from "@/components/LeadTimeline";'); expect(dashboard).toContain("<LeadTimeline rangeFrom={range.from} rangeUntil={range.until} period={period} valid={range.valid}");
    expect(timeline).toContain('const VIEW_OF_PERIOD: Record<string, TimelineView> = { today: "tag", yesterday: "tag", day: "tag", week: "woche", last_week: "woche", month: "monat", last_month: "monat" };'); // „Diese Woche“ am Montagmorgen ist trotzdem die Woche
    expect(dashboard).not.toContain("trpc.leadops.hourlyDeliverySeries.useQuery"); expect(dashboard).not.toContain("Stündliche Auslieferungsereignisse");
    expect(timeline).toContain("<h2>Lead-Verlauf</h2>"); expect(timeline).not.toContain("<h2>Stundenverlauf</h2>");
    expect(timeline).toContain('export const TIMELINE_VIEWS: Array<[TimelineView, string]> = [["tag", "Tag"], ["woche", "Woche"], ["monat", "Monat"], ["jahr", "Jahr"]];');
    expect(timeline).toContain('const UNIT: Record<TimelineView, Unit> = { tag: "hour", woche: "day", monat: "day", jahr: "month" };');
    expect(timeline).toContain("<LineGraph className=\"hourly-graph mt-5\""); // Punkte und Linie wie bisher – keine Balken
  });

  it("der kleine Graph in „Ausgelieferte Leads“ folgt dem Zeitraum oben (bis v502 immer 0–23 Uhr)", () => {
    expect(dashboard).toContain('trpc.leadops.deliverySeries.useQuery({ from: range.from, until: range.until, unit: SPARK_UNIT[period] ?? "auto",'); // sonst wählt der Server (Spanne ab dem ersten Lead)
    expect(dashboard).toContain('const SPARK_UNIT: Partial<Record<DashboardPeriod, "hour" | "day">> = { today: "hour", yesterday: "hour", day: "hour", week: "day", last_week: "day", last_two_weeks: "day", month: "day", last_month: "day" };');
    expect(dashboard).toContain('const sparkUnit = (spark.data?.[0]?.key.length ?? 2) === 2 ? "hour" : spark.data![0].key.length === 10 ? "day" : "month";');
    expect(dashboard).toContain('<TrendSpark values={hours} labels={sparkLabels} title={sparkTitle} average={sparkAverage} className="db-spark" />'); // v570: mit Durchschnitt, Zahl am stärksten Punkt und Zeitpunkten
  });

  it("Gestaltung: Wahl als Pille, Pfeile, „Heute“ – Farben über die Bausteine, Rot nur im hellen Design", () => {
    for (const rule of [".ltl-bar{", ".ltl-views{", ".ltl-views button.is-on{background:var(--lt-accent-strong)", ".ltl-nav button:disabled{", ".ltl-nav .ltl-today{"]) expect(css, rule).toContain(rule);
    const start = css.indexOf("/* v503: Lead-Verlauf"); const block = css.slice(start, css.indexOf("/* v476: Summe unter dem Stundenverlauf", start));
    for (const line of block.split("\n").filter((row) => /#(bc001d|fb2c36)|188,0,29/i.test(row))) expect(line.startsWith("html:not(.dark)"), line).toBe(true);
    expect(block).not.toMatch(/#a39bff|#7a70f5|#8278ff/); // Lila kommt aus den Bausteinen (dunkles Design)
  });

  it("Hilfe kennt den neuen Namen und die vier Ansichten", () => {
    expect(HELP_TOPICS.some((topic) => topic.id === "lead-verlauf-503")).toBe(true);
    const answer = helpAnswer("Kann ich den Lead-Verlauf auch für eine Woche oder ein Jahr sehen?");
    expect(answer).toContain("Seit Version 503 heißt der Stundenverlauf im Dashboard „Lead-Verlauf“"); expect(answer).toContain("„Woche“ = je Tag von Montag bis Sonntag");
    expect(helpAnswer("Wie lese ich das Dashboard?")).toContain("→ Auslieferungsverteilung → Lead-Verlauf (bis Version 502 „Stundenverlauf“) → Karte „Wo fließen die Leads?“ → Lead-Puls");
  });
});
