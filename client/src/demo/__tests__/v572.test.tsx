import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 572 – Bild vom 28.12., 16:53 (Qualitätskontrolle): „hier soll eine Massenaktion möglich sein wie bei den Leads, sobald ich welche auswähle – wie freigeben,
 * prüfen, neu bewerten etc.“ Alle Namen sind erfundene der Vorschau.
 */
let queryClient: QueryClient;
function renderApp() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const calls = () => (getStore().tables as unknown as Record<string, Row[]>).callRecords;
const bulkButton = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(".cq-bulk button")).find((node) => clean(node.textContent) === text);

describe("Version 572 – Massenaktion in der Qualitätskontrolle", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Vorschau: jedes Gespräch wie ein einzelnes – entschieden oder mit Grund zurück", async () => {
    const open = calls().filter((row) => row.status === "bewertet" && row.decision !== "pruefen").slice(0, 4); expect(open.length).toBeGreaterThan(1);
    const result = await call("leadops.reviewCalls", { callIds: [...open.map((row) => row.id), 987_654], decision: "pruefen" });
    expect(result.decision).toBe("pruefen"); expect(result.done + result.failed).toBe(open.length + 1);
    expect(result.results.find((row: Row) => row.callId === 987_654)).toMatchObject({ ok: false }); expect(result.done).toBeGreaterThan(0);
    for (const row of result.results.filter((item: Row) => item.callId !== 987_654)) {
      const record = calls().find((item) => item.id === row.callId)!;
      if (row.ok) expect(record.decision).toBe("pruefen"); else { expect(row.message.length).toBeGreaterThan(5); expect(record.decision).not.toBe("pruefen"); }
    }
  });

  it("Liste: zwei Gespräche anhaken → „Zur Prüfung“ → Frage mit der Zahl → entschieden; was nicht ging, steht mit Grund über der Liste", async () => {
    window.history.replaceState(null, "", "/?page=Gespräche");
    const view = renderApp(); await settle(400);
    await until(() => view.container.querySelectorAll(".flux-table tbody tr.gq-call").length > 2);
    const rows = Array.from(view.container.querySelectorAll<HTMLTableRowElement>(".flux-table tbody tr.gq-call")).slice(0, 2);
    for (const row of rows) { await act(async () => { fireEvent.click(row.querySelector<HTMLInputElement>("input[type=checkbox]")!); }); await settle(80); }
    const bar = view.container.querySelector(".cq-bulk")!; expect(clean(bar.textContent)).toContain("2 ausgewählt");
    for (const label of ["Freigeben", "Zur Prüfung", "Zurückweisen", "Neu bewerten"]) expect(bulkButton(bar, label), label).toBeTruthy();
    const stamp = (row: Row) => JSON.stringify([row.decision, row.decidedBy, row.reviewedAt ?? null, row.decidedAt ?? null]); const before = new Map(calls().map((row) => [row.id, stamp(row)]));
    await act(async () => { fireEvent.click(bulkButton(bar, "Zur Prüfung")!); }); await settle(200);
    const dialog = document.querySelector(".app-confirm")!; expect(clean(dialog.querySelector(".app-confirm-text")?.textContent)).toMatch(/^Diese 2 Gespräche auf „Zur Prüfung“ setzen\? Ihr Lead geht dann noch nicht raus\./);
    await act(async () => { fireEvent.click(dialog.querySelector<HTMLButtonElement>(".app-confirm-ok")!); }); await settle(900);
    await until(() => !view.container.querySelector(".cq-bulk"));
    const decided = calls().filter((row) => before.get(row.id) !== stamp(row)); for (const row of decided) expect(row.decision).toBe("pruefen");
    const note = view.container.querySelector(".cq-bulk-result");
    // jedes der beiden ist entschieden – oder steht mit seinem Grund über der Liste (z. B. noch nicht angehört)
    expect(decided.length + (note ? note.querySelectorAll("li").length : 0)).toBeGreaterThanOrEqual(2);
    if (note) { expect(clean(note.textContent)).toMatch(/– warum:/); await act(async () => { fireEvent.click(note.querySelector<HTMLButtonElement>("header button")!); }); await settle(100); expect(view.container.querySelector(".cq-bulk-result")).toBeNull(); }
  });
});
