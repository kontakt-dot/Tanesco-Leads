/**
 * v528 – Wochenkontingente für Firmenkunden (Wunsch vom 21.12., 15:47: „Ich will, dass man bei Firmenkunden auch Wochenkontingente einstellen kann“).
 * Je Firmenkunde: seine Karte mit Kontingenten – sonst die negative Nummer seines Käufers (setPartnerQuota legt beim ersten Speichern ein Konto „api“ an).
 * Alle Namen und Nummern sind erfunden.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CustomerOption } from "../shared/customer-scope";
import { QUOTA_HEAD_HINT, QUOTA_NONE_FIRM_HINT, firmOf, firmQuotaTargets, type QuotaItem } from "../shared/order-quota";
import type { ReportQuota } from "../shared/partner-report";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const quota = (patch: Partial<ReportQuota> = {}): ReportQuota => ({ amount: 20, period: "week", categoryIds: null, from: "2026-12-21", to: "2026-12-27", sent: 5, accepted: 4, rejected: 1, duplicates: 1, pending: 0, open: 16, over: 0, ...patch } as ReportQuota);
const options: CustomerOption[] = [
  { key: "nordlicht solar gmbh", kind: "firma", name: "Nordlicht Solar GmbH", userIds: [41], aliases: ["nordlicht solar gmbh", "nordlicht"] },
  { key: "sonnenhaus ag", kind: "firma", name: "Sonnenhaus AG", userIds: [42], aliases: ["sonnenhaus ag"] },
  { key: "nur ein name", kind: "firma", name: "Nur ein Name", userIds: [], aliases: ["nur ein name"] },
  { key: "plattform beispiel", kind: "plattform", name: "Plattform Beispiel", userIds: [43], aliases: ["plattform beispiel"] },
];
const items: QuotaItem[] = [{ accountId: 9101, title: "Nordlicht Solar GmbH", names: ["nordlicht"], quotas: [quota(), quota({ amount: 10, categoryIds: [3], accepted: 10, open: 0 })] }];

describe("Version 528 – Wochenkontingente für Firmenkunden", () => {
  it("je Firmenkunde der Platz für sein Kontingent: seine Karte, sonst die negative Nummer seines Käufers; ohne Konto keiner; Plattformen nicht", () => {
    const firms = firmQuotaTargets(options, items);
    expect(firms.map((firm) => [firm.name, firm.accountId, firm.quotas.length])).toEqual([["Nordlicht Solar GmbH", 9101, 2], ["Sonnenhaus AG", -42, 0], ["Nur ein Name", null, 0]]);
    expect(firms[0].names).toEqual(["nordlicht solar gmbh", "nordlicht"]);
  });

  it("die Zeile der Tabelle findet ihren Firmenkunden über jeden seiner Namen", () => {
    const firms = firmQuotaTargets(options, items);
    expect(firmOf(firms, "Nordlicht")?.accountId).toBe(9101);
    expect(firmOf(firms, "  NORDLICHT   Solar GmbH ")?.accountId).toBe(9101);
    expect(firmOf(firms, "Sonnenhaus AG")?.accountId).toBe(-42);
    expect(firmOf(firms, "Plattform Beispiel")).toBeNull();
    expect(firmOf(firms, "")).toBeNull();
  });

  it("Hinweise: „eintragen“ bei Firmenkunden gleich hier; die Spalte nennt beide Wege", () => {
    expect(QUOTA_NONE_FIRM_HINT).toBe("Kein Kontingent – klicken und gleich hier eintragen (geht auch unter „Firmenkunden“).");
    expect(QUOTA_HEAD_HINT).toContain("Eintragen und ändern: hier mit „eintragen“ – Plattformen auch unter „Plattformen“ auf ihrer Karte, Firmenkunden auch unter „Firmenkunden“."); // v530: bis Version 529 „… Firmenkunden unter „Firmenkunden“ oder hier mit „eintragen““
  });

  it("Server: Abfrage „firmQuotas“ nimmt dieselben Karten wie die Tabelle; Speichern lädt Karten, Tabelle und Firmenkunden neu", () => {
    const server = read("./dashboard-quotas.ts");
    expect(server).toContain("firms: firmQuotaTargets(context.options, quotaItems(report.cards, context.options))");
    expect(read("./routers.ts")).toContain("firmQuotas: leadopsProcedure.query(");
    const partner = read("../client/src/components/PartnerReport.tsx");
    expect(partner).toContain("void utils.leadops.partnerReport.invalidate(); void utils.leadops.dashboardQuotas.invalidate(); void utils.leadops.firmQuotas.invalidate();");
    expect(read("../client/src/bausteine.css").split("/* Version 528 – Kontingente der Firmenkunden")[1]).not.toMatch(/#[0-9a-f]{3,8}\b/i); // nur Farben aus dem Theme
  });

  it("Hilfe: „Wie stelle ich bei Firmenkunden ein Wochenkontingent ein?“", () => {
    for (const ask of ["Wie stelle ich bei Firmenkunden ein Wochenkontingent ein?", "kontingent für firmenkunde", "Wochenkontingent Käufer eintragen"]) expect(helpAnswer(ask), ask).toContain("Wochenkontingente für Firmenkunden (seit Version 528)");
  });
});
