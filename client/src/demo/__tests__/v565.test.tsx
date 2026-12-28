import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import IntegrationTab from "@/components/IntegrationTab";
import MemberDetail from "@/components/MemberDetail";
import { ghlFieldWinners, ghlStaleKeys, ghlTestLines, ghlUnsaved } from "@/components/GhlEndpoint";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { update } from "../store";
import { ghlConfigOf, GHL_DEFAULT, ghlTemplateWith } from "../../../../shared/gohighlevel";

/**
 * Version 565 – GoHighLevel (Hyper): „ok plan für ghl anbindung gebe der rest der fehlt setze es jetzt auf“ (28.12., 14:44) und die Fragen von 14:55/14:56
 * („adresse zipcode straße hausnummer … beim testlead ging das nicht“, „hier sind noch diese felder leer“). Liste der Rückmeldungen über die Schnittstelle,
 * Hinweis „Noch nicht gespeichert“, alte Zuordnungen fallen weg, zwei Angaben auf einem Feld, Testlead als Dublette. Schlüssel und Nummern erfunden.
 */
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Array<Record<string, any>>>)[name];
const type = async (input: Element | null | undefined, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); await settle(200); };
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
const editor = () => document.body.querySelector(".ig-dialog")!;
const fieldFor = (label: string) => editor().querySelector(`select[aria-label="Feld bei GoHighLevel für „${label}“"]`) as HTMLSelectElement | null;
function wrap(node: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></trpc.Provider>);
}
async function freshBuyer() {
  const members = await call("leadops.listMembers") as Array<{ membershipId: number; userId: number; status: string }>;
  return members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id && !table("deliveryEndpoints").some((row) => row.membershipId === member.membershipId)) ?? members[1];
}
/** Endpoint mit der Vorlage GoHighLevel anlegen und speichern (wie Version 527) */
async function ghlEndpoint(root: HTMLElement) {
  await click(byText(root, "button", /^Photovoltaik/));
  await click(byText(root, "button", "Endpoint hinzufügen"));
  await click(editor().querySelector(".ig-ghl-template"));
  await type(editor().querySelector(".ig-ghl-location"), "loc_demo_565");
  await type(editor().querySelector(".ig-ghl-key"), "pit-demo-0000");
  await click(byText(editor(), "button", /^Speichern/), 1600);
}

describe("Version 565 – GoHighLevel: Rückmeldungen und Hinweise im Kasten", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Kasten GoHighLevel: nach „Verbindung prüfen“ „Noch nicht gespeichert“ bis zum Speichern; alte Zuordnung (affili_id) fällt weg; zwei Angaben auf „Hausart“ → Hinweis; die letzten Rückmeldungen beim Rückweg", async () => {
    const buyer = await freshBuyer(); const view = wrap(<IntegrationTab membershipId={buyer.membershipId} webhookUrl={null} />); await settle(1200); const root = view.container;
    await ghlEndpoint(root);
    // eine alte Zuordnung wie bei Hyper vom 16.12. (affili_id) – gespeichert, aber in der Liste gibt es die Angabe nicht mehr
    const endpoint = table("deliveryEndpoints").find((row) => row.membershipId === buyer.membershipId)!;
    const saved = ghlConfigOf(endpoint.bodyTemplate)!;
    update(getStore(), "deliveryEndpoints", (row) => row.id === endpoint.id, { bodyTemplate: ghlTemplateWith(endpoint.bodyTemplate, { fields: { ...saved.fields, affili_id: "cf_strom" } }) });
    cleanup(); const again = wrap(<IntegrationTab membershipId={buyer.membershipId} webhookUrl={null} />); await settle(1200);
    await click(byText(again.container, "button", /^Photovoltaik/));
    await click(Array.from(again.container.querySelectorAll("button")).find((node) => /bearbeiten/i.test(node.getAttribute("aria-label") ?? "") || clean(node.textContent) === "Bearbeiten"));
    expect(editor()).toBeTruthy();
    await click(editor().querySelector(".ig-ghl-check-button"), 1000);
    expect(clean(editor().querySelector(".ig-ghl-dropped")?.textContent)).toContain("Alte Zuordnungen entfernt – diese Angaben gibt es nicht mehr: affili_id.");
    expect(clean(editor().querySelector(".ig-ghl-unsaved")?.textContent)).toBe("Noch nicht gespeichert: Pipeline, Phase und Felder gelten erst nach „Speichern“ – auch für den Testlead.");
    // zwei Angaben auf demselben Feld (wie Gebäudetyp und Hausart bei Hyper): die zweite bekommt den Hinweis, die erste nicht
    const selects = Array.from(editor().querySelectorAll(".ig-ghl-map-row select")) as HTMLSelectElement[];
    const first = selects.find((select, index) => index >= 3 && select.value)!; const second = selects.filter((select, index) => index >= 3 && select !== first).pop()!;
    expect(first).toBeTruthy(); expect(second).toBeTruthy();
    const labelOf = (select: HTMLSelectElement) => clean(select.closest(".ig-ghl-map-row")!.querySelector("span")!.textContent).replace(/\s*\([^)]*\)$/, "");
    await act(async () => { fireEvent.change(second, { target: { value: "" } }); }); await settle(150);
    await act(async () => { fireEvent.change(second, { target: { value: first.value } }); }); await settle(200);
    expect(clean(second.closest(".ig-ghl-map-row")!.querySelector(".ig-ghl-map-taken")?.textContent)).toContain(`Geht so nicht raus: „${labelOf(first)}“ füllt dieses Feld schon.`);
    expect(first.closest(".ig-ghl-map-row")!.querySelector(".ig-ghl-map-taken")).toBeNull();
    await act(async () => { fireEvent.change(second, { target: { value: "" } }); }); await settle(150);
    expect(second.closest(".ig-ghl-map-row")!.querySelector(".ig-ghl-map-taken")).toBeNull();
    // speichern → Hinweis weg, affili_id nicht mehr in der Vorlage
    await click(byText(editor(), "button", /^Speichern/), 1600);
    const stored = ghlConfigOf(table("deliveryEndpoints").find((row) => row.id === endpoint.id)!.bodyTemplate)!;
    expect(stored.fields.affili_id).toBeUndefined(); expect(stored.fields["@plz"]).toBe("cf_zip");
    if (editor()?.querySelector(".ig-ghl-check-button")) expect(editor().querySelector(".ig-ghl-unsaved")).toBeNull();
    // Rückweg: die letzten Rückmeldungen (Vorschau: erfundene Beispiele bei Käufern mit GoHighLevel)
    const reclaim = editor().querySelector("details.ig-ghl-reclaim") as HTMLDetailsElement; reclaim.open = true; await settle(600);
    const rows = Array.from(reclaim.querySelectorAll(".rl-row")).map((node) => clean(node.textContent));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Zu prüfen"); expect(rows[0]).toContain("Reklamation angelegt – wartet auf deine Prüfung unter „Reklamationen“"); expect(rows[0]).toContain("Grund: duplikat");
    expect(rows[1]).toContain("Abgelehnt: Frist zum Reklamieren abgelaufen");
    expect(rows[2]).toContain("TEST-7KQ2MX"); expect(rows[2]).toContain("Testlead – der Rückweg klappt");
    expect(clean(reclaim.querySelector(".rl-summary")?.textContent)).toBe("Letzte 30 Tage: 3 Meldungen – 1 zu prüfen, 1 Testlead, 1 abgelehnt");
  });

  it("Kunde → Reiter „Reklamation“: „Rückmeldungen über die Schnittstelle“ – bei Käufern ohne Schnittstelle der leere Hinweis", async () => {
    const buyer = await freshBuyer(); const view = wrap(<MemberDetail membershipId={buyer.membershipId} onBack={() => {}} />); await settle(1200); const root = view.container;
    await click(byText(root, "button", /^Reklamation/), 900);
    const card = root.querySelector(".rl-card")!; expect(card).toBeTruthy();
    expect(clean(card.textContent)).toContain("Rückmeldungen über die Schnittstelle");
    expect(clean(card.querySelector(".rl-empty")?.textContent)).toContain("Noch keine Rückmeldung über die Schnittstelle.");
    expect(clean(card.textContent)).toContain("keine Kommentare, kein Token, keine Angaben aus dem Lead");
  });

  it("Helfer: alte Zuordnungen, wer ein Feld füllt, ungespeichert, Testlead als Dublette", () => {
    const config = { ...GHL_DEFAULT, location_id: "loc", pipeline_id: "p", stage_id: "s", lead_number_field: "cf_nr", fields: { hausart: "cf_haus", gebaeudetyp: "cf_haus", affili_id: "cf_a", "@plz": "cf_zip" } };
    expect(ghlStaleKeys(config, { answers: [{ key: "hausart", label: "Hausart" }, { key: "gebaeudetyp", label: "Gebäudetyp" }] })).toEqual(["affili_id"]);
    expect(ghlStaleKeys(config, { answers: [] })).toEqual([]); // ohne Angaben nichts entfernen
    expect(Object.fromEntries(ghlFieldWinners(config))).toEqual({ cf_haus: "hausart", cf_a: "affili_id", cf_zip: "@plz" });
    expect(ghlUnsaved(config, config)).toBe(false); expect(ghlUnsaved({ ...config, fields: { ...config.fields, wallbox: "cf_w" } }, config)).toBe(true); expect(ghlUnsaved(config, null)).toBe(true);
    const duplicate = ghlTestLines(409, JSON.stringify({ duplicate: true, steps: [{ step: "suche", status: 200, ok: true }] }));
    expect(duplicate.title).toContain("so sieht eine Dublette aus");
    expect(duplicate.lines.join(" ")).toContain("Um die Felder neu zu prüfen: diesen Kontakt in GoHighLevel löschen und noch einmal „Testlead senden“.");
    expect(ghlTestLines(201, JSON.stringify({ steps: [{ step: "kontakt", status: 201, ok: true }] })).lines.join(" ")).not.toContain("löschen");
  });
});
