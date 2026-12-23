import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 548 – Nachbesserung zu Version 547: Nach dem Neuladen der Vorschau stand oben wieder „automatisch“ statt „nach Prüffrage von Hand (Name)“.
 * Beim Laden macht die Vorschau aus jeder Zeitangabe ein Datum (auch an der Antwort). Hier wird genau das nachgestellt.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const until = async (check: () => boolean, max = 15_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const calls = () => (getStore().tables as unknown as Record<string, Row[]>).callRecords;

describe("Version 548 – „nach Prüffrage von Hand“ auch nach dem Neuladen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Zeiten als Datum (wie nach dem Laden): oben „nach Prüffrage von Hand (Tanesco Digital)“, in der Liste „· Prüffrage von Hand“", async () => {
    await call("auth.me");
    let target: { id: number; key: string } | null = null;
    for (const row of calls().filter((item) => item.status === "bewertet" && item.recordingUrl && item.decidedBy !== "manuell" && item.decision !== "freigegeben").sort((a, b) => b.id - a.id)) {
      const detail = await call("leadops.getCall", { callId: row.id }); if (detail.training) continue;
      const question = (detail.questions ?? []).find((item: Row) => (item.rule ?? "info") !== "info" && detail.qualificationAnswers?.[item.key]?.answer === "nein");
      if (question) { target = { id: row.id, key: question.key }; break; }
    }
    expect(target).toBeTruthy();
    await call("leadops.setCallQualificationAnswer", { callId: target!.id, key: target!.key, answer: "ja" });
    // wie nach dem Neuladen: aus den Zeitangaben werden Daten
    const row = calls().find((item) => item.id === target!.id)!;
    row.decidedAt = new Date(row.decidedAt); row.qualificationAnswers = { ...row.qualificationAnswers, [target!.key]: { ...row.qualificationAnswers[target!.key], at: new Date(row.qualificationAnswers[target!.key].at) } };
    expect(row.qualificationAnswers[target!.key].at).toBeInstanceOf(Date);
    const detail = await call("leadops.getCall", { callId: target!.id });
    expect(detail.decidedByHand).toMatchObject({ name: "Tanesco Digital" }); expect(detail.handAnswers.find((item: Row) => item.key === target!.key)?.at).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect((await call("leadops.listCalls", { limit: 1000 })).find((item: Row) => item.id === target!.id)?.handDecided).toBe(true);
    window.history.replaceState(null, "", `/?page=Gespr%C3%A4che&callId=${target!.id}`);
    const root = mount().container; await until(() => clean(root.querySelector(".gq-call-pills .gq-pill")?.textContent).includes("von Hand"));
    expect(clean(root.querySelector(".gq-call-pills .gq-pill")?.textContent)).toMatch(/ · nach Prüffrage von Hand \(Tanesco Digital\)$/);
  }, 60_000);
});
