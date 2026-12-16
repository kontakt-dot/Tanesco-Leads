import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 517 (16.12., Meldung: „Der ist als PV angekommen, aber eigentlich ist das WP“) – Vorschau wie Server:
 *  1. Nennt der Dialer im freigegebenen Gespräch die Kategorie ausdrücklich („WP“), bekommt der Lead genau diese – auch wenn der Kontakt
 *     Photovoltaik hatte (früherer Anrufversuch, hochgeladene Liste). Die Liste erlaubt die Kategorie danach.
 *  2. Ohne Angabe des Dialers bleibt die Kategorie des Kontakts.
 *  3. Nennt der Dialer etwas, das zu keiner Kategorie passt, steht das im Gespräch hinter der Kategorie.
 * Alle Namen und Nummern sind erfunden.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 50) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 1800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const nextId = (name: string) => Math.max(0, ...table(name).map((row) => Number(row.id) || 0)) + 1;
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const label = (category: Row) => `${category.emoji ? `${category.emoji} ` : ""}${category.name}`;

describe("Version 517 – Kategorie laut Dialer bei der Freigabe", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  const categories = () => {
    const pv = table("leadCategories").find((row) => /photovoltaik/i.test(row.name) && !/&/.test(row.name))!;
    const wp = table("leadCategories").find((row) => /w(ä|ae)rmepumpe/i.test(row.name) && !/&/.test(row.name))!;
    expect(pv && wp).toBeTruthy(); return { pv, wp };
  };
  /** Kontakt mit Photovoltaik in einer Liste – dazu ein Gespräch vom Dialer, das noch „Zur Prüfung“ steht (die KI hätte freigegeben) */
  const contactWithCall = (batchId: number, categoryId: number, payload: Record<string, unknown>, callCategoryId: number, tail: number) => {
    const now = new Date(); const phone = `+4930517000${tail}`;
    const contact = { id: nextId("rawContacts"), tenantId: table("rawBatches")[0]?.tenantId ?? 1, batchId, categoryId, firstName: "Vera", lastName: `Versuch${tail}`, company: null, phone, email: null, postcode: null, city: null, country: "DE", data: {}, status: "in_liste", leadId: null, note: null, createdAt: now, updatedAt: now };
    table("rawContacts").push(contact);
    const template = table("callRecords").find((row) => row.provider === "ondialer") ?? table("callRecords")[0];
    const record = { ...template, id: nextId("callRecords"), externalCallId: `v517-${tail}`, provider: "ondialer", leadId: null, rawContactId: contact.id, phone, payload: { phone, ...payload }, leadCategoryId: callCategoryId, status: "bewertet", decision: "pruefen", aiDecision: "freigegeben", aiFirstDecision: "freigegeben", decidedBy: "automatisch", recordingUrl: null, qualificationAnswers: {}, plannedReleaseAt: null, plannedReleaseBy: null, reviewedByUserId: null, createdAt: now, startedAt: now };
    table("callRecords").push(record);
    return { contact, record };
  };
  const leadOf = (contactId: number) => { const contact = table("rawContacts").find((row) => row.id === contactId)!; expect(contact.status).toBe("konvertiert"); return table("leads").find((row) => row.id === contact.leadId)!; };

  it("Freigabe: Der Dialer nennt „WP“, der Kontakt hatte Photovoltaik (früherer Anrufversuch) – der Lead wird Wärmepumpe", async () => {
    const { pv, wp } = categories();
    const dialerBatch = table("rawBatches").find((row) => row.name === "Kontakte vom Dialer")!; expect(dialerBatch).toBeTruthy();
    const { contact, record } = contactWithCall(dialerBatch.id, pv.id, { category: "WP", campaign: "FB PV & WP - FOX", contact: { first_name: "Vera", fields: { pv_dachart: null, pv_stromverbrauch: null } } }, wp.id, 1);
    await call("leadops.reviewCall", { callId: record.id, decision: "freigegeben", note: "WP-Gespräch" });
    expect(leadOf(contact.id).categoryId).toBe(wp.id); // bis v516: Photovoltaik vom Kontakt
  }, 60_000);

  it("Freigabe: hochgeladene Liste mit Photovoltaik – „WP“ vom Dialer gilt, die Liste erlaubt Wärmepumpe danach", async () => {
    const { pv, wp } = categories(); const now = new Date();
    const batch = { id: nextId("rawBatches"), tenantId: table("rawBatches")[0]?.tenantId ?? 1, name: "V517 Liste (erfunden)", categoryId: pv.id, categoryIds: [pv.id], supplierId: null, sourceName: "Hochgeladen", mapping: {}, rowCount: 1, createdByUserId: null, createdAt: now };
    table("rawBatches").push(batch);
    const { contact, record } = contactWithCall(batch.id, pv.id, { category: "WP" }, wp.id, 2);
    await call("leadops.reviewCall", { callId: record.id, decision: "freigegeben" });
    expect(leadOf(contact.id).categoryId).toBe(wp.id);
    expect(table("rawBatches").find((row) => row.id === batch.id)!.categoryIds).toEqual(expect.arrayContaining([pv.id, wp.id]));
  }, 60_000);

  it("Freigabe ohne Angabe des Dialers: Die Kategorie des Kontakts bleibt (die KI hatte Wärmepumpe erkannt)", async () => {
    const { pv, wp } = categories();
    const dialerBatch = table("rawBatches").find((row) => row.name === "Kontakte vom Dialer")!;
    const { contact, record } = contactWithCall(dialerBatch.id, pv.id, { campaign: "FB PV & WP - FOX" }, wp.id, 3);
    await call("leadops.reviewCall", { callId: record.id, decision: "freigegeben" });
    expect(leadOf(contact.id).categoryId).toBe(pv.id);
  }, 60_000);

  it("Gespräch: Nennt der Dialer etwas, das zu keiner Kategorie passt, steht es hinter der Kategorie", async () => {
    const { pv } = categories();
    const record = table("callRecords").find((item) => item.leadId && table("leads").some((lead) => lead.id === item.leadId))!; expect(record).toBeTruthy();
    Object.assign(record, { leadCategoryId: pv.id, payload: { ...(record.payload ?? {}), category: "Heizung" } });
    table("leads").find((row) => row.id === record.leadId)!.categoryId = pv.id;
    const root = await open(`page=Gespräche&callId=${record.id}`); await until(() => Boolean(root.querySelector(".gq-cat-fact")));
    const fact = root.querySelector(".gq-cat-fact")!;
    expect(clean(fact.textContent)).toBe(`${label(pv)} (aus dem Gespräch erkannt – „Heizung“ vom Dialer passt zu keiner Kategorie)`);
    expect(fact.getAttribute("title")).toContain("Der Dialer nennt „Heizung“ – dazu passt aber keine Lead-Kategorie eindeutig.");
  }, 60_000);
});
