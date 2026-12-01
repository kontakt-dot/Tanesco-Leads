import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";

/**
 * Version 421 (Wunsch vom 01.12.: „Entferne wieder das mit dem Startklar“): Unter Gespräche → „Dialer & Bewertung“ → „Anbindung“ steht kein
 * Kasten „Startklar für den Live-Betrieb?“ mehr – die Seite beginnt wieder mit dem Eingang des Dialers und dem Weg eines Gesprächs.
 */
function providers(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }

describe("Version 421 – „Startklar?“ ist wieder weg", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Anbindung ohne den Kasten – der Weg eines Gesprächs steht wie vorher da", async () => {
    window.history.replaceState(null, "", "/?page=Gespräche&view=Einstellungen");
    const root = providers(<DemoApp />).container; await settle(2500);
    await until(() => Boolean(root.querySelector(".gs-flow")));
    expect(root.querySelector(".gs-flow")).toBeTruthy();
    expect(root.querySelector(".lr")).toBeNull();
    expect(root.textContent ?? "").not.toContain("Startklar");
  }, 60_000);

  it("die Vorschau kennt die Abfrage nicht mehr", async () => {
    await expect(Promise.resolve().then(() => callProcedure("leadops.liveReadiness", undefined))).rejects.toThrow();
  }, 30_000);
});
