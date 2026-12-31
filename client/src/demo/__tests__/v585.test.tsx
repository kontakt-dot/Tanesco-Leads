import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";

/**
 * Version 585 – Leads (Bilder vom 31.12.): Reiter „Kombi-Leads“ für Kombi-Leads, die später rausgehen (15:32), und „Ausgeliefert ab / bis“ vorn in den
 * erweiterten Filtern (15:37). Namen erfunden.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 100) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const tab = (root: HTMLElement, label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('.lt-tabs [role="tab"]')).find((node) => clean(node.childNodes[0]?.textContent) === label);

describe("Version 585 – Reiter „Kombi-Leads“ und „Ausgeliefert ab / bis“ vorn", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("ein wartender Kombi-Lead steht unter „Kombi-Leads“ – nicht unter „Freigegeben“; die Zahl am Reiter stimmt", async () => {
    const source = table("leads").find((row) => row.status === "genehmigt")!; expect(source).toBeTruthy();
    const kombi = insert(getStore(), "leads", { ...source, id: undefined, publicId: "KB585WARTET", firstName: "Karla", lastName: "Kombi", status: "genehmigt", createdAt: new Date(), updatedAt: new Date(), metadata: { street: "Beispielweg 1", kombi: { of: source.id, ofPublicId: source.publicId, ofCategory: "Photovoltaik", why: "PV und Wärmepumpe (erfunden)", releaseAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), waitDays: 7 } } }) as Row;
    const waiting = await callProcedure("leadops.listLeadsPaged", { kombiWaitingOnly: true, pageSize: -1 }) as { rows: Row[]; total: number; counts: Record<string, number> };
    expect(waiting.rows.map((row) => row.publicId)).toContain("KB585WARTET"); expect(waiting.counts.kombi).toBe(waiting.total);
    const ready = await callProcedure("leadops.listLeadsPaged", { status: "genehmigt", pageSize: -1 }) as { rows: Row[]; counts: Record<string, number> };
    expect(ready.rows.some((row) => row.publicId === "KB585WARTET")).toBe(false); expect(ready.counts.genehmigt).toBe(ready.rows.length);
    window.history.replaceState(null, "", "/?page=Leads"); const { container: root } = renderApp();
    await until(() => Boolean(tab(root, "Kombi-Leads")?.querySelector("span")?.textContent));
    const kombiTab = tab(root, "Kombi-Leads")!; expect(clean(kombiTab.querySelector("span")?.textContent)).toBe(waiting.total.toLocaleString("de-DE"));
    const labels = Array.from(root.querySelectorAll('.lt-tabs [role="tab"]')).map((node) => clean(node.childNodes[0]?.textContent));
    expect(labels.indexOf("Kombi-Leads")).toBe(labels.indexOf("Kontingent voll") + 1);
    await act(async () => { fireEvent.click(kombiTab); }); await settle(400);
    await until(() => (root.textContent ?? "").includes("Karla Kombi"));
    expect(root.querySelector(".lt-kombi-note")?.textContent).toContain("Bis dahin stehen sie nur hier, nicht unter „Freigegeben“; ist ihr Tag da, stehen sie wieder dort.");
    expect(root.textContent).toContain("Karla Kombi"); expect(kombi.id).toBeTruthy();
  }, 60_000);

  it("Erweiterte Filter: „Ausgeliefert ab“ und „Ausgeliefert bis“ stehen vorn nebeneinander", async () => {
    window.history.replaceState(null, "", "/?page=Leads"); const { container: root } = renderApp();
    await until(() => Array.from(root.querySelectorAll("button")).some((node) => /^Filter/.test(clean(node.textContent))));
    const toggle = Array.from(root.querySelectorAll<HTMLButtonElement>("button.lt-tool")).find((node) => /^Filter/.test(clean(node.textContent)))!;
    await act(async () => { fireEvent.click(toggle); }); await settle(300);
    await until(() => Boolean(root.querySelector(".lt-filters .lt-filters-grid")));
    const fields = Array.from(root.querySelectorAll(".lt-filters .lt-filters-grid .lt-field > span")).map((node) => clean(node.textContent));
    expect(fields.slice(0, 2)).toEqual(["Ausgeliefert ab", "Ausgeliefert bis"]);
  }, 60_000);
});
