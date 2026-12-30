import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REFILL_DEFAULT, keepRefill, nextRefillAt, readRefill, refillDeadline, refillDayText, refillOver, refillPlanFor, refillProblem, refillSummary, refillToday, refillWaitText, refillWhenText, type RefillOrder } from "../shared/refill";
import { buyerGate, quotaWaitOf, type GateAccount, type GateData } from "../shared/quota-gate";
import { buildQuotaFull } from "../shared/quota-full";
import { notDeliveredReason } from "../shared/not-delivered";

/**
 * Version 560 – „Nachliefern“. Wunsch vom 26.12., 16:19: „40 Dienstag, Mittwoch 40 und der Rest am Donnerstag – montags sollen keine Leads extra rausgehen,
 * die warten – und zwei Wochen sind zu lang: die müssen alle ausgeliefert werden in der nächsten Woche, also spätestens bis Donnerstag.“ 16:23: „… bei der
 * Auslieferung einfach einstellen … für alle Kunden … wann wir was nochmal ausliefern, die Menge, Wochentage, Wartezeit“ und „3. c – bei API Controlling eine
 * extra Anzeige für diese volles-Kontingent-Operation“. Alle Namen und Zahlen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const berlin = (local: string) => new Date(`${local}+01:00`); // Winterzeit
const SAT = berlin("2026-12-26T10:00:00"); // Samstag
const plan = readRefill(null);

describe("Version 560 – Nachliefern nach Plan", () => {
  it("voreingestellt: an – Dienstag 40, Mittwoch 40, Donnerstag der Rest; gespeichert in der Auslieferung", () => {
    expect(plan).toEqual({ on: true, days: [{ day: 2, amount: 40 }, { day: 3, amount: 40 }, { day: 4, amount: null }] });
    expect(readRefill({ refill: { on: false, days: [{ day: 5, amount: "12" }, { day: 3, amount: null }, { day: 3, amount: 9 }, { day: 1, amount: 5 }] } })).toEqual({ on: false, days: [{ day: 3, amount: null }, { day: 5, amount: 12 }] }); // Montag fällt weg, jeder Tag einmal
    expect(refillProblem({ on: true, days: [{ day: 1, amount: 10 }] })).toContain("Montags wird nicht nachgeliefert");
    expect(refillProblem({ on: true, days: [] })).toContain("mindestens einen Tag");
    expect(refillProblem({ on: true, days: [{ day: 2, amount: 0 }] })).toContain("ganze Zahl ab 1");
    expect(refillProblem(REFILL_DEFAULT)).toBeNull();
    expect(refillSummary(plan)).toBe("Di 40 · Mi 40 · Do der Rest, je ab 8 Uhr – spätestens bis Donnerstag der Woche danach. Was dann noch wartet, steht unter API Controlling → „Nachlieferung“.");
    // ältere Seite ohne Angabe: der bisherige Plan bleibt
    expect(keepRefill({ postcodes: null }, { refill: { on: false, days: [{ day: 4, amount: 5 }] } })).toEqual({ postcodes: null, refill: { on: false, days: [{ day: 4, amount: 5 }] } });
    expect(keepRefill({ refill: { on: true, days: [] } }, { refill: { on: false } })).toEqual({ refill: { on: true, days: [] } });
  });

  it("nie montags; Di/Mi/Do erst ab 8 Uhr; aus = nie von selbst", () => {
    expect(refillToday(plan, berlin("2026-12-28T10:00:00"))).toBeNull(); // Montag
    expect(refillToday(plan, berlin("2026-12-29T07:59:00"))).toBeNull(); // Dienstag vor 8
    expect(refillToday(plan, berlin("2026-12-29T08:00:00"))).toEqual({ day: 2, amount: 40 });
    expect(refillToday(plan, berlin("2026-12-31T15:00:00"))).toEqual({ day: 4, amount: null }); // Donnerstag: der Rest
    expect(refillToday(plan, berlin("2027-01-01T09:00:00"))).toBeNull(); // Freitag
    expect(refillToday({ ...plan, on: false }, berlin("2026-12-29T09:00:00"))).toBeNull();
  });

  it("spätestens am letzten Tag des Plans in der Woche danach – wer am 23.12. zu warten begann: Donnerstag, 31.12.", () => {
    expect(refillDeadline(plan, berlin("2026-12-23T11:00:00")).toISOString()).toBe(berlin("2026-12-31T23:59:59.999").toISOString());
    expect(refillDeadline(plan, SAT).toISOString()).toBe(berlin("2026-12-31T23:59:59.999").toISOString());
    expect(refillDeadline(plan, berlin("2026-12-28T00:30:00")).toISOString()).toBe(berlin("2027-01-07T23:59:59.999").toISOString()); // Montag → Donnerstag der Woche danach
    expect(refillDeadline({ days: [{ day: 2, amount: 10 }, { day: 5, amount: null }] }, SAT).toISOString()).toBe(berlin("2027-01-01T23:59:59.999").toISOString()); // letzter Tag Freitag
    expect(refillOver(plan, SAT, berlin("2026-12-31T23:00:00"))).toBe(false); expect(refillOver(plan, SAT, berlin("2027-01-01T00:00:01"))).toBe(true);
    expect(refillDayText(refillDeadline(plan, SAT))).toBe("Donnerstag, 31.12.");
  });

  it("wann geht er raus? – Text für API Controlling und Lead-Log", () => {
    expect(refillWhenText(plan, SAT, SAT)).toBe("Di, 29.12. ab 8 Uhr"); // nicht am Montag
    expect(refillWhenText(plan, SAT, berlin("2026-12-29T09:00:00"))).toBe("heute, sobald Platz ist");
    expect(refillWhenText(plan, SAT, berlin("2026-12-31T07:00:00"))).toBe("Do, 31.12. ab 8 Uhr");
    expect(refillWhenText(plan, SAT, berlin("2027-01-01T09:00:00"))).toBe("bis Donnerstag, 31.12. kein Platz mehr");
    expect(refillWhenText({ ...plan, on: false }, SAT, SAT)).toBe("Nachliefern ist in der Auslieferung aus – bitte selbst entscheiden");
    expect(nextRefillAt(plan, SAT, SAT)?.toISOString()).toBe(berlin("2026-12-29T08:00:00").toISOString());
    expect(refillWaitText(plan, SAT, { name: "WP Rhein", orderNumber: "ORD-1" })).toBe("Die Software liefert ihn nach dem Plan der Auslieferung „WP Rhein“ nach (Di 40 · Mi 40 · Do der Rest, je ab 8 Uhr, nie montags) – spätestens Donnerstag, 31.12.");
  });

  it("welcher Plan gilt: die erste laufende Auslieferung des Käufers mit der Kategorie – sonst der voreingestellte", () => {
    const orders: RefillOrder[] = [
      { orderId: 3, orderNumber: "ORD-3", name: "PV Nord", buyerUserId: 40, categoryIds: [1], plan: readRefill({ refill: { on: true, days: [{ day: 3, amount: 5 }] } }) },
      { orderId: 4, orderNumber: "ORD-4", name: "WP Süd", buyerUserId: 40, categoryIds: [2], plan: readRefill({ refill: { on: false, days: [{ day: 4, amount: null }] } }) },
    ];
    expect(refillPlanFor(orders, 40, 1).order?.orderId).toBe(3); expect(refillPlanFor(orders, 40, 2).plan.on).toBe(false);
    expect(refillPlanFor(orders, 41, 1)).toEqual({ plan, order: null });
  });

  it("neue Leads stellen sich nicht mehr hinten an – gesperrt nur, wenn das Kontingent voll ist", () => {
    const account: GateAccount = { id: 7, provider: "aroundhome", buyerUserId: 40, quotas: [{ amount: 3, period: "week", categoryIds: [2] }] };
    const room = buyerGate({ buyerUserId: 40, categoryId: 2, accounts: [account], endpoints: [], used: () => 2, waitingOthers: () => 4, now: SAT })!;
    expect(room.block).toBeNull(); expect(room.waiting).toBe(4);
    const full = buyerGate({ buyerUserId: 40, categoryId: 2, accounts: [account], endpoints: [], used: () => 3, waitingOthers: () => 0, now: SAT })!;
    expect(full.block).toContain("Kontingent im Dashboard erreicht (3/3 diese Woche)");
  });

  it("„Kontingent voll“: je Kunde sein Kontingent, wartende und liegende Leads (liegende oben)", () => {
    const account: GateAccount = { id: 7, provider: "aroundhome", buyerUserId: 40, quotas: [{ amount: 80, period: "week", categoryIds: [2] }] };
    const gate: GateData = { accounts: [account], endpoints: [], used: () => 80, waiting: [], names: new Map([[40, "Beispiel Haus GmbH"]]) };
    const wait = (stopped?: string) => ({ quotaWait: { accountId: 7, buyerUserId: 40, categoryId: 2, since: "2026-12-23T10:00:00.000Z", who: "Beispiel Haus GmbH", ...(stopped ? { stopped } : {}) } });
    const overview = buildQuotaFull({ leads: [{ id: 1, publicId: "T1", name: "Test Eins", categoryId: 2, createdAt: "2026-12-23T09:00:00Z", metadata: wait() }, { id: 2, publicId: "T2", name: "Test Zwei", categoryId: 2, createdAt: "2026-12-20T09:00:00Z", metadata: wait("2027-01-01T00:05:00.000Z") }, { id: 3, publicId: "T3", name: "Ohne", categoryId: 2, createdAt: "2026-12-20T09:00:00Z", metadata: {} }], orders: [], gate, categoryName: () => "Wärmepumpe", now: SAT });
    expect(overview).toMatchObject({ total: 2, waiting: 1, stopped: 1 });
    expect(overview.groups).toHaveLength(1);
    expect(overview.groups[0]).toMatchObject({ who: "Beispiel Haus GmbH", waiting: 1, stopped: 1, rules: [{ text: "Wärmepumpe: 80 / 80 diese Woche", used: 80, amount: 80, full: true }] });
    expect(overview.groups[0].leads.map((lead) => [lead.publicId, lead.state, lead.when, lead.deadline])).toEqual([["T2", "liegt", "liegt seit 01.01.", "Donnerstag, 31.12."], ["T1", "wartet", "Di, 29.12. ab 8 Uhr", "Donnerstag, 31.12."]]);
    expect(quotaWaitOf(wait("2027-01-01T00:05:00.000Z"))?.stopped).toBe("2027-01-01T00:05:00.000Z");
  });

  it("„Nicht ausgeliefert“: wartet nach Plan – oder liegt (dann unter „Kontingent voll“ entscheiden)", () => {
    const base = { problem: null, retry: null, notes: [], categoryName: "Wärmepumpe", hasActiveDelivery: true, autoDeliver: true, fromCall: false };
    expect(notDeliveredReason({ ...base, quotaWait: { who: "Aroundhome" } }).detail).toContain("nach dem Plan der Auslieferung nach („Nachliefern“, voreingestellt Di 40 · Mi 40 · Do der Rest, je ab 8 Uhr, nie montags)");
    expect(notDeliveredReason({ ...base, quotaWait: { who: "Aroundhome", stopped: "2027-01-01T00:05:00Z" } })).toMatchObject({ kind: "wartet", title: "Liegt – kein Platz im Kontingent von Aroundhome", inApiErrors: false });
  });

  it("eingebaut: Auslieferung (Schritt 5), Zeitplaner, API Controlling (Reiter und Aktionen), Vorschau, Hilfe, Gestaltung", () => {
    const order = read("../client/src/components/OrderWorkspace.tsx");
    expect(order).toContain('<FormCard step={5} title="Nachliefern"'); expect(order).toContain("refill: form.refill /* v560 */"); expect(order).toContain("const refillIssue = refillProblem(form.refill); if (refillIssue) return toast.error(refillIssue);");
    expect(read("../client/src/components/RefillBox.tsx")).toContain("Montags wird nicht nachgeliefert – montags laufen die neuen Leads.");
    const gate = read("./quota-gate.ts");
    expect(gate).toContain("const due = open.filter((item) => refillToday(item.plan, now)); if (!due.length) return summary;");
    expect(gate).toContain("if (day.amount !== null && (doneToday.get(planKey) ?? 0) >= day.amount) continue;");
    expect(gate).toContain("quotaWait: { ...item.wait, stopped: now.toISOString() }");
    expect(read("./delivery-scheduler.ts")).toContain("releaseQuotaWaiting(db, tenantId, now,");
    const routers = read("./routers.ts");
    expect(routers).toContain("quotaFullOverview: leadopsProcedure.query("); expect(routers).toContain('action: z.enum(["jetzt", "kunde", "stopp"])');
    expect(routers).toContain("advancedFilters: keepRefill(keepAreaLabel(input.advancedFilters, before?.advancedFilters), before?.advancedFilters)");
    expect(read("./direct-delivery.ts")).toContain("const quotaFull = input.overQuota ? null : fullBlock(");
    const controlling = read("../client/src/components/ApiControllingWorkspace.tsx");
    expect(controlling).toContain('{ key: "nachlieferung", label: "Nachlieferung", icon: History,'); expect(controlling).toContain('{part === "wartet" ? <QuotaFullPanel />'); // v581
    const demo = read("../client/src/demo/quota-gate.ts");
    expect(demo).toContain('env.procedures["leadops.quotaFullOverview"]'); expect(demo).toContain('env.procedures["leadops.quotaFullAction"]');
    const help = read("../shared/help-knowledge.ts"); expect(help).toContain('{ id: "nachliefern-560"');
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 560 ─"));
    expect(block).toContain(".of-refill{"); expect(block).toContain(".qf-group{"); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
