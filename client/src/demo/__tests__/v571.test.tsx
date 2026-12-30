import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";

/**
 * Version 571 – Wünsche vom 28.12.: 16:54 „ich will die fehlgeschlagenen als Leads sehen und die Möglichkeit haben, diese als Liste runterzuladen“ – 16:59
 * „… bei API Controlling will ich generell jeden Lead auch als Liste runterladen können, Excel oder CSV“. Alle Namen und Nummern sind erfunden.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
async function click(node: Element | null | undefined, wait = 200) { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); }
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const textOf = (blob: Blob) => new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });
type Saved = { name: string; type: string; blob: Blob };
function catchDownloads(): Saved[] {
  const saved: Saved[] = []; const realCreate = document.createElement.bind(document);
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => { saved.push({ name: "", type: (blob as Blob).type, blob: blob as Blob }); return "blob:probe"; }); vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string, options?: ElementCreationOptions) => { const node = realCreate(tag, options); if (tag === "a") (node as HTMLAnchorElement).click = function clickLink(this: HTMLAnchorElement) { if (saved.length) saved[saved.length - 1].name = this.download; }; return node; }) as typeof document.createElement);
  return saved;
}
type Row = Record<string, any>;
/** zwei fehlgeschlagene Gespräche: eins mit Lead, eins ohne – mit Agent und Aufnahme, die nie in Liste oder Datei dürfen */
function addFailedCalls() {
  const tables = getStore().tables as unknown as Record<string, Row[]>; const tenantId = tables.tenants[0].id; const lead = tables.leads.find((row) => row.firstName && row.phone)!;
  const now = Date.now();
  insert(getStore(), "callRecords", { tenantId, provider: "ondialer", leadId: lead.id, phone: lead.phone, leadCategoryId: lead.categoryId, campaign: "V571 Kampagne", agentName: "V571 Agentin", recordingUrl: "https://example.org/aufnahme-v571.mp3", status: "fehlgeschlagen", error: "Aufnahme beim Dialer nicht abrufbar (404)", transcript: "Agent: Guten Tag aus dem Test", startedAt: new Date(now - 600_000), createdAt: new Date(now - 600_000), decision: "offen", consent: false, direction: "ausgehend" } as never);
  insert(getStore(), "callRecords", { tenantId, provider: "ondialer", leadId: null, phone: "+49 171 5710002", leadCategoryId: lead.categoryId, campaign: "V571 Kampagne", agentName: "V571 Agentin", status: "fehlgeschlagen", error: "KI nicht erreichbar", startedAt: new Date(now - 300_000), createdAt: new Date(now - 300_000), decision: "offen", consent: false, direction: "ausgehend" } as never);
  return lead;
}

describe("Version 571 – Listen unter API Controlling", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("„Nicht ausgeliefert“: „Liste herunterladen“ – Excel oder CSV, alle Einträge der Liste mit dem Grund; Agent, Aufnahme und Gespräch nie", async () => {
    const saved = catchDownloads();
    const root = await open("page=API-Fehler&reiter=nicht_ausgeliefert", 3200); await until(() => root.querySelectorAll(".ac-list > li").length > 0);
    const panel = root.querySelector('.af-panel[aria-label="Nicht ausgeliefert"]')!; const shown = root.querySelectorAll(".ac-list > li").length; expect(shown).toBeGreaterThan(0);
    const total = Number(clean(panel.querySelector(".af-head p")?.textContent).replace(/\./g, "").match(/^(\d+)/)?.[1] ?? shown);
    const button = panel.querySelector<HTMLButtonElement>(".af-head .ac-head-tools .af-download > button")!; expect(clean(button.textContent)).toBe("Liste herunterladen"); expect(button.disabled).toBe(false);
    await click(button, 300);
    expect(clean(panel.querySelector(".lt-export-menu p")?.textContent)).toBe(`${total === 1 ? "Der eine Eintrag der Liste" : `Alle ${total} Einträge der Liste`} – mit den Angaben des Kunden und dazu, warum er nicht rausgeht und was hilft. Agent, Aufnahme und Gespräch stehen nicht darin.`);
    expect(Array.from(panel.querySelectorAll(".lt-export-menu button b")).map((node) => node.textContent)).toEqual(["Excel", "CSV"]);
    await click(panel.querySelectorAll(".lt-export-menu button")[1], 1500); await until(() => saved.length > 0);
    expect(saved).toHaveLength(1); expect(saved[0].type).toContain("text/csv"); expect(saved[0].name).toMatch(/^Nicht ausgeliefert \d{4}-\d{2}-\d{2}\.csv$/);
    const lines = (await textOf(saved[0].blob)).replace(/^\uFEFF/, "").split("\r\n").filter(Boolean);
    expect(lines[0].startsWith("ID;Kategorie;Status;Vorname;Nachname;E-Mail;Telefon")).toBe(true); expect(lines[0].endsWith("Warum nicht raus;Grund;Was hilft;Freigegeben am")).toBe(true);
    expect(lines.length).toBe(total + 1);
    // ein Lead angehakt → nur dieser
    await click(root.querySelector(".ac-list > li input.ac-check"), 300); await click(button, 300);
    expect(clean(panel.querySelector(".lt-export-menu p")?.textContent)).toMatch(/^Der ausgewählte Lead – /);
  }, 60_000);

  it("„Fehlgeschlagene Gespräche“: „Als Leads“ zeigt Kunde, Telefon, Kategorie, Kampagne, Zeit und Grund – die Datei hat dieselben Gespräche, ohne Agent und Aufnahme", async () => {
    const saved = catchDownloads(); const lead = addFailedCalls();
    const root = await open("page=API-Fehler&reiter=gespraeche", 3200); await until(() => Boolean(root.querySelector(".ac-failed .ac-view")));
    const panel = root.querySelector<HTMLElement>(".ac-failed")!;
    await click(Array.from(panel.querySelectorAll<HTMLButtonElement>(".ac-view button")).find((node) => clean(node.textContent) === "Als Leads"), 300);
    await until(() => panel.querySelectorAll(".ac-leads-table tbody tr").length > 1);
    const rows = Array.from(panel.querySelectorAll<HTMLTableRowElement>(".ac-leads-table tbody tr")).filter((row) => clean(row.textContent).includes("V571 Kampagne"));
    expect(rows).toHaveLength(2);
    expect(Array.from(panel.querySelectorAll(".ac-leads-table thead th")).map((node) => clean(node.textContent))).toEqual(["Lead", "Telefon", "Kategorie", "Kampagne", "Gespräch", "Grund"]);
    const cells = (row: HTMLTableRowElement) => Array.from(row.cells).map((cell) => clean(cell.textContent));
    expect(cells(rows[0])[0]).toBe("noch kein Lead"); expect(cells(rows[0])[1]).toBe("+49 171 5710002"); // neueste zuerst
    expect(rows[1].querySelector<HTMLAnchorElement>("a.ac-name")!.getAttribute("href")).toBe(`/?page=Leads&lead=${encodeURIComponent(lead.publicId)}`);
    expect(rows[1].querySelector<HTMLAnchorElement>("a.ac-link")!.getAttribute("href")).toMatch(/^\/\?page=Gespr%C3%A4che&callId=\d+$/);
    expect(clean(panel.textContent)).not.toContain("V571 Agentin");
    // die Datei
    const button = panel.querySelector<HTMLButtonElement>(".af-head .ac-head-tools .af-download > button")!; expect(clean(button.textContent)).toBe("Liste herunterladen");
    await click(button, 300); await click(panel.querySelectorAll(".lt-export-menu button")[1], 1500); await until(() => saved.length > 0);
    expect(saved[0].name).toMatch(/^Fehlgeschlagene Gespräche \d{4}-\d{2}-\d{2}\.csv$/);
    const text = (await textOf(saved[0].blob)).replace(/^\uFEFF/, ""); const lines = text.split("\r\n").filter(Boolean);
    expect(lines[0].endsWith("Gespräch am;Kampagne;Grund")).toBe(true); expect(lines.filter((line) => line.includes("V571 Kampagne"))).toHaveLength(2);
    for (const secret of ["V571 Agentin", "aufnahme-v571", "Guten Tag"]) expect(text, secret).not.toContain(secret);
    expect(lines.some((line) => line.includes("ohne Lead") && line.includes("+49 171 5710002"))).toBe(true);
  }, 60_000);

  it("keine Überschneidung (Wünsche vom 28.12., 18:32/18:33): wer auf ein volles Kontingent wartet, steht unter Leads nur unter „Kontingent voll“ und unter API Controlling nicht bei „Nicht ausgeliefert“", async () => {
    const tables = getStore().tables as unknown as Record<string, Row[]>; const lead = tables.leads.find((row) => row.status === "genehmigt")!; expect(lead).toBeTruthy();
    const before = await callProcedure("leadops.listLeadsPaged", { page: 1, pageSize: 25 }) as Row; const beforeOverview = await callProcedure("leadops.leadsOverview", undefined) as Row;
    lead.metadata = { ...(lead.metadata ?? {}), quotaWait: { accountId: 1, buyerUserId: 1, categoryId: lead.categoryId, since: new Date().toISOString(), who: "Beispiel GmbH" } };
    const after = await callProcedure("leadops.listLeadsPaged", { page: 1, pageSize: 25 }) as Row;
    expect(after.counts.genehmigt).toBe(before.counts.genehmigt - 1); expect(after.counts.kontingent).toBe((before.counts.kontingent ?? 0) + 1); expect(after.counts.alle).toBe(before.counts.alle);
    const approved = await callProcedure("leadops.listLeadsPaged", { status: "genehmigt", page: 1, pageSize: -1 }) as Row; expect((approved.rows as Row[]).some((row) => row.id === lead.id)).toBe(false); expect(approved.total).toBe(after.counts.genehmigt);
    const waiting = await callProcedure("leadops.listLeadsPaged", { quotaWaitingOnly: true, page: 1, pageSize: -1 }) as Row; expect((waiting.rows as Row[]).some((row) => row.id === lead.id)).toBe(true);
    const overview = await callProcedure("leadops.leadsOverview", undefined) as Row; expect(overview.ready).toBe(Math.max(0, beforeOverview.ready - 1)); expect(overview.quotaWaiting).toBe((beforeOverview.quotaWaiting ?? 0) + 1);
    const notDelivered = await callProcedure("leadops.notDeliveredLeads", undefined) as Row; expect((notDelivered.rows as Row[]).some((row) => row.leadId === lead.id)).toBe(false); expect(notDelivered.quotaWaiting).toBe(1);
    // die Seite: über der Liste ein Satz mit dem Weg zu „Kontingent voll“; der Kasten zählt ohne ihn
    const root = await open("page=API-Fehler&reiter=nicht_ausgeliefert", 3200); await until(() => /auf ein volles Kontingent/.test(root.textContent ?? ""));
    const panel = root.querySelector('.af-panel[aria-label="Nicht ausgeliefert"]')!;
    expect(clean(panel.querySelector(".af-head p")?.textContent)).toMatch(/1 Lead wartet auf ein volles Kontingent – er steht nicht hier, sondern unter „Nachlieferung“\.$/); // v581
    const box = Array.from(root.querySelectorAll(".ac-areas .ac-area")).find((node) => clean(node.querySelector("span")?.textContent) === "Nicht ausgeliefert")!; expect(clean(box.querySelector(".ac-area-count")?.textContent)).toBe(String(overview.ready));
    await click(panel.querySelector(".af-head p .ac-link"), 600); expect(new URLSearchParams(window.location.search).get("reiter")).toBe("nachlieferung"); expect(new URLSearchParams(window.location.search).get("teil")).toBe("wartet"); // v581
  }, 60_000);

  it("„Kontingent voll“: der Knopf steht da – ohne wartende Leads gesperrt", async () => {
    const root = await open("page=API-Fehler&reiter=kontingent", 3200); await until(() => Boolean(root.querySelector('.af-panel[aria-label="Kontingent voll"] .af-download > button')));
    const button = root.querySelector<HTMLButtonElement>('.af-panel[aria-label="Kontingent voll"] .af-head .ac-head-tools .af-download > button')!;
    expect(clean(button.textContent)).toBe("Liste herunterladen");
    const waiting = root.querySelectorAll('.af-panel[aria-label="Kontingent voll"] .qf-group').length; expect(button.disabled).toBe(waiting === 0);
  }, 60_000);
});
