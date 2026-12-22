import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { leadStreetMissing } from "../../../../shared/api-errors";

/**
 * Version 545 – Wunsch vom 22.12., 18:45: „Ohne Straße und Hausnummer muss der auch bei API Controlling landen als Fehlermeldung.“
 * Ohne Straße und Hausnummer geht kein Lead an einen Käufer (Lieferkette, direkt, „Käufer zuordnen“); er steht unter API Controlling → API-Fehler
 * als „Straße und Hausnummer fehlen.“ – nachtragen und ausliefern. Alle Namen und Anschriften sind erfundene der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const until = async (check: () => boolean, max = 15_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const leadById = (id: number) => table("leads").find((row) => row.id === id)!;
const notesOf = (id: number) => table("leadStatusEvents").filter((row) => row.leadId === id).map((row) => String(row.note ?? ""));
const free = () => table("leads").filter((row) => row.status === "genehmigt" && row.kind !== "vertrieb" && !leadStreetMissing(row.metadata) && !table("leadDeliveries").some((delivery) => delivery.leadId === row.id));
/** Straße und Hausnummer weg – wie ein Lead, bei dem der Dialer sie nicht mitschickt */
const withoutStreet = (lead: Row) => { lead.metadata = { ...(lead.metadata ?? {}), street: "" }; return lead; };

describe("Version 545 – ohne Straße und Hausnummer an keinen Käufer", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Ausliefern, direkt an einen Käufer und „Käufer zuordnen“ geht nicht – der Lead steht unter API Controlling; nachgetragen geht er raus", async () => {
    await call("auth.me");
    const lead = withoutStreet(free()[0]); expect(lead).toBeTruthy();
    const before = table("leadDeliveries").length;
    await expect(call("leadops.deliverLead", { publicId: lead.publicId })).rejects.toThrow("Straße und Hausnummer fehlen – ohne Anschrift geht der Lead an keinen Käufer.");
    expect(table("leadDeliveries").length).toBe(before); // kein Käufer gefragt
    expect(leadById(lead.id).status).toBe("genehmigt");
    expect(notesOf(lead.id)).toContain("Auslieferung nicht möglich: Straße und Hausnummer fehlen – ohne Anschrift geht der Lead an keinen Käufer. Nachtragen und noch einmal ausliefern.");

    const buyer = table("memberships").find((row) => row.partnerType === "käufer" && row.status === "aktiv")!; expect(buyer).toBeTruthy();
    const direct = await call("leadops.deliverLeadsToBuyer", { publicIds: [lead.publicId], buyerUserId: buyer.userId });
    expect(direct).toMatchObject({ sent: 0, failed: 1 }); expect(direct.results[0]).toMatchObject({ publicId: lead.publicId, ok: false, message: "Straße und Hausnummer fehlen – ohne Anschrift geht der Lead an keinen Käufer. Nachtragen und noch einmal ausliefern." });
    expect(await call("leadops.assignLeadsToMember", { publicIds: [lead.publicId], userId: buyer.userId })).toEqual({ updated: 0, assigned: 0, noStreet: 1 });
    expect(leadById(lead.id)).toMatchObject({ status: "genehmigt", assignedUserId: null });
    expect(table("leadDeliveries").length).toBe(before);

    const overview = await call("leadops.apiErrorOverview", { days: 30 });
    const problem = overview.problems.find((item: Row) => item.leadId === lead.id);
    expect(problem).toMatchObject({ kind: "daten", fix: "lead", field: "street", title: "Straße und Hausnummer fehlen." });
    expect(problem.advice).toBe("Ohne Straße und Hausnummer geht der Lead an keinen Käufer. „Korrigieren“ → Straße und Hausnummer eintragen → „Speichern und ausliefern“.");

    // Korrigieren → „Speichern und ausliefern“
    const fixed = await call("leadops.correctLead", { publicId: lead.publicId, changes: { street: "Gartenweg 3" }, deliver: true });
    expect(fixed.changed.length).toBeGreaterThan(0); expect(leadById(lead.id).metadata.street).toBe("Gartenweg 3");
    const again = (await call("leadops.apiErrorOverview", { days: 30 })).problems.find((item: Row) => item.leadId === lead.id);
    expect(again?.title ?? "").not.toBe("Straße und Hausnummer fehlen.");
    expect(fixed.delivery).toBeTruthy(); expect(String(fixed.delivery.message ?? "")).not.toContain("Straße und Hausnummer"); // jetzt entscheidet wieder die Auslieferung (Kette, Käufer …)
    if (fixed.delivery.ok) expect(table("leadDeliveries").length).toBeGreaterThan(before);
  }, 60_000);

  it("API Controlling zeigt den Lead als „Straße und Hausnummer fehlen.“ unter „Angaben fehlen oder falsch“", async () => {
    await call("auth.me");
    const lead = withoutStreet(free()[0]);
    await expect(call("leadops.deliverLead", { publicId: lead.publicId })).rejects.toThrow("Straße und Hausnummer fehlen");
    window.history.replaceState(null, "", "/?page=API-Fehler");
    const root = mount().container;
    await until(() => clean(root.textContent).includes("Straße und Hausnummer fehlen."));
    expect(clean(root.textContent)).toContain("Straße und Hausnummer fehlen.");
    expect(clean(root.textContent)).toContain("Angaben fehlen oder falsch");
    expect(clean(root.textContent)).toContain("Ohne Straße und Hausnummer geht der Lead an keinen Käufer.");
  }, 60_000);
});
