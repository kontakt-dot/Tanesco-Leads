import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { getStore, resetStore } from "../backend";

/**
 * Version 463 – Frage vom 09.12.: „Ich habe ausgewählt, dass die Einarbeitung nur für Wattfox gelten soll – wieso werden hier beide Kampagnen
 * angezeigt?“ Eine früher auf der Karte gewählte Kampagne (im Browser gemerkt) blieb als Knopf mit „0“ stehen, auch wenn sie nicht (mehr) zur
 * Einarbeitung gehört. Namen erfunden.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

describe("Version 463 – Einarbeitung zeigt nur ihre Kampagnen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("eine gemerkte Kampagne außerhalb der Einarbeitung fällt weg – es bleiben nur die Kampagnen der Einarbeitung", async () => {
    const config = table("callQaConfigs")[0]; Object.assign(config, { trainingMode: true, trainingSince: new Date(Date.now() - 3_600_000), trainingCampaigns: ["Wattfox"] });
    for (const row of table("callRecords")) if (row.decision === "pruefen" && row.decidedBy === "automatisch") row.decidedBy = "manuell";
    const rows = table("callRecords").filter((row) => row.status === "bewertet" && !["test", "datei", "link"].includes(row.provider)).slice(0, 3);
    rows.forEach((row, index) => Object.assign(row, { campaign: index < 2 ? "Wattfox" : "Golden Leads", decision: "pruefen", decidedBy: "automatisch", aiDecision: "freigegeben", createdAt: new Date(), reviewedAt: null, reviewedByUserId: null }));
    window.localStorage.setItem("tanesco.einarbeitung.kampagne", "Golden Leads"); // früher gewählt, gehört nicht zur Einarbeitung
    window.history.replaceState(null, "", "/?page=Gespräche"); const view = renderApp(); await settle(3000);
    const root = view.container; await until(() => Boolean(root.querySelector(".tr-scope")));
    await settle(1500);
    expect(clean(root.querySelector(".tr-scope")?.textContent)).toBe("nur für „Wattfox“");
    const chips = Array.from(root.querySelectorAll(".tr-campaigns button")).map((node) => clean(node.textContent));
    expect(chips.some((text) => text.startsWith("Golden Leads"))).toBe(false);
    expect(window.localStorage.getItem("tanesco.einarbeitung.kampagne")).toBeNull();
    expect(clean(root.querySelector(".tr-lead")?.textContent)).toContain("2 Gespräche warten");
  }, 60_000);
});
