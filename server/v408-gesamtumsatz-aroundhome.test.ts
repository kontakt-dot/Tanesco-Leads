import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { AROUNDHOME_API_BASE, AROUNDHOME_DAYS, aroundhomeCredentials, aroundhomeExportUrl, buildPartnerReport, computePlatformMoney, maskAroundhomeLink, readAroundhomeLink, type ReportAccount, type ReportDelivery, type ReportTransaction } from "../shared/partner-report";
import { computeRevenueSplit, type RevenueDeliveryEvent } from "./statistics";

/**
 * Version 408 (Wünsche vom 30.11.):
 *  1. „wieso steht hier wattfox gmbh 1“ – unter „an Plattformen“ stand Name und Zahl; jetzt in Worten, an wen („an …“ bzw. „an 4 Firmenkunden · 21 davon an …“).
 *  2. „welche art von leads an plattformen und firmenkunden gehen“ – in „Ausgelieferte Leads“ je Seite die Sparten.
 *  3. „eine neue spalte mit gesamt umsatz“ – vierte Kachel „Gesamtumsatz“.
 *  4. „die einzelnen firmenkunden und plattform einzeln … untereinander und der umsatz oben addiert“ – Zeilen je Firmenkunde bzw. Plattform.
 *  5. Aroundhome wie in der anderen Software verbinden: der Partnerbereich (aaa.aroundhome.de) läuft auf easy Marketing – Daten-API mit
 *     Publisher-ID und Zugangstoken (oder dem Link), Status 0–3, Datum TT.MM.JJJJ, Stornogrund, Sparte (Trigger).
 * Alle Namen, Nummern und Zugänge hier sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 10, day, hour));
const range = { from: at(1), until: at(30) };

describe("Version 408 – Gesamtumsatz, Zeilen je Kunde, Kategorien je Seite", () => {
  it("Kategorien je Seite: an Firmenkunden und an Plattformen – je Kategorie jeder Lead einmal, die meisten zuerst, „ohne Kategorie“ zuletzt", () => {
    const account = (id: number, provider: string, buyerUserId: number | null, buyerName: string | null): ReportAccount => ({ id, provider, label: null, buyerName, mode: "none", hasAccess: true, lastSyncAt: null, lastSyncNote: null, buyerUserId });
    const delivery = (accountId: number, leadId: number, categoryId: number): ReportDelivery => ({ accountId, leadId, buyerName: "Sonnenportal", categoryId, deliveredAt: at(10), result: "accepted" });
    const tx = (id: number, leadId: number, commission: number): ReportTransaction => ({ id, accountId: 1, leadId, status: "confirmed", transactionAt: at(10), processedAt: at(11), paidAt: null, commission, campaignId: null, campaignName: null, partnerCategory: null, subId: null, cancelReason: null });
    const money = computePlatformMoney({ accounts: [account(1, "wattfox", 70, "Sonnenportal")], deliveries: [delivery(1, 301, 1), delivery(1, 302, 2), delivery(1, 303, 1)], transactions: [tx(1, 301, 60), tx(2, 302, 40)], ...range });
    const row = (leadId: number, categoryId: number | null, buyerName: string, buyerUserId: number | null, unitPrice = 30, result = "angenommen"): RevenueDeliveryEvent => ({ leadId, result, unitPrice, occurredAt: at(10), categoryId, supplierId: null, buyerName, buyerUserId });
    const rows = [
      row(301, 1, "Sonnenportal", 70), row(302, 2, "Sonnenportal", 70), row(303, 1, "Sonnenportal", 70),
      row(401, 2, "Firma Nord", 5), row(402, 2, "Firma Nord", 5), row(403, 4, "Firma Süd", 6, 45), row(404, null, "Firma Süd", 6, 20),
      row(401, 2, "Firma Süd", 6, 25), // derselbe Lead an zwei Firmenkunden: in der Sparte einmal
      row(405, 1, "Firma Nord", 5, 30, "abgelehnt"), // nicht ausgeliefert – zählt nirgends
    ];
    const split = computeRevenueSplit(rows, money, range);
    expect(split.companyByCategory).toEqual([{ categoryId: 2, leads: 2 }, { categoryId: 4, leads: 1 }, { categoryId: null, leads: 1 }]);
    expect(split.platformByCategory).toEqual([{ categoryId: 1, leads: 2 }, { categoryId: 2, leads: 1 }]);
    // die Zahl oben ist die Summe der Zeilen darunter: Firmenkunden je Kunde, Plattformen je Plattform, Gesamt = beides
    expect(split.byCompany.map((item) => ({ name: item.name, revenue: item.revenue, leads: item.leads }))).toEqual([{ name: "Firma Süd", revenue: 90, leads: 3 }, { name: "Firma Nord", revenue: 60, leads: 2 }]); // v481: dazu je Kunde seine Sparten
    expect(split.byCompany.reduce((sum, item) => sum + item.revenue, 0)).toBe(split.companies);
    expect(split.byPlatform.reduce((sum, item) => sum + item.confirmed, 0)).toBe(split.platforms);
    expect(split).toMatchObject({ companies: 150, platforms: 100, total: 250 });
    // mit Sparten-Filter: nur diese Sparte auf beiden Seiten
    expect(computeRevenueSplit(rows, money, { ...range, categoryIds: [2] })).toMatchObject({ companyByCategory: [{ categoryId: 2, leads: 2 }], platformByCategory: [{ categoryId: 2, leads: 1 }] });
  });

  it("Dashboard: vier Kacheln – „Gesamtumsatz“ neu; Zeilen je Firmenkunde und je Plattform; an wen in Worten; Kategorien je Seite", () => {
    const view = read("../client/src/components/LiveDashboard.tsx");
    expect(view).toContain('<Stat icon={<Wallet aria-hidden="true" />} label="Gesamtumsatz" hint={REVENUE_HINTS.total} value={split ? currency(split.total) : "–"}');
    // v493 (iPhone-Bild vom 11.12.: dieselben Beträge zweimal): Zeilen erst ab zwei – der Gesamtumsatz zeigt seine Teile nicht mehr (sie stehen links daneben)
    // v570 (Bild vom 28.12., 17:05): je Kunde eine Zeile in seiner Umsatz-Kachel – auch bei nur einem Kunden (Name, Leads, Geld)
    expect(view).toContain('foot={sides.firms ? moneyList(firmLines, "firms", "Umsatz je Firmenkunde") : null}');
    expect(view).toContain('foot={sides.platforms ? moneyList(platformLines, "platforms", "Geld je Plattform") : null}');
    expect(view).not.toContain("totalFoot"); expect(view).not.toContain("Gesamtumsatz aus Firmenkunden und Plattformen");
    // v570: die Kunden stehen in ihren Umsatz-Kacheln – je Zeile Bild oder Kürzel, Name, Geld, Leads mit Sparten
    expect(view).toContain('<ul className="db-cust-list" aria-label={label}>{shown.map((row) => { const picture = buyerPicture(null, row.name, true); const paid = row.paid;');
    expect(view).toContain('<span className="db-cust-name">{row.name}</span>'); expect(view).toContain('<b className="db-cust-money">{currency(row.amount)}</b>'); // v581: Leads und Umsatz in einer Zeile unter dem Namen
    expect(view).toContain('<span className="db-cust-figs"><span className="db-cust-leads">{row.leads ? <><b>{row.leads.toLocaleString("de-DE")}</b> <span className="db-cust-word">{row.leads === 1 ? "Lead" : "Leads"}</span></> : <span className="db-cust-earlier">Geld für Leads aus früheren Zeiträumen</span>}</span><b className="db-cust-money">{currency(row.amount)}</b></span>'); expect(view).toContain("{row.leads ? whomCategories(row.byCategory) : null}"); // v581
    expect(view).not.toContain("catPills("); // v481 (Wunsch vom 10.12.: „nicht unten alles zusammen“): die Sparten stehen je Kunde hinter seiner Zahl
    expect(view).toContain('"noch nichts validiert"'); // Plattformen stehen auch mit 0 € da (v559: „validiert“)
    expect(view).not.toContain("const paying ="); // die alten Schilder der zahlenden Plattformen sind durch die Zeilen ersetzt
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 408"));
    expect(block).toContain(".db-rail{grid-template-columns:1.5fr repeat(3,minmax(0,1fr))}");
    expect(block).toContain(".db-rows b{grid-area:amount;");
    expect(block).not.toMatch(/pink|rosa|#ec4899|#f9a8d4|var\(--lt-chip\)/i); // keine rosa und keine grauen Flächen
  });
});

describe("Version 408 – Aroundhome über die Daten-API (easy Marketing)", () => {
  const token = "Tok3nErfunden42"; const link = `${AROUNDHOME_API_BASE}/api/${token}/publisher/555123/get-orders.csv`;

  it("Link der Daten-API lesen und gekürzt zeigen – der Token steht nie ganz da", () => {
    expect(readAroundhomeLink(link)).toEqual({ token, publisherId: "555123" });
    expect(readAroundhomeLink(`${link}?condition[dynamicdate]=currentmonth`)).toEqual({ token, publisherId: "555123" });
    expect(readAroundhomeLink("https://aaa.aroundhome.de/api/••••••••en42/publisher/555123/get-orders.csv")).toBeNull(); // gekürzt
    expect(readAroundhomeLink("https://partner.example/aroundhome-export")).toBeNull(); expect(readAroundhomeLink(token)).toBeNull(); expect(readAroundhomeLink(null)).toBeNull();
    expect(maskAroundhomeLink(link)).toBe("https://aaa.aroundhome.de/api/••••••••en42/publisher/555123/get-orders.csv");
    expect(maskAroundhomeLink("https://partner.example/aroundhome-export")).toBe("https://partner.example/aroundhome-export"); expect(maskAroundhomeLink("")).toBe("");
  });

  it("die Adresse des Abgleichs: aus Publisher-ID und Token gebaut – ohne eigenen Zeitraum die letzten 180 Tage nach Transaktionsdatum", () => {
    const today = new Date("2026-11-30T10:00:00Z");
    expect(AROUNDHOME_DAYS).toBe(180);
    expect(aroundhomeExportUrl({ publisherId: "555123", accessToken: token, today })).toBe(`${link}?condition[period][from]=03.06.2026&condition[period][to]=30.11.2026&condition[timetype]=0`);
    // ein eigener Zeitraum im Link bleibt; ein anderer Export-Link bleibt, wie er ist
    expect(aroundhomeExportUrl({ exportUrl: `${link}?condition[dynamicdate]=lastmonth`, today })).toBe(`${link}?condition[dynamicdate]=lastmonth`);
    expect(aroundhomeExportUrl({ exportUrl: "https://partner.example/aroundhome-export", publisherId: "555123", accessToken: token })).toBe("https://partner.example/aroundhome-export");
    // ohne Zahl als Publisher-ID oder ohne Token: kein Abruf
    expect(aroundhomeExportUrl({ publisherId: "pub-1", accessToken: token })).toBeNull(); expect(aroundhomeExportUrl({ publisherId: "555123", accessToken: "" })).toBeNull();
  });

  it("speichern: ein Feld genügt – Link bringt Token und Publisher-ID; gekürzt oder leer = der hinterlegte bleibt; ein neuer Token ersetzt den alten", () => {
    expect(aroundhomeCredentials({ publisherId: "", accessToken: link, exportUrl: "" }, {})).toEqual({ publisherId: "555123", accessToken: token, exportUrl: "" });
    expect(aroundhomeCredentials({ publisherId: "555123", accessToken: "••••••••en42", exportUrl: "" }, { accessToken: token, exportUrl: "" })).toEqual({ publisherId: "555123", accessToken: token, exportUrl: "" });
    expect(aroundhomeCredentials({ publisherId: "555123", accessToken: "", exportUrl: "" }, { accessToken: token })).toEqual({ publisherId: "555123", accessToken: token, exportUrl: "" });
    expect(aroundhomeCredentials({ publisherId: "555123", accessToken: "NeuerToken99", exportUrl: "" }, { accessToken: token })).toMatchObject({ accessToken: "NeuerToken99" });
    // ein anderer Link gilt wie bisher als Export-Link; ein älterer Link der Daten-API fällt bei neuem Token weg (er trüge den alten)
    expect(aroundhomeCredentials({ publisherId: "", accessToken: "https://partner.example/aroundhome-export", exportUrl: "" }, {})).toEqual({ publisherId: "", accessToken: "", exportUrl: "https://partner.example/aroundhome-export" });
    expect(aroundhomeCredentials({ publisherId: "555123", accessToken: "NeuerToken99", exportUrl: maskAroundhomeLink(link) }, { accessToken: token, exportUrl: link })).toEqual({ publisherId: "555123", accessToken: "NeuerToken99", exportUrl: "" });
  });

  it("die Liste der Daten-API verstehen: Status 0–3, Datum TT.MM.JJJJ (deutsche Zeit), „0000-00-00“ = leer, Provision mit Komma, Kategorie, Stornogrund mit Semikolon", async () => {
    const { EASY_STATUS, parseTransactions, transactionStatus } = await import("./partner-accounts");
    expect(EASY_STATUS).toEqual({ "0": "offen", "1": "bestätigt", "2": "storniert", "3": "ausgezahlt" });
    const csv = "﻿" + [
      "criterion;trackingtime;campaign_title;campaign_id;payoutdate;processingdate;subid;status;reason_of_cancellation;provision;trigger_title",
      "abc111;25.11.2026 10:15:00;Partnerprogramm Test;11;0000-00-00 00:00:00;0000-00-00 00:00:00;D2D-T1;0;;186,90;alarmanlagen",
      "abc222;26.11.2026 09:00:00;Partnerprogramm Test;11;0000-00-00 00:00:00;27.11.2026 09:30:00;D2D-T1;1;;1.186,90;photovoltaik",
      "abc333;26.11.2026 11:00:00;Partnerprogramm Test;11;0000-00-00 00:00:00;28.11.2026 14:00:00;;2;\"Kein Interesse; nicht erreichbar\";0,00;waermepumpe",
      "abc444;02.11.2026 16:20:00;Partnerprogramm Test;11;20.11.2026 08:00:00;05.11.2026 12:00:00;;3;;95,00;dachdecker",
    ].join("\r\n");
    const rows = parseTransactions(csv);
    expect(rows.map((row) => [row.reference, row.status, transactionStatus(row), row.commission, row.category, row.subId, row.reason])).toEqual([
      ["abc111", "offen", "open", 186.9, "Alarmanlagen", "D2D-T1", ""],
      ["abc222", "bestätigt", "confirmed", 1186.9, "Photovoltaik", "D2D-T1", ""],
      ["abc333", "storniert", "cancelled", 0, "Waermepumpe", "", "Kein Interesse; nicht erreichbar"],
      ["abc444", "ausgezahlt", "confirmed", 95, "Dachdecker", "", ""],
    ]);
    expect(rows[0]).toMatchObject({ date: "2026-11-25T09:15:00.000Z", processedAt: "", paidAt: "", campaignId: "11", campaignName: "Partnerprogramm Test" });
    expect(rows[3]).toMatchObject({ paidAt: "2026-11-20T07:00:00.000Z", processedAt: "2026-11-05T11:00:00.000Z" });
    // die Ziffern gelten nur für die Daten-API – sonst bleibt der Status, wie er kommt
    expect(parseTransactions(JSON.stringify([{ uuid: "x1", status: "1" }]))[0].status).toBe("1");
    expect(parseTransactions("uuid,status,created_at\nx2,cancelled,2026-11-02 08:00")[0]).toMatchObject({ reference: "x2", status: "cancelled", date: "2026-11-02T07:00:00.000Z" });
  });

  // v502 (Wunsch vom 13.12.: „Es soll nur noch das getrackt werden bei Plattformen, was tatsächlich über unsere Plattform rausgeht“): bis v501 standen diese
  // Kontakte mit Stornogründen und Kategorien unter „Direkt bei Aroundhome eingeliefert“ – jetzt zählen sie nirgends
  it("direkt bei Aroundhome eingeliefert: zählt seit v502 nicht mehr – weder als Bereich noch bei Stornogründen, Kategorien oder Provision", () => {
    const account: ReportAccount = { id: 3, provider: "aroundhome", label: "Account 1", buyerName: "Aroundhome", mode: "pull", hasAccess: true, lastSyncAt: null, lastSyncNote: null };
    const loose = (id: number, status: ReportTransaction["status"], partnerCategory: string | null, cancelReason: string | null, commission = 0): ReportTransaction => ({ id, accountId: 3, leadId: null, status, transactionAt: at(10), processedAt: status === "open" ? null : at(12), paidAt: null, commission, campaignId: null, campaignName: null, partnerCategory, subId: "D2D-1", cancelReason });
    const transactions = [loose(1, "cancelled", "Alarmanlagen", "Kein Interesse"), loose(2, "cancelled", "Alarmanlagen", "Kein Interesse"), loose(3, "cancelled", "Dachdecker", "Falsche Nummer"), loose(4, "confirmed", "Dachdecker", null, 120), loose(5, "open", null, null), loose(6, "cancelled", null, " ")];
    const [card] = buildPartnerReport({ accounts: [account], deliveries: [], transactions, filter: { from: at(1), until: at(30), basis: "transaction" }, today: "2026-11-30" });
    expect(card).not.toHaveProperty("direct"); expect(card.counts).toMatchObject({ delivered: 0, confirmed: 0, cancelled: 0, commission: 0 });
    expect(card.cancelReasons).toEqual([]); expect(card.categories).toEqual([]); // bei unseren Leads gab es nichts
    const view = read("../client/src/components/PartnerReport.tsx");
    expect(view).not.toContain("<caption>Nach Kategorie bei {partner}</caption>"); expect(view).not.toContain("Bekannt sind nur die Nummer bei ${partner}");
  });

  it("Server: der Abgleich ruft die Daten-API ohne Bearer (der Token steckt im Link) und erkennt die Anmeldeseite; der Zugang geht nur gekürzt an die Oberfläche", () => {
    const server = read("./partner-accounts.ts");
    expect(server).toContain("const url = aroundhomeExportUrl({ exportUrl, publisherId: account.publisherId, accessToken });");
    expect(server).toContain("if (accessToken && !readAroundhomeLink(url)) headers.authorization = `Bearer ${accessToken}`;");
    expect(server).toContain("Aroundhome schickt eine Webseite statt der Liste – Zugangstoken oder Publisher-ID prüfen (Portal → „Daten-API“).");
    expect(server).toContain("exportUrl: maskAroundhomeLink(credentials.exportUrl)");
    expect(server).toContain("const next = aroundhomeCredentials({ publisherId: input.publisherId, accessToken: input.accessToken, exportUrl: input.exportUrl }, previous);");
    // Vorschau rechnet genauso
    const demo = read("../client/src/demo/" + "back" + "end.ts");
    expect(demo).toContain("aroundhomeCredentials("); expect(demo).toContain("maskAroundhomeLink(");
  });

  it("Formular wie in der anderen Software: Publisher-ID und „Zugangstoken oder Link aus der Daten-API“ – Hinweis, wo es steht", () => {
    const form = read("../client/src/components/BuyerFeedback.tsx");
    expect(form).toContain("<span>Zugangstoken oder Link aus der Daten-API</span>");
    expect(form).toContain("Steht im Partnerbereich von Aroundhome unten links – und im Link hinter „/publisher/“. Beim Einfügen eines Links setzt die Software sie von selbst.");
    expect(form).toContain("`Hinterlegt: ${stored}. Feld leer lassen, um es unverändert zu behalten.`");
    expect(form).toContain("Bitte Publisher-ID und Zugangstoken eintragen – oder den Link aus der Daten-API von Aroundhome einfügen.");
    expect(read("../shared/partner-report.ts")).toContain("Danach gleicht die Software von selbst ab – alle 15 Minuten, die letzten 180 Tage.");
  });

  it("die Hilfe erklärt Gesamtumsatz, Zeilen je Kunde und den Zugang zu Aroundhome", () => {
    const dashboard = HELP_TOPICS.find((topic) => topic.id === "dashboard")!.answer;
    expect(dashboard).toContain("Kacheln (seit Version 408 vier)"); expect(dashboard).toContain("jeder Firmenkunde einzeln untereinander mit seinem Betrag");
    expect(helpAnswer("Was zeigt die Kachel Gesamtumsatz?")).toContain("Gesamtumsatz (seit Version 408: Firmenkunden und Plattformen zusammen");
    expect(helpAnswer("Wie richte ich die Rückmeldung von Aroundhome ein?")).toContain("Portal → „Daten-API“ → ganz unten");
  });
});
