import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { notTakenText } from "@/components/PartnerReport"; // v481
import { berlinDay, euro, share, type ReportCard } from "../../../../shared/partner-report";
import { dashboardRange } from "@/lib/dashboardPeriod";

/**
 * Version 406 – Reiter „Plattformen“ kinderleicht: Oben steht in Worten, welche Partner und welcher Zeitraum gemeint sind (statt einer Kachel
 * „Plattformen 5“). Die Leiste folgt dem Weg der Leads – Gesendet · Angenommen · Anerkannt · Provision –, jede Zahl mit einem Satz.
 * Auf der Karte stehen zwei Blöcke in Worten („Was wir an WattFox geschickt haben“, „Was WattFox daraus gemacht hat“), überall dieselben
 * Wörter, und in „Meldungen von WattFox“ steht der Lead mit Namen vorn. Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function providers(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2400) => { window.history.replaceState(null, "", `/?${query}`); const view = providers(<DemoApp />); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((node) => clean(node.textContent));
const card = (root: ParentNode, title: string) => Array.from(root.querySelectorAll<HTMLElement>(".pr-card")).find((node) => node.querySelector("h3")?.textContent === title)!;
const last30 = () => { const range = dashboardRange("last_30", "", ""); return { from: berlinDay(range.from), to: berlinDay(range.until) }; };
const cardsNow = async () => (await callProcedure("leadops.partnerReport", last30()) as { cards: ReportCard[] }).cards;
const tiles = (scope: Element, block: string) => Array.from(scope.querySelectorAll(`section[aria-label="${block}"] .pr-tile`)).map((node) => [clean(node.querySelector("span")?.textContent), clean(node.querySelector("strong")?.textContent), clean(node.querySelector("small")?.textContent)]);
const STATS = "page=Statistik&view=Integrationen&period=last_30";
const day = (value: string) => value.split("-").reverse().join(".");

describe("Version 406 – Plattformen kinderleicht", () => {
  beforeEach(() => { cleanup(); resetStore(); try { localStorage.removeItem("tanesco.dashboard-categories"); localStorage.removeItem("tanesco.dashboard-period"); } catch { /* egal */ } });
  afterEach(() => { cleanup(); resetStore(); });

  it("oben in Worten, welche Partner und welcher Zeitraum; die Leiste folgt dem Weg der Leads – jede Zahl mit einem Satz", async () => {
    const root = await open(STATS); await until(() => root.querySelectorAll(".pr-card").length === 3); // v539: nur die Plattformen
    const cards = (await cardsNow()).filter((item) => item.side !== "firma"); const range = last30(); // v437: oben zählen nur die Plattformen
    const cap = root.querySelector(".pr-rail-cap")!; expect(clean(cap.querySelector("b")?.textContent)).toBe("Alle 3 zusammen:");
    expect(clean(cap.textContent)).toBe(`Alle 3 zusammen: Aroundhome (Account 1), Aroundhome (D2D Account) und WattFox ${day(range.from)} – ${day(range.to)}`);
    expect(root.querySelector(".pr-firms")).toBeNull(); // v539: die Firmenkunden mit Schnittstelle stehen im Reiter „Firmenkunden“
    expect(clean(cap.querySelector("span")?.textContent)).toBe(`${day(range.from)} – ${day(range.to)}`);
    // keine Kachel mit der Zahl der Partner mehr
    const stats = Array.from(root.querySelectorAll<HTMLElement>(".pr-rail .pr-stat")); expect(stats.map((node) => clean(node.querySelector("span")?.textContent))).toEqual(["Gesendet", "Ausgeliefert", "Validiert", "Provision", "Noch nachschieben"]); /* v481: Wörter des Dashboards; v559: „validiert“ */
    const sum = (pick: (item: ReportCard) => number) => cards.reduce((total, item) => total + pick(item), 0);
    const delivered = sum((item) => item.counts.delivered); const accepted = sum((item) => item.counts.accepted); const rejected = sum((item) => item.counts.rejected); const confirmed = sum((item) => item.counts.confirmed); const undecided = sum((item) => item.counts.open);
    const matched = sum((item) => item.counts.commission); // v502: Provision nur noch für Leads von uns (bis v501 abzüglich „ohne Lead bei uns“)
    expect(stats.map((node) => clean(node.querySelector("strong")?.firstChild?.textContent))).toEqual([delivered, accepted, confirmed].map((value) => value.toLocaleString("de-DE")).concat(clean(stats[3].querySelector("strong")?.textContent), clean(stats[4].querySelector("strong")?.textContent)));
    expect(clean(stats[0].querySelector("small")?.textContent)).toBe("Leads an alle 3 zusammen");
    const duplicates = sum((item) => item.counts.duplicates); // v481: nicht genommen – Dubletten und Abgelehnte getrennt (bis v480 „vorab abgelehnt – hatten die Partner schon“)
    expect(rejected).toBeGreaterThan(0); expect(clean(stats[1].querySelector("small")?.textContent)).toBe(`${rejected} nicht genommen – ${notTakenText(duplicates, rejected - duplicates)}`);
    expect(undecided).toBeGreaterThan(0); expect(clean(stats[2].querySelector("small")?.textContent)).toBe(`${undecided} noch offen – die Partner entscheiden noch`); expect(clean(stats[2].querySelector("strong em")?.textContent)).toBe(share(confirmed, delivered));
    expect(clean(stats[3].querySelector("small")?.textContent)).toBe(`Ø ${clean(euro(matched / confirmed))} je validiertem Lead`); // v559
  }, 40_000);

  it("die Karte von WattFox: zwei Blöcke in Worten, jede Zahl nennt WattFox; die Anteile im zweiten Block ergeben mit „ohne Rückmeldung“ 100 %", async () => {
    const root = await open(STATS); await until(() => Boolean(card(root, "WattFox")?.querySelector(".wf-fold")));
    const node = card(root, "WattFox"); const fox = (await cardsNow()).find((item) => item.account.provider === "wattfox")!; const c = fox.counts;
    expect(texts(node, ".pr-block h4")[0]).toBe("Was wir an WattFox geschickt haben"); const head = node.querySelector('section[aria-label="Ergebnis beim Partner"] h4')!; expect(clean(head.textContent!.replace(head.querySelector("span")!.textContent!, ""))).toBe("Was WattFox daraus gemacht hat");
    expect(tiles(node, "Gesendet").map((tile) => tile[0])).toEqual(["Gesendet", "Nicht genommen", "Ausgeliefert", "Gesamtquote"]); // v481: Wörter des Dashboards
    expect(tiles(node, "Gesendet")[2]).toEqual(["Ausgeliefert", String(c.accepted), `${share(c.accepted, c.delivered)} · bei WattFox angekommen`]);
    expect(tiles(node, "Ergebnis beim Partner").map((tile) => tile[0])).toEqual(["Offen", "Validiert", "Storniert", "Provision"]); // v559
    expect(tiles(node, "Ergebnis beim Partner")[0][2]).toBe(`${share(c.open, c.accepted)} · WattFox entscheidet noch`); expect(tiles(node, "Ergebnis beim Partner")[2][2]).toBe(`${share(c.cancelled, c.accepted)} · dafür zahlt WattFox nicht`);
    expect(c.open + c.confirmed + c.cancelled + c.silent).toBe(c.accepted); // zusammen alle angenommenen
    // der Balken liest sich als Satz: „Von n gesendeten Leads: …“
    expect(node.querySelector(".pr-flow")!.getAttribute("aria-label")).toMatch(new RegExp(`^Von ${c.delivered} gesendeten Leads: `));
    // nirgends mehr „Bestätigt“ als Stand (WattFox schreibt es – bei uns heißt es „Anerkannt“), keine Kachel „Geliefert“ oder „Qualifiziert“
    expect(texts(node, ".pr-tile span")).not.toContain("Geliefert"); expect(texts(node, ".pr-tile span")).not.toContain("Qualifiziert");
  }, 40_000);

  it("Meldungen von WattFox: zuletzt zum Aufklappen, je Meldung der Lead mit Namen vorn – „Gesendete Leads“ mit demselben Stand", async () => {
    const root = await open(STATS); await until(() => Boolean(card(root, "WattFox")?.querySelector(".wf-fold")));
    const node = card(root, "WattFox"); const connection = await callProcedure("leadops.wattfoxConnection", { accountId: 9003 }) as { recent: Array<{ leadName: string | null; leadPublicId: string | null; kind: string }> };
    const titles = texts(node, ".pr-folds > details > summary span"); expect(titles[0]).toBe("Gesendete Leads"); expect(titles[titles.length - 1]).toBe("Meldungen von WattFox");
    const fold = node.querySelector<HTMLDetailsElement>(".wf-fold")!; await act(async () => { fold.open = true; fireEvent(fold, new Event("toggle")); }); await settle(300);
    const rows = Array.from(fold.querySelectorAll<HTMLTableRowElement>(".wf-calls tbody tr")); expect(rows.length).toBeGreaterThan(0);
    rows.forEach((row, index) => { const item = connection.recent[index]; expect(item.leadPublicId).toBeTruthy(); expect(clean(row.querySelector("td a b")?.textContent)).toBe(item.leadName ?? item.leadPublicId); expect(item.leadName).toBeTruthy(); }); // v502: nur Meldungen zu Leads von uns
    expect(fold.textContent).not.toContain("ohne Lead bei uns");
    // „Gesendete Leads“: dieselben Wörter für den Stand
    const sent = Array.from(node.querySelectorAll<HTMLDetailsElement>(".pr-fold")).find((item) => clean(item.querySelector("summary span")?.textContent) === "Gesendete Leads")!;
    expect(clean(sent.querySelector(".pr-note")?.textContent)).toBe("Jeder Lead, den wir an WattFox geschickt haben – mit seinem Stand bei WattFox.");
    await act(async () => { sent.open = true; fireEvent(sent, new Event("toggle")); }); await until(() => Boolean(sent.querySelector(".pr-contacts .pr-table tbody tr")));
    expect(texts(sent, ".pr-contacts .pr-table thead th")).toEqual(["Lead", "Ort", "Kategorie", "Käufer", "Gesendet am", "Stand", "Stornogrund", "Provision"]);
    for (const status of texts(sent, ".pr-contacts .pr-status")) expect(["Dublette", "Abgelehnt" /* v481: bis v480 „Vorab abgelehnt“ */, "Ohne Rückmeldung", "Offen", "Validiert" /* v559 */, "Ausgezahlt", "Storniert", "Noch ohne Antwort"]).toContain(status);
    expect(texts(sent, ".pr-contacts .pr-status")).not.toContain("Bestätigt");
  }, 40_000);
});
