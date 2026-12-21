import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { resetStore } from "../backend";

/**
 * Version 532 – Wunsch vom 21.12., 16:17 (Angebot an Ergoflix als PDF): „Ich will, dass du bei uns in der Vertragsvorlage auch das hier als Vertrag anlegst,
 * wie gesagt, für Ergoflix.“ Alle Namen und Zahlen der Vorschau sind erfunden; die Vorlage selbst nennt keine Personen und keine Bankverbindung.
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

describe("Version 532 – Vertragsvorlage „Ergoflix – Testphase Rollator & Elektrorollstuhl“", () => {
  beforeEach(() => { cleanup(); resetStore(); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); resetStore(); });

  it("Karte unter „Vorlagen“ (mitgeliefert) – „Vertrag daraus“ startet mit der Testphase, alle Angaben vorbelegt", async () => {
    const root = await open("page=Verträge", 1400);
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".vt-head-actions .dashboard-segments button")).find((node) => /^Vorlagen/.test(node.textContent ?? "")));
    expect(Array.from(root.querySelectorAll<HTMLElement>(".vt-tpl[data-kind]")).map((node) => node.dataset.kind)).toEqual(["leadliefervertrag", "testphase", "waermekraft", "ergoflix", "leer"]);
    const card = root.querySelector<HTMLElement>('.vt-tpl[data-kind="ergoflix"]')!;
    expect(clean(card.querySelector(".vt-tpl-name strong")?.textContent)).toBe("Ergoflix – Testphase Rollator & Elektrorollstuhl");
    expect(clean(card.querySelector(".vt-tag")?.textContent)).toBe("mitgeliefert");
    expect(clean(card.querySelector(".vt-tpl-hint")?.textContent)).toContain("bis zu 100 Rollator-Leads zu 30 € netto, dazu 20 Elektrorollstuhl-Leads kostenlos");
    await click(byText(card, "button", "Vertrag daraus"), 1200);
    expect(clean(root.querySelector("h1")?.textContent)).toBe("Neuer Vertrag");
    const title = Array.from(root.querySelectorAll<HTMLLabelElement>(".ct-field")).find((node) => clean(node.querySelector("span")?.textContent) === "Titel")?.querySelector("input");
    expect(title?.value).toBe("Testphase Rollator- und Elektrorollstuhl-Leads");
    // offen sind nur Kunde, E-Mail und Unterschrift – Menge, Preis, Zeitraum, Höchstbetrag und Gerichtsstand sind vorbelegt
    expect(Array.from(root.querySelectorAll(".vd-todo li")).map((node) => clean(node.textContent)).filter((item) => !/Kunde|E-Mail|unterschreiben/i.test(item))).toEqual([]);
    const text = clean(root.textContent);
    expect(text).toContain("Der Kunde erhält keine Gesprächsaufnahmen, keine Gesprächsinhalte, keinen Einwilligungsnachweis und keine Angaben zu den Mitarbeitern des Anbieters.");
    expect(text).toContain("Art. 6 Abs. 1 lit. a und Art. 9 Abs. 2 lit. a DSGVO");
  }, 60_000);
});
