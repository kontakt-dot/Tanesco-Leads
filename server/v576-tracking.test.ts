import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildDeliveryTracking, kombiHow, quotaHow, TRACK_LABEL, trackKindsText, waitedText, type TrackLeadInput } from "../shared/delivery-tracking";
import { CONTROLLING_EXPORT_AREAS, CONTROLLING_EXPORT_NAME, CONTROLLING_EXTRA_COLUMNS } from "../shared/controlling-export";
import { helpAnswer } from "../shared/help-knowledge";
import { kombiPlanReleaseNote, kombiReleaseNote } from "../shared/kombi-leads";
import { QUOTA_FULL_NOW_NOTE } from "../shared/quota-full";
import { QUOTA_WAIT_PREFIX } from "../shared/quota-gate";
import { REFILL_NOTE_PREFIX, refillKombiReleaseNote } from "../shared/refill";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const H = 3_600_000;
const T0 = new Date("2026-12-23T09:00:00Z").getTime(); // Mittwoch – Beginn des Wartens
const at = (hours: number) => new Date(T0 + hours * H);
const lead = (id: number, metadata: unknown = {}, categoryName = "Photovoltaik"): TrackLeadInput => ({ id, publicId: `TRK${id}`, name: `Erfunden ${id}`, categoryName, metadata });
const kombiMark = (ofPublicId: string, ofAt: Date, extra: Record<string, unknown> = {}) => ({ kombi: { of: 1, ofPublicId, ofCategory: "Photovoltaik", why: "Kombi Lead: ja", createdAt: ofAt.toISOString(), releaseAt: new Date(ofAt.getTime() + 7 * 24 * H).toISOString(), waitDays: 7, releasedAt: null, stoppedAt: null, stopReason: null, ofAt: ofAt.toISOString(), plannedAt: null, ...extra } });

/**
 * Version 576 – API Controlling → „Tracking“ (Wunsch vom 29.12., 14:21: „Ich brauch eine Tracking-Ansicht, die ich sehe, wann die Leads mit Kontingent voll
 * ausgeliefert wurden und wann die Kombi-Leads ausgeliefert wurden – wie kann man das filtern?“). Alle Namen und Nummern sind erfunden.
 */
describe("Version 576 – Tracking: Rechnung", () => {
  it("„Kontingent voll“: die erste Auslieferung nach dem Beginn des Wartens – nach Plan, von Hand oder ohne Plan; Wartezeit; an wen", () => {
    const result = buildDeliveryTracking({
      leads: [lead(1), lead(2), lead(3)],
      notes: [
        { leadId: 1, at: at(0), note: `${QUOTA_WAIT_PREFIX} von Erfunden GmbH …` }, { leadId: 1, at: at(143), note: `${REFILL_NOTE_PREFIX} (Dienstag 40)` },
        { leadId: 2, at: at(1), note: `${QUOTA_WAIT_PREFIX} …` }, { leadId: 2, at: at(20), note: QUOTA_FULL_NOW_NOTE },
        { leadId: 3, at: at(2), note: `${QUOTA_WAIT_PREFIX} …` },
      ],
      deliveries: [
        { leadId: 1, at: at(-30), buyerName: "Früher GmbH" }, // vor dem Warten – zählt nicht
        { leadId: 1, at: at(143), buyerName: "Erfunden GmbH", orderName: "PV an Erfunden" }, { leadId: 1, at: at(150), buyerName: "Danach GmbH" },
        { leadId: 2, at: at(20), buyerName: "Erfunden GmbH" },
        { leadId: 3, at: at(30), buyerName: "Andere GmbH" },
      ],
    });
    const row = (id: number) => result.rows.find((item) => item.leadId === id)!;
    expect(row(1)).toMatchObject({ kinds: ["kontingent"], how: "nach Plan · Dienstag 40", buyerName: "Erfunden GmbH", orderName: "PV an Erfunden", deliveredAt: at(143).toISOString(), waitedSince: at(0).toISOString(), fromLead: null });
    expect(row(1).waitedHours).toBeCloseTo(143, 5);
    expect(row(2)).toMatchObject({ how: "von Hand", buyerName: "Erfunden GmbH" });
    expect(row(3)).toMatchObject({ how: "ohne Plan", buyerName: "Andere GmbH" });
    expect(result.rows.map((item) => item.leadId)).toEqual([1, 3, 2]); // neueste zuerst
    expect(result).toMatchObject({ total: 3, counts: { kontingent: 3, kombi: 0 }, buyers: ["Andere GmbH", "Erfunden GmbH"], open: { kontingent: 0, kombi: 0 } });
  });

  it("noch nicht raus: wartet gerade (Vermerk „quotaWait“) – zählt unter „noch nicht raus“, nicht in der Liste; ein Lead ohne Warten kommt nicht vor", () => {
    const result = buildDeliveryTracking({ leads: [lead(4, { quotaWait: { since: at(0).toISOString(), buyerUserId: 9 } }), lead(5)], notes: [{ leadId: 4, at: at(0), note: `${QUOTA_WAIT_PREFIX} …` }], deliveries: [{ leadId: 5, at: at(3), buyerName: "Erfunden GmbH" }] });
    expect(result.rows).toEqual([]); expect(result.open).toEqual({ kontingent: 1, kombi: 0 });
  });

  it("nur der Vermerk „nachgeliefert“ (Lead-Log älter): die Auslieferung kurz davor zählt, ohne Wartezeit", () => {
    const result = buildDeliveryTracking({ leads: [lead(6, { quotaRefill: { at: at(48).toISOString(), key: "auslieferung-3" } })], notes: [{ leadId: 6, at: at(48), note: `${REFILL_NOTE_PREFIX} (Donnerstag der Rest)` }], deliveries: [{ leadId: 6, at: at(-100), buyerName: "Alt GmbH" }, { leadId: 6, at: at(48), buyerName: "Erfunden GmbH" }] });
    expect(result.rows[0]).toMatchObject({ buyerName: "Erfunden GmbH", how: "nach Plan · Donnerstag der Rest", waitedSince: null, waitedHours: null });
  });

  it("Kombi-Leads: mitgeliefert, nach der Verteilung oder nach der Wartezeit – Wartezeit ab dem PV-Lead, Nummer des PV-Leads", () => {
    const of = at(-24 * 7);
    const result = buildDeliveryTracking({
      leads: [lead(10, kombiMark("PV100", of), "Kombi-Leads"), lead(11, kombiMark("PV101", of), "Kombi-Leads"), lead(12, kombiMark("PV102", of), "Kombi-Leads"), lead(13, kombiMark("PV103", of), "Kombi-Leads")],
      notes: [
        { leadId: 10, at: at(0), note: refillKombiReleaseNote("PV100", { weekday: 3, amount: 40 }, "PV an Erfunden") },
        { leadId: 11, at: at(1), note: kombiPlanReleaseNote({ ofPublicId: "PV101" }, { weekday: 2, amount: 40 }) },
        { leadId: 12, at: at(2), note: kombiReleaseNote({ ofPublicId: "PV102", waitDays: 7 }) },
      ],
      deliveries: [{ leadId: 10, at: at(0), buyerName: "Erfunden GmbH" }, { leadId: 11, at: at(1), buyerName: "Erfunden GmbH" }, { leadId: 12, at: at(2), buyerName: "Andere GmbH" }],
    });
    const row = (id: number) => result.rows.find((item) => item.leadId === id)!;
    expect(row(10)).toMatchObject({ kinds: ["kombi"], how: "mitgeliefert · Mittwoch 40", fromLead: "PV100", categoryName: "Kombi-Leads", waitedSince: of.toISOString() });
    expect(row(10).waitedHours).toBeCloseTo(24 * 7, 5);
    expect(row(11).how).toBe("Verteilung · Dienstag 40"); expect(row(12).how).toBe("nach 7 Tagen Wartezeit");
    expect(result.counts).toEqual({ kontingent: 0, kombi: 3 }); expect(result.open).toEqual({ kontingent: 0, kombi: 1 }); // PV103 wartet noch auf seinen Tag
  });

  it("ein Kombi-Lead, der auch auf ein Kontingent wartete: eine Zeile mit beiden Arten; zählt bei beiden", () => {
    const of = at(-24 * 7);
    const result = buildDeliveryTracking({ leads: [lead(20, kombiMark("PV200", of), "Kombi-Leads")], notes: [{ leadId: 20, at: at(0), note: `${QUOTA_WAIT_PREFIX} …` }, { leadId: 20, at: at(30), note: `${REFILL_NOTE_PREFIX} (Mittwoch 40)` }], deliveries: [{ leadId: 20, at: at(30), buyerName: "Erfunden GmbH" }] });
    expect(result.rows).toHaveLength(1); expect(result.rows[0]).toMatchObject({ kinds: ["kontingent", "kombi"], how: "nach Plan · Mittwoch 40", fromLead: "PV200" });
    expect(result).toMatchObject({ total: 1, counts: { kontingent: 1, kombi: 1 } }); expect(trackKindsText(result.rows[0].kinds)).toBe("Kontingent voll + Kombi-Lead");
  });

  it("Zeitraum: zählt der Zeitpunkt der Auslieferung (bis ausschließlich)", () => {
    const input = { leads: [lead(30), lead(31)], notes: [{ leadId: 30, at: at(0), note: `${QUOTA_WAIT_PREFIX} …` }, { leadId: 31, at: at(0), note: `${QUOTA_WAIT_PREFIX} …` }], deliveries: [{ leadId: 30, at: at(10), buyerName: "A" }, { leadId: 31, at: at(50), buyerName: "B" }] };
    expect(buildDeliveryTracking({ ...input, from: at(20), to: at(60) }).rows.map((row) => row.leadId)).toEqual([31]);
    expect(buildDeliveryTracking({ ...input, from: at(0), to: at(10) }).rows).toEqual([]);
    expect(buildDeliveryTracking(input).total).toBe(2);
  });

  it("wie – aus dem Lead-Log; Wartezeit in Worten", () => {
    expect(quotaHow([`${REFILL_NOTE_PREFIX} (Dienstag 40)`])).toBe("nach Plan · Dienstag 40"); expect(quotaHow([QUOTA_FULL_NOW_NOTE])).toBe("von Hand"); expect(quotaHow(["Ausgeliefert an X"])).toBeNull();
    expect(kombiHow([refillKombiReleaseNote("PV1", { day: 4, amount: null }, "Name (mit Klammer)")])).toBe("mitgeliefert · Donnerstag der Rest");
    expect(waitedText(0.5)).toBe("unter 1 Std."); expect(waitedText(18.4)).toBe("18 Std."); expect(waitedText(30)).toBe("30 Std."); expect(waitedText(24 * 5 + 3)).toBe("5 Tage"); expect(waitedText(null)).toBe("");
    expect(TRACK_LABEL).toEqual({ kontingent: "Kontingent voll", kombi: "Kombi-Lead" });
  });
});

describe("Version 576 – Tracking: Server, Oberfläche, Datei, Hilfe", () => {
  it("Server: eigene Abfrage, nur intern; liest Lead-Log, Auslieferungen und Vermerke – ändert nichts", () => {
    const routers = read("./routers.ts"); const loader = read("./delivery-tracking.ts");
    expect(routers).toContain("deliveryTracking: leadopsProcedure.input(z.object({ period: z.enum(CALL_PERIOD_KEYS).nullable().optional()");
    expect(routers).toContain('if (partnerScopeOf(tenant)) throw new TRPCError({ code: "FORBIDDEN", message: "Diese Übersicht ist nur intern sichtbar." });\n      const { emptyTracking } = await import("../shared/delivery-tracking");');
    expect(loader).not.toMatch(/\.(update|insert|delete)\(/);
    expect(loader).toContain("like(leadStatusEvents.note, `${QUOTA_WAIT_PREFIX}%`)"); expect(loader).toContain('inArray(leadDeliveries.result, [...SHIPPED])');
  });
  it("API Controlling: fünfter Kasten „Tracking“ – zählt die letzten 7 Tage, ohne „offen“-Farbe; der Bereich mit Art, Zeitraum, Kunde, Suche und Liste", () => {
    const workspace = read("../client/src/components/ApiControllingWorkspace.tsx"); const panel = read("../client/src/components/DeliveryTrackingPanel.tsx");
    // v581: „Tracking“ ist jetzt der Teil „Nachgeliefert“ unter „Nachlieferung“ (die Zahl der 7 Tage steht dort und unter dem Kasten)
    expect(workspace).toContain('{ key: "nachlieferung", label: "Nachlieferung", icon: History');
    expect(workspace).toContain('`${AREA_NOTE.nachlieferung} · ${count(tracked)} in 7 Tagen nachgeliefert`');
    expect(workspace).toContain(': <DeliveryTrackingPanel onShowQuota={() => onPart("wartet")} />}');
    expect(panel).toContain('<ControllingDownload area="tracking" period={period} publicIds={shown.map((row) => row.publicId)} total={shown.length} />');
    expect(panel).toContain('aria-label="Kunde"'); expect(panel).toContain('aria-label="Zeitraum"'); expect(panel).toContain('aria-label="Art"');
  });
  it("Datei: eigener Bereich mit den Spalten des Trackings", () => {
    expect(CONTROLLING_EXPORT_AREAS).toContain("tracking"); expect(CONTROLLING_EXPORT_NAME.tracking).toBe("Nachlieferung - nachgeliefert"); // v581
    expect(CONTROLLING_EXTRA_COLUMNS.tracking).toEqual(["Ausgeliefert am", "An", "Art", "Wie", "Gewartet seit", "Wartezeit"]);
  });
  it("CSS: fünf Kästen (am Handy „Tracking“ allein in einer Zeile), nur Farben aus dem Schema", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 576 ──"));
    expect(block).toContain(".ac-areas{grid-template-columns:repeat(5,minmax(0,1fr))}"); expect(block).toContain(".ac-area.is-tracking{grid-column:1/-1}");
    expect(block).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(/i);
  });
  it("Dashboard (Bild vom 29.12., 14:42): „Gesamt“ mittig und größer", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 576 (Bild vom 29.12., 14:42"));
    expect(block).toContain('.db .db-orders tfoot>tr>th[scope="row"]{vertical-align:middle;padding-left:16px;font-size:15px;font-weight:800;color:var(--lt-ink)!important}');
  });
  it("Hilfe", () => {
    expect(helpAnswer("Wo sehe ich, wann die Leads mit Kontingent voll ausgeliefert wurden?")).toContain("Der Teil „Nachgeliefert“ (seit Version 576, bis Version 580 „Tracking“)"); // v581
    expect(helpAnswer("Wann wurden die Kombi-Leads ausgeliefert?")).toContain("„Tracking“");
    expect(helpAnswer("Tracking-URL für WattFox erzeugen")).not.toContain("Seit Version 576");
  });
});
