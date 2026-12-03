import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";

/**
 * Version 434 – Vorschau: „ich will, dass man bei den Kunden auswählen kann, um welche Art von Kunden es sich handelt – also im Menüpunkt Kunden“.
 * Unter Kunden → Stammdaten: Art des Kunden – Automatisch, Firmenkunde oder Plattform. Alle Namen der Vorschau sind erfunden.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 50) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Member = { membershipId: number; userId: number; company: string | null; name: string | null; partnerType: string; role: string; customerKind: "firma" | "plattform" | null };
const members = async () => (await call("leadops.listMembers")) as Member[];
const kindIn = async (name: string) => ((await call("leadops.dashboardCustomers")).customers as Array<{ name: string; kind: string }>).find((row) => row.name === name || row.name.startsWith(`${name} · `))?.kind;

describe("Version 434 – Art des Kunden", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("die Vorschau rechnet wie der Server: automatisch erkannt, die eigene Wahl gilt im Kunden-Filter und in der Kundenliste, leer = wieder automatisch", async () => {
    const list = await members();
    const firm = list.find((row) => row.partnerType === "käufer" && row.customerKind === "firma" && row.company)!; expect(firm).toBeTruthy();
    expect(list.filter((row) => row.partnerType !== "käufer").every((row) => row.customerKind === null)).toBe(true); // Team hat keine Art
    expect((await call("leadops.getMemberDetail", { membershipId: firm.membershipId })).customerKindAuto).toBe("firma");
    expect(await kindIn(firm.company!)).toBe("firma");
    await call("leadops.updateMemberProfile", { membershipId: firm.membershipId, customerKind: "plattform" });
    expect((await members()).find((row) => row.membershipId === firm.membershipId)?.customerKind).toBe("plattform"); expect(await kindIn(firm.company!)).toBe("plattform");
    const detail = await call("leadops.getMemberDetail", { membershipId: firm.membershipId }); expect(detail.settings.customerKind).toBe("plattform"); expect(detail.customerKindAuto).toBe("firma");
    await call("leadops.updateMemberProfile", { membershipId: firm.membershipId, customerKind: null });
    expect(await kindIn(firm.company!)).toBe("firma"); expect((await call("leadops.getMemberDetail", { membershipId: firm.membershipId })).settings.customerKind).toBeNull();
  }, 30_000);

  it("Stammdaten: Feld „Art des Kunden“ – Automatisch (mit dem Erkannten), Firmenkunde, Plattform; Speichern ändert die Angabe oben auf der Seite", async () => {
    const firm = (await members()).find((row) => row.partnerType === "käufer" && row.customerKind === "firma" && row.company)!;
    window.history.replaceState(null, "", `/?page=Kunden&member=${firm.membershipId}`); const root = mount().container; await settle(800);
    await until(() => Boolean(root.querySelector('select[aria-label="Art des Kunden"]')));
    const select = root.querySelector<HTMLSelectElement>('select[aria-label="Art des Kunden"]')!;
    expect(Array.from(select.options).map((option) => clean(option.textContent))).toEqual(["Automatisch – Firmenkunde", "Firmenkunde", "Plattform"]); expect(select.value).toBe("");
    const chip = () => clean(root.querySelector(".md-chip-kind")?.textContent); expect(chip()).toBe("Firmenkunde");
    await act(async () => { fireEvent.change(select, { target: { value: "plattform" } }); }); await settle(200);
    await act(async () => { fireEvent.click(Array.from(root.querySelectorAll<HTMLButtonElement>(".md-savebar button")).find((button) => clean(button.textContent) === "Speichern")!); }); await settle(900);
    await until(() => chip() === "Plattform"); expect(chip()).toBe("Plattform");
    expect((await members()).find((row) => row.membershipId === firm.membershipId)?.customerKind).toBe("plattform");
  }, 45_000);
});
