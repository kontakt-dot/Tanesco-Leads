import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntegrationTab from "@/components/IntegrationTab";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { AROUNDHOME_TEST_EMAIL, AROUNDHOME_TEST_NOTE } from "../../../../shared/aroundhome";

/**
 * Version 453 – Frage vom 08.12.: „Wie können wir Aroundhome einen Testlead senden?“ Aroundhome hat keine Testumgebung – deshalb im Endpoint
 * „Testlead an Aroundhome“: nur mit Haken „mit Aroundhome abgesprochen“, mit Kontaktdaten von Hand, markiert (Sub-ID „TEST-…“, Notiz).
 * Alle Namen und Nummern sind erfundene der Vorschau.
 */
function mountIntegration(membershipId: number) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><IntegrationTab membershipId={membershipId} webhookUrl={null} /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (input: Element | null | undefined, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); await settle(150); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

describe("Version 453 – Testlead an Aroundhome", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("nur nach Absprache: Kontaktdaten von Hand, Haken – dann markiert gesendet, Nummer und Text für Slack; bei uns kein Lead", async () => {
    const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string }>;
    const buyer = members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id && !table("deliveryEndpoints").some((row) => row.membershipId === member.membershipId)) ?? members[1];
    const view = mountIntegration(buyer.membershipId); await settle(1200); const root = view.container;
    await click(byText(root, "button", /^Photovoltaik/));
    await click(byText(root, "button", "Endpoint hinzufügen"));
    const editor = document.body.querySelector(".fixed.inset-0")!; expect(editor).toBeTruthy();
    await click(editor.querySelector(".ig-aroundhome-template"));
    expect(editor.querySelector(".ig-ah-open")).toBeNull(); // erst nach dem Speichern
    await type(editor.querySelector(".ig-aroundhome-partner"), "98765");
    await click(byText(editor, "button", "Speichern"), 1000);
    const leadsBefore = table("leads").length;

    await click(byText(root, "button", "Bearbeiten"));
    const again = document.body.querySelector(".fixed.inset-0")!;
    expect(clean(again.querySelector(".ig-test-send")?.textContent)).toBe("Zugang prüfen"); // bleibt – ohne Absprache
    expect(clean(again.querySelector(".ig-aroundhome-note")?.textContent)).toContain("Einen echten Testlead gibt es nur nach Absprache mit Aroundhome");
    const opener = again.querySelector(".ig-ah-open")!;
    expect(clean(opener.textContent)).toBe("Testlead an Aroundhome …");
    await click(opener);
    const panel = again.querySelector(".ig-ah-test")!; expect(panel).toBeTruthy();
    expect(clean(panel.textContent)).toContain("Aroundhome hat keine Testumgebung: Der Testlead landet echt bei Aroundhome");
    expect(clean(panel.querySelector(".ig-ah-marker")?.textContent)).toBe(`Bei uns entsteht dabei kein Lead. Markiert mit der E-Mail ${AROUNDHOME_TEST_EMAIL}, der Sub-ID „TEST-…“ und der Notiz „${AROUNDHOME_TEST_NOTE}“`);
    // seit v454: E-Mail fest test@aroundhome.de (so mit Aroundhome abgesprochen)
    const email = panel.querySelector(".ig-ah-email") as HTMLInputElement; expect(email.value).toBe("test@aroundhome.de"); expect(email.readOnly).toBe(true);
    const send = () => panel.querySelector(".ig-ah-send") as HTMLButtonElement;
    expect(send().disabled).toBe(true);
    expect(clean(panel.querySelector(".ig-ah-missing")?.textContent)).toBe("Fehlt noch: Vorname, Nachname, Telefon, PLZ");
    expect((panel.querySelector(".ig-ah-partner") as HTMLInputElement).placeholder).toBe("leer lassen = 98765 wie oben");

    await type(panel.querySelector(".ig-ah-firstName"), "Erika");
    await type(panel.querySelector(".ig-ah-lastName"), "Beispiel");
    await type(panel.querySelector(".ig-ah-phone"), "0171 2345678");
    await type(panel.querySelector(".ig-ah-postcode"), "10115");
    expect(panel.querySelector(".ig-ah-missing")).toBeNull();
    expect(send().disabled).toBe(true); // ohne Haken geht nichts raus
    const agree = panel.querySelector(".ig-ah-agree input") as HTMLInputElement;
    await click(agree, 200); expect(agree.checked).toBe(true);
    expect(send().disabled).toBe(false);
    await click(send(), 1200);

    const result = panel.querySelector(".ig-ah-result")!; expect(result).toBeTruthy();
    expect(clean(result.querySelector("strong")?.textContent)).toBe("Angekommen");
    expect(clean(result.querySelector(".ig-ah-next")?.textContent)).toBe("Jetzt Aroundhome Bescheid geben, damit sie ihn herausnehmen.");
    expect(clean(result.textContent)).not.toContain("Angekommen: Aroundhome"); // nicht doppelt – die Nummer steht in der Zeile darunter
    expect(clean(result.querySelector(".ig-ah-ids")?.textContent)).toMatch(/^Sub-ID: TEST-[A-Z0-9]{6} · Nummer bei Aroundhome: [0-9a-f]{32}$/);
    expect(byText(result, "button", "Text für Aroundhome kopieren")).toBeTruthy();
    const sent = JSON.parse(result.querySelector("details pre")!.textContent!);
    expect(String(sent.inquiry.note).startsWith(`${AROUNDHOME_TEST_NOTE}\nQuelle: Meta\nTelefonische Vorqualifizierung: Ja\nTimestamp des Calls: `)).toBe(true); // seit v455
    expect(sent.inquiry).toMatchObject({ partner_id: 98765, product: { id: 30 }, tracking: { origin_url: "https://hauskompass.org/" }, contact: { first_name: "Erika", last_name: "Beispiel", email: "test@aroundhome.de", mobile: "+491712345678", zip_code: "10115" } });
    expect(sent.inquiry.tracking.subid).toMatch(/^TEST-[A-Z0-9]{6}$/);
    expect(agree.checked).toBe(false); // nach dem Senden wieder aus – kein zweiter Testlead aus Versehen
    expect(send().disabled).toBe(true);
    expect(table("leads").length).toBe(leadsBefore); // bei uns entsteht kein Lead

    // Test-Projekt-ID von Aroundhome geht vor
    await type(panel.querySelector(".ig-ah-partner"), "55-555");
    expect((panel.querySelector(".ig-ah-partner") as HTMLInputElement).value).toBe("55555");
    await click(agree, 200); await click(send(), 1200);
    expect(JSON.parse(panel.querySelector(".ig-ah-result details pre")!.textContent!).inquiry.partner_id).toBe(55555);

    // geändert, aber nicht gespeichert → erst speichern
    await type(again.querySelector(".ig-aroundhome-partner"), "12345");
    expect(clean(panel.querySelector(".ig-ah-unsaved")?.textContent)).toBe("Erst speichern – gesendet wird der gespeicherte Stand des Endpoints.");
    await click(agree, 200); expect(send().disabled).toBe(true);
  }, 60_000);

  it("ohne Haken lehnt auch die Schnittstelle ab – und nur bei einer Aroundhome-Vorlage", async () => {
    const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string }>;
    const buyer = members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id) ?? members[1];
    const category = table("leadCategories")[0];
    const saved = await callProcedure("leadops.saveDeliveryEndpoint", { membershipId: buyer.membershipId, categoryId: category.id, enabled: false, method: "POST", url: "https://coop-partners.aroundhome.de/api/v2/inquiries", sourceFilterMode: "alle", sourceSupplierIds: [], fieldFilters: [], headers: [], authEnabled: false, auth: null, bodyTemplate: JSON.stringify({ vorlage: "aroundhome", partner_id: "98765", product_id: "", subid: "{{lead_id}}" }), omitAutoFields: true, rotate: false, valueMappings: [] }) as { id: number };
    const contact = { firstName: "Erika", lastName: "Beispiel", phone: "0171 2345678", postcode: "10115" };
    await expect(callProcedure("leadops.sendAroundhomeTestLead", { membershipId: buyer.membershipId, id: saved.id, agreed: false, contact })).rejects.toThrow("Erst mit Aroundhome absprechen und den Haken setzen");
    await expect(callProcedure("leadops.sendAroundhomeTestLead", { membershipId: buyer.membershipId, id: saved.id, agreed: true, contact: { ...contact, phone: "12" } })).rejects.toThrow("Für den Testlead fehlt: Telefon.");
    const other = await callProcedure("leadops.saveDeliveryEndpoint", { membershipId: buyer.membershipId, categoryId: category.id, enabled: false, method: "POST", url: "https://api.beispiel.test/leads", sourceFilterMode: "alle", sourceSupplierIds: [], fieldFilters: [], headers: [], authEnabled: false, auth: null, bodyTemplate: "{}", omitAutoFields: false, rotate: false, valueMappings: [] }) as { id: number };
    await expect(callProcedure("leadops.sendAroundhomeTestLead", { membershipId: buyer.membershipId, id: other.id, agreed: true, contact })).rejects.toThrow("Das ist keine Aroundhome-Vorlage");
  }, 30_000);
});
