import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 414 – Wünsche vom 01.12.: Jede Aktion in der Leads-Liste tut, was sie sagt, und der Status stimmt danach (Käufer zuordnen →
 * „Zugewiesen“, Lieferkette zuordnen liefert gleich aus, Automatisierung zuordnen lässt die Regel laufen, Lead duplizieren macht eine saubere
 * Kopie). Eine Dubletten-Meldung des Käufers ist kein Fehler – sie steht nicht unter „API-Fehler“. Alle Namen sind erfundene der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (node: Element | null | undefined, value: string, wait = 300) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const until = async (check: () => boolean, max = 15_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const leadById = (id: number) => table("leads").find((row) => row.id === id)!;
const notesOf = (id: number) => table("leadStatusEvents").filter((row) => row.leadId === id).map((row) => String(row.note ?? ""));
const KNOWN = '{"status":"error","error":"4032: Sorry, we already know this lead"}';

describe("Version 414 – Aktionen der Leads-Liste und Dubletten", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("„Käufer zuordnen“ in der Liste: danach steht der Lead auf „Ausgeliefert“ (bis v417 „Zugewiesen“) – die Meldung sagt es", async () => {
    window.history.replaceState(null, "", "/?page=Leads"); const root = mount().container; await until(() => root.querySelectorAll(".lt-row[data-lead]").length > 0);
    const buyer = table("memberships").find((row) => row.partnerType === "käufer" && row.status === "aktiv")!; expect(buyer).toBeTruthy();
    const row = Array.from(root.querySelectorAll<HTMLElement>(".lt-row[data-lead]")).find((item) => { const lead = table("leads").find((candidate) => candidate.publicId === item.dataset.lead); return lead?.status === "genehmigt"; })!; expect(row).toBeTruthy();
    const lead = table("leads").find((candidate) => candidate.publicId === row.dataset.lead)!;
    await click(row.querySelector(".lt-select input"), 200);
    const bar = root.querySelector<HTMLElement>(".lt-bulk")!; await type(bar.querySelector('select[aria-label="Lead-Aktion auswählen"]'), "buyer", 500);
    await until(() => Boolean(bar.querySelector<HTMLSelectElement>('select[aria-label="Käufer auswählen"]')?.querySelector(`option[value="${buyer.userId}"]`)));
    await type(bar.querySelector('select[aria-label="Käufer auswählen"]'), String(buyer.userId), 300);
    await click(Array.from(bar.querySelectorAll("button")).find((button) => button.textContent === "Ausführen"), 1200);
    expect(leadById(lead.id)).toMatchObject({ status: "zugewiesen", assignedUserId: buyer.userId });
    await until(() => clean(document.body.textContent).includes("1 Lead zugeordnet – er steht jetzt auf „Ausgeliefert“."));
    expect(clean(document.body.textContent)).toContain("1 Lead zugeordnet – er steht jetzt auf „Ausgeliefert“.");
    await until(() => clean(root.querySelector<HTMLElement>(`.lt-row[data-lead="${lead.publicId}"]`)?.textContent).includes("Ausgeliefert"));
    expect(clean(root.querySelector<HTMLElement>(`.lt-row[data-lead="${lead.publicId}"]`)!.textContent)).toContain("Ausgeliefert"); // die Liste ist gleich neu
    expect(notesOf(lead.id).some((note) => note.startsWith("Käufer zugeordnet: ") && note.endsWith("– Lead jetzt „Ausgeliefert“"))).toBe(true);
  }, 60_000);

  it("Käufer und Teammitglied, Lieferkette, Automatisierung und Duplizieren tun, was sie sagen", async () => {
    const free = () => table("leads").filter((row) => row.status === "genehmigt" && row.kind !== "vertrieb" && !table("leadDeliveries").some((delivery) => delivery.leadId === row.id));
    // Teammitglied: Status bleibt
    const intern = table("memberships").find((row) => row.partnerType === "intern" && row.status === "aktiv")!;
    const one = free()[0]; expect(await call("leadops.assignLeadsToMember", { publicIds: [one.publicId], userId: intern.userId })).toEqual({ updated: 1, assigned: 0 });
    expect(leadById(one.id).status).toBe("genehmigt");
    // Lieferkette zuordnen (die Schnittstelle – seit v418 nicht mehr in der Liste, „wir arbeiten nur mit Bestellungen“) → gleich über diese Kette ausliefern.
    // Passt der Lead nicht zur Kette (z. B. anderer Lieferant), bleibt er „Freigegeben“ und der Grund steht im Lead-Log; passt er, steht er auf „Ausgeliefert“.
    let hit: { lead: Row; chain: Row } | null = null; let refused = 0;
    for (const chain of table("deliveryChains").filter((row) => row.status === "aktiv")) {
      for (const lead of free().filter((row) => row.categoryId === chain.categoryId).slice(0, 4)) {
        const result = await call("leadops.assignLeadsToDeliveryChain", { publicIds: [lead.publicId], chainId: chain.id });
        expect(result.updated).toBe(1); expect(result.delivered + result.open).toBe(1);
        if (result.delivered) { hit = { lead, chain }; break; }
        refused += 1; expect(leadById(lead.id).status).toBe("genehmigt");
        expect(notesOf(lead.id).some((note) => /^Auslieferung (nicht möglich|ohne Abnehmer)/.test(note))).toBe(true); // es wurde versucht – der Grund steht da
      }
      if (hit) break;
    }
    expect(hit).toBeTruthy();
    expect(leadById(hit!.lead.id).status).toBe("zugewiesen");
    expect(table("leadDeliveries").some((delivery) => delivery.leadId === hit!.lead.id && ["angenommen", "angeboten"].includes(delivery.result))).toBe(true);
    expect(notesOf(hit!.lead.id)).toContain(`Lieferkette zugeordnet: ${hit!.chain.name}`); void refused;
    // Automatisierung zuordnen → die Regel läuft gleich – nur für Leads ihrer Kategorie
    const neu = table("leads").find((row) => row.status === "neu" && row.kind !== "vertrieb")!; expect(neu).toBeTruthy();
    const otherCategory = table("leads").find((row) => row.status === "neu" && row.kind !== "vertrieb" && row.categoryId !== neu.categoryId);
    await call("leadops.createAutomationRule", { name: "Freigeben v414", triggerType: "lead_erstellt", sourceCategoryId: neu.categoryId, targetCategoryId: neu.categoryId, actionType: "lead_freigeben", status: "aktiv", conditions: [] });
    const rule = table("automationRules").find((row) => row.name === "Freigeben v414")!;
    const ran = await call("leadops.assignLeadsToAutomation", { publicIds: [neu.publicId, ...(otherCategory ? [otherCategory.publicId] : [])], ruleId: rule.id });
    expect(ran).toMatchObject({ executed: 1, skipped: otherCategory ? 1 : 0 });
    expect(leadById(neu.id).status).toBe("genehmigt"); if (otherCategory) expect(leadById(otherCategory.id).status).toBe("neu");
    // Lead duplizieren → saubere Kopie: ohne Käufer, Bestellung und Nummer des Käufers
    const source = free()[0]; Object.assign(source, { assignedUserId: intern.userId, metadata: { ...(source.metadata ?? {}), assignedOrderId: 1, partnerReference: "70001", partnerDuplicate: { buyerName: "Nordlicht Energie" } } });
    await call("leadops.duplicateLeads", { publicIds: [source.publicId] });
    const copy = table("leads").find((row) => row.metadata?.duplicatedFrom === source.publicId)!; expect(copy).toBeTruthy();
    expect(copy).toMatchObject({ status: "neu", assignedUserId: null });
    expect(copy.metadata).not.toHaveProperty("assignedOrderId"); expect(copy.metadata).not.toHaveProperty("partnerReference"); expect(copy.metadata).not.toHaveProperty("partnerDuplicate");
  }, 60_000);

  it("„API-Fehler“: die Dubletten-Meldung eines Käufers („already know“) steht dort nicht – ein echter Fehler schon", async () => {
    const [known, broken] = table("leads").filter((row) => row.status === "genehmigt" && row.kind !== "vertrieb").slice(0, 2);
    const endpoint = table("deliveryEndpoints")[0];
    const event = (leadId: number, body: string) => ({ tenantId: known.tenantId, endpointId: endpoint?.id ?? null, integrationId: null, leadId, categoryId: known.categoryId, eventType: "abgelehnt", externalReference: null, responseStatus: 400, responseBody: body, occurredAt: new Date() });
    const events = table("integrationEvents"); const nextId = () => Math.max(0, ...events.map((row) => Number(row.id) || 0)) + 1;
    events.push({ id: nextId(), ...event(known.id, KNOWN) }); events.push({ id: nextId(), ...event(broken.id, '{"status":"error","error":"4013: Invalid option \\u0022Ja, im Haus\\u0022 for field hz_gasanschluss"}') });
    const overview = await call("leadops.apiErrorOverview", { days: 30 });
    expect(overview.problems.some((problem: Row) => problem.leadId === known.id)).toBe(false);
    const problem = overview.problems.find((item: Row) => item.leadId === broken.id); expect(problem).toBeTruthy();
    expect(problem.title).toBe("Der Empfänger kennt den Wert „Ja, im Haus“ für „Gasanschluss“ nicht.");
  }, 60_000);
});
