import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 573 – Auswertung der KI-Abweichungen vom 28.12., E3 (Entscheidung des Nutzers: „passt alles“): Wer gegen die KI entscheidet, sagt mit EINEM Klick,
 * ob ihr Grund stimmt – kein Tippen. Bis Version 572 war das nur Pflicht, wenn laut KI HausKompass oder der Aroundhome-Satz fehlte. Alle Namen sind erfundene der Vorschau.
 */
let queryClient: QueryClient;
function renderApp() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const config = () => table("callQaConfigs")[0];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
const feedback = (callId: number) => table("callAiFeedback").filter((row) => row.callId === callId);
const release = (root: ParentNode) => root.querySelector<HTMLButtonElement>(".gq-choices .gq-choice.is-gruen")!;
const TIMEFRAME = "Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?";

/** Ein Gespräch, das die KI „Zur Prüfung“ gegeben hat – Grund: Zeitrahmen unklar (keine fehlende Pflicht wie HausKompass oder der Aroundhome-Satz). */
function unsureCall() {
  const target = table("callRecords").find((row) => row.status === "bewertet" && row.decidedBy === "automatisch" && row.decision === "pruefen" && !["test", "datei", "link"].includes(row.provider) && row.transcript)!;
  Object.assign(target, { aiDecision: "pruefen", aiFirstDecision: "pruefen", nextStep: `„${TIMEFRAME}“ ist unklar – bitte reinhören`, recordingUrl: null });
  return target;
}

describe("Version 573 – gegen die KI: ein Klick, ob ihr Grund stimmt", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Freigeben gegen „Zur Prüfung“: erst der Kasten mit dem Grund der KI – bestätigen geht erst nach dem Klick, Tippen ist freiwillig", async () => {
    config().trainingMode = false;
    const target = unsureCall();
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-decide")));
    await click(release(root), 500);
    const box = root.querySelector(".ka-box")!; expect(box).toBeTruthy(); // bis Version 572 wurde hier sofort freigegeben
    expect(clean(box.querySelector(".ka-check-reason")?.textContent)).toBe(`Grund der KI„${TIMEFRAME}“ – laut KI: unklar`);
    const submit = () => buttonWith(box, "Mit Notiz bestätigen")!;
    expect(submit().disabled).toBe(true);
    expect(clean(box.querySelector(".ka-box-actions small")?.textContent)).toContain("Noch offen: sagen, ob der Grund der KI stimmt.");
    expect(table("callRecords").find((row) => row.id === target.id)!.decision).toBe("pruefen"); // noch nichts entschieden
    await click(buttonWith(box, "Stimmt nicht – war im Gespräch"), 200);
    expect(submit().disabled).toBe(false); // ohne Notiz – ein Klick reicht
    await click(submit(), 1200);
    expect(feedback(target.id)).toMatchObject([{ kind: "entscheidung", aiValue: "pruefen", humanValue: "freigegeben", aiCheck: "stimmt_nicht" }]);
    expect(table("callRecords").find((row) => row.id === target.id)!.decision).toBe("freigegeben");
  }, 60_000);

  it("einig mit der KI: kein Kasten – es wird gleich entschieden", async () => {
    config().trainingMode = false;
    const target = unsureCall();
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-decide")));
    const check = Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-choices .gq-choice")).find((node) => /Zur Prüfung/.test(clean(node.textContent)));
    await click(check, 1200);
    expect(root.querySelector(".ka-box")).toBeNull();
    expect(feedback(target.id)).toHaveLength(0);
  }, 60_000);
});

describe("Version 573 – Dashboard (Bild 19:33) und „Kontingent voll“ mit Datum (Bild 19:34)", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* egal */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Dashboard: keine Zeile „… beim Käufer angekommen“ für alle – Dubletten je Käufer, ein Klick zeigt genau seine; erst Kunde, dann Umsatz", async () => {
    const root = await open("page=Dashboard&period=all", 2600); await until(() => Boolean(root.querySelector(".db-rail .db-cust-row .db-whom-arrived")));
    expect(root.querySelector(".db-split .db-arrival")).toBeNull();
    const row = Array.from(root.querySelectorAll<HTMLElement>(".db-rail .db-cust-row")).find((item) => item.querySelector(".db-whom-dup"));
    if (row) {
      const name = clean(row.querySelector(".db-cust-name")?.textContent); const dup = row.querySelector<HTMLButtonElement>(".db-whom-dup")!;
      expect(clean(dup.textContent)).toMatch(/^[\d.]+ (Dublette|Dubletten)$/); expect(dup.title).toBe(`Welche Leads kannte ${name} schon?`);
      await click(dup, 900); await until(() => Boolean(document.querySelector(".db-pick-dialog")));
      expect(clean(document.querySelector(".db-pick-dialog")?.textContent)).toContain("Dublette");
    }
    // Reihenfolge in der Zeile: Name, dann Umsatz
    // v581: Name oben, darunter Leads und Umsatz in einer Zeile (.db-cust-figs) – der Umsatz steht weiter nach dem Namen
    const first = root.querySelector<HTMLElement>(".db-rail .db-cust-row")!; const children = Array.from(first.children).map((node) => node.className);
    expect(children.indexOf("db-cust-name")).toBeLessThan(children.indexOf("db-cust-figs")); expect(first.querySelector(".db-cust-figs .db-cust-money")).toBeTruthy();
  }, 60_000);

  it("Leads → „Kontingent voll“: unter dem Status steht, an wen und wann der Lead rausgeht", async () => {
    const lead = table("leads").find((row) => row.status === "genehmigt")!; expect(lead).toBeTruthy();
    lead.metadata = { ...(lead.metadata ?? {}), quotaWait: { accountId: 1, buyerUserId: 1, categoryId: lead.categoryId, since: new Date().toISOString(), who: "Beispiel Wärme GmbH" } };
    const overview = await callProcedure("leadops.quotaFullOverview", undefined) as { groups: Array<{ who: string; leads: Array<{ publicId: string; when: string }> }> };
    const planned = overview.groups.flatMap((group) => group.leads.map((item) => ({ ...item, who: group.who }))).find((item) => item.publicId === lead.publicId);
    window.history.replaceState(null, "", "/?page=Leads"); const view = renderApp(); await settle(1500);
    const tab = Array.from(view.container.querySelectorAll<HTMLButtonElement>("button")).find((node) => /^Kontingent voll/.test(clean(node.textContent)));
    await click(tab, 1200); await until(() => Boolean(view.container.querySelector(".lt-status-why.is-quota")));
    const note = view.container.querySelector<HTMLElement>(".lt-status-why.is-quota")!; expect(note).toBeTruthy();
    if (planned && !/Nachliefern ist in der Auslieferung aus/.test(planned.when)) expect(clean(note.textContent)).toBe(`Geht raus: ${planned.when} – an ${planned.who}`);
    else expect(clean(note.textContent)).toMatch(/^(Geht nicht von selbst raus – Nachliefern ist aus|Wartet auf das Kontingent von Beispiel Wärme GmbH)$/);
    expect(note.title).toContain("Steuern unter API Controlling → „Nachlieferung“"); // v581
  }, 60_000);

  it("Leads → „Kontingent voll“ ohne wartende Leads: die Liste ist leer (wie am Server) – nicht alle Leads", async () => {
    for (const row of table("leads")) if (row.metadata?.quotaWait) row.metadata = { ...row.metadata, quotaWait: undefined };
    const only = await callProcedure("leadops.listLeadsPaged", { quotaWaitingOnly: true, page: 1, pageSize: 25 }) as { rows: unknown[]; total: number; counts: Record<string, number> };
    expect(only.rows).toEqual([]); expect(only.total).toBe(0); expect(only.counts.kontingent).toBe(0);
    const all = await callProcedure("leadops.listLeadsPaged", { page: 1, pageSize: 25 }) as { rows: unknown[] }; expect(all.rows.length).toBeGreaterThan(0);
  }, 30_000);
});
