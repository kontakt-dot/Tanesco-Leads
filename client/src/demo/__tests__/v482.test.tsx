import { trpc } from "@/lib/trpc";
import { forgetLeaderboard } from "@/components/AgentLeaderboard";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { berlinDay, quotaSentence, type ReportCard } from "../../../../shared/partner-report";
import { dashboardRange } from "@/lib/dashboardPeriod";

/**
 * Version 482 – Plattformen: das Kontingent kompakt (Wunsch vom 10.12.: „mach das mit dem Kontingent kleiner – bei der Plattform-Ansicht“).
 * Statt großer Zahl, vier Spalten, Balken und Satz zwei schmale Zeilen: oben Zeitraum, Menge, Sparten und „ändern“; darunter „noch nachschieben“
 * mit dem Tempo, der Balken und Ausgeliefert (von bestellt, in Prozent) · Gesendet · Nicht genommen. Der Satz steht beim Drüberfahren.
 * Feste Uhr: Donnerstag, 19.11.2026, 15:20 Uhr deutscher Zeit – die Woche läuft vom 16.11. bis 22.11.2026. Alle Namen sind die erfundenen der Vorschau.
 */
const NOW = new Date("2026-11-19T14:20:00Z");
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2400) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim());
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const last30 = () => { const range = dashboardRange("last_30", "", ""); return { from: berlinDay(range.from), to: berlinDay(range.until) }; };
const cardsNow = async () => (await callProcedure("leadops.partnerReport", last30()) as { cards: ReportCard[] }).cards;
const realMatchMedia = window.matchMedia;
const calm = () => { window.matchMedia = ((query: string) => ({ matches: /reduce/.test(query), media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia; };
const count = (value: number) => value.toLocaleString("de-DE");

describe("Version 482", () => {
  beforeEach(() => { cleanup(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); resetStore(); forgetLeaderboard(); calm(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); window.matchMedia = realMatchMedia; resetStore(); });

  it("v482.1 Kontingent in zwei schmalen Zeilen: Kopf mit kurzem Zeitraum, darunter „noch nachschieben“ mit Tempo, Balken und Zahlen – der Satz beim Drüberfahren", async () => {
    const root = await open("page=Statistik&view=Integrationen&period=last_30"); await until(() => root.querySelectorAll(".pr-card .pr-quota").length > 0);
    const quota = (await cardsNow())[0].quota!; expect(quota.open).toBeGreaterThan(0); expect(quota.daysLeft).toBe(4);
    const box = root.querySelector<HTMLElement>(".pr-card section.pr-quota")!; expect(box.className).toContain("is-open");
    // Kopf: das Jahr nur einmal
    expect(clean(box.querySelector(".pr-quota-head h4")?.textContent)).toBe("Kontingent diese Woche 16.11. – 22.11.2026 · 25 Leads je Woche");
    expect(clean(box.querySelector(".pr-quota-sparten")?.textContent)).toBe("Alle Kategorien"); expect(clean(box.querySelector(".pr-quota-edit")?.textContent)).toBe("ändern");
    // zweite Zeile: nachschieben · Tempo
    const main = box.querySelector<HTMLElement>(".pr-quota-main")!; expect(main.tagName).toBe("P");
    expect(main.querySelector("strong")!.textContent).toBe(count(quota.open)); expect(main.querySelector("span")!.textContent).toBe("noch nachschieben");
    expect(main.querySelector("small")).toBeNull(); // v512 (Wunsch vom 14.12.): kein „… am Tag bis Sonntag“ mehr
    expect(main.getAttribute("title")!.startsWith(quotaSentence(quota, "Aroundhome"))).toBe(true);
    // Balken und Zahlen in derselben Zeile – „Bestellt“ steht oben im Kopf und bei „von …“
    // v512: „Ausgeliefert … von …“ vorn und groß, gleich daneben der Balken, dann „noch nachschieben“ und die Zahlen
    const body = box.querySelector(".pr-quota-body")!; expect(Array.from(body.children).map((node) => node.className)).toEqual([quota.accepted ? "pr-quota-delivered is-accepted" : "pr-quota-delivered", "pr-quota-bar", "pr-quota-main", "pr-quota-steps"]);
    expect(body.querySelector(".pr-quota-bar")!.getAttribute("aria-label")).toBe(`${count(quota.accepted)} von 25 ausgeliefert`);
    const reached = Math.min(100, Math.round((quota.accepted / 25) * 100));
    expect(texts(box, ".pr-quota-steps dt").slice(0, 2)).toEqual(["Gesendet", "Nicht genommen"]); expect(texts(box, ".pr-quota-steps dt")).not.toContain("Bestellt");
    expect(clean(box.querySelector(".pr-quota-delivered")?.textContent)).toBe(`Ausgeliefert ${count(quota.accepted)} von 25 ${reached} %`);
    const notTaken = box.querySelector(".pr-quota-steps > div:nth-child(2)")!; expect(notTaken.querySelector("dd")!.textContent).toBe(count(quota.rejected));
    if (quota.rejected) expect(clean(notTaken.querySelector("small")?.textContent)).toMatch(quota.rejected === 1 ? /^\(.*zählt nicht\)$/ : /^\(.*zählen nicht\)$/); else expect(notTaken.querySelector("small")).toBeNull();
    // kein großer Block mehr: kein Satz darunter, keine vier Spalten
    expect(box.querySelector(".pr-quota-text")).toBeNull(); expect(box.querySelectorAll(".pr-quota-steps > div").length).toBe(quota.pending ? 3 : 2);
    // „Weiteres Kontingent“ kurz – das Beispiel steht beim Drüberfahren
    const add = root.querySelector<HTMLButtonElement>(".pr-card .pr-quota-add")!; expect(clean(add.textContent)).toBe("Weiteres Kontingent"); expect(add.title).toBe("Zum Beispiel für eine andere Kategorie");
  }, 30_000);

  it("v482.2 Erfüllt: Haken, „Kontingent erfüllt“ und was darüber hinaus ankam – ohne leere Felder; Karten ohne Kontingent bleiben eine Zeile", async () => {
    const root = await open("page=Statistik&view=Integrationen&period=last_30"); await until(() => root.querySelectorAll(".pr-card .pr-quota").length > 0);
    const cards = await cardsNow(); const index = cards.findIndex((card) => card.quota && card.quota.accepted > 0); expect(index).toBeGreaterThanOrEqual(0);
    const card = () => root.querySelectorAll<HTMLElement>(".pr-card")[index];
    // Kontingent so klein ändern, dass es erfüllt ist
    await click(card().querySelector(".pr-quota-edit"), 400); const input = card().querySelector<HTMLInputElement>('input[aria-label="Bestellte Leads"]')!;
    await act(async () => { fireEvent.change(input, { target: { value: "1" } }); }); await settle(300);
    const save = Array.from(card().querySelectorAll<HTMLButtonElement>("button")).find((node) => node.textContent === "Speichern")!; await click(save, 1200);
    await until(() => Boolean(card().querySelector("section.pr-quota.is-done")));
    const quota = (await cardsNow())[index].quota!; expect(quota.open).toBe(0);
    const main = card().querySelector<HTMLElement>("section.pr-quota.is-done .pr-quota-main")!;
    expect(main.querySelector("strong svg")).toBeTruthy(); expect(main.querySelector("span")!.textContent).toBe("Kontingent erfüllt");
    expect(main.querySelector("small")?.textContent ?? "").toBe(quota.over ? `${count(quota.over)} mehr als bestellt` : "");
    expect(texts(card(), "section.pr-quota .pr-quota-delivered .pr-quota-of")).toEqual(["von 1"]); expect(texts(card(), "section.pr-quota .pr-quota-delivered .pr-quota-rate")).toEqual(["100 %"]); // v512: vorn und groß
    // eine Karte ohne Kontingent: eine Zeile mit kurzem Satz und „Kontingent eintragen“
    const emptyIndex = cards.findIndex((item) => !item.quota && !(item.quotas ?? []).length);
    if (emptyIndex >= 0) {
      const empty = root.querySelectorAll<HTMLElement>(".pr-card")[emptyIndex].querySelector<HTMLElement>(".pr-quota.is-empty")!;
      expect(clean(empty.querySelector("span")?.textContent)).toMatch(/^Noch kein Kontingent\. Trag ein, wie viele Leads .+ bestellt hat – dann steht hier, wie viele du noch nachschieben musst\.$/);
      expect(Array.from(empty.querySelectorAll("button")).map((node) => clean(node.textContent))).toEqual(["Kontingent eintragen"]);
    }
  }, 40_000);

  it("v482.3 Gestaltung: kompakte Regeln, keine riesige Zahl mehr, Farben nur über Variablen (hell und dunkel)", async () => {
    const css = (await import("fs")).readFileSync((await import("path")).resolve(process.cwd(), "client/src/bausteine.css"), "utf8");
    expect(css).toContain("section.pr-quota{gap:6px;padding:9px 14px 10px;border-radius:12px}");
    expect(css).toContain(".pr-quota-body{display:flex;flex-wrap:wrap;align-items:center;gap:6px 18px}");
    expect(css).toMatch(/\.pr-quota-main strong\{[^}]*font-size:19px/); expect(css).not.toMatch(/\.pr-quota-main strong\{[^}]*font-size:46px/); expect(css).not.toContain(".pr-quota-text{");
    expect(css).toMatch(/\.pr-quota-bar\{flex:1 1 120px;[^}]*height:6px/);
    const quotaRules = css.split("\n").filter((line) => /\.pr-quota/.test(line) && !/^@media/.test(line));
    for (const line of quotaRules) expect(line).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i); // nur Variablen des Designs – hell (Tanesco-Rot) und dunkel (Lila) kommen aus den Themen
  });

  it("v482.4 Kachel „Ausgelieferte Leads“: PV und WP stehen rechts neben der Zahl des Kunden – in einer Zeile, Spalten bündig; nur eine Seite nimmt die ganze Breite", async () => {
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector(".db-split-whom")));
    const split = root.querySelector<HTMLElement>(".db-split")!; expect(split.className).toBe("db-split"); // beide Seiten: nebeneinander
    for (const line of Array.from(root.querySelectorAll<HTMLElement>(".db-split-whom > span"))) {
      // Reihenfolge in der Zeile: Name · Zahl · Sparten – die Sparten stehen hinter der Zahl, nicht in einer eigenen Zeile darunter
      const parts = Array.from(line.querySelectorAll(".db-split-whom-name, .db-split-whom-count > b, .db-split-whom-cats")).map((node) => node.className || node.tagName);
      expect(parts.slice(0, 2)).toEqual(["db-split-whom-name", "B"]); if (parts.length === 3) expect(parts[2]).toBe("db-split-whom-cats");
      const cats = line.querySelector(".db-split-whom-cats"); if (cats && cats.children.length > 1) expect(cats.textContent).toContain("\u00a0· "); // der Punkt bleibt am Zeilenende
    }
    cleanup(); window.localStorage.setItem("tanesco.dashboard-customers", JSON.stringify({ firms: [], platforms: "alle" }));
    const only = await open("page=Dashboard&period=all"); await until(() => Boolean(only.querySelector(".db-split")));
    expect(only.querySelector(".db-split")!.className).toBe("db-split is-single"); expect(only.querySelectorAll(".db-split-part")).toHaveLength(1);
    window.localStorage.removeItem("tanesco.dashboard-customers");
    const css = (await import("fs")).readFileSync((await import("path")).resolve(process.cwd(), "client/src/bausteine.css"), "utf8");
    expect(css).toContain(".db-split.is-single .db-split-part{grid-column:1/-1}");
    expect(css).toContain(".db-split-whom{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,auto);column-gap:12px;row-gap:3px}");
    expect(css).toContain(".db-split-whom>span{display:grid;grid-column:1/-1;grid-template-columns:subgrid;");
    expect(css).toMatch(/@container \(max-width:340px\)\{\n  \.db-split-whom\{grid-template-columns:auto minmax\(0,1fr\)\}/); // schmal: Name darüber, Zahl und Sparten nebeneinander
    expect(css).not.toContain(".db-split-part .db-split-whom-cats{flex:0 1 auto;margin-left:auto"); // bis v481: rechtsbündig unter der Zahl
  }, 30_000);
});
