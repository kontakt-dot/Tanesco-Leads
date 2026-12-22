import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 547 – Wunsch vom 22.12., 19:39: Ändert ein Admin oder die Qualitätskontrolle eine Prüffrage von Hand (z. B. „Interesse: Nein“ → „Ja“), steht
 * immer dabei, dass von Hand geändert wurde – bei der Frage mit Namen, oben „nach Prüffrage von Hand (Name)“ statt „automatisch“, in der Liste
 * „· Prüffrage von Hand“. Die Qualitätskontrolle hört weiter erst an. Alle Namen sind erfundene der Vorschau.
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
/** ein bewertetes Gespräch ohne Einarbeitung, bei dem eine entscheidende Frage „Nein“ ist */
async function callWithNo(): Promise<{ id: number; key: string; durationSeconds: number }> {
  const rows = ((getStore().tables as unknown as Record<string, Row[]>).callRecords).filter((row) => row.status === "bewertet" && row.recordingUrl && row.decidedBy !== "manuell" && row.decision !== "freigegeben").sort((a, b) => b.id - a.id);
  for (const row of rows) { const detail = await call("leadops.getCall", { callId: row.id }); if (detail.training) continue; const question = (detail.questions ?? []).find((item: Row) => (item.rule ?? "info") !== "info" && detail.qualificationAnswers?.[item.key]?.answer === "nein"); if (question) return { id: row.id, key: question.key, durationSeconds: Number(detail.durationSeconds || 120) }; }
  throw new Error("kein passendes Gespräch");
}
async function asQuality() {
  const created = await call("leadops.createMember", { firstName: "Sophie", lastName: "Brandner", email: "sophie.brandner@tanesco-demo.de", password: "Pruefen-2026!x", kind: "qualitaet", status: "aktiv" });
  await call("auth.impersonate", { membershipId: created.membershipId });
}

describe("Version 547 – Prüffrage von Hand: immer mit Vermerk", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Qualitätskontrolle: erst anhören, dann „Ja“ – freigegeben, bei der Frage „von Hand geändert · Sophie Brandner · KI: Nein“, oben „nach Prüffrage von Hand (Sophie Brandner)“", async () => {
    await call("auth.me"); const target = await callWithNo(); await asQuality();
    await expect(call("leadops.setCallQualificationAnswer", { callId: target.id, key: target.key, answer: "ja" })).rejects.toThrow("erst anhören"); // wie bisher
    await call("leadops.reportCallListening", { callId: target.id, ranges: [[0, target.durationSeconds]], duration: target.durationSeconds });
    const result = await call("leadops.setCallQualificationAnswer", { callId: target.id, key: target.key, answer: "ja" });
    expect(result).toMatchObject({ success: true, training: false });
    const detail = await call("leadops.getCall", { callId: target.id });
    expect(detail.decidedByHand).toMatchObject({ name: "Sophie Brandner" }); expect(detail.handAnswers).toEqual(expect.arrayContaining([expect.objectContaining({ key: target.key, name: "Sophie Brandner" })]));
    window.history.replaceState(null, "", `/?page=Gespr%C3%A4che&callId=${target.id}`);
    const root = mount().container; await until(() => Boolean(root.querySelector(".gq-call-pills .gq-pill")) && Boolean(root.querySelector(".ka-changed")));
    const pill = clean(root.querySelector(".gq-call-pills .gq-pill")?.textContent);
    expect(pill).toBe(`${detail.decision === "freigegeben" ? "Freigegeben" : detail.decision === "pruefen" ? "Zur Prüfung" : "Zurückgewiesen"} · nach Prüffrage von Hand (Sophie Brandner)`);
    expect(clean(root.querySelector(".gq-decided-at")?.textContent)).toContain("· nach Prüffrage von Hand (Sophie Brandner)");
    expect(Array.from(root.querySelectorAll(".ka-changed")).map((node) => clean(node.textContent))).toContain("von Hand geändert · Sophie Brandner · KI: Nein");
  }, 60_000);

  it("Admin: dasselbe mit seinem Namen – und in der Liste „· Prüffrage von Hand“; ein Gespräch der KI bleibt „automatisch“", async () => {
    await call("auth.me"); const target = await callWithNo();
    await call("leadops.setCallQualificationAnswer", { callId: target.id, key: target.key, answer: "ja" });
    const detail = await call("leadops.getCall", { callId: target.id }); expect(detail.decidedByHand).toMatchObject({ name: "Tanesco Digital" });
    const rows = await call("leadops.listCalls", { limit: 1000 });
    expect(rows.find((row: Row) => row.id === target.id)?.handDecided).toBe(true);
    expect(rows.filter((row: Row) => row.id !== target.id && row.decidedBy === "automatisch").some((row: Row) => row.handDecided)).toBe(false); // nur dieses
    window.history.replaceState(null, "", "/?page=Gespr%C3%A4che");
    const root = mount().container; await until(() => Boolean(root.querySelector(`tr.gq-call`)));
    await until(() => Array.from(root.querySelectorAll("tr.gq-call .gq-pill")).some((node) => clean(node.textContent).includes("· Prüffrage von Hand")));
    expect(Array.from(root.querySelectorAll("tr.gq-call .gq-pill")).filter((node) => clean(node.textContent).includes("· Prüffrage von Hand")).length).toBe(1);
  }, 60_000);
});
