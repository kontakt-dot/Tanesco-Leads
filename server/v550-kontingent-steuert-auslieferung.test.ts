import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { notDeliveredReason } from "../shared/not-delivered";
import { withWaiting, type ReportDelivery, type ReportQuota } from "../shared/partner-report";
import {
  QUOTA_WAIT_EXPIRED, orderDashboardQuota, accountOfBuyer, buyerGate, coveredCategoryIds, fullBlock, gatesFor, isQuotaReason, orderQuotaInfo, quotaFullText, quotaResumeText, quotaWaitNote, quotaWaitOf,
  releaseHourReached, ruleText, ruleUsed, rulesFor, waitExpired, waitsFor, type GateAccount, type GateData, type GateEndpoint, type QuotaWait,
} from "../shared/quota-gate";

/**
 * Version 550 – Wunsch vom 23.12., 12:24: „Es muss eigentlich immer auf die Menge, die ich im Dashboard einstelle … die muss auch mit der Auslieferung
 * synchronisiert werden … Wenn wir dann mehr als 100 zum Beispiel schicken, dann soll der Lead gespeichert werden … Sobald mehr Kontingent frei ist, soll dieser
 * Lead dann rausgehen.“ Rückfragen: so bauen; wartende Leads „ab 8 Uhr morgens“. Alle Namen und Zahlen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
// Mittwoch, 23.12.2026, 13:00 deutscher Zeit – die Woche läuft von Montag, 21.12., bis Sonntag, 27.12.
const NOW = new Date("2026-12-23T12:00:00Z");
const PLATFORM: GateAccount = { id: 7, provider: "aroundhome", buyerUserId: null, label: "Konto 1", quotas: [{ amount: 3, period: "week", categoryIds: [2] }] };
const FIRM: GateAccount = { id: 8, provider: "api", buyerUserId: 41, label: null, quotas: [{ amount: 2, period: "week", categoryIds: null }] };
const ENDPOINTS: GateEndpoint[] = [{ url: "https://api.aroundhome.example/v1/leads", bodyTemplate: null, buyerUserId: 40 }];
const delivery = (accountId: number, categoryId: number, at: string, result: ReportDelivery["result"] = "accepted"): ReportDelivery => ({ accountId, leadId: Math.floor(Math.random() * 1e6), buyerName: "Beispiel", categoryId, deliveredAt: at, result });
const data = (deliveries: ReportDelivery[], waiting: GateData["waiting"] = []): GateData => ({ accounts: [PLATFORM, FIRM], endpoints: ENDPOINTS, used: (rule) => ruleUsed(rule, deliveries, NOW), waiting, names: new Map([[41, "Sonnenhaus Beispiel GmbH"]]) });
const wait = (accountId: number, categoryId: number, buyerUserId: number, since = "2026-12-22T09:00:00.000Z"): QuotaWait => ({ accountId, buyerUserId, categoryId, since, who: "Beispiel" });

describe("Version 550 – Kontingent im Dashboard steuert die Auslieferung (Regeln)", () => {
  it("Käufer → Karte wie im Dashboard: sein eigenes Konto, sonst das, wohin seine Schnittstelle führt; Kontingente nur für ihre Kategorien", () => {
    expect(accountOfBuyer(41, [PLATFORM, FIRM], ENDPOINTS)?.id).toBe(8);
    expect(accountOfBuyer(40, [PLATFORM, FIRM], ENDPOINTS)?.id).toBe(7); // über die Schnittstelle (Aroundhome)
    expect(accountOfBuyer(99, [PLATFORM, FIRM], ENDPOINTS)).toBeNull();
    expect(rulesFor(PLATFORM, 2)).toEqual([{ accountId: 7, amount: 3, period: "week", categoryIds: [2] }]);
    expect(rulesFor(PLATFORM, 1)).toEqual([]); // andere Kategorie: kein Kontingent – die Leadmenge der Auslieferung gilt wie bisher
    expect(rulesFor(FIRM, 5)).toHaveLength(1); // leer = alle Kategorien
  });

  it("gezählt wie auf der Karte: nur angekommene Leads der Kategorie im laufenden Zeitraum (Montag bis Sonntag, deutsche Zeit)", () => {
    const rule = rulesFor(PLATFORM, 2)[0];
    const rows = [delivery(7, 2, "2026-12-21T08:00:00Z"), delivery(7, 2, "2026-12-23T07:00:00Z"), delivery(7, 2, "2026-12-22T10:00:00Z", "rejected"), delivery(7, 1, "2026-12-22T10:00:00Z"), delivery(7, 2, "2026-12-20T22:59:00Z") /* Sonntag 23:59 – Vorwoche */, delivery(8, 2, "2026-12-22T10:00:00Z")];
    expect(ruleUsed(rule, rows, NOW)).toBe(2);
    expect(ruleUsed(rule, [...rows, delivery(7, 2, "2026-12-20T23:00:00Z") /* Montag 0:00 */], NOW)).toBe(3);
  });

  it("voll → der Käufer nimmt ihn nicht („… erreicht (3/3 diese Woche) – geht ab Montag, 28.12., 8 Uhr wieder“); warten schon Leads, stellt sich ein neuer hinten an; der Zeitplaner (releasing) achtet nur auf Platz", () => {
    const full = [delivery(7, 2, "2026-12-21T08:00:00Z"), delivery(7, 2, "2026-12-22T08:00:00Z"), delivery(7, 2, "2026-12-23T08:00:00Z")];
    const gate = gatesFor(data(full), [40], { id: 1, categoryId: 2 }, NOW).get(40)!;
    expect(gate).toMatchObject({ accountId: 7, who: "Aroundhome", covered: true, waiting: 0 });
    expect(gate.block).toBe("Kontingent im Dashboard erreicht (3/3 diese Woche) – geht ab Montag, 28.12., 8 Uhr wieder");
    expect(isQuotaReason(gate.block)).toBe(true);
    // Platz, aber ein anderer Lead wartet schon → hinten anstellen; der wartende selbst zählt nicht mit; beim Nachschieben zählt nur der Platz
    const room = full.slice(0, 2); const waiting = [{ id: 5, categoryId: 2, createdAt: "2026-12-22T09:00:00Z", wait: wait(7, 2, 40) }];
    // v560: neue Leads stellen sich nicht mehr hinten an (Wunsch vom 26.12.: montags laufen die neuen Leads) – gesperrt nur, wenn voll
    expect(gatesFor(data(room, waiting), [40], { id: 1, categoryId: 2 }, NOW).get(40)!.block).toBeNull(); expect(gatesFor(data(room, waiting), [40], { id: 1, categoryId: 2 }, NOW).get(40)!.waiting).toBe(1);
    expect(gatesFor(data(room, waiting), [40], { id: 5, categoryId: 2 }, NOW).get(40)!.block).toBeNull();
    expect(gatesFor(data(room, waiting), [40], { id: 1, categoryId: 2 }, NOW, true).get(40)!.block).toBeNull();
    // ohne Kontingent für die Kategorie: kein Tor – wie bisher
    expect(gatesFor(data(full), [40], { id: 1, categoryId: 1 }, NOW).has(40)).toBe(false);
    // Firmenkunde mit Kontingent für alle Kategorien; Name aus dem Käufer
    const firm = buyerGate({ buyerUserId: 41, categoryId: 9, accounts: [PLATFORM, FIRM], endpoints: ENDPOINTS, used: () => 2, waitingOthers: () => 0, now: NOW, who: () => "Sonnenhaus Beispiel GmbH" })!;
    expect(firm.block).toBe("Kontingent im Dashboard erreicht (2/2 diese Woche) – geht ab Montag, 28.12., 8 Uhr wieder");
    // direkt an einen Käufer: nur „voll“ zählt, nicht die Reihenfolge
    expect(fullBlock(data(room, waiting), 40, { id: 1, categoryId: 2 }, NOW)).toBeNull();
    expect(fullBlock(data(full), 40, { id: 1, categoryId: 2 }, NOW)?.text).toBe(gate.block);
  });

  it("wann es wieder Platz hat: morgen, Montag oder Monatserster – je ab 8 Uhr", () => {
    expect(quotaResumeText("day", NOW)).toBe("ab morgen, 8 Uhr");
    expect(quotaResumeText("week", NOW)).toBe("ab Montag, 28.12., 8 Uhr");
    expect(quotaResumeText("month", NOW)).toBe("ab 01.01., 8 Uhr");
    expect(quotaFullText({ rule: { accountId: 7, amount: 1000, period: "month", categoryIds: null }, used: 1200, full: true }, NOW)).toBe("Kontingent im Dashboard erreicht (1.200/1.000 diesen Monat) – geht ab 01.01., 8 Uhr wieder");
  });

  it("ab 8 Uhr morgens (deutsche Zeit, auch im Sommer); höchstens 14 Tage nach dem Eingang", () => {
    expect(releaseHourReached(new Date("2026-12-23T06:59:00Z"))).toBe(false); // 07:59
    expect(releaseHourReached(new Date("2026-12-23T07:00:00Z"))).toBe(true); // 08:00
    expect(releaseHourReached(new Date("2026-12-23T22:30:00Z"))).toBe(true); // 23:30
    expect(releaseHourReached(new Date("2026-12-23T23:30:00Z"))).toBe(false); // 00:30
    expect(releaseHourReached(new Date("2026-07-01T05:59:00Z"))).toBe(false); // Sommerzeit 07:59
    expect(releaseHourReached(new Date("2026-07-01T06:00:00Z"))).toBe(true); // Sommerzeit 08:00
    expect(waitExpired("2026-12-09T13:00:00Z", NOW)).toBe(false);
    expect(waitExpired("2026-12-09T11:59:00Z", NOW)).toBe(true);
    expect(QUOTA_WAIT_EXPIRED).toBe("Wartet auf das Kontingent: seit 14 Tagen kein Platz – er wartet nicht mehr von selbst. Bitte von Hand ausliefern oder das Kontingent erhöhen.");
  });

  it("Vermerk am Lead: lesen (auch als Datum nach dem Neuladen der Vorschau), Text im Lead-Log, wem er gehört", () => {
    expect(quotaWaitOf({ quotaWait: { accountId: 7, buyerUserId: 40, categoryId: 2, since: new Date("2026-12-22T09:00:00Z"), who: "Aroundhome" } })).toEqual({ accountId: 7, buyerUserId: 40, categoryId: 2, since: "2026-12-22T09:00:00.000Z", who: "Aroundhome" });
    expect(quotaWaitOf({ quotaWait: { accountId: 7 } })).toBeNull(); expect(quotaWaitOf(null)).toBeNull(); expect(quotaWaitOf({})).toBeNull();
    expect(waitsFor(wait(7, 2, 40), 7, rulesFor(PLATFORM, 2))).toBe(true); expect(waitsFor(wait(7, 1, 40), 7, rulesFor(PLATFORM, 2))).toBe(false); expect(waitsFor(wait(8, 2, 41), 7, rulesFor(PLATFORM, 2))).toBe(false);
    expect(quotaWaitNote(wait(7, 2, 40), "Kontingent im Dashboard erreicht (3/3 diese Woche) – geht ab Montag, 28.12., 8 Uhr wieder")).toBe("Wartet auf das Kontingent von Beispiel (Kontingent im Dashboard erreicht (3/3 diese Woche) – geht ab Montag, 28.12., 8 Uhr wieder): Die Software liefert ihn von selbst, sobald wieder Platz ist – ab 8 Uhr morgens, der älteste zuerst, höchstens 14 Tage.");
  });

  it("Auslieferung: Leadmenge aus dem Dashboard (Stand, wartende, welche Kategorien); Karte: wartende je Kontingent; „Nicht ausgeliefert“: wartet – kein Fehler", () => {
    const rows = [delivery(7, 2, "2026-12-21T08:00:00Z"), delivery(7, 2, "2026-12-22T08:00:00Z"), delivery(7, 2, "2026-12-23T08:00:00Z")];
    const info = orderQuotaInfo(data(rows, [{ id: 5, categoryId: 2, createdAt: "2026-12-22T09:00:00Z", wait: wait(7, 2, 40) }]), 40, NOW)!;
    expect(info).toEqual({ accountId: 7, who: "Aroundhome", rules: [{ amount: 3, period: "week", categoryIds: [2], used: 3, waiting: 1, full: true, resume: "ab Montag, 28.12., 8 Uhr" }] });
    expect(orderQuotaInfo(data(rows), 99, NOW)).toBeNull(); expect(orderQuotaInfo(null, 40, NOW)).toBeNull();
    expect(coveredCategoryIds(info, [1, 2])).toEqual([2]); expect(coveredCategoryIds(orderQuotaInfo(data([]), 41, NOW), [1, 2])).toEqual([1, 2]); expect(coveredCategoryIds(null, [1])).toEqual([]);
    expect(ruleText(info.rules[0], (id) => (id === 2 ? "Wärmepumpe" : "?"))).toBe("Wärmepumpe: 3 Leads je Woche");
    // Übersicht der Auslieferungen: nur die Kontingente ihrer Kategorien – ganz oder teilweise aus dem Dashboard
    expect(orderDashboardQuota(info, [2])).toMatchObject({ who: "Aroundhome", allCovered: true, coveredIds: [2], rules: [{ amount: 3, used: 3, full: true }] });
    expect(orderDashboardQuota(info, [1, 2])).toMatchObject({ allCovered: false, coveredIds: [2] }); expect(orderDashboardQuota(info, [1])).toBeNull(); expect(orderDashboardQuota(null, [2])).toBeNull();
    const quota = { amount: 3, period: "week", categoryIds: [2] } as ReportQuota; const all = { amount: 9, period: "week", categoryIds: null } as ReportQuota;
    const [card] = withWaiting([{ account: { id: 7 }, quota, quotas: [quota, all] }], [{ accountId: 7, categoryId: 2 }, { accountId: 7, categoryId: 1 }, { accountId: 8, categoryId: 2 }]);
    expect(card.quotas.map((item) => item.waiting)).toEqual([1, 2]); expect(card.quota?.waiting).toBe(1);
    const reason = notDeliveredReason({ problem: null, deliveries: [], autoDeliver: true, fromCall: true, quotaWait: { who: "Aroundhome" } } as never);
    expect(reason).toMatchObject({ kind: "wartet", title: "Wartet auf das Kontingent von Aroundhome", inApiErrors: false, todo: "Nichts zu tun – oder unter API Controlling → „Kontingent voll“ steuern (jetzt ausliefern, an einen anderen Kunden, Kontingent erhöhen)." }); // v560
  });

  it("eingebaut: Auslieferung, Zeitplaner, API Controlling, direkt an einen Käufer, Dashboard, Auslieferungs-Formular, Vorschau, Hilfe", () => {
    const pipeline = read("./lead-pipeline.ts");
    expect(pipeline).toContain("const gates = await quotaGates(db, tenantId, gateBuyers, { id: lead.id, categoryId: lead.categoryId }, now, input.quotaRelease === true);");
    expect(pipeline).toContain("Boolean(config?.buyerUserId && gates.get(config.buyerUserId)?.covered) /* v550: Menge aus dem Dashboard */");
    expect(pipeline).toContain("const full = !once || fromDashboard ? false :");
    expect(read("./order-eligibility.ts")).toMatch(/dashboardQuota = false/);
    expect(read("./delivery-scheduler.ts")).toContain("releaseQuotaWaiting(db, tenantId, now, (lead) => deliverLeadNow(db, { tenantId, actorUserId: null, lead, now, settings, quotaRelease: true }))");
    expect(read("./delivery-scheduler.ts")).toContain("if (quotaWaitOf(lead.metadata)) { summary.skipped += 1; continue; }");
    expect(read("./call-qa.ts")).toContain("if (!(await waitsForQuota(db, leadId))) await queueForOrder(");
    expect(read("./direct-delivery.ts")).toContain("const quotaFull = input.overQuota ? null : fullBlock(await loadGateData(db, tenantId, now), buyer.userId, { id: lead.id, categoryId: lead.categoryId }, now);"); // v560: „Jetzt ausliefern“ unter „Kontingent voll“ geht bewusst darüber hinaus
    expect(read("../shared/api-errors.ts")).toContain("if ((lead.status === \"genehmigt\" || lead.status === \"neu\") && meta.quotaWait && typeof meta.quotaWait === \"object\") continue;");
    expect(read("./partner-report.ts")).toContain("cards: withWaiting(cards, waiting)");
    expect(read("./routers.ts")).toContain("return { order, config, events, dashboardQuotas, kombi }; }),"); // v562: dazu der Stand der Kombi-Leads
    expect(read("./routers.ts")).toContain("return { ...order, dashboardQuota: dashboardQuotaOf(order, configuration),");
    expect(read("../client/src/components/OrderOverview.tsx")).toContain('className="order-progress order-card-progress is-dashboard"');
    expect(read("../client/src/components/OrderWorkspace.tsx")).toContain("Leadmenge kommt aus dem Kontingent im Dashboard");
    expect(read("../client/src/components/PartnerReport.tsx")).toContain("pr-quota-waiting");
    expect(read("../client/src/demo/quota-gate.ts")).toContain("export function registerQuotaGate(env: Env): DemoQuota");
    expect(helpAnswer("Was passiert mit dem 101. Lead, wenn das Kontingent im Dashboard voll ist?")).toContain("Seit Version 550 hört die Auslieferung auf das Kontingent im Dashboard");
    expect(helpAnswer("Aroundhome will mitten in der Woche nur noch 80 statt 100 Leads")).toContain("Will der Kunde mitten in der Woche weniger (z. B. 80 statt 100)");
  });
});
