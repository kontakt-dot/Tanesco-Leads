import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { AGENT_FORBIDDEN } from "../../../../shared/agent-role";
import { summaryLines } from "../../../../shared/call-summary";

/**
 * Version 549 – Wunsch vom 23.12., 11:00: „… bei Gespräche eine Zusammenfassung runterladen können, aber ohne, dass man irgendwas von der Aufnahme
 * merkt … bei Leads … und auch generell bei der Qualitätskontrolle … ohne dass es datenschutztechnisch kritisch wird.“ Alle Namen sind erfundene der Vorschau.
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
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const callOf = (external: string) => table("callRecords").find((row) => row.externalCallId === external)!;
const FORBIDDEN = /aufnahme|aufzeichn|transkript|abschrift|agent|mitarbeiter|callcenter|dialer|bewertung|punkte|\bki\b|opt-in|einwilligung|minute|@|https?:|\+49|0151/i;
/** Herunterladen abfangen: welche Datei, wie groß */
function catchDownloads() {
  const files: Array<{ name: string; size: number; type: string }> = []; let last: Blob | null = null;
  const create = vi.fn((blob: Blob) => { last = blob; return "blob:v549"; }); const revoke = vi.fn();
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create }); Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revoke });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { if (this.download) files.push({ name: this.download, size: last?.size ?? 0, type: last?.type ?? "" }); });
  return files;
}

describe("Version 549 – Zusammenfassung zum Herunterladen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Gespräch: Knopf unter der Zusammenfassung – lädt „Gesprächszusammenfassung Petra Sommer ….pdf“; drin steht, was besprochen wurde, ohne Aufnahme, Agent und Bewertung", async () => {
    await call("auth.me"); const target = callOf("OD-LEAD-2"); const files = catchDownloads();
    const data = await call("leadops.callSummaryDownload", { callId: target.id });
    expect(data).toMatchObject({ callId: target.id, topic: "Wärmepumpe", customer: { name: "Frau Petra Sommer", postcode: "07546", city: "Gera" }, source: "kurzfassung" });
    expect(data.details).toEqual(expect.arrayContaining([{ label: "Aktuelles Heizsystem", value: "Heizöl" }])); expect(data.summary).toContain("Wärmepumpe");
    const text = summaryLines(data).map((line) => `${line.label ?? ""} ${line.text}`).join("\n");
    expect(text).not.toMatch(FORBIDDEN); expect(text).not.toContain("Am Hang 3"); expect(text).not.toContain(target.agentName);
    window.history.replaceState(null, "", `/?page=Gespr%C3%A4che&callId=${target.id}`);
    const root = mount().container; await until(() => Boolean(root.querySelector(".gq-call-notes .csd-button")));
    const button = root.querySelector<HTMLButtonElement>(".gq-call-notes .csd-button")!;
    expect(clean(button.textContent)).toBe("Zusammenfassung herunterladen"); expect(button.title).toBe("Was besprochen wurde – als PDF. Ohne Aufnahme, Abschrift, Agent und Bewertung.");
    await act(async () => { fireEvent.click(button); }); await until(() => files.length > 0);
    expect(files).toHaveLength(1); expect(files[0].name).toMatch(/^Gesprächszusammenfassung Petra Sommer \d{4}-\d\d-\d\d\.pdf$/); expect(files[0].type).toBe("application/pdf"); expect(files[0].size).toBeGreaterThan(1500);
  }, 60_000);

  it("Lead-Seite: in der Karte „Gespräch“ neben „Gespräch öffnen“", async () => {
    await call("auth.me"); const target = callOf("OD-LEAD-2"); const lead = table("leads").find((row) => row.id === target.leadId)!; const files = catchDownloads();
    window.history.replaceState(null, "", `/?page=Leads&lead=${encodeURIComponent(lead.publicId)}`);
    const root = mount().container; await until(() => Boolean(root.querySelector(".lead-call-card .csd-button")));
    const head = root.querySelector(".lead-call-card header")!; expect(Array.from(head.querySelectorAll("button, a")).map((node) => clean(node.textContent))).toEqual(["Zusammenfassung herunterladen", "Gespräch öffnen"]);
    await act(async () => { fireEvent.click(head.querySelector(".csd-button")!); }); await until(() => files.length > 0);
    expect(files[0]?.name).toMatch(/^Gesprächszusammenfassung Petra Sommer /);
  }, 60_000);

  it("Qualitätskontrolle darf es – mit verborgenen Kontaktdaten nur mit Namen; Agenten nicht; ein Gespräch ohne Auswertung gibt einen Hinweis", async () => {
    await call("auth.me"); const target = callOf("OD-LEAD-2");
    const quality = await call("leadops.createMember", { firstName: "Nora", lastName: "Prüfstelle", email: "nora.pruefstelle@tanesco-demo.de", password: "Pruefen-2026!x", kind: "qualitaet", status: "aktiv", hideContacts: true });
    await call("auth.impersonate", { membershipId: quality.membershipId });
    const hidden = await call("leadops.callSummaryDownload", { callId: target.id });
    expect(hidden.customer.name).toBe("Frau Petra Sommer"); expect(summaryLines(hidden).find((line) => line.kind === "customer")?.text).toBe("Kunde: Frau Petra Sommer");
    expect(JSON.stringify(summaryLines(hidden))).not.toMatch(/07546|Gera\b/);
    await call("auth.stopImpersonation").catch(() => call("auth.impersonate", { membershipId: null }).catch(() => undefined));
    resetStore(); await call("auth.me");
    const agentName = String(callOf("OD-LEAD-2").agentName);
    const agent = await call("leadops.createMember", { firstName: "Ada", lastName: "Agentin", email: "ada.agentin@tanesco-demo.de", password: "Agentin-2026!x", kind: "agent", agentName, status: "aktiv" });
    await call("auth.impersonate", { membershipId: agent.membershipId });
    await expect(call("leadops.callSummaryDownload", { callId: callOf("OD-LEAD-2").id })).rejects.toThrow(AGENT_FORBIDDEN);
    resetStore(); await call("auth.me");
    const open = table("callRecords").find((row) => !row.transcript && !row.summary)!; expect(open).toBeTruthy();
    await expect(call("leadops.callSummaryDownload", { callId: open.id })).rejects.toThrow("Zu diesem Gespräch gibt es noch keine Zusammenfassung");
  }, 60_000);
});
