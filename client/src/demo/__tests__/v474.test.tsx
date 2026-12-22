import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";
import { BLOCKED_FOR_PARTNER, BLOCK_DEACTIVATES, BLOCK_REFUSAL_PREFIX, UNBLOCK_NOTE, blockPhone } from "../../../../shared/lead-contact-blocks";

/**
 * Version 474 – Vorschau (alle Namen und Nummern sind erfunden), Wunsch vom 09.12.:
 * „Bau eine Sperrliste ein – bei API-Fehler und bei Leads soll es möglich sein und auch bei Gespräche.“
 * Gesperrt wird der Kontakt (Rufnummer und E-Mail-Adresse): Er geht an keinen Käufer mehr – weder von selbst noch von Hand.
 */
type Row = Record<string, any>;
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent).startsWith(text));
const modal = () => Array.from(document.querySelectorAll<HTMLElement>(".cb-modal")).pop();
const notesOf = (leadId: number) => table("leadStatusEvents").filter((row) => row.leadId === leadId).map((row) => String(row.note ?? ""));
/** Ein offener Verkaufs-Lead mit eigener Rufnummer und E-Mail-Adresse (erfunden) – so hängt der Test nicht an den Beispieldaten. Angelegt wie in der Vorschau selbst (eigene Nummer aus dem Zähler), damit spätere Leads nicht dieselbe Nummer bekommen. */
function makeLead(index: number, status = "genehmigt", extra: Row = {}): Row {
  const { id: _templateId, ...template } = table("leads").find((row) => row.kind !== "vertrieb")!;
  const row: Row = { ...template, publicId: `V474L${index}`, firstName: "Lea", lastName: `Sperre${index}`, email: `v474-${index}@example.de`, phone: `0170 47400${String(index).padStart(2, "0")}`, country: "DE", status, assignedUserId: null, assignedAt: null, metadata: {}, createdAt: new Date(Date.now() - 3 * 3_600_000), updatedAt: new Date(Date.now() - 3 * 3_600_000), ...extra };
  return insert(getStore(), "leads", row);
}

describe("Version 474 – Sperrliste für Leads: Kontakt sperren unter Leads, API-Fehler und im Gespräch", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); vi.restoreAllMocks(); resetStore(); }); // erst abbauen, dann übrig gebliebene Rückfragen entfernen

  it("Lead-Seite: „Kontakt sperren“ → Grund wählen → der Lead ist „Deaktiviert“ und steht auf der Sperrliste; dort steht es dann auch am Lead", async () => {
    const lead = makeLead(1); const twin = makeLead(2, "neu", { phone: "+49 170 4740001", email: "andere-adresse@example.de" }); const delivered = makeLead(3, "zugewiesen", { phone: "0049170 4740001", email: "dritte@example.de" });
    const root = await open(`page=Leads&lead=${lead.publicId}`, 3000); await until(() => Boolean(root.querySelector(".lp-actions")));
    await until(() => Boolean(buttonWith(root.querySelector(".lp-actions")!, "Kontakt sperren")));
    await click(buttonWith(root.querySelector(".lp-actions")!, "Kontakt sperren"), 500);
    expect(modal()).toBeTruthy(); expect(clean(modal()!.querySelector(".cb-head h2")?.textContent)).toBe("Kontakt sperren");
    expect(clean(modal()!.querySelector(".app-confirm-text")?.textContent)).toBe("Der Kontakt geht an keinen Käufer mehr – weder von selbst noch von Hand. Gesperrt werden Rufnummer und E-Mail-Adresse.");
    expect(Array.from(modal()!.querySelectorAll<HTMLOptionElement>("#cb-reason option")).map((option) => clean(option.textContent))).toEqual(["Möchte keinen Kontakt mehr", "Falsche oder erfundene Angaben", "Kein Interesse – nicht mehr anbieten", "Test oder eigener Kontakt", "Anderer Grund"]);
    await act(async () => { fireEvent.change(modal()!.querySelector("#cb-reason")!, { target: { value: "falsche_angaben" } }); fireEvent.change(modal()!.querySelector("#cb-note")!, { target: { value: "Name und Adresse erfunden" } }); });
    await click(buttonWith(modal()!, "Sperren"), 1200);
    expect(modal()).toBeFalsy();
    // der Kontakt steht auf der Liste – Rufnummer und E-Mail-Adresse in einheitlicher Schreibweise
    expect(table("leadContactBlocks")).toHaveLength(1);
    expect(table("leadContactBlocks")[0]).toMatchObject({ phone: "+491704740001", email: "v474-1@example.de", reason: "falsche_angaben", note: "Name und Adresse erfunden", source: "Leads", leadId: lead.id, name: "Lea Sperre1" });
    // alle offenen Leads dieses Kontakts sind deaktiviert (auch der mit anders geschriebener Rufnummer) – der ausgelieferte bleibt
    expect(lead.status).toBe("deaktiviert"); expect(twin.status).toBe("deaktiviert"); expect(delivered.status).toBe("zugewiesen");
    expect(notesOf(lead.id)).toContain("Sperrliste: Kontakt gesperrt (unter „Leads“) – Falsche oder erfundene Angaben – Name und Adresse erfunden. Er geht an keinen Käufer mehr.");
    expect(notesOf(delivered.id).some((note) => note.endsWith("Dieser Lead ist schon ausgeliefert und bleibt, wie er ist."))).toBe(true);
    // am Lead steht es jetzt – mit „Sperre aufheben“
    await until(() => Boolean(root.querySelector(".lp-actions .cb-state")));
    expect(clean(root.querySelector(".lp-actions .cb-state b")?.textContent)).toBe("Kontakt gesperrt"); expect(clean(root.querySelector(".lp-actions .cb-state small")?.textContent)).toContain("Falsche oder erfundene Angaben – Name und Adresse erfunden");
    expect(clean(root.querySelector(".lp-actions .cb-state .cb-undo")?.textContent)).toBe("Sperre aufheben");
  }, 60_000);

  it("Sperrliste: Knopf unter „Leads“ mit der Zahl – die Liste nennt Kontakt, Grund, wann und von wem; „Sperre aufheben“ gibt den Status von vorher zurück", async () => {
    const lead = makeLead(4, "genehmigt"); const twin = makeLead(5, "neu", { phone: "0170 4740004", email: "zweite@example.de" }); const manual = makeLead(6, "genehmigt", { phone: "0171 5550006" });
    await call("leadops.deactivateLeads", { publicIds: [manual.publicId] });
    expect(await call("leadops.blockContacts", { publicIds: [lead.publicId, manual.publicId], reason: "kein_kontakt", note: "Möchte nicht mehr angerufen werden", source: "Leads" })).toMatchObject({ blocked: 2, already: 0, skipped: 0, deactivated: 2 });
    expect(await call("leadops.blockContacts", { publicIds: [lead.publicId], reason: "sonstiges", source: "API-Fehler" })).toMatchObject({ blocked: 0, already: 1, deactivated: 0 }); // steht schon da – nichts doppelt
    const root = await open("page=Leads", 3000); await until(() => Boolean(buttonWith(root.querySelector(".lead-header-actions")!, "Sperrliste")));
    const listButton = buttonWith(root.querySelector(".lead-header-actions")!, "Sperrliste")!; await until(() => Boolean(listButton.querySelector(".cb-count")));
    expect(clean(listButton.querySelector(".cb-count")?.textContent)).toBe("2");
    await click(listButton, 600);
    expect(clean(modal()!.querySelector(".cb-head h2")?.textContent)).toBe("Sperrliste");
    const rows = () => Array.from(modal()!.querySelectorAll<HTMLTableRowElement>(".cb-table tbody tr"));
    await until(() => rows().length === 2);
    const row = rows().find((tr) => clean(tr.querySelector("td b")?.textContent) === "Lea Sperre4")!;
    expect(Array.from(row.querySelectorAll("td:first-child span")).map((node) => clean(node.textContent))).toEqual(["+491704740004", "v474-4@example.de"]);
    expect(clean(row.querySelectorAll("td")[1].textContent)).toBe("Möchte keinen Kontakt mehr – Möchte nicht mehr angerufen werden");
    expect(clean(row.querySelectorAll("td")[2].querySelector("small")?.textContent)).toBe(`unter „Leads“ · Lead ${lead.publicId}`);
    expect(clean(modal()!.querySelector(".cb-total")?.textContent)).toBe("2 Einträge");
    // aufheben: erst die Rückfrage, dann bekommen die Leads ihren Status von vorher zurück – der von Hand deaktivierte bleibt
    const entryId = table("leadContactBlocks").find((item) => item.leadId === lead.id)!.id as number;
    await click(row.querySelector(".cb-undo"), 500);
    const confirm = Array.from(document.querySelectorAll<HTMLElement>(".app-confirm")).find((node) => !node.classList.contains("cb-modal"))!; expect(confirm).toBeTruthy();
    expect(clean(confirm.querySelector(".app-confirm-text")?.textContent)).toBe("Sperre für Lea Sperre4 aufheben? Der Kontakt darf dann wieder an Käufer gehen. Leads, die wegen der Sperre deaktiviert wurden, bekommen ihren Status von vorher zurück.");
    expect(clean(confirm.querySelector(".app-confirm-ok")?.textContent)).toBe("Ja, fortfahren");
    await click(confirm.querySelector(".app-confirm-ok"), 1200);
    expect(lead.status).toBe("genehmigt"); expect(twin.status).toBe("neu"); expect(notesOf(lead.id)).toContain(UNBLOCK_NOTE);
    await until(() => rows().length === 1); expect(rows()).toHaveLength(1); expect(clean(modal()!.querySelector(".cb-total")?.textContent)).toBe("1 Eintrag");
    const manualEntry = table("leadContactBlocks").find((item) => item.leadId === manual.id)!;
    expect(await call("leadops.unblockContact", { id: manualEntry.id })).toEqual({ restored: 0 }); expect(manual.status).toBe("deaktiviert"); // von Hand deaktiviert – das bleibt
    expect(table("leadContactBlocks")).toHaveLength(0);
    await expect(call("leadops.unblockContact", { id: entryId })).rejects.toThrow(/nicht mehr auf der Sperrliste/);
    await click(buttonWith(modal()!, "Schließen"), 300); expect(modal()).toBeFalsy();
  }, 60_000);

  it("Auslieferung: Ein gesperrter Kontakt geht an keinen Käufer – weder über „Ausliefern“ noch direkt; ein neuer Lead desselben Kontakts bleibt hängen", async () => {
    const lead = makeLead(7, "genehmigt"); await call("leadops.blockContacts", { publicIds: [lead.publicId], reason: "kein_interesse", source: "Leads" });
    expect(BLOCK_DEACTIVATES.has("genehmigt")).toBe(true); expect(lead.status).toBe("deaktiviert");
    const deliveries = () => table("leadDeliveries").filter((row) => [lead.id, later.id].includes(row.leadId)).length;
    const later = makeLead(8, "genehmigt", { phone: "(0170) 474-0007", email: "neu-hereingekommen@example.de" }); // derselbe Kontakt kommt noch einmal herein
    expect(blockPhone(later.phone)).toBe(blockPhone(lead.phone));
    await expect(call("leadops.deliverLead", { publicId: later.publicId })).rejects.toThrow(/Sperrliste/);
    expect(later.status).toBe("deaktiviert"); expect(notesOf(later.id).some((note) => note.startsWith("Sperrliste: nicht ausgeliefert – der Kontakt ist gesperrt (seit "))).toBe(true);
    expect(notesOf(later.id).some((note) => note.startsWith("Auslieferung nicht möglich"))).toBe(false); // kein Eintrag unter „API-Fehler“
    const retried = await call("leadops.retryLeadDeliveries", { publicIds: [lead.publicId] }); expect(retried.results[0].ok).toBe(false); expect(String(retried.results[0].message).startsWith(BLOCK_REFUSAL_PREFIX)).toBe(true);
    const buyer = (await call("leadops.chainPickers")).buyers.find((row: Row) => row.api) as Row | undefined;
    if (buyer) { const direct = await call("leadops.deliverLeadsToBuyer", { publicIds: [lead.publicId], buyerUserId: buyer.userId }); expect(direct.results[0].ok).toBe(false); expect(String(direct.results[0].message).startsWith(BLOCK_REFUSAL_PREFIX)).toBe(true); }
    // „Käufer zuordnen“: Der Lead gälte als an diesen Käufer ausgeliefert – ein gesperrter Kontakt wird ihm nicht zugeordnet, ein freier schon
    const buyerMember = table("memberships").find((row) => row.partnerType === "käufer" && row.status === "aktiv")!; const third = makeLead(9, "genehmigt", { phone: "0170-4740007", email: "dritter-versuch@example.de" }); const free = makeLead(10, "genehmigt", { metadata: { street: "Freiweg 10" } }); // seit v545 braucht ein Lead für den Käufer Straße und Hausnummer
    expect(await call("leadops.assignLeadsToMember", { publicIds: [third.publicId, free.publicId], userId: buyerMember.userId })).toEqual({ updated: 1, assigned: 1, blocked: 1 });
    expect(third.status).toBe("deaktiviert"); expect(third.assignedUserId ?? null).toBeNull(); expect(free.status).toBe("zugewiesen");
    expect(deliveries()).toBe(0);
    // Auch Regeln geben den Kontakt nicht weiter: „Webhook auslösen“ und „Integration ausführen“ lassen ihn aus – im Protokoll der Regel steht, warum; „Integration testen“ mit seinem Lead geht nicht
    const crm = await call("leadops.createPartnerIntegration", { provider: "custom_api", name: "V474 CRM", callbackUrl: "https://crm.example.de/v474", config: { authMethod: "ohne", direction: "ausgehend" }, status: "aktiv" });
    for (const [name, actionType, actionConfig] of [["V474 Webhook", "webhook_ausloesen", { url: "https://hooks.example.de/v474" }], ["V474 Schnittstelle", "integration_ausfuehren", { integrationId: crm.integrationId }]] as const) await call("leadops.createAutomationRule", { name, triggerType: "nach_webhook_update", sourceCategoryId: lead.categoryId, targetCategoryId: lead.categoryId, conditions: [], actionType, actionConfig, status: "aktiv" });
    const fourth = makeLead(11, "genehmigt", { phone: "0170 4740007", email: "vierter-versuch@example.de", postcode: "48249" }); const freeRule = makeLead(12, "genehmigt", { postcode: "48249" });
    const exportsOf = (row: Row) => table("integrationEvents").filter((event) => event.leadId === row.id).length;
    expect(await call("leadops.runLeadAutomation", { publicId: fourth.publicId, triggerType: "nach_webhook_update" })).toMatchObject({ executed: 0 });
    expect(await call("leadops.runLeadAutomation", { publicId: freeRule.publicId, triggerType: "nach_webhook_update" })).toMatchObject({ executed: 2 });
    const skipped = table("automationExecutionLogs").filter((row) => row.sourceLeadId === fourth.id); expect(skipped).toHaveLength(2); for (const row of skipped) { expect(row.result).toBe("übersprungen"); expect(String(row.summary).startsWith(BLOCK_REFUSAL_PREFIX)).toBe(true); }
    expect(exportsOf(fourth)).toBe(0); expect(exportsOf(freeRule)).toBe(1); expect(fourth.status).toBe("deaktiviert"); expect(freeRule.status).toBe("genehmigt");
    await expect(call("leadops.exportLeadToPartnerIntegration", { integrationId: crm.integrationId, publicId: fourth.publicId })).rejects.toThrow(/Sperrliste/); expect(exportsOf(fourth)).toBe(0);
    // Haustür: Der Vertriebler sieht an seiner Erfassung nur, DASS der Kontakt gesperrt ist – der Lead geht nicht raus
    const rep = table("d2dReps").find((row) => row.active)!; const door = await call("leadops.createD2dCapture", { repId: rep.id, categoryId: lead.categoryId, firstName: "Lea", lastName: "Haustuer", phone: "0170 4740007", consentGiven: true });
    expect(door).toMatchObject({ status: "vorerfasst", leadStatus: "deaktiviert", deliveryNote: BLOCKED_FOR_PARTNER }); expect(table("leadDeliveries").filter((row) => row.leadId === door.leadId)).toHaveLength(0);
    expect(await call("leadops.retryD2dCapture", { captureId: door.captureId })).toEqual({ status: "vorerfasst", note: BLOCKED_FOR_PARTNER });
    expect((await call("leadops.apiErrorOverview", {})).problems.map((problem: Row) => problem.publicId)).not.toContain(later.publicId);
    expect((await call("leadops.contactBlockState", { publicIds: [later.publicId] })).blocked).toBe(true);
    // nach dem Aufheben hat der Lead seinen Status zurück
    expect(await call("leadops.unblockContact", { id: table("leadContactBlocks")[0].id })).toEqual({ restored: 5 }); // der spätere, „Käufer zuordnen“, die Regel, die Haustür – und der erste
    expect(later.status).toBe("genehmigt"); expect(third.status).toBe("genehmigt"); expect((await call("leadops.contactBlockState", { publicIds: [later.publicId] })).blocked).toBe(false);
  }, 60_000);

  it("API-Fehler: am Lead „Kontakt sperren“ – danach steht er nicht mehr in der Liste; der Knopf „Sperrliste“ ist auch hier", async () => {
    const overview = await call("leadops.apiErrorOverview", {});
    const problem = (overview.problems as Row[]).find((item) => { const lead = table("leads").find((row) => row.publicId === item.publicId); return Boolean(lead && BLOCK_DEACTIVATES.has(lead.status) && (lead.phone || lead.email)); })!;
    expect(problem).toBeTruthy();
    const root = await open("page=API-Fehler", 3200); await until(() => root.querySelectorAll(".af-row").length > 0);
    expect(buttonWith(root.querySelector(".af-toolbar")!, "Sperrliste")).toBeTruthy();
    const rowOf = () => Array.from(root.querySelectorAll<HTMLElement>(".af-row")).find((node) => node.querySelector(".af-name")?.getAttribute("href")?.endsWith(encodeURIComponent(problem.publicId)));
    await until(() => Boolean(rowOf())); await until(() => Boolean(buttonWith(rowOf()!.querySelector(".af-actions")!, "Kontakt sperren")));
    await click(buttonWith(rowOf()!.querySelector(".af-actions")!, "Kontakt sperren"), 500);
    expect(clean(modal()!.querySelector(".app-confirm-text b")?.textContent)).toBe(problem.name);
    await click(buttonWith(modal()!, "Sperren"), 1500);
    expect(table("leadContactBlocks")[0]).toMatchObject({ source: "API-Fehler", reason: "kein_kontakt" });
    expect(table("leads").find((row) => row.publicId === problem.publicId)!.status).toBe("deaktiviert");
    await until(() => !rowOf());
    expect(rowOf()).toBeUndefined();
    expect(((await call("leadops.apiErrorOverview", {})).problems as Row[]).map((item) => item.publicId)).not.toContain(problem.publicId);
  }, 60_000);

  it("Gespräch: Zeile „Sperrliste“ – die Rufnummer des Gesprächs und der Lead dazu kommen auf die Liste", async () => {
    const callRow = table("callRecords").find((row) => row.status === "bewertet" && row.phone && !["test", "datei", "link"].includes(row.provider))!;
    const root = await open(`page=Gespräche&callId=${callRow.id}`, 3200); await until(() => Boolean(root.querySelector(".gq-block-fact")));
    expect(clean(root.querySelector(".gq-block-fact dt")?.textContent)).toBe("Sperrliste");
    await until(() => Boolean(buttonWith(root.querySelector(".gq-block-fact")!, "Kontakt sperren")));
    await click(buttonWith(root.querySelector(".gq-block-fact")!, "Kontakt sperren"), 500);
    await click(buttonWith(modal()!, "Sperren"), 1500);
    const entries = table("leadContactBlocks"); expect(entries.length).toBeGreaterThanOrEqual(1);
    expect(entries.every((row) => row.source === "Gespräche" && row.callId === callRow.id)).toBe(true); expect(entries.some((row) => row.phone === blockPhone(callRow.phone))).toBe(true);
    await until(() => Boolean(root.querySelector(".gq-block-fact .cb-state")));
    expect(clean(root.querySelector(".gq-block-fact .cb-state b")?.textContent)).toBe("Kontakt gesperrt");
    expect((await call("leadops.contactBlockState", { callId: callRow.id })).blocked).toBe(true);
    // ohne Lead und ohne Gespräch gibt es nichts zu sperren
    await expect(call("leadops.blockContacts", { reason: "test", source: "Leads" })).rejects.toThrow(/zuerst einen Lead oder ein Gespräch/);
  }, 60_000);
});
