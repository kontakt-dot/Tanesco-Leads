import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { liveReadiness, type ReadinessInput } from "../shared/live-readiness";
import { WATTFOX, WATTFOX_TEMPLATE } from "../shared/wattfox";

/**
 * Version 420 (01.12., beim Ansehen von „Startklar?“ mit vielen Kampagnen): Eine Kampagne, die noch nicht verkauft wird (keine Bestellung),
 * machte das Urteil oben rot – obwohl der Weg für die Wattfox-Kampagne passte. Jetzt:
 *  - jede Kampagne hat ihr eigenes Urteil („Startklar“, „Startklar mit Hinweis“, „Fehlt etwas“), Kampagnen mit festem Käufer stehen oben;
 *  - oben: „Startklar für „…“ – bei „…“ fehlt noch etwas.“ (orange), rot nur, wenn ein Schritt für alle fehlt oder keine Kampagne passt;
 *  - ohne Bestellung und ohne Käufer kein zweites Kreuz bei der Schnittstelle („Zeigt sich, sobald es eine Bestellung gibt.“);
 *  - Gespräche des eigenen Vertriebs (Kaltakquise, Leads „vertrieb“) zählen nicht; eine Kampagne mit festem Käufer steht auch ohne
 *    Gespräch da – mit dem Hinweis, dass sie im Dialer vielleicht anders heißt (dann gilt ihr Käufer nicht).
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const NOW = new Date("2026-12-02T09:30:00Z");
const ALL_DAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const base = (): ReadinessInput => ({
  now: NOW,
  config: { enabled: true, autoDeliver: true, trainingMode: true, trainingSince: new Date("2026-12-01T08:00:00Z"), transcriptionReady: true },
  lastCallAt: new Date("2026-12-02T09:10:00Z"), callsToday: 12,
  qualityMembers: ["Lena Lauscher"],
  campaigns: [
    { name: "PV Herbst offen", calls: 80, buyerUserId: null, categories: [{ categoryId: 3, leads: 4 }] }, // noch nicht verkauft: keine Bestellung für Fenster
    { name: "FB PV - FOX", calls: 40, buyerUserId: 7, categories: [{ categoryId: 1, leads: 9 }] },
  ],
  buyers: [{ userId: 7, membershipId: 70, label: "Sonnenfeld GmbH", active: true }],
  categories: [{ id: 1, name: "Photovoltaik" }, { id: 3, name: "Fenster" }],
  orders: [{ id: 5, number: "ORD-5", name: "Sonnenfeld live", status: "aktiv", buyerUserId: 7, categoryIds: [1], active: true, startsAt: null, endsAt: null, deliveryDays: ALL_DAYS, quantity: 500, ongoing: true, delivered: 12 }],
  endpoints: [{ id: 11, membershipId: 70, categoryId: 1, enabled: true, url: WATTFOX.liveLeadsUrl, bodyTemplate: WATTFOX_TEMPLATE, credentials: true }],
  lastEvents: [{ endpointId: 11, ok: true, at: new Date("2026-12-02T08:00:00Z"), text: "angenommen" }],
});

describe("Version 420 – „Startklar?“ urteilt je Kampagne", () => {
  it("eine Kampagne ohne Bestellung macht die Wattfox-Kampagne nicht rot – oben orange mit beiden Namen", () => {
    const result = liveReadiness(base());
    expect(result.campaigns.map((item) => item.name)).toEqual(["FB PV - FOX", "PV Herbst offen"]); // fester Käufer zuerst, auch mit weniger Gesprächen
    expect(result.campaigns.map((item) => [item.state, item.stateText])).toEqual([["ok", "Startklar"], ["fail", "Fehlt etwas"]]);
    expect(result).toMatchObject({ ready: true, state: "warn", summary: "Startklar für „FB PV - FOX“ – bei „PV Herbst offen“ fehlt noch etwas." });
    // keine doppelte Lücke: ohne Bestellung und ohne Käufer ist die Schnittstelle noch offen (Info), nicht ein zweites Kreuz
    expect(result.campaigns[1].rows[0]).toMatchObject({ orderTone: "fail", endpointTone: "info", endpointText: "Zeigt sich, sobald es eine Bestellung gibt.", endpoint: null });
  });

  it("alles passt: grün wie bisher; fehlt ein Schritt für alle: rot wie bisher", () => {
    const fine = liveReadiness({ ...base(), campaigns: [base().campaigns[1]] });
    expect(fine).toMatchObject({ ready: true, state: "ok", summary: "Startklar: Jeder Schritt passt." }); expect(fine.campaigns[0].note).toBeNull();
    const off = liveReadiness({ ...base(), config: { ...base().config, autoDeliver: false } });
    expect(off).toMatchObject({ ready: false, state: "fail", summary: "Noch nicht startklar: ein Punkt fehlt." });
  });

  it("passt bei keiner Kampagne der Weg bis zum Käufer: rot, mit dem Namen", () => {
    const one = liveReadiness({ ...base(), campaigns: [base().campaigns[1]], endpoints: [{ ...base().endpoints[0], url: WATTFOX.leadsUrl }] }); // Testumgebung
    expect(one).toMatchObject({ ready: false, state: "fail", summary: "Noch nicht startklar: Bei der Kampagne „FB PV - FOX“ passt der Weg bis zum Käufer." });
    const two = liveReadiness({ ...base(), endpoints: [{ ...base().endpoints[0], credentials: false }] });
    expect(two).toMatchObject({ ready: false, state: "fail", summary: "Noch nicht startklar: Bei keiner der 2 Kampagnen passt der Weg bis zum Käufer." });
  });

  it("mehrere startklar, mehrere nicht: Namen bis zwei, sonst die Zahl", () => {
    const extra = (name: string, buyerUserId: number | null, categoryId: number) => ({ name, calls: 5, buyerUserId, categories: [{ categoryId, leads: 1 }] });
    const result = liveReadiness({ ...base(), campaigns: [...base().campaigns, extra("FB PV - FOX 2", 7, 1), extra("Fenster Nord", null, 3), extra("Fenster Süd", null, 3)] });
    expect(result.summary).toBe("Startklar für „FB PV - FOX“ und „FB PV - FOX 2“ – bei 3 weiteren Kampagnen fehlt noch etwas.");
    const many = liveReadiness({ ...base(), campaigns: [base().campaigns[1], extra("A", 7, 1), extra("B", 7, 1), base().campaigns[0]] });
    expect(many.summary).toBe("Startklar für 3 Kampagnen – bei „PV Herbst offen“ fehlt noch etwas.");
  });

  it("Kampagne mit festem Käufer, aber ohne Gespräch: Hinweis – heißt sie im Dialer anders?", () => {
    const result = liveReadiness({ ...base(), campaigns: [{ name: "Wattfox Neu", calls: 0, buyerUserId: 7, categories: [{ categoryId: 1, leads: 0 }] }] });
    expect(result.campaigns[0]).toMatchObject({ state: "warn", stateText: "Startklar mit Hinweis", note: { tone: "warn" } });
    expect(result.campaigns[0].note!.text).toBe("Noch kein Gespräch unter diesem Namen in den letzten 14 Tagen. Kommt die Kampagne aus dem Dialer genau so an? Sonst gilt der Käufer nicht (Gespräche → „Einstellen“ → „Kampagnen vom Dialer“).");
    expect(result).toMatchObject({ ready: true, state: "ok", summary: "Startklar – ein Hinweis unten." });
  });

  it("Bestellung ohne Käufer: das Kreuz sagt, was fehlt", () => {
    const result = liveReadiness({ ...base(), campaigns: [base().campaigns[0]], orders: [{ ...base().orders[0], id: 6, number: "ORD-6", buyerUserId: null, categoryIds: [3] }] });
    expect(result.campaigns[0].rows[0]).toMatchObject({ orderTone: "ok", endpointTone: "fail", endpointText: "Bestellung ORD-6 hat keinen Käufer – an wen soll sie liefern? (Bestellungen → Bestellung → Käufer)" });
  });

  it("Server, Vorschau und Oberfläche: eigener Vertrieb zählt nicht, Kampagnen mit Käufer auch ohne Gespräch, Urteil je Kampagne", () => {
    const server = read("./live-readiness.ts");
    expect(server).toContain('const ownSales = new Set(leadRows.filter((row) => row.kind === "vertrieb").map((row) => row.id));');
    expect(server).toContain("if (row.leadId && ownSales.has(row.leadId)) continue;");
    expect(server).toContain("for (const row of campaignRows) if (row.buyerUserId && !byCampaign.has(campaignKey(row.name)))");
    const demo = read("../client/src/demo/" + "back" + "end.ts");
    expect(demo).toContain('if (row.leadId && T().leads.find((lead) => lead.id === row.leadId)?.kind === "vertrieb") continue;');
    expect(demo).toContain("for (const row of T().callQaCampaigns.filter((item) => item.buyerUserId))");
    const ui = read("../client/src/components/LiveReadiness.tsx");
    expect(ui).toContain('<span className={`lr-chip is-${campaign.state}`}><ToneIcon tone={campaign.state} />{campaign.stateText}</span>');
    expect(ui).toContain('state === "ok" ? "is-ready" : state === "warn" ? "is-partial" : "is-open"');
    expect(read("../client/src/gespraeche.css")).toContain(".lr.is-partial{");
    expect(helpAnswer("Sind wir startklar?")).toContain("Seit Version 420 hat jede Kampagne ihr eigenes Urteil");
  });
});
