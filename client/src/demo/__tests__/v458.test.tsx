import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntegrationTab from "@/components/IntegrationTab";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { aroundhomeFieldQuestion } from "../../../../shared/aroundhome-questions";

/**
 * Version 458 – Fragen vom 08.12.: „Was ist mit den benutzerdefinierten Feldern?“ und „Passt das?“ (Bild des Aroundhome-Endpoints).
 * Im Endpoint steht jetzt, welche Felder der Kategorie in den Fragebogen von Aroundhome gehen und welche nicht. Das Feld „Schlüssel“ gibt
 * dem Browser nichts mehr zum Ausfüllen; steht dort das eigene Passwort, sagt das Fenster, was zu tun ist. Alle Namen sind erfundene der Vorschau.
 */
function mountIntegration(membershipId: number) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><IntegrationTab membershipId={membershipId} webhookUrl={null} /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const change = async (node: Element | null | undefined, value: string, wait = 300) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const freeBuyer = async () => { const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string }>; return members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id && !table("deliveryEndpoints").some((row) => row.membershipId === member.membershipId)) ?? members[1]; };
const openNewAroundhome = async (membershipId: number) => {
  const view = mountIntegration(membershipId); await settle(1200); const root = view.container;
  await click(byText(root, "button", /^Photovoltaik/));
  await click(byText(root, "button", "Endpoint hinzufügen"));
  const editor = document.body.querySelector(".fixed.inset-0")!; expect(editor).toBeTruthy();
  await click(editor.querySelector(".ig-aroundhome-template"));
  return { root, editor };
};

describe("Version 458 – Aroundhome: Felder der Kategorie und das Feld „Schlüssel“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("Übersicht „Felder dieser Kategorie“: was in den Fragebogen geht (mit der Frage dahinter) und was nicht – folgt dem Produkt", async () => {
    const buyer = await freeBuyer();
    const pv = table("leadCategories").find((row) => /photovoltaik/i.test(String(row.name)))!;
    const fields = table("categoryFields").filter((row) => row.categoryId === pv.id); expect(fields.length).toBeGreaterThan(5);
    const yes = fields.filter((row) => aroundhomeFieldQuestion(30, row.fieldKey)); const no = fields.filter((row) => !aroundhomeFieldQuestion(30, row.fieldKey));
    expect(yes.length).toBeGreaterThan(3); expect(no.length).toBeGreaterThan(0);
    const { editor } = await openNewAroundhome(buyer.membershipId);
    const box = () => editor.querySelector(".ig-aroundhome-fieldmap")!;
    expect(box()).toBeTruthy(); expect(box().tagName).toBe("DETAILS"); expect((box() as HTMLDetailsElement).open).toBe(true);
    expect(clean(box().querySelector("summary")?.textContent)).toBe(`Felder dieser Kategorie: ${yes.length} gehen in den Fragebogen „Solaranlagen“, ${no.length} nicht`);
    expect(clean(box().textContent)).toContain("Das macht die Software von selbst – du musst nichts eintragen. Aroundhome nimmt nur Antworten auf seine eigenen Fragen an; auch der Wert muss zu einer Antwort passen (z. B. „Satteldach“).");
    const lines = Array.from(box().querySelectorAll(".ig-aroundhome-fields-yes li")).map((item) => clean(item.textContent));
    expect(lines).toEqual(yes.map((row) => `${row.label} → ${aroundhomeFieldQuestion(30, row.fieldKey)}`));
    expect(lines).toContain("Dachart → Welche Dachform hat Ihr Haus?"); expect(lines).toContain("Stromverbrauch → Wie hoch ist Ihr jährlicher Stromverbrauch?");
    expect(clean(box().querySelector(".ig-aroundhome-fields-no")?.textContent)).toBe(`Gehen nicht mit – dazu hat Aroundhome keine Frage: ${no.map((row) => row.label).join(", ")}.`);
    expect(clean(box().querySelector(".ig-aroundhome-fields-no")?.textContent)).toContain("Wallbox");
    // Produkt fest auf Heizung: andere Fragen – vom Dach geht nichts mehr mit
    await change(editor.querySelector(".ig-aroundhome-product"), "586");
    expect(clean(box().querySelector("summary")?.textContent)).toMatch(/^Felder dieser Kategorie: \d+ (geht|gehen) in den Fragebogen „Heizung \(Wärmepumpe\)“, \d+ nicht$/);
    expect(Array.from(box().querySelectorAll(".ig-aroundhome-fields-yes li")).map((item) => clean(item.textContent))).not.toContain("Dachart → Welche Dachform hat Ihr Haus?");
    expect(clean(box().querySelector(".ig-aroundhome-fields-no")?.textContent)).toContain("Dachart");
    // Produkt ohne Fragebogen: ein Satz
    await change(editor.querySelector(".ig-aroundhome-product"), "450");
    expect(box().tagName).toBe("SPAN");
    expect(clean(box().textContent)).toBe("Felder dieser Kategorie: Für „Alarmanlagen“ gibt es bei Aroundhome keinen Fragebogen – es gehen Kontaktdaten, URL und Notiz mit, die Felder der Kategorie nicht.");
    // zurück auf „aus der Lead-Kategorie“ (Photovoltaik → Solaranlagen)
    await change(editor.querySelector(".ig-aroundhome-product"), "");
    expect(clean(box().querySelector("summary")?.textContent)).toContain("in den Fragebogen „Solaranlagen“");
  }, 60_000);

  it("Feld „Schlüssel“: kein Passwortfeld mit „autocomplete off“ mehr – der Browser und Passwort-Manager setzen nichts ein; eintippen und speichern geht wie bisher", async () => {
    const buyer = await freeBuyer();
    const { root, editor } = await openNewAroundhome(buyer.membershipId);
    const key = editor.querySelector(".ig-aroundhome-key") as HTMLInputElement; expect(key).toBeTruthy();
    expect(key.getAttribute("data-secret")).toBe("masked"); expect(key.getAttribute("data-1p-ignore")).toBe("true"); expect(key.getAttribute("data-lpignore")).toBe("true");
    // entweder ein Textfeld mit Punkten (wo der Browser das kann) oder ein Passwortfeld mit „new-password“ – nie „password“ + „off“
    expect(key.type === "text" || (key.type === "password" && key.getAttribute("autocomplete") === "new-password")).toBe(true);
    expect(key.type === "password" && key.getAttribute("autocomplete") === "off").toBe(false);
    expect(key.value).toBe(""); expect(key.placeholder).toBe("leer lassen, wenn keiner");
    expect(editor.querySelector(".ig-aroundhome-key-own")).toBeNull();
    await change(editor.querySelector(".ig-aroundhome-partner"), "98765");
    await change(key, "beispiel-schluessel-123");
    await click(byText(editor, "button", "Speichern"), 1000);
    const saved = table("deliveryEndpoints").find((row) => row.membershipId === buyer.membershipId)!;
    expect(saved.headers).toEqual([{ name: "Authorization", value: "Bearer beispiel-schluessel-123" }]);
    await click(byText(root, "button", "Bearbeiten"));
    const again = document.body.querySelector(".fixed.inset-0")!; const shown = again.querySelector(".ig-aroundhome-key") as HTMLInputElement;
    expect(shown.value).toBe(""); expect(shown.placeholder).toBe("gespeichert"); // der Schlüssel kommt nie zurück in den Browser
  }, 60_000);

  it("steht im Schlüssel das eigene Passwort für diese Software (vom Server erkannt): roter Hinweis am Feld und an der Kopfzeile", async () => {
    const buyer = await freeBuyer();
    const pv = table("leadCategories").find((row) => /photovoltaik/i.test(String(row.name)))!;
    await callProcedure("leadops.saveDeliveryEndpoint", { membershipId: buyer.membershipId, categoryId: pv.id, enabled: false, method: "POST", url: "https://coop-partners.aroundhome.de/api/v2/inquiries", sourceFilterMode: "alle", sourceSupplierIds: [], fieldFilters: [], headers: [{ name: "Authorization", value: "Bearer beispiel" }], authEnabled: false, auth: null, bodyTemplate: JSON.stringify({ vorlage: "aroundhome", partner_id: "98765", product_id: "", subid: "{{lead_id}}" }), omitAutoFields: true, rotate: false, valueMappings: [] });
    const stored = table("deliveryEndpoints").find((row) => row.membershipId === buyer.membershipId)!;
    stored.headers = [{ name: "Authorization", value: "Bearer beispiel", ownPassword: true }]; // so meldet es der Server, wenn dort das eigene Passwort steht
    const view = mountIntegration(buyer.membershipId); await settle(1200); const root = view.container;
    await click(byText(root, "button", /^Photovoltaik/));
    await click(byText(root, "button", "Bearbeiten"));
    const editor = document.body.querySelector(".fixed.inset-0")!;
    expect(clean(editor.querySelector(".ig-aroundhome-key-own")?.textContent)).toBe("Im Feld „Schlüssel“ steht dein Passwort für diese Software – das hat der Browser eingesetzt. Bitte oben bei „HEADER“ die Zeile „Authorization“ löschen (oder den Schlüssel von Aroundhome neu eintippen) und speichern. Danach am besten dein Passwort ändern.");
    expect((editor.querySelector(".ig-aroundhome-key") as HTMLInputElement).getAttribute("aria-invalid")).toBe("true");
    expect(clean(editor.querySelector(".ig-header-own")?.textContent)).toBe("Hier steht dein Passwort für diese Software – das hat der Browser eingesetzt. Bitte die Zeile mit ✕ löschen (oder den Schlüssel vom Partner neu eintippen) und speichern; so geht es nicht raus.");
    // neu eingetippt: der Hinweis ist weg
    await change(editor.querySelector(".ig-aroundhome-key"), "neuer-schluessel");
    expect(editor.querySelector(".ig-aroundhome-key-own")).toBeNull(); expect(editor.querySelector(".ig-header-own")).toBeNull();
  }, 60_000);
});
