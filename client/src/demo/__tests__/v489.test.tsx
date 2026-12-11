import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 489 – Verträge (Wünsche vom 11.12.): „Ich komme beim Vertrag gar nicht mehr zurück, wenn ich etwas rückgängig machen will … auch Sachen,
 * die man löscht“ → Rückgängig / Wiederholen im Editor, Meldung „… entfernt“ mit „Rückgängig“. „Wenn ich Kunden auswähle, dass es nicht nur die
 * Leads sind, sondern auch die Kunden“ → Kunden (Käufer) oben in der Suche. Wärmekraft-Vorlage: Abrechnung alle zwei Wochen.
 * Alle Namen und Angaben sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

/** Neuer Vertrag aus der Vorlage „Wärmekraft – Wärmepumpen-Leads“ */
async function openWaermekraftDraft() {
  const root = await open("page=Verträge", 1400);
  await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".vt-head-actions .dashboard-segments button")).find((node) => /^Vorlagen/.test(node.textContent ?? "")));
  const card = root.querySelector<HTMLElement>('.vt-tpl[data-kind="waermekraft"]')!; expect(card).toBeTruthy();
  expect(clean(card.querySelector(".vt-tpl-hint")?.textContent)).toContain("Abrechnung alle zwei Wochen mit 7 Tagen Zahlungsziel");
  await click(byText(card, "button", "Vertrag daraus"), 1200);
  expect(clean(root.querySelector("h1")?.textContent)).toBe("Neuer Vertrag");
  return root;
}
const titleInput = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLLabelElement>(".ct-field")).find((node) => clean(node.querySelector("span")?.textContent) === "Titel")!.querySelector("input")!;
const headings = (root: ParentNode) => Array.from(root.querySelectorAll(".vd-sheet .vd-block.is-heading")).map((node) => clean(node.textContent));

describe("Version 489 – Verträge: Rückgängig, Kunden als Vertragspartner, Wärmekraft alle zwei Wochen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v489.1 Rückgängig und Wiederholen: Titel ändern und zurück; gelöschter Baustein kommt über den Knopf und über die Meldung zurück – an seine Stelle", async () => {
    const root = await openWaermekraftDraft();
    const undo = () => root.querySelector<HTMLButtonElement>(".vd-history .vd-undo")!; const redo = () => root.querySelector<HTMLButtonElement>(".vd-history .vd-redo")!;
    expect(clean(undo().textContent)).toBe("Rückgängig"); expect(redo().getAttribute("aria-label")).toBe("Wiederholen");
    expect(undo().disabled).toBe(true); expect(redo().disabled).toBe(true);
    // Titel ändern → Rückgängig → Wiederholen
    await act(async () => { fireEvent.change(titleInput(root), { target: { value: "Rahmenvertrag Wärmekraft 2027" } }); }); await settle(200);
    expect(undo().disabled).toBe(false);
    await click(undo(), 300); expect(titleInput(root).value).toBe("Rahmenvertrag Wärmepumpen-Leads"); expect(redo().disabled).toBe(false);
    await click(redo(), 300); expect(titleInput(root).value).toBe("Rahmenvertrag Wärmekraft 2027");
    // Strg+Z außerhalb von Textfeldern nimmt auch zurück
    await act(async () => { fireEvent.keyDown(document.body, { key: "z", ctrlKey: true }); }); await settle(300);
    expect(titleInput(root).value).toBe("Rahmenvertrag Wärmepumpen-Leads");
    // Baustein „§ 5 Vergütung und Abrechnung“ entfernen → Knopf „Rückgängig“ holt ihn an dieselbe Stelle zurück
    const before = headings(root); const index = before.findIndex((text) => text.includes("§ 5 Vergütung und Abrechnung")); expect(index).toBeGreaterThan(0);
    const block = () => Array.from(root.querySelectorAll<HTMLElement>(".vd-sheet .vd-block.is-heading")).find((node) => clean(node.textContent).includes("§ 5 Vergütung und Abrechnung"));
    await click(block()!.querySelector(".vd-tools .is-danger"), 400);
    expect(block()).toBeUndefined();
    const toast = () => Array.from(document.querySelectorAll<HTMLElement>("[data-sonner-toast]")).find((node) => clean(node.textContent).includes("Überschrift entfernt."));
    await until(() => Boolean(toast())); expect(toast()).toBeTruthy();
    await click(undo(), 300);
    expect(headings(root)).toEqual(before);
    // noch einmal entfernen, dann etwas anderes ändern – „Rückgängig“ in der Meldung holt genau diesen Baustein zurück
    await click(block()!.querySelector(".vd-tools .is-danger"), 400);
    await act(async () => { fireEvent.change(titleInput(root), { target: { value: "Rahmenvertrag – Fassung 2" } }); }); await settle(200);
    const action = await (async () => { await until(() => Boolean(toast()?.querySelector("button"))); return Array.from(toast()?.querySelectorAll<HTMLButtonElement>("button") ?? []).find((node) => clean(node.textContent) === "Rückgängig"); })();
    await click(action, 400);
    expect(headings(root)).toEqual(before); expect(titleInput(root).value).toBe("Rahmenvertrag – Fassung 2");
    // im Vertrag steht jetzt „alle zwei Wochen“
    expect(clean(root.querySelector(".vd-sheet")?.textContent)).toContain("Der Anbieter rechnet alle zwei Wochen ab: jeden zweiten Montag für die Leads der beiden Vorwochen");
    expect(clean(root.querySelector(".vd-sheet")?.textContent)).not.toContain("wöchentlich");
  });

  it("v489.2 Kunde wählen: oben die angelegten Kunden (Käufer) mit Rechnungsanschrift, darunter die Kontakte aus den Leads", async () => {
    const created = await call("leadops.createMember", { firstName: "Klara", lastName: "Vorlage", email: "klara.vorlage@beispiel.example", password: "Vertrag-2026!x", kind: "benutzer", status: "aktiv", company: "Heizwerk Beispiel GmbH", billingStreet: "Musterweg 5", billingPostalCode: "60311", billingCity: "Frankfurt am Main" });
    expect(table("memberships").find((item) => item.id === created.membershipId)?.partnerType).toBe("käufer");
    // ein deaktivierter Kunde steht nicht in der Liste
    const old = await call("leadops.createMember", { firstName: "Otto", lastName: "Alt", email: "otto.alt@beispiel.example", password: "Vertrag-2026!y", kind: "benutzer", status: "inaktiv", company: "Heizwerk Alt GmbH" });
    expect(table("memberships").find((item) => item.id === old.membershipId)?.status).toBe("deaktiviert");
    const options = await call("leadops.contractCustomerOptions", { query: "Heizwerk" });
    expect(options).toEqual([{ id: created.membershipId, company: "Heizwerk Beispiel GmbH", name: "Klara Vorlage", email: "klara.vorlage@beispiel.example", place: "60311 Frankfurt am Main" }]);
    const root = await openWaermekraftDraft();
    const parties = root.querySelector<HTMLElement>(".vd-sheet .vd-block.is-parties")!; expect(parties).toBeTruthy();
    await click(parties, 500);
    const input = root.querySelector<HTMLInputElement>(".ct-picker-input input")!; expect(input.getAttribute("aria-label")).toBe("Kunde suchen – Kunden und Kontakte");
    await act(async () => { fireEvent.focus(input); fireEvent.change(input, { target: { value: "Heizwerk" } }); }); await settle(900);
    await until(() => Boolean(root.querySelector(".ct-picker-list .is-customer")));
    const groups = Array.from(root.querySelectorAll(".ct-picker-list .ct-picker-group")).map((node) => clean(node.textContent));
    expect(groups[0]).toBe("Kunden");
    const customer = root.querySelector<HTMLElement>(".ct-picker-list .is-customer button")!;
    expect(clean(customer.textContent)).toContain("Heizwerk Beispiel GmbH");
    await click(customer, 700);
    const value = (label: string) => Array.from(root.querySelectorAll<HTMLLabelElement>(".vd-parties-edit .ct-field")).find((node) => clean(node.querySelector("span")?.textContent) === label)?.querySelector("input")?.value;
    expect([value("Firma"), value("Ansprechpartner"), value("E-Mail"), value("Straße und Nr."), value("PLZ und Ort")]).toEqual(["Heizwerk Beispiel GmbH", "Klara Vorlage", "klara.vorlage@beispiel.example", "Musterweg 5", "60311 Frankfurt am Main"]);
    expect(root.querySelector(".ct-picker-linked")).toBeNull(); // ein Kunde füllt nur aus – verknüpft wird nur ein Kontakt aus den Leads
    // Rückgängig nimmt auch das Übernehmen zurück
    await click(root.querySelector(".vd-history .vd-undo"), 400);
    expect(value("Firma")).toBe("");
  });
});
