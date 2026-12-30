import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { orderPulse, pulseDays, pulseShape, pulseTitle } from "../shared/order-pulse";
import { computeOrderDistribution, isDuplicateRefusal, type OrderDistributionEvent } from "./statistics";

/**
 * Version 422 (01.12.):
 *  1. „Hier steht zweimal unbegrenzt – und dieses Unendlich-Balken-Symbol: mach was Besseres, Moderneres, Professionelleres.“
 *     Bestellung ohne Mengengrenze: „Unbegrenzt“ steht nur noch einmal (unten), statt gestreiftem Balken und ∞ der Verlauf der Lieferungen
 *     der letzten 14 Tage als Linie, oben rechts „… in 14 Tagen“.
 *  2. „Splitte das mit PrePing abgelehnt – Dubletten direkt anzeigen und Abgelehnt dann die restlichen Gründe. Wir haben nicht mehr so viel
 *     Platz – bau die Bestellverteilung kompakter auf.“ Spalten „Dublette“ und „Abgelehnt“; Lieferant und Sparte in einer Spalte.
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const NOW = new Date("2026-12-02T09:30:00Z"); // 10:30 in Berlin
const numbersIn = (path: string) => (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

describe("Version 422 – Verlauf statt Unendlich-Balken", () => {
  it("14 Kalendertage in Berlin, heute zuletzt – auch über die Zeitumstellung", () => {
    const days = pulseDays(NOW);
    expect(days).toHaveLength(14); expect(days[13]).toBe("2026-12-02"); expect(days[0]).toBe("2026-11-19");
    const spring = pulseDays(new Date("2026-03-29T01:30:00Z")); // Umstellung auf Sommerzeit
    expect(spring[13]).toBe("2026-03-29"); expect(spring[12]).toBe("2026-03-28"); expect(new Set(spring).size).toBe(14);
  });

  it("zählt je Bestellung und Tag, was beim Käufer angekommen ist – Absagen, Übersprungenes und Älteres nicht", () => {
    const events = [
      { orderId: 5, occurredAt: new Date("2026-12-02T08:00:00Z"), result: "angenommen" },
      { orderId: 5, occurredAt: new Date("2026-12-01T23:30:00Z"), result: "angeboten" }, // 00:30 in Berlin – schon der 02.12.
      { orderId: 5, occurredAt: new Date("2026-12-01T12:00:00Z"), result: "reklamiert" },
      { orderId: 5, occurredAt: new Date("2026-12-01T12:05:00Z"), result: "abgelehnt" },
      { orderId: 5, occurredAt: new Date("2026-12-01T12:06:00Z"), result: "übersprungen" },
      { orderId: 5, occurredAt: new Date("2026-11-18T12:00:00Z"), result: "angenommen" }, // vor 15 Tagen
      { orderId: null, occurredAt: new Date("2026-12-02T08:00:00Z"), result: "angenommen" },
      { orderId: 6, occurredAt: new Date("2026-11-19T10:00:00Z"), result: "angenommen" },
    ];
    const pulse = orderPulse(events, NOW);
    expect(pulse.get(5)!.slice(-2)).toEqual([1, 2]); expect(pulse.get(5)!.reduce((sum, value) => sum + value, 0)).toBe(3);
    expect(pulse.get(6)![0]).toBe(1); expect(pulse.has(0)).toBe(false);
  });

  it("die Linie geht durch jeden Tageswert, nie unter die Grundlinie und nie über die Spitze", () => {
    const values = [2, 3, 1, 4, 6, 3, 5, 7, 4, 6, 8, 5, 7, 4];
    const shape = pulseShape(values);
    expect(shape).toMatchObject({ max: 8, total: 65 });
    const ys = numbersIn(shape.line).filter((_, index) => index % 2 === 1);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(4); expect(Math.max(...ys)).toBeLessThanOrEqual(22);
    // jeder Tageswert ist ein Endpunkt eines Bogens: x = Tag, y = Höhe
    for (const [index, value] of values.entries()) { const x = Math.round((index / 13) * 100 * 100) / 100; const y = Math.round((22 - (value / 8) * 18) * 100) / 100; expect(shape.line).toContain(`${x} ${y}`); }
    expect(shape.lastTop).toBe(Math.round(((22 - (4 / 8) * 18) / 24) * 100 * 100) / 100);
    const flat = pulseShape(Array.from({ length: 14 }, () => 0));
    expect(numbersIn(flat.line).filter((_, index) => index % 2 === 1).every((y) => y === 22)).toBe(true); expect(flat.total).toBe(0);
  });

  it("beim Drüberfahren: Summe, stärkster Tag, heute", () => {
    expect(pulseTitle([0, 0, 2, 5, 1, 0, 0, 0, 0, 0, 0, 0, 3, 4], NOW)).toBe("Letzte 14 Tage: 15 Leads · stärkster Tag 22.11.26 mit 5 · heute 4");
    expect(pulseTitle(Array.from({ length: 14 }, () => 0), NOW)).toBe("Letzte 14 Tage: noch keine Lieferung");
  });

  it("Seite: „Unbegrenzt“ nur einmal, kein ∞ und kein gestreifter Balken; im hellen Schema ohne rosa Fläche", () => {
    const page = read("../client/src/components/OrderOverview.tsx");
    expect(page).not.toContain("Infinity as Unlimited"); expect(page).not.toContain("`Menge unbegrenzt · ${interval}`");
    // seit v423 oben rechts die Gesamtmenge („Menge unbegrenzt“) statt „… in 14 Tagen“ – siehe server/v423-menge-firmenname.test.ts
    expect(page).toContain("const stateBar = unlimited ? <OrderPulse values={recentDaily} live={live} />");
    const css = read("../client/src/bausteine.css");
    expect(css).not.toContain(".order-progress.is-unlimited .order-bar i{background:repeating-linear-gradient");
    expect(css).toContain("html:not(.dark) .order-pulse-area,html:not(.dark) .order-pulse-glow{display:none}");
    expect(css).toContain("@media (prefers-reduced-motion:reduce){.order-pulse.is-live .order-pulse-dot::after{animation:none}}");
    expect(read("./routers.ts")).toContain("recentDaily: pulse.get(order.id) ?? Array.from({ length: 14 }, () => 0)");
    expect(read("../client/src/demo/" + "back" + "end.ts")).toContain("recentDaily: pulse.get(order.id as number) ?? Array.from({ length: 14 }, () => 0)");
  });
});

describe("Version 422 – Bestellverteilung: Dublette und Abgelehnt getrennt", () => {
  const event = (over: Partial<OrderDistributionEvent>): OrderDistributionEvent => ({ leadId: 1, orderId: 9, orderNumber: "ORD-9", orderName: "Sonne live", buyerName: "Sonnenfeld GmbH", supplierName: "Dialer", categoryId: 1, categoryName: "Photovoltaik", categoryColor: null, chainName: "Kette", result: "angenommen", unitPrice: 30, occurredAt: new Date("2026-12-01T10:00:00Z"), ...over });

  it("Dublette: am Lead für genau diesen Käufer vermerkt oder „Dublette bei …“ als Grund", () => {
    expect(isDuplicateRefusal({ result: "abgelehnt", buyerName: "Sonnenfeld GmbH", duplicateBuyer: "sonnenfeld gmbh" })).toBe(true);
    expect(isDuplicateRefusal({ result: "abgelehnt", buyerName: "Sonnenfeld GmbH", skipReason: "Dublette bei Sonnenfeld GmbH" })).toBe(true);
    expect(isDuplicateRefusal({ result: "abgelehnt", buyerName: "Sonnenfeld GmbH", duplicateBuyer: "Andere AG" })).toBe(false);
    expect(isDuplicateRefusal({ result: "abgelehnt", buyerName: "Sonnenfeld GmbH", skipReason: "Direkt gesendet: HTTP 422" })).toBe(false);
    expect(isDuplicateRefusal({ result: "angenommen", buyerName: "Sonnenfeld GmbH", duplicateBuyer: "Sonnenfeld GmbH" })).toBe(false);
  });

  it("je Zeile und in der Summe: Dubletten getrennt, „Abgelehnt“ ist der Rest", () => {
    const result = computeOrderDistribution([
      event({ leadId: 1 }), event({ leadId: 2, result: "abgelehnt", duplicateBuyer: "Sonnenfeld GmbH" }), event({ leadId: 3, result: "abgelehnt" }),
      event({ leadId: 4, result: "abgelehnt", skipReason: "Dublette bei Sonnenfeld GmbH" }),
    ]);
    expect(result.rows[0]).toMatchObject({ pushed: 4, rejected: 3, duplicates: 2, accepted: 1 });
    expect(result.totals).toMatchObject({ pushed: 4, rejected: 3, duplicates: 2, accepted: 1 });
  });

  it("Server, Vorschau und Tabelle: Spalten „Dublette“ und „Abgelehnt“, Lieferant & Kategorie in einer Spalte", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain("skipReason: leadDeliveries.skipReason, duplicateBuyer: sql<string | null>`JSON_UNQUOTE(JSON_EXTRACT(${leads.metadata}, '$.partnerDuplicate.buyerName'))`");
    expect(read("../client/src/demo/" + "back" + "end.ts")).toContain("duplicateBuyer: partnerDuplicateOf(lead?.metadata)?.buyerName ?? null");
    const board = read("../client/src/components/LiveDashboard.tsx");
    // v472: Die beiden Spalten standen von v472 bis v475 unter „API-Fehler“ → „Push-Versuche“ – seit v476 wieder im Dashboard (Wunsch vom 10.12.), gezählt wie bisher
    expect(board).toContain('{ key: "duplicates", group: "nicht", label: "Dublette"'); expect(board).toContain('{ key: "refused", group: "nicht", label: "Abgelehnt"'); // v480: Block „Nicht genommen"
    expect(board).toContain('{ label: "Lieferant", hint:'); expect(board).toContain('{ label: "Auslieferung", hint:'); expect(board).toContain('{ label: "Lead-Kategorie", hint:'); // v492: getrennt // v483: die Kategorie steht links unter dem Kunden expect(board).not.toContain('{ label: "Kategorie" }');
    expect(board).toContain('<tfoot className="db-total-band"><tr><th scope="row" colSpan={ORDER_TEXT_HEADS.length}>Gesamt'); // v581: „Gesamt“ als Band
    expect(board).toContain('["Nicht genommen: Dublette", countWithShare(duplicatesOf(row), sentOf(row)), "duplicates", duplicatesOf(row)]'); /* v530: mit Anteil */ /* v480: am Handy mit dem Block davor */ expect(board).toContain('<Pick value={duplicatesOf(row)} figure="duplicates" onPick={onPick}>'); expect(board).toContain('<Pick value={refusedOf(row)} figure="refused" onPick={onPick}>'); // seit v430 mit der Zahl dahinter (anklickbar), seit v476 wieder im Dashboard
    const help = read("../shared/help-knowledge.ts");
    expect(help).toContain("Seit Version 476 stehen daneben wieder „Dublette“ (der Käufer kannte den Kontakt schon) und „Abgelehnt“ (alle anderen Gründe"); // v476: die Spalten stehen wieder im Dashboard
    expect(help).toContain("seit Version 422 bei unbegrenzter Menge der Verlauf der Lieferungen der letzten 14 Tage als Linie"); expect(help).not.toContain("unbegrenzt gestreift");
  });
});
