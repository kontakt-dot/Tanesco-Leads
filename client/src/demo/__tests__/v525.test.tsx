import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 525 – Wünsche vom 17.12.:
 *  • 15:30 (Bild Zentrale „108 fehlgeschlagen … 96 wieder fehlgeschlagen“): „die werden als fehlgeschlagen angezeigt, ich will dass man das erledigen kann“
 *  • 15:27 (Bild „1 Gespräch für Wattfox GmbH ging an Around Home GmbH“): „diese Anzeige kommt immer noch – wieso?“ → welches Gespräch es ist, zum Öffnen
 * Alle Namen und Werte erfunden.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const nextId = (name: string) => Math.max(0, ...table(name).map((row) => Number(row.id) || 0)) + 1;

/** Zwei Käufer mit je einer Kampagne; ein Lead liegt beim ersten; ein Gespräch jeder Kampagne hängt an ihm (so stand es bis v519). */
function scene() {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const calls = table("callRecords").filter((row) => row.transcript && row.status === "bewertet" && new Date(row.startedAt ?? row.createdAt).getTime() >= start.getTime());
  const lead = table("leads").find((row) => row.kind !== "vertrieb" && row.phone && row.status !== "deaktiviert");
  expect(calls.length).toBeGreaterThanOrEqual(2); expect(lead).toBeTruthy();
  const firstId = nextId("users"); table("users").push({ id: firstId, name: "Erika Erst", company: "Erster Käufer V520", email: "erst@kunde.example", role: "user", createdAt: new Date() });
  const secondId = firstId + 1; table("users").push({ id: secondId, name: "Willi Zweit", company: "Zweiter Käufer V520", email: "zweit@kunde.example", role: "user", createdAt: new Date() });
  const tenantId = lead!.tenantId;
  table("callQaCampaigns").push({ id: nextId("callQaCampaigns"), tenantId, name: "Erste V520", buyerUserId: firstId, createdAt: new Date() }, { id: nextId("callQaCampaigns") + 1, tenantId, name: "Zweite V520", buyerUserId: secondId, createdAt: new Date() });
  Object.assign(lead!, { status: "zugewiesen", assignedUserId: firstId });
  const deliveries = table("leadDeliveries"); for (let index = deliveries.length - 1; index >= 0; index -= 1) if (deliveries[index].leadId === lead!.id) deliveries.splice(index, 1); // nur die eine Lieferung an den ersten Käufer
  for (const call of table("callRecords")) if (call.leadId === lead!.id) call.leadId = null; // keine weiteren Gespräche an diesem Lead
  table("leadDeliveries").push({ id: nextId("leadDeliveries"), tenantId, leadId: lead!.id, buyerName: "Erster Käufer V520", unitPrice: 0, result: "angenommen", occurredAt: new Date(Date.now() - 3_600_000), chainId: null, stopId: null, orderId: null });
  const [firstCall, secondCall] = [...calls].sort((a, b) => a.id - b.id);
  Object.assign(firstCall, { campaign: "Erste V520", decision: "freigegeben", leadId: lead!.id, rawContactId: null, phone: lead!.phone });
  Object.assign(secondCall, { campaign: "Zweite V520", decision: "freigegeben", leadId: lead!.id, rawContactId: null, phone: lead!.phone });
  return { lead: lead!, firstCall, secondCall };
}

const todaysCalls = () => { const start = new Date(); start.setHours(0, 0, 0, 0); return table("callRecords").filter((row) => new Date(row.startedAt ?? row.createdAt).getTime() >= start.getTime()).sort((a, b) => b.id - a.id); };

describe("Version 525", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v525.1 Fehlgeschlagene: „Erledigt“ – sie zählen nicht mehr, in der Liste „Erledigt · …“; „zurücknehmen“ macht sie wieder offen", async () => {
    const [first, second, fresh] = todaysCalls(); expect(fresh).toBeTruthy();
    Object.assign(first, { status: "fehlgeschlagen", error: "Aufzeichnung konnte nicht geladen werden (HTTP 404).", decision: "offen", score: null, failedDoneAt: null });
    Object.assign(second, { status: "fehlgeschlagen", error: "Aufzeichnung konnte nicht geladen werden (HTTP 404).", decision: "offen", score: null, failedDoneAt: null });
    Object.assign(fresh, { status: "fehlgeschlagen", error: "Die Aufnahme ist unter dem Link noch nicht abrufbar: Die Seite enthält (noch) keine Audio-Datei. Neuer Versuch folgt automatisch (Versuch 1/8).", createdAt: new Date(), decision: "offen", score: null, failedDoneAt: null });
    const root = await open("page=Gespräche", 3000); await until(() => Boolean(root.querySelector(".gq-hub-button")));
    await click(root.querySelector(".gq-hub-button"), 900); await until(() => Boolean(root.querySelector(".gq-hub .gq-failed-kinds")));
    const failedBlock = () => root.querySelector(".gq-hub .gq-failed-line")!;
    expect(clean(failedBlock().querySelector("b")?.textContent)).toBe("3 Gespräche sind fehlgeschlagen");
    const doneButton = () => failedBlock().querySelector<HTMLButtonElement>(".gq-failed-done-button")!;
    expect(clean(doneButton().textContent)).toBe("Erledigt"); expect(doneButton().disabled).toBe(false);
    await click(doneButton(), 700);
    expect(clean(document.querySelector(".app-confirm")?.textContent)).toContain("Diese 2 fehlgeschlagenen Gespräche als erledigt markieren? Sie zählen dann nicht mehr unter „Fehlgeschlagene Gespräche“."); // v527: bis Version 526 „in der Zentrale“
    await click(document.querySelector(".app-confirm .app-confirm-ok"), 1500);
    await until(() => Boolean(root.querySelector(".gq-hub .gq-failed-done")));
    expect(clean(failedBlock().querySelector("b")?.textContent)).toBe("1 Gespräch ist fehlgeschlagen"); // das, was gerade von selbst neu versucht wird
    expect(clean(root.querySelector(".gq-hub .gq-failed-done")?.textContent)).toMatch(/^2 fehlgeschlagene Gespräche sind als erledigt markiert\. zurücknehmen(\s*Welche \(2\):.+)?$/); // v528: dahinter welche (v546: als Liste)
    expect(root.querySelector(".gq-hub .gq-failed-kinds")).toBeNull(); expect(doneButton().disabled).toBe(true);
    expect(table("callRecords").filter((row) => row.failedDoneAt).map((row) => row.id).sort()).toEqual([first.id, second.id].sort());
    // v577: Der Knopf filtert die Liste auf die offenen fehlgeschlagenen – die erledigten stehen nicht darin, nur das, was von selbst neu versucht wird
    await until(() => root.querySelectorAll("tr.gq-call").length === 1);
    expect(Array.from(root.querySelectorAll("tr.gq-call")).some((row) => (row.textContent ?? "").includes("Erledigt ·"))).toBe(false);
    // ohne den Filter (noch ein Klick) stehen sie in der Liste mit „Erledigt · …“
    await click(root.querySelector(".gq-hub-button"), 900); expect(root.querySelector(".gq-hub")).toBeNull();
    await until(() => Array.from(root.querySelectorAll("tr.gq-call")).some((row) => (row.textContent ?? "").includes("Erledigt · Aufzeichnung konnte nicht geladen werden")));
    expect(Array.from(root.querySelectorAll("tr.gq-call")).filter((row) => (row.textContent ?? "").includes("Erledigt · Aufzeichnung konnte nicht geladen werden")).length).toBe(2);
    await click(root.querySelector(".gq-hub-button"), 900); await until(() => Boolean(root.querySelector(".gq-hub .gq-failed-done .gq-outcome-undo")));
    await click(root.querySelector(".gq-hub .gq-failed-done .gq-outcome-undo"), 1200);
    await until(() => !root.querySelector(".gq-hub .gq-failed-done"));
    expect(clean(failedBlock().querySelector("b")?.textContent)).toBe("3 Gespräche sind fehlgeschlagen"); expect(table("callRecords").some((row) => row.failedDoneAt)).toBe(false);
  }, 60_000);

  it("v525.2 Falscher Käufer: „Welches:“ mit Tag und Uhrzeit – ein Klick öffnet das Gespräch", async () => {
    const { secondCall } = scene();
    const root = await open("page=Gespräche", 3000); await until(() => Boolean(root.querySelector(".gq-hub-button"))); await click(root.querySelector(".gq-hub-button"), 900);
    await until(() => Boolean(root.querySelector(".gq-outcome-calls")));
    const calls = root.querySelector(".gq-outcome-missing .gq-outcome-calls")!;
    const part = Object.fromEntries(new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(secondCall.startedAt ?? secondCall.createdAt)).map((item) => [item.type, item.value]));
    const moment = `${part.day}.${part.month}. ${part.hour}:${part.minute}`; // „17.12. 14:20“
    expect(clean(calls.textContent)).toBe(`Welches: ${moment}`);
    const link = calls.querySelector<HTMLButtonElement>(".gq-outcome-open")!; expect(link.getAttribute("title")).toBe("Gespräch öffnen – der Lead liegt bei Erster Käufer V520");
    await click(link, 1500); await until(() => Boolean(root.querySelector(".gq-detail")));
    expect(new URLSearchParams(window.location.search).get("callId")).toBe(String(secondCall.id));
  }, 60_000);
});
