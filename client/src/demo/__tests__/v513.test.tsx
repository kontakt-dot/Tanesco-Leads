import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 513 – KI-Gespräche nach der Auswertung der KI-Abweichungen vom 14.12. (Go des Nutzers um 21:16).
 * Hier in der Vorschau: im Kasten der Grund der KI mit „Stimmt nicht – war im Gespräch“ und „Stimmt – trotzdem freigeben“; gegen die Regel freigeben
 * nur mit kurzem Grund (Entscheidung B); Kachel „Gegen die Regel freigegeben“ und die Markierung in der Liste. Alle Namen sind erfundene der Vorschau.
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
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const config = () => table("callQaConfigs")[0];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
const write = async (field: HTMLTextAreaElement | HTMLInputElement | null, value: string) => { expect(field).toBeTruthy(); await act(async () => { fireEvent.change(field!, { target: { value } }); }); await settle(150); };
const autoCall = (decision: string, skip: number[] = []) => table("callRecords").find((row) => row.status === "bewertet" && row.decidedBy === "automatisch" && row.decision === decision && !skip.includes(row.id) && !["test", "datei", "link"].includes(row.provider) && row.transcript)!;
const feedback = (callId: number) => table("callAiFeedback").filter((row) => row.callId === callId);
const release = (root: ParentNode) => root.querySelector<HTMLButtonElement>(".gq-choices .gq-choice.is-gruen")!;
const PHONE = "Hat der Mitarbeiter gesagt, dass sich Aroundhome telefonisch meldet – und ist der Kunde einverstanden?";

/** Ein Gespräch der Kampagne „PV Q4“, bei dem laut KI der Aroundhome-Satz fehlt (Pflicht) → zurückgewiesen (`from`: welches Gespräch der Vorschau dafür genommen wird) */
function phoneMissingCall(skip: number[] = [], from = "zurueckgewiesen") {
  const campaign = table("callQaCampaigns").find((row) => row.name === "PV Q4")!;
  if (!campaign.questions.some((question: Row) => question.key === "anruf_aroundhome")) campaign.questions = [...campaign.questions, { key: "anruf_aroundhome", label: PHONE, rule: "required" }];
  const target = autoCall(from, skip);
  Object.assign(target, { campaign: "PV Q4", decision: "zurueckgewiesen", aiDecision: "zurueckgewiesen", aiFirstDecision: "zurueckgewiesen", nextStep: `Pflichtfrage „${PHONE}“ = Nein · Lead nicht weitergeben`, qualificationAnswers: { ...(target.qualificationAnswers ?? {}), anruf_aroundhome: { answer: "nein", note: "Ein Anruf von Aroundhome wird nicht angekündigt." } } });
  return target;
}

describe("Version 513 – Stimmt der Grund der KI? Gegen die Regel freigeben", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Kasten: der Grund der KI mit zwei Knöpfen – gegen die Regel freigeben erst nach der Wahl und mit kurzem Grund", async () => {
    config().trainingMode = false;
    const target = phoneMissingCall();
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-decide")));
    await click(release(root), 500);
    const box = root.querySelector(".ka-box")!; expect(box).toBeTruthy();
    expect(clean(box.querySelector(".ka-check-reason")?.textContent)).toBe(`Grund der KI„${PHONE}“ – laut KI: Nein`);
    expect(Array.from(box.querySelectorAll(".ka-check-btn")).map((node) => clean(node.textContent))).toEqual(["Stimmt nicht – war im Gespräch", "Stimmt – trotzdem freigeben"]);
    const submit = buttonWith(box, "Mit Notiz bestätigen")!; expect(submit.disabled).toBe(true);
    expect(clean(box.querySelector(".ka-box-actions small")?.textContent)).toContain("Noch offen: sagen, ob der Grund der KI stimmt.");
    await click(buttonWith(box, "Stimmt – trotzdem freigeben"), 200);
    expect(box.querySelector(".ka-check-btn.is-right")?.getAttribute("aria-pressed")).toBe("true");
    expect(clean(box.querySelector(".ka-check-hint.is-rule")?.textContent)).toBe("Gegen die Regel freigegeben – schreib bitte kurz, warum. Unter „KI-Abweichungen“ wird das extra gezählt.");
    expect(buttonWith(box, "Mit Notiz bestätigen")!.disabled).toBe(true);
    expect(clean(box.querySelector(".ka-box-actions small")?.textContent)).toContain("Noch offen: kurz schreiben, warum.");
    expect(table("callRecords").find((row) => row.id === target.id)!.decision).toBe("zurueckgewiesen"); // noch nichts gespeichert
    await write(box.querySelector("textarea"), "Der Kunde kennt Aroundhome schon.");
    expect(buttonWith(box, "Mit Notiz bestätigen")!.disabled).toBe(false);
    await click(buttonWith(box, "Mit Notiz bestätigen"), 1200);
    expect(feedback(target.id)).toMatchObject([{ kind: "entscheidung", aiValue: "zurueckgewiesen", humanValue: "freigegeben", aiCheck: "stimmt", note: "Der Kunde kennt Aroundhome schon." }]);
    expect(table("callRecords").find((row) => row.id === target.id)!.decision).toBe("freigegeben");
  }, 60_000);

  it("„Stimmt nicht – war im Gespräch“: die KI hat sich geirrt – ohne Einarbeitung ohne Pflicht-Notiz", async () => {
    config().trainingMode = false;
    const target = phoneMissingCall();
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-decide")));
    await click(release(root), 500);
    const box = root.querySelector(".ka-box")!;
    await click(buttonWith(box, "Stimmt nicht – war im Gespräch"), 200);
    expect(clean(box.querySelector(".ka-check-hint")?.textContent)).toBe("Dann hat sich die KI geirrt – genau das hilft, sie zu verbessern. Korrigier bitte auch die Prüffrage.");
    expect(buttonWith(box, "Mit Notiz bestätigen")!.disabled).toBe(false);
    await click(buttonWith(box, "Mit Notiz bestätigen"), 1200);
    expect(feedback(target.id)).toMatchObject([{ kind: "entscheidung", humanValue: "freigegeben", aiCheck: "stimmt_nicht" }]);
  }, 60_000);

  it("Freigabe planen: dieselbe Frage nach dem Grund der KI – gegen die Regel nur mit kurzem Grund", async () => {
    config().trainingMode = false;
    const target = phoneMissingCall();
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-plan-open")));
    await click(root.querySelector(".gq-plan-open"), 400);
    const form = root.querySelector(".gq-plan-form")!; expect(form).toBeTruthy();
    expect(clean(form.querySelector(".ka-check-reason")?.textContent)).toBe(`Grund der KI„${PHONE}“ – laut KI: Nein`);
    const planButton = () => buttonWith(form, "Freigabe planen")!;
    expect(planButton().disabled).toBe(true); expect(clean(form.querySelector(".ka-plan-missing")?.textContent)).toBe("Noch offen: sagen, ob der Grund der KI stimmt.");
    await click(buttonWith(form, "Stimmt – trotzdem freigeben"), 200);
    expect(planButton().disabled).toBe(true); expect(clean(form.querySelector(".ka-plan-missing")?.textContent)).toBe("Noch offen: kurz schreiben, warum.");
    await write(form.querySelector("textarea"), "Der Kunde kennt Aroundhome schon.");
    expect(form.querySelector(".ka-plan-missing")).toBeNull(); expect(planButton().disabled).toBe(false);
    await click(planButton(), 1200);
    expect(table("callRecords").find((row) => row.id === target.id)!.plannedReleaseAt).toBeTruthy();
    expect(feedback(target.id)).toMatchObject([{ kind: "entscheidung", humanValue: "freigegeben", aiCheck: "stimmt", note: "Der Kunde kennt Aroundhome schon." }]);
  }, 60_000);

  it("wie am Server: „Stimmt“ ohne Grund wird abgelehnt – beim Freigeben und beim Planen", async () => {
    config().trainingMode = false;
    const target = phoneMissingCall();
    await expect(call("leadops.reviewCall", { callId: target.id, decision: "freigegeben", disagreement: { reason: "telefonisch", note: "", aiCheck: "stimmt" } })).rejects.toThrow("bitte schreib kurz dazu, warum");
    const at = new Date(Math.ceil((Date.now() + 2 * 3_600_000) / 60_000) * 60_000).toISOString();
    await expect(call("leadops.planCallRelease", { callId: target.id, at, disagreement: { reason: "telefonisch", note: "", aiCheck: "stimmt" } })).rejects.toThrow("bitte schreib kurz dazu, warum");
    expect(feedback(target.id)).toHaveLength(0);
    await call("leadops.reviewCall", { callId: target.id, decision: "freigegeben", disagreement: { reason: "telefonisch", note: "Der Kunde kennt Aroundhome schon.", aiCheck: "stimmt" } });
    expect(feedback(target.id)).toMatchObject([{ aiCheck: "stimmt", reason: "telefonisch" }]);
    const detail = await call("leadops.getCall", { callId: target.id });
    expect(detail.aiFeedback).toMatchObject([{ kind: "entscheidung", aiCheck: "stimmt" }]);
  }, 30_000);

  it("Übersicht: Kachel „Gegen die Regel freigegeben“ mit „stimmt nicht“ und „stimmt“, in der Liste die Markierung", async () => {
    config().trainingMode = false;
    const first = phoneMissingCall(); const second = phoneMissingCall([first.id], "pruefen");
    await call("leadops.reviewCall", { callId: first.id, decision: "freigegeben", disagreement: { reason: "telefonisch", note: "Der Kunde kennt Aroundhome schon.", aiCheck: "stimmt" } });
    await call("leadops.reviewCall", { callId: second.id, decision: "freigegeben", disagreement: { reason: "telefonisch", note: "", aiCheck: "stimmt_nicht" } });
    const root = await open("page=Gespräche&view=Einstellungen&bereich=KI-Abweichungen", 3000); await until(() => Boolean(root.querySelector(".ka-page .ka-table")));
    const page = root.querySelector(".ka-page")!;
    expect(page.querySelectorAll(".ka-stats > div")).toHaveLength(7);
    expect(clean(page.querySelector(".ka-stats > div.ka-rule")?.textContent)).toBe("Gegen die Regel freigegeben1Grund der KI stimmt nicht (KI geirrt): 1 · stimmt, trotzdem anders entschieden: 1");
    expect(Array.from(page.querySelectorAll(".ka-table .ka-check-tag")).map((node) => clean(node.textContent)).sort()).toEqual(["Gegen die Regel freigegeben", "Stimmt nicht – war im Gespräch"]);
    expect(page.querySelector(".ka-table .ka-check-tag.is-rule")).toBeTruthy();
  }, 60_000);
});
