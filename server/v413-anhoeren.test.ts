import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EDGE_SECONDS, FULL_LISTEN, HEARD_PERCENT, HEARD_SHARE, heardPercent, isHeard, listenMissingText, mergeRanges } from "../shared/call-training";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 413 (Wünsche vom 01.12.): Die Qualitätskontrolle muss ein Gespräch ganz anhören (100 %, zuerst hieß es 80 %), bevor sie freigibt,
 * zur Prüfung legt oder zurückweist – immer, nicht nur in der Einarbeitung. Inhaber und Admins entscheiden weiter sofort.
 * Gilt für alle, die nicht Inhaber oder Admin sind (auch wenn die Mitarbeiterin noch als Vertrieb angelegt ist) und auch für die
 * Prüffragen – sonst ginge die Freigabe ohne Einarbeitung über eine geänderte Antwort. Gespräche ohne Aufnahme sind nicht gesperrt.
 * Der Ablauf mit Datenbank steht im Ablauf-Test („v410.“ und „v411.“), die Oberfläche in den Vorschau-Tests v410, v411 und v413.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const DECIDE = "Bitte das Gespräch erst anhören – die ganze Aufnahme (100 %). Danach kannst du entscheiden.";
const ANSWER = "Bitte das Gespräch erst anhören – die ganze Aufnahme (100 %). Danach kannst du die Prüffragen beantworten.";

describe("Version 413 – erst ganz anhören, dann entscheiden", () => {
  it("die ganze Aufnahme: 100 % – Anfang und Ende zählen bis auf eine Sekunde, Lücken bis 0,5 s schließen sich", () => {
    expect(HEARD_SHARE).toBe(1); expect(HEARD_PERCENT).toBe(100); expect(EDGE_SECONDS).toBe(1);
    // so meldet der Abspieler ein ganz gehörtes Gespräch: die ersten Bruchteile fehlen (er setzt erst an), dazwischen kleine Lücken
    const full = mergeRanges([[0.5, 60.2], [60.5, 132.4]], 133); expect(full).toEqual([[0, 133]]);
    expect(isHeard(full, 133)).toBe(true); expect(heardPercent(full, 133)).toBe(100);
    // fehlt mehr, ist es nicht ganz gehört
    const late = mergeRanges([[2, 133]], 133); expect(late).toEqual([[2, 133]]); expect(isHeard(late, 133)).toBe(false); expect(heardPercent(late, 133)).toBe(98);
    const early = mergeRanges([[0, 131.5]], 133); expect(early).toEqual([[0, 131.5]]); expect(isHeard(early, 133)).toBe(false);
    const gap = mergeRanges([[0, 60], [62, 133]], 133); expect(gap).toEqual([[0, 60], [62, 133]]); expect(isHeard(gap, 133)).toBe(false); // zwei Sekunden übersprungen
    expect(isHeard(mergeRanges([[0, 106]], 133), 133)).toBe(false); // 80 % reichen nicht mehr
    // ohne bekannte Länge kein Ende – der Anfang zählt trotzdem ab 0
    expect(mergeRanges([[0.6, 40]])).toEqual([[0, 40]]);
  });

  it("Server: alle drei Entscheidungen gesperrt, bis die ganze Aufnahme gehört ist – ohne Bedingung „Einarbeitung“, ohne Ausnahme für „Zur Prüfung“", () => {
    const qa = read("./call-qa.ts");
    expect(qa).toContain(`if (call.recordingUrl && !options.mayDecideUnheard && !(await listenerSkips(db, tenantId, userId, call.campaign)) /* v466: Sonderrecht „darf vorspulen“ */) { const missing = await listenGate(db, tenantId, call, userId, "entscheiden"); if (missing) throw new Error(missing); }`); // v466: wer bei seiner Kampagne „darf vorspulen“ hat, entscheidet wie Inhaber und Admins – v493: die Sperre fragt listenGate
    expect(listenMissingText(FULL_LISTEN, "entscheiden")).toBe(DECIDE); // Stufe 1 und ohne Einarbeitung: derselbe Satz wie bisher
    expect(qa).not.toContain('config.trainingMode && call.recordingUrl && input.decision !== "pruefen"');
    // „ganz gehört“ rechnet aus den gespielten Stellen – wer vor v413 nur 80 % gehört hat, hört den Rest noch
    const training = read("./call-training.ts");
    expect(training).toContain("const ranges = mergeRanges(readRanges(row.ranges), row.durationSeconds);\n  return { ranges, heard: isHeard(ranges, row.durationSeconds) };");
    expect(training).toContain("return Boolean(row) && listenNeedMet(need, completeOf(row).ranges, row.durationSeconds);"); // v493: ohne Stufe 2 heißt das „ganz gehört“ (listenNeedMet ohne need = isHeard)
    expect(training).toContain("const complete = listenNeedMet(need, ranges, duration); const counts = listenCounts(need, ranges, duration);");
    expect(training).toContain("const justHeard = !existing?.heardAt && counts;");
    expect(training).not.toContain("Math.max(heardPercent(ranges, duration), 80)");
  });

  it("Server: die Prüffragen erst nach dem Anhören – wer sie setzt, kommt vom Router mit; Inhaber und Admins bleiben frei", () => {
    const qa = read("./call-qa.ts");
    expect(qa).toContain("listener?: { userId: number; mayDecideUnheard: boolean }");
    expect(qa).toContain(`if (listener && record.recordingUrl && !listener.mayDecideUnheard && !(await listenerSkips(db, tenantId, listener.userId, record.campaign)) /* v466: Sonderrecht „darf vorspulen“ */) { const missing = await listenGate(db, tenantId, record, listener.userId, "die Prüffragen beantworten"); if (missing) throw new Error(missing); }`); // v493: listenGate
    expect(listenMissingText(FULL_LISTEN, "die Prüffragen beantworten")).toBe(ANSWER);
    const routers = read("./routers.ts");
    expect(routers).toContain("return callQa.setQualificationAnswer(db, tenant.id, input.callId, input.key, input.answer, input.note ?? null, { userId: ctx.user.id, mayDecideUnheard: await decidesWithoutListening(ctx.user.id) });");
    expect(routers).toContain('return context?.membership.role === "inhaber" || context?.membership.role === "admin";');
  });

  it("Oberfläche: gesperrt ohne Einarbeitung, alle drei Knöpfe und die Antworten; Anzeige bis 100 % und Hinweis auch ohne Einarbeitung", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain("const locked = !agentView && Boolean(data.recordingUrl) && !data.mayDecideUnheard && !listen.heard;"); // v438: Agenten entscheiden ohnehin nicht
    expect(page).toContain('disabled={review.isPending || locked} title={locked ? lockHint("entscheiden") :'); // v444: sonst der Hinweis auf die KI-Notiz bzw. „verkaufen“
    expect(page).toContain('disabled={locked || agentView} title={locked ? lockHint("die Prüffragen beantworten") : undefined}'); // v438: Agenten lesen die Antworten nur
    // v493: der Hinweis sagt in Stufe 2, dass die roten und orangen Stellen reichen – sonst wie bisher
    expect(page).toContain('const lockHint = (what: string) => byPassages ? `Erst die roten und orangen Stellen anhören – danach kannst du ${what}` : `Erst ganz anhören – bei 100 % der Aufnahme kannst du ${what}`;');
    expect(page).toContain("{(training || !data.mayDecideUnheard) && !agentView && <ListenMeter tracker={listen.tracker} locked={locked} training={training} need={listenNeed} onJump={canPlay ? jump : null} />}"); // v438: Agenten ohne Anzeige
    expect(page).toContain("{(training || locked) && <div className={`tr-advice ${locked ? \"is-locked\" : \"\"}`}>");
    expect(page).toContain("Erst ganz anhören, dann entscheiden: Freigeben, Zur Prüfung und Zurückweisen gehen erst, wenn die ganze Aufnahme gelaufen ist (100 %) – die Prüffragen auch. Lädt die Aufnahme nicht, sag einem Admin Bescheid.");
    expect(page).not.toContain('const waits = locked && key !== "pruefen"'); expect(page).not.toContain("80 %");
    const meter = read("../client/src/components/CallTraining.tsx");
    expect(meter).toContain("const shown = snap.heard ? HEARD_PERCENT : Math.min(snap.percent, HEARD_PERCENT - 1);");
    expect(meter).toContain('Angehört: <b>{shown} %</b> · bei {HEARD_PERCENT} % {locked ? "kannst du entscheiden" : "zählt es"}');
    expect(meter).toContain('{training ? "Angehört – zählt für deine Erfolge" : "Angehört – du kannst jetzt entscheiden"}');
    expect(meter).toContain('<span className="tr-meter-bar" aria-hidden="true"><i style={{ width: `${shown}%` }} /></span>'); // ohne den Strich bei 80 %
    const css = read("../client/src/gespraeche.css");
    expect(css).toContain(".gq-choice.is-waiting.is-on{opacity:1}"); expect(css).toContain(".gq-answer.is-waiting:not(.is-on){opacity:.45}"); // die aktuelle Wahl bleibt kräftig
    expect(css).not.toContain("left:80%");
  });

  it("Vorschau rechnet genauso – Entscheidung, Prüffragen und „ganz gehört“", () => {
    const demo = read("../client/src/demo/" + "back" + "end.ts");
    // v493: die Sperre fragt demoListenGate – wie listenGate am Server (Stufe 1 und ohne Einarbeitung: ganz anhören, derselbe Satz; Stufe 2: die roten und orangen Stellen)
    expect(demo).toContain('if (row.recordingUrl && !planRun && !demoMayDecideUnheard(row.campaign as string | null)) { const missing = demoListenGate(row, "entscheiden"); if (missing) fail(missing); }'); // v441: nicht bei der geplanten Freigabe (die wurde nach dem Anhören geplant)
    expect(demo).toContain('if (record.recordingUrl && !demoMayDecideUnheard(record.campaign as string | null)) { const missing = demoListenGate(record, "die Prüffragen beantworten"); if (missing) fail(missing); }'); // v466: je Kampagne – Sonderrecht „darf vorspulen“
    expect(demo).toContain("return listenMissingText(need, what); }");
    expect(demo).toContain("const ranges = mergeRanges(readRanges(row.ranges), duration); return { ranges, duration, heard: isHeard(ranges, duration) };");
    expect(demo).not.toContain("Math.max(percent, 80)");
  });

  it("Hilfe, Einstellungen und die Texte der Rolle sagen es", () => {
    expect(helpAnswer("Muss die Qualitätskontrolle erst anhören?")).toContain("Die Qualitätskontrolle muss jedes Gespräch erst ganz anhören – die ganze Aufnahme, 100 %. Erst dann gehen Freigeben, Zur Prüfung und Zurückweisen – und die Prüffragen.");
    expect(helpAnswer("Wer darf in der Einarbeitung entscheiden?")).toContain("Anhören (gilt immer, auch ohne Einarbeitung): Wer nicht Inhaber oder Admin ist, entscheidet erst, wenn die ganze Aufnahme gelaufen ist – 100 %");
    for (const question of ["Muss man 100 % anhören?", "Warum kann ich nicht freigeben?", "Muss sie das ganze Gespräch anhören?"]) expect(helpAnswer(question)).toContain("Einarbeitung (für neue Leute im Team):");
    expect(read("../client/src/components/CallQaWorkspace.tsx")).toContain("<li>Anhören gilt immer, auch ohne Einarbeitung: Wer nicht Inhaber oder Admin ist (z. B. die Qualitätskontrolle), entscheidet erst, wenn die ganze Aufnahme gelaufen ist (100 %) – auch „Zur Prüfung“ und die Prüffragen. Inhaber und Admins können immer entscheiden.</li>");
    expect(read("../client/src/components/MemberDirectory.tsx")).toContain("Sieht nur „Gespräche“ und „Leads“: Gespräche ganz anhören, dann Prüffragen beantworten, freigeben, zur Prüfung legen oder zurückweisen. Leads nur ansehen, ohne Preise.");
  });
});
