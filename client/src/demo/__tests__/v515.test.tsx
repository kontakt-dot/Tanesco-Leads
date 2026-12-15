import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { getStore, resetStore } from "../backend";

/**
 * Version 515 – ergoflix anbinden (Wunsch vom 15.12., 13:29: „kannst du alles bauen ohne dass ich was machen muss?“).
 * Hier in der Vorschau: Kunden → „ergoflix einrichten“ – Adresse, Preis und Ansprechpartner eintragen, ein Klick legt Kategorien, Kunde, Auslieferungen
 * (erst aus) und Schnittstellen an; Testlead mit passenden Beispielwerten; Auslieferungen einschalten. Alle Namen und Adressen sind erfunden.
 */
let queryClient: QueryClient;
function renderApp() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
const write = async (field: HTMLInputElement | null, value: string) => { expect(field).toBeTruthy(); await act(async () => { fireEvent.change(field!, { target: { value } }); }); await settle(100); };
const HOOK = "https://hook.beispiel.invalid/ergoflix-v515";

async function fillAndRun(root: HTMLElement, overrides: Partial<Record<"url" | "price" | "first" | "last" | "mail", string>> = {}) {
  await write(root.querySelector<HTMLInputElement>(".ef-url"), overrides.url ?? HOOK);
  await write(root.querySelector<HTMLInputElement>(".ef-price"), overrides.price ?? "45");
  await write(root.querySelector<HTMLInputElement>(".ef-first"), overrides.first ?? "Max");
  await write(root.querySelector<HTMLInputElement>(".ef-last"), overrides.last ?? "Muster");
  await write(root.querySelector<HTMLInputElement>(".ef-mail"), overrides.mail ?? "kontakt@beispiel.invalid");
  await click(root.querySelector(".ef-run"), 1500);
}

describe("Version 515 – ergoflix einrichten", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("ein Klick legt Kategorien, Kunde, Auslieferungen (aus) und Schnittstellen an – Testlead mit Beispielwerten, dann einschalten", async () => {
    const root = await open("page=Kunden"); await until(() => Boolean(root.querySelector(".ef-open")));
    await click(root.querySelector(".ef-open"), 400);
    const dialog = root.ownerDocument.querySelector<HTMLElement>(".ef-setup")!; expect(dialog).toBeTruthy();
    expect(clean(dialog.querySelector("h2")?.textContent)).toBe("ergoflix einrichten");
    await fillAndRun(dialog);
    await until(() => Boolean(dialog.querySelector(".ef-steps")));
    const steps = Array.from(dialog.querySelectorAll(".ef-steps li")).map((node) => clean(node.textContent));
    // die Vorschau hat beide Kategorien schon (mit eigenen Feldern) – die Felder von ergoflix kommen dazu
    expect(steps[0]).toMatch(/^Lead-Kategorie „Elektrorollstühle“ – \d+ Felder von ergoflix ergänzt – aktualisiert$/);
    expect(steps[1]).toMatch(/^Lead-Kategorie „Rollatoren“ – \d+ Felder von ergoflix ergänzt – aktualisiert$/);
    expect(steps.slice(2)).toEqual([
      "Kunde „ergoflix Group GmbH“ mit Zugang (Willkommensmail geht raus) – neu angelegt",
      "Auslieferung „ergoflix Elektrorollstühle“ (45,00 € je Lead, ohne Obergrenze) – neu angelegt",
      "Auslieferung „ergoflix Rollatoren“ (45,00 € je Lead, ohne Obergrenze) – neu angelegt",
      "Schnittstelle für „Elektrorollstühle“ (Vorlage ergoflix, exklusiv, 3 Versuche im Abstand von 5 Minuten) – neu angelegt",
      "Schnittstelle für „Rollatoren“ (Vorlage ergoflix, exklusiv, 3 Versuche im Abstand von 5 Minuten) – neu angelegt",
    ]);
    expect(dialog.textContent).not.toContain(HOOK); // die Adresse von ergoflix ist vertraulich
    const categories = table("leadCategories").filter((row) => ["Elektrorollstühle", "Rollatoren"].includes(row.name));
    expect(categories).toHaveLength(2);
    for (const category of categories) expect(table("categoryFields").filter((row) => row.categoryId === category.id).map((row) => row.fieldKey)).toEqual(expect.arrayContaining(["groesse", "gewicht_kg", "geburtsdatum", "pflegegrad", "rezept_krankenkasse", "probefahrt_gewuenscht", "modelle_schulung", "versicherung", "krankenkasse"]));
    expect(table("users").filter((row) => row.company === "ergoflix Group GmbH")).toHaveLength(1);
    const orders = table("orders").filter((row) => String(row.buyerName).startsWith("ergoflix"));
    expect(orders.map((row) => [row.name, row.status])).toEqual([["ergoflix Elektrorollstühle", "pausiert"], ["ergoflix Rollatoren", "pausiert"]]);
    const endpoints = table("deliveryEndpoints").filter((row) => row.url === HOOK);
    expect(endpoints.map((row) => [row.retryPolicy, row.method, row.enabled, row.omitAutoFields])).toEqual([["kurz", "POST", true, true], ["kurz", "POST", true, true]]);
    // Testlead an die Elektrorollstühle
    const firstTest = dialog.querySelector(".ef-test")!;
    await click(buttonWith(firstTest, "Testlead senden"), 1200);
    await until(() => clean(firstTest.textContent).includes("Angekommen"));
    expect(clean(firstTest.textContent)).toContain("Angekommen (HTTP 200)");
    const sent = JSON.parse(firstTest.querySelector("pre")!.textContent!);
    expect(sent).toMatchObject({ groesse: "175", gewicht_kg: "80", geburtsdatum: "14.03.1952", rezept_krankenkasse: "Ja", modelle_schulung: "Ja", wheelchair_type: "Elektrorollstuhl", exclusive: "true", price: "0.00" });
    expect(sent.cancel_link).toMatch(/\?page=Leads&lead=TEST-[A-Z0-9]{6}$/);
    // nach dem OK von ergoflix: einschalten
    expect(clean(dialog.querySelector(".ef-live")?.textContent)).toContain("Noch aus: Es geht kein echter Lead an ergoflix.");
    await click(buttonWith(dialog, "Auslieferungen einschalten"), 1200);
    expect(table("orders").filter((row) => String(row.buyerName).startsWith("ergoflix")).map((row) => row.status)).toEqual(["aktiv", "aktiv"]);
    expect(clean(dialog.querySelector(".ef-live")?.textContent)).toContain("Die Auslieferungen laufen");
  }, 60_000);

  it("prüft die Angaben und legt beim zweiten Mal nichts doppelt an", async () => {
    const root = await open("page=Kunden"); await until(() => Boolean(root.querySelector(".ef-open")));
    await click(root.querySelector(".ef-open"), 400);
    let dialog = root.ownerDocument.querySelector<HTMLElement>(".ef-setup")!;
    await fillAndRun(dialog, { url: "" });
    expect(clean(dialog.querySelector(".ef-error")?.textContent)).toBe("Bitte die Adresse von ergoflix eintragen (aus ihrer Beschreibung, beginnt mit https://).");
    expect(table("users").some((row) => row.company === "ergoflix Group GmbH")).toBe(false); // nichts angelegt
    await fillAndRun(dialog);
    await until(() => Boolean(dialog.querySelector(".ef-steps")));
    await click(buttonWith(dialog, "Fertig"), 400);
    await click(root.querySelector(".ef-open"), 400);
    dialog = root.ownerDocument.querySelector<HTMLElement>(".ef-setup")!;
    await fillAndRun(dialog);
    await until(() => Boolean(dialog.querySelector(".ef-steps")));
    expect(Array.from(dialog.querySelectorAll(".ef-steps li")).map((node) => clean(node.textContent).replace(/^.* – /, ""))).toEqual(["war schon da", "war schon da", "war schon da", "war schon da", "war schon da", "aktualisiert", "aktualisiert"]);
    expect(table("leadCategories").filter((row) => row.name === "Rollatoren")).toHaveLength(1);
    expect(table("users").filter((row) => row.company === "ergoflix Group GmbH")).toHaveLength(1);
    expect(table("deliveryEndpoints").filter((row) => row.url === HOOK)).toHaveLength(2);
    expect(dialog.querySelector(".ef-access")).toBeNull(); // kein neuer Zugang – kein Passwort
  }, 60_000);
});
