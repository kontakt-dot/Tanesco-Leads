import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hiddenAgentKeys, hideAgentIn } from "../shared/agent-ranking";
import { summarizeCalls, type OverviewRow } from "../shared/call-overview";

/**
 * Version 394 – Wünsche vom 28.11.2026 (abends):
 *  - Leads: Name der Lead-Kategorie wieder schwarz (das Emoji bleibt), nicht in der Farbe der Kategorie
 *  - Bestellkarte: rechts nichts mehr abgeschnitten (Preis, Wert, Lieferkette)
 *  - Lead-Kategorien → Felder: die Tonne rechts hat Luft
 *  - Gespräche: in der Agenten-Ansicht gelöschte Agenten stehen auch nicht mehr in der Agenten-Auswahl; Filter kompakter
 *  - Automatisierung: Kopf mit Farbe wie bei den anderen Seiten
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const css = read("../client/src/bausteine.css");
const block = css.slice(css.indexOf("/* ───────── Version 394"));
const rules = Array.from(block.matchAll(/([^{}]+)\{([^{}]*)\}/g)).map((match) => ({ selector: match[1].replace(/\s+/g, " ").trim(), body: match[2].replace(/\s+/g, "") })).filter((rule) => !rule.selector.startsWith("@"));

describe("Leads: Kategorie-Name wieder in Schriftfarbe", () => {
  it("Emoji und ausgeschriebener Name – der Name schwarz (dunkel: helle Schrift), nicht mehr in der Farbe der Kategorie", () => {
    expect(css).toContain(".lt-cat.is-colored .lt-cat-name{font-weight:600;color:var(--lt-ink)!important}");
    expect(css).not.toMatch(/\.lt-cat\.is-colored \.lt-cat-name\{color:color-mix/);
    expect(read("../client/src/components/LeadTable.tsx")).toContain('<span className="lt-cat is-colored" title={lead.categoryName} style={tint(lead.categoryColor)}>');
  });
});

describe("Bestellkarte, Felder der Lead-Kategorie, Kopf der Automatisierung", () => {
  it("Bestellkarte: die Spalte der Angaben darf schrumpfen, die Lieferkette bricht um – nichts ragt rechts aus der Karte", () => {
    expect(block).toContain(".order-card-facts{grid-template-columns:minmax(0,1fr)}");
    expect(block).toMatch(/\.order-card-facts \.is-route dd\{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;white-space:normal/);
    expect(read("../client/src/components/OrderOverview.tsx")).toContain('<div className="is-route"><dt>Lieferkette</dt>');
  });
  it("Felder: Text bricht um, Aktionen als Symbole mit Abstand zum Rand; Antwortart und Parameter stehen nicht doppelt", () => {
    const page = read("../client/src/components/LiveCategories.tsx");
    expect(page).toContain('<table className="lc-fields-table">'); expect(page).toContain('<div className="lc-field-actions">');
    expect(page).toContain('aria-label={`Feld „${field.label}“ bearbeiten`}'); expect(page).toContain('aria-label={`Feld „${field.label}“ löschen`}');
    expect(page).not.toContain("Antwortart: {fieldTypeLabel[field.fieldType]} · Parameter:");
    expect(block).toContain(".pv-category-workspace .table-wrap table.lc-fields-table th:last-child,.pv-category-workspace .table-wrap table.lc-fields-table td:last-child{width:1%;padding-right:20px;white-space:nowrap}");
    expect(block).toContain(".lc-field-actions .lc-field-delete{position:relative;margin-left:9px}");
  });
  it("Automatisierung: farbiger Kopf wie alle anderen Seiten", () => {
    expect(read("../client/src/components/FluxoraWorkspace.tsx")).toContain('className={`content-area ${page === "Vertriebspipeline" ? "is-wide" : ""} ph-heads`} data-page={page}');
    expect(read("../client/src/components/AutomationWorkspace.tsx")).toContain('<header className="page-intro compact"><div><span className="eyebrow">REGELWERK</span><h1>Automatisierung</h1>');
  });
});

describe("Gespräche: Agenten-Auswahl und Filter", () => {
  const row = (id: number, agentName: string | null, decision: string | null = null): OverviewRow => ({ id, status: "bewertet", decision, score: 80, agentName, startedAt: new Date(Date.UTC(2026, 10, 28, 9, id)), durationSeconds: 60 });
  it("in der Bestenliste gelöschte Agenten fehlen in der Auswahl – ihre Gespräche zählen weiter (auch mit anderer Schreibweise)", () => {
    const rows = [row(1, "Lena Berg", "freigegeben"), row(2, "Lena Berg"), row(3, "José Ruiz", "pruefen"), row(4, "Tom Kurz", "zurueckgewiesen"), row(5, null)];
    const hidden = hiddenAgentKeys(hideAgentIn([], "JOSE RUIZ", null, new Date()));
    const all = summarizeCalls(rows); const without = summarizeCalls(rows, { hiddenAgents: hidden });
    expect(all.byAgent.map((agent) => agent.name)).toEqual(["Lena Berg", "José Ruiz", "Tom Kurz"]);
    expect(without.byAgent.map((agent) => agent.name)).toEqual(["Lena Berg", "Tom Kurz"]);
    expect(without).toMatchObject({ total: 5, approved: 1, review: 1, rejected: 1 }); // die Gespräche bleiben in den Zahlen
    expect(summarizeCalls(rows, { agentName: "Lena Berg", hiddenAgents: hidden }).total).toBe(2);
  });
  it("Server und Vorschau geben die gelöschten Agenten mit; die Bestenliste lädt danach auch die Gespräche-Zahlen neu", () => {
    expect(read("./call-qa.ts")).toContain("{ agentName: filter.agentName ?? null, hiddenAgents: hiddenAgentKeys(hidden) }");
    expect(read("../client/src/demo/" + "backend.ts")).toContain("{ agentName: input?.agentName ?? null, hiddenAgents: hiddenAgentKeys(demoHiddenAgents()) }");
    expect(read("../client/src/components/AgentLeaderboard.tsx")).toContain("void utils.leadops.dialerAgentReport.invalidate(); void utils.leadops.callStatistics.invalidate();");
  });
  it("Filter kompakt: eine ruhige Fläche, Suche und Zeitraum nebeneinander, Beschriftungen nur für Vorleser – „Kampagne“ bleibt sichtbar", () => {
    expect(block).toMatch(/\.cq-list-panel \.gq-toolbar\{display:flex;flex-wrap:wrap;align-items:center;gap:10px 12px;margin:14px 16px 8px;padding:12px 14px;border:1px solid var\(--gl-line\);border-radius:16px/);
    expect(block).toContain(".cq-list-panel .gq-toolbar .gq-label{position:absolute;width:1px;height:1px;");
    expect(block).toContain(".cq-list-panel .cq-campaign-row .gq-label{position:static;width:auto;height:auto;");
    expect(block).toContain(".cq-list-panel .gq-search-row{flex:1 1 360px;"); expect(block).toContain(".cq-list-panel .gq-tally-row{flex:1 1 100%;");
    expect(block).toContain("html:not(.dark) .cq-list-panel .gq-periods button:not(.active):hover{background:#f2f4f7;color:var(--gl-ink)}"); // grau statt rosa
  });
});

describe("Farben", () => {
  it("Rot nur im hellen Design, Lila nur im dunklen – keine zartrosa Flächen", () => {
    const light = (rule: { selector: string }) => rule.selector.split(",").every((part) => part.trim().startsWith("html:not(.dark)")); const dark = (rule: { selector: string }) => rule.selector.split(",").every((part) => part.trim().startsWith("html.dark"));
    expect(rules.filter((rule) => /#bc001d|#fb2c36|#fff1f2|#fff5f5|#fde8ea|#d92d20|rgba\(188,0,29|rgba\(220,38,38/i.test(rule.body) && !light(rule)).map((rule) => rule.selector)).toEqual([]);
    expect(rules.filter((rule) => /#8278ff|#6258df|#7a70f5|#a39bff|rgba\(98,88,223/i.test(rule.body) && !dark(rule)).map((rule) => rule.selector)).toEqual([]);
    expect(block).not.toMatch(/#fff5f5|#fef3f2|#fee4e2/i);
  });
});
