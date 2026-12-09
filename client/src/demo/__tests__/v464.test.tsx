import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { getStore, resetStore } from "../backend";

/** Version 464 – Lead-Daten im Gespräch verbessern (Wunsch vom 09.12.). Alle Angaben sind erfundene der Vorschau. */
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
const type = async (input: Element | null, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); await settle(150); };

describe("Version 464 – Lead-Daten im Gespräch", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("offen in der Maske (seit v470 über den Prüffragen): E-Mail verbessern – falsche Eingabe wird gemeldet, richtige gespeichert und im Lead-Log vermerkt", async () => {
    const call = table("callRecords").find((row) => row.status === "bewertet" && row.leadId && !["test", "datei", "link"].includes(row.provider))!;
    const lead = table("leads").find((row) => row.id === call.leadId)!; Object.assign(lead, { status: "genehmigt", email: "erika.beispel@beispiel.example" });
    window.history.replaceState(null, "", `/?page=Gespräche&callId=${call.id}`); const root = renderApp().container; await settle(2600);
    await until(() => Boolean(root.querySelector(".gq-leaddata input")));
    const sections = Array.from(root.querySelectorAll("section[aria-label]")).map((node) => node.getAttribute("aria-label"));
    expect(sections.indexOf("Lead-Daten prüfen")).toBe(sections.indexOf("Prüffragen") - 1); expect(sections.indexOf("Lead-Daten prüfen")).toBeGreaterThan(sections.indexOf("Ergebnis des Gesprächs")); // seit v470 unter Aufnahme und Entscheidung, über den Prüffragen
    const email = root.querySelector<HTMLInputElement>("#gq-ld-email")!; expect(email.value).toBe("erika.beispel@beispiel.example");
    expect(clean(root.querySelector(".gq-ld-actions")?.textContent)).toContain("Alles gespeichert");
    await type(email, "erika.beispiel@beispiel"); expect(clean(root.querySelector(".gq-ld-problem")?.textContent)).toContain("E-Mail-Adresse sieht nicht richtig aus");
    expect((root.querySelector(".gq-ld-save") as HTMLButtonElement).disabled).toBe(true);
    await type(email, "erika.beispiel@beispiel.example"); expect(clean(root.querySelector(".gq-ld-dirty")?.textContent)).toBe("1 Änderung – noch nicht gespeichert");
    await act(async () => { fireEvent.click(root.querySelector(".gq-ld-save")!); }); await settle(1200);
    expect(table("leads").find((row) => row.id === lead.id)!.email).toBe("erika.beispiel@beispiel.example");
    expect(table("leadStatusEvents").some((event) => event.leadId === lead.id && String(event.note).startsWith("Daten im Gespräch geändert: E-Mail"))).toBe(true);
    await until(() => clean(root.querySelector(".gq-ld-actions")?.textContent).includes("Alles gespeichert"));
    expect(clean(root.querySelector(".gq-ld-actions")?.textContent)).toContain("Alles gespeichert");
  }, 60_000);

  it("noch kein Lead: gespeichert wird beim Kontakt – bei der Freigabe übernimmt der Lead die verbesserte Angabe", async () => {
    const call = table("callRecords").find((row) => row.status === "bewertet" && !["test", "datei", "link"].includes(row.provider))!;
    const contact = table("rawContacts").find((row) => !row.leadId && (row.status === "neu" || row.status === "in_liste")) ?? table("rawContacts").find((row) => !row.leadId)!;
    Object.assign(call, { leadId: null, rawContactId: contact.id }); Object.assign(contact, { email: "max@beispiel" });
    window.history.replaceState(null, "", `/?page=Gespräche&callId=${call.id}`); const root = renderApp().container; await settle(2600);
    await until(() => Boolean(root.querySelector(".gq-leaddata input")));
    expect(clean(root.querySelector(".gq-leaddata .gq-panel-head p")?.textContent)).toContain("Noch kein Lead");
    await type(root.querySelector("#gq-ld-email"), "max@beispiel.example");
    await act(async () => { fireEvent.click(root.querySelector(".gq-ld-save")!); }); await settle(1200);
    expect(table("rawContacts").find((row) => row.id === contact.id)!.email).toBe("max@beispiel.example");
  }, 60_000);
});
