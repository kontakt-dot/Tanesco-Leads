import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { reachesWeek, rowHasFigures, shownDistributionRows, zeroDistributionRow, type DistributionRowLike } from "../shared/distribution-rows";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const row = (key: string, figures: Partial<DistributionRowLike> = {}): DistributionRowLike & { buyerName: string } => ({ key, buyerName: key.split("|")[0], pushed: 0, rejected: 0, duplicates: 0, accepted: 0, claims: 0, claimsOlder: 0, cancelled: 0, remaining: 0, revenue: 0, delivered: 0, open: 0, ...figures });

/**
 * Version 581 – Dashboard (Bilder vom 30.12.): 12:34 „Die Anzeige der Leads besser, übersichtlicher, epischer, professioneller, besser lesbar … Nicht so viel
 * Kleinkram“; 12:35 „So wird hier Enpal angezeigt, obwohl die gar keine Leads bekommen haben, und Hyper Holding fehlt einfach. Und mach auch unten nochmal diesen
 * Gesamtbalken besser, epischer, übersichtlicher, professioneller.“ Namen erfunden.
 */
describe("Version 581 – Kunden in den Umsatz-Kacheln, Zeilen der Auslieferungsverteilung, „Gesamt“ als Band", () => {
  it("Zeilen: leere fallen weg, Kunden mit Leads in dieser Woche bleiben (mit 0) – die Summe ändert sich nicht", () => {
    const today = [row("Wärme Beispiel|1", { accepted: 24, pushed: 25, rejected: 1, duplicates: 1, revenue: 1080 }), row("Neukunde Beispiel|9", { delivered: 1, open: 1 })];
    const week = [row("Wärme Beispiel|1", { accepted: 100 }), row("Hyper Beispiel|5", { accepted: 3, revenue: 135, validated: { amount: 50, leads: 1 } }), row("Neukunde Beispiel|9", { delivered: 2, open: 2 })];
    const shown = shownDistributionRows(today, week);
    expect(shown.map((item) => item.key)).toEqual(["Wärme Beispiel|1", "Hyper Beispiel|5"]); // Neukunde ohne Zahlen weg, Hyper mit 0 dazu
    expect(shown[1]).toMatchObject({ accepted: 0, pushed: 0, revenue: 0, rejected: 0, claims: 0, cancelled: 0, buyerName: "Hyper Beispiel" }); expect(shown[1].validated).toBeUndefined();
    expect(shownDistributionRows(today, null).map((item) => item.key)).toEqual(["Wärme Beispiel|1"]); // Zeitraum vor dieser Woche: niemand kommt dazu
    expect(rowHasFigures(row("a", { claims: 1 }))).toBe(true); expect(rowHasFigures(row("a", { cancelled: 1 }))).toBe(true); expect(rowHasFigures(row("a", { pushed: 2, delivered: 2 }))).toBe(false);
    expect(zeroDistributionRow(row("a", { accepted: 4, revenue: 9 }))).toMatchObject({ key: "a", accepted: 0, revenue: 0 });
    const monday = new Date("2026-12-28T00:00:00+01:00");
    expect(reachesWeek(undefined, monday)).toBe(true); expect(reachesWeek(new Date("2026-12-30T23:59:59+01:00"), monday)).toBe(true); expect(reachesWeek("2026-12-27T23:59:59+01:00", monday)).toBe(false);
  });

  it("Server und Vorschau rechnen gleich: orderDeliveryStatistics mit der Woche ab Montag", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain("const weekRows = reachesWeek(input.until, weekStart) ? computeOrderDistribution(events, { ...options, from: weekStart, until: undefined }).rows : null;");
    expect(routers).toContain("const distribution = { ...computed, rows: shownDistributionRows(computed.rows, weekRows) };");
    const demo = read("../client/src/demo/distribution-rows.ts"); expect(demo).toContain("return { ...result, rows: shownDistributionRows(result.rows, week?.rows ?? null) };");
    expect(read("../client/src/demo/backend.ts")).toContain("registerDistributionRows({ procedures });");
  });

  it("Umsatz-Kacheln: je Kunde Name, groß die Leads und der Umsatz, Kategorien als Schilder, eine Zeile mit validiert/angekommen", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    expect(page).toContain('<li key={row.name} className={`db-cust-row is-${side}`}');
    expect(page).toContain('<span className="db-cust-figs"><span className="db-cust-leads">{row.leads ? <><b>{row.leads.toLocaleString("de-DE")}</b> <span className="db-cust-word">');
    expect(page).toContain("{row.leads ? whomCategories(row.byCategory) : null}");
    expect(page).toContain('{paid || arrived ? <span className="db-cust-meta">');
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("─── Version 581 ───"));
    expect(block).toContain('.db-cust-row{grid-template-columns:36px minmax(0,1fr);grid-template-areas:"mono name" "mono figs" "mono cats" "mono meta";');
    expect(block).toContain(".db-cust-row .db-cust-leads>b{font-size:24px;");
    expect(block).toContain(".db-cust-row .db-split-whom-cats .db-whom-sep{display:none}");
    expect(block).toContain(".db-cust-row .db-cust-leads>b{font-size:28px}");
    expect(block).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(/i);
  });

  it("„Gesamt“ als Band: Akzentfarbe, über jeder Zahl, was sie ist", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    expect(page).toContain('<tfoot className="db-total-band">');
    expect(page).toContain("cash={totalCash} labels /></tr>");
    for (const label of ["Beim Käufer angekommen", "Kontingent diese Woche", "Dubletten", "Abgelehnt", "Storno", "Umsatz"]) expect(page).toContain(`data-label={labels ? "${label}" : undefined}`);
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("─── Version 581 ───"));
    expect(block).toContain("background:var(--lt-accent-strong);color:var(--lt-accent-ink)!important");
    expect(block).toContain(".db .db-orders tfoot.db-total-band td[data-label]::before{content:attr(data-label);");
    expect(block).toContain(".db .db-orders tfoot.db-total-band td.num b.db-good,"); // im Band ist auch „Beim Käufer angekommen“ weiß, nicht grün
  });

  it("Hilfe", () => {
    for (const ask of ["wieso wird Enpal angezeigt obwohl die keine Leads bekommen haben", "Hyper fehlt in der Auslieferungsverteilung", "was zeigt der Gesamtbalken unten"]) expect(helpAnswer(ask), ask).toContain("Dashboard seit Version 581");
  });
});

/**
 * Version 581 – API Controlling (Bild vom 30.12., 12:37): „Hier stimmen auch die Seitenabstände bei einigen Stellen nicht. Und ich möchte außerdem nicht, dass es
 * Tracking heißt, sondern halt Nachlieferung. Lieferung und Kontingent voll ist ja irgendwo das Gleiche, es überschneidet sich, deswegen will ich, dass du diesen
 * Punkt sinnhaft miteinander kombinierst und daraus quasi einen Menüpunkt erstellst.“
 */
describe("Version 581 – „Nachlieferung“: „Kontingent voll“ und „Tracking“ in einem Bereich", () => {
  it("vier Kästen; „Nachlieferung“ mit zwei Teilen – „Wartet noch“ und „Nachgeliefert“; alte Adressen öffnen den passenden Teil", () => {
    const page = read("../client/src/components/ApiControllingWorkspace.tsx");
    expect(Array.from(page.slice(page.indexOf("const TABS"), page.indexOf("/** alte Adressen")).matchAll(/\{ key: "(\w+)", label: "([^"]+)"/g)).map((match) => `${match[1]}:${match[2]}`)).toEqual(["fehler:API-Fehler", "nicht_ausgeliefert:Nicht ausgeliefert", "nachlieferung:Nachlieferung", "gespraeche:Fehlgeschlagene Gespräche"]);
    expect(page).toContain('export type ControllingTab = "fehler" | "nicht_ausgeliefert" | "nachlieferung" | "gespraeche";');
    expect(page).toContain('if (value === "kontingent" || value === "tracking") return "nachlieferung";');
    expect(page).toContain('return params.get("reiter") === "tracking" ? "nachgeliefert" : "wartet";');
    expect(page).toContain('{ key: "wartet", label: "Wartet noch",'); expect(page).toContain('{ key: "nachgeliefert", label: "Nachgeliefert",');
    expect(page).toContain('{part === "wartet" ? <QuotaFullPanel /> : <DeliveryTrackingPanel onShowQuota={() => onPart("wartet")} />}');
    expect(page).toContain('onShowQuota={() => setTab("nachlieferung", "wartet")}');
    expect(page).toContain('nachlieferung: quotaFull, gespraeche: failed };'); // die Zahl im Kasten: was noch wartet (offen)
    expect(page).not.toContain('key !== "tracking"');
  });
  it("Texte nennen den neuen Namen; die Datei-Namen sagen, welcher Teil; Vermerke im Lead-Log bleiben, wie sie sind (sie werden wiedererkannt)", async () => {
    const { CONTROLLING_EXPORT_NAME } = await import("../shared/controlling-export");
    expect(CONTROLLING_EXPORT_NAME).toMatchObject({ kontingent: "Nachlieferung - wartet noch", tracking: "Nachlieferung - nachgeliefert" });
    expect(read("../client/src/components/LiveLeads.tsx")).toContain('<a className="lt-quota-link" href="/?page=API-Fehler&reiter=nachlieferung&teil=wartet">Unter API Controlling → „Nachlieferung“ steuern</a>');
    const { quotaWaitNote, QUOTA_FULL_NOW_NOTE, QUOTA_FULL_STOP_NOTE } = await import("../shared/quota-full");
    expect(quotaWaitNote({ who: "Beispiel GmbH" }).long).toContain("Steuern unter API Controlling → „Nachlieferung“");
    expect(QUOTA_FULL_NOW_NOTE).toBe("Von Hand nachgeliefert unter API Controlling → „Kontingent voll“ (auch über das Kontingent hinaus)");
    expect(QUOTA_FULL_STOP_NOTE.startsWith("Wird nicht mehr nachgeliefert – von Hand unter API Controlling → „Kontingent voll“.")).toBe(true);
    for (const file of ["../shared/refill.ts", "../shared/not-delivered.ts", "../client/src/components/PartnerReport.tsx"]) expect(read(file)).not.toMatch(/API Controlling“? → „Kontingent voll“/);
    const panel = read("../client/src/components/DeliveryTrackingPanel.tsx");
    expect(panel).toContain('<section className="af-panel tr-panel" aria-label="Nachgeliefert">'); expect(panel).toContain('aria-label="Nachgeliefert durchsuchen"');
  });
  it("CSS: vier Kästen, die zwei Teile im selben Look; in „Nachgeliefert“ dieselben Abstände zum Rand wie der Kopf; nur Farben aus dem Schema", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 581 ───"));
    expect(block).toContain(".ac-areas{grid-template-columns:repeat(4,minmax(0,1fr))}");
    expect(block).toContain(".nl-parts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:0 0 14px}");
    expect(block).toContain(".tr-panel .tr-tools{margin:0;padding:16px 20px 12px}"); expect(block).toContain(".tr-panel .tr-day{margin:0;padding:0 20px 18px}");
    expect(block).toContain(".tr-panel>.af-empty,.tr-panel>.af-clear,.tr-panel .af-more-rows{margin-left:20px;margin-right:20px}");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
  it("Hilfe", () => {
    expect(helpAnswer("wo ist die Nachlieferung")).toContain("Seit Version 581 heißt der Bereich unter API Controlling „Nachlieferung“");
    expect(helpAnswer("wann wurden die Leads mit Kontingent voll ausgeliefert")).toContain("„Wartet noch“");
  });
});
