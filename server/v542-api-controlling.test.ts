import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NOT_POSSIBLE_PREFIX, NO_RETRY_NOTE } from "../shared/api-errors";
import { HELP_TOPICS } from "../shared/help-knowledge";
import { NOT_DELIVERED_KINDS, NOT_DELIVERED_LIMIT, approvedAtOf, isDeliveryNote, notDeliveredOverview, notDeliveredReason, sinceDays, type NotDeliveredRow } from "../shared/not-delivered";

/**
 * Version 542 – „API Controlling“. Wünsche vom 22.12.: 15:10 „bau das Dashboard bzgl. Integrationsgesundheit und API-Fehler wieder um, wie es vorher war … die
 * nicht ausgelieferten bei API-Fehler als extra Menü … wie beim Dashboard … API-Fehler, nicht ausgeliefert, fehlgeschlagene Gespräche. Überall mit Erklärung,
 * wieso was nicht raus geht … benenne den Menüpunkt um in API Controlling“ – 15:14 „die Prozentanzeige kann weg, ansonsten das Design genau so beibehalten“.
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const base = { problem: null, retry: null, notes: [] as Array<{ note: string }>, categoryName: "Photovoltaik", hasActiveDelivery: true, autoDeliver: true, fromCall: false };

describe("Version 542 – API Controlling", () => {
  it("Grund aus einem offenen API-Fehler – Fehler beim Käufer, kein Käufer oder keine Auslieferung; steht auch unter „API-Fehler“", () => {
    const problem = { kind: "daten", title: "Die E-Mail-Adresse fehlt.", advice: "Vor dem Ausliefern nachtragen.", detail: null, parts: [] };
    expect(notDeliveredReason({ ...base, problem })).toEqual({ kind: "api_fehler", title: "Die E-Mail-Adresse fehlt.", detail: null, parts: [], todo: "Vor dem Ausliefern nachtragen.", inApiErrors: true });
    expect(notDeliveredReason({ ...base, problem: { ...problem, kind: "kein_abnehmer", parts: [{ who: "Beispiel Solar", why: "Die PLZ liegt nicht in seinem Gebiet" }] } })).toMatchObject({ kind: "kein_kaeufer", parts: [{ who: "Beispiel Solar", why: "Die PLZ liegt nicht in seinem Gebiet" }], inApiErrors: true });
    expect(notDeliveredReason({ ...base, problem: { ...problem, kind: "einrichtung" } }).kind).toBe("keine_auslieferung");
  });

  it("Geplanter neuer Versuch – nicht für Kombi-Leads (die stehen gar nicht in der Liste)", () => {
    expect(notDeliveredReason({ ...base, retry: { kind: "technik", short: "neuer Versuch alle 2½ Std.", long: "Der Lead kam nicht an – die Software versucht es alle 2½ Stunden." } })).toMatchObject({ kind: "neuer_versuch", title: "Neuer Versuch geplant (alle 2½ Std.)", detail: "Der Lead kam nicht an – die Software versucht es alle 2½ Stunden." });
    expect(notDeliveredReason({ ...base, retry: { kind: "kombi", short: "Kombi · ab Di, 29.12.", long: "…" } }).kind).toBe("nur_freigegeben");
  });

  it("Grund aus dem Lead-Log seit der Freigabe: wartet auf seine Auslieferung, Käufer hat abgelehnt, kein Käufer nahm ihn (je Käufer der Grund), Auslieferung nicht möglich", () => {
    expect(notDeliveredReason({ ...base, notes: [{ note: "Wartet auf Auslieferung ORD-1001: Die Software versucht es von selbst wieder – sobald die Auslieferung den Lead nehmen kann." }] })).toMatchObject({ kind: "wartet", title: "Wartet auf die Auslieferung ORD-1001" });
    const noBuyer = "Auslieferung ohne Abnehmer: Beispiel Solar: Geo-Targeting: PLZ passt nicht; Muster Energie: Tageshöchstgrenze erreicht";
    expect(notDeliveredReason({ ...base, notes: [{ note: noBuyer }] })).toMatchObject({ kind: "kein_kaeufer", title: "Kein Käufer hat den Lead genommen.", parts: [{ who: "Beispiel Solar", why: "Die PLZ liegt nicht in seinem Gebiet" }, { who: "Muster Energie", why: "Die Tagesgrenze der Kette ist erreicht" }] });
    expect(notDeliveredReason({ ...base, notes: [{ note: `${NO_RETRY_NOTE} Stimmt eine Angabe nicht: berichtigen …` }, { note: noBuyer }] })).toMatchObject({ kind: "abgelehnt", parts: [{ who: "Beispiel Solar" }, { who: "Muster Energie" }] });
    expect(notDeliveredReason({ ...base, notes: [{ note: `${NOT_POSSIBLE_PREFIX}Keine aktive Lieferkette mit Stop für diese Lead-Kategorie verfügbar.` }] })).toMatchObject({ kind: "keine_auslieferung", title: "Für diese Kategorie gibt es keine aktive Lieferkette.", detail: "Für die Kategorie gibt es keine eingeschaltete Auslieferung." });
    expect(notDeliveredReason({ ...base, notes: [{ note: "Auslieferung nach der Freigabe nicht möglich: Die zugeordnete Auslieferung ORD-7 nimmt keine Leads der Kategorie „Fenster“ – bitte in der Auslieferung die Kategorie ergänzen." }] })).toMatchObject({ kind: "nicht_moeglich", title: "Die Auslieferung konnte nicht starten.", parts: [] });
    expect(notDeliveredReason({ ...base, notes: [{ note: "Status geändert" }] }).kind).toBe("nur_freigegeben"); // ein anderer Vermerk sagt nichts übers Ausliefern
    expect(isDeliveryNote("API-Fehler als erledigt abgehakt")).toBe(false); expect(isDeliveryNote("Auslieferung ORD-9 nach 3 Versuchen aufgegeben")).toBe(true);
  });

  it("Nie versucht: keine eingeschaltete Auslieferung für die Kategorie – oder nur freigegeben (bei „nur empfangen“ sagt es das)", () => {
    expect(notDeliveredReason({ ...base, hasActiveDelivery: false })).toMatchObject({ kind: "keine_auslieferung", title: "Keine eingeschaltete Auslieferung für „Photovoltaik“" });
    expect(notDeliveredReason(base)).toMatchObject({ kind: "nur_freigegeben", title: "Nur freigegeben – noch nicht losgeschickt", detail: "Er wurde freigegeben, aber nie an eine Auslieferung geschickt – zum Beispiel von Hand auf „Freigegeben“ gesetzt." });
    expect(notDeliveredReason({ ...base, fromCall: true, autoDeliver: false }).detail).toContain("„nur empfangen“");
  });

  it("Freigegeben seit … – der neueste Wechsel nach „Freigegeben“; die ältesten zuerst, Zahlen je Grund", () => {
    const created = new Date("2026-12-01T08:00:00Z");
    expect(approvedAtOf([{ previousStatus: "neu", nextStatus: "genehmigt", at: "2026-12-02T09:00:00Z" }, { previousStatus: "genehmigt", nextStatus: "genehmigt", at: "2026-12-05T09:00:00Z" }, { previousStatus: "reklamiert", nextStatus: "genehmigt", at: "2026-12-04T10:00:00Z" }], created).toISOString()).toBe("2026-12-04T10:00:00.000Z");
    expect(approvedAtOf([], created)).toEqual(created);
    expect([sinceDays(0), sinceDays(1), sinceDays(14)]).toEqual(["seit heute", "seit gestern", "seit 14 Tagen"]);
    const row = (id: number, approvedAt: string, kind: NotDeliveredRow["reason"]["kind"]): NotDeliveredRow => ({ leadId: id, publicId: `P${id}`, name: `Lea ${id}`, categoryId: 1, categoryName: "Photovoltaik", supplierName: null, createdAt: approvedAt, approvedAt, days: id, reason: { kind, title: "t", detail: null, parts: [], todo: "", inApiErrors: false } });
    const view = notDeliveredOverview([row(2, "2026-12-10T00:00:00.000Z", "wartet"), row(9, "2026-12-03T00:00:00.000Z", "nur_freigegeben"), row(4, "2026-12-08T00:00:00.000Z", "nur_freigegeben")], 3);
    expect(view.rows.map((item) => item.leadId)).toEqual([9, 4, 2]); expect(view.counts).toEqual({ wartet: 1, nur_freigegeben: 2 }); expect(view).toMatchObject({ total: 3, oldestDays: 9, kombiWaiting: 3 });
    expect(NOT_DELIVERED_LIMIT).toBe(500); expect(NOT_DELIVERED_KINDS.map((item) => item.kind)).toEqual(["api_fehler", "kein_kaeufer", "nicht_moeglich", "abgelehnt", "keine_auslieferung", "nur_freigegeben", "neuer_versuch", "wartet"]);
  });

  it("Menü, Reiter, Server, Vorschau, Hilfe: „API Controlling“ mit API-Fehler · Nicht ausgeliefert · Fehlgeschlagene Gespräche; nur intern", () => {
    const shell = read("../client/src/components/FluxoraWorkspace.tsx");
    expect(shell).toContain('PAGE_LABELS["API-Fehler"] = "API Controlling";'); expect(shell).toContain(': page === "API-Fehler" ? <ApiControllingWorkspace /> :');
    const page = read("../client/src/components/ApiControllingWorkspace.tsx");
    expect(Array.from(page.slice(page.indexOf("const TABS"), page.indexOf("/** alte Adressen")) /* v581: nur die Kästen, nicht die Teile der Nachlieferung */.matchAll(/\{ key: "(\w+)", label: "([^"]+)"/g)).map((match) => `${match[1]}:${match[2]}`)).toEqual(["fehler:API-Fehler", "nicht_ausgeliefert:Nicht ausgeliefert", "nachlieferung:Nachlieferung" /* v581: „Kontingent voll“ (v560) + „Tracking“ (v576) */, "gespraeche:Fehlgeschlagene Gespräche"]);
    expect(page).toContain('<nav className="ac-areas" role="tablist" aria-label="Bereiche von API Controlling">'); // v568: große Kästen statt Reiter im Kopf expect(page).toContain("<h1>API Controlling</h1>");
    expect(page).toContain('url.searchParams.set("reiter", next)'); expect(page).toContain("const notDelivered = trpc.leadops.leadsOverview.useQuery(");
    expect(read("../client/src/components/ApiErrorsWorkspace.tsx")).toContain("return head ? head(actions) : <header");
    const routers = read("./routers.ts");
    expect(routers).toContain('    notDeliveredLeads: leadopsProcedure.query(async ({ ctx }) => {'); expect(routers).toContain('if (partnerScopeOf(tenant)) throw new TRPCError({ code: "FORBIDDEN", message: "Diese Übersicht ist nur intern sichtbar." });');
    expect(read("./not-delivered.ts")).toContain('eq(leads.kind, "verkauf"), eq(leads.status, "genehmigt"), notHeld'); // wie die Kachel unter „Leads“
    expect(read("../client/src/demo/not-delivered.ts")).toContain('"leadops.notDeliveredLeads"');
    const help = HELP_TOPICS.find((item) => item.id === "api-controlling-542")!; expect(help).toBeTruthy(); expect(help.keys.test("api controlling")).toBe(true); expect(help.keys.test("warum geht der lead nicht raus")).toBe(true);
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 542: „API Controlling“"));
    expect(block.length).toBeGreaterThan(200); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it("Dashboard: Integrationsgesundheit wieder neben dem Lead-Verlauf; unter „Ausgelieferte Leads“ keine Prozentzahl mehr unter der Zahl – die Linie bleibt", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).not.toContain("dashboard-gesundheit"); expect(dashboard).toContain('<section id="dashboard-stundenverlauf" className="analytics-grid mt-4">');
    expect(dashboard).toContain('<b className="db-cust-money">{currency(row.amount)}</b>'); expect(dashboard).not.toContain("data-share="); // v570: rechts je Kunde sein Geld, ohne Prozentzahl
    expect(dashboard).toContain("const arrived = whomArrived(row.name);"); // v581: in der Zeile „validiert/offen · angekommen“; v558: statt der Linie „… % angekommen“ (Wunsch vom 26.12.)
    expect(read("../client/src/bausteine.css")).not.toContain("content:attr(data-share)");
  });
});
