import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { WATTFOX, WATTFOX_TEMPLATE } from "../../../../shared/wattfox";

/**
 * Version 417 – Wünsche vom 01.12.: unter dem Status steht nichts mehr, und im Lead-Log steht bei einer Dublette, woher Wattfox den Kunden kennt.
 * Alle Namen, Nummern und Adressen sind erfundene der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (node: Element | null | undefined, value: string, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const until = async (check: () => boolean, max = 15_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const nextId = (name: string) => Math.max(0, ...table(name).map((row) => Number(row.id) || 0)) + 1;
const DUP = '{"status":"error","error":"4032: Sorry, we already know this lead"}';

/** Ein Wattfox-Empfänger und zwei Übergaben: Lead `first` angenommen (vor 3 Tagen), Lead `second` als Dublette (vor 1 Minute). */
function wattfoxCase() {
  const [first, second, third] = table("leads").filter((row) => row.status === "genehmigt" && row.kind !== "vertrieb").slice(0, 3);
  Object.assign(first, { phone: "+49 761 5550123" }); Object.assign(second, { phone: "0761 5550123", email: "zweite.adresse@beispiel.example", status: "dublette" }); Object.assign(third, { phone: "0761 5550999", email: "dritte.adresse@beispiel.example", status: "dublette" });
  const base = table("deliveryEndpoints")[0];
  const endpoint = { ...base, id: nextId("deliveryEndpoints"), categoryId: second.categoryId, url: WATTFOX.leadsUrl, bodyTemplate: WATTFOX_TEMPLATE, sentCount: 0 }; table("deliveryEndpoints").push(endpoint);
  const event = (lead: Row, values: Row) => table("integrationEvents").push({ id: nextId("integrationEvents"), tenantId: base.tenantId, integrationId: null, endpointId: endpoint.id, leadId: lead.id, categoryId: lead.categoryId, amount: null, externalReference: lead.publicId, ...values });
  event(first, { eventType: "geliefert", responseStatus: 200, responseBody: '{"wf_leadid":4711}', occurredAt: new Date(Date.now() - 3 * 86_400_000) });
  event(second, { eventType: "abgelehnt", responseStatus: 400, responseBody: DUP, occurredAt: new Date(Date.now() - 60_000) });
  event(third, { eventType: "abgelehnt", responseStatus: 400, responseBody: DUP, occurredAt: new Date(Date.now() - 30_000) });
  return { first, second, third };
}

describe("Version 417 – Status ohne Zeile darunter, Lead-Log mit Herkunft der Dublette", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Leads-Tabelle: „Dublette“ und „PrePing abgelehnt“ stehen allein – kein Käufer darunter", async () => {
    const [dup, refused] = table("leads").filter((row) => row.status === "genehmigt" && row.kind !== "vertrieb").slice(0, 2);
    const mark = { buyerName: "Nordlicht Energie GmbH", at: new Date().toISOString(), status: 400, message: DUP };
    Object.assign(dup, { status: "dublette", metadata: { ...(dup.metadata ?? {}), partnerDuplicate: mark } }); Object.assign(refused, { status: "vorab_abgelehnt", metadata: { ...(refused.metadata ?? {}), partnerDuplicate: mark } });
    window.history.replaceState(null, "", "/?page=Leads"); const root = mount().container; await until(() => root.querySelectorAll(".lt-row[data-lead]").length > 0);
    for (const [lead, label] of [[dup, "Dublette"], [refused, "PrePing abgelehnt"]] as const) {
      await type(root.querySelector(".lt-search input"), String(lead.publicId));
      await until(() => root.querySelectorAll(".lt-row[data-lead]").length === 1 && Boolean(root.querySelector(`.lt-row[data-lead="${lead.publicId}"]`)));
      const cell = root.querySelector<HTMLElement>(`.lt-row[data-lead="${lead.publicId}"] .lt-c.lt-status`)!;
      expect(clean(cell.textContent)).toBe(label); expect(cell.children.length).toBe(1); expect(cell.textContent).not.toContain("Nordlicht");
    }
  }, 60_000);

  it("Lead-Log: von uns schon gesendet (anderer Lead, gleiche Nummer) – oder von woanders; der angenommene Lead hat keinen Hinweis", async () => {
    const { first, second, third } = wattfoxCase();
    const log = await call("leadops.getLeadAuditLog", { publicId: second.publicId }) as Array<{ title: string; detail: string }>;
    const origin = log.find((item) => item.title === "Woher Wattfox den Kunden kennt");
    expect(origin?.detail).toMatch(new RegExp(`^Von uns ging dieser Kunde schon vorher an Wattfox: am \\d{2}\\.\\d{2}\\.\\d{4} um \\d{2}:\\d{2} mit Lead ${first.publicId} \\(gleiche Telefonnummer, angenommen\\)\\. Daher kennt Wattfox ihn\\.$`));
    expect(log.findIndex((item) => item === origin)).toBe(log.findIndex((item) => item.title === "API-Übergabe abgelehnt") - 1); // gleich über der Antwort
    const elsewhere = (await call("leadops.getLeadAuditLog", { publicId: third.publicId }) as Array<{ title: string; detail: string }>).find((item) => item.title === "Woher Wattfox den Kunden kennt");
    expect(elsewhere?.detail).toContain("Von uns hat Wattfox diesen Kunden vorher nicht bekommen");
    expect((await call("leadops.getLeadAuditLog", { publicId: first.publicId }) as Array<{ title: string }>).some((item) => item.title.startsWith("Woher "))).toBe(false);
  }, 60_000);

  it("im Lead-Log der Leads-Seite zu sehen", async () => {
    const { first, second } = wattfoxCase();
    window.history.replaceState(null, "", "/?page=Leads"); const root = mount().container; await until(() => root.querySelectorAll(".lt-row[data-lead]").length > 0);
    await type(root.querySelector(".lt-search input"), String(second.publicId));
    await until(() => Boolean(root.querySelector(`.lt-row[data-lead="${second.publicId}"]`)));
    await click(root.querySelector(`.lt-row[data-lead="${second.publicId}"] button[title="Lead-Log ansehen"]`), 900);
    await until(() => clean(document.body.textContent).includes("Woher Wattfox den Kunden kennt"));
    expect(clean(document.body.textContent)).toContain("Woher Wattfox den Kunden kennt");
    expect(clean(document.body.textContent)).toContain(`mit Lead ${first.publicId} (gleiche Telefonnummer, angenommen)`);
  }, 60_000);
});
