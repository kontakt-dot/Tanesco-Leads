import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPartnerReport, type ReportAccount, type ReportDelivery } from "../shared/partner-report";
import {
  MAX_CPL, WEEK_TEXT, cleanWeekInput, isoWeek, parseEuro, sortWeeks, weekBefore, weekDayLabel, weekMoney, weekRateText, weekStats, weekStatsText, weekWindow,
} from "../shared/partner-week";
import { reportFilter } from "./partner-report";

/**
 * Version 541 – Wochenstand aus dem Meeting mit WattFox. Wunsch vom 22.12., 09:21: „… bei Plattformen, bei WattFox brauche ich ein Tracking-Feld … wo ich selber
 * reinschreiben kann aus einem wöchentlichen Meeting … CPL … pro Lead für Photovoltaik oder Wärmepumpe … wie viel Umsatz … und halt die Dublettenquote …
 * die soll aber automatisch übernommen werden.“ Alle Zahlen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 541 – Wochenstand aus dem Meeting mit WattFox", () => {
  it("Die 7 Tage bis zum Meeting (der Tag des Meetings zählt mit), Kalenderwoche und Tag in Worten", () => {
    expect(weekWindow("2026-12-22")).toEqual({ from: "2026-12-16", to: "2026-12-22" });
    expect(weekWindow("2027-01-03")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
    expect(isoWeek("2026-12-22")).toBe(52); expect(isoWeek("2026-01-01")).toBe(1); expect(isoWeek("2027-01-01")).toBe(53); expect(isoWeek("2021-01-03")).toBe(53); expect(isoWeek("2025-12-29")).toBe(1);
    expect(weekDayLabel("2026-12-22")).toBe("Di, 22.12.2026"); expect(weekDayLabel("2026-12-27")).toBe("So, 27.12.2026");
  });

  it("Geld aus dem Eingabefeld: deutsches Komma, Tausenderpunkt, Euro-Zeichen – leer ist nichts, Unsinn ist keine Zahl", () => {
    expect(parseEuro("42,50")).toBe(42.5); expect(parseEuro("12,5")).toBe(12.5); expect(parseEuro("1.234,56")).toBe(1234.56); expect(parseEuro("12.400")).toBe(12400);
    expect(parseEuro("1.234")).toBe(1234); expect(parseEuro("12.50")).toBe(12.5); expect(parseEuro("1,234.56")).toBe(1234.56); expect(parseEuro("42 €")).toBe(42); expect(parseEuro(" 1 200 € ")).toBe(1200);
    expect(parseEuro("1.250.000")).toBe(1250000); expect(parseEuro(55)).toBe(55);
    expect(parseEuro("")).toBeNull(); expect(parseEuro("   ")).toBeNull(); expect(parseEuro(null)).toBeNull();
    expect(parseEuro("abc")).toBeNaN(); expect(parseEuro("12,5,3")).toBeNaN(); expect(parseEuro("1.2.3")).toBeNaN();
  });

  it("Prüfen: Tag nicht in der Zukunft, mindestens ein Wert, keine negativen oder riesigen Zahlen; Notiz ohne doppelte Leerzeichen", () => {
    const today = "2026-12-22";
    expect(cleanWeekInput({ accountId: 1, meetingDate: "2026-12-22", cplPv: 42.5, cplWp: null, revenue: 12400, note: "  Mehr   WP-Leads  " }, today)).toEqual({ ok: true, value: { meetingDate: "2026-12-22", cplPv: 42.5, cplWp: null, revenue: 12400, note: "Mehr WP-Leads", revenueFrom: null, revenueTo: null } }); // v543: Zeitraum des Umsatzes (hier keiner)
    expect(cleanWeekInput({ accountId: 1, meetingDate: "2026-12-23", cplPv: 1 }, today)).toEqual({ ok: false, error: WEEK_TEXT.future });
    expect(cleanWeekInput({ accountId: 1, meetingDate: "22.12.2026", cplPv: 1 }, today)).toEqual({ ok: false, error: WEEK_TEXT.badDay });
    expect(cleanWeekInput({ accountId: 1, meetingDate: "2019-12-31", cplPv: 1 }, today)).toEqual({ ok: false, error: WEEK_TEXT.tooOld });
    expect(cleanWeekInput({ accountId: 1, meetingDate: today, note: "nur eine Notiz" }, today)).toEqual({ ok: false, error: WEEK_TEXT.needValue });
    expect(cleanWeekInput({ accountId: 1, meetingDate: today, cplPv: -5 }, today)).toEqual({ ok: false, error: WEEK_TEXT.badNumber("CPL Photovoltaik") });
    expect(cleanWeekInput({ accountId: 1, meetingDate: today, cplWp: MAX_CPL + 1 }, today)).toEqual({ ok: false, error: WEEK_TEXT.tooBig("CPL Wärmepumpe") });
    expect(cleanWeekInput({ accountId: 1, meetingDate: today, revenue: 0 }, today)).toMatchObject({ ok: true, value: { revenue: 0, note: null } }); // 0 € ist ein Wert
  });

  it("Dublettenquote: Dubletten von den gesendeten Leads – ohne gesendete ein Gedankenstrich; Texte für Karte und Formular", () => {
    const window = weekWindow("2026-12-22");
    expect(weekStats(window, { delivered: 250, duplicates: 30 })).toEqual({ from: "2026-12-16", to: "2026-12-22", delivered: 250, duplicates: 30, rate: 0.12 });
    expect(weekStats(window, null)).toEqual({ from: "2026-12-16", to: "2026-12-22", delivered: 0, duplicates: 0, rate: null });
    expect(weekStats(window, { delivered: 3, duplicates: 9 }).duplicates).toBe(3); // nie mehr Dubletten als gesendet
    expect(weekRateText(weekStats(window, { delivered: 250, duplicates: 30 }))).toBe("12,0 %"); expect(weekRateText(weekStats(window, null))).toBe("—");
    expect(weekStatsText(weekStats(window, { delivered: 1250, duplicates: 30 }), "WattFox")).toBe("30 von 1.250 gesendeten Leads in den 7 Tagen bis zum Meeting");
    expect(weekStatsText(weekStats(window, null), "WattFox")).toBe("In den 7 Tagen bis zum Meeting ging kein Lead an WattFox.");
    expect(weekMoney(12400)).toBe("12.400,00 €"); expect(weekMoney(null)).toBe("—");
    expect(weekBefore(42.5, 40)).toBe("vorher 40,00 €"); expect(weekBefore(40, 40)).toBe("wie beim letzten Meeting"); expect(weekBefore(40, null)).toBeNull(); expect(weekBefore(null, 40)).toBe("vorher 40,00 €");
    expect(sortWeeks([{ id: 1, meetingDate: "2026-12-08" }, { id: 3, meetingDate: "2026-12-22" }, { id: 2, meetingDate: "2026-12-15" }]).map((row) => row.id)).toEqual([3, 2, 1]);
  });

  it("Gezählt wie die Karte: nur die 7 Tage bis zum Meeting, nur WattFox – Dubletten sind Absagen „hatte WattFox schon“", () => {
    const accounts: ReportAccount[] = [{ id: 7, provider: "wattfox", label: null, buyerName: "Beispiel Solar", mode: "push", hasAccess: true, lastSyncAt: null, lastSyncNote: null }, { id: 8, provider: "aroundhome", label: null, buyerName: "Beispiel GmbH", mode: "pull", hasAccess: true, lastSyncAt: null, lastSyncNote: null }];
    const at = (day: string) => new Date(`${day}T10:00:00Z`);
    const deliveries: ReportDelivery[] = [
      { accountId: 7, leadId: 1, buyerName: "Beispiel Solar", categoryId: 1, deliveredAt: at("2026-12-22"), result: "rejected", duplicate: true },
      { accountId: 7, leadId: 2, buyerName: "Beispiel Solar", categoryId: 1, deliveredAt: at("2026-12-16"), result: "accepted" },
      { accountId: 7, leadId: 3, buyerName: "Beispiel Solar", categoryId: 2, deliveredAt: at("2026-12-18"), result: "rejected", duplicate: false },
      { accountId: 7, leadId: 4, buyerName: "Beispiel Solar", categoryId: 1, deliveredAt: at("2026-12-15"), result: "rejected", duplicate: true }, // einen Tag zu früh
      { accountId: 8, leadId: 5, buyerName: "Beispiel GmbH", categoryId: 1, deliveredAt: at("2026-12-20"), result: "rejected", duplicate: true }, // andere Plattform
    ];
    const window = weekWindow("2026-12-22"); const range = reportFilter({ from: window.from, to: window.to }, new Date("2026-12-22T12:00:00Z"));
    const card = buildPartnerReport({ accounts, deliveries, transactions: [], filter: range.filter, today: range.today }).find((item) => item.account.id === 7)!;
    const stats = weekStats(window, { delivered: card.counts.delivered, duplicates: card.counts.duplicates ?? 0 });
    expect(stats).toMatchObject({ delivered: 3, duplicates: 1 }); expect(weekRateText(stats)).toBe("33,3 %");
    expect(read("./partner-week.ts")).toContain("buildPartnerReport({ accounts, deliveries, transactions, filter: range.filter, today: range.today })");
  });

  it("Speicher, Rechte und Anzeige: neue Tabelle (nichts rückwirkend), nur intern, eintragen nur Inhaber und Admins, nur auf der Karte von WattFox, Vorschau und Hilfe", () => {
    const migration = read("../drizzle/0156_wattfox_wochenstand.sql");
    expect(migration).toContain("CREATE TABLE `partnerWeekNotes`"); expect(migration).toContain("UNIQUE(`tenantId`,`accountId`,`meetingDate`)"); expect(migration).not.toMatch(/UPDATE `|INSERT INTO|ALTER TABLE/);
    const journal = JSON.parse(read("../drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const entry = journal.entries.find((item) => item.idx === 156)!; expect(entry.tag).toBe("0156_wattfox_wochenstand"); expect(entry.when).toBe(journal.entries.find((item) => item.idx === 155)!.when + 86_400_000);
    expect(read("../drizzle/schema.ts")).toMatch(/export const partnerWeekNotes = mysqlTable\("partnerWeekNotes"/);
    const routers = read("./routers.ts");
    for (const name of ["partnerWeeks", "partnerWeekPreview", "savePartnerWeek", "deletePartnerWeek"]) expect(routers).toContain(`    ${name}: leadopsProcedure`);
    expect(routers).toMatch(/const ADMIN_ONLY_MUTATIONS = new Set\(\[[^\]]*"savePartnerWeek", "deletePartnerWeek"/);
    expect((routers.match(/Der Wochenstand ist nur intern sichtbar\./g) ?? []).length).toBe(4);
    const server = read("./partner-week.ts"); expect(server).toContain('row.provider === "hlrlookup" || row.provider === "api"'); expect(server).toContain("throw new Error(WEEK_TEXT.sameDayEdit)");
    const card = read("../client/src/components/PartnerReport.tsx"); expect(card).toContain('{(wattfox || account.provider === "aroundhome") && account.id > 0 && !account.virtual && <PartnerWeekly accountId={account.id} who={who} revenuePeriod={wattfox} />}'); // v543: auch Aroundhome
    const view = read("../client/src/components/PartnerWeekly.tsx"); expect(view).toContain('label="Dublettenquote" auto'); expect(view).toContain("canEdit &&");
    expect(read("../client/src/demo/store.ts")).toContain('"partnerWeekNotes"'); expect(read("../client/src/demo/partner-week.ts")).toContain('"leadops.savePartnerWeek"');
    expect(read("../shared/help-knowledge.ts")).toContain('id: "wattfox-wochenstand-541"');
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 541: Wochenstand"));
    expect(block.length).toBeGreaterThan(100); expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b/); // nur Farben des Designs (hell und dunkel)
  });
});
