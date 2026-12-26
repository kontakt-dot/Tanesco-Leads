import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import {
  KOMBI_PLAN_DEFAULT, kombiCounts, kombiDueAt, kombiFirstSlot, kombiMarkOf, kombiNextSlot, kombiOfAt, kombiPlanCopyNote, kombiPlanReleaseNote, kombiPlanText, kombiPlanToday,
  kombiSameDay, kombiStatusNote, readKombiPlan, readKombiSettings, type KombiMark,
} from "../shared/kombi-leads";
import { quotaWaitSince } from "../shared/quota-gate";

/**
 * Version 552 – Verteilung der Kombi-Leads nach Wochentagen. Plan vom 22.12., 19:58 (Dienstag 40, Mittwoch 40, Donnerstag der Rest; zählt auf das
 * Wärmepumpen-Kontingent von Aroundhome), gebaut am 23.12., 19:40: „ja bau die Verteilung aber noch nicht starten“ → eingebaut, aber aus.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const iso = (value: Date) => value.toISOString();
const mark = (extra: Partial<KombiMark> = {}): KombiMark => ({ of: 7, ofPublicId: "PV7", ofCategory: "Photovoltaik", why: "Kombi Lead: ja", createdAt: "2026-12-23T10:00:00.000Z", releaseAt: "2026-12-30T10:00:00.000Z", waitDays: 7, releasedAt: null, stoppedAt: null, stopReason: null, ofAt: "2026-12-23T10:00:00.000Z", plannedAt: null, ...extra });
const PLAN = { ...KOMBI_PLAN_DEFAULT, enabled: true };

describe("Version 552 – Kombi-Leads nach Wochentagen verteilen", () => {
  it("Standard: aus (noch nicht starten), Dienstag 40, Mittwoch 40, Donnerstag der Rest; ältere Einstellungen ohne Plan: aus", () => {
    expect(KOMBI_PLAN_DEFAULT).toEqual({ enabled: false, days: [{ weekday: 2, amount: 40 }, { weekday: 3, amount: 40 }, { weekday: 4, amount: null }] });
    expect(readKombiSettings({ enabled: true, categoryId: 9, waitDays: 7, since: "2026-12-22T09:00:00Z" }).plan).toEqual(KOMBI_PLAN_DEFAULT);
    expect(readKombiSettings(null).plan.enabled).toBe(false);
    expect(kombiPlanText(KOMBI_PLAN_DEFAULT)).toBe("Dienstag 40, Mittwoch 40, Donnerstag der Rest");
  });

  it("Plan lesen: jeder Tag einmal, sortiert, Menge ab 1 (leer = der Rest), an nur ausdrücklich", () => {
    expect(readKombiPlan({ enabled: true, days: [{ weekday: 4, amount: null }, { weekday: 2, amount: "25" }, { weekday: 2, amount: 9 }, { weekday: 9, amount: 1 }, { weekday: 3, amount: 0 }, { weekday: 5, amount: 250000 }] }))
      .toEqual({ enabled: true, days: [{ weekday: 2, amount: 25 }, { weekday: 4, amount: null }, { weekday: 5, amount: 100000 }] });
    expect(readKombiPlan({ enabled: "ja", days: [{ weekday: 1, amount: 5 }] }).enabled).toBe(false);
    expect(readKombiPlan({ enabled: true, days: [] })).toEqual({ ...KOMBI_PLAN_DEFAULT, enabled: false }); // ohne Tag: Standard, aus
  });

  it("Die Kombi-Leads einer Woche (Montag bis Sonntag, Woche des PV-Leads) gehen in der Woche darauf raus – am ersten Tag der Verteilung um 8 Uhr", () => {
    expect(iso(kombiFirstSlot(PLAN, "2026-12-23T10:00:00Z"))).toBe("2026-12-29T07:00:00.000Z"); // Mi → Di 29.12., 8 Uhr
    expect(iso(kombiFirstSlot(PLAN, "2026-12-27T22:59:00Z"))).toBe("2026-12-29T07:00:00.000Z"); // So 23:59 → Di 29.12.
    expect(iso(kombiFirstSlot(PLAN, "2026-12-27T23:00:00Z"))).toBe("2027-01-05T07:00:00.000Z"); // Mo 00:00 → eine Woche später
    expect(iso(kombiFirstSlot({ enabled: true, days: [{ weekday: 4, amount: null }] }, "2026-12-23T10:00:00Z"))).toBe("2026-12-31T07:00:00.000Z"); // nur Donnerstag
    expect(iso(kombiFirstSlot(PLAN, "2026-07-01T10:00:00Z"))).toBe("2026-07-07T06:00:00.000Z"); // Sommerzeit
    expect(iso(kombiFirstSlot(PLAN, "2027-03-24T10:00:00Z"))).toBe("2027-03-30T06:00:00.000Z"); // Woche der Zeitumstellung
  });

  it("Ist ein Tag voll (oder kein Tag der Verteilung), rückt er auf den nächsten Tag der Verteilung um 8 Uhr; heute: Menge und ob schon 8 Uhr", () => {
    expect(iso(kombiNextSlot(PLAN, new Date("2026-12-29T08:00:00Z")))).toBe("2026-12-30T07:00:00.000Z"); // Di 9 Uhr → Mi 8 Uhr
    expect(iso(kombiNextSlot(PLAN, new Date("2026-12-31T09:00:00Z")))).toBe("2027-01-05T07:00:00.000Z"); // Do 10 Uhr → Di
    expect(iso(kombiNextSlot(PLAN, new Date("2026-12-29T05:00:00Z")))).toBe("2026-12-29T07:00:00.000Z"); // Di 6 Uhr → heute 8 Uhr
    expect(kombiPlanToday(PLAN, new Date("2026-12-29T06:59:00Z"))).toEqual({ day: "2026-12-29", plan: { weekday: 2, amount: 40 }, open: false });
    expect(kombiPlanToday(PLAN, new Date("2026-12-29T07:00:00Z"))).toEqual({ day: "2026-12-29", plan: { weekday: 2, amount: 40 }, open: true });
    expect(kombiPlanToday(PLAN, new Date("2026-12-31T12:00:00Z")).plan).toEqual({ weekday: 4, amount: null });
    expect(kombiPlanToday(PLAN, new Date("2027-01-01T12:00:00Z"))).toMatchObject({ plan: null, open: false });
    expect(kombiSameDay("2026-12-29T22:59:00Z", "2026-12-29")).toBe(true); expect(kombiSameDay("2026-12-29T23:00:00Z", "2026-12-29")).toBe(false); expect(kombiSameDay(null, "2026-12-29")).toBe(false);
  });

  it("Vermerk am Kombi-Lead: Tag der Verteilung (plannedAt) und PV-Datum; ältere Vermerke ohne PV-Datum: Fälligkeit minus Wartezeit", () => {
    const old = kombiMarkOf({ kombi: { of: 7, ofPublicId: "PV7", releaseAt: "2026-12-30T10:00:00Z", waitDays: 7 } })!;
    expect(old).toMatchObject({ ofAt: null, plannedAt: null }); expect(kombiOfAt(old)).toBe("2026-12-23T10:00:00.000Z"); expect(kombiDueAt(old)).toBe("2026-12-30T10:00:00.000Z");
    expect(kombiDueAt(mark({ plannedAt: "2026-12-29T07:00:00.000Z" }))).toBe("2026-12-29T07:00:00.000Z");
  });

  it("Unter dem Status und in den Zahlen: sein Tag der Verteilung („Kombi · ab Di, 29.12.“); Texte im Lead-Log", () => {
    const meta = { kombi: mark({ plannedAt: "2026-12-29T07:00:00.000Z" }) };
    expect(kombiStatusNote(meta, "genehmigt", new Date("2026-12-24T12:00:00Z"))).toEqual({ kind: "kombi", short: "Kombi · ab Di, 29.12.", long: "Kombi-Lead von PV7 (der Kunde will auch eine Wärmepumpe). Er geht nach der Verteilung raus: ab Di, 29.12., 08:00 Uhr über die Auslieferung für Kombi-Leads." });
    expect(kombiStatusNote(meta, "genehmigt", new Date("2026-12-29T08:00:00Z"))?.short).toBe("Kombi · fällig");
    expect(kombiCounts([{ status: "genehmigt", metadata: meta }], new Date("2026-12-24T12:00:00Z"))).toMatchObject({ waiting: 1, due: 0, next: "2026-12-29T07:00:00.000Z" });
    expect(kombiPlanReleaseNote(mark(), { weekday: 2, amount: 40 })).toBe("Kombi-Lead von PV7 nach der Verteilung freigegeben (Dienstag 40) – geht jetzt an die Auslieferung für Kombi-Leads.");
    expect(kombiPlanCopyNote(mark({ plannedAt: "2026-12-29T07:00:00.000Z" }), KOMBI_PLAN_DEFAULT)).toContain("Er geht nach der Verteilung raus: frühestens Di, 29.12., 08:00 Uhr (Dienstag 40, Mittwoch 40, Donnerstag der Rest).");
  });

  it("Kontingent im Dashboard: Bei Kombi-Leads zählen die 14 Tage Warten ab ihrer Freigabe, sonst ab dem Eingang", () => {
    expect(quotaWaitSince({ createdAt: "2026-12-23T10:00:00Z", metadata: { kombi: mark({ releasedAt: "2026-12-29T07:00:00.000Z" }) } })).toBe("2026-12-29T07:00:00.000Z");
    expect(quotaWaitSince({ createdAt: "2026-12-23T10:00:00Z", metadata: { street: "Sonnenweg 1" } })).toBe("2026-12-23T10:00:00Z");
  });

  it("eingebaut: Zeitplaner (aus = wie bisher), Speichern, Karte, Vorschau, Hilfe", () => {
    const server = read("./kombi-leads.ts");
    expect(server).toContain("if (settings.plan.enabled) return releaseByPlan(db, tenantId, settings, now, via); // v552: Verteilung nach Wochentagen"); // v562: auch der Plan einer Auslieferung, die mitliefert
    expect(server).toContain("const plannedAt = settings.plan.enabled ? kombiFirstSlot(settings.plan, fresh.createdAt).toISOString() : null; // v552: Tag der Verteilung");
    expect(server).toContain("if (input.plan && JSON.stringify(plan) !== JSON.stringify(current.plan)) await planWaiting(db, tenantId, (await effectiveKombi(db, tenantId, next)).settings /* v562: liefert eine Auslieferung mit, gilt ihr Plan */, now, true);");
    expect(read("./routers.ts")).toContain("plan: z.object({ enabled: z.boolean().optional(), days: z.array(z.object({ weekday: z.number().int().min(1).max(7), amount: z.number().int().min(1).max(100000).nullable() })).min(1).max(7).optional() }).optional()");
    expect(read("./quota-gate.ts")).toContain("if (refillOver(item.plan, item.wait.since, now))"); // v560: Nachliefern nach Plan – die Frist zählt ab dem Beginn des Wartens (bei Kombi-Leads nach ihrer Freigabe)
    const panel = read("../client/src/components/KombiLeadsPanel.tsx");
    expect(panel).toContain("Verteilung nach Wochentagen"); expect(panel).toContain('placeholder="der Rest"');
    expect(read("../client/src/demo/kombi.ts")).toContain("kombiPlanReleaseNote(mark, today.plan)");
    expect(helpAnswer("Wie verteile ich die Kombi-Leads auf Dienstag, Mittwoch und Donnerstag?")).toContain("Verteilung nach Wochentagen");
  });
});
