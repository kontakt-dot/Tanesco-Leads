import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { buyerGroupKey, groupOrderRows, orderGroupLine, orderGroupParts, shownOrderGroups, type OrderGroupRow } from "../shared/order-groups";
import { computeOrderDistribution, ORDER_PICK_FIGURES, type OrderDistributionEvent } from "./statistics";

/**
 * Version 469 (09.12.) – zwei Wünsche zum Dashboard:
 *  1. „Ich will, dass hier die Kunden zusammenstehen … sonst ist das schwer zu lesen, wenn da Kunden überall doppelt und dreifach stehen.“ –
 *     danach: „Das Einzige, was mich verwirrt hat, waren diese Farbkategorien. Wir müssen das besser übersichtlich machen, dass man sieht,
 *     welche Kategorien zu welchen Kunden gehören.“
 *     → Auslieferungsverteilung je Kunde: jeder Kunde einmal, darunter seine Zeilen, bei mehreren mit Summe; die Nummer zählt die Kunden und
 *       hat keine Kategorie-Farbe mehr.
 *  2. „Ich will, dass hier auch die Filter von oben stehen – Zeitraum, Sparten, Kunden, Lieferanten –, damit ich hier direkt filtern kann.“
 *     → dieselbe Leiste noch einmal direkt in der Lead-Karte.
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");
const row = (key: string, buyerName: string, figures: Partial<OrderGroupRow> = {}): OrderGroupRow => ({ key, orderId: 1, buyerName, supplierName: "Lieferant Eins", categoryId: 1, categoryName: "Photovoltaik", pushed: 0, rejected: 0, duplicates: 0, accepted: 0, claims: 0, claimsOlder: 0, cancelled: 0, remaining: 0, revenue: 0, ...figures });

describe("Version 469 – Auslieferungsverteilung: je Kunde zusammen", () => {
  // so kommen die Zeilen vom Server: die stärkste Zeile zuerst – die Kunden stehen durcheinander
  const rows = [
    row("a1", "Sonnenfeld GmbH", { pushed: 7, rejected: 2, duplicates: 1, accepted: 5, claims: 1, remaining: 4, cancelled: 1, revenue: 200.1 }),
    row("b1", "Windkraft Nord AG", { orderId: 2, pushed: 6, accepted: 6, remaining: 6, revenue: 300 }),
    row("a2", "Sonnenfeld GmbH", { orderId: 3, supplierName: "Lieferant Zwei", categoryId: 2, categoryName: "Wärmepumpe", pushed: 3, rejected: 1, accepted: 2, claims: 1, claimsOlder: 1, remaining: 2, revenue: 100.2 }),
    row("c1", "Dachwerk Süd", { orderId: null, pushed: 2, accepted: 2, remaining: 2, revenue: 80 }),
    row("a3", " sonnenfeld gmbh ", { orderId: null, pushed: 1, accepted: 1, remaining: 1, revenue: 40 }),
  ];
  const groups = groupOrderRows(rows);

  it("jeder Kunde steht einmal da – seine Zeilen bleiben in ihrer Reihenfolge, der stärkste Kunde steht oben", () => {
    expect(groups.map((group) => group.buyerName)).toEqual(["Sonnenfeld GmbH", "Windkraft Nord AG", "Dachwerk Süd"]);
    expect(groups.map((group) => group.rows.map((item) => item.key))).toEqual([["a1", "a2", "a3"], ["b1"], ["c1"]]);
    expect(groups.flatMap((group) => group.rows)).toHaveLength(rows.length); // keine Zeile geht verloren, keine steht doppelt
    expect(buyerGroupKey(" Sonnenfeld GMBH ")).toBe("sonnenfeld gmbh"); expect(groups[0].key).toBe("sonnenfeld gmbh"); // Schreibweise und Leerzeichen am Rand trennen nicht
  });

  it("die Zeile des Kunden trägt die Summe seiner Zeilen – alle Kunden zusammen ergeben „Gesamt“", () => {
    expect(groups[0].totals).toEqual({ pushed: 11, rejected: 3, duplicates: 1, accepted: 8, claims: 2, claimsOlder: 1, cancelled: 1, remaining: 7, revenue: 340.3 });
    expect(groups[1].totals).toMatchObject({ pushed: 6, accepted: 6, revenue: 300 }); expect(groups[2].totals).toMatchObject({ pushed: 2, accepted: 2, revenue: 80 });
    for (const figure of ["pushed", "rejected", "duplicates", "accepted", "claims", "claimsOlder", "cancelled", "remaining"] as const) expect(groups.reduce((sum, group) => sum + group.totals[figure], 0), figure).toBe(rows.reduce((sum, item) => sum + (item[figure] ?? 0), 0));
    expect(groups.map((group) => group.totals.pushed)).toEqual([11, 6, 2]); // meiste gepusht zuerst
    // bei gleich vielen: mehr angenommen zuerst, dann der Name
    expect(groupOrderRows([row("x", "Zeta", { pushed: 2, accepted: 1 }), row("y", "Alpha", { pushed: 2, accepted: 1 }), row("z", "Mitte", { pushed: 2, accepted: 2 })]).map((group) => group.buyerName)).toEqual(["Mitte", "Alpha", "Zeta"]);
    expect(groupOrderRows([])).toEqual([]);
  });

  it("in Worten: „Summe aus 3 Zeilen“ und was zusammengezählt ist – „Manuell ausgeliefert“ zählt nicht als Auslieferung", () => {
    expect(groups[0]).toMatchObject({ orders: 2, manual: true, suppliers: 2, categories: 2 }); expect(groups[1]).toMatchObject({ orders: 1, manual: false, suppliers: 1, categories: 1 }); expect(groups[2]).toMatchObject({ orders: 0, manual: true });
    expect(orderGroupLine(groups[0])).toBe("Summe aus 3 Zeilen"); expect(orderGroupLine({ rows: [rows[0]] })).toBe("Summe aus 1 Zeile");
    expect(orderGroupParts(groups[0])).toBe("2 Lieferanten · 2 Kategorien"); expect(orderGroupParts(groups[1])).toBe("1 Lieferant · 1 Kategorie");
  });

  it("die Tabelle zeigt die ersten Kunden ganz – nie einen Kunden halb", () => {
    const many = groupOrderRows(Array.from({ length: 12 }, (_, index) => [row(`k${index}-1`, `Kunde ${String(index).padStart(2, "0")}`, { pushed: 30 - index }), row(`k${index}-2`, `Kunde ${String(index).padStart(2, "0")}`, { pushed: 1 })]).flat());
    expect(many).toHaveLength(12); expect(shownOrderGroups(many, 10)).toHaveLength(10); expect(shownOrderGroups(many, 10).every((group) => group.rows.length === 2)).toBe(true);
    expect(shownOrderGroups(many, 10, true)).toHaveLength(12); expect(shownOrderGroups(many, 0)).toHaveLength(1); expect(shownOrderGroups(groups, 10)).toHaveLength(3);
  });

  const at = (hour: number) => new Date(Date.UTC(2026, 11, 9, hour));
  const event = (leadId: number, buyerName: string, result: string, extra: Partial<OrderDistributionEvent> = {}): OrderDistributionEvent => ({ leadId, orderId: 7, orderNumber: "ORD-469", orderName: "Beispiel PV", buyerName, supplierName: "Lieferant Eins", categoryId: 1, categoryName: "Photovoltaik", categoryColor: null, chainName: "Auslieferung ORD-469", result, unitPrice: 40, occurredAt: at(10), ...extra });
  const events = [
    event(1, "Sonnenfeld GmbH", "angenommen"), event(2, "Sonnenfeld GmbH", "abgelehnt", { skipReason: "Dublette bei Sonnenfeld GmbH" }),
    event(3, "Sonnenfeld GmbH", "angenommen", { orderId: 8, orderNumber: "ORD-470", orderName: "Beispiel WP", categoryId: 2, categoryName: "Wärmepumpe", chainName: "Auslieferung ORD-470", supplierName: "Lieferant Zwei" }),
    event(4, "Sonnenfeld GmbH", "angenommen", { orderId: null, orderNumber: null, orderName: null, chainName: null }),
    event(5, "Windkraft Nord AG", "angenommen", { orderId: 9, orderNumber: "ORD-471", orderName: "Beispiel Wind", chainName: "Auslieferung ORD-471" }), event(6, "Windkraft Nord AG", "abgelehnt", { orderId: 9, orderNumber: "ORD-471", orderName: "Beispiel Wind", chainName: "Auslieferung ORD-471", skipReason: "Gebiet passt nicht" }),
  ];

  it("ein Klick auf die Summe eines Kunden zeigt die Leads aller seiner Zeilen – genau so viele, wie die Summe sagt", () => {
    const { rows: counted, totals } = computeOrderDistribution(events); const byBuyer = groupOrderRows(counted);
    expect(byBuyer.map((group) => [group.buyerName, group.rows.length])).toEqual([["Sonnenfeld GmbH", 3], ["Windkraft Nord AG", 1]]);
    const picked = (buyer: string | null, figure: (typeof ORDER_PICK_FIGURES)[number], key: string | null = null) => computeOrderDistribution(events, { pick: { key, figure, buyer } }).picked;
    for (const group of byBuyer) {
      const shown = { pushed: group.totals.pushed, duplicates: group.totals.duplicates, refused: group.totals.rejected - group.totals.duplicates, accepted: group.totals.accepted, claims: group.totals.claims, /* v480 */ claimed: group.totals.accepted - group.totals.remaining, remaining: group.totals.remaining, cancelled: group.totals.cancelled };
      for (const figure of ORDER_PICK_FIGURES) if (figure !== "validated" /* v559: Geld der Plattformen, keine Zahl der Tabelle */) expect(picked(group.buyerName, figure).length, `${group.buyerName} ${figure}`).toBe(shown[figure]);
      expect(picked(group.buyerName, "pushed").every((item) => item.buyerName === group.buyerName)).toBe(true);
    }
    expect(picked("Sonnenfeld GmbH", "pushed").map((item) => item.leadId).sort()).toEqual([1, 2, 3, 4]); expect(picked(" sonnenfeld gmbh ", "accepted").map((item) => item.leadId).sort()).toEqual([1, 3, 4]);
    expect(picked("Sonnenfeld GmbH", "pushed", "eine|andere|zeile").length).toBe(4); // mit Kunde zählt der Schlüssel der Zeile nicht
    expect(picked("Gibt es nicht", "pushed")).toEqual([]);
    expect(picked(null, "pushed").length).toBe(totals.pushed); expect(picked(null, "pushed", byBuyer[1].rows[0].key).length).toBe(2); // ohne Kunde wie bisher: „Gesamt“ oder eine Zeile
  });

  it("Server und Vorschau nehmen den Kunden an; die Oberfläche baut je Kunde einen Block – die Nummer ohne Kategorie-Farbe", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain("rowKey: z.string().max(800).nullable(), /** v469: die Summe eines Kunden – alle seine Zeilen */ buyer: z.string().trim().min(1).max(200).optional(), figure: z.enum(ORDER_PICK_FIGURES)");
    expect(routers).toContain("pick: { key: input.rowKey, figure: input.figure, buyer: input.buyer } });");
    expect(read("../client/src/demo/backend.ts")).toContain("buyer: typeof input?.buyer === \"string\" && input.buyer.trim() ? input.buyer.trim() : null");
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain("const orderGroups = useMemo(() => groupOrderRows(orderDistribution.data?.rows ?? [], rankCategory), [orderDistribution.data, rankCategory]);"); // v536: Zeilen eines Kunden in der festen Reihenfolge der Kategorien
    expect(dashboard).toContain("<tbody key={group.key} className={`db-group${single ? \" is-single\" : \"\"}`} aria-label={`Kunde: ${group.buyerName}`}>");
    expect(dashboard).toContain("<tr className=\"db-group-head\"><td colSpan={ORDER_TEXT_HEADS.length}><span className=\"db-order db-customer\"><em aria-hidden=\"true\">{index + 1}</em><span><strong title={group.buyerName}>{group.buyerName}</strong><small><span className=\"db-group-line\">{orderGroupLine(group)}</span><span className=\"db-group-parts\"> · {orderGroupParts(group)}</span></small></span></span></td>");
    expect(dashboard).toContain("percent total quota={customerQuota(quotas)} quotaEmpty={noQuota} onPick={(figure) => openFigure({ rowKey: null, buyer: group.buyerName, figure, context: `${group.buyerName} · alle ${group.rows.length} Zeilen` })}"); // v527: dazu das Kontingent des Kunden // v493: „gesamt“ unter der Summe // v481: mit Prozenten; Abgelehnt und Storno führen weiter
    expect(dashboard).toContain("rowKey: pick.rowKey, buyer: pick.buyer, figure: pick.figure");
    expect(dashboard).toContain("{ label: \"Kunde\", hint: \"Jeder Kunde steht einmal da, seine Zeilen hängen darunter an der Linie."); // v492 (v483–v491: „darunter je Zeile die Kategorie seiner Leads“; bis v482: „darunter seine Auslieferungen mit Nummer“)
    expect(dashboard).toContain("if (single) return <tr key={row.key} className=\"db-group-head db-group-only\"><td><span className=\"db-order db-customer\"><em aria-hidden=\"true\">{index + 1}</em><span><strong title={group.buyerName}>{group.buyerName}</strong></span></span></td>{supply}"); // v492: nur der Name – Lieferant, Auslieferung und Kategorie stehen in ihren Spalten ({supply})
    expect(dashboard).toContain("<p>Je Kunde seine Kategorien, Lieferanten und Auslieferungen – bei mehreren Zeilen mit Summe. „Ausgeliefert“ ist beim Kunden angekommen; daneben, was er nicht genommen hat (Dublette, Abgelehnt) – das steckt nicht in „Ausgeliefert“. In der obersten Zeile je Kunde und in „Gesamt“ steht unter jeder Zahl ihr Anteil. "); // v481: ohne Reklamiert und Übrig, mit Prozenten // v472: „Ausgeliefert“; v476: Dublette und Abgelehnt wieder daneben; v480: drei Blöcke
    // Die Zeilen der Tabelle bekommen keine Kategorie-Farbe mehr – farbig ist nur das Schild der Sparte
    const section = dashboard.slice(dashboard.indexOf("<section id=\"dashboard-bestellverteilung\""), dashboard.indexOf("<section id=\"dashboard-stundenverlauf\""));
    expect(section).not.toContain("\"--cat\""); expect(section).toContain("style={catPill(color)}>{row.categoryName}</span>");
    const css = read("../client/src/bausteine.css");
    expect(css).toContain(".db .db-customer em{border-color:transparent;background:var(--lt-accent-strong);color:var(--lt-accent-ink)}");
    expect(css).toContain(".db .db-orders.is-grouped tbody.db-group+tbody.db-group>tr:first-child>td{border-top:2px solid var(--lt-faint);padding-top:17px}"); // v472: klare Trennlinie zwischen den Kunden (bis v471 eine dünne Linie)
    // v500 (Wunsch vom 13.12.: „diese Linien gefallen mir nicht“): statt grauer Baum-Linien eine weiche Leiste in der Akzentfarbe mit einem Punkt je Zeile
    expect(css).toContain(".db .db-orders.is-grouped .db-group-row .db-tree-line{position:absolute;left:21px;top:0;bottom:0;width:4px;background:color-mix(in srgb,var(--lt-accent-strong) 20%,transparent);pointer-events:none}");
    const block = css.slice(css.indexOf("/* v469 (Wunsch vom 09.12."), css.indexOf("/* v469: die Filter des Dashboards"));
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i); // nur die Farben der Oberfläche (hell: Tanesco-Rot, dunkel: Flieder) – keine festen Farben
  });
});

describe("Version 469 – Lead-Karte: die Filter des Dashboards direkt in der Karte", () => {
  it("dieselbe Leiste, dieselbe Wahl – die Karte bekommt sie als `filters`, eigene zweite Filter gibt es nicht", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx"); const map = read("../client/src/components/LeadMap.tsx"); const bar = read("../client/src/components/PeriodCategoryBar.tsx");
    expect(dashboard).toContain("const mapBar = <PeriodCategoryBar period={period} onPeriod={atMap(setPeriod)} range={range} custom={custom} onCustom={atMap(updateCustom)} open={open} onOpen={atMap(updateOpen)} categories={categories.data ?? []} categoryIds={pickedIds} onCategories={atMap(setCategoryIds)} changed={changed}");
    expect(dashboard).toContain("labels={MAP_BAR_LABELS} ariaLabel=\"Filter der Lead-Karte\">");
    expect(dashboard).toContain("<CustomerMultiSelect customers={customerChoices} value={customers ?? (customerList.data ? null : customerPick)} onChange={atMap(setCustomerPick)}");
    expect(dashboard).toContain("<SupplierMultiSelect suppliers={supplierChoices} value={suppliers ?? (supplierList.data ? [] : supplierPick)} onChange={atMap(setSupplierPick)}");
    expect(dashboard).toContain("filters={mapBar} ready={range.valid && filtersReady}");
    expect(dashboard).not.toContain("{range.valid && filtersReady && <LeadMap"); // die Karte steht immer da – sonst verschwände die Leiste beim Tippen eines Tages
    expect(map).toContain("{filters ? <div className=\"lead-map-filters\">{filters}</div> : null}"); expect(map).not.toContain("lead-map-controls");
    expect(map).toContain("customers, suppliers }, { retry: false, enabled: ready, placeholderData: (previous) => previous });"); // v476: die Karte bleibt stehen, während die Uhr des Dashboards weitergeht expect(map).toContain("{!ready ? <p className=\"lead-map-wait\" role=\"status\">{wait ?? \"Wähle einen vollständigen Zeitraum.\"}</p> : <div className=\"lead-map-grid\">");
    expect(bar).toContain("export const MAP_BAR_LABELS: PeriodBarLabels = { period: \"Lead-Karte: Zeitraum\""); expect(bar).toContain("<section className=\"db-filterbar is-compact is-hero\" aria-label={ariaLabel}>"); expect(bar).toContain("ariaLabel = \"Filter\" }: {");
  });

  it("wer an der Karte filtert, bleibt an der Karte – bis geladen ist oder man selbst rollt, tippt oder klickt", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain("const holdMap = () => { const node = document.getElementById(\"dashboard-karte\"); if (node) mapHold.current = { top: node.getBoundingClientRect().top, until: Date.now() + 4000 }; };");
    expect(dashboard).toContain("const shift = node.getBoundingClientRect().top - hold.top; if (Math.abs(shift) > 1) window.scrollBy(0, shift); });");
    expect(dashboard).toContain("window.addEventListener(\"wheel\", release, { passive: true }); window.addEventListener(\"touchmove\", release, { passive: true }); window.addEventListener(\"pointerdown\", release);");
    expect(dashboard).toContain("const atMap = <Value,>(apply: (value: Value) => void) => (value: Value) => { holdMap(); apply(value); };");
  });

  it("die Hilfe kennt beides", () => {
    expect(helpAnswer("Wieso stehen die Kunden in der Auslieferungsverteilung jetzt zusammen?")).toContain("seit Version 469 je Kunde zusammen");
    expect(helpAnswer("Welche Kategorien gehören zu welchem Kunden?")).toContain("Die Nummer hat keine Kategorie-Farbe mehr");
    expect(helpAnswer("Was heißt Summe aus 3 Zeilen?")).toContain("steht in seiner Zeile die Summe");
    expect(helpAnswer("Kann ich an der Lead-Karte den Zeitraum filtern?")).toContain("Es sind dieselben Filter wie oben auf der Seite");
    expect(helpAnswer("Wie lese ich das Dashboard?")).toContain("Seit Version 469 steht jeder Kunde einmal da");
    // die bisherigen Themen bleiben erreichbar
    expect(helpAnswer("Welche Namen stehen in der Lead-Karte im PLZ-Gebiet?")).toContain("Leads in diesem Gebiet"); expect(helpAnswer("Kann ich die Dubletten in der Auslieferungsverteilung anklicken?")).toContain("lässt sich anklicken");
  });
});
