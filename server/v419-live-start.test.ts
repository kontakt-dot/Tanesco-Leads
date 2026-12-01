import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { hintText, overviewHints } from "../shared/lead-overview";
import { liveReadiness, orderHold, type ReadinessInput } from "../shared/live-readiness";
import { WATTFOX, WATTFOX_TEMPLATE } from "../shared/wattfox";
import { hasCredentials, refusalText } from "./live-readiness";

/**
 * Version 419 (01.12., Live-Start): „Leads kommen über Gespräche rein, die Einarbeitung ist an, eine Mitarbeiterin hört zu 100 % an und gibt frei –
 * danach sollen die Leads automatisch zu Wattfox. Kontrolliere das alles nochmal, das muss sitzen.“
 *  1. Startklar? – der ganze Weg mit den echten Einstellungen (shared/live-readiness.ts, Gespräche → Dialer & Bewertung → Anbindung).
 *  2. Nach der Freigabe: erst die Angaben aus dem Gespräch, dann ausliefern; klappt es gerade nicht, merkt sich der Lead die Bestellung und
 *     der Zeitplaner versucht es wieder (bis v418 blieb er liegen).
 *  3. Hinweise über den Leads: „keine aktive Bestellung“ statt „keine Lieferkette“; alle Kategorien einer Bestellung; Leads aus Gesprächen
 *     liefert bei „Sofort ausliefern“ die Freigabe selbst aus – dafür keine Aufforderung „Automation einrichten“.
 * Der ganze Weg mit Datenbank steht im Ablauf-Test („v419.“), die Oberfläche im Vorschau-Test (client/src/demo/__tests__/v419.test.tsx).
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const NOW = new Date("2026-12-02T09:30:00Z"); // Mittwoch, 10:30 in Berlin
const base = (): ReadinessInput => ({
  now: NOW,
  config: { enabled: true, autoDeliver: true, trainingMode: true, trainingSince: new Date("2026-12-01T08:00:00Z"), transcriptionReady: true },
  lastCallAt: new Date("2026-12-02T09:10:00Z"), callsToday: 12,
  qualityMembers: ["Lena Lauscher"],
  campaigns: [{ name: "FB PV & WP - FOX", calls: 40, buyerUserId: 7, categories: [{ categoryId: 1, leads: 9 }, { categoryId: 2, leads: 3 }] }],
  buyers: [{ userId: 7, membershipId: 70, label: "Sonnenfeld GmbH", active: true }],
  categories: [{ id: 1, name: "Photovoltaik" }, { id: 2, name: "Wärmepumpe" }],
  orders: [{ id: 5, number: "ORD-5", name: "Sonnenfeld live", status: "aktiv", buyerUserId: 7, categoryIds: [1, 2], active: true, startsAt: new Date("2026-11-30T00:00:00Z"), endsAt: null, deliveryDays: ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"], quantity: 500, ongoing: true, delivered: 12 }],
  endpoints: [
    { id: 11, membershipId: 70, categoryId: 1, enabled: true, url: WATTFOX.liveLeadsUrl, bodyTemplate: WATTFOX_TEMPLATE, credentials: true },
    { id: 12, membershipId: 70, categoryId: 2, enabled: true, url: WATTFOX.liveLeadsUrl, bodyTemplate: WATTFOX_TEMPLATE, credentials: true },
  ],
  lastEvents: [{ endpointId: 11, ok: true, at: new Date("2026-12-02T08:00:00Z"), text: "angenommen" }],
});
const row = (result: ReturnType<typeof liveReadiness>, category: string) => result.campaigns[0].rows.find((item) => item.category === category)!;

describe("Version 419 – Startklar?", () => {
  it("alles eingerichtet: startklar – jeder Schritt mit Haken", () => {
    const result = liveReadiness(base());
    expect(result.ready).toBe(true); expect(result.summary).toBe("Startklar: Jeder Schritt passt.");
    expect(result.items.map((item) => [item.key, item.tone])).toEqual([["dialer", "ok"], ["text", "ok"], ["training", "ok"], ["quality", "ok"], ["deliver", "ok"]]);
    expect(result.items.find((item) => item.key === "dialer")!.detail).toBe("Letztes Gespräch: heute 10:10 · heute 12.");
    expect(result.campaigns[0]).toMatchObject({ name: "FB PV & WP - FOX", buyer: "Sonnenfeld GmbH", buyerTone: "ok", buyerText: "Leads gehen nur an Sonnenfeld GmbH." });
    expect(row(result, "Photovoltaik")).toMatchObject({ orderTone: "ok", orderText: "Bestellung ORD-5 „Sonnenfeld live“ nimmt Leads.", endpointTone: "ok", endpointText: "Wattfox live – letzte Übergabe heute 09:00 angenommen.", endpoint: { id: 11, membershipId: 70, kind: "wattfox-live", credentials: true } });
    expect(row(result, "Wärmepumpe")).toMatchObject({ endpointTone: "ok", endpointText: "Wattfox live – noch keine Übergabe." });
  });

  it("was fehlt, steht mit Kreuz da – und was zu tun ist", () => {
    const off = liveReadiness({ ...base(), config: { ...base().config, autoDeliver: false } });
    expect(off.ready).toBe(false); expect(off.summary).toBe("Noch nicht startklar: ein Punkt fehlt.");
    expect(off.items.find((item) => item.key === "deliver")).toMatchObject({ tone: "fail", title: "Freigegebene Leads: Nur empfangen" });
    const noOrder = liveReadiness({ ...base(), orders: [] });
    expect(row(noOrder, "Photovoltaik")).toMatchObject({ orderTone: "fail", orderText: "Keine aktive Bestellung von Sonnenfeld GmbH mit „Photovoltaik“ – freigegebene Leads bleiben liegen." });
    const onlyPv = liveReadiness({ ...base(), orders: [{ ...base().orders[0], categoryIds: [1] }] });
    expect(row(onlyPv, "Wärmepumpe").orderTone).toBe("fail"); expect(row(onlyPv, "Photovoltaik").orderTone).toBe("ok");
    const test = liveReadiness({ ...base(), endpoints: base().endpoints.map((item) => ({ ...item, url: WATTFOX.leadsUrl })) });
    expect(row(test, "Photovoltaik")).toMatchObject({ endpointTone: "fail", endpoint: { kind: "wattfox-test" } }); expect(row(test, "Photovoltaik").endpointText).toContain("Testumgebung von Wattfox");
    const noLogin = liveReadiness({ ...base(), endpoints: base().endpoints.map((item) => ({ ...item, credentials: false })) });
    expect(row(noLogin, "Photovoltaik").endpointText).toBe("Zugangsdaten fehlen (Benutzername und Passwort beim Käufer unter „Integration“).");
    const noEndpoint = liveReadiness({ ...base(), endpoints: [base().endpoints[0]] });
    expect(row(noEndpoint, "Wärmepumpe")).toMatchObject({ endpointTone: "fail", endpointText: "Sonnenfeld GmbH hat für „Wärmepumpe“ keine eingeschaltete Schnittstelle (Kunden → Sonnenfeld GmbH → „Integration“)." });
    const dialerOff = liveReadiness({ ...base(), config: { ...base().config, enabled: false, transcriptionReady: false } });
    expect(dialerOff.items.filter((item) => item.tone === "fail").map((item) => item.key)).toEqual(["dialer", "text"]);
  });

  it("Hinweise (Ausrufezeichen) halten den Start nicht auf", () => {
    const refused = liveReadiness({ ...base(), lastEvents: [{ endpointId: 11, ok: false, at: new Date("2026-12-02T08:05:00Z"), text: "HTTP 400: 4032: Sorry, we already know this lead" }] });
    expect(refused.ready).toBe(true); expect(refused.summary).toBe("Startklar – ein Hinweis unten.");
    expect(row(refused, "Photovoltaik")).toMatchObject({ endpointTone: "warn", endpointText: "Wattfox live: letzte Übergabe heute 09:05 abgelehnt – HTTP 400: 4032: Sorry, we already know this lead" });
    const noBuyer = liveReadiness({ ...base(), campaigns: [{ ...base().campaigns[0], buyerUserId: null }] });
    expect(noBuyer.campaigns[0]).toMatchObject({ buyerTone: "warn", buyerText: "Kein Käufer festgelegt – die Leads gehen an jede passende Bestellung." });
    const noQuality = liveReadiness({ ...base(), qualityMembers: [] }); expect(noQuality.items.find((item) => item.key === "quality")!.tone).toBe("warn");
    const trainingOff = liveReadiness({ ...base(), config: { ...base().config, trainingMode: false }, qualityMembers: [] });
    expect(trainingOff.items.find((item) => item.key === "training")!.tone).toBe("info"); expect(trainingOff.items.find((item) => item.key === "quality")!.tone).toBe("info");
    expect(liveReadiness({ ...base(), campaigns: [] }).items.at(-1)).toMatchObject({ key: "campaigns", tone: "warn" });
  });

  it("Bestellung: ausgeschaltet, noch nicht gestartet, beendet, Menge erreicht, heute kein Liefertag", () => {
    const order = base().orders[0];
    expect(orderHold(order, NOW)).toBeNull();
    expect(orderHold({ ...order, status: "pausiert" }, NOW)).toEqual({ tone: "fail", text: "Bestellung ORD-5 ist pausiert" });
    expect(orderHold({ ...order, active: false }, NOW)).toEqual({ tone: "fail", text: "Bestellung ORD-5 ist ausgeschaltet" });
    expect(orderHold({ ...order, startsAt: new Date("2026-12-05T08:00:00Z") }, NOW)).toEqual({ tone: "fail", text: "Bestellung ORD-5 startet erst am 05.12.2026" });
    expect(orderHold({ ...order, ongoing: false, endsAt: new Date("2026-12-01T08:00:00Z") }, NOW)).toEqual({ tone: "fail", text: "Bestellung ORD-5 endete am 01.12.2026" });
    expect(orderHold({ ...order, ongoing: false, quantity: 12 }, NOW)).toEqual({ tone: "fail", text: "Bestellung ORD-5: Menge erreicht (12 von 12)" });
    expect(orderHold({ ...order, deliveryDays: ["Montag", "Dienstag", "Donnerstag", "Freitag"] }, NOW)).toEqual({ tone: "warn", text: "Bestellung ORD-5: heute (Mittwoch) kein Liefertag – Freigaben von heute gehen am nächsten Liefertag raus" });
  });

  it("nur ja/nein zu den Zugangsdaten – nie ein Wert; kurze Gründe aus der Antwort", () => {
    expect(hasCredentials({ bodyTemplate: null, authEnabled: false, authConfigEncrypted: null })).toBe(true); // andere Schnittstellen: was eingetragen ist
    expect(hasCredentials({ bodyTemplate: WATTFOX_TEMPLATE, authEnabled: false, authConfigEncrypted: null })).toBe(false);
    expect(refusalText(400, '{"status":"error","error":"4032: Sorry, we already know this lead"}')).toBe("HTTP 400: 4032: Sorry, we already know this lead");
    expect(refusalText(null, "fetch failed")).toBe("keine Antwort: fetch failed");
    const server = read("./live-readiness.ts"); expect(server).not.toMatch(/\.insert\(|\.update\(|sendToEndpoint|handOver/);
  });

  it("Server, Vorschau und Oberfläche", () => {
    expect(read("./routers.ts")).toContain('liveReadiness: leadopsProcedure.query(async ({ ctx }) => { const tenant = await requireTenant(ctx.user.id);');
    expect(read("../client/src/demo/" + "back" + "end.ts")).toContain('"leadops.liveReadiness": () => {');
    const ui = read("../client/src/components/CallQaWorkspace.tsx"); expect(ui).toContain("<LiveReadiness />\n        <DialerIntake />");
    const box = read("../client/src/components/LiveReadiness.tsx"); expect(box).toContain("Startklar für den Live-Betrieb?"); expect(box).toContain('row.endpoint?.kind === "wattfox-live"'); // „Anmeldung prüfen“ nur bei Wattfox live (sendet keinen Lead)
    expect(read("../shared/quality-role.ts")).not.toContain("liveReadiness"); // die Qualitätskontrolle sieht es nicht
    // nur Inhaber und Admins (wie die Einstellungen der Gespräche): Käufer, Bestellungen und Schnittstellen stehen darin
    const routers = read("./routers.ts");
    for (const list of ["const RESTRICTED_QUERIES = new Set([", "const ADMIN_ONLY_QUERIES = new Set(["]) { const line = routers.slice(routers.indexOf(list)).split("\n")[0]; expect(line).toContain('"liveReadiness"'); }
  });
});

describe("Version 419 – nach der Freigabe", () => {
  const qa = read("./call-qa.ts");
  it("erst die Angaben aus dem Gespräch, dann Regeln und Auslieferung", () => {
    expect(qa).toContain("const fill = input.decision === \"freigegeben\" ? await fillApprovedLead(db, tenantId, lead.id, call.id, userId, 12_000) : null;");
    expect(qa).toContain("const waitForFields = Boolean(fill && !fill.done && config.autoDeliver);");
    expect(qa).toContain("{ deferRules: waitForFields }");
    expect(qa).toContain("void fill!.work.then(forward)");
    expect(qa).toContain("Auslieferung wartet: Die Angaben aus dem Gespräch werden noch übernommen – danach geht der Lead von selbst an die passende Bestellung.");
    expect(qa).toContain("if (rulesDue && !options.deferRules) await triggerLeadAutomations(");
  });
  it("klappt es gerade nicht, wartet der Lead auf seine Bestellung – der Zeitplaner versucht es wieder", () => {
    expect(qa).toContain("await queueForOrder(db, tenantId, leadId, result.orderId ?? null, actorUserId);");
    expect(qa).toContain("await queueForOrder(db, tenantId, leadId, null, actorUserId);");
    expect(qa).toContain('if (!lead || lead.kind !== "verkauf" || !["genehmigt", "vorab_abgelehnt"].includes(lead.status)) return null;'); // keine Dublette, nichts schon Ausgeliefertes
    expect(qa).toContain("order = candidates.length === 1 ? candidates[0] : null;"); // nur, wenn die Bestellung eindeutig ist
    expect(read("./delivery-scheduler.ts")).toContain('inArray(leads.status, ["neu", "genehmigt", "vorab_abgelehnt"]), sql`JSON_EXTRACT(${leads.metadata}, \'$.assignedOrderId\') IS NOT NULL`');
  });
});

describe("Version 419 – Hinweise über den Leads", () => {
  it("„keine aktive Bestellung“; Leads aus Gesprächen liefert die Freigabe selbst aus", () => {
    const names = (id: number) => ({ 1: "Photovoltaik", 2: "Wärmepumpe" } as Record<number, string>)[id];
    expect(hintText({ kind: "keine_kette", leads: 2, categories: ["Fenster"], categoryIds: [3] }).text).toBe("2 freigegebene Leads können nicht raus: Für „Fenster“ gibt es keine aktive Bestellung.");
    const waiting = [{ categoryId: 1, count: 4, fromCalls: 4 }, { categoryId: 2, count: 3, fromCalls: 1 }];
    expect(overviewHints({ waiting, categoryName: names, deliverable: [1, 2], automatic: [], problems: 0 }).map((hint) => [hint.kind, hint.leads])).toEqual([["nicht_von_selbst", 7]]);
    expect(overviewHints({ waiting, categoryName: names, deliverable: [1, 2], automatic: [], problems: 0, callsDeliverThemselves: true }).map((hint) => [hint.kind, hint.leads, hint.categories])).toEqual([["nicht_von_selbst", 2, ["Wärmepumpe"]]]);
    expect(overviewHints({ waiting: [{ categoryId: 1, count: 4, fromCalls: 4 }], categoryName: names, deliverable: [], automatic: [], problems: 0, callsDeliverThemselves: true }).map((hint) => hint.kind)).toEqual(["keine_kette"]); // ohne Bestellung bleibt es dabei
    expect(read("./routers.ts")).toContain("callsDeliverThemselves: Boolean((await db.select({ autoDeliver: callQaConfigs.autoDeliver })");
    expect(read("./routers.ts")).toContain("...orderRows.flatMap((row) => [row.categoryId, ...(Array.isArray(row.categoryIds)");
  });
  it("die Hilfe erklärt „Startklar?“ und was nach der Freigabe passiert", () => {
    const answer = helpAnswer("Sind wir startklar?");
    expect(answer).toContain("Startklar? (seit Version 419)"); expect(answer).toContain("Nach der Freigabe (seit Version 419)");
  });
});
