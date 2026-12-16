import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntegrationTab from "@/components/IntegrationTab";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 516 – Wärmekraft gibt eine eigene Eingangs-Adresse (16.12.): Leads per Push „wie beim Abholen“.
 * In der Vorschau: Endpoint → „Wie beim Abholen“ → Hinweis, keine Platzhalter; der Testlead geht im Aufbau wie beim Abholen raus. Alles erfunden.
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
const INTAKE = "https://intake.beispiel.invalid/functions/v1/lead-api-intake/v516";

describe("Version 516 – Push „wie beim Abholen“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("„Wie beim Abholen“: Hinweis statt Platzhalter, gespeichert mit Kennzeichen; der Testlead hat den Aufbau wie beim Abholen", async () => {
    const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string }>;
    const buyer = members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id && !table("deliveryEndpoints").some((row) => row.membershipId === member.membershipId)) ?? members[1];
    const view = mountIntegration(buyer.membershipId); await settle(1200); const root = view.container;
    await click(byText(root, "button", /^Photovoltaik/));
    await click(byText(root, "button", "Endpoint hinzufügen"));
    const editor = document.body.querySelector(".fixed.inset-0")!; expect(editor).toBeTruthy();
    expect(clean(editor.textContent)).toContain("Platzhalter — Klicken fügt das Feld an der Cursor-Position ein.");
    await click(editor.querySelector(".ig-pull-template"));
    const note = editor.querySelector(".ig-pull-note")!;
    expect(clean(note.textContent)).toContain("Wie beim Abholen: Den Body baut die Software selbst.");
    expect(clean(note.textContent)).toContain("Nur delivery_id und reported fehlen");
    expect(clean(editor.textContent)).not.toContain("Platzhalter — Klicken fügt das Feld an der Cursor-Position ein.");
    expect(editor.querySelector(".ig-format-hint")).toBeNull();
    expect((editor.querySelector("textarea") as HTMLTextAreaElement).value).toBe("{{lead_wie_beim_abholen}}");
    await type(editor.querySelector('input[placeholder="https://api.dein-system.de/leads"]'), INTAKE);
    await click(byText(editor, "button", /^Speichern/), 1200);
    const saved = table("deliveryEndpoints").find((row) => row.url === INTAKE)!;
    expect(saved).toMatchObject({ bodyTemplate: "{{lead_wie_beim_abholen}}", method: "POST", omitAutoFields: true });
    expect(clean(root.textContent)).toContain("wie beim Abholen"); // Kennzeichen in der Liste
    const test = await callProcedure("leadops.testDeliveryEndpoint", { membershipId: buyer.membershipId, id: saved.id }) as { ok: boolean; requestBody: string };
    const body = JSON.parse(test.requestBody) as Record<string, any>;
    expect(Object.keys(body)).toEqual(["lead_id", "lead_number", "delivered_at", "category", "price_net", "test", "salutation", "first_name", "last_name", "email", "phone", "street", "house_number", "postal_code", "city", "country_code", "answers"]);
    expect(body).toMatchObject({ test: true, price_net: "0.00", category: "Photovoltaik" });
    expect(Object.keys(body.answers)).not.toContain("test");
  }, 60_000);
});
