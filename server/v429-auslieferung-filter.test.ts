import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { isOrderChainName, orderChainName } from "../shared/order-chain";
import { isBuyerAccount } from "../shared/member-label";
import { milestoneBadges, milestoneTier, rewardOf } from "../shared/call-training";
import { callBarOfRange, callBarRange, callBarStart, callRangeOfBar, type CallBar } from "../client/src/lib/callBar";
import { withoutChainAction } from "../client/src/components/AutomationWorkspace";
import { deleteQuestion } from "../client/src/components/RawDataWorkspace";
import { computeOrderDistribution, UNORDERED_NAME } from "./statistics";

/**
 * Version 429 (02.12.) – Wünsche:
 *  „passe hier alles an, nicht mehr Bestellung, sondern das Wort Auslieferung soll überall stehen“ · „benenne es um in Auslieferung zuordnen“ ·
 *  „hier nochmal updaten – Lieferketten gibt es ja nicht mehr“ · „bau hier den Filter ein wie beim Dashboard mit Zeitraum und Lead-Kategorien – 1 zu 1 gleich“ ·
 *  „ich kann die Rohdaten hier nicht löschen, wieso?“ · „513 Anfragen – es waren doch nicht so viele?“ · „hier sollen auch nur Kunden rein, keine Benutzer“ ·
 *  „mehr Etappen bis 500, 750, 1000 und immer mehr Belohnungseffekte“ · „übernimm hier immer die Profilbilder der Kundenansicht“ ·
 *  „bau hier auch die Kacheln und die Listenfunktion ein“ · „das Öffnen ist noch rot – mach es hell wie das restliche Design“ · PrePing-Reiter weg · Export-Menü überlappt.
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");
const component = (name: string) => read(`../client/src/components/${name}`);

describe("Version 429 – überall „Auslieferung“ statt „Bestellung“", () => {
  it("Menü, Formular, Übersicht, Leads und Automatisierung", () => {
    expect(component("FluxoraWorkspace.tsx")).toContain('PAGE_LABELS: Partial<Record<Page, string>> = { Bestellungen: "Auslieferung" }'); // die Adresse (?page=Bestellungen) bleibt
    const form = component("OrderWorkspace.tsx"); for (const text of ["<h1>Auslieferung</h1>", "Auslieferung speichern", "Neue Auslieferung", "Auslieferungsname"]) expect(form).toContain(text);
    expect(form).not.toMatch(/"Bestellung speichern"|>Bestellung speichern</);
    const overview = component("OrderOverview.tsx"); expect(overview).toContain("AUSLIEFERUNGSÜBERSICHT"); expect(overview).toContain("Alle Auslieferungen"); expect(overview).toContain('{list.length === 1 ? "Auslieferung" : "Auslieferungen"}');
    expect(component("AutomationWorkspace.tsx")).toContain("Auslieferung zuordnen"); expect(component("LiveLeads.tsx")).toContain('aria-label="Auslieferung auswählen"');
    expect(component("MemberDetail.tsx")).toContain('label: "Auslieferungen"'); expect(read("../shared/customer-areas.ts")).toContain('{ key: "Bestellungen", label: "Auslieferungen"');
  });
  it("Meldungen beim Ausliefern: Leadmenge, Zeitraum, Status – WattFox behält sein Wort „Bestellung“", () => {
    expect(read("./order-eligibility.ts")).toContain('"Auslieferung ist deaktiviert"'); expect(read("../shared/order-quantity.ts")).not.toContain('"Bestellmenge erreicht');
    // v502: „Bestellungen ohne Lead bei uns“ gibt es nicht mehr (Wunsch vom 13.12.: nur zählen, was über uns rausgeht) – im Text bleibt WattFox bei „Bestellung“
    expect(component("PartnerReport.tsx")).not.toContain("Bestellungen ohne Lead bei uns"); expect(component("WattfoxConnect.tsx")).toContain("bisher nur zu Bestellungen, die nicht von uns kommen");
    const help = read("../shared/help-knowledge.ts"); expect(help).toContain("WattFox ruft die Adresse auf, sobald sich bei einer Bestellung etwas ändert."); expect(help).toContain("Meldungen zu Leads, die sie geliefert hat, zählen in Tanesco Leads nicht (seit Version 502)."); expect(help).not.toContain("Auslieferungen ohne Lead bei uns");
  });
  it("Ketten: neue heißen „Auslieferung …“ – ältere „Bestellung …“ erkennt die Software weiter (nichts wird umbenannt)", () => {
    expect(orderChainName("ORD-K1")).toBe("Auslieferung ORD-K1");
    expect(isOrderChainName("Auslieferung ORD-K1", "ORD-K1")).toBe(true); expect(isOrderChainName("Bestellung ORD-K1", "ORD-K1")).toBe(true);
    expect(isOrderChainName("Bestellung ORD-K2", "ORD-K1")).toBe(false); expect(isOrderChainName("Meine Kette", "ORD-K1")).toBe(false);
  });
  it("Auslieferungsverteilung: „Manuell ausgeliefert“ – daneben „Ohne Nummer“ (nicht „Ohne Auslieferung“)", () => {
    const row = computeOrderDistribution([{ leadId: 1, orderId: null, orderNumber: null, orderName: null, buyerName: "Beispiel Solar GmbH", supplierName: "Probe-Dialer", categoryId: 1, categoryName: "Photovoltaik", categoryColor: null, chainName: null, result: "angenommen", unitPrice: 0, occurredAt: new Date("2026-12-02T10:00:00Z") }]).rows[0];
    expect(UNORDERED_NAME).toBe("Manuell ausgeliefert"); expect(row).toMatchObject({ orderName: "Manuell ausgeliefert", orderNumber: "Ohne Nummer" });
  });
  it("Hilfe: Menüpunkt und Geschichte stimmen", () => {
    const answer = helpAnswer("Wie lege ich eine neue Auslieferung an?");
    expect(answer).toContain("Auslieferung – so heißt der Menüpunkt seit Version 429"); expect(answer).toContain("Version 396 bis 428 „Bestellung“");
    expect(helpAnswer("Was heißt Leadmenge erreicht?")).toContain("Leadmenge einer Auslieferung");
  });
});

describe("Version 429 – Automatisierung ohne „Lieferkette zuordnen“", () => {
  it("die Aktion steht nicht mehr zur Wahl, auch nicht in der KI-Hilfe", () => {
    const page = component("AutomationWorkspace.tsx"); expect(page).toContain('const offeredActions = (_current?: string | null) => actions.filter((item) => item.value !== "lead_lieferkette_zuordnen");');
    const routers = read("./routers.ts"); const builder = routers.slice(routers.indexOf("const automationBuilderOutputSchema"), routers.indexOf("\n", routers.indexOf("const automationBuilderOutputSchema")));
    expect(builder).toContain("lead_bestellung_zuordnen"); expect(builder).not.toContain("lead_lieferkette_zuordnen");
  });
  it("eine geöffnete ältere Regel zeigt gleich auf die Auslieferung ihrer Kette (bei Treffer und sonst)", () => {
    const chains = [{ id: 7, orderId: 31 }, { id: 8, orderId: null }];
    expect(withoutChainAction({ actionType: "lead_lieferkette_zuordnen", actionConfig: { chainId: "7" }, falseActionType: "lead_lieferkette_zuordnen", falseActionConfig: { chainId: "8" } }, chains))
      .toEqual({ actionType: "lead_bestellung_zuordnen", actionConfig: { orderId: "31" }, falseActionType: "lead_bestellung_zuordnen", falseActionConfig: { orderId: "" } });
    const other = { actionType: "lead_freigeben", actionConfig: {} }; expect(withoutChainAction(other, chains)).toBe(other);
  });
  it("beim Start werden gespeicherte Regeln einmal umgestellt – was sie schon getan haben, bleibt", () => {
    const scheduler = read("./delivery-scheduler.ts"); expect(scheduler).toContain("convertChainRules");
    const source = read("./automation-chain-rules.ts"); expect(source).toContain('patch.actionType = "lead_bestellung_zuordnen"; patch.actionConfig = { orderId: String(orderId) };'); expect(source).toContain("kept += 1");
  });
});

describe("Version 429 – Gespräche: Filterleiste wie im Dashboard", () => {
  const now = new Date("2026-12-02T15:00:00"); const bar = (period: CallBar["period"], patch: Partial<CallBar> = {}): CallBar => ({ ...callBarStart(period, now), ...patch });
  it("Zeiträume des Dashboards → Zeiträume der Gespräche", () => {
    expect(callRangeOfBar(bar("today"), now)).toEqual({ period: "heute", from: "", to: "" }); expect(callRangeOfBar(bar("last_7"), now)).toEqual({ period: "7", from: "", to: "" });
    expect(callRangeOfBar(bar("last_two_weeks"), now)).toEqual({ period: "letzte_2_wochen", from: "", to: "" }); expect(callRangeOfBar(bar("all"), now)).toEqual({ period: "alle", from: "", to: "" });
    expect(callRangeOfBar(bar("custom", { custom: { from: "2026-11-01", to: "2026-11-15" } }), now)).toEqual({ period: "alle", from: "2026-11-01", to: "2026-11-15", open: "zwischen" });
    expect(callRangeOfBar(bar("since", { open: { since: "2026-11-20", before: "" } }), now)).toEqual({ period: "alle", from: "2026-11-20", to: "", open: "ab" });
    // „Erstellt vor 10.11.“ – der Tag zählt nicht mit: bis einschließlich 09.11.
    expect(callRangeOfBar(bar("before", { open: { since: "", before: "2026-11-10" } }), now)).toEqual({ period: "alle", from: "", to: "2026-11-09", open: "vor" });
    // noch nicht fertig gewählt (Bis vor Von, Tag fehlt): kein Filter, die Leiste sagt „Bis liegt vor Von“ bzw. „Bitte Tag wählen“
    const backwards = bar("custom", { custom: { from: "2026-11-15", to: "2026-11-01" } }); expect(callBarRange(backwards, now)).toMatchObject({ valid: false, problem: "order" }); expect(callRangeOfBar(backwards, now)).toEqual({ period: "alle", from: "", to: "" });
    expect(callRangeOfBar(bar("since", { open: { since: "", before: "" } }), now)).toEqual({ period: "alle", from: "", to: "" });
  });
  it("Start wie im Dashboard: eigener Zeitraum = letzte 7 Tage, „Erstellt ab/vor“ = der Erste des Monats", () => {
    expect(callBarStart("all", now)).toEqual({ period: "all", custom: { from: "2026-11-26", to: "2026-12-02" }, open: { since: "2026-12-01", before: "2026-12-01", day: "2026-12-02" } }); // v495: „Einzelner Tag“ startet mit heute
  });
  it("die Bestenliste öffnet die Liste mit ihrem Zeitraum – hin und zurück dasselbe", () => {
    for (const period of ["today", "yesterday", "last_7", "last_30", "week", "last_week", "last_two_weeks", "month", "last_month", "all"] as const) expect(callBarOfRange(callRangeOfBar(bar(period), now)).period).toBe(period);
    expect(callBarOfRange({ period: "alle", from: "2026-11-01", to: "2026-11-15", open: "zwischen" })).toMatchObject({ period: "custom", custom: { from: "2026-11-01", to: "2026-11-15" } });
    expect(callBarOfRange({ period: "alle", from: "", to: "2026-11-09", open: "vor" })).toMatchObject({ period: "before", open: { before: "2026-11-10" } });
    expect(callBarOfRange({ period: "alle", from: "2026-11-20", to: "", open: "ab" })).toMatchObject({ period: "since", open: { since: "2026-11-20" } });
  });
  it("Liste und Bestenliste zeigen dieselbe Leiste wie das Dashboard – die alte Auswahl „Lead-Kategorie“ ist weg", () => {
    const list = component("CallQaWorkspace.tsx"); const board = component("AgentLeaderboard.tsx"); const shared = component("PeriodCategoryBar.tsx");
    expect(list).toContain('<PeriodCategoryBar wrap hostClass="gq-bar-host" period={bar.period}'); /* v466: mit Kampagne, Agent und der Suche daneben */ expect(board).toContain("<PeriodCategoryBar wrap period={bar.period}"); expect(component("LiveDashboard.tsx")).toContain("<PeriodCategoryBar period={period}");
    expect(list).not.toContain("CallPeriodControl"); expect(board).not.toContain("CallPeriodControl"); expect(list).not.toContain('aria-label="Nach Lead-Kategorie filtern"');
    expect(shared).toContain('<section className="db-filterbar is-compact is-hero" aria-label={ariaLabel}>'); expect(shared).toContain('caption={categoryCaption} words={categoryWords} pills'); expect(shared).toContain('categoryCaption = "Kategorie"'); /* v466: in den Gesprächen „Kategorie“, seit v483 überall */ expect(shared).toContain('<div className={`fx-scope db db-bar-host${hostClass ? ` ${hostClass}` : ""}`}>'); // v469: ohne „after“ – die Suche steht wieder unter den Smileys
    expect(list).toContain("categoryIds: categoryIds.length ? categoryIds : null"); expect(board).toContain("categoryIds: categoryIds.length ? categoryIds : null");
    expect(board).toContain("onShowCalls(agent.name, { range: rangeOfSpan(data.span), campaign: data.campaign, categoryIds })");
    const routers = read("./routers.ts"); for (const name of ["listCalls", "callStatistics", "dialerAgentReport"]) { const at = routers.indexOf(`${name}: leadopsProcedure`); expect(routers.slice(at, at + 1500)).toContain("categoryIds: z.array(z.number().int().positive()).max(50)"); }
    expect(helpAnswer("Wie filtere ich die Gespräche nach Kategorien?")).toContain("Filterleiste der Gespräche (seit Version 429 genau wie im Dashboard"); expect(helpAnswer("Zeitraum der Bestenliste ändern")).toContain("Filterleiste der Gespräche");
  });
});

describe("Version 429 – Rohdaten-Liste ganz löschen", () => {
  it("Server: Liste und alle Kontakte weg (auch die schon Leads sind), offene Einträge der Wählliste mit – die Leads bleiben", () => {
    const source = read("./raw-data.ts");
    expect(source).toContain("await db.delete(rawContacts).where(and(eq(rawContacts.tenantId, tenantId), eq(rawContacts.batchId, batchId)));");
    expect(source).toContain("await db.delete(rawBatches).where(and(eq(rawBatches.id, batchId), eq(rawBatches.tenantId, tenantId)));");
    expect(source).toContain('inArray(dialerQueueItems.status, ["offen", "wiederholen"])'); expect(source).not.toContain("keptConverted");
    expect(source).not.toMatch(/delete\(leads\)/);
  });
  it("Rückfrage sagt, was verschwindet und was bleibt – bei der Dialer-Liste auch, dass sie wiederkommt", () => {
    expect(deleteQuestion({ name: "Messe Nord", counts: { total: 40, konvertiert: 0 } })).toBe("Liste „Messe Nord“ mit 40 Kontakten löschen?");
    expect(deleteQuestion({ name: "Kontakte vom Dialer", counts: { total: 570, konvertiert: 570 }, fromDialer: true })).toBe("Liste „Kontakte vom Dialer“ mit 570 Kontakten löschen? 570 Kontakte sind schon Leads – diese Leads bleiben unverändert, mit Gesprächen und Lead-Log. In diese Liste legt der Dialer unbekannte Rufnummern. Kommt wieder eine, legt die Software die Liste von selbst neu an.");
    expect(deleteQuestion({ name: "Eins", counts: { total: 1, konvertiert: 1 } })).toBe("Liste „Eins“ mit 1 Kontakt löschen? 1 Kontakt ist schon ein Lead – dieser Lead bleibt unverändert, mit Gesprächen und Lead-Log.");
    expect(component("RawDataWorkspace.tsx")).toContain('`Liste gelöscht – ${num(result.leads)} ${result.leads === 1 ? "Lead daraus bleibt" : "Leads daraus bleiben"} erhalten.`');
  });
  it("Hilfe beantwortet die Frage vom 02.12.", () => {
    const answer = helpAnswer("ich kann die rohdaten hier nicht löschen wieso?");
    expect(answer).toContain("Seit Version 429 verschwindet die ganze Liste mit allen Kontakten"); expect(answer).toContain("legt die Software die Liste von selbst neu an");
  });
});

describe("Version 429 – Dialer: doppelte Meldungen, Abgleich „Vom Dialer heute“", () => {
  it("dieselbe Meldung gleichzeitig: gemerkt wird ohne Warten dazwischen; nach dem Speichern zählt die ältere", () => {
    const source = read("./call-qa.ts"); const at = source.indexOf("export async function ingestDialerCall"); const body = source.slice(at, source.indexOf("\n}\n", at));
    const check = body.indexOf("dialerInFlight.has(flightKey)"); const add = body.indexOf("dialerInFlight.add(flightKey)"); const firstAwaitAfterCheck = body.indexOf("await", check);
    expect(check).toBeGreaterThan(0); expect(add).toBeGreaterThan(check); expect(add).toBeLessThan(firstAwaitAfterCheck); // kein „await“ zwischen Prüfen und Merken
    expect(body).toContain("finally { if (flightKey) dialerInFlight.delete(flightKey); }");
  });
  it("„KI heute“ zeigt, was heute ankam – davon kurz und doppelt gemeldet", () => {
    const source = read("./call-qa.ts"); expect(source).toContain("export const SHORT_CALL_SECONDS = 30;"); expect(source).toContain("received, outage };"); // v507: dazu der Ausfall des KI-Dienstes
    const dialog = component("AiUsageDialog.tsx"); expect(dialog).toContain("Vom Dialer heute"); expect(dialog).toContain("doppelt gemeldet");
  });
});

describe("Version 429 – Käufer, Kunden, Einarbeitung, Leads", () => {
  it("Käufer-Auswahl: nur Kunden – keine Benutzer, kein Inhaber", () => {
    expect(isBuyerAccount({ partnerType: "käufer", role: "partner" })).toBe(true); expect(isBuyerAccount({ partnerType: "käufer", role: "inhaber" })).toBe(false);
    expect(isBuyerAccount({ partnerType: "lieferant", role: "partner" })).toBe(false); expect(isBuyerAccount({ partnerType: null, role: "admin" })).toBe(false);
    expect(component("OrderWorkspace.tsx")).toContain('(buyer.status === "aktiv" && isBuyerAccount(buyer)) || String(buyer.userId) === form.buyerUserId');
  });
  it("Bilder der Käufer aus der Kundenansicht an Auslieferung, Kette und Lead-Seite", () => {
    expect(component("OrderOverview.tsx")).toContain("const avatarOf = useBuyerAvatar();"); expect(component("ChainWorkspace.tsx")).toContain("useBuyerAvatar()"); expect(component("LeadDetailPage.tsx")).toContain("useBuyerAvatar()");
    expect(read("./avatars.ts")).toContain("names: [row.company, row.name]"); expect(read("./routers.ts")).toContain("buyerUserId: configuration?.buyerUserId ?? null");
  });
  it("Kunden: Kacheln oder Liste (gemerkt), „Öffnen“ im dunklen Design hell", () => {
    const page = component("MemberDirectory.tsx"); expect(page).toContain('"tanesco-customer-view"'); expect(page).toContain('className="bn-rows is-customers"');
    const css = read("../client/src/benutzer.css"); expect(css).toContain("--bn-open-ink:var(--bn-ink)"); expect(css).toMatch(/\.bn-open\{[^}]*color:var\(--bn-open-ink\)/); expect(css).toContain("--bn-open-ink:#bc001d");
  });
  it("Einarbeitung: Etappen bis 1.000 und danach alle 500 – je Stufe mehr Feier", () => {
    expect([10, 50, 100, 300, 500, 750, 1000, 1500].map(milestoneTier)).toEqual(["bronze", "bronze", "silber", "silber", "gold", "gold", "legende", "legende"]);
    const small = rewardOf(10); const big = rewardOf(1000); expect(big.confetti).toBeGreaterThan(small.confetti); expect(big.fireworks).toBeGreaterThan(small.fireworks); expect(big).toMatchObject({ goldRain: true, seconds: 20 });
    expect(milestoneBadges(820).map((badge) => badge.value)).toEqual([10, 25, 50, 100, 200, 300, 400, 500, 750, 1000]); expect(milestoneBadges(820).find((badge) => badge.next)?.value).toBe(1000);
  });
  it("Leads: kein Reiter „PrePing abgelehnt“; Export-Menü liegt über dem Graphen", () => {
    expect(component("LiveLeads.tsx")).toContain('const shownLabels = labels.filter((label) => label !== "PrePing abgelehnt");');
    expect(read("../client/src/bausteine.css")).toContain('.ph-heads .page-intro:has([aria-expanded="true"]){z-index:40}');
  });
  it("Auslieferungsübersicht: lange Namen werden nicht mehr abgeschnitten", () => {
    expect(read("../client/src/bausteine.css")).toContain(".order-stream-identity strong,.order-buyer-text b{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:break-word}");
  });
});
