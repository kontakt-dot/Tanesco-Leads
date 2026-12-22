import { trpc } from "@/lib/trpc";
import { forgetLeaderboard } from "@/components/AgentLeaderboard";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { berlinDay, type ReportCard } from "../../../../shared/partner-report";
import { dashboardRange } from "@/lib/dashboardPeriod";

/**
 * Version 524 – Wünsche vom 17.12.:
 *  • 15:25 (Bild Aroundhome, zwei Kontingente): „mach die Zahlen hier alle gleich groß“
 *  • 15:26: „mach Aufnahmen testen zurück zu Dialer und Bewertung und benenne das um – da ist ja mehr als Dialer und Bewertung, gib dem einen neuen Namen“
 * Alle Werte sind die erfundenen der Vorschau.
 */
const NOW = new Date("2026-11-19T14:20:00Z");
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2000) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const last30 = () => { const range = dashboardRange("last_30", "", ""); return { from: berlinDay(range.from), to: berlinDay(range.until) }; };
const count = (value: number) => value.toLocaleString("de-DE");

describe("Version 524", () => {
  beforeEach(() => { cleanup(); resetStore(); forgetLeaderboard(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); resetStore(); });

  it("v524.1 „Einrichtung“ statt „Dialer & Bewertung“ – „Aufnahmen testen“ steht dort, nicht mehr über der Liste", async () => {
    const root = await open("page=Gespräche"); await until(() => root.querySelectorAll(".people-header-actions button").length === 3);
    expect(Array.from(root.querySelectorAll(".people-header-actions button")).map((node) => clean(node.textContent).replace(/\d+$/, ""))).toEqual(["Gespräche", "Agenten", "Controlling" /* v528: bis Version 527 „Einrichtung“ */]);
    expect(root.textContent).not.toContain("Dialer & Bewertung");
    await until(() => Boolean(root.querySelector(".gq-tools")));
    expect(Array.from(root.querySelectorAll(".gq-tools .cq-tool")).map((node) => clean(node.textContent).replace(/\d+$/, ""))).toEqual(["Einstellen" /* v531: „Fehlgeschlagene Gespräche“ (bis Version 526 „Zentrale“) steht seitdem oben bei den Smileys */]);
    expect(Array.from(root.querySelectorAll("button")).some((node) => /Aufnahmen testen/.test(node.textContent ?? ""))).toBe(false);
    await click(Array.from(root.querySelectorAll(".people-header-actions button")).find((node) => /Controlling/.test(node.textContent ?? "") /* v528 */), 900);
    const nav = Array.from(root.querySelectorAll<HTMLButtonElement>(".gs-rail .gs-nav"));
    expect(nav.map((node) => node.querySelector("b")?.textContent)).toContain("Aufnahmen testen");
    const item = nav.find((node) => node.querySelector("b")?.textContent === "Aufnahmen testen")!;
    expect(clean(item.querySelector("small")?.textContent)).toBe("Datei oder Link");
    await click(item, 700);
    expect(root.querySelector(".gs-main .gs-card h2")?.textContent).toBe("Aufnahmen testen");
    expect(new URLSearchParams(window.location.search).get("bereich")).toBe("Aufnahmen testen");
    const ways = Array.from(root.querySelectorAll<HTMLElement>(".gs-import .gi-way")); expect(ways.map((node) => node.querySelector("h3")!.childNodes[0].textContent)).toEqual(["Datei hochladen", "Link einfügen"]);
    expect(root.querySelectorAll(".gs-import .gi-meta input").length).toBe(2);
    expect(clean(root.querySelector(".gs-import .gs-head p")?.textContent)).toContain("Das Ergebnis steht danach unter „Gespräche“.");
  }, 40_000);

  it("v524.2 Aus einem Link wird ein Gespräch – zu sehen unter „Gespräche“", async () => {
    const root = await open("page=Gespräche&view=Einstellungen&bereich=Aufnahmen%20testen", 1500); await until(() => Boolean(root.querySelector(".gs-import textarea")));
    await act(async () => { fireEvent.change(root.querySelector(".gs-import textarea")!, { target: { value: "https://download.example.de/aufnahme-524.mp3 | +49 170 5550524" } }); }); await settle(150);
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".gs-import button")).find((node) => /Aufnahmen holen/.test(node.textContent ?? "")), 900);
    await click(Array.from(root.querySelectorAll(".people-header-actions button")).find((node) => /^Gespräche$/.test(clean(node.textContent))), 900);
    await until(() => Array.from(root.querySelectorAll("tr.gq-call")).some((row) => (row.textContent ?? "").includes("Aufnahmen-Test")));
    expect(Array.from(root.querySelectorAll("tr.gq-call")).filter((row) => (row.textContent ?? "").includes("Aufnahmen-Test")).length).toBe(1);
  }, 40_000);

  it("v524.3 Kontingent: auch die Zahlen in der Klammer stehen einzeln (gleich groß wie die anderen)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW);
    const root = await open("page=Statistik&view=Integrationen&period=last_30", 2400); await until(() => root.querySelectorAll(".pr-card section.pr-quota").length > 0);
    const quotas = ((await callProcedure("leadops.partnerReport", last30())) as { cards: ReportCard[] }).cards.filter((card) => (card as { side?: string }).side !== "firma") /* v539: unter „Plattformen“ nur die Plattformen */.flatMap((card) => card.quotas ?? (card.quota ? [card.quota] : []));
    const boxes = Array.from(root.querySelectorAll<HTMLElement>(".pr-card section.pr-quota")); expect(boxes.length).toBe(quotas.length);
    let checked = 0;
    boxes.forEach((box, index) => {
      const quota = quotas[index]; const note = box.querySelector(".pr-quota-steps small"); if (!quota.rejected) { expect(note).toBeNull(); return; }
      const refused = quota.duplicates === undefined ? 0 : quota.rejected - quota.duplicates;
      const numbers = Array.from(note!.querySelectorAll("b")).map((node) => node.textContent);
      expect(numbers).toEqual([...(quota.duplicates ? [count(quota.duplicates)] : []), ...(refused ? [count(refused)] : [])]);
      expect(clean(note!.textContent)).toMatch(/^\(.*(zählt|zählen) nicht\)$/); checked += 1;
    });
    expect(checked).toBeGreaterThan(0);
  }, 40_000);
});
