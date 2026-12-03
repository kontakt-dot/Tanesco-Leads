import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { getStore, resetStore } from "../backend";

/**
 * Version 435 – Vorschau: Gesprächsnotizen in freien Feldern („Info“, „Kommentare“ …) gehen nicht an Kunden; auf der Lead-Seite steht an
 * solchen Feldern „bleibt intern“. Alle Namen und Texte sind erfunden.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 50) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();

describe("Version 435 – Gesprächsnotizen bleiben intern", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Lead-Seite: Felder, deren Inhalt nach Gespräch oder Opt-in klingt, tragen „bleibt intern“ – Angaben des Kunden nicht", async () => {
    const lead = table("leads").find((row) => (row.kind ?? "verkauf") === "verkauf")!;
    lead.metadata = { ...(lead.metadata ?? {}), info_feld: "Laut Telefonat: Dach 60 qm – Agent Lisa", hinweis: "Opt-in per Telefon liegt vor", kommentar: "Rückruf erwünscht ab 17 Uhr" };
    window.history.replaceState(null, "", `/?page=Leads&lead=${lead.publicId}`); const root = mount().container; await settle(1500);
    await until(() => root.querySelectorAll(".lp-tiles > div").length > 0);
    const tile = (label: string) => Array.from(root.querySelectorAll(".lp-tiles > div")).find((node) => clean(node.querySelector("dt")?.firstChild?.textContent) === label);
    for (const label of ["Info Feld", "Hinweis"]) { expect(tile(label), label).toBeTruthy(); expect(clean(tile(label)!.querySelector(".lp-internal")?.textContent), label).toBe("bleibt intern"); }
    expect(tile("Kommentar")).toBeTruthy(); expect(tile("Kommentar")!.querySelector(".lp-internal")).toBeNull();
    expect(clean(tile("Info Feld")!.querySelector("dd")?.textContent)).toContain("Dach 60 qm"); // intern bleibt der Inhalt sichtbar
  }, 30_000);
});
