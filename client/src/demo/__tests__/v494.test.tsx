import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";

/**
 * Version 494 – Wünsche vom 11.12.:
 * - „Was heißt hier dieses ‚Hängend‘? … Wir müssen das auch fixen.“ → der Grund unter dem Status, ein Hinweis über dem Reiter „Hängend“,
 *   im Weg des Leads „Hängend“ statt „Abgelehnt“; unter dem Käufer „abgelehnt · Zeit“ statt einer Uhrzeit, die nach Auslieferung aussah.
 * - „Keine Verbindung zum Empfänger … alle 2–3 Stunden … bis zu 2 Tage“ und „gerade kein Platz“ außerhalb der Arbeitszeit → „neuer Versuch …“ unter dem Status;
 *   die Arbeitszeit des Kunden je Auslieferung. Alle Namen und Angaben sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const change = async (node: Element | null | undefined, value: string, wait = 300) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const BUYER = "Beispielkäufer GmbH";
/** Ein Verkaufs-Lead der Vorschau, der noch bei keinem Käufer ist – auf den gewünschten Stand gebracht. */
function leadWith(status: string, metadata: Row = {}): Row {
  const lead = table("leads").find((row) => row.kind !== "vertrieb" && row.status === "genehmigt" && !row.v494 && !table("leadDeliveries").some((delivery) => delivery.leadId === row.id) && !table("callRecords").some((call) => call.leadId === row.id))!; // Verkaufs-Leads der Vorschau haben keine Art („vertrieb“ sind die des Vertriebs)
  Object.assign(lead, { status, v494: true, metadata: { ...(lead.metadata ?? {}), ...metadata } });
  return lead;
}
const refusedAt = new Date(Date.now() - 2 * 3_600_000);
function refusal(lead: Row) { insert(getStore(), "leadDeliveries", { tenantId: lead.tenantId, leadId: lead.id, chainId: null, stopId: null, orderId: null, buyerName: BUYER, unitPrice: "30.00", result: "abgelehnt", skipReason: "Kontingent voll", occurredAt: refusedAt }); }
const rowOf = (root: ParentNode, lead: Row) => root.querySelector<HTMLElement>(`.lt-row[data-lead="${lead.publicId}"]`); // die Zeile trägt die Lead-ID (publicId)

describe("Version 494 – „Hängend“ mit Grund, neuer Versuch, Arbeitszeit des Kunden", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v494.1 Leads: unter „Hängend“ steht der Grund (lang beim Drüberfahren), über dem Reiter „Hängend“ steht, was das heißt; unter dem Käufer „abgelehnt · Zeit“", async () => {
    const stuck = leadWith("hängend"); refusal(stuck);
    insert(getStore(), "leadStatusEvents", { tenantId: stuck.tenantId, leadId: stuck.id, previousStatus: "genehmigt", nextStatus: "hängend", note: "Auslieferung B-1001 nach 3 Versuchen aufgegeben – bitte manuell prüfen.", actorUserId: null, occurredAt: new Date(Date.now() - 3_600_000) });
    const root = await open(`page=Leads&search=${stuck.publicId}`, 3200); await until(() => Boolean(rowOf(root, stuck)));
    const row = rowOf(root, stuck)!;
    const why = row.querySelector<HTMLElement>(".lt-status-two .lt-status-why")!;
    expect(clean(row.querySelector(".lt-pill-status")?.textContent)).toBe("Hängend"); expect(clean(why.textContent)).toBe("3× nicht angekommen");
    expect(why.title).toContain("3-mal an die Auslieferung geschickt"); expect(why.title).toContain("Selbst entscheiden");
    const missed = row.querySelector<HTMLElement>(".lt-two small.lt-missed.is-nein")!;
    expect(clean(missed.textContent)).toMatch(/^abgelehnt · \d\d\.\d\d\.\d\d \d\d:\d\d$/); expect(missed.title).toBe("Zuletzt an diesen Käufer gesendet – er hat den Lead nicht genommen.");
    expect(root.querySelector(".lt-hold-note")).toBeNull(); // erst im Reiter „Hängend“
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".lt-tabs button")).find((button) => button.firstChild?.textContent === "Hängend"), 1200);
    expect(clean(root.querySelector(".lt-hold-note")?.textContent)).toMatch(/^„Hängend“ heißt: Der Lead kommt allein nicht weiter – ein Mensch muss entscheiden\./);
    expect(rowOf(root, stuck)).toBeTruthy();
  }, 60_000);

  it("v494.2 Leads: „neuer Versuch …“ unter dem Status – nach „gerade kein Platz“ außerhalb der Arbeitszeit mit Tag und Uhrzeit, ohne Nein des Käufers alle 2½ Stunden", async () => {
    const orderId = Number(table("orders")[0].id);
    const full = leadWith("vorab_abgelehnt", { assignedOrderId: orderId, deliveryRetry: { kind: "platz", orderId, at: "2026-12-14T07:00:00.000Z", refusedAt: refusedAt.toISOString(), buyerName: BUYER, hours: "Mo–Fr 08:00–18:00", done: null } }); refusal(full);
    const shaky = leadWith("genehmigt", { assignedOrderId: orderId, techRetry: { orderId, since: refusedAt.toISOString() } }); refusal(shaky);
    let root = await open(`page=Leads&search=${full.publicId}`, 3200); await until(() => Boolean(rowOf(root, full)));
    const fullNote = rowOf(root, full)!.querySelector<HTMLElement>(".lt-status-why.is-retry")!;
    expect(clean(fullNote.textContent)).toBe("neuer Versuch Mo, 14.12., 08:00");
    expect(fullNote.title).toBe(`${BUYER} hatte gerade keinen Platz – außerhalb seiner Arbeitszeit (Mo–Fr 08:00–18:00). Die Software versucht es Mo, 14.12., 08:00 Uhr noch einmal, einmal.`);
    cleanup(); root = await open(`page=Leads&search=${shaky.publicId}`, 3200); await until(() => Boolean(rowOf(root, shaky)));
    const shakyNote = rowOf(root, shaky)!.querySelector<HTMLElement>(".lt-status-why.is-retry")!;
    expect(clean(shakyNote.textContent)).toBe("neuer Versuch alle 2½ Std."); expect(shakyNote.title).toContain("Die Software versucht es alle 2½ Stunden noch einmal, bis ");
    // ohne Plan steht unter dem Status nichts (v417: nur das Etikett)
    full.metadata = { ...full.metadata, deliveryRetry: { ...full.metadata.deliveryRetry, done: new Date().toISOString() } };
    cleanup(); root = await open(`page=Leads&search=${full.publicId}`, 3200); await until(() => Boolean(rowOf(root, full)));
    expect(rowOf(root, full)!.querySelector(".lt-status-why")).toBeNull(); expect(rowOf(root, full)!.querySelector(".lt-status-two")).toBeNull();
  }, 60_000);

  it("v494.3 Lead-Seite: im Weg des Leads „Hängend“ mit Grund statt „Abgelehnt“ – und „Nicht angekommen · neuer Versuch alle 2½ Std.“ ohne Nein", async () => {
    const stuck = leadWith("hängend"); refusal(stuck);
    insert(getStore(), "leadStatusEvents", { tenantId: stuck.tenantId, leadId: stuck.id, previousStatus: "genehmigt", nextStatus: "hängend", note: "Auslieferung B-1001: seit 2 Tagen nicht angekommen (19 Versuche) – bitte manuell prüfen.", actorUserId: null, occurredAt: new Date(Date.now() - 3_600_000) });
    const detail = await call("leadops.getLeadDetail", { publicId: stuck.publicId });
    expect(detail.hold).toMatchObject({ kind: "auslieferung", short: "2 Tage nicht angekommen" }); expect(detail.retry).toBeNull();
    let root = await open(`page=Leads&lead=${stuck.publicId}`, 3400); await until(() => root.querySelectorAll(".lp-step").length > 2);
    const step = () => Array.from(root.querySelectorAll<HTMLElement>(".lp-step")).find((node) => /Hängend|Abgelehnt|Nicht angekommen/.test(node.querySelector("b")?.textContent ?? ""))!;
    expect(clean(step().querySelector("b")?.textContent)).toBe("Hängend"); expect(step().className).toContain("is-warn");
    expect(clean(step().querySelector("small")?.textContent)).toBe(`2 Tage nicht angekommen · zuletzt ${BUYER} – bitte selbst entscheiden`);
    const orderId = Number(table("orders")[0].id);
    const shaky = leadWith("genehmigt", { assignedOrderId: orderId, techRetry: { orderId, since: refusedAt.toISOString() } }); refusal(shaky);
    cleanup(); root = await open(`page=Leads&lead=${shaky.publicId}`, 3400); await until(() => root.querySelectorAll(".lp-step").length > 2);
    expect(clean(step().querySelector("b")?.textContent)).toBe("Nicht angekommen"); expect(step().className).toContain("is-current");
    expect(clean(step().querySelector("small")?.textContent)).toBe(`${BUYER}: Kontingent voll · neuer Versuch alle 2½ Std.`);
  }, 60_000);

  it("v494.4 Auslieferung: „Arbeitszeit des Kunden“ – Tage und von–bis, ohne Angabe Mo–Fr 08:00–18:00; gespeichert in der Auslieferung, Unsinn wird abgelehnt", async () => {
    const order = table("orders")[0];
    const root = await open(`page=Bestellungen&orderId=${order.id}`, 3200); await until(() => Boolean(root.querySelector(".of-work")));
    const block = root.querySelector<HTMLElement>(".of-work")!;
    const day = (name: string) => Array.from(block.querySelectorAll<HTMLButtonElement>('[aria-label="Arbeitstage des Kunden"] button')).find((node) => clean(node.textContent) === name)!;
    expect(["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"].map((name) => day(name).getAttribute("aria-pressed"))).toEqual(["true", "true", "true", "true", "true", "false", "false"]);
    expect(block.querySelector<HTMLInputElement>('input[aria-label="Arbeitszeit von"]')!.value).toBe("08:00"); expect(block.querySelector<HTMLInputElement>('input[aria-label="Arbeitszeit bis"]')!.value).toBe("18:00");
    expect(clean(block.querySelector(".of-work-note")?.textContent)).toContain("am nächsten Arbeitstag zu Beginn der Arbeitszeit noch einmal – einmal");
    const summary = () => Array.from(root.querySelectorAll(".of-summary dl > div")).find((row) => row.querySelector("dt")?.textContent === "Arbeitszeit")?.querySelector("dd")?.textContent ?? "";
    expect(clean(summary())).toMatch(/^Mo–Fr 08:00–18:00/);
    // Samstag dazu, Freitag weg, 09:00 bis 17:00 – rechts in Worten, gespeichert in der Auslieferung
    await click(day("Samstag"), 200); await click(day("Freitag"), 200);
    await change(block.querySelector('input[aria-label="Arbeitszeit von"]'), "09:00"); await change(block.querySelector('input[aria-label="Arbeitszeit bis"]'), "17:00");
    expect(clean(summary())).toMatch(/^Mo, Di, Mi, Do, Sa 09:00–17:00/);
    const save = Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => /^(Speichern|Änderungen speichern|Auslieferung speichern)$/.test(clean(node.textContent)))!;
    await click(save, 1500);
    const config = table("orderOperationalConfigs").find((row) => Number(row.orderId) === Number(order.id))!;
    expect(config.advancedFilters).toMatchObject({ workDays: ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Samstag"], workFrom: "09:00", workTo: "17:00" });
    // Ende vor Beginn: wie am Server abgelehnt
    await expect(call("leadops.saveOrderWorkspace", { orderId: order.id, name: order.name, buyerName: order.buyerName, buyerUserId: null, categoryId: order.categoryId, categoryIds: [order.categoryId], quantity: null, unitPrice: 10, supplierId: null, supplierMode: "alle", supplierIds: [], compensateClaims: false, priority: 1, startsAt: null, endsAt: null, ongoing: true, deliveryDays: ["Montag"], deliveryArea: "landesweit", pauses: [], advancedFilters: { minAgeDays: null, maxLeadPrice: null, postcodes: null, workDays: ["Montag"], workFrom: "18:00", workTo: "08:00" } })).rejects.toThrow("Die Arbeitszeit des Kunden muss früher beginnen als enden");
  }, 60_000);
});
