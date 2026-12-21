/**
 * v530 – Wunsch vom 21.12., 17:55: „ich kann bei den Firmenkunden kein Kontingent eintragen – wenn ich auf eintragen klicke, komm ich zu den Plattformen,
 * korrigier das“. „eintragen“ in der Tabelle „Lead-Auslieferung“ öffnet jetzt bei jedem Kunden das Fenster gleich dort – Firmenkunde oder Plattform.
 * Bei einer Plattform wird auf ihrer Karte unter „Plattformen“ gespeichert. Alle Namen und Nummern sind erfunden.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CustomerOption } from "../shared/customer-scope";
import { QUOTA_HEAD_HINT, QUOTA_NONE_ADD_HINT, QUOTA_NONE_HINT, QUOTA_NONE_PLATFORM_HINT, accountItems, firmOf, firmQuotaTargets, platformQuotaTargets, quotaItems } from "../shared/order-quota";
import type { ReportQuota } from "../shared/partner-report";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const quota = (patch: Partial<ReportQuota> = {}): ReportQuota => ({ amount: 20, period: "week", categoryIds: null, from: "2026-12-21", to: "2026-12-27", sent: 5, accepted: 4, rejected: 1, duplicates: 1, pending: 0, open: 16, over: 0, ...patch } as ReportQuota);
const options: CustomerOption[] = [
  { key: "beispiel energie gmbh", kind: "firma", name: "Beispiel Energie GmbH", userIds: [51], aliases: ["beispiel energie gmbh"] },
  { key: "portal nord gmbh", kind: "plattform", name: "Portal Nord GmbH", userIds: [52], aliases: ["portal nord gmbh"] },
  { key: "vergleichsportal", kind: "plattform", name: "Vergleichsportal", userIds: [], aliases: ["vergleichsportal"] },
  { key: "portal ohne karte", kind: "plattform", name: "Portal ohne Karte", userIds: [53], aliases: ["portal ohne karte"] },
  { key: "portal ganz ohne", kind: "plattform", name: "Portal ganz ohne", userIds: [], aliases: ["portal ganz ohne"] },
];
const cards = [
  { account: { id: 9301, provider: "aroundhome", buyerName: "Portal Nord GmbH", buyerUserId: 52 }, title: "Portal Nord (Account 1)", quotas: [] },
  { account: { id: 9302, provider: "aroundhome", buyerName: "Portal Nord GmbH", buyerUserId: 52 }, title: "Portal Nord (Account 2)", quotas: [quota({ amount: 30 })] },
  { account: { id: 9303, provider: "wattfox", buyerName: "Vergleichsportal", buyerUserId: null }, title: "Vergleichsportal", quotas: null, quota: null },
];

describe("Version 530 – „eintragen“ öffnet bei jedem Kunden das Fenster gleich in der Tabelle", () => {
  it("Karten auch ohne Kontingent – die Tabelle nimmt weiter nur die mit Kontingent", () => {
    expect(quotaItems(cards, options).map((item) => item.accountId)).toEqual([9302]);
    expect(accountItems(cards, options).map((item) => [item.accountId, item.quotas.length])).toEqual([[9301, 0], [9302, 1], [9303, 0]]);
  });

  it("je Plattform ihre Karte (zuerst eine mit Kontingent), sonst die negative Nummer ihres Käufers, sonst keine; Firmenkunden nicht", () => {
    const targets = platformQuotaTargets(options, accountItems(cards, options));
    expect(targets.map((item) => [item.key, item.accountId, item.quotas.length, item.kind, item.title ?? null])).toEqual([
      ["portal nord gmbh", 9302, 1, "plattform", "Portal Nord (Account 2)"],
      ["vergleichsportal", 9303, 0, "plattform", "Vergleichsportal"],
      ["portal ohne karte", -53, 0, "plattform", null],
      ["portal ganz ohne", null, 0, "plattform", null],
    ]);
    // die Zeile der Tabelle findet ihre Plattform über den Namen
    expect(firmOf(targets, "Portal Nord GmbH")?.accountId).toBe(9302); expect(firmOf(targets, "Vergleichsportal")?.accountId).toBe(9303);
    expect(firmOf(targets, "Beispiel Energie GmbH")).toBeNull();
    // Firmenkunden wie bisher (ohne „kind“)
    expect(firmQuotaTargets(options, quotaItems(cards, options))).toEqual([{ key: "beispiel energie gmbh", name: "Beispiel Energie GmbH", names: ["beispiel energie gmbh"], accountId: -51, quotas: [] }]);
  });

  it("Tabelle: kein Sprung mehr zu „Plattformen“ – das Fenster sucht den Kunden notfalls über seinen Namen", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    expect(page).toContain("const target = firmOf(firms, group.buyerName) ?? firmOf(platformTargets, group.buyerName);");
    expect(page).toContain("onClick={() => setQuotaFirm(target?.key ?? group.buyerName)}>eintragen</button>");
    expect(page).not.toContain('setQuotaFirm(firm!.key) : setTab("statistik")');
    const dialog = read("../client/src/components/FirmQuotaDialog.tsx");
    expect(dialog).toContain("const all = [...(list.data?.firms ?? []), ...(list.data?.platforms ?? [])];");
    expect(dialog).toContain("const firm = all.find((item) => item.key === firmKey) ?? firmOf(all, firmKey);");
    expect(QUOTA_NONE_ADD_HINT).toBe("Kein Kontingent – klicken und gleich hier eintragen.");
    expect(QUOTA_NONE_HINT).toBe("Kein Kontingent – eintragen unter „Plattformen“ auf der Karte des Kunden."); // bleibt für „–“ (Kategorie ohne Kontingent, kein Knopf)
    expect(QUOTA_NONE_PLATFORM_HINT).toBe("Kein Kontingent – klicken und gleich hier eintragen (steht dann auch auf der Karte unter „Plattformen“).");
    expect(QUOTA_HEAD_HINT).toContain("Eintragen und ändern: hier mit „eintragen“");
  });

  it("Server: „firmQuotas“ bringt die Plattformen mit – für Partner leer", () => {
    expect(read("./dashboard-quotas.ts")).toContain("platforms: platformQuotaTargets(context.options, accountItems(report.cards, context.options))");
    expect(read("./routers.ts")).toContain("firms: [] as FirmQuota[], platforms: [] as FirmQuota[] /* v530 */");
  });

  it("Hilfe: „Wenn ich auf eintragen klicke, lande ich bei Plattformen“", () => {
    for (const question of ["Wenn ich auf eintragen klicke, komme ich zu den Plattformen", "Beim Klick auf eintragen springt es zu Plattformen"]) expect(helpAnswer(question), question).toContain("„eintragen“ in der Tabelle „Welche Auslieferung bekommt welche Leads?“ (seit Version 530)");
  });
});
