import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { QUESTION_SINCE } from "../../../../shared/call-qualification";

/**
 * Version 459 – Wünsche und Fragen vom 08.12.: Aroundhome mit dem Satz am Ende (Pflichtwort „telefonisch“), Umsetzung (am besten 1 bis 3 Monate,
 * höchstens 6; Satz bei einem unsicheren Kunden), Asbest-Dach als K.-o., Photovoltaik nur nach dem Interesse fragen. „Wieso sind manche so rot und
 * manche orange? Mach es direkt einfach verständlich“ – in der Liste steht jetzt in Worten, woran es liegt; die Prozentzahl bleibt klein darunter.
 * „In sechs Wochen“ ist kein „später als 6 Monate“. Alle Namen sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const CAMPAIGN = "Aroundhome";
const ELEVEN = ["hauskompass_genannt", "eigentuemer", "kein_asbest", "umsetzung_6_monate", "satz_bei_unsicherheit", "waermepumpe_gefragt", "photovoltaik_gefragt", "vor_ort_termin", "anruf_aroundhome", "herzensfrage", "nachhaken"];
const NEW_KEYS = ["kein_asbest", "satz_bei_unsicherheit"]; const NINE = ELEVEN.filter((key) => !NEW_KEYS.includes(key));
const GOOD = "Agent: Guten Tag, hier ist HausKompass. Besteht noch Interesse an einer Photovoltaikanlage? Kunde: Ja. Ich bin Eigentümer, das Dach hat Ziegel. Agent: Wann möchten Sie umsetzen? Kunde: In zwei Monaten. Agent: Haben Sie auch Interesse an einer Wärmepumpe? Kunde: Nein. Agent: Passt ein Termin vor Ort? Kunde: Ja, gerne, nächste Woche. Agent: Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden. Kunde: Passt. Agent: Liegt Ihnen noch etwas am Herzen? Kunde: Nein.";
/** Ein neues Gespräch dieser Kampagne – bewertet wie am Server (in der Vorschau mit den Stichwort-Regeln). */
const evaluated = async (transcript: string) => {
  const created = await callProcedure("leadops.simulateCall", { transcript, publicId: null }) as { callId?: number; id?: number };
  const id = Number(created.callId ?? created.id); const row = table("callRecords").find((item) => item.id === id)!;
  Object.assign(row, { campaign: CAMPAIGN, qualificationAnswers: null });
  await callProcedure("leadops.reevaluateCall", { callId: id });
  return table("callRecords").find((item) => item.id === id)!;
};
const answer = (row: Row, key: string) => (row.qualificationAnswers as Record<string, { answer: string; note?: string }>)[key];

describe("Version 459 – Aroundhome nach den Wünschen vom 08.12., Liste in Worten", () => {
  beforeEach(async () => {
    cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {});
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: CAMPAIGN });
    table("callQaConfigs")[0].trainingMode = false; // die KI entscheidet selbst – so sieht man die Regeln
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); });

  it("elf Punkte; gutes Gespräch → freigegeben; ohne „telefonisch“ → zurückgewiesen; Asbest-Dach → K.-o.; „in sechs Wochen“ → Ja", async () => {
    expect(table("callQaCampaigns").find((row) => row.name === CAMPAIGN)!.questions.map((question: Row) => question.key)).toEqual(ELEVEN);
    const good = await evaluated(GOOD);
    expect(good.decision).toBe("freigegeben"); expect(Object.keys(good.qualificationAnswers).filter((key) => ELEVEN.includes(key)).sort()).toEqual([...ELEVEN].sort());
    expect(answer(good, "anruf_aroundhome")).toEqual({ answer: "ja", note: "Angekündigt: Aroundhome meldet sich telefonisch" });
    const noWord = await evaluated(GOOD.replace("telefonisch ", ""));
    expect(answer(noWord, "anruf_aroundhome")).toEqual({ answer: "nein", note: "Aroundhome wurde angekündigt, aber nicht, dass Aroundhome anruft („telefonisch“, „ruft Sie an“, „Anruf“)" }); // v513
    expect(noWord.decision).toBe("zurueckgewiesen"); expect(String(noWord.nextStep)).toContain("Pflichtfrage „Hat der Mitarbeiter gesagt, dass sich Aroundhome telefonisch meldet – und ist der Kunde einverstanden?“ = Nein");
    const asbestos = await evaluated(GOOD.replace("das Dach hat Ziegel.", "das Dach ist aus Asbest."));
    expect(answer(asbestos, "kein_asbest").answer).toBe("nein"); expect(asbestos.decision).toBe("zurueckgewiesen");
    expect(String(asbestos.nextStep)).toContain("K.-o.: „Photovoltaik: Ist das Dach frei von Asbest (kein Asbest-Dach)?“ = Nein");
    const weeks = await evaluated(GOOD.replace("In zwei Monaten.", "In sechs Wochen nach der Absprache ist das okay."));
    expect(answer(weeks, "umsetzung_6_monate")).toEqual({ answer: "ja", note: "Kunde nennt „In sechs Wochen“ – das liegt innerhalb der Frist (ein genauer Termin ist nicht nötig)" });
    expect(weeks.decision).toBe("freigegeben");
    const unsure = await evaluated(GOOD.replace("In zwei Monaten.", "Weiß ich noch nicht, mal sehen. Agent: Planen Sie es denn in den nächsten Monaten? Kunde: Ja, in drei Monaten."));
    expect(answer(unsure, "satz_bei_unsicherheit")).toEqual({ answer: "nein", note: "Der Kunde wirkt unsicher, der Satz „Im Endeffekt entscheiden Sie …“ fehlt" });
    expect(unsure.decision).toBe("pruefen"); // Regel „Prüfen“: zur Prüfung, nie zurückgewiesen
  }, 90_000);

  it("nichts rückwirkend: Ein Gespräch von vor der Umstellung bekommt die zwei neuen Fragen nicht – eines danach schon", async () => {
    const since = Date.parse(QUESTION_SINCE.kein_asbest); const nine = Object.fromEntries(NINE.map((key) => [key, { answer: "ja" }]));
    const pool = table("callRecords").filter((row) => row.status === "bewertet" && row.transcript && !["test", "datei", "link"].includes(row.provider));
    expect(pool.length).toBeGreaterThanOrEqual(2);
    const [before, after] = pool; const asbestos = GOOD.replace("das Dach hat Ziegel.", "das Dach ist aus Asbest.");
    Object.assign(before, { campaign: CAMPAIGN, transcript: asbestos, decision: "freigegeben", decidedBy: "automatisch", recheckFrom: null, qualificationAnswers: { ...nine }, createdAt: new Date(since - 6 * 3_600_000) });
    Object.assign(after, { campaign: CAMPAIGN, transcript: asbestos, decision: "freigegeben", decidedBy: "automatisch", recheckFrom: null, qualificationAnswers: { ...nine }, createdAt: new Date(since + 3_600_000) });
    for (let round = 0; round < 40; round += 1) await callProcedure("leadops.callRecheckStatus", {}); // die Nachprüfung der Vorschau: je Abfrage ein paar Gespräche
    const oldRow = table("callRecords").find((row) => row.id === before.id)!; const newRow = table("callRecords").find((row) => row.id === after.id)!;
    expect(Object.keys(oldRow.qualificationAnswers).sort()).toEqual([...NINE].sort()); expect(oldRow.decision).toBe("freigegeben"); expect(oldRow.recheckFrom ?? null).toBeNull();
    expect(answer(newRow, "kein_asbest").answer).toBe("nein"); expect(newRow.decision).toBe("zurueckgewiesen"); expect(newRow.recheckFrom).toBe("freigegeben");
    // im älteren Gespräch stehen die zwei Fragen nicht – und eine Antwort von Hand macht daraus kein „unklar“
    const oldDetail = await callProcedure("leadops.getCall", { callId: before.id }) as { questions: Array<{ key: string }> };
    expect(oldDetail.questions.map((question) => question.key).filter((key) => NEW_KEYS.includes(key))).toEqual([]);
    const newDetail = await callProcedure("leadops.getCall", { callId: after.id }) as { questions: Array<{ key: string }> };
    expect(newDetail.questions.map((question) => question.key).filter((key) => NEW_KEYS.includes(key))).toEqual(NEW_KEYS);
    const changed = await callProcedure("leadops.setCallQualificationAnswer", { callId: before.id, key: "herzensfrage", answer: "nein" }) as Row;
    expect(changed.decision).toBe("freigegeben");
  }, 90_000);

  it("Liste: neben dem Smiley steht, woran es liegt – „Alles erfüllt“, „Asbest-Dach“, „…: Nein“ – und die Prozentzahl klein darunter", async () => {
    await evaluated(GOOD);
    await evaluated(GOOD.replace("das Dach hat Ziegel.", "das Dach ist aus Asbest."));
    await evaluated(GOOD.replace("telefonisch ", ""));
    await evaluated(GOOD.replace("Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden.", "Wir tragen Ihre Anfrage im System ein.")); // Aroundhome gar nicht angesprochen → unklar (seit v513 zählt „ruft Sie an“ wie „telefonisch“)
    const root = await open("page=Gespräche", 3200);
    const cells = Array.from(root.querySelectorAll("tr.gq-call .cq-mood.is-row")).map((cell) => ({ mood: ["is-gruen", "is-gelb", "is-rot"].find((name) => cell.classList.contains(name)) ?? "", head: clean(cell.querySelector(".cq-reason")?.textContent), sub: clean(cell.querySelector(".cq-fraction")?.textContent) }));
    // seit v461: alle Fragen zählen (elf der Kampagne und die eingebauten – seit v484 vier: Herkunft der Daten, Kontakt, Reetdach, Stimmung) – ohne Prozentzahl
    expect(cells).toContainEqual({ mood: "is-gruen", head: "Alles erfüllt", sub: "15 von 15 erfüllt" });
    expect(cells).toContainEqual({ mood: "is-rot", head: "Asbest-Dach", sub: "14 von 15 erfüllt" });
    expect(cells).toContainEqual({ mood: "is-rot", head: "Aroundhome meldet sich telefonisch: Nein", sub: "14 von 15 erfüllt" });
    expect(cells).toContainEqual({ mood: "is-gelb", head: "Aroundhome meldet sich telefonisch unklar", sub: "14 von 15 erfüllt" });
    expect(root.querySelector("tr.gq-call .cq-percent")).toBeNull();
    // jede bewertete Zeile hat ihre Begründung; die Spalte erklärt sich im Kopf
    const scored = Array.from(root.querySelectorAll("tr.gq-call")).filter((row) => row.querySelector(".cq-reason"));
    expect(scored.length).toBeGreaterThan(3); expect(scored.every((row) => clean(row.querySelector(".cq-reason")?.textContent).length > 3)).toBe(true);
    expect(root.querySelector("th.cq-th-ampel")?.getAttribute("title")).toContain("Neben dem Smiley steht, um welche Frage es geht.");
  }, 90_000);

  it("Prüffragen der Kampagne zeigen die neuen Punkte – drei K.-o., vier Pflicht, zwei Prüfen, zwei Info", async () => {
    const root = await open("page=Gespräche", 3000);
    await click(byText(root, "button.cq-tool", /Einstellen/), 1200);
    const dialog = document.querySelector(".cq-dialog")!; expect(dialog).toBeTruthy();
    const select = dialog.querySelector('select[aria-label="Kampagne wählen"]') as HTMLSelectElement;
    await act(async () => { fireEvent.change(select, { target: { value: CAMPAIGN } }); }); await settle(1200);
    await click(byText(dialog, "[role=tab]", /^Prüffragen/), 800);
    const rows = Array.from(dialog.querySelectorAll(".cq-question-row:not(.cq-builtin)"));
    expect(rows).toHaveLength(11);
    const labels = rows.map((row) => (row.querySelector("input[type=text], textarea, input:not([type])") as HTMLInputElement | null)?.value ?? clean(row.textContent));
    expect(labels.join(" | ")).toContain("Photovoltaik: Ist das Dach frei von Asbest (kein Asbest-Dach)?");
    expect(labels.join(" | ")).toContain("Hat der Mitarbeiter gesagt, dass sich Aroundhome telefonisch meldet – und ist der Kunde einverstanden?");
    expect(labels.join(" | ")).toContain("Hat der Mitarbeiter gefragt, ob noch Interesse an einer Photovoltaikanlage besteht?");
    expect(Array.from(dialog.querySelectorAll(".cq-fact small")).map((node) => clean(node.textContent)).join(" | ")).toContain("3 K.-o. · 3 Pflicht · 2 Prüfen · 3 Info"); // seit v513 ist „Nach der Wärmepumpe gefragt“ nur ein Hinweis
  }, 60_000);

  it("Zugang zu Aroundhome abgelehnt: Die Meldung sagt, was zu tun ist", async () => {
    const membership = table("memberships").find((row) => row.kind === "benutzer") ?? table("memberships")[0];
    const category = table("leadCategories")[0];
    const { AROUNDHOME_TEMPLATE, aroundhomeTemplateWith } = await import("../../../../shared/aroundhome");
    const saved = await callProcedure("leadops.saveDeliveryEndpoint", { membershipId: membership.id, categoryId: category.id, enabled: false, method: "POST", url: "https://coop-partners.aroundhome.de/api/v2/inquiries", sourceFilterMode: "alle", sourceSupplierIds: [], fieldFilters: [], headers: [{ name: "Authorization", value: "Bearer v459-beispiel-schluessel" }], authEnabled: false, auth: null, bodyTemplate: aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "" }), omitAutoFields: true, rotate: false, valueMappings: [] }) as { id: number };
    const denied = await callProcedure("leadops.testDeliveryEndpoint", { membershipId: membership.id, id: saved.id }) as { ok: boolean; status: number; responseBody: string };
    expect(denied).toMatchObject({ ok: false, status: 401 });
    expect(denied.responseBody).toContain("Im Endpoint ist ein Schlüssel eingetragen – bitte zuerst ohne ihn prüfen");
  }, 60_000);
});
