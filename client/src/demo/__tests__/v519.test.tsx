import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntegrationTab from "@/components/IntegrationTab";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { GHL, ghlConfigOf } from "../../../../shared/gohighlevel";

/**
 * Version 519 – Vorlage „GoHighLevel“ (Wunsch vom 16.12.: „ich will jetzt Hyper Energie verknüpfen“).
 * In der Vorschau: Endpoint → „Vorlage GoHighLevel“ → Location-ID und Schlüssel → speichern (bleibt offen) → „Verbindung prüfen“ (nachgestelltes GoHighLevel)
 * → Vorschläge für Pipeline, Phase und Felder → speichern → „Testlead senden“ (angelegt, beim zweiten Mal Dublette). Schlüssel und Nummern erfunden.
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
const confirmOk = async () => { const ok = document.querySelector<HTMLButtonElement>(".app-confirm .app-confirm-ok"); expect(ok).toBeTruthy(); await click(ok, 900); };

describe("Version 519 – Vorlage GoHighLevel", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Vorlage einsetzen, speichern (bleibt offen), Verbindung prüfen mit Vorschlägen, speichern, Testlead – beim zweiten Mal Dublette", async () => {
    const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string }>;
    const buyer = members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id && !table("deliveryEndpoints").some((row) => row.membershipId === member.membershipId)) ?? members[1];
    // wie für Hyper gewünscht (16.12., 19:00): nur Dubletten, nur innerhalb eines Tages
    await callProcedure("leadops.updateMemberClaimSettings", { membershipId: buyer.membershipId, reclamationPeriodHours: 24, autoAcceptApiClaims: false, blockedClaimCategoryIds: [], excludedClaimReasonIds: table("reclamationReasons").filter((row) => row.name !== "Dublette").map((row) => row.id) });
    const view = mountIntegration(buyer.membershipId); await settle(1200); const root = view.container;
    await click(byText(root, "button", /^Photovoltaik/));
    await click(byText(root, "button", "Endpoint hinzufügen"));
    expect(editor()).toBeTruthy();
    await click(editor().querySelector(".ig-ghl-template"));
    expect(clean(editor().querySelector(".ig-ghl-claims")!.textContent)).toBe("Bei diesem Käufer gilt jetzt: reklamieren bis 24 Stunden nach der Auslieferung (1 Tag) – erlaubt: Dublette. Du prüfst jede Meldung unter „Reklamationen“. Später gemeldete oder andere Gründe lehnt die Software ab. Ändern im Reiter „Reklamation“ dieses Kunden.");
    const panel = editor().querySelector(".ig-ghl-note")!; expect(panel).toBeTruthy();
    expect(clean(panel.textContent)).toContain("GoHighLevel-Vorlage: Kontakt, Karte in der Pipeline und Notiz baut die Software selbst.");
    expect(clean(panel.textContent)).toContain("Nie dabei: Aufnahme, Gespräch, Agent und Einwilligung.");
    // keine Platzhalter, kein Textfeld für den Body, keine offenen Kopfzeilen – der Schlüssel steht verdeckt im Kasten
    expect(editor().querySelector("textarea")).toBeNull();
    expect(clean(editor().textContent)).not.toContain("HEADER (OPTIONAL)");
    expect(clean(editor().textContent)).not.toContain("Platzhalter — Klicken fügt das Feld an der Cursor-Position ein.");
    expect((editor().querySelector('input[placeholder="https://api.dein-system.de/leads"]') as HTMLInputElement).value).toBe(GHL.base);
    expect((editor().querySelector(".ig-ghl-key") as HTMLInputElement).type).toBe("password");
    expect((editor().querySelector(".ig-ghl-check-button") as HTMLButtonElement).disabled).toBe(true);
    expect(clean(editor().querySelector(".ig-ghl-check")!.textContent)).toContain("Erst speichern – dann „Verbindung prüfen“.");
    await type(editor().querySelector(".ig-ghl-location"), "loc_demo_519");
    await type(editor().querySelector(".ig-ghl-key"), "pit-demo-0000");
    await click(byText(editor(), "button", /^Speichern/), 1600);
    // gespeichert und wieder offen – der Schlüssel steht nur noch verdeckt da
    const saved = table("deliveryEndpoints").find((row) => row.membershipId === buyer.membershipId)!;
    expect(ghlConfigOf(saved.bodyTemplate)).toMatchObject({ location_id: "loc_demo_519", pipeline_id: "", tags: ["Tanesco"], dublette_pruefen: true, notiz: true });
    expect(saved.headers).toEqual([{ name: "Authorization", value: "Bearer pit-demo-0000" }]);
    expect(saved.omitAutoFields).toBe(true);
    expect(editor()).toBeTruthy();
    expect((editor().querySelector(".ig-ghl-key") as HTMLInputElement).placeholder).toBe("gespeichert – zum Ändern neu eintippen");
    // Rückmeldung des Käufers: bei GoHighLevel nichts nötig – Hinweis statt Vorschlag „passt zur Schnittstelle“ (Frage vom 16.12.: „was ist damit?“)
    expect(clean(root.querySelector(".bf-ghl")!.textContent)).toBe("Schnittstelle mit GoHighLevel: Dubletten meldet dieser Käufer über einen Ablauf in seinem GoHighLevel zurück – den Block dafür findest du oben im Kasten der Vorlage („Rückweg für Dubletten“). Hier musst du dafür nichts einrichten.");
    expect(root.querySelector(".bf-kinds em")).toBeNull();
    expect(clean(root.textContent)).not.toContain("Dieser Käufer hat noch keine Schnittstelle.");
    expect((editor().querySelector(".ig-test-send") as HTMLButtonElement).disabled).toBe(true); // ohne Pipeline noch kein Testlead
    // Verbindung prüfen: verbunden, Vorschläge für Pipeline, Phase, Lead-Nummer und Felder
    await click(editor().querySelector(".ig-ghl-check-button"), 1000);
    expect(clean(editor().querySelector(".ig-ghl-connected")!.textContent)).toContain("Verbunden mit „Hyper Energie (Vorschau)“ – 2 Pipelines");
    expect((editor().querySelector(".ig-ghl-pipeline") as HTMLSelectElement).value).toBe("pl_lead_eingang");
    expect((editor().querySelector(".ig-ghl-stage") as HTMLSelectElement).value).toBe("st_neu");
    expect((editor().querySelector(".ig-ghl-number") as HTMLSelectElement).value).toBe("cf_tanesco_nr");
    expect((editor().querySelector('select[aria-label="Feld bei GoHighLevel für „Stromverbrauch“"]') as HTMLSelectElement).value).toBe("cf_strom");
    expect((editor().querySelector('select[aria-label="Feld bei GoHighLevel für „Dachart“"]') as HTMLSelectElement).value).toBe("cf_dachart");
    expect(editor().querySelector(".ig-ghl-unsaved")).toBeTruthy(); // Auswahl noch nicht gespeichert
    // andere Phase wählen, dann speichern
    await act(async () => { fireEvent.change(editor().querySelector(".ig-ghl-stage")!, { target: { value: "st_kontaktiert" } }); }); await settle(200);
    await click(byText(editor(), "button", /^Speichern/), 1600);
    const chosen = ghlConfigOf(table("deliveryEndpoints").find((row) => row.id === saved.id)!.bodyTemplate)!;
    expect(chosen).toMatchObject({ pipeline_id: "pl_lead_eingang", stage_id: "st_kontaktiert", lead_number_field: "cf_tanesco_nr", names: { location: "Hyper Energie (Vorschau)", pipeline: "Lead Eingang", stage: "Kontaktiert", lead_number_field: "T Lead Nummer", lead_number_key: "contact.t_lead_nummer" } });
    expect(chosen.fields).toMatchObject({ stromverbrauch: "cf_strom", dachart: "cf_dachart", hausart: "cf_hausart" });
    expect(clean(editor().querySelector(".ig-ghl-saved")!.textContent)).toContain("Neue Leads gehen in „Lead Eingang“ → „Kontaktiert“, unsere Lead-Nummer in „T Lead Nummer“");
    // Rückweg: Block mit unserer Adresse und dem Feld für die Lead-Nummer – ohne echten Token
    const reclaim = editor().querySelector(".ig-ghl-reclaim")!;
    expect(clean(reclaim.querySelector(".ig-ghl-reclaim-url")!.textContent)).toMatch(/\/api\/reclaim$/);
    expect(JSON.parse(reclaim.querySelector(".ig-ghl-reclaim-body")!.textContent!)).toEqual({ reason: "duplikat", lead_number: "{{contact.t_lead_nummer}}", comment: "Dublette laut Käufer" });
    expect(clean(reclaim.textContent)).toContain("Filter „T Lead Nummer ist nicht leer“");
    expect(clean(reclaim.textContent)).toContain("Authorization: Bearer <Token aus „Abholen per Schnittstelle“, beginnt mit fxb_>");
    // Testlead: erst die Rückfrage, dann angelegt
    const send = editor().querySelector(".ig-test-send") as HTMLButtonElement;
    expect(clean(send.textContent)).toBe("Testlead senden"); expect(send.disabled).toBe(false);
    await click(send, 400);
    expect(clean(document.querySelector(".app-confirm")!.textContent)).toContain("Der Testlead landet beim Käufer echt in GoHighLevel");
    await confirmOk();
    const box = () => editor().querySelector(".ig-ghl-test")!;
    expect(clean(box().querySelector(".ig-test-title")!.textContent)).toBe("Testlead an GoHighLevel: angelegt");
    expect(Array.from(box().querySelectorAll(".ig-ghl-test-lines li")).map((item) => clean(item.textContent).replace(/\(Nummer demo\w+\)/, "(Nummer …)"))).toEqual(["Kontakt gesucht: noch nicht da", "Kontakt angelegt (Nummer …)", "Karte in der Pipeline angelegt", "Notiz angelegt"]);
    // zweites Mal: den Kontakt gibt es schon – so sieht eine Dublette aus
    await click(editor().querySelector(".ig-test-send"), 400); await confirmOk();
    expect(clean(box().querySelector(".ig-test-title")!.textContent)).toBe("Testlead an GoHighLevel: Den Kontakt gibt es schon – so sieht eine Dublette aus (nichts angelegt)");
    expect(box().className).toContain("border-amber-400/25");
  }, 60_000);

  it("ohne Schlüssel oder Location-ID sagt „Verbindung prüfen“, was fehlt; der Testlead sagt, was noch einzutragen ist", async () => {
    const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string }>;
    const buyer = members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id) ?? members[1];
    const category = table("leadCategories").find((row) => row.shortcode === "PV") ?? table("leadCategories")[0];
    const { id } = await callProcedure("leadops.saveDeliveryEndpoint", { membershipId: buyer.membershipId, categoryId: category.id, enabled: false, method: "POST", url: GHL.base, sourceFilterMode: "alle", sourceSupplierIds: [], fieldFilters: [], headers: [], authEnabled: false, auth: null, bodyTemplate: JSON.stringify({ vorlage: "gohighlevel", location_id: "loc_demo_x" }), omitAutoFields: true, rotate: false, valueMappings: [] }) as { id: number };
    const check = await callProcedure("leadops.checkGhlEndpoint", { membershipId: buyer.membershipId, id }) as { ok: boolean; problem: string };
    expect(check).toMatchObject({ ok: false, problem: "Der Schlüssel fehlt – den Schlüssel der Private Integration eintragen und speichern." });
    const test = await callProcedure("leadops.testDeliveryEndpoint", { membershipId: buyer.membershipId, id }) as { ok: boolean; status: number; partner: string; responseBody: string };
    expect(test).toMatchObject({ ok: false, status: 422, partner: "gohighlevel", responseBody: "Für GoHighLevel fehlt: Schlüssel, Pipeline und Phase – nicht gesendet" });
    await expect(callProcedure("leadops.checkGhlEndpoint", { membershipId: buyer.membershipId, id: 987654 })).rejects.toThrow("Endpoint wurde nicht gefunden.");
  }, 30_000);
});
