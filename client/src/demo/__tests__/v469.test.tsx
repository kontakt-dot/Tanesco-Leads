import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { buyerGroupKey, groupOrderRows, orderGroupLine, orderGroupParts, type OrderGroupRow } from "../../../../shared/order-groups";
import { categoryRanker } from "../../../../shared/category-order";
/** v536: die Zeilen eines Kunden stehen in der festen Reihenfolge der Kategorien (Photovoltaik, Wärmepumpe, dann wie die Liste) */
const rankOf = async () => categoryRanker(await callProcedure("leadops.listCategories", undefined) as Array<{ id: number; name: string; shortcode?: string | null }>);

/**
 * Version 469 – Vorschau, zwei Wünsche vom 09.12. zum Dashboard (alle Namen der Vorschau sind erfunden):
 *  • „Ich will, dass hier die Kunden zusammenstehen“ – „dass man sieht, welche Kategorien zu welchen Kunden gehören“ (die Farbe der Nummer hat verwirrt)
 *  • „Ich will, dass hier auch die Filter von oben stehen – Zeitraum, Sparten, Kunden, Lieferanten –, damit ich hier direkt filtern kann“ (Lead-Karte)
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 50) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (node: Element | null | undefined, value: string, wait = 900) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = OrderGroupRow & { orderName: string; orderNumber: string };
const count = (value: number) => value.toLocaleString("de-DE"); const rate = (part: number, whole: number) => whole > 0 ? `${((part / whole) * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %` : "–";
const money = (value: number) => value.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
/* v472: nur noch, was ankam; v476: dazu wieder Dublette und Abgelehnt; v481: ohne Reklamiert und Übrig – in der obersten Zeile eines Kunden unter jeder Zahl ihr Anteil, Storno mit Zahl und Anteil */ const dash = (value: number) => (value > 0 ? count(value) : "–");
const figures = (row: Record<string, number>, top = false, total = false) => { const sent = row.accepted + row.rejected; const pct = (part: number) => (top && sent > 0 ? rate(part, sent) : ""); const dups = Math.min(row.rejected, row.duplicates ?? 0); const refused = Math.max(0, row.rejected - dups);
  return [`${count(row.accepted)}${total ? `gesamt${sent > 0 ? ` · ${rate(row.accepted, sent)}` : ""}` /* v493: Summe eines Kunden mit mehreren Zeilen */ : pct(row.accepted)}`, dups ? `${count(dups)}${pct(dups)}` : dash(0), refused ? `${count(refused)}${pct(refused)}` : dash(0), row.cancelled ? `${count(row.cancelled)}${rate(row.cancelled, row.accepted)}` : "0", money(row.revenue)].map(clean); };
const cells = (tr: Element) => Array.from(tr.querySelectorAll("td:not(.db-quota-cell)" /* v527: ohne „Kontingent“ */)).slice(-5).map((td) => clean(td.textContent));
const table = (name: string) => (getStore().tables as unknown as Record<string, Array<Record<string, any>>>)[name];
/** Ein Kunde mit genau einer Zeile – direkt beliefert (ohne Auslieferung) und so stark, dass er in der Tabelle ganz oben steht. */
const singleCustomer = async (name = "V469 Einzelkunde GmbH") => {
  const before = groupOrderRows((await call("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() })).rows as Row[], await rankOf());
  const lead = table("leads").find((row) => row.kind !== "vertrieb")!; const now = new Date(); const many = (before[0]?.totals.pushed ?? 0) + 1; const next = Math.max(...table("leadDeliveries").map((row) => Number(row.id) || 0)) + 1;
  for (let index = 0; index < many; index += 1) table("leadDeliveries").push({ id: next + index, tenantId: lead.tenantId, leadId: lead.id, chainId: null, stopId: null, orderId: null, buyerName: name, unitPrice: "10.00", result: "angenommen", skipReason: null, windowEndsAt: null, acceptedAt: now, claimId: null, occurredAt: now });
  return { name, pushed: many };
};
const mapBar = (root: Element) => root.querySelector<HTMLElement>(".lead-map-panel .lead-map-filters .db-filterbar");
const topBar = (root: Element) => root.querySelector<HTMLElement>(".db > .db-filterbar");

describe("Version 469 – Dashboard: Kunden stehen zusammen, Filter direkt in der Lead-Karte", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Auslieferungsverteilung: jeder Kunde steht einmal da – darunter seine Zeilen, bei mehreren mit Summe; die Nummer zählt die Kunden und hat keine Kategorie-Farbe", async () => {
    const single = await singleCustomer(); // dazu ein Kunde mit nur einer Zeile – er steht als stärkster oben
    const root = await open("page=Dashboard&period=all"); await until(() => root.querySelectorAll("#dashboard-bestellverteilung tbody.db-group").length > 0);
    const data = await call("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }) as { rows: Row[]; totals: Record<string, number> };
    const groups = groupOrderRows(data.rows, await rankOf()); const shown = groups.slice(0, 10);
    // v559: Umsatz mit seiner Art – Firmenkunden „PPL“, Plattformen ihr validiertes Geld („8 validiert“), seit v561 auch jede ihrer Zeilen; „Gesamt“ = PPL + validiert
    const split = await call("leadops.revenueSplit", { from: new Date(0), until: new Date() }) as { platforms: number; platformByBuyer: Array<{ name: string }>; platformMoneyByBuyer: Array<{ name: string; confirmed: number; confirmedLeads: number }> };
    const platformKeys = new Set([...split.platformByBuyer, ...split.platformMoneyByBuyer].map((row) => buyerGroupKey(row.name)));
    const revenueHead = (group: { key: string; totals: { revenue: number } }) => { if (!platformKeys.has(group.key)) return clean(`${money(group.totals.revenue)}PPL`); const paid = split.platformMoneyByBuyer.find((row) => buyerGroupKey(row.name) === group.key); return clean(`${money(paid?.confirmed ?? 0)}${paid?.confirmedLeads ? `${count(paid.confirmedLeads)} validiert` : "validiert"}`); };
    const pplTotal = groups.filter((group) => !platformKeys.has(group.key)).reduce((sum, group) => sum + group.totals.revenue, 0);
    const rowValidated = (row: { validated?: { amount: number; leads: number } | null }) => clean(`${money(row.validated?.amount ?? 0)}${row.validated?.leads ? `${count(row.validated.leads)} validiert` : "validiert"}`); // v561: Zeile einer Plattform – ihr eigenes Geld
    expect(groups.some((group) => group.rows.length > 1), "die Vorschau hat einen Kunden mit mehreren Zeilen").toBe(true); expect(groups[0]).toMatchObject({ buyerName: single.name, orders: 0, manual: true }); expect(groups[0].rows).toHaveLength(1); expect(groups[0].totals.pushed).toBe(single.pushed);
    const section = root.querySelector("#dashboard-bestellverteilung")!; const blocks = Array.from(section.querySelectorAll("tbody.db-group")); expect(blocks).toHaveLength(shown.length);
    // jeder Kunde einmal, in der Reihenfolge seiner Summe, mit der Nummer 1, 2, 3 …
    const names = blocks.map((block) => clean(block.querySelector(".db-customer strong")?.textContent)); expect(names).toEqual(shown.map((group) => group.buyerName)); expect(new Set(names).size).toBe(names.length);
    expect(blocks.map((block) => block.querySelectorAll(".db-customer")).every((list) => list.length === 1)).toBe(true);
    expect(blocks.map((block) => clean(block.querySelector(".db-customer em")?.textContent))).toEqual(shown.map((_, index) => String(index + 1)));
    expect(shown.map((group) => group.totals.accepted)).toEqual([...shown.map((group) => group.totals.accepted)].sort((a, b) => b - a)); // v472: nach „Ausgeliefert“
    blocks.forEach((block, index) => {
      const group = shown[index]; const rows = Array.from(block.querySelectorAll("tr")); expect(block.getAttribute("aria-label")).toBe(`Kunde: ${group.buyerName}`);
      if (group.rows.length === 1) { // eine Zeile: alles in einer Zeile – Kunde mit Kategorie, daneben Lieferant und Auslieferung
        expect(rows).toHaveLength(1); expect(rows[0].className).toBe("db-group-head db-group-only"); expect(cells(rows[0]).slice(0, 4)).toEqual(figures(group.rows[0] as unknown as Record<string, number>, true).slice(0, 4)); expect(cells(rows[0])[4]).toBe(revenueHead(group)); // v559
        // v485: links Name und Kategorie, in der Mitte Lieferant und Auslieferung – wie bei den anderen Zeilen (bis v484 stand beides links unter dem Namen)
        // v492: Lieferant, Auslieferung und Lead-Kategorie je in einer eigenen Spalte – die Kategorie direkt vor den Zahlen
        const tds = rows[0].querySelectorAll("td"); expect(clean(tds[1]?.querySelector(".db-supply-name")?.textContent)).toBe(group.rows[0].supplierName); expect(Boolean(tds[1]?.querySelector(".db-direct"))).toBe(!(group.rows[0] as unknown as { hasChain: boolean }).hasChain); expect(clean(tds[2]?.querySelector(".db-order-name")?.textContent)).toBe(group.rows[0].orderName); expect(clean(tds[3]?.querySelector(".db-cat .dash-pill")?.textContent)).toBe(group.rows[0].categoryName);
        expect(rows[0].querySelector(".db-customer small")).toBeNull(); expect(tds[0].querySelector(".dash-pill")).toBeNull(); expect(tds[0].getAttribute("colspan")).toBeNull();
      } else { // mehrere Zeilen: oben die Summe des Kunden, darunter jede Zeile
        expect(rows).toHaveLength(group.rows.length + 1); expect(rows[0].className).toBe("db-group-head"); expect(cells(rows[0]).slice(0, 4)).toEqual(figures(group.totals, true, true).slice(0, 4)); expect(cells(rows[0])[4]).toBe(revenueHead(group)); // v559
        expect(clean(rows[0].querySelector(".db-customer small")?.textContent)).toBe(`${orderGroupLine(group)} · ${orderGroupParts(group)}`); expect(rows[0].querySelector("td")?.getAttribute("colspan")).toBe("4"); // die Zeile des Kunden geht über alle vier Textspalten (v492; vorher zwei)
        rows.slice(1).forEach((tr, position) => { expect(tr.className).toBe("db-group-row"); expect(cells(tr).slice(0, 4)).toEqual(figures(group.rows[position] as unknown as Record<string, number>).slice(0, 4)); expect(cells(tr)[4]).toBe(platformKeys.has(group.key) ? rowValidated(group.rows[position]) : clean(money(group.rows[position].revenue))); /* v559; v561: je Zeile ihr validiertes Geld */ const tds = tr.querySelectorAll("td"); expect(tds[0].className).toBe("db-tree"); expect(tds[0].querySelector(".dash-pill")).toBeNull(); expect(clean(tds[3].querySelector(".db-cat .dash-pill")?.textContent)).toBe(group.rows[position].categoryName); expect(tr.querySelector(".db-customer")).toBeNull(); expect(clean(tds[1].querySelector(".db-supply-name")?.textContent)).toBe(group.rows[position].supplierName); expect(clean(tds[2].querySelector(".db-order-name")?.textContent)).toBe(group.rows[position].orderName); }); /* v492: links nur die Linie, dann Lieferant, Auslieferung und Kategorie (v483–v491: links die Kategorie) */
      }
    });
    // keine Farbe der Kategorie mehr an der Zeile oder der Nummer – farbig ist nur das Schild der Sparte
    expect(section.querySelector("tbody tr[style]")).toBeNull(); expect(section.querySelector(".db-customer em[style]")).toBeNull(); expect(section.querySelector("tbody .dash-pill.cat-strong[style]")).toBeTruthy();
    expect(clean(section.querySelector("thead th")?.textContent)).toBe("Kunde");
    expect(clean(section.querySelector(".db-count")?.textContent)).toBe(groups.length > 10 ? `10 von ${groups.length} Kunden` : `${groups.length} ${groups.length === 1 ? "Kunde" : "Kunden"}`);
    const total = section.querySelector("tfoot tr")!; expect(clean(total.querySelector("th")?.textContent)).toMatch(/^Gesamt/); expect(cells(total).slice(0, 4)).toEqual(figures(data.totals, true).slice(0, 4)); // v481: in „Gesamt“ unter jeder Zahl ihr Anteil
    expect(cells(total)[4]).toBe(clean(money(Math.round((pplTotal + split.platforms) * 100) / 100))); // v559: Gesamt = PPL + validiert = Gesamtumsatz oben
    expect(clean(section.querySelector(".panel-title p")?.textContent)).toBe("Je Kunde seine Kategorien, Lieferanten und Auslieferungen – bei mehreren Zeilen mit Summe. „Ausgeliefert“ ist beim Kunden angekommen; daneben, was er nicht genommen hat (Dublette, Abgelehnt) – das steckt nicht in „Ausgeliefert“. In der obersten Zeile je Kunde und in „Gesamt“ steht unter jeder Zahl ihr Anteil. Ein Klick auf „Abgelehnt“ führt zu „API-Fehler“ zum Korrigieren, ein Klick auf „Storno“ zu den Stornos unter „Reklamationen“. Warum abgelehnt? Absagen auswerten"); // v476; v480: drei Blöcke; v481: ohne Reklamiert, mit Prozenten und Klicks
  }, 60_000);

  it("ein Klick auf die Summe eines Kunden zeigt die Leads aller seiner Zeilen – so viele, wie die Summe sagt", async () => {
    const root = await open("page=Dashboard&period=all"); await until(() => root.querySelectorAll("#dashboard-bestellverteilung tbody.db-group").length > 0);
    const range = { from: new Date(0), until: new Date() }; const data = await call("leadops.orderDeliveryStatistics", range) as { rows: Row[] };
    const group = groupOrderRows(data.rows, await rankOf()).slice(0, 10).find((item) => item.rows.length > 1 && item.totals.accepted > 0)!; expect(group).toBeTruthy();
    expect((await call("leadops.orderDistributionLeads", { ...range, rowKey: null, buyer: group.buyerName, figure: "pushed" })).total).toBe(group.totals.pushed);
    expect((await call("leadops.orderDistributionLeads", { ...range, rowKey: null, buyer: group.buyerName, figure: "accepted" })).total).toBe(group.totals.accepted);
    expect((await call("leadops.orderDistributionLeads", { ...range, rowKey: null, buyer: "Diesen Kunden gibt es nicht", figure: "pushed" })).total).toBe(0);
    const block = Array.from(root.querySelectorAll("#dashboard-bestellverteilung tbody.db-group")).find((node) => node.getAttribute("aria-label") === `Kunde: ${group.buyerName}`)!;
    const pushed = block.querySelector<HTMLButtonElement>("tr.db-group-head .db-pick")!; expect(pushed.getAttribute("aria-label")).toBe(`Ausgeliefert: ${group.totals.accepted} ${group.totals.accepted === 1 ? "Lead" : "Leads"} ansehen`); // v472: die erste Zahl ist „Ausgeliefert“
    await click(pushed, 900); await until(() => Boolean(document.querySelector(".db-pick-dialog .db-pick-list li")));
    const dialog = document.querySelector(".db-pick-dialog")!; expect(dialog.querySelectorAll(".db-pick-list li")).toHaveLength(Math.min(500, group.totals.accepted));
    expect(clean(dialog.querySelector(".db-pick-count")?.textContent)).toBe(`· ${group.totals.accepted} ${group.totals.accepted === 1 ? "Lead" : "Leads"}`);
    expect(clean(dialog.textContent)).toContain(`${group.buyerName} · alle ${group.rows.length} Zeilen`); expect(dialog.querySelector(".db-pick-note small")).toBeNull(); // „an …“ steht nur bei „Gesamt“
  }, 60_000);

  it("Lead-Karte: die Filter stehen direkt in der Karte – es sind dieselben wie oben, eine Wahl gilt für die ganze Seite", async () => {
    const root = await open("page=Dashboard&period=all", 3200); await until(() => Boolean(mapBar(root)) && root.querySelectorAll(".lead-map-zone").length > 0);
    const bar = mapBar(root)!; expect(bar.getAttribute("aria-label")).toBe("Filter der Lead-Karte"); expect(topBar(root)!.getAttribute("aria-label")).toBe("Filter");
    // Zeitraum, Sparten, Kunden, Lieferanten – in dieser Reihenfolge
    expect(Array.from(bar.querySelectorAll(".db-seg-text small, .cms-text small")).map((node) => clean(node.textContent))).toEqual(["Zeitraum", "Kategorie" /* v483 */, "Kunden", "Lieferanten"]);
    const period = () => mapBar(root)!.querySelector<HTMLSelectElement>('select[aria-label="Lead-Karte: Zeitraum"]')!; const topPeriod = () => topBar(root)!.querySelector<HTMLSelectElement>('select[aria-label="Dashboard-Zeitraum"]')!;
    expect(period().value).toBe("all"); expect(topPeriod().value).toBe("all"); expect(root.querySelectorAll(".db-reset")).toHaveLength(0);
    // an der Karte gewählt → gilt oben mit (und umgekehrt)
    await type(period(), "last_30", 1500); expect(topPeriod().value).toBe("last_30"); expect(window.localStorage.getItem("tanesco.dashboard-period")).toBe("last_30"); expect(root.querySelectorAll(".db-reset")).toHaveLength(2);
    await type(topPeriod(), "all", 1500); expect(period().value).toBe("all"); expect(root.querySelectorAll(".db-reset")).toHaveLength(0);
    // Lieferant an der Karte wählen: Tabelle, Leiste oben und Karte folgen
    await click(mapBar(root)!.querySelector(".db-seg-suppliers .cms-trigger"), 500);
    const signal = Array.from(mapBar(root)!.querySelectorAll<HTMLButtonElement>(".db-seg-suppliers .cms-option")).find((node) => clean(node.querySelector(".cms-name")?.textContent) === "Signal Ads")!; expect(signal).toBeTruthy();
    await click(signal, 1600);
    expect(mapBar(root)!.querySelector(".db-seg-suppliers .cms-trigger")!.getAttribute("aria-label")).toBe("Lieferanten wählen: Signal Ads"); expect(topBar(root)!.querySelector(".db-seg-suppliers .cms-trigger")!.getAttribute("aria-label")).toBe("Lieferanten wählen: Signal Ads");
    await until(() => { const names = Array.from(root.querySelectorAll("#dashboard-bestellverteilung tbody .db-supply-name")).map((node) => clean(node.textContent)); return names.length > 0 && names.every((name) => name === "Signal Ads"); });
    expect(new Set(Array.from(root.querySelectorAll("#dashboard-bestellverteilung tbody .db-supply-name")).map((node) => clean(node.textContent)))).toEqual(new Set(["Signal Ads"]));
    const key = (await call("leadops.dashboardSuppliers")).suppliers.find((row: { name: string }) => row.name === "Signal Ads").key as string;
    const geo = await call("leadops.deliveryGeo", { from: new Date(0), until: new Date(), suppliers: [key] });
    await until(() => clean(root.querySelector(".lead-map-panel .panel-title > span")?.textContent).startsWith(`${geo.totals.delivered} geliefert`));
    expect(clean(root.querySelector(".lead-map-panel .panel-title > span")?.textContent)).toContain(`${geo.totals.delivered} geliefert`);
    // „Zurücksetzen“ an der Karte setzt alles zurück – auch oben
    await click(mapBar(root)!.querySelector(".db-reset"), 1500);
    expect(topBar(root)!.querySelector(".db-seg-suppliers .cms-trigger")!.getAttribute("aria-label")).toBe("Lieferanten wählen: Alle Lieferanten"); expect(root.querySelectorAll(".db-reset")).toHaveLength(0);
  }, 90_000);

  it("fehlt ein Tag, steht statt der Karte ein Hinweis – die Filter bleiben stehen (dieselbe Leiste, kein neues Feld beim Tippen)", async () => {
    const root = await open("page=Dashboard&period=all", 3200); await until(() => Boolean(mapBar(root)) && Boolean(root.querySelector(".lead-map-grid")));
    const before = mapBar(root)!;
    await type(before.querySelector('select[aria-label="Lead-Karte: Zeitraum"]'), "custom", 1200);
    const from = mapBar(root)!.querySelector<HTMLInputElement>('input[aria-label="Lead-Karte: Zeitraum von"]')!; expect(from).toBeTruthy(); expect(root.querySelector(".lead-map-grid")).toBeTruthy(); // die letzten 7 Tage sind vorbelegt
    await type(from, "", 1200);
    expect(root.querySelector(".lead-map-grid")).toBeNull(); expect(clean(root.querySelector(".lead-map-wait")?.textContent)).toBe("Wähle einen vollständigen Zeitraum – dann erscheint die Karte.");
    expect(mapBar(root)).toBe(before); expect(mapBar(root)!.querySelector('input[aria-label="Lead-Karte: Zeitraum von"]')).toBe(from); // dasselbe Feld – der Platz zum Tippen bleibt
    expect(clean(mapBar(root)!.querySelector(".db-range")?.textContent)).toBe("Bitte Tag wählen"); expect(root.querySelector("#dashboard-karte .lead-map-panel h2")?.textContent).toBe("Wo fließen die Leads?");
    await click(mapBar(root)!.querySelector(".db-reset"), 1600);
    await until(() => Boolean(root.querySelector(".lead-map-grid"))); expect(root.querySelector(".lead-map-wait")).toBeNull(); expect(mapBar(root)).toBe(before);
  }, 60_000);

  it("Leads: „Käufer“ findet, wer den Lead bekommen hat (nicht nur die von Hand zugeordneten) – „Lieferant“ auch nach dem Namen am Lead; Quellen ohne Profil sind wählbar", async () => {
    // zwei Käufer, ein Lieferanten-Profil, eine Quelle ohne Profil – und sechs Leads wie im Ablauf-Test „v469b.“
    const buyer = async (company: string, mail: string) => { const created = await call("leadops.createMember", { firstName: "Kira", lastName: "Kauf", company, email: `${mail}@kunde.example`, password: "Sicher!Passwort2026", kind: "benutzer", status: "aktiv" }); return { userId: created.userId as number, company }; };
    const A = await buyer("V469 Filter Nord GmbH", "v469-nord"); const B = await buyer("V469 Filter Süd AG", "v469-sued");
    await call("leadops.createCategory", { shortcode: "V469F", name: "V469 Filter", defaultLeadPrice: "40.00" }); const cat = table("leadCategories").find((row) => row.shortcode === "V469F")!;
    await call("leadops.createSupplier", { name: "V469 Quelle Profil", status: "aktiv" }); const profile = table("suppliers").find((row) => row.name === "V469 Quelle Profil")!; const door = "V469 Haustür Nord";
    const template = table("leads").find((row) => row.kind !== "vertrieb")!; let nextLead = Math.max(...table("leads").map((row) => Number(row.id) || 0)) + 1; let nextDelivery = Math.max(...table("leadDeliveries").map((row) => Number(row.id) || 0)) + 1;
    const lead = (index: number, extra: Record<string, unknown> = {}) => { const row = { ...template, id: nextLead++, publicId: `V469F${index}`, categoryId: cat.id, firstName: "Lea", lastName: `Filter${index}`, email: `v469f-${index}@example.de`, phone: `+49 30 46910${index}`, status: "zugewiesen", supplierId: null, supplierName: null, assignedUserId: null, assignedAt: null, metadata: {}, createdAt: new Date(Date.now() - index * 60_000), ...extra }; table("leads").push(row); return row as { id: number; publicId: string }; };
    const deliver = (leadId: number, buyerName: string, result: string, minutesAgo: number) => { const at = new Date(Date.now() - minutesAgo * 60_000); table("leadDeliveries").push({ id: nextDelivery++, tenantId: template.tenantId, leadId, chainId: null, stopId: null, orderId: null, buyerName, unitPrice: "40.00", result, skipReason: null, windowEndsAt: null, acceptedAt: result === "angenommen" ? at : null, claimId: null, occurredAt: at }); };
    const l1 = lead(1, { supplierId: profile.id, supplierName: profile.name }); deliver(l1.id, A.company, "angenommen", 30);
    const l2 = lead(2, { supplierName: "  V469 QUELLE PROFIL " }); deliver(l2.id, A.company, "abgelehnt", 30); deliver(l2.id, B.company, "angenommen", 20);
    const l3 = lead(3, { supplierName: door }); deliver(l3.id, A.company, "abgelehnt", 30);
    const l4 = lead(4, { assignedUserId: A.userId });
    const l5 = lead(5, { supplierId: profile.id, supplierName: profile.name }); deliver(l5.id, B.company, "angenommen", 30); deliver(l5.id, A.company, "angenommen", 10);
    const l6 = lead(6); deliver(l6.id, A.company, "übersprungen", 30);
    const list = (extra: Record<string, unknown>) => call("leadops.listLeadsPaged", { categoryId: cat.id, page: 1, pageSize: 50, ...extra }) as Promise<{ total: number; counts: { alle: number }; rows: Array<Record<string, any>> }>;
    const ids = (result: { rows: Array<Record<string, any>> }) => result.rows.map((row) => row.publicId as string).sort(); const all = (...rows: Array<{ publicId: string }>) => rows.map((row) => row.publicId).sort();
    expect(ids(await list({}))).toEqual(all(l1, l2, l3, l4, l5, l6));
    const nord = await list({ buyerId: A.userId }); expect(ids(nord)).toEqual(all(l1, l3, l4, l5)); expect(nord.total).toBe(4); expect(nord.counts.alle).toBe(4);
    const rowOf = (result: { rows: Array<Record<string, any>> }, publicId: string) => result.rows.find((row) => row.publicId === publicId)!;
    expect(rowOf(nord, l1.publicId)).toMatchObject({ buyerName: A.company, deliveryResult: "angenommen" }); expect(rowOf(nord, l3.publicId)).toMatchObject({ buyerName: A.company, deliveryResult: "abgelehnt" }); expect(rowOf(nord, l4.publicId)).toMatchObject({ buyerName: A.company, deliveryResult: null });
    const sued = await list({ buyerId: B.userId }); expect(ids(sued)).toEqual(all(l2, l5)); expect(rowOf(sued, l5.publicId)).toMatchObject({ buyerName: B.company, deliveryResult: "angenommen" }); expect(rowOf(await list({}), l5.publicId)).toMatchObject({ buyerName: A.company });
    expect(ids(await list({ buyerId: A.userId, deliveryResult: "abgelehnt" }))).toEqual(all(l3));
    expect(ids(await list({ supplierId: profile.id }))).toEqual(all(l1, l2, l5)); expect(ids(await list({ supplierSource: door.toLowerCase() }))).toEqual(all(l3)); expect(ids(await list({ supplierSource: "" }))).toEqual(all(l4, l6));
    expect(ids(await list({ buyerId: A.userId, supplierId: profile.id }))).toEqual(all(l1, l5));
    // Oberfläche: Käufer wählen – dieselbe Zahl; Lieferant: Profile wie bisher, darunter „Ohne Lieferanten-Profil“ mit der Quelle
    const root = await open("page=Leads", 2600); await until(() => Boolean(root.querySelector(".lt-foot-count b")));
    const found = () => Number(clean(root.querySelector(".lt-foot-count b")?.textContent).replace(/\./g, "")); const everything = found();
    const buyerSelect = root.querySelector<HTMLSelectElement>('select[aria-label="Käufer wählen"]')!; expect(Array.from(buyerSelect.options).some((option) => option.value === String(A.userId) && clean(option.textContent) === A.company)).toBe(true);
    await type(buyerSelect, String(A.userId), 1400); await until(() => found() === 4); expect(found()).toBe(4); // bis v468: 1 (nur der von Hand zugeordnete Lead)
    await type(buyerSelect, "", 1200); await until(() => found() === everything);
    const supplierSelect = root.querySelector<HTMLSelectElement>('select[aria-label="Lieferant wählen"]')!; await until(() => Boolean(supplierSelect.querySelector("optgroup")));
    const group = supplierSelect.querySelector("optgroup")!; expect(group.getAttribute("label")).toBe("Ohne Lieferanten-Profil"); const sources = Array.from(group.querySelectorAll("option")).map((option) => [option.value, clean(option.textContent)]);
    expect(sources).toContainEqual([`name:${door.toLowerCase()}`, door]); expect(sources.some(([value]) => value === "name:v469 quelle profil")).toBe(false); // heißt wie ein Profil – zählt beim Profil mit
    expect(Array.from(supplierSelect.querySelectorAll(":scope > option")).map((option) => clean(option.textContent))).toContain("V469 Quelle Profil");
    await type(supplierSelect, `name:${door.toLowerCase()}`, 1400); await until(() => found() === 1); expect(found()).toBe(1);
    await type(supplierSelect, String(profile.id), 1400); await until(() => found() === 3); expect(found()).toBe(3); // mit dem Lead, bei dem nur der Name am Lead steht
  }, 90_000);
});
