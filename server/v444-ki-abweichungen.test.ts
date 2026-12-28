import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { aiViewOf, differsFromAi, directionOf, disagreementProblem, feedbackCsv, feedbackTable, filterFeedback, FEEDBACK_COLUMNS, FEEDBACK_REASONS, isFeedbackReason, NOTE_MIN, reasonLabel, summarizeFeedback, valueText } from "../shared/call-ai-feedback";
import { AGENT_MUTATIONS, agentMay } from "../shared/agent-role";
import { QUALITY_LEAD_QUERIES, QUALITY_MUTATIONS, qualityMay } from "../shared/quality-role";
import { HELP_TOPICS } from "../shared/help-knowledge";

/**
 * Version 444 – Wunsch vom 06.12.: „Bau noch eine Notiz-Funktion: Wenn der Agent nicht einig mit der KI ist, schreibt er dazu – damit wir die Fehler
 * sammeln und darauf basierend die Gesprächs-KI optimieren können. Am besten im Einarbeitungsmodus eine Übersicht, eine Datenbank, wo die KI nicht
 * übereinstimmt mit Agenten.“ Abläufe mit Datenbank: „v444.“; Oberfläche: Vorschau v444. Alle Namen erfunden.
 */
const read = (path: string) => readFileSync(path, "utf8");
const row = (over: Record<string, unknown> = {}) => ({ kind: "entscheidung", aiValue: "freigegeben", humanValue: "zurueckgewiesen", reason: "interesse", note: "Kunde wollte nur Infos.", status: "offen", questionLabel: null, createdAt: new Date("2026-12-06T13:32:00Z"), callId: 41, agentName: "Mara Lindner", campaign: "PV Herbst", author: "Jonas Keller", categoryName: "Photovoltaik", ...over });

describe("Version 444 – der eigene Vorschlag der KI", () => {
  it("erst ihr erster Vorschlag, dann ihr aktueller – bei älteren Gesprächen ihre eigene Entscheidung", () => {
    expect(aiViewOf({ aiFirstDecision: "freigegeben", aiDecision: "zurueckgewiesen" })).toBe("freigegeben"); // eine geänderte Prüffrage verschiebt ihn nicht
    expect(aiViewOf({ aiFirstDecision: null, aiDecision: "pruefen" })).toBe("pruefen");
    expect(aiViewOf({ decision: "freigegeben", decidedBy: "automatisch" })).toBe("freigegeben"); // vor der Einarbeitung: die KI hat selbst entschieden
    expect(aiViewOf({ decision: "freigegeben", decidedBy: "manuell" })).toBeNull(); // von Hand ohne Vorschlag: unbekannt
    expect(aiViewOf({ decision: "offen", decidedBy: "automatisch" })).toBeNull();
    expect(differsFromAi({ aiDecision: "freigegeben" }, "zurueckgewiesen")).toBe(true);
    expect(differsFromAi({ aiDecision: "freigegeben" }, "freigegeben")).toBe(false);
    expect(differsFromAi({}, "freigegeben")).toBe(false); // ohne Vorschlag keine Abweichung
  });

  it("Notiz: in der Einarbeitung Pflicht (Grund und ein Satz), sonst freiwillig", () => {
    expect(disagreementProblem(null, true)).toMatch(/woran die KI falsch lag/);
    expect(disagreementProblem({ reason: "interesse", note: "ok" }, true)).toMatch(/schreib kurz dazu/);
    expect(disagreementProblem({ reason: "erfunden", note: "Ein ganzer Satz." }, true)).toMatch(/woran die KI falsch lag/);
    expect(disagreementProblem({ reason: "interesse", note: "Kunde wollte nur Infos." }, true)).toBeNull();
    expect(disagreementProblem(null, false)).toBeNull();
    expect(disagreementProblem({ reason: "erfunden" }, false)).toBe("Diesen Grund gibt es nicht.");
    expect(NOTE_MIN).toBe(5);
    expect(FEEDBACK_REASONS.map((item) => item.key)).toEqual(["name", "telefonisch", "zustimmung", "schlusssatz", "zeitrahmen", "interesse", "eigentuemer", "vor_ort", "waermepumpe", "einwilligung", "woher", "kontakt", "geteilt", "prueffrage", "daten", "entscheider", "aufnahme", "sonstiges"] /* v513: dazu „telefonisch“, Zustimmung, Wärmepumpe */); // v484: 14 feste Gründe, v496: 15 (Schlusssatz)
    expect(isFeedbackReason("aufnahme")).toBe(true); expect(reasonLabel("daten")).toBe("Kontaktdaten falsch oder fehlen");
  });
});

describe("Version 444 – Zahlen, Filter, Herunterladen", () => {
  it("Richtung: KI zu streng (sie war strenger als der Mensch) oder zu locker", () => {
    expect(directionOf("zurueckgewiesen", "freigegeben")).toBe("zu_streng");
    expect(directionOf("pruefen", "freigegeben")).toBe("zu_streng");
    expect(directionOf("freigegeben", "zurueckgewiesen")).toBe("zu_locker");
    expect(directionOf("ja", "nein")).toBeNull(); // Prüffragen haben keine Richtung
    expect(valueText("pruefen")).toBe("Zur Prüfung"); expect(valueText("keine")).toBe("keine Antwort"); expect(valueText(null)).toBe("–");
  });

  it("Übersicht: offen, mit Notiz, je Art und Grund, Richtung und die am häufigsten geänderten Prüffragen", () => {
    const rows = [row(), row({ humanValue: "freigegeben", aiValue: "zurueckgewiesen", reason: "prueffrage", status: "erledigt" }), row({ kind: "prueffrage", aiValue: "ja", humanValue: "nein", reason: null, note: null, questionLabel: "Eigentümer?" }), row({ kind: "prueffrage", aiValue: "ja", humanValue: "nein", reason: null, note: "Mieter.", questionLabel: "Eigentümer?" }), row({ kind: "agent", aiValue: "zurueckgewiesen", humanValue: "freigegeben", reason: "interesse" })];
    const stats = summarizeFeedback(rows);
    expect(stats).toMatchObject({ total: 5, open: 4, withNote: 4, byKind: { entscheidung: 2, prueffrage: 2, agent: 1 }, byReason: { interesse: 2, prueffrage: 1 }, direction: { zu_locker: 1, zu_streng: 2 } });
    expect(stats.topQuestions).toEqual([{ label: "Eigentümer?", count: 2, changes: { "Ja → Nein": 2 } }]);
  });

  it("Filter: Art, Grund, Status und Suche (auch im Grund)", () => {
    const rows = [row({ id: 1 }), row({ id: 2, kind: "prueffrage", reason: null, questionLabel: "Eigentümer?", status: "erledigt" }), row({ id: 3, agentName: "Timo Brandt", reason: "aufnahme" })];
    expect(filterFeedback(rows, { kind: "prueffrage" }).map((item) => item.id)).toEqual([2]);
    expect(filterFeedback(rows, { status: "offen" }).map((item) => item.id)).toEqual([1, 3]);
    expect(filterFeedback(rows, { status: "erledigt" }).map((item) => item.id)).toEqual([2]);
    expect(filterFeedback(rows, { search: "timo" }).map((item) => item.id)).toEqual([3]);
    expect(filterFeedback(rows, { search: "verständlich" }).map((item) => item.id)).toEqual([3]); // „Aufnahme schlecht verständlich“
    expect(filterFeedback(rows, { reason: "interesse" }).map((item) => item.id)).toEqual([1, 2].filter((id) => id === 1));
  });

  it("Herunterladen: eine Zeile je Notiz, deutsche Zeit, Semikolon – Formeln werden entschärft", () => {
    expect(FEEDBACK_COLUMNS).toEqual(["Datum", "Gespräch", "Art", "Prüffrage", "KI", "Mensch", "Richtung", "KI unsicher oder falsch" /* v496 */, "Begründung der KI" /* v484 */, "Grund der KI stimmt?" /* v513 */, "Grund", "Notiz", "Agent", "Kampagne", "Kategorie", "Von", "Status"]);
    const [first] = feedbackTable([row()]);
    expect(first).toEqual(["06.12.2026 14:32", "41", "Entscheidung", "", "Freigeben", "Zurückweisen", "KI zu locker", "KI falsch", "", "" /* v513: Grund der KI stimmt? */, "Interesse falsch eingeschätzt", "Kunde wollte nur Infos.", "Mara Lindner", "PV Herbst", "Photovoltaik", "Jonas Keller", "offen"]);
    const csv = feedbackCsv([row({ note: "=HYPERLINK(\"x\"); sagt \"nein\"" })]);
    expect(csv.split("\r\n")[0]).toBe(FEEDBACK_COLUMNS.join(";"));
    expect(csv).toContain(`"'=HYPERLINK(""x""); sagt ""nein"""`);
  });
});

describe("Version 444 – Rechte, Schnittstelle und Oberfläche", () => {
  it("Agenten: Einspruch zu eigenen Gesprächen und die eigene Notiz ändern – keine Übersicht, kein Erledigen", () => {
    expect(Array.from(AGENT_MUTATIONS).sort()).toEqual(["addCallAiFeedback", "noteCallAiFeedback"]);
    expect(agentMay("addCallAiFeedback", true)).toBe(true);
    expect(agentMay("callAiFeedbackOverview", false)).toBe(false); expect(agentMay("setCallAiFeedbackStatus", true)).toBe(false);
    expect(agentMay("reviewCall", true)).toBe(false); // ein Agent entscheidet weiter nichts
    expect(QUALITY_MUTATIONS.has("noteCallAiFeedback")).toBe(true); expect(qualityMay("callAiFeedbackOverview", false)).toBe(false);
  });

  it("Server: Pflicht in der Einarbeitung, Sammlung bei Entscheidung, Prüffrage und Planen – und der eigene Vorschlag der KI bleibt", () => {
    const qa = read("server/call-qa.ts"); const plan = read("server/call-release-plan.ts"); const routers = read("server/routers.ts"); const store = read("server/call-ai-feedback.ts");
    expect(qa).toContain("disagreementProblem(input.disagreement, trainingCovers(config, call.campaign) && differsFromAi(call, input.decision))"); // v451: Einarbeitung je Kampagne
    expect(qa).toContain("feedback.recordDecisionFeedback(db, tenantId, call, userId, input.decision, input.disagreement ?? (options.bulk ? { note: \"Massenaktion in der Liste – ohne Klick, ob der Grund der KI stimmt\" } : null)"); // v573: Massenaktion (v572) in der Auswertung erkennbar
    expect(qa).toContain("feedback.recordAnswerFeedback(db, tenantId, record, listener?.userId ?? null");
    expect(qa).toContain("aiFirstDecision: aiDecision /* v444"); // bei der Bewertung
    expect(qa).toContain("...(!call.aiFirstDecision && aiViewOf(call) ? { aiFirstDecision: aiViewOf(call) } : {})"); // die erste Entscheidung von Hand hält ihn fest
    expect(plan).toContain("differsFromAi(call, \"freigegeben\")");
    for (const name of ["callAiFeedbackOverview:", "setCallAiFeedbackStatus:", "addCallAiFeedback:", "noteCallAiFeedback:"]) expect(routers, name).toContain(name);
    expect(routers).toMatch(/INTERNAL_QUERIES = new Set\(\[[^\]]*"callAiFeedbackOverview"/);
    expect(routers).toMatch(/const OPERATOR_MUTATIONS = new Set\(\[[^\]]*"noteCallAiFeedback"/); // Vertrieb und Support: Notiz zu ihrer Abweichung
    expect(store).toContain("if (!values) { if (existing) await db.delete(callAiFeedback)"); // wieder einig → Zeile weg
    const migration = read("drizzle/0143_ki_abweichungen.sql"); expect(migration).toContain("CREATE TABLE `callAiFeedback`"); expect(migration).toContain("ADD `aiFirstDecision`");
    expect(read("drizzle/meta/_journal.json")).toContain('"tag": "0143_ki_abweichungen"');
    expect(read("server/call-training.ts")).toContain("coalesce(${callRecords.aiFirstDecision}, ${callRecords.aiDecision})"); // „Einig mit der KI“ mit ihrem eigenen Vorschlag
  });

  it("Oberfläche: Kasten unter den Knöpfen, Notizen am Gespräch, „Siehst du das anders?“, Reiter „KI-Abweichungen“ und der Weg von der Karte „Einarbeitung“", () => {
    const page = read("client/src/components/CallQaWorkspace.tsx"); const parts = read("client/src/components/CallAiFeedback.tsx"); const card = read("client/src/components/CallTraining.tsx"); const css = read("client/src/gespraeche.css");
    expect(page).toContain("if (aiView && aiView !== decision && (training || Boolean(aiReason) /* v573 (E3): gegen die KI – ein Klick, ob ihr Grund stimmt */ || (decision === \"freigegeben\" && (phoneMissing || hausKompassMissing)))) { setPending(key); return; }"); // Einarbeitung: erst Grund und Notiz (v484: auch beim Freigeben ohne Aroundhome-Satz, v496: ohne HausKompass)
    expect(page).toContain("<DisagreementBox key={pending}"); expect(page).toContain("<CallAiNotes items={aiNotes} canEdit");
    expect(page).toContain("<DisagreementBox key={`f${followUp.id}`} after"); // sonst: gleich gespeichert, die Notiz danach freiwillig
    expect(page).toContain("<AgentObjection callId={callId}");
    // eigener Menüpunkt in „Dialer & Bewertung“ (Wunsch vom 06.12.) – kein Reiter oben
    // v465–v472 ein eigener Punkt neben „Agenten“ – seit v473 wieder ein Abschnitt in „Dialer & Bewertung“ (Wunsch vom 09.12., 23:08: „Mach KI-Abweichungen wieder als Feld bei Dialer und Bewertung rein“)
    expect(page).toContain('["abweichungen", MessageSquareWarning, DEVIATIONS_AREA]'); expect(page).toContain('{tab === "abweichungen" && <CallAiDeviations onOpenCall={onOpenCall} />}');
    expect(page).not.toContain("DeviationsButton"); expect(page).not.toContain('view === "abweichungen"'); expect(page).toContain("Controlling<DeviationsCount /></Button>"); // die Zahl der offenen steht am Knopf (v524: „Einrichtung“ statt „Dialer & Bewertung“; v528: „Controlling“)
    expect(page).toContain('onDeviations={quality ? undefined : () => go("einstellungen", null, DEVIATIONS_AREA)}'); // die Qualitätskontrolle sieht die Übersicht nicht
    // untereinander (Wunsch vom 06.12.): Memo → Knöpfe und „Freigabe planen“ → KI-Notiz → Notiz zur Entscheidung
    const at = (text: string) => { const index = page.indexOf(text); expect(index, text).toBeGreaterThan(0); return index; };
    const order = [at('{dialer?.note && <div className="gq-memo"'), at('<div className="gq-decide-row">'), at("<ReleasePlan callId={callId}"), at("{pending && aiView && <DisagreementBox"), at('<Input className="gq-decide-input"')];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(card).toContain("KI-Abweichungen{data.deviationsOpen ?");
    for (const text of ["Du entscheidest anders als die KI", "Woran lag die KI falsch?", "Siehst du das anders?", "Ich sehe das anders", "Einig mit der KI", "Häufigste Gründe", "Am häufigsten geänderte Prüffragen", "Gespräch öffnen"]) expect(parts, text).toContain(text);
    // Farben nur über die Werte des Schemas – kein eigenes Rot oder Lila in den neuen Regeln
    const block = css.slice(css.indexOf("Version 444 – KI-Abweichungen"));
    expect(block).not.toMatch(/#bc001d|#fb2c36|#9d95ff|#b3abff|rgba\(188,0,29|rgba\(157,149,255/i);
    expect(css).toContain(".gq-stage,.cq-list-panel,.gq-detail,.cq-dialog,.gq-settings,.ka-page,.gq-bar-host{"); expect(css).toContain("html:not(.dark) .gq-settings,html:not(.dark) .ka-page,html:not(.dark) .gq-bar-host{"); // v466: auch die Filterleiste der Gespräche
  });

  it("Hilfe kennt die KI-Abweichungen", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "ki-abweichungen");
    expect(topic).toBeTruthy();
    for (const question of ["Wo sehe ich die KI-Abweichungen?", "Ich bin nicht einig mit der KI – wo schreibe ich das hin?", "Wie können wir die Gesprächs-KI optimieren?"]) expect(topic!.keys.test(question), question).toBe(true);
  });
});

describe("Version 444 – Verkaufen auch gegen die KI, Leads für die Qualitätskontrolle nur auf Wunsch", () => {
  it("„Freigeben & verkaufen“: auch bei „Nur empfangen“ für dieses eine Gespräch – und geplant („dann gleich verkaufen“)", () => {
    const qa = read("server/call-qa.ts"); const plan = read("server/call-release-plan.ts"); const routers = read("server/routers.ts"); const page = read("client/src/components/CallQaWorkspace.tsx");
    expect(qa).toContain('const config = input.sell && input.decision === "freigegeben" && !stored.autoDeliver ? { ...stored, autoDeliver: true } : stored;');
    expect(qa).toContain('if (input.decision === "freigegeben" && config.autoDeliver) await deliverAfterApproval(db, tenantId, target.id, userId, decidedAt);'); // derselbe Weg wie „Sofort ausliefern“
    expect(plan).toContain("plannedReleaseSell: Boolean(input.sell) && !config.autoDeliver"); expect(plan).toContain("sell: Boolean(row.sell)");
    expect(routers).toContain("/** v444: „Freigeben & verkaufen“ auch bei „Nur empfangen“ */ sell: z.boolean().optional()");
    expect(page).toContain('...(data.autoDeliver ? [] : [["verkaufen", "gruen", "Freigeben & verkaufen"]');
    expect(page).toContain('review.mutate({ callId, decision: decisionOfChoice(pending), note, disagreement: value, sell: pending === "verkaufen" })'); // auch mit der KI-Notiz wird verkauft
    expect(page).toContain("dann gleich verkaufen");
    const migration = read("drizzle/0143_ki_abweichungen.sql"); expect(migration).toContain("ADD `plannedReleaseSell` boolean DEFAULT false NOT NULL"); expect(migration).toContain("ADD `qualityLeads` boolean DEFAULT false NOT NULL");
  });

  it("Qualitätskontrolle: „Leads“ standardmäßig aus – einschalten nur Inhaber und Admins (Team → „Ansicht“), der Server sperrt sonst", () => {
    expect(Array.from(QUALITY_LEAD_QUERIES).sort()).toEqual(["getLeadAuditLog", "getLeadDetail", "leadsOverview", "leadsPeriod", "listLeadTags", "listLeadsPaged", "listSuppliers"]);
    expect(qualityMay("listLeadsPaged", false)).toBe(true); expect(qualityMay("listLeadsPaged", false, { leads: false })).toBe(false); expect(qualityMay("listCalls", false, { leads: false })).toBe(true);
    expect(qualityMay("listCategories", false, { leads: false })).toBe(true); // die Gespräche brauchen die Kategorien
    expect(qualityMay("setMemberQualityLeads", true)).toBe(false); // nie das Teammitglied selbst
    const routers = read("server/routers.ts");
    expect(routers).toMatch(/const ADMIN_ONLY_MUTATIONS = new Set\(\[[^\]]*"setMemberQualityLeads"/);
    expect(routers).toContain("const leads = QUALITY_LEAD_QUERIES.has(name) ? flags.leads : true;"); // v483: beide Schalter in einem Zug (qualityFlags)
    expect(read("server/customer-area.ts")).toContain("qualityLeads: Boolean(settings?.qualityLeads)");
    const workspace = read("client/src/components/QualityWorkspace.tsx"); expect(workspace).toContain('const pages = PAGES.filter((item) => item.page !== "Leads" || leadsOn);'); expect(workspace).toContain('{page === "Leads" && leadsOn ? <LiveLeads readOnly contactsHidden={contactsHidden} /> : <CallQaWorkspace quality leads={leadsOn} />}'); // v483: dazu „Kontaktdaten verbergen“
    const member = read("client/src/components/MemberDetail.tsx"); expect(member).toContain("if (isQualityRole(data.membership)) return <QualityVisibility data={data} onDone={onDone} />;"); expect(member).toContain("trpc.leadops.setMemberQualityLeads.useMutation");
    expect(read("client/src/components/CallQaWorkspace.tsx")).toContain("{leadsAllowed && <button type=\"button\" className=\"gq-link\" title={`Lead ${data.leadPublicId} auf der Lead-Seite öffnen`}");
  });
});
