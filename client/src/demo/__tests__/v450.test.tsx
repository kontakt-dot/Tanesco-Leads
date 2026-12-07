import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { getStore, resetStore } from "../backend";

/**
 * Version 450 – Wunsch vom 07.12.: „Das Menü rechts ist zu sehr gedrückt mit der Aufnahme – design das Interface um, damit alles breit ist und man
 * direkt das Gespräch bearbeiten kann.“ Oben Ergebnis und Zusammenfassung, darunter der Kasten über die ganze Breite, danach die Angaben.
 * Alle Namen sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const follows = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("Version 450 – das Gespräch über die ganze Breite", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Ergebnis und Zusammenfassung oben, darunter der Kasten mit Aufnahme und Entscheidung, danach die Angaben", async () => {
    table("callQaConfigs")[0].trainingMode = true; table("callQaConfigs")[0].trainingSince = new Date();
    const target = table("callRecords").find((row) => row.status === "bewertet" && row.summary && row.decidedBy === "automatisch" && !["test", "datei", "link"].includes(row.provider))!; expect(target).toBeTruthy();
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-call-work .gq-decide")));
    const top = root.querySelector(".gq-call-stage > .gq-call-top")!;
    expect(Array.from(top.children).map((node) => node.classList[0])).toEqual(["gq-call-main", "gq-call-notes", "gq-call-side", "gq-call-facts"]);
    const work = top.querySelector(":scope > .gq-call-work")!; expect(work.classList.contains("gq-call-side")).toBe(true);
    expect(clean(top.querySelector(".gq-call-notes .gq-call-summary")?.textContent)).toBe(clean(String(target.summary)));
    // im Kasten: Aufnahme, darunter die Entscheidung mit allen Knöpfen in einer Gruppe
    const player = work.querySelector(":scope > .gq-player")!; const decide = work.querySelector(":scope > .gq-decide")!; expect(player.nextElementSibling).toBe(decide);
    expect(player.querySelector(".gq-player-ui .gq-player-row")).toBeTruthy(); expect(player.querySelector(".gq-player-ui .gq-scrub")).toBeTruthy();
    expect(root.querySelectorAll(".gq-choices").length).toBe(1); expect(decide.querySelectorAll(".gq-choices .gq-choice").length).toBeGreaterThanOrEqual(3);
    // die Angaben danach – mit Opt-in
    const facts = top.querySelector(":scope > .gq-call-facts")!; expect(follows(work, facts)).toBe(true); expect(clean(facts.textContent)).toContain("Opt-in");
  }, 60_000);
});
