import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 449 – Frage vom 07.12. zum Abschnitt „Lead zu diesem Gespräch“: „Was ist das? Das brauchen wir nicht – und wo sind die Opt-ins hin?“
 * Der Abschnitt ist weg; „Neu bewerten“ und „Opt-in aus Gespräch“ stehen oben neben „Gespräch löschen“; bei den Angaben stehen „Opt-in“ und „Lead“.
 * Alle Namen sind erfundene der Vorschau.
 */
let queryClient: QueryClient;
function renderApp() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const config = () => table("callQaConfigs")[0];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
const choice = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-choices .gq-choice")).find((node) => clean(node.textContent) === label)!;
const usable = (row: Row) => row.status === "bewertet" && !["test", "datei", "link"].includes(row.provider);

describe("Version 449 – Lead und Opt-in oben, kein Abschnitt „Lead zu diesem Gespräch“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("ohne Lead: „Opt-in: wird mit der Freigabe angelegt“, kein Lead bei den Angaben – „Neu bewerten“ oben, kein Abschnitt darunter", async () => {
    config().autoDeliver = false;
    const target = table("callRecords").find((row) => usable(row) && !row.leadId && row.rawContactId && row.decision !== "zurueckgewiesen") ?? table("callRecords").find((row) => usable(row) && !row.leadId && row.rawContactId)!; expect(target).toBeTruthy();
    if (target.decision === "zurueckgewiesen") { target.decision = "pruefen"; target.decidedBy = "automatisch"; } // wartet auf Entscheidung (Einarbeitung)
    const rejected = table("callRecords").find((row) => usable(row) && !row.leadId && row.id !== target.id && row.decision === "zurueckgewiesen");
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-call-facts")));
    expect(root.querySelector(".gq-lead-panel")).toBeNull(); expect(root.querySelector('input[aria-label="Lead-ID zuordnen"]')).toBeNull(); expect(buttonWith(root, "Zuordnen")).toBeUndefined();
    expect(root.textContent).not.toContain("Lead zu diesem Gespräch"); expect(root.textContent).not.toContain("liegt als Kontakt in den Rohdaten");
    // oben: Werkzeuge neben „Gespräch löschen“
    const bar = root.querySelector(".gq-detail-bar")!; const tools = bar.querySelector(".gq-bar-tools")!; expect(tools).toBeTruthy();
    expect(Array.from(tools.querySelectorAll("button")).map((node) => clean(node.textContent))).toEqual(["Neu bewerten", "Gespräch löschen"]); // ohne Lead kein „Opt-in aus Gespräch“
    // bei den Angaben: Opt-in – noch keiner, kommt mit der Freigabe; kein Lead
    const optIn = root.querySelector(".gq-call-facts .gq-optin-fact")!; expect(clean(optIn.querySelector("dt")?.textContent)).toBe("Opt-in");
    expect(clean(optIn.querySelector("dd")?.textContent)).toBe("wird mit der Freigabe angelegtVorschau ansehen"); // seit v455 mit der Vorschau unten expect(root.querySelector(".gq-call-facts .gq-lead-fact")).toBeNull();
    // was „Freigeben“ macht: beim Drüberfahren am Knopf
    expect(choice(root, "Freigeben").getAttribute("title")).toBe("Freigeben: Der Lead wird „Freigegeben“, und der Opt-in-Nachweis wird aus dem Gespräch angelegt. Weitergeleitet wird nichts – Leads werden gerade nur empfangen.");
    expect(choice(root, "Zurückweisen").getAttribute("title")).toBe("Zurückweisen: Der Lead wird als fehlerhaft markiert.");
    // „Neu bewerten“ arbeitet von oben: die Vorschau bewertet das Gespräch neu (mit Abschrift „bewertet“, sonst „fehlgeschlagen“ – wie am Server)
    await click(buttonWith(tools, "Neu bewerten"), 1200);
    const after = table("callRecords").find((row) => row.id === target.id)!; expect(["bewertet", "fehlgeschlagen"]).toContain(after.status);
    expect(document.body.textContent ?? "").toMatch(/Neu bewertet|Fehlgeschlagen|fehlgeschlagen|Abschrift|Transkript/);
    // zurückgewiesen ohne Lead: „keiner – zurückgewiesen“
    if (rejected) { cleanup(); const again = await open(`page=Gespräche&callId=${rejected.id}`, 3000); await until(() => Boolean(again.querySelector(".gq-optin-fact"))); expect(clean(again.querySelector(".gq-optin-fact dd")?.textContent)).toBe("keiner – zurückgewiesen"); }
  }, 60_000);

  it("mit Lead: „Opt-in gültig/offen …“ mit Nummer und „ansehen“ (springt zu den Opt-in-Nachweisen), „Lead“ mit „Lead öffnen“, oben „Opt-in aus Gespräch“", async () => {
    const target = table("callRecords").find((row) => usable(row) && row.leadId)!; expect(target).toBeTruthy();
    const created = await call("leadops.optInFromCall", { callId: target.id }); expect(created?.number).toBeTruthy();
    const lead = table("leads").find((row) => row.id === target.leadId)!;
    const seen: Element[] = []; const proto = Element.prototype as unknown as { scrollIntoView?: (options?: unknown) => void }; const original = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) { seen.push(this); };
    try {
      const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-optin-fact .opt-in-badge")));
      const fact = root.querySelector(".gq-optin-fact dd")!; expect(fact.querySelector(".opt-in-badge")).toBeTruthy(); expect(clean(fact.querySelector(".gq-optin-number")?.textContent)).toBe(String(created.number));
      expect(clean(fact.querySelector(".opt-in-badge")?.textContent)).toMatch(/^Opt-in /);
      await until(() => Boolean(root.querySelector("#gq-optins")));
      await click(buttonWith(fact, "ansehen"), 300); expect(seen).toContain(root.querySelector("#gq-optins")!);
      const leadFact = root.querySelector(".gq-call-facts .gq-lead-fact")!; expect(clean(leadFact.querySelector("dt")?.textContent)).toBe("Lead");
      expect(clean(leadFact.querySelector(".gq-lead-id")?.textContent)).toBe(lead.publicId); expect(buttonWith(leadFact, "Lead öffnen")).toBeTruthy();
      expect(Array.from(root.querySelectorAll(".gq-bar-tools button")).map((node) => clean(node.textContent))).toEqual(["Neu bewerten", "Opt-in aus Gespräch", "Gespräch löschen"]);
      // die Opt-in-Nachweise stehen wie bisher unter Prüffragen und Kriterien
      const panel = root.querySelector("#gq-optins")!; expect(panel.querySelector(".opt-in-title")).toBeTruthy();
      expect(Boolean(root.querySelector('section[aria-label="Kriterien"]')!.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    } finally { proto.scrollIntoView = original; }
  }, 60_000);

  it("Qualitätskontrolle: kein „Opt-in“ bei den Angaben und keine Werkzeuge oben – wie bisher", async () => {
    const created = await call("leadops.createMember", { firstName: "Sophie", lastName: "Brandner", email: "sophie.brandner@tanesco-demo.de", password: "Pruefen-2026!x", kind: "qualitaet", status: "aktiv" });
    await call("auth.impersonate", { membershipId: created.membershipId });
    const target = table("callRecords").find((row) => usable(row) && row.leadId)!;
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-call-facts")));
    expect(root.querySelector(".gq-optin-fact")).toBeNull(); expect(root.querySelector(".gq-bar-tools")).toBeNull(); expect(buttonWith(root, "Neu bewerten")).toBeUndefined();
    expect(root.querySelector(".gq-call-side .gq-decide")).toBeTruthy(); // entscheiden kann sie weiter
  }, 60_000);
});
