import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { getStore, resetStore } from "../backend";

/**
 * Version 415 – „das passt nicht von der Ansicht her“: „Dublette bei …“ stand als zweites Etikett neben dem Status und lief in die Spalte
 * „Geliefert“. Jetzt steht die Meldung klein unter dem Status (Name des Käufers kürzt sich, ganzer Text im Tooltip). Namen sind erfundene der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const type = async (node: Element | null | undefined, value: string, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const until = async (check: () => boolean, max = 15_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

describe("Version 415 – Dubletten-Meldung in der Leads-Tabelle", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("steht klein unter dem Status – kein zweites Etikett daneben; der Tooltip zeigt die Antwort lesbar", async () => {
    const lead = table("leads").find((row) => row.status === "genehmigt" && row.kind !== "vertrieb")!; expect(lead).toBeTruthy();
    lead.metadata = { ...(lead.metadata ?? {}), partnerDuplicate: { buyerName: "Nordlicht Energie", at: new Date().toISOString(), status: 400, message: '{"status":"error","error":"4032: Sorry, we already know this lead"}' } };
    window.history.replaceState(null, "", "/?page=Leads"); const root = mount().container; await until(() => root.querySelectorAll(".lt-row[data-lead]").length > 0);
    await type(root.querySelector(".lt-search input"), String(lead.publicId));
    await until(() => Boolean(root.querySelector(`.lt-row[data-lead="${lead.publicId}"]`)) && root.querySelectorAll(".lt-row[data-lead]").length === 1);
    const row = root.querySelector<HTMLElement>(`.lt-row[data-lead="${lead.publicId}"]`)!; expect(row).toBeTruthy();
    const stack = row.querySelector<HTMLElement>(".lt-status-stack"); expect(stack).toBeTruthy();
    expect(clean(stack!.querySelector(".lt-pill-status")?.textContent)).toBe("Freigegeben");
    const note = stack!.querySelector<HTMLElement>(".lt-dup")!; expect(note).toBeTruthy();
    expect(clean(note.querySelector("b")?.textContent)).toBe("Dublette"); expect(clean(note.querySelector(".lt-dup-who")?.textContent)).toBe("· Nordlicht Energie");
    expect(note.getAttribute("title")).toBe("Nordlicht Energie kennt den Kontakt schon (Antwort: 4032: Sorry, we already know this lead). Der Lead ist frei für andere Käufer.");
    expect(row.querySelector(".lt-pill-dup")).toBeNull(); // bis v414: Etikett neben dem Status
  }, 60_000);

  it("ohne Dublette bleibt der Status allein – ohne Hülle", async () => {
    window.history.replaceState(null, "", "/?page=Leads"); const root = mount().container; await until(() => root.querySelectorAll(".lt-row[data-lead]").length > 0);
    const plain = Array.from(root.querySelectorAll<HTMLElement>(".lt-row[data-lead]")).find((item) => { const lead = table("leads").find((candidate) => candidate.publicId === item.dataset.lead); return lead && !lead.metadata?.partnerDuplicate; })!;
    expect(plain).toBeTruthy(); expect(plain.querySelector(".lt-pill-status")).toBeTruthy(); expect(plain.querySelector(".lt-status-stack")).toBeNull();
  }, 60_000);
});
