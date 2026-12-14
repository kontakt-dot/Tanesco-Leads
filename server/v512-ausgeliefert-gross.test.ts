import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { buildQuota, quotaSentence, type ReportDelivery } from "../shared/partner-report";

/**
 * Version 512 – Plattformen (Bilder vom 14.12.): „Ausgeliefert … von …“ groß und vorn; „… am Tag bis Sonntag“ ist weg („verwirrt mich – mach das raus“).
 * Gerechnet wird wie bisher (perDay und daysLeft bleiben in den Daten) – nur gezeigt wird das Tempo nicht mehr.
 */
const read = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8");
const delivery = (leadId: number, day: string, result: ReportDelivery["result"]): ReportDelivery => ({ accountId: 1, leadId, buyerName: "Beispiel GmbH", categoryId: 1, deliveredAt: new Date(`${day}T11:00:00Z`), result });
const many = (n: number, day: string, result: ReportDelivery["result"], start: number) => Array.from({ length: n }, (_, index) => delivery(start + index, day, result));

describe("Version 512 – Plattformen", () => {
  it("der Satz zum Kontingent nennt kein Tempo mehr – gerechnet wird es weiter", () => {
    const quota = buildQuota({ accountId: 1, amount: 900, period: "week", deliveries: [...many(820, "2026-11-24", "accepted", 1), ...many(80, "2026-11-24", "rejected", 1000)], today: "2026-11-25" })!;
    expect(quota).toMatchObject({ open: 80, daysLeft: 5, perDay: 16 });
    const sentence = quotaSentence(quota, "WattFox"); expect(sentence).toBe("Du musst diese Woche noch 80 Leads nachschieben. 80 Leads hat WattFox nicht genommen – sie zählen nicht."); expect(sentence).not.toMatch(/am Tag|noch \d+ Tage/);
  });
  it("die Karte: „Ausgeliefert“ vorn mit großer Zahl, „von …“ und Anteil; kein Tempo neben „noch nachschieben“", () => {
    const view = read("client/src/components/PartnerReport.tsx");
    expect(view).toContain('<p className={`pr-quota-delivered${quota.accepted ? " is-accepted" : ""}`}');
    expect(view).toContain('<span>Ausgeliefert</span>{" "}<strong>{count(quota.accepted)}</strong>{" "}<span className="pr-quota-of">von {count(quota.amount)}</span>{" "}<b className="pr-quota-rate">{reached} %</b></p>');
    expect(view).not.toMatch(/am Tag \$\{word\.until\}/); expect(view).not.toContain("<dt>Ausgeliefert</dt>");
    const body = view.slice(view.indexOf('<div className="pr-quota-body">')); expect(body.indexOf("pr-quota-delivered")).toBeLessThan(body.indexOf("pr-quota-bar")); expect(body.indexOf("pr-quota-bar")).toBeLessThan(body.indexOf("pr-quota-main"));
  });
});
