import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FAILED_DONE_HINT, HUB_LABEL, failedDoneQuestion } from "../shared/call-failure";
import type { CustomerOption } from "../shared/customer-scope";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { allCategoriesQuota, customerQuota, customerQuotas, quotaItems, quotaLines, quotaText, rowQuota, totalQuota, type QuotaItem } from "../shared/order-quota";
import type { ReportQuota } from "../shared/partner-report";

/**
 * Version 527 – Wünsche vom 21.12.:
 *  • 14:44 (Bild der Tabelle im Dashboard): „… dass wir zusätzlich dazuschreiben, bezüglich den Wochenkontingenten, wie es da aussieht. Dass ich da reinschreiben
 *    kann, wie hoch die Kontingente sind, beziehungsweise bei den Plattformen will ich das reinschreiben, die Kontingente, und die sollen aber hier übernommen werden.“
 *  • 14:46 (Bild des Knopfs „Zentrale 15“): „Benenne die Zentrale um in fehlgeschlagene Gespräche.“
 * Alle Namen und Zahlen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const quota = (amount: number, accepted: number, categoryIds: number[] | null = null, period: ReportQuota["period"] = "week"): ReportQuota => ({ amount, period, categoryIds, from: "2026-12-21", to: "2026-12-27", sent: accepted, rejected: 0, accepted, pending: 0, open: Math.max(0, amount - accepted), over: Math.max(0, accepted - amount), daysLeft: 7, perDay: 0 });
const option = (key: string, name: string, userIds: number[], aliases: string[]): CustomerOption => ({ key, kind: "plattform", name, userIds, aliases });

describe("v527 – Kontingente der Karten werden den Kunden der Tabelle zugeordnet", () => {
  const options = [option("beispiel home gmbh", "Beispiel Home GmbH", [7], ["beispiel home gmbh", "beispiel home"]), option("nordwind energie", "Nordwind Energie", [8], ["nordwind energie"])];
  const cards = [
    { account: { id: 11, provider: "aroundhome", buyerName: "Beispiel Home GmbH", buyerUserId: null }, title: "Beispiel Home (Konto 1)", quotas: [quota(100, 61)] },
    { account: { id: 12, provider: "aroundhome", buyerName: "Beispiel Home GmbH", buyerUserId: null }, title: "Beispiel Home (Konto 2)", quotas: [] },
    { account: { id: -8, provider: "api", buyerName: null, buyerUserId: 8 }, title: "Nordwind Energie", quotas: [quota(30, 12, [1]), quota(10, 10, [2])] },
  ];
  const items = quotaItems(cards, options);

  it("nur Karten mit Kontingent – je Karte alle Namen ihres Kunden (über den Namen, sonst über das Konto des Käufers)", () => {
    expect(items.map((item) => item.accountId)).toEqual([11, -8]);
    expect(items[0].names).toEqual(["beispiel home gmbh", "beispiel home"]);
    expect(items[1].names).toEqual(["nordwind energie"]); // Karte ohne Namen, aber mit Konto des Käufers
  });

  it("der Kunde der Tabelle findet seine Kontingente am Namen – Groß- und Kleinschreibung und Leerzeichen zählen nicht", () => {
    expect(customerQuotas(items, "Beispiel  Home GmbH ").map((item) => item.quota.amount)).toEqual([100]);
    expect(customerQuotas(items, "NORDWIND ENERGIE").map((item) => item.quota.amount)).toEqual([30, 10]);
    expect(customerQuotas(items, "Sonstwer GmbH")).toEqual([]); expect(customerQuotas(items, "")).toEqual([]);
    // zwei Karten desselben Kunden: beide Kontingente
    const twice: QuotaItem[] = [...items, { accountId: 13, title: "Beispiel Home (D2D)", names: ["beispiel home gmbh"], quotas: [quota(5, 1, [3])] }];
    expect(customerQuotas(twice, "Beispiel Home GmbH").map((item) => item.quota.amount)).toEqual([100, 5]);
  });

  it("Zeile einer Kategorie: ihr eigenes Kontingent; Kunde oben: das für alle Kategorien – sonst die Summe der Kategorien", () => {
    const nordwind = customerQuotas(items, "Nordwind Energie");
    expect(rowQuota(nordwind, 1)).toMatchObject({ amount: 30, accepted: 12, open: 18, parts: 1 });
    expect(rowQuota(nordwind, 2)).toMatchObject({ amount: 10, accepted: 10, open: 0, parts: 1 });
    expect(rowQuota(nordwind, 3)).toBeNull(); expect(rowQuota(nordwind, null)).toBeNull();
    expect(customerQuota(nordwind)).toMatchObject({ amount: 40, accepted: 22, open: 18, over: 0, parts: 2, period: "week" });
    expect(customerQuota(nordwind)!.title).toBe("2 Kontingente zusammen: 22 von 40 diese Woche ausgeliefert – noch 18 nachschieben.");
    expect(allCategoriesQuota(nordwind)).toBeNull(); // die einzige Zeile einer anderen Kategorie bekommt nichts geschenkt
    const home = customerQuotas(items, "Beispiel Home GmbH");
    expect(customerQuota(home)).toMatchObject({ amount: 100, accepted: 61, open: 39, parts: 1 }); expect(allCategoriesQuota(home)).toMatchObject({ amount: 100 });
    expect(customerQuota(home)!.title).toContain("noch 39 Leads nachschieben");
    // für alle Kategorien geht vor der Summe
    const mixed = [{ quota: quota(50, 20), title: "A" }, { quota: quota(30, 12, [1]), title: "A" }];
    expect(customerQuota(mixed)).toMatchObject({ amount: 50, accepted: 20, parts: 1 });
    // verschiedene Zeiträume: keine Summe
    expect(customerQuota([{ quota: quota(30, 12, [1]), title: "A" }, { quota: quota(100, 40, [2], "month"), title: "A" }])).toBeNull();
    expect(customerQuota([])).toBeNull();
  });

  it("„Gesamt“: alle Kunden zusammen – nur bei gleichem Zeitraum", () => {
    const home = customerQuota(customerQuotas(items, "Beispiel Home GmbH")); const nordwind = customerQuota(customerQuotas(items, "Nordwind Energie"));
    expect(totalQuota([home, null, nordwind])).toMatchObject({ amount: 140, accepted: 83, open: 57, parts: 3, period: "week" });
    expect(totalQuota([home, customerQuota([{ quota: quota(10, 2, null, "day"), title: "B" }])])).toBeNull();
    expect(totalQuota([null, null])).toBeNull();
  });

  it("was in der Zelle steht: „61 von 100“ und „noch 39“ – erfüllt, mehr, anderer Zeitraum", () => {
    expect(quotaLines(customerQuota([{ quota: quota(100, 61), title: "A" }])!)).toEqual({ main: "61 von 100", note: "noch 39", share: 61 });
    expect(quotaLines(customerQuota([{ quota: quota(100, 100), title: "A" }])!)).toEqual({ main: "100 von 100", note: "erfüllt", share: 100 });
    expect(quotaLines(customerQuota([{ quota: quota(100, 103), title: "A" }])!)).toEqual({ main: "103 von 100", note: "3 mehr", share: 100 });
    expect(quotaLines(customerQuota([{ quota: quota(20, 15, null, "day"), title: "A" }])!).note).toBe("noch 5 · heute");
    expect(quotaLines(customerQuota([{ quota: quota(2000, 1500, null, "month"), title: "A" }])!)).toEqual({ main: "1.500 von 2.000", note: "noch 500 · diesen Monat", share: 75 });
    expect(quotaText(customerQuota([{ quota: quota(100, 61), title: "A" }])!)).toBe("61 von 100 · noch 39");
  });
});

describe("v527 – Abfrage und Tabelle", () => {
  it("Abfrage „dashboardQuotas“: dieselben Karten wie unter „Plattformen“, nur für interne Zugänge – Qualitätskontrolle und Agenten dürfen sie nicht", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain("dashboardQuotas: leadopsProcedure.query(async ({ ctx }) => {");
    expect(routers).toContain("if (!db || partnerScopeOf(tenant)) return { today: null as string | null, items: [] as QuotaItem[] };");
    const server = read("./dashboard-quotas.ts");
    expect(server).toContain("const [report, context] = await Promise.all([partnerReport(db, tenantId, {}), customerContext(db, tenantId)]);");
    expect(server).toContain("items: quotaItems(report.cards, context.options)");
    for (const list of ["qualityMay", "agentMay"]) { const start = routers.indexOf(`const ${list}`); if (start >= 0) expect(routers.slice(start, routers.indexOf("]);", start)), list).not.toContain("dashboardQuotas"); }
  });

  it("Tabelle: eigener Block „Kontingent“ mit der Spalte „diese Woche“ direkt hinter „Ausgeliefert“ – Zelle, Summe beim Kunden, Gesamt und Handy", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    expect(page).toContain('{ key: "kontingent", label: "Kontingent", span: 1 },');
    expect(page).toContain('{ key: "quota", group: "kontingent", label: "diese Woche", name: "Kontingent", hint: QUOTA_HEAD_HINT },');
    // v584 (Bild vom 31.12., 15:31: „Schieb das Kontingent ganz nach rechts“): die letzte Spalte – bis v583 direkt hinter „Ausgeliefert“
    expect(page.indexOf('{ key: "accepted", group: "angekommen"')).toBeLessThan(page.indexOf('{ key: "quota", group: "kontingent"'));
    expect(page.indexOf('{ key: "revenue", group: "geld"')).toBeLessThan(page.indexOf('{ key: "quota", group: "kontingent"'));
    expect(page).toContain('<td className="num db-center db-g-start db-quota-cell" data-label={labels ? "Kontingent diese Woche" : undefined}><QuotaCell view={quota} empty={quotaEmpty} /></td>'); // v581
    expect(page).toContain("quota={customerQuota(quotas)} quotaEmpty={noQuota}");
    expect(page).toContain("quota={ownQuota ?? allCategoriesQuota(quotas)} quotaEmpty={noQuota}");
    expect(page).toContain("quota={quotaTotal}");
    expect(page).toContain('trpc.leadops.dashboardQuotas.useQuery(undefined, { retry: false, enabled: overview, refetchInterval: 60_000 })');
    expect(page).toContain('className="db-quota-add" title={target?.kind === "plattform" ? QUOTA_NONE_PLATFORM_HINT : target ? QUOTA_NONE_FIRM_HINT : QUOTA_NONE_ADD_HINT} onClick={() => setQuotaFirm(target?.key ?? group.buyerName)}>eintragen</button>'); // v528: Firmenkunden gleich hier; v530: jeder Kunde gleich hier (auch Plattformen)
    expect(page).toContain('...(quota ? [["Kontingent", quotaText(quota), undefined, undefined, true] as [string, string, PickFigure?, number?, boolean?]] : []),'); // v530: der Wert bricht auf dem Handy um
    const css = read("../client/src/bausteine.css"); const part = css.slice(css.indexOf("/* Version 527"));
    expect(part).toContain(".db .db-orders .db-quota-num"); expect(part).not.toMatch(/#[0-9a-f]{3,8}\b/i); // nur Farben des Themas
  });

  it("Hilfe: wo das Kontingent eingetragen wird und wie es in der Tabelle steht", () => {
    for (const ask of ["Wo sehe ich das Wochenkontingent im Dashboard?", "kontingent in der tabelle", "Wie weit ist der Kunde mit seinem Kontingent diese Woche?"]) expect(helpAnswer(ask), ask).toContain("Kontingente in der Auslieferungsverteilung (seit Version 527)");
    const text = HELP_TOPICS.find((topic) => topic.id === "kontingent-tabelle-527")!.answer;
    for (const part of ["unter Dashboard → „Plattformen“ auf der Karte des Kunden", "von Montag bis Sonntag, unabhängig vom Zeitraum oben", "Hat ein Kunde nur Kontingente je Kategorie, steht oben ihre Summe", "„eintragen“ – ein Klick führt zu „Plattformen“"]) expect(text, part).toContain(part);
    // die Fragen zum Kontingent auf der Karte bleiben, wo sie waren
    expect(helpAnswer("Wie trage ich ein Kontingent nur für Photovoltaik ein?")).toContain("„Weiteres Kontingent“");
  });
});

describe("v527 – „Zentrale“ heißt „Fehlgeschlagene Gespräche“", () => {
  it("Knopf, Überschrift und Schließen tragen den neuen Namen – die Rückfrage auch", () => {
    expect(HUB_LABEL).toBe("Fehlgeschlagene Gespräche");
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain('<b>{HUB_LABEL}</b><strong className="gq-hub-count">'); /* v531: oben bei den Smileys – bis Version 530 „<span>{HUB_LABEL}</span>{hubCount ? …“ */ expect(page).toContain('aria-label={HUB_LABEL}>'); expect(page).toContain("<b>{HUB_LABEL}</b>"); expect(page).toContain("aria-label={`${HUB_LABEL} schließen`}");
    expect(page).not.toMatch(/>Zentrale<|"Zentrale"/);
    expect(FAILED_DONE_HINT).toBe("Zählen nicht mehr unter „Fehlgeschlagene Gespräche“. In der Liste bleiben sie, mit „erledigt“.");
    expect(failedDoneQuestion(1)).toContain("Es zählt dann nicht mehr unter „Fehlgeschlagene Gespräche“.");
  });

  it("Hilfe: neuer Name, der alte findet sie weiter", () => {
    expect(helpAnswer("Was ist die Zentrale?")).toContain("Knopf „Fehlgeschlagene Gespräche“ (hieß bis Version 526 „Zentrale“)");
    expect(helpAnswer("Wie markiere ich fehlgeschlagene Gespräche als erledigt?")).toContain("Gespräche → Knopf „Fehlgeschlagene Gespräche“ (hieß bis Version 526 „Zentrale“)");
  });
});
