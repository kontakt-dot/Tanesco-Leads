import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { QUALITY_FORBIDDEN } from "../../../../shared/quality-role";

/**
 * Version 411 – Rolle „Qualitätskontrolle“: beim Anlegen eines Teammitglieds wählbar. Die Person sieht nur „Gespräche“ (anhören, Prüffragen,
 * freigeben, zur Prüfung, zurückweisen) und „Leads“ (nur ansehen, ohne Preise). Die Vorschau sperrt alles andere mit derselben Liste wie der Server.
 * Alle Namen sind erfundene der Vorschau.
 */
let queryClient: QueryClient;
function renderApp() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const param = (name: string) => new URLSearchParams(window.location.search).get(name);
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
const choice = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-choices .gq-choice")).find((node) => clean(node.textContent) === label)!;
const fieldIn = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLLabelElement>("form label")).find((node) => clean(node.textContent).startsWith(label))!.querySelector<HTMLInputElement | HTMLSelectElement>("input, select")!;
const type = async (input: HTMLInputElement | HTMLSelectElement, value: string) => { await act(async () => { fireEvent.change(input, { target: { value } }); }); };
/** Was die Seite abgefragt hat und gesperrt war – muss leer bleiben: Die Oberfläche fragt nur, was die Rolle darf. */
const forbidden = () => [...queryClient.getQueryCache().getAll().filter((query) => String((query.state.error as Error | null)?.message ?? "").includes(QUALITY_FORBIDDEN)).map((query) => JSON.stringify(query.queryKey)), ...queryClient.getMutationCache().getAll().filter((mutation) => String((mutation.state.error as Error | null)?.message ?? "").includes(QUALITY_FORBIDDEN)).map((mutation) => JSON.stringify(mutation.options.mutationKey))];
/** Teammitglied mit der Rolle anlegen und – wie „Als Benutzer einloggen“ – als dieses Teammitglied ansehen. */
async function asQuality() {
  const created = await call("leadops.createMember", { firstName: "Sophie", lastName: "Brandner", email: "sophie.brandner@tanesco-demo.de", password: "Pruefen-2026!x", kind: "qualitaet", status: "aktiv" });
  await call("leadops.setMemberQualityLeads", { membershipId: created.membershipId, on: true }); // v444: „Leads“ ist standardmäßig aus – hier eingeschaltet
  await call("auth.impersonate", { membershipId: created.membershipId });
  return created as { membershipId: number; userId: number };
}

describe("Version 411 – Qualitätskontrolle", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Team → „Neues Teammitglied“: Rolle „Qualitätskontrolle“ mit Hinweis – angelegt ist sie intern; die Liste zeigt das Abzeichen, die Benutzerseite die Rolle", async () => {
    const root = await open("page=Team");
    await click(buttonWith(root, "Neues Teammitglied"), 600);
    const form = root.querySelector("form")!; expect(form).toBeTruthy();
    expect(clean(form.closest("section")!.querySelector("p")!.textContent)).toContain("Admin, Vertriebler, Qualitätskontrolle oder Agent direkt anlegen."); // v438: Agent
    const role = fieldIn(root, "Rolle") as HTMLSelectElement;
    expect(Array.from(role.options).map((option) => clean(option.textContent))).toEqual(["Vertriebler (Pipeline & Haustür)", "Qualitätskontrolle (Gespräche & Leads)", "Agent (eigene Gespräche & Bestenliste)", "Admin"]);
    expect(root.querySelector(".bn-role-hint")).toBeNull();
    await type(role, "qualitaet"); await settle(150);
    expect(clean(root.querySelector(".bn-role-hint")!.textContent)).toBe("Sieht nur „Gespräche“ und „Leads“: Gespräche ganz anhören, dann Prüffragen beantworten, freigeben, zur Prüfung legen oder zurückweisen. Leads nur ansehen, ohne Preise.");
    await type(fieldIn(root, "Vorname"), "Sophie"); await type(fieldIn(root, "Nachname"), "Brandner");
    await type(fieldIn(root, "E-Mail"), "sophie.brandner@tanesco-demo.de"); await type(fieldIn(root, "Passwort"), "Pruefen-2026!x");
    await click(buttonWith(root, "Anlegen"), 1200);
    const user = table("users").find((row) => row.email === "sophie.brandner@tanesco-demo.de")!; expect(user).toBeTruthy();
    const membership = table("memberships").find((row) => row.userId === user.id)!;
    expect(membership).toMatchObject({ role: "qualitaet", partnerType: "intern", status: "aktiv" });
    cleanup(); const list = await open("page=Team");
    const row = Array.from(list.querySelectorAll<HTMLElement>(".bn-row")).find((node) => clean(node.textContent).includes("Sophie Brandner"))!; expect(row).toBeTruthy();
    expect(clean(row.querySelector(".bn-role")!.textContent)).toBe("Qualitätskontrolle"); expect(row.querySelector(".bn-role")!.className).toContain("is-quality");
    // auf der Benutzerseite steht die Rolle; umstellen geht in beide Richtungen
    cleanup(); const detail = await open(`page=Team&member=${membership.id}`);
    const select = Array.from(detail.querySelectorAll<HTMLSelectElement>("select")).find((node) => Array.from(node.options).some((option) => option.value === "qualitaet"))!;
    expect(select.value).toBe("qualitaet"); expect(Array.from(select.options).map((option) => clean(option.textContent))).toContain("Qualitätskontrolle (Gespräche & Leads)");
    await call("leadops.updateMemberProfile", { membershipId: membership.id, kind: "vertriebler" }); expect(membership).toMatchObject({ role: "vertrieb", partnerType: "intern" });
    await call("leadops.updateMemberProfile", { membershipId: membership.id, kind: "qualitaet" }); expect(membership).toMatchObject({ role: "qualitaet", partnerType: "intern" });
  }, 30_000);

  it("Als Qualitätskontrolle: eigener Bereich mit genau „Gespräche“ und „Leads“ – Gespräche ohne Verwaltung, entscheiden erst nach dem Anhören (v413), alles andere ist gesperrt", async () => {
    const qk = await asQuality();
    const root = await open("page=Dashboard"); // ein altes Lesezeichen führt zu „Gespräche“
    expect(param("page")).toBe("Gespräche");
    expect(Array.from(root.querySelectorAll(".flux-sidebar nav .nav-item")).map((node) => clean(node.textContent))).toEqual(["Gespräche", "Leads"]);
    expect(clean(root.querySelector(".tenant-copy small")!.textContent)).toBe("Qualitätskontrolle");
    expect(clean(root.querySelector(".impersonation-banner .imp-line")!.textContent)).toBe("Du siehst die Plattform als Sophie Brandner.");
    expect(buttonWith(root, "Zurück zum Admin")).toBeTruthy();
    // Gespräche: ohne Reiter „Agenten“ und „Dialer & Bewertung“, ohne Auswahl, ohne Einstellen und Aufnahmen testen
    expect(clean(root.querySelector(".page-intro p")!.textContent)).toBe("Hör dir jedes Gespräch ganz an – dann beantwortest du die Prüffragen und entscheidest: freigeben, zur Prüfung oder zurückweisen. Was du freigibst, steht danach unter „Leads“.");
    expect(root.querySelector(".people-header-actions")).toBeNull();
    await until(() => Boolean(root.querySelector("tr.gq-call")));
    expect(root.querySelector(".gq-col-check")).toBeNull(); expect(root.querySelector(".gq-tools")).toBeNull(); expect(root.querySelector("table.gq-table")!.className).toContain("is-view");
    expect(buttonWith(root, "Einstellen")).toBeUndefined(); expect(buttonWith(root, "Aufnahmen testen")).toBeUndefined();
    // ein Gespräch: ohne Löschen, Neu bewerten, Opt-in, Lead zuordnen und ohne „ändern“ am Agenten
    await click(root.querySelector("tr.gq-call"), 1500); const callId = Number(param("callId")); expect(callId).toBeGreaterThan(0);
    expect(buttonWith(root, "Gespräch löschen")).toBeUndefined(); expect(root.querySelector(".gq-decide-foot")).toBeNull(); expect(root.querySelector(".cq-agent-edit")).toBeNull();
    expect(buttonWith(root, "Neu bewerten")).toBeUndefined(); expect(root.querySelector("input[aria-label='Lead-ID zuordnen']")).toBeNull();
    // v413: Die Qualitätskontrolle entscheidet erst, wenn sie die ganze Aufnahme gehört hat (100 %) – immer, auch ohne Einarbeitung; die Prüffragen auch
    const recorded = table("callRecords").find((row) => row.recordingUrl && row.status === "bewertet")!; expect(recorded).toBeTruthy();
    recorded.durationSeconds = 4; // die Uhr der Vorschau läuft dann nur kurz
    cleanup(); const detail = await open(`page=Gespräche&callId=${recorded.id}`, 2000);
    const choices = () => Array.from(detail.querySelectorAll<HTMLButtonElement>(".gq-choices .gq-choice")); const answers = () => Array.from(detail.querySelectorAll<HTMLButtonElement>(".gq-answers .gq-answer"));
    expect(choices().map((node) => node.disabled)).toEqual([true, true, true]); expect(answers().length).toBeGreaterThan(0); expect(answers().every((node) => node.disabled)).toBe(true);
    expect(clean(detail.querySelector(".tr-advice-text")!.textContent)).toBe("Anhören: Erst ganz anhören, dann entscheiden: Freigeben, Zur Prüfung und Zurückweisen gehen erst, wenn die ganze Aufnahme gelaufen ist (100 %) – die Prüffragen auch. Lädt die Aufnahme nicht, sag einem Admin Bescheid.");
    expect(clean(detail.querySelector(".tr-meter-text")!.textContent)).toBe("Angehört: 0 % · bei 100 % kannst du entscheiden");
    for (const decision of ["freigegeben", "pruefen", "zurueckgewiesen"]) await expect(call("leadops.reviewCall", { callId: recorded.id, decision })).rejects.toThrow("Bitte das Gespräch erst anhören");
    const question = (await call("leadops.getCall", { callId: recorded.id })).questions[0]; expect(question).toBeTruthy();
    await expect(call("leadops.setCallQualificationAnswer", { callId: recorded.id, key: question.key, answer: "unklar" })).rejects.toThrow("Danach kannst du die Prüffragen beantworten.");
    // anhören (doppeltes Tempo) – danach geht alles
    const rate = detail.querySelector<HTMLButtonElement>(".gq-player .gq-rate")!; for (let index = 0; index < 3; index += 1) await click(rate, 50); expect(rate.textContent).toBe("2×");
    await click(detail.querySelector(".gq-player .gq-play"), 100);
    await until(() => clean(detail.querySelector(".tr-meter-text")?.textContent) === "Angehört – du kannst jetzt entscheiden", 60);
    expect(clean(detail.querySelector(".tr-meter-text")!.textContent)).toBe("Angehört – du kannst jetzt entscheiden");
    expect(choices().every((node) => !node.disabled)).toBe(true); expect(answers().every((node) => !node.disabled)).toBe(true); expect(detail.querySelector(".tr-advice")).toBeNull();
    expect(table("callListens").find((row) => row.callId === recorded.id && row.userId === qk.userId)!.heardAt).toBeInstanceOf(Date);
    await click(choice(detail, "Zurückweisen"), 1200);
    const against = detail.querySelector(".ka-box:not(.is-after)"); // v573 (E3): gegen die KI – erst ein Klick, ob ihr Grund stimmt
    if (against) { await click(against.querySelector(".ka-check-btn.is-wrong"), 150); await click(buttonWith(against, "Mit Notiz bestätigen"), 1200); }
    expect(recorded).toMatchObject({ decision: "zurueckgewiesen", decidedBy: "manuell", reviewedByUserId: qk.userId });
    const other = Array.from(detail.querySelector(".gq-answers")!.querySelectorAll<HTMLButtonElement>(".gq-answer")).find((node) => node.getAttribute("aria-pressed") !== "true")!;
    const picked = clean(other.textContent).toLowerCase(); await click(other, 800); // Prüffragen beantworten geht auch
    expect(recorded.qualificationAnswers[question.key].answer).toBe(picked);
    // alles andere sperrt die Vorschau – wie der Server
    for (const [path, input] of [["leadops.dashboard", undefined], ["leadops.listMembers", undefined], ["leadops.getCallQaSettings", undefined], ["leadops.listOrders", {}], ["leadops.getTenantSettings", undefined], ["leadops.globalSearch", { query: "Solar" }], ["leadops.deleteCall", { callId }], ["leadops.reevaluateCall", { callId }], ["leadops.setCallAgent", { callId, agentName: "Neuer Agent" }], ["leadops.optInFromCall", { callId }], ["leadops.saveCallQaSettings", {}]] as const) await expect(call(path, input)).rejects.toThrow(QUALITY_FORBIDDEN);
    // und nichts auf der Seite hat etwas Gesperrtes abgefragt
    expect(forbidden()).toEqual([]);
    // zurück zum Admin: wieder alles da
    await call("auth.stopImpersonation"); cleanup(); const admin = await open("page=Gespräche");
    expect(admin.querySelector(".people-header-actions")).toBeTruthy(); expect(Array.from(admin.querySelectorAll(".flux-sidebar nav .nav-item")).length).toBeGreaterThan(5);
  }, 40_000);

  it("Leads nur ansehen: ohne Auswahl, Knöpfe und Preise – Schublade und Lead-Seite ohne Ausliefern, Reklamation und Marge; „Lead öffnen“ im Gespräch führt hin", async () => {
    await asQuality();
    const root = await open("page=Leads");
    expect(clean(root.querySelector(".page-intro p")!.textContent)).toBe("Alle Leads zum Ansehen: Kontakt, Fachfelder, Gespräch und Lead-Log. Ändern und ausliefern können nur Admins.");
    await until(() => Boolean(root.querySelector(".lt-row[data-lead]")));
    expect(root.querySelector(".lead-header-actions")).toBeNull(); expect(root.querySelector(".lt-select")).toBeNull(); expect(root.querySelector(".lt-buyer-pick")).toBeNull();
    expect(root.querySelector(".lt-wrap")!.className).toContain("is-view");
    expect(Array.from(root.querySelectorAll(".lt-head [role=columnheader]")).map((node) => clean(node.textContent))).not.toContain("Preis");
    expect(Array.from(root.querySelectorAll(".lt-columns-menu label")).map((node) => clean(node.textContent))).not.toContain("Preis");
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".lt-tool")).find((node) => clean(node.textContent).startsWith("Filter")), 300);
    expect(root.querySelector("[aria-label='Preis von']")).toBeNull(); expect(Array.from(root.querySelectorAll<HTMLOptionElement>("[aria-label='Leadliste sortieren'] option")).map((node) => node.value)).toEqual(["created-desc", "delivered-desc", "delivered-asc"]);
    // Tastenkürzel zum Anlegen gibt es nicht
    await act(async () => { fireEvent.keyDown(window, { key: "n" }); }); await settle(200); expect(clean(root.textContent)).not.toContain("Neuen Lead anlegen");
    // Klick auf die Zeile öffnet die Schublade – ohne Wert, ohne Reklamation und Ausliefern, Tags nur zum Lesen
    const first = root.querySelector<HTMLElement>(".lt-row[data-lead]")!; const publicId = first.getAttribute("data-lead")!;
    await click(first.querySelector(".lt-c.lt-delivered"), 900);
    const drawer = document.querySelector<HTMLElement>(".side-drawer")!; expect(drawer).toBeTruthy();
    expect(Array.from(drawer.querySelectorAll(".lead-summary-card > div > span")).map((node) => clean(node.textContent))).toEqual(["Status", "Erfasst"]);
    expect(drawer.querySelector(".side-drawer-foot")).toBeNull(); expect(drawer.querySelector(".lead-tag-add")).toBeNull();
    await click(buttonWith(drawer, "Lead-Seite"), 1200); expect(param("lead")).toBe(publicId);
    expect(root.querySelector(".lead-profile")).toBeTruthy(); expect(root.querySelector(".lp-actions")).toBeNull(); expect(root.querySelector(".lp-money")).toBeNull();
    expect(root.querySelector(".lead-tag-add")).toBeNull();
    // die Daten selbst kommen ohne Geld
    const page = await call("leadops.listLeadsPaged", { page: 1, pageSize: -1 }); expect(page.rows.length).toBeGreaterThan(0);
    expect(page.rows.every((row: Row) => row.cost === "0.00" && row.platform === null)).toBe(true);
    const priced = table("leads").find((row) => Number(row.cost) > 0 && table("leadDeliveries").some((delivery) => delivery.leadId === row.id && Number(delivery.unitPrice) > 0))!; expect(priced).toBeTruthy();
    const detail = await call("leadops.getLeadDetail", { publicId: priced.publicId });
    expect(detail).toMatchObject({ internal: false, cost: "0.00" }); expect(detail.deliveries.length).toBeGreaterThan(0); expect(detail.deliveries.every((delivery: Row) => delivery.unitPrice === "0.00")).toBe(true);
    expect((await call("leadops.getLeadAuditLog", { publicId: priced.publicId })).filter((item: Row) => item.type === "auslieferung").every((item: Row) => !String(item.detail).includes("€"))).toBe(true);
    const overview = await call("leadops.leadsOverview"); expect(overview.valueWeek).toBe(0); expect(overview.hints).toEqual([]);
    // „Lead öffnen“ im Gespräch führt auf die Lead-Seite – im Bereich der Qualitätskontrolle
    const linked = table("callRecords").find((row) => row.leadId && table("leads").some((lead) => lead.id === row.leadId && lead.kind !== "vertrieb"))!; expect(linked).toBeTruthy();
    const lead = table("leads").find((row) => row.id === linked.leadId)!;
    cleanup(); const calls = await open(`page=Gespräche&callId=${linked.id}`, 3000);
    await click(buttonWith(calls, "Lead öffnen"), 2000);
    expect(param("page")).toBe("Leads"); expect(param("lead")).toBe(lead.publicId);
    expect(calls.querySelector(".flux-sidebar nav .nav-item.active")!.textContent).toBe("Leads");
    await until(() => Boolean(calls.querySelector(".lead-profile h1"))); expect(calls.querySelector(".lead-profile .lp-actions")).toBeNull();
    expect(forbidden()).toEqual([]);
  }, 40_000);

  it("Inhaber und Admins sehen weiter alles: Auswahl, Knöpfe und Preise", async () => {
    const root = await open("page=Leads");
    await until(() => Boolean(root.querySelector(".lt-row[data-lead]")));
    expect(root.querySelector(".lead-header-actions")).toBeTruthy(); expect(root.querySelector(".lt-select")).toBeTruthy(); expect(root.querySelector(".lt-buyer-pick")).toBeTruthy();
    expect(root.querySelector(".lt-wrap")!.className).not.toContain("is-view");
    const page = await call("leadops.listLeadsPaged", { page: 1, pageSize: -1 }); expect(page.rows.some((row: Row) => Number(row.cost) > 0)).toBe(true);
    const priced = table("leads").find((row) => Number(row.cost) > 0)!; expect(Number((await call("leadops.getLeadDetail", { publicId: priced.publicId })).cost)).toBeGreaterThan(0);
    expect((await call("leadops.getLeadDetail", { publicId: priced.publicId })).internal).toBe(true);
  }, 30_000);
});
