import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeOrderDistribution, orderPickNote, type OrderDistributionEvent } from "./statistics";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * Version 480 – Frage vom 10.12.: „Sind die 83 nach Dubletten und Abgelehnt? … Ausgeliefert ist gleich wie immer mit Übrig, oder? … Das ist irgendwie
 * verwirrend – wie kann man das einfacher darstellen?“ Die Auslieferungsverteilung steht seitdem in drei Blöcken: „Beim Käufer angekommen“ als Rechnung
 * Ausgeliefert − Reklamiert = Übrig, „Nicht genommen“ (Dublette, Abgelehnt) und „Rückmeldung und Geld“ (Storno, Umsatz).
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const FROM = new Date("2026-12-07T00:00:00Z"); const UNTIL = new Date("2026-12-10T23:00:00Z");
const base = { orderId: 1, orderNumber: "A-1", orderName: "Auslieferung Beispiel", buyerName: "Beispiel GmbH", supplierName: "Lieferant Muster", categoryId: 1, categoryName: "Photovoltaik", categoryColor: null, chainName: null, unitPrice: 30 };
const at = (day: number) => new Date(`2026-12-${String(day).padStart(2, "0")}T10:00:00Z`);
const event = (leadId: number, result: string, day: number, extra: Partial<OrderDistributionEvent> = {}): OrderDistributionEvent => ({ ...base, leadId, result, occurredAt: at(day), ...extra });
// 6 ausgeliefert (davon 2 reklamiert, 1 Reklamation abgelehnt), 1 Dublette, 1 abgelehnt; dazu eine Reklamation im Zeitraum zu einem Lead von vorher
const EVENTS: OrderDistributionEvent[] = [
  event(1, "angenommen", 8), event(2, "angenommen", 8), event(3, "angenommen", 9),
  event(4, "reklamiert", 9, { claimId: 41, claimStatus: "offen", claimCreatedAt: at(10) }),
  event(5, "reklamiert", 9, { claimId: 51, claimStatus: "anerkannt", claimCreatedAt: at(10) }),
  event(6, "reklamiert", 9, { claimId: 61, claimStatus: "abgelehnt", claimCreatedAt: at(10) }),
  event(7, "abgelehnt", 9, { skipReason: "Dublette bei Beispiel GmbH" }),
  event(8, "abgelehnt", 9, { skipReason: "Gebiet passt nicht" }),
  event(9, "angenommen", 2, { claimId: 91, claimStatus: "offen", claimCreatedAt: at(8) }), // vor dem Zeitraum ausgeliefert, Reklamation im Zeitraum
];

describe("v480: Ausgeliefert − Reklamiert = Übrig – die Rechnung geht immer auf", () => {
  it("Reklamiert = die ausgelieferten Leads des Zeitraums mit Reklamation; Reklamationen zu älteren Leads stehen extra", () => {
    const { totals } = computeOrderDistribution(EVENTS, { from: FROM, until: UNTIL });
    expect(totals).toMatchObject({ accepted: 6, remaining: 4, duplicates: 1, rejected: 2, claimsOlder: 1 });
    expect(totals.accepted - totals.remaining).toBe(2); // Lead 4 und 5 – die abgelehnte Reklamation (Lead 6) zählt nicht
    expect(totals.claims).toBe(4); // so zählte „Reklamiert“ bis v479: nach Eingang – auch die abgelehnte Reklamation und die zum älteren Lead; 6 − 4 ≠ 4
    const page = read("../client/src/components/LiveDashboard.tsx");
    expect(page).toContain("export const claimedOf = (row: OrderFigures) => Math.max(0, row.accepted - row.remaining);");
    expect(page).toContain('<Pick value={claimed} figure="claimed" onPick={onPick}>'); expect(page).toContain("{olderText(row.claimsOlder)}");
    expect(page).toContain('const olderText = (older: number) => `+${count(older)} zu ${older === 1 ? "älterem Lead" : "älteren Leads"}`;');
  });
  it("Klick auf „Reklamiert“ zeigt genau diese Leads – mit dem Stand der Reklamation, zum Zeitpunkt der Auslieferung", () => {
    const { picked } = computeOrderDistribution(EVENTS, { from: FROM, until: UNTIL, pick: { key: null, figure: "claimed" } });
    expect(picked.map((item) => item.leadId).sort()).toEqual([4, 5]);
    expect(picked.map((item) => orderPickNote(item, "claimed")).sort()).toEqual(["Reklamation anerkannt", "Reklamation offen"]);
    expect(picked.every((item) => item.at.getTime() === at(9).getTime())).toBe(true);
    const remaining = computeOrderDistribution(EVENTS, { from: FROM, until: UNTIL, pick: { key: null, figure: "remaining" } }).picked.map((item) => item.leadId).sort();
    expect(remaining).toEqual([1, 2, 3, 6]); // Übrig + Reklamiert = Ausgeliefert
    expect(read("./statistics.ts")).toContain('(pickFigure === "claimed" && shipped && claimed)');
  });
});

describe("v480: drei Blöcke in der Tabelle und auf dem Handy", () => {
  it("Überschriften: Beim Käufer angekommen (3) · Nicht genommen (2) · Rückmeldung und Geld (2) – darunter die Spalten in dieser Reihenfolge, links als Rechnung", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    expect(page).toContain('{ key: "angekommen", label: "Beim Käufer angekommen", span: 3 },'); expect(page).toContain('{ key: "nicht", label: "Nicht genommen", span: 2 },'); expect(page).toContain('{ key: "geld", label: "Rückmeldung und Geld", span: 2 },');
    const keys = Array.from(page.matchAll(/\{ key: "([a-z]+)", group: "([a-z]+)"(?:, op: "([−=])")?, label: "([^"]+)"/g)).map((match) => [match[1], match[2], match[3] ?? "", match[4]]);
    expect(keys).toEqual([["accepted", "angekommen", "", "Ausgeliefert"], ["claimed", "angekommen", "−", "Reklamiert"], ["remaining", "angekommen", "=", "Übrig"], ["duplicates", "nicht", "", "Dublette"], ["refused", "nicht", "", "Abgelehnt"], ["storno", "geld", "", "Storno"], ["revenue", "geld", "", "Umsatz"]]);
    expect(page).toContain('<tr className="db-head-groups">'); expect(page).toContain("<th key={head.label} rowSpan={2}>"); expect(page).toContain('{figure.op ? <i className="db-op" aria-hidden="true">{figure.op} </i> : null}'); // liest sich „− Reklamiert“, „= Übrig“
    expect(page).toContain('["− Reklamiert", `${count(claimedOf(row))}'); expect(page).toContain('["Nicht genommen: Dublette", count(duplicatesOf(row)), "duplicates", duplicatesOf(row)]');
    expect(page).toContain("Links, was beim Kunden angekommen ist: Ausgeliefert − Reklamiert = Übrig. Daneben, was er nicht genommen hat (Dublette, Abgelehnt) – das steckt nicht in „Ausgeliefert“.");
  });
  it("Farben nur über die Variablen des Designs; Trennlinie zwischen den Blöcken", () => {
    const css = read("../client/src/bausteine.css").split("\n").filter((line) => /db-gh|db-g-start|db-op|db-head-groups/.test(line));
    expect(css.length).toBeGreaterThanOrEqual(6);
    for (const line of css) expect(line, line).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(/i);
    expect(css.join("\n")).toContain(".db .db-orders .db-gh.is-angekommen>span{border-bottom-color:var(--lt-good-line)}");
  });
});

describe("v480: Hilfe", () => {
  it("beantwortet die Fragen vom 10.12.", () => {
    for (const question of ["Sind die 83 nach Dubletten und Abgelehnt?", "Ist ausgeliefert gleich wie übrig?", "Wie lese ich die Auslieferungsverteilung?"]) expect(helpAnswer(question), question).toContain("Auslieferungsverteilung lesen (Dashboard, seit Version 480");
    expect(helpAnswer("Was zeigt das Dashboard?")).toContain("Seit Version 480 stehen die Zahlen in drei Blöcken");
    expect(HELP_TOPICS.at(-2)!.id).toBe("einstellungen");
  });
});
