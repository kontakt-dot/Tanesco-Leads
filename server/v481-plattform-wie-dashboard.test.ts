import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeOrderDistribution, computeRevenueSplit, type OrderDistributionEvent } from "./statistics";
import { assembleReport, buildPartnerReport, buildPlatformCancellations, buildQuota, CONTACT_FILTERS, CONTACT_STATUS, computePlatformMoney, contactStatus, deliveryCustomerName, isDuplicateDelivery, listPartnerContacts, quotaSentence, type RawAccount, type RawDeliveryRow, type RawEndpoint, type RawEvent, type ReportDelivery, type ReportFilter, type ReportQuota, type ReportTransaction } from "../shared/partner-report";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * Version 481 – Wünsche vom 10.12.:
 *  - „Vergleich das mal – stimmt das? … WattFox stimmt, Aroundhome nicht, oder? Korrigier das“: Die Karten unter „Plattformen“ zählen wie das Dashboard
 *    (aus den Auslieferungen, je Versuch, Dublette und Abgelehnt getrennt). Was nur über die Schnittstelle ging, steht in einem Hinweis und zählt nicht.
 *  - „Schreib oben auch immer Prozentzahlen dazu“ · „Die Abgelehnten anklicken und zu API-Fehler kommen“ · „Lass Reklamiert weg … mach die Stornos =
 *    Reklamation im Menü bei uns auch“ · „Bei Storno will ich auch die Zahl sehen“ · „Hinter 245 Leads und 127 Leads, wie viele PV und WP“.
 * Alle Namen und Nummern sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const at = (day: number, hour = 10) => new Date(`2026-12-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00Z`);
const FILTER: ReportFilter = { from: new Date("2026-12-01T00:00:00Z"), until: new Date("2026-12-10T23:59:59Z"), basis: "delivery" };
const ACCOUNTS: RawAccount[] = [
  { id: 5, provider: "aroundhome", label: null, buyerUserId: 50, hasAccess: true, lastSyncAt: null, lastSyncNote: null },
  { id: 6, provider: "wattfox", label: null, buyerUserId: 60, hasAccess: true, lastSyncAt: null, lastSyncNote: null },
];
const ENDPOINTS: RawEndpoint[] = [
  { id: 1, url: "https://partner.example.test/aroundhome/leads", bodyTemplate: null, enabled: true, buyerUserId: 50, membershipId: 500, buyerName: "Rundum Haus Beispiel GmbH" },
  { id: 2, url: "https://partner.example.test/wattfox/leads", bodyTemplate: null, enabled: true, buyerUserId: 60, membershipId: 600, buyerName: "Sonnenfuchs Beispiel GmbH" },
];
const AH = "Rundum Haus Beispiel GmbH"; const WF = "Sonnenfuchs Beispiel GmbH";
const row = (id: number, leadId: number, result: string, day: number, extra: Partial<RawDeliveryRow> = {}): RawDeliveryRow => ({ id, leadId, orderId: 10, orderBuyerName: AH, buyerName: AH, categoryId: 1, result, occurredAt: at(day), skipReason: null, duplicateBuyer: null, stopBuyerUserId: 50, orderBuyerUserId: 50, ...extra });
const ROWS: RawDeliveryRow[] = [
  row(101, 1, "angenommen", 3),
  row(102, 2, "abgelehnt", 3, { skipReason: `Dublette bei ${AH}` }), // Dublette
  row(103, 3, "abgelehnt", 4), // Absage aus anderem Grund – korrigiert und noch einmal gesendet:
  row(104, 3, "angenommen", 5),
  row(105, 7, "übersprungen", 5), // zählt nirgends
  // direkt gesendet: ohne Auslieferung und Station, nur mit dem Namen des Käufers
  { id: 106, leadId: 4, orderId: null, orderBuyerName: null, buyerName: WF, categoryId: 2, result: "angenommen", occurredAt: at(6), skipReason: null, duplicateBuyer: null, stopBuyerUserId: null, orderBuyerUserId: null },
];
// Protokoll der Schnittstelle: Lead 9 ging an die Schnittstelle von Aroundhome, steht aber in keiner Auslieferung (z. B. Auslieferung gelöscht)
const EVENTS: RawEvent[] = [
  { id: 1, endpointId: 1, leadId: 1, categoryId: 1, eventType: "geliefert", occurredAt: at(3) },
  { id: 2, endpointId: 1, leadId: 2, categoryId: 1, eventType: "abgelehnt", occurredAt: at(3) },
  { id: 3, endpointId: 1, leadId: 3, categoryId: 1, eventType: "abgelehnt", occurredAt: at(4) },
  { id: 4, endpointId: 1, leadId: 3, categoryId: 1, eventType: "geliefert", occurredAt: at(5) },
  { id: 5, endpointId: 2, leadId: 4, categoryId: 2, eventType: "geliefert", occurredAt: at(6) },
  { id: 6, endpointId: 1, leadId: 9, categoryId: 1, eventType: "geliefert", occurredAt: at(7) },
];
const assembled = () => assembleReport({ accounts: ACCOUNTS, endpoints: ENDPOINTS, events: EVENTS, buyers: [{ userId: 50, membershipId: 500, name: AH }, { userId: 60, membershipId: 600, name: WF }], rows: ROWS });
// dieselben Lieferungen so, wie das Dashboard sie liest
const dashboardEvents: OrderDistributionEvent[] = ROWS.map((item) => ({ leadId: item.leadId, orderId: item.orderId, orderNumber: item.orderId ? "A-10" : null, orderName: item.orderId ? "Auslieferung Beispiel" : null, orderBuyerName: item.orderBuyerName, buyerName: item.buyerName ?? "", supplierName: "Lieferant Muster", categoryId: item.categoryId, categoryName: null, categoryColor: null, chainName: null, result: item.result, unitPrice: 0, occurredAt: item.occurredAt as Date, skipReason: item.skipReason }));

describe("v481: Die Karten unter „Plattformen“ zählen wie das Dashboard", () => {
  it("je Versuch eine Zeile, Dublette und Abgelehnt getrennt – dieselben Zahlen wie in der Auslieferungsverteilung", () => {
    const { deliveries, outside } = assembled();
    expect(deliveries.filter((item) => item.accountId === 5).map((item) => [item.leadId, item.result, item.duplicate, item.key])).toEqual([[1, "accepted", false, "d101"], [2, "rejected", true, "d102"], [3, "rejected", false, "d103"], [3, "accepted", false, "d104"]]);
    expect(deliveries.filter((item) => item.accountId === 6).map((item) => [item.leadId, item.buyerName])).toEqual([[4, WF]]); // direkt gesendet: über den Namen des Käufers
    const cards = buildPartnerReport({ ...assembled(), transactions: [], filter: FILTER, today: "2026-12-10" });
    const ah = cards.find((card) => card.account.id === 5)!;
    expect(ah.counts).toMatchObject({ delivered: 3, rejected: 1, duplicates: 1, accepted: 2 }); // v493: jeder Lead einmal – Lead 3 kam nach der Absage doch noch an und zählt nur bei „ausgeliefert“ (bis v492: 4 gesendet, 2 abgelehnt)
    const { rows } = computeOrderDistribution(dashboardEvents, { from: FILTER.from, until: FILTER.until });
    const dash = rows.filter((item) => item.buyerName === AH).reduce((sum, item) => ({ pushed: sum.pushed + item.pushed, accepted: sum.accepted + item.accepted, rejected: sum.rejected + item.rejected, duplicates: sum.duplicates + item.duplicates }), { pushed: 0, accepted: 0, rejected: 0, duplicates: 0 });
    expect(dash).toEqual({ pushed: ah.counts.delivered, accepted: ah.counts.accepted, rejected: ah.counts.rejected, duplicates: ah.counts.duplicates });
    // bis v480 (aus dem Protokoll, je Lead die letzte Übergabe): 4 gesendet, 1 abgelehnt, 3 angenommen – mit Lead 9, der in keiner Auslieferung steht
    const before = buildPartnerReport({ ...assembleReport({ accounts: ACCOUNTS, endpoints: ENDPOINTS, events: EVENTS, buyers: [{ userId: 50, membershipId: 500, name: AH }] }), transactions: [], filter: FILTER, today: "2026-12-10" }).find((card) => card.account.id === 5)!;
    expect(before.counts).toMatchObject({ delivered: 4, rejected: 1, accepted: 3 });
    expect(outside).toEqual([{ accountId: 5, leadId: 9, categoryId: 1, at: at(7), result: "accepted" }]);
    expect(ah.outside).toEqual({ count: 1, leadIds: [9] });
    expect(buildPartnerReport({ ...assembled(), transactions: [], filter: { ...FILTER, categoryIds: [2] }, today: "2026-12-10" }).find((card) => card.account.id === 5)!.outside.count).toBe(0); // Sparte der Seite gilt
  });
  it("derselbe Kunde und dieselbe Dubletten-Regel wie im Dashboard", () => {
    expect(deliveryCustomerName({ orderId: 10, orderBuyerName: "  Rundum Haus Beispiel GmbH ", buyerName: "Max Beispiel" })).toBe(AH);
    expect(deliveryCustomerName({ orderId: 10, orderBuyerName: "Noch nicht gewählt", buyerName: "Max Beispiel" })).toBe("Max Beispiel");
    expect(deliveryCustomerName({ orderId: null, orderBuyerName: AH, buyerName: WF })).toBe(WF);
    expect(isDuplicateDelivery({ result: "abgelehnt", buyerName: AH, skipReason: "Dublette bei x" })).toBe(true);
    expect(isDuplicateDelivery({ result: "abgelehnt", buyerName: AH, duplicateBuyer: " rundum haus beispiel gmbh" })).toBe(true);
    expect(isDuplicateDelivery({ result: "abgelehnt", buyerName: AH, skipReason: "Direkt gesendet: HTTP 422" })).toBe(false);
    const statistics = read("./statistics.ts");
    expect(statistics).toContain("return isDuplicateDelivery(event); // v481");
    expect(statistics).toContain("const buyerName = deliveryCustomerName(event) || event.buyerName;");
  });
  it("die Rückmeldung des Partners zählt je Lead einmal – eine Absage hat keine", () => {
    const deliveries: ReportDelivery[] = [
      { accountId: 5, leadId: 3, buyerName: AH, categoryId: 1, deliveredAt: at(4), result: "rejected", duplicate: false, key: "d1" },
      { accountId: 5, leadId: 3, buyerName: AH, categoryId: 1, deliveredAt: at(5), result: "accepted", duplicate: false, key: "d2" },
      { accountId: 5, leadId: 3, buyerName: AH, categoryId: 1, deliveredAt: at(6), result: "accepted", duplicate: false, key: "d3" }, // zweimal angekommen (selten)
    ];
    const transactions: ReportTransaction[] = [{ id: 77, accountId: 5, leadId: 3, status: "confirmed", transactionAt: at(5, 12), processedAt: at(6), paidAt: null, commission: 40, campaignId: null, campaignName: null, partnerCategory: null, subId: null, cancelReason: null }];
    const account = assembled().accounts.find((item) => item.id === 5)!;
    const [card] = buildPartnerReport({ accounts: [account], deliveries, transactions, filter: FILTER, today: "2026-12-10" });
    expect(card.counts).toMatchObject({ delivered: 2, rejected: 0, accepted: 2, confirmed: 1, silent: 1, commission: 40 }); // v493: die Absage zählt nicht – der Lead kam danach doch noch an (bis v492: 3 gesendet, 1 abgelehnt)
    const [byTransaction] = buildPartnerReport({ accounts: [account], deliveries, transactions, filter: { ...FILTER, basis: "transaction" }, today: "2026-12-10" });
    expect(byTransaction.counts).toMatchObject({ delivered: 1, rejected: 0, accepted: 1 }); // die Absage trägt die spätere Transaktion nicht
    const money = computePlatformMoney({ accounts: [account], deliveries, transactions, from: FILTER.from, until: FILTER.until });
    expect([money.confirmed, money.confirmedLeads]).toEqual([40, 1]);
    const list = listPartnerContacts({ accountId: 5, deliveries, transactions, leads: [{ id: 3, publicId: "TL-3", name: "Erika Beispiel", city: null, categoryId: 1 }], filter: FILTER });
    expect(list.rows.map((item) => [item.key, item.status])).toEqual([["d3", "confirmed"], ["d2", "confirmed"]]); // v493: ohne die überholte Absage
  });
  it("Dublette und Abgelehnt auch in der Liste der Leads und im Kontingent – „hatte … schon“ nur bei Dubletten", () => {
    expect(contactStatus({ result: "rejected", duplicate: true }, undefined)).toBe("duplicate");
    expect(contactStatus({ result: "rejected", duplicate: false }, undefined)).toBe("rejected");
    expect([CONTACT_STATUS.duplicate.label, CONTACT_STATUS.rejected.label]).toEqual(["Dublette", "Abgelehnt"]);
    expect(CONTACT_FILTERS.map((item) => item.label)).toEqual(["Alle", "Nur validiert", /* v559: „Nur validiert“ = auch ausgezahlte */ "Validiert, nicht ausgezahlt", "Nur ausgezahlt", "Nur storniert", "Nur offen", "Ohne Rückmeldung", "Nur Dubletten", "Nur abgelehnt"]);
    const quota = buildQuota({ accountId: 5, amount: 10, period: "week", deliveries: assembled().deliveries, today: "2026-12-04" })!;
    expect(quota).toMatchObject({ sent: 3, rejected: 1, duplicates: 1, accepted: 2, open: 8, daysLeft: 3 }); // Woche vom 30.11. bis 06.12. – v493: Lead 3 kam nach der Absage doch noch an
    expect(quotaSentence(quota, "Aroundhome")).toBe("Du musst diese Woche noch 8 Leads nachschieben. 1 Lead hatte Aroundhome schon (Dublette) – er zählt nicht.");
    expect(quotaSentence({ ...quota, rejected: 2 }, "Aroundhome")).toBe("Du musst diese Woche noch 8 Leads nachschieben. 1 Lead hatte Aroundhome schon (Dublette), 1 Lead hat Aroundhome abgelehnt – sie zählen nicht.");
    const unknown: ReportQuota = { ...quota, rejected: 2, duplicates: undefined };
    expect(quotaSentence(unknown, "Aroundhome")).toContain("2 Leads hat Aroundhome nicht genommen – sie zählen nicht.");
    expect(quotaSentence({ ...quota, open: 0, over: 0, accepted: 10 }, "Aroundhome")).toBe("Kontingent erfüllt: 10 von 10 ausgeliefert.");
  });
  it("die Karte sagt dieselben Wörter wie das Dashboard und nennt Leads, die in keiner Auslieferung stehen", () => {
    const page = read("../client/src/components/PartnerReport.tsx");
    expect(page).toContain('<Tile label="Nicht genommen" value={count(c.rejected)} tone="calm">');
    expect(page).toContain('<Tile label="Ausgeliefert" value={count(c.accepted)}>');
    expect(page).not.toContain("hatte {who} schon – kein Geld dafür"); expect(page).not.toContain('label="Vorab abgelehnt"'); expect(page).not.toContain('label="Angenommen"');
    expect(page).toContain('<th className="num" title="Hat der Käufer beim Senden nicht genommen, weil er den Kontakt schon kannte">Dublette</th>');
    expect(page).toContain("über die Schnittstelle an {who}, {card.outside.count === 1 ? \"steht\" : \"stehen\"} aber in keiner Auslieferung");
    expect(page).toContain("<tbody>{rows.map((row) => <tr key={row.key}>");
    const server = read("./partner-report.ts");
    expect(server).toContain("rows: rows.map((row) => ({ ...row, categoryId: row.categoryId ?? null, result: String(row.result) }))");
    expect(server).toContain("outsideLeads: card.outside.leadIds.map((id) => byId.get(id))");
    expect(read("./routers.ts")).toContain('status: z.enum(["all", "rejected", "duplicate" /* v481 */, "none", "open", "confirmed", "paid", "cancelled", "pending", /** v559: validiert, auch ausgezahlt */ "validated"])');
  });
});

describe("v481: Auslieferungsverteilung – Prozente oben, ohne Reklamiert, Klicks zum Korrigieren", () => {
  const page = () => read("../client/src/components/LiveDashboard.tsx");
  it("ohne „Reklamiert“ und „Übrig“ – Ausgeliefert | Dublette, Abgelehnt | Storno, Umsatz", () => {
    const keys = Array.from(page().match(/const ORDER_FIGURES:[^\n]*?\}> = \[([\s\S]*?)\n\];/)![1].matchAll(/key: "(\w+)", group: "\w+"/g)).map((match) => match[1]);
    expect(keys).toEqual(["accepted", "duplicates", "refused", "storno", "revenue", "quota" /* v527: Kontingent aus „Plattformen“ – v584: ganz rechts */]);
    expect(page()).toContain('{ key: "angekommen", label: "Beim Käufer angekommen", span: 1 },');
    expect(page()).not.toContain('figure="claimed"'); expect(page()).not.toContain('figure="remaining"');
  });
  it("Prozente in der obersten Zeile jedes Kunden und in „Gesamt“ – Storno mit Zahl und Anteil", () => {
    const source = page();
    expect(source.match(/money=\{money\}( max=\{max\})? percent( total)?( quota=\{[^}]+\}( quotaEmpty=\{noQuota\})?)? onPick=/g)).toHaveLength(3); // Summe eines Kunden (seit v493 mit „gesamt“), Kunde mit einer Zeile, Gesamt – seit v527 mit Kontingent
    expect(source).toContain("export const sentOf = (row: OrderFigures) => row.accepted + row.rejected;");
    expect(source).toContain('<b className="db-storno">{count(row.cancelled)}</b></Pick><Share part={row.cancelled} whole={row.accepted}');
    const { totals } = computeOrderDistribution(dashboardEvents, { from: FILTER.from, until: FILTER.until });
    expect(totals.accepted + totals.rejected).toBe(totals.pushed); // „alles, was an den Kunden ging“ = Ausgeliefert + Dublette + Abgelehnt
  });
  it("Abgelehnt führt zu „API-Fehler“, Storno zu den Stornos im Menü „Reklamationen“ – genau diese Leads", () => {
    const source = page();
    expect(source).toContain('if (state.figure === "refused") setPage("API-Fehler", "abgelehnt", ids.join(",")); else setPage("Reklamationen", "storno", ids.join(","));');
    expect(source).toContain('const PICK_ACTION: Partial<Record<PickFigure, string>> = { refused: "in „API-Fehler“ korrigieren", cancelled: "unter „Reklamationen“ ansehen" };');
    const errors = read("../client/src/components/ApiErrorsWorkspace.tsx");
    expect(errors).toContain('const raw = new URLSearchParams(window.location.search).get("abgelehnt");');
    expect(errors).toContain('const [period, setPeriod] = useState<Period>(() => (readPicked() ? "all" : ""));');
    expect(errors).toContain("(!pickedSet || pickedSet.has(problem.publicId))");
    const claims = read("../client/src/components/ClaimsDesk.tsx");
    expect(claims).toContain("<PlatformCancellations rows={cancellations.data ?? []}");
    const list = read("../client/src/components/PlatformCancellations.tsx");
    expect(list).toContain('get("storno")'); expect(list).not.toMatch(/genehmig|resolveClaim|mutate/); // nur zum Ansehen – kein Ja und kein Nein
    expect(read("./routers.ts")).toContain('"platformCancellations" /* v481: Stornos der Plattformen (Menü „Reklamationen“) */');
  });
  it("Stornos der Plattformen: je Lead und Konto der neueste, die neuesten zuerst", () => {
    const base = { provider: "wattfox", label: null, buyerName: WF, name: "Erika Beispiel", city: "Musterstadt", categoryId: 2, transactionAt: null };
    const rows = buildPlatformCancellations([
      { ...base, id: 1, accountId: 6, leadId: 4, publicId: "TL-4", processedAt: at(6), reason: "INVALID_CONTACT" },
      { ...base, id: 2, accountId: 6, leadId: 4, publicId: "TL-4", processedAt: at(8), reason: "  Falsche Nummer " },
      { ...base, id: 3, accountId: 5, leadId: 5, publicId: "TL-5", provider: "aroundhome", label: "Konto 2", buyerName: AH, processedAt: at(7), reason: null },
    ]);
    expect(rows.map((item) => [item.publicId, item.platform, item.reason])).toEqual([["TL-4", "WattFox", "Falsche Nummer"], ["TL-5", "Aroundhome (Konto 2)", null]]);
  });
  it("Ausgelieferte Leads: hinter jedem Kunden seine Kategorien – nicht mehr alle zusammen darunter", () => {
    const delivery = (leadId: number, categoryId: number, buyerName: string) => ({ leadId, result: "angenommen", unitPrice: 0, occurredAt: at(5), categoryId, supplierId: null, buyerName, buyerUserId: null });
    const split = computeRevenueSplit([delivery(1, 1, AH), delivery(2, 1, AH), delivery(3, 2, AH), delivery(4, 2, WF)], { confirmed: 0, confirmedLeads: 0, open: 0, openLeads: 0, byPlatform: [], buyerUserIds: [], buyerNames: [AH, WF] });
    expect(split.platformByBuyer).toEqual([{ name: AH, leads: 3, byCategory: [{ categoryId: 1, leads: 2 }, { categoryId: 2, leads: 1 }] }, { name: WF, leads: 1, byCategory: [{ categoryId: 2, leads: 1 }] }]);
    const source = page();
    expect(source).toContain("{row.leads ? whomCategories(row.byCategory) : null}"); // v581 expect(source).not.toContain("catPills(");
    expect(source).toContain('return code && code.length <= 4 ? code : category?.name ?? "ohne Kategorie";');
  });
  it("Hilfe: Reklamation oder Storno, Abgelehnte korrigieren, Plattformen wie das Dashboard", () => {
    expect(helpAnswer("Was ist der Unterschied zwischen Reklamation und Storno?")).toContain("der Unterschied ist, wer entscheidet");
    expect(helpAnswer("Reklamiert und Storno ist doch dasselbe oder?")).toContain("Storno entscheidet die Plattform");
    expect(helpAnswer("Wie kann ich die abgelehnten Leads korrigieren?")).toContain("Die Seite „API-Fehler“ öffnet sich mit genau diesen Leads");
    expect(helpAnswer("Aroundhome stimmt nicht, Plattformen und Dashboard sind anders")).toContain("Seit Version 481 zählen die Karten unter „Plattformen“ genau wie die Auslieferungsverteilung");
    expect(helpAnswer("Wo sind die Prozente in der Auslieferungsverteilung?")).toContain("Prozente (seit Version 481)");
    expect(HELP_TOPICS.at(-2)!.id).toBe("einstellungen");
  });
});
