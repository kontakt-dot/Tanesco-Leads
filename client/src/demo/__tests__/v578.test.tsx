import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { resetStore } from "../backend";

/**
 * Version 578 – Handy-Bild vom 29.12., 16:30: „Der Umsatz soll unter Firmen und Plattformen stehen“. In „Ausgelieferte Leads“ steht unter „an Firmenkunden“
 * und „an Plattformen“ der Umsatz der Seite – dieselben Beträge wie die Kacheln „Umsatz aus Firmenkunden“ und „Umsatz aus Plattformen“. Zahlen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();

describe("Version 578 – Umsatz unter „an Firmenkunden“ und „an Plattformen“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("je Seite der Umsatz – derselbe Betrag wie in der Umsatz-Kachel daneben", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    const tile = (label: string) => Array.from(root.querySelectorAll<HTMLElement>(".db-rail .db-stat")).find((node) => clean(node.textContent).includes(label)) ?? null;
    await until(() => Boolean(root.querySelector(".db-split-part.is-firms .db-split-money")) && Boolean(root.querySelector(".db-split-part.is-platforms .db-split-money")));
    const firms = root.querySelector(".db-split-part.is-firms .db-split-money")!; const platforms = root.querySelector(".db-split-part.is-platforms .db-split-money")!;
    expect(clean(firms.textContent)).toMatch(/^[\d.]+,\d\d € Umsatz$/); expect(clean(platforms.textContent)).toMatch(/^[\d.]+,\d\d € Umsatz$/);
    const firmTile = tile("Umsatz aus Firmenkunden")!; const platformTile = tile("Umsatz aus Plattformen")!;
    expect(clean(firmTile.textContent)).toContain(clean(firms.querySelector("em")?.textContent));
    expect(clean(platformTile.textContent)).toContain(clean(platforms.querySelector("em")?.textContent));
    // die Zahl der Leads bleibt groß darüber
    expect(clean(root.querySelector(".db-split-part.is-firms > b")?.textContent)).toMatch(/^[\d.]+$/);
    expect(firms.getAttribute("title")).toMatch(/^Umsatz aus Firmenkunden/); expect(platforms.getAttribute("title")).toMatch(/^Umsatz aus Plattformen/);
    expect(firms.classList.contains("is-good")).toBe(clean(firms.querySelector("em")?.textContent) !== "0,00 €");
  }, 60_000);
});
