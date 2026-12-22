import { trpc } from "@/lib/trpc";
import { forgetLeaderboard } from "@/components/AgentLeaderboard";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { berlinDay, type ReportCard } from "../../../../shared/partner-report";
import { dashboardRange } from "@/lib/dashboardPeriod";

/**
 * Version 512 – Plattformen: „Ausgeliefert … von …“ fällt ins Auge, kein Tempo mehr.
 * Bild vom 14.12., 21:18 (WattFox, Kontingent „Ausgeliefert 91 von 500 · 18 %“ klein rechts): „ich will hier, was wir geliefert haben – also das
 * Ausgeliefert 20 von 100 z. B. –, das muss besser erkennbar sein, mehr ins Auge fallen, bei allen Plattformen so übernehmen“.
 * 21:20 (Bild „59 am Tag bis Sonntag“): „dieses 52 am Tag bis Sonntag verwirrt mich – mach das raus“.
 * Feste Uhr: Donnerstag, 19.11.2026, 15:20 Uhr deutscher Zeit (wie Version 482). Alle Namen sind die erfundenen der Vorschau.
 */
const NOW = new Date("2026-11-19T14:20:00Z");
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2400) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const last30 = () => { const range = dashboardRange("last_30", "", ""); return { from: berlinDay(range.from), to: berlinDay(range.until) }; };
const cardsNow = async () => (await callProcedure("leadops.partnerReport", last30()) as { cards: ReportCard[] }).cards;
const realMatchMedia = window.matchMedia;
const calm = () => { window.matchMedia = ((query: string) => ({ matches: /reduce/.test(query), media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia; };
const count = (value: number) => value.toLocaleString("de-DE");

describe("Version 512", () => {
  beforeEach(() => { cleanup(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); resetStore(); forgetLeaderboard(); calm(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); window.matchMedia = realMatchMedia; resetStore(); });

  it("v512.1 Jedes Kontingent jeder Plattform: „Ausgeliefert … von …“ steht vorn und groß, mit dem Anteil als Kapsel – gleich daneben der Balken", async () => {
    const root = await open("page=Statistik&view=Integrationen&period=last_30"); await until(() => root.querySelectorAll(".pr-card section.pr-quota").length > 0);
    const cards = (await cardsNow()).filter((card) => (card as { side?: string }).side !== "firma"); /* v539: unter „Plattformen“ nur die Plattformen */ const quotas = cards.flatMap((card) => card.quotas ?? (card.quota ? [card.quota] : []));
    const boxes = Array.from(root.querySelectorAll<HTMLElement>(".pr-card section.pr-quota")); expect(boxes.length).toBe(quotas.length); expect(boxes.length).toBeGreaterThan(0);
    boxes.forEach((box, index) => {
      const quota = quotas[index]; const reached = Math.min(100, Math.round((quota.accepted / quota.amount) * 100));
      const body = box.querySelector(".pr-quota-body")!; const first = body.firstElementChild as HTMLElement;
      expect(first.className).toBe(quota.accepted ? "pr-quota-delivered is-accepted" : "pr-quota-delivered"); expect(first.tagName).toBe("P");
      expect(clean(first.textContent)).toBe(`Ausgeliefert ${count(quota.accepted)} von ${count(quota.amount)} ${reached} %`);
      expect(first.querySelector("strong")!.textContent).toBe(count(quota.accepted)); expect(first.querySelector(".pr-quota-of")!.textContent).toBe(`von ${count(quota.amount)}`); expect(first.querySelector(".pr-quota-rate")!.textContent).toBe(`${reached} %`);
      expect((first.nextElementSibling as HTMLElement).className).toBe("pr-quota-bar"); // der Balken gehört zu „Ausgeliefert“
      expect(Array.from(box.querySelectorAll(".pr-quota-steps dt")).map((node) => node.textContent)).not.toContain("Ausgeliefert"); // nicht doppelt
    });
  }, 40_000);

  it("v512.2 Kein „… am Tag bis Sonntag“ mehr – weder neben „noch nachschieben“ noch im Satz beim Drüberfahren", async () => {
    const root = await open("page=Statistik&view=Integrationen&period=last_30"); await until(() => root.querySelectorAll(".pr-card section.pr-quota").length > 0);
    const quota = (await cardsNow()).flatMap((card) => card.quotas ?? (card.quota ? [card.quota] : [])).find((item) => item.open > 0)!; expect(quota).toBeTruthy(); expect(quota.daysLeft).toBeGreaterThan(1); // bis v511 stand hier „… am Tag bis Sonntag“
    const open_ = Array.from(root.querySelectorAll<HTMLElement>(".pr-card section.pr-quota.is-open"))[0]; const main = open_.querySelector(".pr-quota-main")!;
    expect(clean(main.textContent)).toMatch(/^\d[\d.]*\s?noch nachschieben$/); expect(main.querySelector("small")).toBeNull();
    for (const node of Array.from(root.querySelectorAll<HTMLElement>(".pr-quotas"))) expect(node.textContent).not.toMatch(/am Tag/);
    for (const node of Array.from(root.querySelectorAll<HTMLElement>(".pr-quota-main[title]"))) expect(node.getAttribute("title")).not.toMatch(/am Tag|noch \d+ Tage/);
  }, 40_000);

  it("v512.3 Gestaltung: große grüne Zahl, Kapsel mit grünem Rand ohne Fläche, Balken etwas dicker – „noch nachschieben“ bleibt grün, aber kleiner", async () => {
    const css = (await import("fs")).readFileSync((await import("path")).resolve(process.cwd(), "client/src/bausteine.css"), "utf8");
    expect(css).toMatch(/\.pr-quota-delivered strong\{[^}]*font-size:26px;font-weight:800/);
    expect(css).toContain(".pr-quota-delivered.is-accepted strong{color:var(--pr-good)}");
    const rate = /\.pr-quota-rate\{([^}]*)\}/.exec(css)![1]; expect(rate).toContain("border:1.5px solid color-mix(in srgb,var(--pr-good) 65%,transparent)"); expect(rate).not.toMatch(/background/); // keine farbige Fläche
    expect(css).toContain("section.pr-quota .pr-quota-bar{height:8px}"); expect(css).toContain("section.pr-quota .pr-quota-main strong{font-size:17px}");
    expect(css).toMatch(/\.pr-quota-main strong\{[^}]*color:var\(--pr-good\)/); // v499: grün bleibt
    expect(css).toContain("@media (max-width:640px){.pr-quota-main,.pr-quota-delivered{flex-wrap:wrap;white-space:normal}");
  });
});
