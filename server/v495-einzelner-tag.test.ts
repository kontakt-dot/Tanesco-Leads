import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { barRange, dashboardRange, PERIOD_GROUPS, periodName, weekdayName } from "../client/src/lib/dashboardPeriod";
import { callBarOfRange, callBarRange, callBarStart, callRangeOfBar, CALL_BAR_LABELS, type CallBar } from "../client/src/lib/callBar";
import { periodRange } from "../shared/reply-ai";
import { tilePeriod } from "../shared/lead-period";
import { helpAnswer } from "../shared/help-knowledge";
import { rangeBounds } from "./chain-admin";

/**
 * Version 495 (Wünsche vom 11.12.2026). Alle Namen und Zahlen sind erfunden.
 *  - „Überall, wo wir den Zeitraum filtern können … zusätzlich … einen einzelnen Tag auswählen. Einfach im Kalender dann.“ → „Einzelner Tag …“
 *  - „Beim Dashboard umbenennen, da steht ja einmal ‚Eigener Zeitraum‘. Ich will dann ‚Erstellt zwischen‘ haben, genau wie bei Leads.“
 * Die Oberfläche steht im Vorschau-Test v495 (TZ=UTC: die Uhrzeiten unten sind UTC).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const now = new Date("2026-12-11T15:00:00");

describe("v495 – Einzelner Tag und „Erstellt zwischen“", () => {
  it("Dashboard-Leiste: „Selbst wählen“ mit „Einzelner Tag …“, „Erstellt zwischen …“, „Erstellt ab …“, „Erstellt vor …“ – kein „Eigener Zeitraum“ mehr", () => {
    expect(PERIOD_GROUPS[PERIOD_GROUPS.length - 1]).toEqual({ label: "Selbst wählen", options: [["day", "Einzelner Tag …"], ["custom", "Erstellt zwischen …"], ["since", "Erstellt ab …"], ["before", "Erstellt vor …"]] });
    expect(JSON.stringify(PERIOD_GROUPS)).not.toContain("Eigener Zeitraum");
    expect(periodName("day")).toBe("Einzelner Tag"); expect(periodName("custom")).toBe("Erstellt zwischen");
  });
  it("ein Tag: 0:00 bis 23:59 – heute bis jetzt; ohne Tag „Bitte Tag wählen“", () => {
    const past = dashboardRange("day", "2026-12-08", "", now);
    expect(past).toMatchObject({ valid: true, label: "am 08.12.2026" }); expect(past.from.toISOString()).toBe("2026-12-08T00:00:00.000Z"); expect(past.until.toISOString()).toBe("2026-12-08T23:59:59.999Z");
    const today = dashboardRange("day", "2026-12-11", "", now); expect(today.from.toISOString()).toBe("2026-12-11T00:00:00.000Z"); expect(today.until).toEqual(now);
    expect(dashboardRange("day", "", "", now)).toMatchObject({ valid: false, problem: "missing", label: "Einzelner Tag …" });
    expect(dashboardRange("custom", "", "", now)).toMatchObject({ valid: false, label: "Erstellt zwischen …" });
    expect(barRange("day", { from: "2026-12-01", to: "2026-12-07" }, { since: "", before: "", day: "2026-12-09" }, now).label).toBe("am 09.12.2026"); // der Tag hat ein eigenes Feld
    expect(barRange("custom", { from: "2026-12-01", to: "2026-12-07" }, { since: "", before: "", day: "2026-12-09" }, now).label).toBe("01.12.2026 – 07.12.2026");
    expect(weekdayName(past.from)).toBe("Dienstag");
  });
  it("Gespräche und Agenten: ein Tag geht als „von diesem Tag bis zu diesem Tag“ an den Server – und zurück", () => {
    const start = callBarStart("day", now); expect(start.open.day).toBe("2026-12-11");
    const bar: CallBar = { ...start, open: { ...start.open, day: "2026-12-09" } };
    expect(callBarRange(bar, now)).toMatchObject({ valid: true, label: "am 09.12.2026" });
    expect(callRangeOfBar(bar, now)).toEqual({ period: "alle", from: "2026-12-09", to: "2026-12-09", open: "zwischen" });
    expect(callRangeOfBar({ ...bar, open: { ...bar.open, day: "" } }, now)).toEqual({ period: "alle", from: "", to: "" }); // noch kein Tag: kein Filter
    const back = callBarOfRange({ period: "alle", from: "2026-12-09", to: "2026-12-09" }); expect(back.period).toBe("day"); expect(back.open.day).toBe("2026-12-09");
    expect(callBarOfRange({ period: "alle", from: "2026-12-01", to: "2026-12-09" }).period).toBe("custom");
    expect(CALL_BAR_LABELS.day).toBe("Gespräche: einzelner Tag");
  });
  it("Postfach: „Einzelner Tag“ von 0 Uhr bis 0 Uhr des nächsten Tages; Leads: die Kacheln nennen den Tag", () => {
    expect(periodRange("tag", now, { from: "2026-12-09" })).toEqual({ from: new Date("2026-12-09T00:00:00"), to: new Date("2026-12-10T00:00:00") });
    expect(periodRange("tag", now, { from: null })).toEqual({ from: null, to: null });
    expect(tilePeriod("day", "2026-12-09", "2026-12-09", now)).toMatchObject({ label: "Mi, 09.12.", versus: "am Tag davor" });
    expect(tilePeriod("day", "2026-12-10", "2026-12-10", now)).toMatchObject({ label: "Gestern" });
  });
  it("Lieferkette: „Einzelner Tag …“ – der Tag in deutscher Zeit (0 bis 24 Uhr), am Server geprüft", () => {
    expect(rangeBounds("tag:2026-12-09")).toEqual({ from: new Date("2026-12-08T23:00:00.000Z"), until: new Date("2026-12-09T22:59:59.999Z") });
    expect(rangeBounds("tag:2026-07-01")).toEqual({ from: new Date("2026-06-30T22:00:00.000Z"), until: new Date("2026-07-01T21:59:59.999Z") }); // Sommerzeit
    expect(rangeBounds("tag:kein-tag" as never)).toEqual({ from: null, until: null });
    const routers = read("./routers.ts");
    expect(routers.match(/range: CHAIN_RANGE_INPUT/g)).toHaveLength(3); expect(routers).toContain('z.custom<`tag:${string}`>((value) => typeof value === "string" && /^tag:\\d{4}-\\d{2}-\\d{2}$/.test(value), "Bitte einen Tag wählen.")');
    const chain = read("../client/src/components/ChainWorkspace.tsx");
    expect(chain).toContain('<option value="tag">Einzelner Tag …</option></select>{day && <input type="date" className={small} aria-label="Einzelner Tag"');
  });
  it("Oberfläche: das Feld „Einzelner Tag“ auf jeder Seite mit Zeitraum", () => {
    const bar = read("../client/src/components/PeriodCategoryBar.tsx");
    expect(bar).toContain('{period === "day" && <span className="db-days" role="group" aria-label="Einzelner Tag"><input aria-label={labels.day} type="date" value={open.day} onChange={(event) => onOpen({ day: event.target.value })} /></span>}');
    expect(bar).toContain('role="group" aria-label="Erstellt zwischen"'); expect(bar).not.toContain("Eigener Zeitraum");
    const leads = read("../client/src/components/LiveLeads.tsx");
    expect(leads).toContain('<option value="day">Einzelner Tag …</option><option value="custom">Erstellt zwischen …</option>');
    expect(leads).toContain('aria-label="Einzelner Tag" value={filters.createdFrom} onChange={(event) => updateFilters({ createdFrom: event.target.value, createdTo: event.target.value })}');
    expect(read("../client/src/components/ApiErrorsWorkspace.tsx")).toContain('["day", "Einzelner Tag …"]');
    const inbox = read("../client/src/components/InboxPanel.tsx");
    expect(inbox).toContain('<option value="tag">Einzelner Tag …</option><option value="eigener">Erstellt zwischen …</option>'); expect(inbox).toContain('<option value="tag">Einzelner Tag …</option><option value="eigener">Erstellt zwischen (Datum + Uhrzeit) …</option>');
    expect(read("../client/src/components/EmailCampaignsWorkspace.tsx")).toContain('["day", "Einzelner Tag"], ["custom", "Erstellt zwischen"]');
    expect(read("../client/src/components/SalesPipelineWorkspace.tsx")).toContain('["day", "Einzelner Tag"]');
    for (const file of ["ClaimsDesk", "PartnerReport", "D2dWorkspace", "MemberDetail", "BillingRun"]) expect(read(`../client/src/components/${file}.tsx`), file).toContain('aria-label="Einzelner Tag"');
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain("const range = useMemo(() => barRange(period, custom, open), [period, custom, open, clock]);");
    expect(dashboard).toContain("day: typeof stored.day === \"string\" && day.test(stored.day) ? stored.day : toDateInput(now)");
  });
  it("Hilfe: „Einzelner Tag“ und „Erstellt zwischen“", () => {
    expect(helpAnswer("Kann ich einen einzelnen Tag auswählen?")).toContain("Einzelner Tag (seit Version 495):");
    expect(helpAnswer("Wo ist eigener Zeitraum im Dashboard?")).toContain("„Erstellt zwischen …“");
  });
});
