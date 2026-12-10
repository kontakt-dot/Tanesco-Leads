import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntegrationTab from "@/components/IntegrationTab";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { WATTFOX, WATTFOX_TEMPLATE } from "../../../../shared/wattfox";

/**
 * Version 471 – Vorschau (Wunsch vom 09.12.): Bei Wattfox steht wieder im Hinweisfeld, was wir zusätzlich abfragen und was in der Schnittstelle
 * von Wattfox kein eigenes Feld hat – nie etwas zu Agent, Aufnahme, Opt-in, Gespräch oder Bewertung. Alle Angaben sind erfundene der Vorschau.
 */
type Member = { membershipId: number; userId: number; status: string };
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? node.textContent?.trim() === text : text.test(node.textContent ?? "")));
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
function mount(membershipId: number) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><IntegrationTab membershipId={membershipId} webhookUrl={null} /></QueryClientProvider></trpc.Provider>);
}
const endpointFor = async () => {
  const members = await callProcedure("leadops.listMembers", undefined) as Member[]; const buyer = members[1];
  const category = (await callProcedure("leadops.listCategories", undefined) as Array<{ id: number }>)[0];
  const base = { membershipId: buyer.membershipId, categoryId: category.id, enabled: true, method: "POST", url: WATTFOX.leadsUrl, sourceFilterMode: "alle", sourceSupplierIds: [], fieldFilters: [], headers: [], authEnabled: true, auth: { loginUrl: WATTFOX.loginUrl, credentials: [{ name: "user", value: "testfirma" }, { name: "pass", value: "geheim-471" }], tokenPath: "auth_token", headerName: "X-AUTH-TOKEN", prefix: "", ttlMinutes: 1380 }, bodyTemplate: WATTFOX_TEMPLATE, omitAutoFields: true, rotate: false, valueMappings: [] };
  const saved = await callProcedure("leadops.saveDeliveryEndpoint", base) as { id: number };
  return { buyer, category, endpointId: saved.id };
};

describe("Version 471 – Wattfox: das Hinweisfeld ist wieder gefüllt", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Testleads an Wattfox: in der Nachricht steht das Hinweisfeld – erst der Test-Vermerk, dann die genauen Antworten und die Angaben ohne eigenes Feld; nichts zu Agent, Aufnahme, Opt-in oder Gespräch", async () => {
    const { buyer, endpointId } = await endpointFor();
    const result = await callProcedure("leadops.sendWattfoxTestLeads", { membershipId: buyer.membershipId, id: endpointId, all: true }) as { sent: number; ok: number; total: number; results: Array<{ label: string; ok: boolean; requestBody: string }> };
    expect(result).toMatchObject({ sent: 9, ok: 9, total: 9 });
    for (const item of result.results) {
      const body = JSON.parse(item.requestBody) as Record<string, unknown>; const lines = String(body.notes).split("\n");
      expect(lines[0], item.label).toBe("TESTLEAD – bitte nicht bearbeiten"); expect(lines.length, item.label).toBeGreaterThan(1); expect(String(body.notes).length).toBeLessThanOrEqual(2000);
      expect(lines.slice(1).every((line) => /^(Erreichbarkeit|Eigentümer|Dachmaterial): .+/.test(line)), item.label).toBe(true); // seit v475 nur diese drei Angaben (Mail von Wattfox vom 10.12.)
      expect(/agent|aufnahme|transkript|opt-?in|einwillig|gespräch|telefonat|bewertung|recording/i.test(item.requestBody), item.label).toBe(false);
    }
    const pv = JSON.parse(result.results.find((item) => item.label === "PV 1")!.requestBody) as Record<string, unknown>;
    expect(String(pv.notes).split("\n")).toEqual(["TESTLEAD – bitte nicht bearbeiten", "Erreichbarkeit: nachmittags", "Eigentümer: Ja", "Dachmaterial: Unbefestigte Dachziegel / Dachpfannen"]); // seit v475
    expect(pv).toMatchObject({ productId: 2, ph_alterderflaeche: "bis 25 Jahre alt", stromverbrauch: 5000 }); // die Felder von Wattfox bleiben Felder
    const wp = JSON.parse(result.results.find((item) => item.label === "WP 1")!.requestBody) as Record<string, unknown>;
    expect(String(wp.notes).split("\n")).toEqual(["TESTLEAD – bitte nicht bearbeiten", "Erreichbarkeit: vormittags", "Eigentümer: Ja"]); expect(wp).toMatchObject({ productId: 20, hz_groessederflaeche: 161, wp_artderpumpe: "Luft-Wärmepumpe", wp_nutzung: ["zum Heizen", "zur Brauchwassererwärmung"] }); // seit v475
  }, 60_000);

  it("der Endpoint-Editor sagt, was im Hinweisfeld steht – und was nie dabei ist", async () => {
    const members = await callProcedure("leadops.listMembers", undefined) as Member[]; const buyer = members[1];
    const view = mount(buyer.membershipId); await settle(1200);
    await click(byText(view.container, "button", /^Photovoltaik/)); await click(byText(view.container, "button", "Endpoint hinzufügen"));
    const editor = document.body.querySelector(".fixed.inset-0")!; expect(editor).toBeTruthy();
    await click(editor.querySelector(".ig-wattfox-template"));
    const text = clean(editor.textContent);
    expect(text).toContain("Wattfox-Vorlage: Die Felder baut die Software selbst.");
    expect(text).toContain("was nur ungefähr passt, geht mit dem nächstliegenden Wert raus. Im Hinweisfeld steht nur, was die Qualitätskontrolle von Wattfox vor dem Anruf braucht: Erreichbarkeit, Eigentümer und bei Photovoltaik das Dachmaterial."); // seit v475
    expect(text).toContain("Nie dabei: Agent, Aufnahme, Gespräch, Opt-in, Bewertung und Herkunft der Anzeige.");
  }, 60_000);
});
