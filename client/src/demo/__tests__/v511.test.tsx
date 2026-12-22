import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";

/**
 * Version 511 – Wunsch vom 14.12., 18:35: „Wegen der mobilen Version beim Dashboard sehe ich nicht die gesamte Anzahl bei der Lead-Auslieferung, die fehlt.
 * Füg die mal hinzu wieder.“ Auf dem Handy steht die Summe über alle Kunden jetzt als Karte „Gesamt“ ganz oben in der Auslieferungsverteilung.
 * Wunsch vom 14.12., 18:51: „Ändere im Menü links bei Analyse die Reihenfolge. Ich will erstmal Dashboard haben, dann API-Fehler und dann die Gebietskarte.“
 * Bild vom 14.12., 18:52 (Verträge auf dem Handy): „Unterschrieben sieht man nicht komplett“ – das Wort im Ring ragte links und rechts in den Ring.
 * Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const realMatchMedia = window.matchMedia;
const phone = () => { window.matchMedia = ((query: string) => ({ matches: /max-width/.test(query) && !/reduce/.test(query), media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia; };
const de = (value: number) => value.toLocaleString("de-DE");

describe("Version 511 – Dashboard auf dem Handy: „Gesamt“ in der Auslieferungsverteilung", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); window.matchMedia = realMatchMedia; vi.restoreAllMocks(); resetStore(); });

  it("die Karte „Gesamt“ steht ganz oben – mit denselben Zahlen wie die Zeile „Gesamt“ am Rechner; ein Tipp auf die Zahl zeigt die Leads", async () => {
    const totals = (await callProcedure("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }) as { totals: Record<string, number> }).totals;
    phone(); window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung .order-cards .order-card-total")));
    const list = root.querySelector("#dashboard-bestellverteilung .order-cards")!;
    const card = list.querySelector<HTMLElement>(".order-card-total")!; expect(card).toBeTruthy();
    expect(list.firstElementChild).toBe(card); // ganz oben, vor dem ersten Kunden
    expect(clean(card.querySelector(".order-card-head strong")?.textContent)).toBe("Gesamt");
    expect(clean(card.querySelector(".order-card-head small")?.textContent)).toMatch(/^alle \d+ Kunden · [\d,]+ % angekommen( · [\d,]+ % Dubletten)?$/); // v537: mit Dubletten dahinter ihr Anteil
    expect(clean(card.querySelector(".order-card-count b")?.textContent)).toBe(de(totals.accepted));
    const facts = clean(card.querySelector(".order-card-meta")?.textContent);
    expect(facts).toContain(`Nicht genommen: Dublette${de(totals.duplicates)}`); expect(facts).toContain(`Nicht genommen: Abgelehnt${de(totals.rejected - totals.duplicates)}`);
    expect(facts).toContain("Storno"); expect(facts).toContain("Umsatz");
    // die Kunden stehen weiter darunter, jeder mit seiner Summe
    expect(list.querySelectorAll(".order-group-head").length).toBeGreaterThan(0);
    // ein Tipp auf „ausgeliefert“ öffnet die Leads dahinter (alle Auslieferungen)
    fireEvent.click(card.querySelector<HTMLButtonElement>(".order-card-count .db-pick")!);
    await until(() => Boolean(document.querySelector("[role='dialog']")));
    expect(clean(document.querySelector("[role='dialog']")?.textContent)).toContain("Alle Auslieferungen");
  }, 60_000);

  it("Lead-Verlauf auf dem Handy (Bild vom 14.12., 18:46: „das ist so zusammengeschoben, das Datum und sowas“): Wochentag und Datum in zwei Teilen, Zahlen links in einer Zeile", async () => {
    phone(); window.history.replaceState(null, "", "/?page=Dashboard&period=week"); const { container: root } = renderApp();
    await until(() => root.querySelectorAll("#dashboard-stundenverlauf .lg-ticks span").length >= 7);
    const ticks = Array.from(root.querySelectorAll<HTMLElement>("#dashboard-stundenverlauf .lg-ticks > span"));
    expect(ticks.length).toBe(7);
    for (const tick of ticks) { expect(clean(tick.querySelector(".lg-tick-a")?.textContent)).toMatch(/^(Mo|Di|Mi|Do|Fr|Sa|So)\.,?$/); expect(clean(tick.querySelector(".lg-tick-b")?.textContent)).toMatch(/^\d{2}\.\d{2}\.$/); }
    expect(clean(ticks[0].textContent)).toMatch(/^Mo\.,? \d{2}\.\d{2}\.$/); // als Text unverändert: „Mo., 16.11.“
    const css = (await import("fs")).readFileSync((await import("path")).resolve(process.cwd(), "client/src/bausteine.css"), "utf8");
    expect(css).toMatch(/\.lg-grid em\{[^}]*white-space:nowrap/);
    expect(css).toContain("@media (max-width:760px){.lg-ticks{height:30px}.lg-ticks span{display:flex;flex-direction:column;align-items:center;line-height:1.25}");
    // „kommt noch“ bleibt in der Karte: schmaler Rest → zwei Zeilen, sehr schmal → nur Schraffur
    expect(css).toContain(".lg-future{container-type:inline-size}");
    expect(css).toContain("@container (max-width:68px){.lg-future em{left:4px;font-size:10px;line-height:1.15;white-space:normal}}");
    expect(css).toContain("@container (max-width:38px){.lg-future em{display:none}}");
    // Liste des Tages: keine Trennung mitten im Wort, „abgelehnt“ darf in die nächste Zeile
    expect(css).toContain(".hourly-detail li{flex-wrap:wrap;row-gap:2px}");
    expect(css).toContain(".hourly-detail li,.hourly-detail li>*{overflow-wrap:break-word}");
    const future = root.querySelector("#dashboard-stundenverlauf .lg-future em"); if (future) expect(future.textContent).toBe("kommt noch"); // sonntags gibt es in der Woche keinen Rest
  }, 60_000);

  it("Menü links, Gruppe „Analyse“: erst Dashboard, dann API-Fehler, dann Gebietskarte – am Rechner und im Menü auf dem Handy", async () => {
    const analyse = (root: HTMLElement) => { const group = Array.from(root.querySelectorAll(".nav-group")).find((node) => clean(node.querySelector(".nav-group-label")?.textContent) === "ANALYSE"); return Array.from(group?.querySelectorAll(".nav-item > span") ?? []).map((node) => clean(node.textContent)); };
    window.history.replaceState(null, "", "/?page=Dashboard"); let view = renderApp();
    await until(() => analyse(view.container).length === 3);
    expect(analyse(view.container)).toEqual(["Dashboard", "API Controlling", "Gebietskarte"]); // v542: „API-Fehler“ heißt im Menü „API Controlling“
    cleanup();
    phone(); window.history.replaceState(null, "", "/?page=Dashboard"); view = renderApp();
    await until(() => Boolean(view.container.querySelector('button[aria-label="Menü öffnen"]')));
    await act(async () => { fireEvent.click(view.container.querySelector<HTMLButtonElement>('button[aria-label="Menü öffnen"]')!); }); await settle(300);
    await until(() => analyse(view.container).length === 3);
    expect(analyse(view.container)).toEqual(["Dashboard", "API Controlling", "Gebietskarte"]); // v542: „API-Fehler“ heißt im Menü „API Controlling“
  }, 60_000);

  it("Verträge: Der Ring „… % unterschrieben“ ist überall 104 px groß (auf dem Handy vorher 84) – das Wort bleibt in einer Zeile und passt ganz hinein", async () => {
    const css = (await import("fs")).readFileSync((await import("path")).resolve(process.cwd(), "client/src/vertraege.css"), "utf8");
    expect(css).toMatch(/\.vt-stand-rate\{[^}]*flex:none;width:104px;height:104px/);
    expect(css).toMatch(/\.vt-stand-rate small\{[^}]*white-space:nowrap/);
    expect(css).not.toMatch(/\.vt-stand-rate\{width:84px/); // keine kleinere Größe mehr auf dem Handy
    expect(css).toContain("@media (max-width:600px){.vt-stand{padding:18px 16px}.vt-stand-rate b{font-size:19px}}");
    window.history.replaceState(null, "", "/?page=Verträge"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector(".vt-stand-rate small")));
    expect(clean(root.querySelector(".vt-stand-rate small")?.textContent)).toBe("unterschrieben");
    expect(clean(root.querySelector(".vt-stand-rate b")?.textContent)).toMatch(/^\d{1,3} %$/);
  }, 60_000);

  it("Gestaltung: Rahmen in der Akzentfarbe des Themas, keine farbige Fläche", async () => {
    const css = (await import("fs")).readFileSync((await import("path")).resolve(process.cwd(), "client/src/bausteine.css"), "utf8");
    const rules = css.split("\n").filter((line) => line.includes(".order-card-total"));
    expect(rules.join("\n")).toContain("border:2px solid var(--lt-accent)!important");
    for (const rule of rules) expect(rule).not.toMatch(/background:\s*(#|rgb|linear)/);
  });
});
