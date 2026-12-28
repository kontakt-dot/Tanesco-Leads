import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntegrationTab from "@/components/IntegrationTab";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { enpalTemplateOptions } from "../../../../shared/enpal";

/**
 * Version 574 – Vorlage „Enpal“ (Wunsch vom 28.12., 19:24: „Bau eine API-Schnittstelle zu Enpal auf – hier die Doku, der Kunde Enpal ist bereits angelegt“).
 * In der Vorschau: Endpoint → „Vorlage Enpal“ → Adresse, Partner-ID und Schlüssel → speichern → „Vorschau zeigen“ (es geht nichts raus). Adresse, Schlüssel und
 * Partner-ID erfunden.
 */
function mountIntegration(membershipId: number) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><IntegrationTab membershipId={membershipId} webhookUrl={null} /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (input: Element | null | undefined, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); await settle(200); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const editor = () => document.body.querySelector(".ig-dialog")!;

describe("Version 574 – Vorlage Enpal", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Vorlage einsetzen: Partner-ID, Produkt und Schlüssel im Kasten; ohne Platzhalter; speichern; „Vorschau zeigen“ sendet nichts", async () => {
    const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string }>;
    const buyer = members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id && !table("deliveryEndpoints").some((row) => row.membershipId === member.membershipId)) ?? members[1];
    const view = mountIntegration(buyer.membershipId); await settle(1200); const root = view.container;
    await click(byText(root, "button", /^Photovoltaik/));
    await click(byText(root, "button", "Endpoint hinzufügen"));
    await click(editor().querySelector(".ig-enpal-template"));
    const note = editor().querySelector(".ig-enpal-note")!; expect(note).toBeTruthy();
    expect(clean(note.textContent)).toContain("Enpal-Vorlage: Die Anfrage baut die Software selbst.");
    expect(clean(note.textContent)).toContain("Aufnahme, Gespräch, Agent und Einwilligung gehen nie mit.");
    expect(clean(editor().textContent)).not.toContain("Platzhalter — Klicken fügt das Feld an der Cursor-Position ein.");
    expect(clean(editor().textContent)).not.toContain("HEADER (OPTIONAL)"); // der Schlüssel steht nur verdeckt im Kasten
    expect(clean(note.querySelector(".ig-enpal-product-hint")?.textContent)).toMatch(/Für „Photovoltaik[^“]*“: DE_PV\.$/);
    expect(note.querySelector(".ig-enpal-missing")).toBeTruthy(); expect(note.querySelector(".ig-enpal-missing-key")).toBeTruthy(); expect(note.querySelector(".ig-enpal-missing-url")).toBeTruthy();
    expect((editor().querySelector(".ig-enpal-key") as HTMLInputElement).type).toBe("password");
    await type(editor().querySelector('input[placeholder="https://api.dein-system.de/leads"]'), "https://enpal-stub.example/hook");
    await type(editor().querySelector(".ig-enpal-partner"), "partner-demo-574");
    await type(editor().querySelector(".ig-enpal-key"), "key-demo-0000");
    expect(note.querySelector(".ig-enpal-missing")).toBeNull(); expect(note.querySelector(".ig-enpal-missing-key")).toBeNull();
    await click(byText(editor(), "button", /^Speichern/), 1600);
    const saved = table("deliveryEndpoints").find((row) => row.membershipId === buyer.membershipId)!; expect(saved).toBeTruthy();
    expect(enpalTemplateOptions(saved.bodyTemplate)).toEqual({ utmCampaign: "partner-demo-574", product: null });
    expect(JSON.stringify(saved.headers ?? [])).toContain("x-make-apikey");
    // „Vorschau zeigen“ – es geht nichts raus
    const test = await callProcedure("leadops.testDeliveryEndpoint", { membershipId: buyer.membershipId, id: saved.id }) as { ok: boolean; partner: string; loginOnly: boolean; responseBody: string; requestBody: string };
    expect(test).toMatchObject({ ok: true, partner: "enpal", loginOnly: true }); expect(test.responseBody).toMatch(/^Enpal hat keine Testumgebung – es wurde nichts gesendet/);
    expect(JSON.parse(test.requestBody)).toMatchObject({ product: "DE_PV", utm_campaign: "partner-demo-574", lead_entry_point: "POST_API", channel: "Affiliate", "contact[first_name]": "Test" });
  }, 60_000);
});
