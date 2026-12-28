import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPartnerReport, computePlatformMoney, isPaidPlatform, type ReportAccount, type ReportDelivery, type ReportTransaction } from "../shared/partner-report";
import { computeRevenueSplit, type RevenueDeliveryEvent } from "./statistics";

/**
 * Version 400:
 *  1. Dashboard: Umsatz in zwei Kacheln – „aus Firmenkunden“ (Lead-Preise) und „aus Plattformen“ (das Geld, das die Plattformen zahlen).
 *  2. EINE schlanke Leiste links unter dem Kopf für Übersicht und Plattformen (Zeitraum, Sparten, bei den Plattformen „Zeitraum nach“) –
 *     rechts kein doppeltes „Heute“ mehr; die gewählten Sparten stehen als Schilder im Feld; die Karte und die Plattformen haben keine eigenen Filter mehr.
 *     Umsatz aus Firmenkunden zeigt die Kunden, die Kachel „Vorab abgelehnt“ ist weg.
 *  3. Bestellverteilung: Überschriften kurz in einer Zeile, ⓘ zeigt die Erklärung beim Klick.
 *  4. Reiter „Integrationen“ heißt „Plattformen“; im Menü stehen die Lead-Kategorien vor der Automatisierung.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 10, day, hour));
const account = (id: number, provider: string, buyerUserId: number | null, buyerName: string | null): ReportAccount => ({ id, provider, label: null, buyerName, mode: "none", hasAccess: true, lastSyncAt: null, lastSyncNote: null, buyerUserId });
const delivery = (accountId: number, leadId: number, categoryId: number, day: number, result: ReportDelivery["result"] = "accepted", buyerName = "Käufer"): ReportDelivery => ({ accountId, leadId, buyerName, categoryId, deliveredAt: at(day), result });
const tx = (id: number, accountId: number, leadId: number | null, status: ReportTransaction["status"], commission: number, day: number, paidDay?: number): ReportTransaction => ({ id, accountId, leadId, status, transactionAt: at(day), processedAt: status === "open" ? null : at(day + 1), paidAt: paidDay ? at(paidDay) : null, commission, campaignId: null, campaignName: null, partnerCategory: null, subId: null, cancelReason: status === "cancelled" ? "Falsche Kontaktdaten" : null });

const accounts = [account(1, "aroundhome", 7, "Aroundhome GmbH"), account(2, "wattfox", 8, "WattFox Käufer"), account(3, "api", 9, "Firma mit eigener Schnittstelle"), account(4, "leadnodes", 10, "Helios Solar")];
const deliveries = [
  delivery(1, 101, 1, 10, "accepted", "Aroundhome GmbH"), delivery(1, 102, 2, 11, "accepted", "Aroundhome GmbH"), delivery(1, 103, 1, 12, "accepted", "Aroundhome Regional"),
  delivery(2, 104, 1, 12, "accepted", "WattFox Käufer"), delivery(2, 105, 1, 13, "rejected", "WattFox Käufer"), delivery(1, 106, 1, 2, "accepted", "Aroundhome GmbH"), delivery(3, 107, 1, 12, "accepted", "Firma mit eigener Schnittstelle"),
];
const transactions = [
  tx(1, 1, 101, "confirmed", 80, 10), tx(2, 1, 102, "open", 0, 11), tx(3, 1, 103, "cancelled", 90, 12), tx(4, 2, 104, "confirmed", 55.5, 12, 14),
  tx(5, 2, 105, "confirmed", 70, 13), // abgelehnte Zustellung: bringt nichts (wie auf der Seite „Plattformen“)
  tx(6, 1, 106, "confirmed", 99, 12), // Zustellung vor dem Zeitraum – zählt am Tag der Zustellung, also nicht
  tx(7, 1, null, "confirmed", 100, 12), // Haustür: ohne unsere Zustellung – zählt seit v502 nicht mehr (bis v501 am Transaktionsdatum)
  tx(8, 1, null, "confirmed", 50, 3), // Haustür vor dem Zeitraum – zählt seit v502 ebenso wenig
  tx(9, 4, null, "confirmed", 33, 12), // Leadnodes meldet nichts zurück – ist keine zahlende Plattform
];
const range = { from: at(5), until: at(20) };

describe("Version 400 – Umsatz aus Firmenkunden und aus Plattformen", () => {
  // v502 (Wunsch vom 13.12.: „Es soll nur noch das getrackt werden bei Plattformen, was tatsächlich über unsere Plattform rausgeht“): Haustür & Co. zählen nicht mehr
  it("Geld der Plattformen: anerkannte Leads mit Provision nach dem Tag der Zustellung (nur Leads von uns), stornierte nicht, offene extra – je Plattform", () => {
    expect(["aroundhome", "wattfox", "api", "leadnodes", "enpal", "gohighlevel"].map((provider) => isPaidPlatform({ provider }))).toEqual([true, true, false, false, false, false]);
    const money = computePlatformMoney({ accounts, deliveries, transactions, ...range });
    expect(money).toMatchObject({ confirmed: 135.5, confirmedLeads: 2, open: 0, openLeads: 1 }); // bis v501 mit Haustür: 235,5 € von 3 Leads
    expect(money.byPlatform).toEqual([{ name: "Aroundhome", confirmed: 80, confirmedLeads: 1, openLeads: 1 }, { name: "WattFox", confirmed: 55.5, confirmedLeads: 1, openLeads: 0 }]);
    // Käufer, die eine Plattform sind – über ihr Konto und über die Namen der Zustellungen; „Eigene Schnittstelle“ und Leadnodes bleiben Firmenkunden
    expect(money.buyerUserIds.sort()).toEqual([7, 8]); expect(money.buyerNames.sort()).toEqual(["Aroundhome GmbH", "Aroundhome Regional", "WattFox Käufer"]);
    // mit Sparten: nur Leads dieser Sparten, Haustür (ohne Sparte) fällt weg – wie auf der Seite „Plattformen“
    expect(computePlatformMoney({ accounts, deliveries, transactions, ...range, categoryIds: [1] })).toMatchObject({ confirmed: 135.5, confirmedLeads: 2, open: 0, openLeads: 0 });
    // ein anderer Zeitraum: nur was dort zugestellt wurde (die Haustür-Transaktion vom 3. zählt seit v502 nicht – bis v501: 149 € von 2 Leads)
    expect(computePlatformMoney({ accounts, deliveries, transactions, from: at(1), until: at(4) })).toMatchObject({ confirmed: 99, confirmedLeads: 1 });
    expect(computePlatformMoney({ accounts: [], deliveries, transactions, ...range })).toEqual({ confirmed: 0, confirmedLeads: 0, open: 0, openLeads: 0, byPlatform: [], /** v559: je Kunde */ byBuyer: [], buyerUserIds: [], buyerNames: [] });
    // dieselbe Rechnung wie die Kachel „Provision“ der Plattformen-Seite (Zeitbasis Zustelldatum)
    expect(read("../shared/partner-report.ts")).toContain('const filter: ReportFilter = { from: input.from, until: input.until, basis: "delivery" };');
  });

  it("Firmenkunden: Lead-Preise ohne Reklamierte – Lieferungen an Plattformen (erkannt am Käufer-Konto oder am Namen) zählen nicht; Plattformen bringen ihr Geld", () => {
    const row = (leadId: number, result: string, unitPrice: number, day: number, categoryId: number, buyerName: string, buyerUserId: number | null): RevenueDeliveryEvent => ({ leadId, result, unitPrice, occurredAt: at(day), categoryId, supplierId: null, buyerName, buyerUserId });
    const rows = [
      row(201, "angenommen", 40, 10, 1, "Firma Nord", 3), row(202, "reklamiert", 55, 10, 1, "Firma Nord", 3), row(203, "angeboten", 30, 11, 2, "Firma Nord", 3),
      row(204, "angenommen", 35, 11, 1, "Aroundhome GmbH", 7), row(205, "angenommen", 35, 12, 1, " wattfox käufer ", null), // Plattform am Konto bzw. am Namen (ohne Bestellung und Station)
      row(206, "abgelehnt", 40, 12, 1, "Firma Nord", 3), row(207, "angenommen", 40, 2, 1, "Firma Nord", 3),
    ];
    const money = computePlatformMoney({ accounts, deliveries, transactions, ...range });
    expect({ ...computeRevenueSplit(rows, money, range), /** v559: je Kunde – geprüft in v559 */ platformMoneyByBuyer: undefined }).toEqual({ companies: 70, companyLeads: 3, byCompany: [{ name: "Firma Nord", revenue: 70, leads: 3, byCategory: [{ categoryId: 1, leads: 2 }, { categoryId: 2, leads: 1 }] }], platforms: 135.5, platformConfirmedLeads: 2, platformOpen: 0, platformOpenLeads: 1, platformDelivered: 2, byPlatform: money.byPlatform, platformByBuyer: [{ name: "Aroundhome GmbH", leads: 1, byCategory: [{ categoryId: 1, leads: 1 }] }, { name: "wattfox käufer", leads: 1, byCategory: [{ categoryId: 1, leads: 1 }] }] /* v481: je Kunde seine Sparten */, bothLeads: 0, companyByCategory: [{ categoryId: 1, leads: 2 }, { categoryId: 2, leads: 1 }], platformByCategory: [{ categoryId: 1, leads: 2 }], total: 205.5 }); /* v502: ohne Haustür */ // seit v405 mit den Plattform-Käufern und „an beide“, seit v408 mit den Sparten je Seite
    expect(computeRevenueSplit(rows, money, { ...range, categoryIds: [1] })).toMatchObject({ companies: 40, companyLeads: 2, platformDelivered: 2 });
    // ohne Plattformen ist jeder Käufer ein Firmenkunde – zusammen genau die alten „Umsatz Leads“
    const none = computePlatformMoney({ accounts: [], deliveries: [], transactions: [], ...range });
    expect(computeRevenueSplit(rows, none, range)).toMatchObject({ companies: 140, companyLeads: 5, platforms: 0, platformDelivered: 0, total: 140 });
    expect(computeRevenueSplit(rows, none, range).byCompany.map((item) => ({ name: item.name, revenue: item.revenue, leads: item.leads }))).toEqual([{ name: "Firma Nord", revenue: 70, leads: 3 }, { name: "Aroundhome GmbH", revenue: 35, leads: 1 }, { name: "wattfox käufer", revenue: 35, leads: 1 }]); /* v481: dazu je Kunde seine Sparten */ // von welchen Kunden der Umsatz kommt – der stärkste zuerst
    // Server: Käufer der Auslieferung = Station mit eigenem Konto, sonst Käufer der Bestellung; nur für interne Zugänge
    const routers = read("./routers.ts");
    expect(routers).toContain("revenueSplit: leadopsProcedure.input(z.object({ from: z.coerce.date().optional(), until: z.coerce.date().optional(), categoryIds: z.array(z.number().int().positive()).max(200).optional(), /** v432 */ customers: customerScopeInput, /** v445 */ suppliers: supplierScopeInput }))"); // seit v445 mit dem Lieferanten-Filter
    expect(routers).toContain("buyerUserId: stopBuyerUserId ?? orderBuyerUserId ?? null"); expect(routers).toMatch(/const INTERNAL_QUERIES = new Set\(\["partnerReport", "partnerContacts", "revenueSplit"/);
    expect(read("./partner-report.ts")).toContain("export async function platformMoney(db: Db, tenantId: number, range: { from?: Date; until?: Date; categoryIds?: number[] | null; /** v432: nur diese Plattform-Konten (Kunden-Filter) */ onlyAccountIds?: number[] | null; /** v445: nur Geld für diese Leads (Lieferanten-Filter) */ onlyLeadIds?: ReadonlySet<number> | null })"); // seit v432 mit dem Kunden-Filter, seit v445 mit dem Lieferanten-Filter
    // Dashboard: zwei Kacheln mit Erklärung statt „Umsatz Leads“
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain('label="Umsatz aus Firmenkunden" hint={REVENUE_HINTS.companies}'); expect(dashboard).toContain('label="Umsatz aus Plattformen" hint={REVENUE_HINTS.platforms}');
    expect(dashboard).toContain('moneyList(firmLines, "firms", "Umsatz je Firmenkunde")'); // v570: je Firmenkunde eine Zeile mit Bild, Leads und Geld (seit v408 eigene Zeilen, bis v569 erst ab zwei) // seit v408 jeder Firmenkunde als eigene Zeile (vorher drei Schilder) expect(dashboard).not.toContain('label="Vorab abgelehnt"'); // „Vorab abgelehnt“ steht nur noch in der Bestellverteilung
    expect(dashboard).not.toContain('label="Umsatz Leads"'); expect(dashboard).toContain("const revenue = trpc.leadops.revenueSplit.useQuery(input, { retry: false, enabled: overview && range.valid && filtersReady, placeholderData: keepOnTick ? (previous) => previous : undefined });"); // v476: läuft nur die Uhr weiter, bleiben die Zahlen stehen; seit v432: wartet auf die gemerkten Kunden (seit v445 auch auf die gemerkten Lieferanten: filtersReady); seit v436 nur in der Übersicht
    expect(read("../client/src/bausteine.css")).toContain("/* Kacheln: Ausgelieferte Leads, Umsatz aus Firmenkunden, Umsatz aus Plattformen („Vorab abgelehnt“ steht seit v400 nur noch in der Bestellverteilung) */\n.db-rail{grid-template-columns:1.3fr repeat(2,minmax(0,1fr))}");
  });
});

describe("Version 400 – Plattformen mit den Filtern der Leiste", () => {
  it("mehrere Kategorien: die Karten zählen nur Leads dieser Kategorien; Haustür zählt seit v502 gar nicht – Server und Vorschau nehmen categoryIds an", () => {
    const card = (filter: Record<string, unknown>) => buildPartnerReport({ accounts, deliveries, transactions, filter: { ...range, basis: "delivery", ...filter } }).find((item) => item.account.id === 1)!;
    expect(card({}).counts).toMatchObject({ delivered: 3, confirmed: 1, open: 1, cancelled: 1, commission: 80 }); // v502: ohne die 100 € der Haustür
    expect(card({ categoryIds: [2] }).counts).toMatchObject({ delivered: 1, confirmed: 0, open: 1, commission: 0 });
    expect(card({ categoryIds: [1, 2] }).counts).toMatchObject({ delivered: 3, commission: 80 }); expect(card({ categoryIds: [1, 2], categoryId: 2 }).counts.delivered).toBe(3); // mehrere gehen vor einer
    expect(read("./routers.ts")).toMatch(/partnerReport: leadopsProcedure\.input\(z\.object\(\{[^}]*categoryIds: z\.array\(z\.number\(\)\.int\(\)\.positive\(\)\)\.max\(200\)\.nullable\(\)\.optional\(\)/);
    expect(read("./partner-report.ts")).toContain("categoryIds: query.categoryIds?.length ? query.categoryIds : null");
  });
});

describe("Version 400 – eine Leiste für Übersicht und Plattformen, Überschriften, Plattformen, Menü", () => {
  const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("/* ───────── Version 400: Dashboard"));
  const dashboard = read("../client/src/components/LiveDashboard.tsx") + read("../client/src/components/PeriodCategoryBar.tsx") + read("../client/src/lib/dashboardPeriod.ts") /* v429: die Leiste ist ein eigener Baustein (auch für die Gespräche) */;

  it("Leiste: links, schlank und dezent, eine Zeile – dieselbe für Übersicht und Plattformen (dort mit „Zeitraum nach“); Karte und Plattformen ohne eigene Filter; „Zurücksetzen“", () => {
    expect(dashboard).toContain('<section className="db-filterbar is-compact is-hero" aria-label={ariaLabel}>'); expect(dashboard).not.toContain('{tab === "uebersicht" && <section className="db-filterbar');
    expect(dashboard).toContain('{tab === "statistik" && <><span className="db-seg-line" aria-hidden="true" /><label className="db-seg db-seg-basis"'); expect(dashboard).toContain('<select aria-label="Zeitraum nach" value={basis}');
    expect(dashboard).toContain("<StatisticsWorkspace embedded filters={reportFilters} />"); expect(dashboard).toContain("const reportFilters = useMemo(() => ({ from: berlinDay(range.from), to: berlinDay(range.until), basis, categoryIds: scopeIds ?? null, customers: platformScope, suppliers }), [range, basis, scopeIds, platformScope, suppliers]);"); // seit v432 mit den gewählten Kunden, seit v445 mit den Lieferanten
    expect(dashboard).toContain("{changed && <button type=\"button\" className=\"db-reset\" onClick={onReset}"); expect(dashboard).toContain("onReset={resetFilters}"); expect(dashboard).not.toContain("die Plattformen bringen ihre eigenen Filter mit");
    expect(read("../client/src/components/PartnerReport.tsx")).toContain('{!filters && <section className="pr-filter" aria-label="Filter">'); expect(read("../client/src/components/LeadMap.tsx")).not.toContain("lead-map-controls");
    for (const group of ["Tage", "Wochen", "Monate", "Alles", "Selbst wählen"]) expect(dashboard).toContain(`{ label: "${group}", options: [`);
    expect(dashboard).not.toContain(": range.label}</span>"); // bis v399 stand der Zeitraum („Heute“) rechts noch einmal
    expect(dashboard).toContain('{(!range.valid || period === "custom" || period === "since" || period === "before" || period === "day") && <span className={`db-range'); // v495: auch „Einzelner Tag“
    expect(dashboard).toContain('<header className="page-intro"><div>{tab === "statistik"'); expect(dashboard).not.toContain("has-filterbar"); // der Kopf bleibt wie er ist – die Leiste ragt nicht hinein
    expect(dashboard).toContain('className="db-pick-cats db-seg db-seg-cats" caption={categoryCaption} words={categoryWords} pills />'); expect(dashboard).toContain('categoryCaption = "Kategorie"'); /* v483: auch im Dashboard „Kategorie“ (bis v482 „Sparten“) – wie in den Gesprächen seit v466 */ expect(dashboard).not.toContain("db-picked");
    expect(block).toContain(".db .db-filterbar.is-compact.is-hero{position:relative;z-index:6;display:flex;flex-wrap:nowrap;align-items:center;gap:0;width:fit-content;max-width:100%;min-height:48px;margin:0 0 16px;padding:4px;border-radius:14px}"); // links, so breit wie der Inhalt
    expect(block).toContain(".db-seg-text b,.cms-trigger.has-caption .cms-sum{min-width:0;overflow:hidden;font-size:13.5px;font-weight:700;"); // normale Schrift, nicht groß
    expect(block).toContain(".cms-trigger.has-caption .cms-pills{display:none}"); // Handy: statt Schildern „3 Sparten“ – die Zeile bleibt
    // Rot nur im hellen, Lila nur im dunklen Design
    for (const line of block.split("\n")) { if (/#fb2c36|#bc001d/i.test(line)) expect(line.trim().startsWith("html:not(.dark)")).toBe(true); if (/#9a90ff|#5b4fe0|#b9b2ff|130,120,255/i.test(line)) expect(line.trim().startsWith("html.dark")).toBe(true); }
    // Sparten-Feld: Überschrift, „n von m“, Schilder (höchstens drei, dann „+ n“); die Ansage nennt alle Namen
    const picker = read("../client/src/components/CategoryMultiSelect.tsx");
    expect(picker).toContain("const SHOWN_PILLS = 3;"); expect(picker).toContain('<span className="cms-text"><small>{caption}</small>');
    expect(picker).toContain('const spoken = pills && picked.length ? picked.map((category) => category.name).join(", ") : summary;');
  });

  it("Bestellverteilung: kurze Überschriften in einer Zeile; ⓘ ist ein Knopf und zeigt die Erklärung beim Klick (Tippen)", () => {
    for (const label of ["Ausgeliefert", "Dublette", "Abgelehnt", "Storno", "Umsatz"]) expect(dashboard).toContain(`label: "${label}", name: "`); /* v472: ohne Gepusht und Annahme – „Angenommen“ heißt „Ausgeliefert“; v481: ohne Reklamiert und Übrig */
    expect(css).toContain(".db .db-orders th{vertical-align:bottom;white-space:nowrap;text-transform:none!important;letter-spacing:0!important;font-size:11.5px;font-weight:600}");
    expect(dashboard).toContain('<InfoTip label={figure.name} text={figure.hint} className="db-th-info" />');
    const tip = read("../client/src/components/InfoTip.tsx");
    expect(tip).toContain("onClick={(event) => { event.preventDefault(); event.stopPropagation(); if (open && pinned.current) { pinned.current = false; setOpen(false); } else { pinned.current = true; setOpen(true); } }}");
    expect(tip).toContain('<PopoverContent side="top"');
  });

  it("„Plattformen“ statt „Integrationen“ im Dashboard; im Menü die Lead-Kategorien vor der Automatisierung", () => {
    expect(dashboard).toContain('<BarChart3 className="h-3.5 w-3.5" aria-hidden="true" /> Plattformen</button>'); expect(dashboard).not.toMatch(/> Integrationen<\/button>/);
    expect(read("../client/src/components/PartnerReport.tsx")).toContain('aria-label="Alle Partner zusammen"'); // seit v406 – darüber stehen die Namen in Worten expect(read("../client/src/components/StatisticsWorkspace.tsx")).toContain("<h1>Plattformen</h1>");
    expect(read("../client/src/components/FluxoraWorkspace.tsx")).toContain('{ label: "LEAD-OPERATIONS", pages: ["Leads", "Bestellungen", "Lead-Kategorien", "Automatisierung", "Reklamationen", "Tags"] }');
  });
});
