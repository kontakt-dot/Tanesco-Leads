import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 533 – Wunsch vom 21.12., 18:30: „… da sind ja welche für später geplant. Dort will ich, dass du auch ein eigenes Menü machst, wo man sieht, welche
 * für später geplant sind, neben oder vor Fehlgeschlagene Gespräche.“ Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Array<Record<string, any>>>)[name];

describe("Version 533 – „Für später geplant“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Knopf vor „Fehlgeschlagene Gespräche“ mit der Zahl – die Liste zeigt die geplanten Freigaben, die früheste zuerst; ein Klick öffnet das Gespräch", async () => {
    const reviews = table("callRecords").filter((row) => row.decision === "pruefen").slice(0, 3); expect(reviews.length).toBe(3);
    const later = new Date(Date.now() + 3 * 86_400_000); const sooner = new Date(Date.now() + 2 * 3_600_000);
    await call("leadops.planCallRelease", { callId: reviews[0].id, at: later.toISOString() });
    await call("leadops.planCallRelease", { callId: reviews[1].id, at: sooner.toISOString() });
    // eine geplante Freigabe hat nicht geklappt
    Object.assign(reviews[2], { plannedReleaseAt: null, plannedReleaseError: "21.12. 08:00: Beispielfehler" });
    window.history.replaceState(null, "", "/?page=Gespräche"); const { container: root } = renderApp();
    await until(() => clean(root.querySelector(".gq-tally .gq-planned-button .gq-planned-count")?.textContent) === "2");
    const tally = root.querySelector(".gq-tally")!;
    expect(Array.from(tally.querySelectorAll(".gq-tally-item")).map((node) => clean(node.querySelector("b")?.textContent))).toEqual(["Freigegeben", "Zur Prüfung", "Zurückgewiesen", "Offen", "Von Hand freigegeben", "Für später geplant", "Fehlgeschlagene Gespräche"]);
    const button = tally.querySelector<HTMLButtonElement>(".gq-planned-button")!;
    expect(button.nextElementSibling?.classList.contains("gq-hub-button")).toBe(true); expect(button.classList.contains("has-items")).toBe(true);
    await click(button, 900); await until(() => Boolean(root.querySelector("#gq-planned .gq-planned-list li")));
    const panel = root.querySelector("#gq-planned")!;
    expect(clean(panel.querySelector(".gq-hub-head span")?.textContent)).toBe("2 Gespräche sind zur Freigabe geplant – die früheste zuerst, unabhängig vom Zeitraum oben");
    const items = Array.from(panel.querySelectorAll(".gq-planned-list:not(.is-failed) li"));
    expect(items.length).toBe(2); expect(clean(items[0].querySelector(".gq-planned-left")?.textContent)).toMatch(/^in (1 Std|2 Std|\d+ Min)/); expect(clean(items[1].querySelector(".gq-planned-left")?.textContent)).toMatch(/^in (2|3) Tag/);
    expect(clean(items[0].querySelector(".gq-planned-when")?.textContent)).toMatch(/^[A-Z][a-z] \d\d\.\d\d\., \d\d:\d\d Uhr$/);
    expect(clean(panel.querySelector(".gq-planned-list.is-failed .gq-planned-error")?.textContent)).toBe("21.12. 08:00: Beispielfehler");
    // nur eine Übersicht offen: „Fehlgeschlagene Gespräche“ schließt diese Liste
    await click(tally.querySelector(".gq-hub-button"), 700); expect(root.querySelector("#gq-planned")).toBeNull(); expect(root.querySelector(".gq-hub")).toBeTruthy();
    await click(button, 900); await until(() => Boolean(root.querySelector("#gq-planned .gq-planned-list li"))); expect(root.querySelector(".gq-hub")).toBeNull();
    // ein Klick auf die Zeit öffnet das Gespräch
    await click(root.querySelector("#gq-planned .gq-planned-list li .gq-planned-when"), 1500);
    await until(() => Boolean(root.querySelector(".gq-plan.is-set")));
    expect(clean(root.querySelector(".gq-plan.is-set")?.textContent)).toMatch(/^Freigabe geplant: /);
  }, 60_000);
});
