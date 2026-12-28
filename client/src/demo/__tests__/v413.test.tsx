import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 413 – Wünsche vom 01.12.: Wer nicht Inhaber oder Admin ist (vor allem die Qualitätskontrolle), hört ein Gespräch erst ganz an (100 %),
 * bevor er freigibt, zur Prüfung legt oder zurückweist – immer, auch ohne Einarbeitung; die Prüffragen auch. Inhaber und Admins entscheiden
 * sofort, ein Gespräch ohne Aufnahme ist nicht gesperrt. Die Qualitätskontrolle selbst prüft der Vorschau-Test v411, die Einarbeitung v410.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const ownMembership = () => table("memberships").find((row) => row.userId === table("users")[0].id)!;
const choices = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-choices .gq-choice"));
const answers = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-answers .gq-answer"));
const choice = (root: ParentNode, label: string) => choices(root).find((node) => clean(node.textContent) === label)!;
const recordedCall = () => table("callRecords").find((row) => row.recordingUrl && row.status === "bewertet")!;
/** v573 (E3): gegen die KI (mit Grund der KI) erst ein Klick, ob ihr Grund stimmt – dann bestätigen */
const confirmAgainstAi = async (root: ParentNode) => { const box = root.querySelector(".ka-box:not(.is-after)"); if (!box) return; await click(box.querySelector(".ka-check-btn.is-wrong"), 150); await click(Array.from(box.querySelectorAll("button")).find((node) => clean(node.textContent) === "Mit Notiz bestätigen"), 1200); };

describe("Version 413 – erst anhören, dann entscheiden", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Admin: entscheidet sofort – ohne Anzeige, ohne Hinweis, alles frei", async () => {
    ownMembership().role = "admin"; const recorded = recordedCall(); expect(recorded).toBeTruthy();
    const root = await open(`page=Gespräche&callId=${recorded.id}`, 2000);
    expect(root.querySelector(".tr-meter")).toBeNull(); expect(root.querySelector(".tr-advice")).toBeNull();
    expect(choices(root).length).toBe(3); expect(choices(root).every((node) => !node.disabled)).toBe(true);
    expect(answers(root).length).toBeGreaterThan(0); expect(answers(root).every((node) => !node.disabled)).toBe(true);
    await click(choice(root, "Zur Prüfung"), 1200); await confirmAgainstAi(root); expect(recorded).toMatchObject({ decision: "pruefen", decidedBy: "manuell" });
  }, 30_000);

  it("Vertrieb ohne Einarbeitung: mit Aufnahme gesperrt bis 100 % – ein Gespräch ohne Aufnahme ist frei", async () => {
    ownMembership().role = "vertrieb"; const recorded = recordedCall(); expect(recorded).toBeTruthy();
    expect(Boolean(table("callQaConfigs")[0]?.trainingMode)).toBe(false);
    const root = await open(`page=Gespräche&callId=${recorded.id}`, 2000);
    expect(choices(root).map((node) => node.disabled)).toEqual([true, true, true]); expect(answers(root).every((node) => node.disabled)).toBe(true);
    expect(clean(root.querySelector(".tr-advice-text")!.textContent)).toBe("Anhören: Erst ganz anhören, dann entscheiden: Freigeben, Zur Prüfung und Zurückweisen gehen erst, wenn die ganze Aufnahme gelaufen ist (100 %) – die Prüffragen auch. Lädt die Aufnahme nicht, sag einem Admin Bescheid.");
    expect(clean(root.querySelector(".tr-meter-text")!.textContent)).toBe("Angehört: 0 % · bei 100 % kannst du entscheiden");
    await expect(call("leadops.reviewCall", { callId: recorded.id, decision: "pruefen" })).rejects.toThrow("Bitte das Gespräch erst anhören");
    // ohne Aufnahme gibt es nichts anzuhören – dann ist nichts gesperrt
    const silent = table("callRecords").find((row) => row.status === "bewertet" && row.id !== recorded.id)!; silent.recordingUrl = null;
    cleanup(); const free = await open(`page=Gespräche&callId=${silent.id}`, 2000);
    expect(free.querySelector(".tr-meter")).toBeNull(); expect(free.querySelector(".tr-advice")).toBeNull();
    expect(choices(free).every((node) => !node.disabled)).toBe(true);
    await click(choice(free, "Zurückweisen"), 1200); await confirmAgainstAi(free); expect(silent).toMatchObject({ decision: "zurueckgewiesen", decidedBy: "manuell" });
  }, 30_000);
});
