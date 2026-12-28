import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";

/**
 * Version 535 – Wunsch vom 21.12., 20:08: „… mach dort das Profilbild rein, welches ich auch sowieso bei Kunden angelegt habe“.
 * Alle Namen und Bilder sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const DOT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAIXRFWHRDb21tZW50AEJlaXNwaWVsYmlsZCBkZXIgVm9yc2NoYXUtPRUmAAAAQ0lEQVR42mNgYGAQEBBQUFAwMDBwcHAICAhISEgoKChoaGiYMGHCggULNmzYcODAgQsXLjx48ODDhw8MoxpGNQxfDQBupWgQanZnuwAAAABJRU5ErkJggg=="; // 16×16 Verlauf (erfunden) – mindestens 100 Byte wie beim Hochladen verlangt

describe("Version 535 – Profilbilder in „Ausgelieferte Leads“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("hat der Kunde unter „Kunden“ ein Profilbild, steht es vor seinem Namen – die anderen behalten ihr Kürzel; der Text bleibt gleich", async () => {
    const listed = await call("leadops.listMembers", {}); const members = (Array.isArray(listed) ? listed : listed.members ?? listed.rows ?? []) as Array<Record<string, any>>;
    const target = members.find((row) => /Nordlicht/i.test(`${row.company ?? ""} ${row.name ?? ""}`)); expect(target, "Nordlicht Energie unter „Kunden“").toBeTruthy();
    await call("leadops.setMemberAvatar", { membershipId: target!.membershipId, dataUrl: DOT });
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    // v570: die Kunden stehen in ihren Umsatz-Kacheln – das Bild dort vor dem Namen
    await until(() => Boolean(root.querySelector(".db-rail .db-cust-row img.db-cust-pic")));
    const rows = Array.from(root.querySelectorAll<HTMLElement>(".db-rail .db-cust-row"));
    const withPicture = rows.filter((row) => row.querySelector("img.db-cust-pic"));
    expect(withPicture.map((row) => clean(row.querySelector(".db-cust-name")?.textContent))).toEqual(["Nordlicht Energie"]);
    expect(withPicture[0].querySelector<HTMLImageElement>("img.db-cust-pic")!.getAttribute("src")).toBeTruthy();
    expect(withPicture[0].dataset.mono).toBe("NE"); // das Kürzel bleibt darunter (falls das Bild nicht lädt)
    expect(clean(withPicture[0].textContent).startsWith("Nordlicht Energie")).toBe(true); // das Bild bringt keinen Text
  }, 60_000);
});
