import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS } from "../shared/help-knowledge";
import { MAX_REVENUE_DAYS, WEEK_TEXT, cleanWeekInput, revenuePeriodText } from "../shared/partner-week";

/**
 * Version 543 – Wochenstand: Zeitraum des Umsatzes bei WattFox, derselbe Wochenstand bei Aroundhome. Wünsche vom 22.12.: 15:12 „beim Meeting-Menü soll noch der
 * Zeitraum rein, für wann das gilt, und füg bei Aroundhome eine gleiche Notiz-Meeting-Funktion hinzu“ – 15:16 „ich meine, bei WattFox soll man einstellen können,
 * in welchem Zeitraum der Umsatz entstanden ist … bei Aroundhome … wie auf dem Screenshot für WattFox einfach so übernehmen“. Alle Zahlen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const today = "2026-12-22";
const base = { accountId: 1, meetingDate: today, revenue: 12400 };

describe("Version 543 – Wochenstand: Zeitraum des Umsatzes, auch bei Aroundhome", () => {
  it("Zeitraum in Worten: im selben Jahr ohne Jahr, über den Jahreswechsel mit Jahr, ein Tag mit Jahr; ohne Zeitraum nichts", () => {
    expect(revenuePeriodText("2026-12-01", "2026-12-20")).toBe("01.12.–20.12.");
    expect(revenuePeriodText("2026-12-28", "2027-01-03")).toBe("28.12.2026–03.01.2027");
    expect(revenuePeriodText("2026-12-20", "2026-12-20")).toBe("20.12.2026");
    expect(revenuePeriodText(null, null)).toBeNull(); expect(revenuePeriodText("2026-12-01", null)).toBeNull();
  });

  it("Prüfen: beide Tage oder keiner, Von vor Bis, höchstens ein Jahr; ohne Umsatz hat der Zeitraum keine Bedeutung", () => {
    expect(cleanWeekInput({ ...base, revenueFrom: "2026-12-01", revenueTo: "2026-12-20" }, today)).toMatchObject({ ok: true, value: { revenue: 12400, revenueFrom: "2026-12-01", revenueTo: "2026-12-20" } });
    expect(cleanWeekInput({ ...base, revenueFrom: "2026-12-01", revenueTo: "2027-01-31" }, today)).toMatchObject({ ok: true }); // darf über das Meeting hinaus gehen (z. B. der ganze Monat)
    expect(cleanWeekInput({ ...base }, today)).toMatchObject({ ok: true, value: { revenueFrom: null, revenueTo: null } });
    expect(cleanWeekInput({ ...base, revenueFrom: "2026-12-01" }, today)).toEqual({ ok: false, error: WEEK_TEXT.revenueBoth });
    expect(cleanWeekInput({ ...base, revenueFrom: "2026-12-20", revenueTo: "2026-12-01" }, today)).toEqual({ ok: false, error: WEEK_TEXT.revenueOrder });
    expect(cleanWeekInput({ ...base, revenueFrom: "2025-01-01", revenueTo: "2026-12-20" }, today)).toEqual({ ok: false, error: WEEK_TEXT.revenueLong });
    expect(MAX_REVENUE_DAYS).toBe(366);
    expect(cleanWeekInput({ accountId: 1, meetingDate: today, cplPv: 42, revenueFrom: "2026-12-01", revenueTo: "2026-12-20" }, today)).toMatchObject({ ok: true, value: { revenue: null, revenueFrom: null, revenueTo: null } });
  });

  it("Speicher (nur neue Spalten, nichts rückwirkend), Server, Karte (WattFox mit Zeitraum, Aroundhome ohne), Vorschau, Hilfe", () => {
    const migration = read("../drizzle/0157_umsatz_zeitraum.sql");
    expect(migration).toContain("ALTER TABLE `partnerWeekNotes` ADD `revenueFrom` varchar(10);"); expect(migration).toContain("ALTER TABLE `partnerWeekNotes` ADD `revenueTo` varchar(10);"); expect(migration).not.toMatch(/UPDATE `|INSERT INTO/);
    const journal = JSON.parse(read("../drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    expect(journal.entries.find((item) => item.idx === 157)).toMatchObject({ tag: "0157_umsatz_zeitraum", when: journal.entries.find((item) => item.idx === 156)!.when + 86_400_000 });
    expect(read("../drizzle/schema.ts")).toContain('revenueFrom: varchar("revenueFrom", { length: 10 }), revenueTo: varchar("revenueTo", { length: 10 })');
    expect(read("./partner-week.ts")).toContain("revenueFrom: value.revenueFrom, revenueTo: value.revenueTo");
    expect(read("./routers.ts")).toContain("revenueFrom: z.string().max(10).nullable().optional(), revenueTo: z.string().max(10).nullable().optional()");
    const card = read("../client/src/components/PartnerReport.tsx");
    expect(card).toContain('{(wattfox || account.provider === "aroundhome") && account.id > 0 && !account.virtual && <PartnerWeekly accountId={account.id} who={who} revenuePeriod={wattfox} />}');
    const view = read("../client/src/components/PartnerWeekly.tsx");
    expect(view).toContain('{revenuePeriod && <div className="pr-week-period-field" role="group" aria-label="Zeitraum des Umsatzes">');
    expect(view).toContain("`entstanden ${revenuePeriodText(latest.revenueFrom, latest.revenueTo)}`");
    const demo = read("../client/src/demo/partner-week.ts"); expect(demo).toContain("aroundhome: ["); expect(demo).toContain("const marker = `partnerWeekSample:${accountId}`;");
    const help = HELP_TOPICS.find((item) => item.id === "wochenstand-zeitraum-543")!; expect(help).toBeTruthy(); expect(help.keys.test("zeitraum vom umsatz bei wattfox")).toBe(true); expect(help.keys.test("aroundhome meeting notiz")).toBe(true);
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 543: Wochenstand"));
    expect(block.length).toBeGreaterThan(100); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});
