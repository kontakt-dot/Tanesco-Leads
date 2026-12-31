import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { resetStore } from "../backend";

/** Version 587 – Notizen aus den Meetings einklappbar (Wunsch vom 31.12., 20:33). Die Vorschau zeigt drei erfundene Meetings mit WattFox. */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 100) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const wattfoxWeek = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLElement>(".pr-week")).find((node) => /mit WattFox/.test(node.querySelector("h4")?.textContent ?? ""));

describe("Version 587 – Notizen aus den Meetings einklappbar", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  // Seit Version 589 (Wunsch vom 31.12., 21:57: „… nicht die Notiz, sondern generell der Wochenstand …“) klappt der ganze Wochenstand zu (v589.test.tsx) –
  // aufgeklappt stehen die Notizen wieder direkt da, ohne eigenen Bereich zum Aufklappen.
  it("seit Version 589: die Notizen stehen im aufgeklappten Wochenstand direkt da – ohne eigenen Bereich zum Aufklappen", async () => {
    window.history.replaceState(null, "", "/?page=Statistik&period=last_30"); const view = renderApp();
    await until(() => Boolean(wattfoxWeek(view.container)?.querySelector(".pr-week-values")));
    const week = wattfoxWeek(view.container)!; expect(week).toBeTruthy();
    expect(week.querySelector("details.pr-week-note-fold")).toBeNull(); expect(week.querySelector("details.pr-week-row-note-fold")).toBeNull();
    await act(async () => { fireEvent.click(week.querySelector(".pr-week-toggle")!); }); await settle(100);
    expect((week.querySelector(".pr-week-body") as HTMLElement).hidden).toBe(false);
    expect(clean(week.querySelector(".pr-week-note")?.textContent)).toContain("Notiz: Mehr Wärmepumpen-Leads gewünscht");
    await act(async () => { (week.querySelector(".pr-week-history") as HTMLDetailsElement).open = true; }); await settle(50);
    expect(clean(week.querySelector(".pr-week-row .pr-week-row-note")?.textContent)).toBe("Start der neuen Photovoltaik-Kampagne besprochen");
  }, 40_000);
});
