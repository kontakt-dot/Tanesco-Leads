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

  it("die Notiz des letzten Meetings ist zu – ein Klick auf „Notiz aus dem Meeting“ öffnet sie; frühere Meetings haben ihre Notiz ebenso zum Aufklappen", async () => {
    window.history.replaceState(null, "", "/?page=Statistik&period=last_30"); const view = renderApp();
    await until(() => Boolean(wattfoxWeek(view.container)?.querySelector(".pr-week-values")));
    const week = wattfoxWeek(view.container)!; expect(week).toBeTruthy();
    const fold = week.querySelector<HTMLDetailsElement>("details.pr-week-note-fold")!; expect(fold).toBeTruthy();
    expect(fold.open).toBe(false); expect(clean(fold.querySelector("summary")?.textContent)).toBe("Notiz aus dem Meeting");
    expect(clean(fold.querySelector(".pr-week-note")?.textContent)).toContain("Mehr Wärmepumpen-Leads gewünscht");
    await act(async () => { fireEvent.click(fold.querySelector("summary")!); }); await settle(100);
    expect(fold.open).toBe(true);
    for (const row of Array.from(week.querySelectorAll(".pr-week-row"))) {
      const note = row.querySelector<HTMLDetailsElement>("details.pr-week-row-note-fold"); if (!note) continue;
      expect(note.open).toBe(false); expect(clean(note.querySelector("summary")?.textContent)).toBe("Notiz");
      expect(row.querySelector(":scope > .pr-week-row-note")).toBeNull();
    }
  }, 40_000);
});
