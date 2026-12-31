import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { berlinDayKey, berlinHour, liveHourOf } from "../shared/berlin-time";
import { computeHourlyDeliverySeries, computeOrderDistribution, type OrderDistributionEvent } from "./statistics";
import { HELP_TOPICS } from "../shared/help-knowledge";

/**
 * Version 476 – Wünsche vom 10.12. (alle Namen erfunden):
 *  1. „Dublette und Abgelehnt sollen wieder ins Dashboard rein“ – „das wieder raus“ (Push-Versuche) – „das als extra Fenster bei API-Fehler“ (Absagen auswerten).
 *  2. „Hier steht 19, ich kann die aber nicht bearbeiten – kümmer dich drum, dass es passt“ (Zahl am Menüpunkt „API-Fehler“).
 *  3. „Der Stundenverlauf ist auch nicht akkurat mit dem, was wir tatsächlich ausliefern – korrigier das.“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("v476: Stundenverlauf in deutscher Zeit", () => {
  it("die Stunde zählt in deutscher Zeit – im Winter UTC+1, im Sommer UTC+2, auch über Mitternacht", () => {
    expect(berlinHour(new Date("2026-12-10T08:15:00Z"))).toBe(9);
    expect(berlinHour(new Date("2026-08-17T06:15:00Z"))).toBe(8);
    expect(berlinHour(new Date("2026-12-10T23:30:00Z"))).toBe(0);
    expect(berlinDayKey(new Date("2026-12-10T23:30:00Z"))).toBe("2026-12-11");
    expect(berlinHour(new Date("2026-03-29T00:30:00Z"))).toBe(1); // vor der Zeitumstellung
    expect(berlinHour(new Date("2026-03-29T01:30:00Z"))).toBe(3); // danach
  });
  it("„kommt noch“ nur, wenn der Zeitraum ganz auf heute liegt", () => {
    const now = new Date("2026-12-10T09:45:00Z"); // 10:45 Uhr
    expect(liveHourOf({ from: new Date("2026-12-09T23:00:00Z"), until: now }, now)).toBe(10); // „Heute“
    expect(liveHourOf({ from: new Date("2026-12-09T23:00:00Z"), until: new Date("2026-12-10T22:59:59.999Z") }, now)).toBe(10); // eigener Zeitraum heute–heute
    expect(liveHourOf({ from: new Date("2026-12-03T23:00:00Z"), until: now }, now)).toBeNull(); // mehrere Tage
    expect(liveHourOf({ from: new Date("2026-12-08T23:00:00Z"), until: new Date("2026-12-09T22:59:59.999Z") }, now)).toBeNull(); // gestern
  });
  it("gezählt wie die Auslieferungsverteilung: reklamierte Lieferungen zählen bei „geliefert“, Dubletten getrennt, Käufer laut Bestellung, Übersprungenes nicht", () => {
    const at = (iso: string) => new Date(iso);
    const event = (leadId: number, result: string, occurredAt: Date, extra: Partial<OrderDistributionEvent> = {}): OrderDistributionEvent => ({ leadId, orderId: null, orderNumber: null, orderName: null, buyerName: "Käufer Alpha GmbH", supplierName: "Dialer", categoryId: 7, categoryName: "Wärmepumpe", categoryColor: null, chainName: null, result, unitPrice: "30.00", occurredAt, ...extra });
    const events = [
      event(1, "angenommen", at("2026-12-03T08:20:00Z")), // 9:20 Uhr
      event(2, "reklamiert", at("2026-12-03T08:40:00Z")), // 9:40 Uhr – später reklamiert, ausgeliefert wurde er trotzdem
      event(3, "abgelehnt", at("2026-12-03T10:05:00Z"), { skipReason: "Dublette bei Käufer Alpha GmbH" }), // 11:05 Uhr
      event(4, "abgelehnt", at("2026-12-03T10:10:00Z"), { skipReason: "Gebiet passt nicht" }),
      event(5, "übersprungen", at("2026-12-03T08:50:00Z")),
      event(1, "angeboten", at("2026-12-03T22:30:00Z"), { orderId: 9, orderBuyerName: "Bestell-Käufer Beta GmbH", buyerName: "Frau Beta" }), // 23:30 Uhr
    ];
    const from = new Date("2026-12-02T23:00:00Z"); const until = new Date("2026-12-03T22:59:59.999Z");
    const series = computeHourlyDeliverySeries(events, from, undefined, until);
    expect(series[9]).toMatchObject({ hour: 9, delivered: 2, accepted: 1, claimed: 1, rejected: 0 });
    expect(series[8]).toMatchObject({ delivered: 0, rejected: 0 });
    expect(series[11]).toMatchObject({ delivered: 0, rejected: 2, duplicates: 1 });
    expect(series[11].breakdown.map((item) => item.result)).toEqual(["dublette", "abgelehnt"]);
    expect(series[23].breakdown).toEqual([{ category: "Wärmepumpe", buyer: "Bestell-Käufer Beta GmbH", count: 1, result: "geliefert" }]);
    // die Summe aller Stunden ist „Ausgeliefert“, „Dublette“ + „Abgelehnt“ der Auslieferungsverteilung
    const { totals } = computeOrderDistribution(events, { from, until });
    const sum = (key: "delivered" | "rejected" | "duplicates") => series.reduce((total, bucket) => total + bucket[key], 0);
    expect(sum("delivered")).toBe(totals.accepted); expect(sum("rejected")).toBe(totals.rejected); expect(sum("duplicates")).toBe(totals.duplicates);
    expect(totals).toMatchObject({ accepted: 3, rejected: 2, duplicates: 1 });
  });
  it("Server und Vorschau nehmen dieselben Auslieferungen wie die Auslieferungsverteilung", () => {
    const routers = read("./routers.ts"); const start = routers.indexOf("    hourlyDeliverySeries: leadopsProcedure.input("); const body = routers.slice(start, routers.indexOf("    /* ---- E-Mail-Versand", start));
    expect(body).toContain("orderDistributionData(db, tenant.id)"); expect(body).toContain("byCustomers(fromSupplier ? deliveryRows.filter(fromSupplier) : deliveryRows, customers.match, { orderRows: true })");
    expect(body).not.toContain(".getHours()");
    expect(read("./statistics.ts")).toContain("(event) => buckets[berlinHour(event.occurredAt)]"); expect(read("./statistics.ts")).toContain('unit === "hour" ? String(berlinHour(at)).padStart(2, "0") : unit === "day" ? berlinDayKey(at)'); // v503: eine Regel für Stunden, Tage und Monate
    const demo = read("../client/src/demo/" + "back" + "end.ts"); const at = demo.indexOf('"leadops.hourlyDeliverySeries": (input) =>');
    expect(demo.slice(at, at + 1400)).toContain("demoOrderDistributionInput(demoCustomerDeliveries(demoCustomerFilter(input?.customers).match, true)");
  });
  it("das Dashboard zeichnet die Stunden, die heute noch kommen, nicht als „0 geliefert“ – und zählt bis jetzt weiter", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx"); const graph = read("../client/src/components/LineGraph.tsx");
    expect(dashboard).toContain('const RUNNING_PERIODS = new Set<DashboardPeriod>(["today", "week", "month", "last_7", "last_30", "all", "since"]);');
    expect(dashboard).toContain("window.setInterval(tick, 120_000)"); expect(dashboard).toContain('document.addEventListener("visibilitychange", tick)');
    expect(dashboard).toContain("[period, custom, open, clock]"); expect(dashboard).toContain("placeholderData: keepOnTick ? (previous) => previous : undefined");
    const timeline = read("../client/src/components/LeadTimeline.tsx"); // v503: der Graph steht im Lead-Verlauf – „Tag“ zeigt genau einen Tag
    expect(timeline).toContain('if (frame.unit === "hour" && anchor === today && Number(bucket.key) > berlinHour(now))'); expect(timeline).toContain("diese Stunde kommt noch"); expect(timeline).toContain('<p className="hourly-sum">{view === "tag" ? "An diesem Tag"');
    expect(timeline).toContain("value: bucket.delivered, second: bucket.rejected, pending,");
    expect(graph).toContain('{firstPending >= 0 && <span className="lg-future"'); expect(graph).toContain("aria-disabled={point.pending || undefined}");
    expect(read("../client/src/bausteine.css")).toContain(".lg-future{position:absolute;top:0;bottom:0;right:0;border-left:1px dashed var(--lt-line-2);");
    expect(read("../client/src/components/LeadMap.tsx")).toContain("enabled: ready, placeholderData: (previous) => previous });");
  });
});

describe("v476: Dashboard – Dublette und Abgelehnt wieder da, Push-Versuche raus, „Absagen auswerten“ als Fenster", () => {
  it("die Auslieferungsverteilung hat wieder „Dublette“ und „Abgelehnt“ neben „Ausgeliefert“ – „Gepusht“ und „Annahme“ bleiben draußen", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    const figures = /const ORDER_FIGURES:[^\n]*?\}> = \[([\s\S]*?)\n\];/.exec(dashboard)![1]; // v480: im Typ steht jetzt auch „op?: "−" | "="“
    expect(Array.from(figures.matchAll(/key: "(\w+)", group: "\w+"(?:, op: "[−=]")?, label: "([^"]+)"/g)).map((match) => match[2])).toEqual(["Ausgeliefert", "Dublette", "Abgelehnt", "Storno", "Umsatz", "diese Woche" /* v527: Kontingent – v584: ganz rechts */]); // v480: drei Blöcke; v481: ohne Reklamiert und Übrig
    expect(dashboard).toContain('<button type="button" className="db-push-link" onClick={() => setPage("API-Fehler", "fenster", "absagen")}>Warum abgelehnt? Absagen auswerten</button>');
    expect(dashboard).not.toContain("Push-Versuche, Dubletten und Absagen ansehen");
  });
  it("„API-Fehler“: keine Push-Versuche mehr, „Absagen auswerten“ öffnet sich als Fenster (Knopf oben, ?fenster=absagen, Esc und X schließen)", () => {
    const page = read("../client/src/components/ApiErrorsWorkspace.tsx"); const panel = read("../client/src/components/RefusalPanel.tsx"); const css = read("../client/src/bausteine.css");
    expect(existsSync(new URL("../client/src/components/PushAttemptsPanel.tsx", import.meta.url))).toBe(false); expect(page).not.toContain("PushAttempts"); expect(css).not.toContain(".af-push");
    expect(page).toContain('<Button variant="outline" onClick={() => setRefusalsOpen(true)}><BarChart3 className="h-4 w-4" /> Absagen auswerten</Button>');
    expect(page).toContain('new URLSearchParams(window.location.search).get("fenster") === "absagen"'); expect(page).toContain('if (event.key === "Escape") closeRefusals();');
    expect(page).toContain('<div className="af-window" role="dialog" aria-modal="true" aria-label="Absagen auswerten"');
    expect(panel).toContain('{onClose && <button type="button" className="af-window-close" aria-label="Schließen" onClick={onClose}><X /></button>}');
    expect(css).toContain(".af-window{display:flex;flex-direction:column;width:min(1040px,100%)");
  });
  it("die Zahl am Menüpunkt und die Seite passen zusammen: vorgewählt „Letzte 30 Tage“, Hinweis bei Filtern, die Liste direkt unter den Kacheln", () => {
    const page = read("../client/src/components/ApiErrorsWorkspace.tsx");
    expect(page).toContain('const PERIODS: Array<[Period, string]> = [["", "Letzte 30 Tage"],'); expect(page).toContain('["all", "Gesamter Zeitraum"]');
    expect(page).toContain('if (!period) return { from: undefined as Date | null | undefined, until: undefined as Date | null | undefined, valid: true, label: "Letzte 30 Tage" };');
    expect(page).toContain("utils.leadops.apiErrorCount.setData(undefined, { open: counts.open, broken: counts.schnittstellenGestoert });");
    expect(page).toContain('Am Menüpunkt „API Controlling“ steht <b>{badge.data.open.toLocaleString("de-DE")}</b> – alle offenen Probleme der letzten 30 Tage.'); // v542: Menüpunkt umbenannt
    expect(page.indexOf('aria-label="Leads, die nicht rausgegangen sind"')).toBeLessThan(page.indexOf('aria-label="API-Gesundheit"'));
    expect(read("./api-errors.ts")).toContain("const overview = await apiErrorOverview(db, tenantId, { days: 30 });"); // dieselbe Rechnung wie die Seite ohne Von/Bis
  });
  it("die Hilfe erklärt alles in einfachen Worten", () => {
    const answer = (id: string) => HELP_TOPICS.find((topic) => topic.id === id)!.answer;
    expect(answer("dashboard")).toContain("Seit Version 476 stimmt der Stundenverlauf genau mit dem überein, was ausgeliefert wurde");
    expect(answer("dashboard")).toContain("Seit Version 476 stehen daneben wieder „Dublette“");
    expect(answer("dashboard")).toContain("Seit Version 476 zählt das Dashboard bei „Heute“");
    expect(answer("api-fehler")).toContain("Seit Version 476 öffnet die Seite genau so („Letzte 30 Tage“ vorgewählt)");
    expect(answer("absagen-auswerten")).toContain("seit Version 476 als eigenes Fenster");
  });
});
