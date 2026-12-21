import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntegrationTab from "@/components/IntegrationTab";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { ghlConfigOf } from "../../../../shared/gohighlevel";

/**
 * Version 527 – Hyper (GoHighLevel), Wünsche vom 21.12.: „Wir müssen halt Postleitzahl zu Zip-Code machen. Straße, Hausnummer zu Street-Number“,
 * alle Angaben von OnDialer zuordnen, feste Werte (telefonischqualifiziert = ja, anfragenart = privat). Im nachgestellten GoHighLevel der Vorschau gibt es
 * dafür die Felder wie bei Hyper. Schlüssel und Nummern erfunden.
 */
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
/** v527 – Hyper (GoHighLevel): PLZ, Straße und feste Werte in der Vorlage – wie Version 519, mit den Feldern von Hyper im nachgestellten GoHighLevel */
function mountIntegration(membershipId: number) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><IntegrationTab membershipId={membershipId} webhookUrl={null} /></QueryClientProvider></trpc.Provider>);
}
const type = async (input: Element | null | undefined, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); await settle(200); };
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
const table = (name: string) => (getStore().tables as unknown as Record<string, Array<Record<string, any>>>)[name];
const editor = () => document.body.querySelector(".ig-dialog")!;
const fieldFor = (label: string) => editor().querySelector(`select[aria-label="Feld bei GoHighLevel für „${label}“"]`) as HTMLSelectElement | null;

describe("Version 527 – Hyper: PLZ, Straße und feste Werte bei GoHighLevel", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("nach „Verbindung prüfen“: PLZ → zip_code, Straße → street_no, feste Werte vorgeschlagen; ändern, entfernen, hinzufügen, ohne Notiz – gespeichert", async () => {
    const members = await call("leadops.listMembers") as Array<{ membershipId: number; userId: number; status: string }>;
    const buyer = members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id && !table("deliveryEndpoints").some((row) => row.membershipId === member.membershipId)) ?? members[1];
    // wie bei Hyper (Wunsch vom 16.12.): nur Dubletten, nur innerhalb eines Tages
    await call("leadops.updateMemberClaimSettings", { membershipId: buyer.membershipId, reclamationPeriodHours: 24, autoAcceptApiClaims: false, blockedClaimCategoryIds: [], excludedClaimReasonIds: table("reclamationReasons").filter((row) => row.name !== "Dublette").map((row) => row.id) });
    const view = mountIntegration(buyer.membershipId); await settle(1200); const root = view.container;
    await click(byText(root, "button", /^Photovoltaik/));
    await click(byText(root, "button", "Endpoint hinzufügen"));
    await click(editor().querySelector(".ig-ghl-template"));
    expect(clean(editor().querySelector(".ig-ghl-note")!.textContent)).toContain("Auch nie dabei: das Freitextfeld „Info“ vom Dialer (Notizen aus dem Gespräch).");
    await type(editor().querySelector(".ig-ghl-location"), "loc_demo_527");
    await type(editor().querySelector(".ig-ghl-key"), "pit-demo-0000");
    await click(byText(editor(), "button", /^Speichern/), 1600);
    await click(editor().querySelector(".ig-ghl-check-button"), 1000);
    // die Liste beginnt mit den Kontaktdaten – PLZ und Straße schon zugeordnet, Ort nicht (Hyper hat kein Feld dafür)
    const rows = Array.from(editor().querySelectorAll(".ig-ghl-map-row")).map((row) => clean(row.querySelector("span")!.textContent));
    expect(rows.slice(0, 3)).toEqual(["PLZ (aus den Kontaktdaten)", "Straße und Hausnummer (aus den Kontaktdaten)", "Ort (aus den Kontaktdaten)"]);
    expect(rows.some((row) => /^Info\b/.test(row))).toBe(false);
    expect(fieldFor("PLZ (aus den Kontaktdaten)")!.value).toBe("cf_zip");
    expect(fieldFor("Straße und Hausnummer (aus den Kontaktdaten)")!.value).toBe("cf_street_no");
    expect(fieldFor("Ort (aus den Kontaktdaten)")!.value).toBe("");
    expect(clean(fieldFor("Ort (aus den Kontaktdaten)")!.options[0].textContent)).toBe("– nur in der Anschrift –");
    expect(fieldFor("Stromverbrauch")!.value).toBe("cf_strom"); // wie bisher
    // feste Werte: vorgeschlagen, weil es die Felder gibt
    const fixedRows = () => Array.from(editor().querySelectorAll(".ig-ghl-fixed-row")).map((row) => [clean(row.querySelector("span")!.textContent), (row.querySelector(".ig-ghl-fixed-value") as HTMLInputElement).value]);
    expect(fixedRows()).toEqual([["telefonischqualifiziert", "ja"], ["anfragenart", "privat"]]);
    expect(clean(editor().querySelector(".ig-ghl-fixed summary")!.textContent)).toBe("Feste Werte – 2 Felder, bei jedem Lead gleich");
    // ändern (Leerzeichen beim Tippen bleiben), entfernen, hinzufügen
    await type(editor().querySelector('input[aria-label="Fester Wert für „anfragenart“"]'), "privat ");
    expect(fixedRows()[1]).toEqual(["anfragenart", "privat "]);
    await click(editor().querySelector(".ig-ghl-fixed-row .ig-ghl-fixed-remove"), 300);
    expect(fixedRows()).toEqual([["anfragenart", "privat "]]);
    await type(editor().querySelector(".ig-ghl-fixed-add"), "cf_heizung");
    expect(fixedRows()).toEqual([["anfragenart", "privat "], ["Aktuelles Heizsystem", ""]]);
    expect(editor().querySelector('input[aria-label="Fester Wert für „Aktuelles Heizsystem“"]')!.getAttribute("aria-invalid")).toBe("true");
    await type(editor().querySelector('input[aria-label="Fester Wert für „Aktuelles Heizsystem“"]'), "Gas");
    // ohne Notiz: der Hinweis sagt, dass nur zugeordnete Angaben mitgehen
    await click(editor().querySelector(".ig-ghl-notiz"), 300);
    expect(clean(editor().querySelector(".ig-ghl-map-hint")!.textContent)).toContain("Ohne Notiz geht nur mit, was hier ein eigenes Feld hat.");
    expect(clean(fieldFor("Stromverbrauch")!.options[0].textContent)).toBe("– nicht senden –");
    await click(byText(editor(), "button", /^Speichern/), 1600);
    const saved = ghlConfigOf(table("deliveryEndpoints").find((row) => row.membershipId === buyer.membershipId)!.bodyTemplate)!;
    expect(saved.fields).toMatchObject({ "@plz": "cf_zip", "@strasse": "cf_street_no", stromverbrauch: "cf_strom" });
    expect(saved.fields["@ort"]).toBeUndefined();
    expect(saved.fixed).toEqual({ cf_anfragenart: "privat ", cf_heizung: "Gas" });
    expect(saved.notiz).toBe(false);
    expect(clean(editor().querySelector(".ig-ghl-saved")!.textContent)).toMatch(/Angaben in eigenen Feldern, 2 feste Werte\.$/);
    // noch einmal prüfen: die entfernten festen Werte werden nicht wieder vorgeschlagen
    await click(editor().querySelector(".ig-ghl-check-button"), 1000);
    expect(fixedRows()).toEqual([["anfragenart", "privat "], ["Aktuelles Heizsystem", "Gas"]]);
  }, 60_000);
});
