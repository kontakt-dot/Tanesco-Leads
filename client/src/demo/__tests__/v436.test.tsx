import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { resetStore } from "../backend";

/**
 * Version 436 – Vorschau: „Wenn ich auf Firmenkunden oder Plattformen klicke, will ich, dass man auch entsprechend nur Firmenkunden oder Plattformen
 * filtern kann und nicht alle“. Jeder Reiter hat sein eigenes Feld „Kunden“. Alle Namen der Vorschau sind erfunden.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const trigger = (root: Element) => root.querySelector<HTMLButtonElement>(".db-seg-customers .cms-trigger");
const options = (root: Element) => Array.from(root.querySelectorAll<HTMLButtonElement>(".db-seg-customers .cms-option")).map((node) => clean(node.querySelector(".cms-name")?.textContent));
const option = (root: Element, name: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(".db-seg-customers .cms-option")).find((node) => clean(node.querySelector(".cms-name")?.textContent) === name);

describe("Version 436 – Kunden-Filter je Reiter", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Reiter „Firmenkunden“: nur Firmenkunden zur Wahl – ein Firmenkunde gewählt, die Liste zeigt nur ihn; eigene Wahl, die Übersicht bleibt; Zurücksetzen", async () => {
    window.localStorage.setItem("tanesco.dashboard-customers", JSON.stringify({ firms: [], platforms: "alle" })); // Wahl der Übersicht – gilt hier nicht
    const root = await open("page=Dashboard&tab=firmenkunden", 3000);
    await until(() => clean(trigger(root)?.getAttribute("aria-label")) === "Firmenkunden wählen: Alle Firmenkunden");
    expect(trigger(root)!.getAttribute("aria-label")).toBe("Firmenkunden wählen: Alle Firmenkunden"); expect(root.querySelector(".db-reset")).toBeNull();
    await until(() => root.querySelectorAll("#dashboard-firmenkunden .fk-who-text").length > 1);
    expect(clean(root.querySelector("#dashboard-firmenkunden")?.textContent)).not.toContain("kein Firmenkunde gewählt");
    await click(trigger(root), 500);
    const names = options(root); expect(names[0]).toBe("Alle Firmenkunden"); expect(names).not.toContain("Alle Kunden"); expect(names).not.toContain("Alle Plattformen");
    expect(root.querySelectorAll(".db-seg-customers .cms-group").length).toBe(0); // keine Gruppe „Plattformen“
    const firm = names[1]; await click(option(root, firm), 1600);
    expect(trigger(root)!.getAttribute("aria-label")).toBe(`Firmenkunden wählen: ${firm}`); expect(option(root, firm)?.getAttribute("aria-selected")).toBe("true");
    await until(() => Array.from(root.querySelectorAll("#dashboard-firmenkunden .fk-who-text b, #dashboard-firmenkunden .fk-who-text a")).every((node) => clean(node.textContent) === firm));
    expect(new Set(Array.from(root.querySelectorAll("#dashboard-firmenkunden .fk-who-text b, #dashboard-firmenkunden .fk-who-text a")).map((node) => clean(node.textContent)))).toEqual(new Set([firm]));
    expect(JSON.parse(window.localStorage.getItem("tanesco.dashboard-customers.firmenkunden") ?? "[]")).toHaveLength(1);
    expect(JSON.parse(window.localStorage.getItem("tanesco.dashboard-customers")!)).toEqual({ firms: [], platforms: "alle" }); // die Übersicht behält ihre Wahl
    // Zurücksetzen: wieder alle Firmenkunden – die Wahl der Übersicht bleibt
    await click(root.querySelector(".db-reset"), 1400);
    expect(trigger(root)!.getAttribute("aria-label")).toBe("Firmenkunden wählen: Alle Firmenkunden"); expect(window.localStorage.getItem("tanesco.dashboard-customers.firmenkunden")).toBeNull();
    expect(window.localStorage.getItem("tanesco.dashboard-customers")).not.toBeNull();
  }, 60_000);

  it("Reiter „Plattformen“: nur Plattformen zur Wahl – eine Plattform gewählt, nur ihre Karten", async () => {
    const root = await open("page=Statistik", 3000);
    await until(() => clean(trigger(root)?.getAttribute("aria-label")) === "Plattformen wählen: Alle Plattformen" && root.querySelectorAll(".pr-card-head").length > 0);
    expect(trigger(root)!.getAttribute("aria-label")).toBe("Plattformen wählen: Alle Plattformen");
    await click(trigger(root), 500);
    const names = options(root); expect(names[0]).toBe("Alle Plattformen"); expect(names).not.toContain("Alle Firmenkunden"); expect(names).not.toContain("Alle Kunden");
    const platform = names.find((name) => name.startsWith("Aroundhome"))!; expect(platform).toBeTruthy();
    await click(option(root, platform), 1800);
    expect(trigger(root)!.getAttribute("aria-label")).toBe(`Plattformen wählen: ${platform}`);
    await until(() => root.querySelectorAll(".pr-card-head").length > 0 && Array.from(root.querySelectorAll(".pr-card-head p")).every((node) => clean(node.textContent).includes("Aroundhome")));
    const owners = Array.from(root.querySelectorAll(".pr-card-head p")).map((node) => clean(node.textContent)); expect(owners.length).toBeGreaterThan(0); expect(owners.every((text) => text.includes("Aroundhome"))).toBe(true);
    expect(JSON.parse(window.localStorage.getItem("tanesco.dashboard-customers.plattformen") ?? "[]")).toHaveLength(1);
  }, 60_000);
});
