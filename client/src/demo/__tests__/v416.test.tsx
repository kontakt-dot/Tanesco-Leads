import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 416 – Wünsche vom 01.12.: „Dublette“ als Status, eigener Reiter „PrePing abgelehnt“, und „Freigeben & verkaufen“ gibt den Lead
 * gleich an die passende Bestellung. Alle Namen sind erfundene der Vorschau.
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

describe("Version 416 – Status „Dublette“ und „PrePing abgelehnt“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("„PrePing abgelehnt“ als Status (Reiter seit v429 ausgeblendet); „Dublette“ als Status (v417: ohne Zeile darunter)", async () => {
    const [dup, refused] = table("leads").filter((row) => row.status === "genehmigt" && row.kind !== "vertrieb").slice(0, 2);
    Object.assign(dup, { status: "dublette", metadata: { ...(dup.metadata ?? {}), partnerDuplicate: { buyerName: "Nordlicht Energie GmbH", at: new Date().toISOString(), status: 400, message: '{"error":"4032: Sorry, we already know this lead"}' } } });
    Object.assign(refused, { status: "vorab_abgelehnt" });
    window.history.replaceState(null, "", "/?page=Leads"); const root = mount().container; await until(() => root.querySelectorAll(".lt-row[data-lead]").length > 0);
    // v429 (Wunsch vom 02.12.: „entfern das erstmal“): kein eigener Reiter mehr – der Lead steht unter „Alle“ mit dem Status „PrePing abgelehnt“
    expect(Array.from(root.querySelectorAll<HTMLButtonElement>(".lt-tabs button")).some((button) => clean(button.textContent).startsWith("PrePing abgelehnt"))).toBe(false);
    await type(root.querySelector(".lt-search input"), String(refused.publicId));
    await until(() => root.querySelectorAll(".lt-row[data-lead]").length === 1 && Boolean(root.querySelector(`.lt-row[data-lead="${refused.publicId}"]`)));
    const only = root.querySelector<HTMLElement>(".lt-row[data-lead]")!; expect(only.dataset.lead).toBe(refused.publicId);
    expect(clean(only.querySelector(".lt-pill-status")?.textContent)).toBe("PrePing abgelehnt");
    // Dublette: nur das Etikett „Dublette“ – „bei <Käufer>“ darunter ist seit v417 weg
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".lt-tabs button")).find((button) => clean(button.textContent).startsWith("Alle")), 600);
    await type(root.querySelector(".lt-search input"), String(dup.publicId));
    await until(() => root.querySelectorAll(".lt-row[data-lead]").length === 1 && Boolean(root.querySelector(`.lt-row[data-lead="${dup.publicId}"]`)));
    const row = root.querySelector<HTMLElement>(`.lt-row[data-lead="${dup.publicId}"]`)!;
    expect(clean(row.querySelector(".lt-pill-status")?.textContent)).toBe("Dublette");
    expect(clean(row.querySelector(".lt-c.lt-status")?.textContent)).toBe("Dublette"); expect(row.querySelector(".lt-dup")).toBeNull();
  }, 60_000);

  it("eine Reklamation mit Grund Dublette macht den Lead zur „Dublette“, eine andere zu „Reklamiert“", async () => {
    const [first, second] = table("leads").filter((row) => row.status === "zugewiesen" && row.kind !== "vertrieb").slice(0, 2);
    await call("leadops.createClaim", { leadId: first.id, reason: "Dublette", details: "Kunde schon bekannt" }); await call("leadops.createClaim", { leadId: second.id, reason: "Falsche Telefonnummer" });
    for (const lead of [first, second]) { const claim = table("claims").filter((row) => row.leadId === lead.id).pop()!; await call("leadops.resolveClaim", { claimId: claim.id, status: "genehmigt" }); }
    expect(table("leads").find((row) => row.id === first.id)!.status).toBe("dublette");
    expect(table("leads").find((row) => row.id === second.id)!.status).toBe("reklamiert");
  }, 60_000);

  it("„Freigeben & verkaufen“: der Lead geht gleich an die passende Auslieferung – ohne eigene Regel", async () => {
    const config = table("callQaConfigs")[0]; if (config) config.autoDeliver = true;
    table("automationRules").forEach((rule) => { rule.status = "pausiert"; }); // ohne Regel – trotzdem raus
    const calls = table("callRecords").filter((row) => row.leadId && row.status === "bewertet");
    let delivered: Row | null = null; let tried = 0;
    for (const record of calls) {
      const lead = table("leads").find((row) => row.id === record.leadId); if (!lead || lead.kind === "vertrieb") continue;
      if (table("leadDeliveries").some((row) => row.leadId === lead.id)) continue;
      lead.status = "genehmigt"; tried += 1;
      await call("leadops.reviewCall", { callId: record.id, decision: "freigegeben" });
      expect(table("leadDeliveries").some((row) => row.leadId === lead.id)).toBe(true); // die Auslieferung lief – auch ohne Regel
      if (table("leads").find((row) => row.id === lead.id)!.status === "zugewiesen") { delivered = lead; break; }
      if (tried >= 8) break;
    }
    expect(delivered).toBeTruthy();
    // „Nur empfangen“: nichts geht raus
    if (config) config.autoDeliver = false;
    const quiet = calls.find((record) => { const lead = table("leads").find((row) => row.id === record.leadId); return lead && lead.kind !== "vertrieb" && !table("leadDeliveries").some((row) => row.leadId === lead.id); });
    if (quiet) { const lead = table("leads").find((row) => row.id === quiet.leadId)!; lead.status = "genehmigt"; await call("leadops.reviewCall", { callId: quiet.id, decision: "freigegeben" }); expect(table("leadDeliveries").some((row) => row.leadId === lead.id)).toBe(false); expect(lead.status).toBe("genehmigt"); }
  }, 60_000);
});
