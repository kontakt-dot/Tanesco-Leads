import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * Version 546 – Wunsch vom 22.12., 19:33 (Bild der fehlgeschlagenen Gespräche mit „Welche: 22.12. 18:43 Aroundhome · 22.12. 18:41 Aroundhome · …“):
 * „Das will ich als Liste angezeigt bekommen.“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 546 – „Welche:“ bei den fehlgeschlagenen Gesprächen als Liste", () => {
  it("eine Liste für beide Stellen: je Gespräch eine Zeile (Tag und Uhrzeit, Kampagne), die ersten 10, „Alle … zeigen“", () => {
    const list = read("../client/src/components/FailedCallList.tsx");
    expect(list).toContain("export const FAILED_LIST_FIRST = 10;");
    expect(list).toContain('<p className="fc-list-head">{total === 1 ? "Welches:" : `Welche (${total.toLocaleString("de-DE")}):`}</p>');
    expect(list).toContain('<b className="fc-when">{moment(call.at)}</b><span className="fc-what">{call.campaign ?? ""}</span>');
    expect(list).toContain("{all ? \"Weniger zeigen\" : `Alle ${group.calls.length} zeigen (noch ${folded})`}");
    expect(list).toContain("und {group.more.toLocaleString(\"de-DE\")} weitere – die neuesten {group.calls.length} stehen hier");
    expect(list).not.toContain(" · "); // kein Fließtext mit Punkten mehr
  });

  it("Qualitätskontrolle und API Controlling nutzen sie – in einem div (eine Liste darf nicht in einem Absatz stehen)", () => {
    const qa = read("../client/src/components/CallQaWorkspace.tsx");
    expect(qa).toContain("const failedCallsLine = (group: FailedCallGroup | undefined, keep = false) => (failedMode && !keep ? null : <FailedCallList group={group} moment={wrongMoment} open={onOpen} />);"); // v577: die offenen stehen unten in der Liste
    expect(qa).toContain('{failed?.autoRetrying ? <div className="gq-failed-note">'); expect(qa).toContain("{failedCallsLine(failedCalls?.auto)}</div> : null}");
    expect(qa).toContain('{failed?.done ? <div className="gq-failed-done">'); expect(qa).toContain("{failedCallsLine(failedCalls?.done, true)}</div> : null}");
    const ac = read("../client/src/components/ApiControllingWorkspace.tsx");
    expect(ac).toContain("const which = (group: FailedCallGroup | undefined) => <FailedCallList group={group} moment={callMoment} href={callHref} />;");
    expect(ac).toContain('{failed.autoRetrying ? <div className="gq-failed-note ac-note">'); expect(ac).toContain("{which(calls?.auto)}</div> : null}");
    expect(ac).toContain('{failed.done ? <div className="gq-failed-done ac-note">'); expect(ac).toContain("{which(calls?.done)}</div> : null}");
  });

  it("Aussehen: nur Farben aus dem Theme (Gespräche --gl-…, sonst --lt-…), kein Hintergrund beim Zeigen", () => {
    const css = read("../client/src/gespraeche.css"); const block = css.slice(css.indexOf("/* Version 546 – „Welche:“ als Liste"));
    expect(block.length).toBeGreaterThan(200); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b/i); expect(block).not.toMatch(/rgba?\(/);
    expect(block).toContain(".fc-when{flex:none;font-weight:650;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--gl-accent,var(--lt-accent))}");
    expect(block).not.toMatch(/:hover\{[^}]*background/);
  });

  it("Hilfe: „Welche Gespräche sind fehlgeschlagen?“ beschreibt die Liste", () => {
    const help = HELP_TOPICS.find((item) => item.id === "fehlgeschlagen-welche-528")!;
    expect(help.answer).toContain("Seit Version 546 als Liste");
    expect(helpAnswer("Welche Gespräche sind fehlgeschlagen?")).toContain("Seit Version 546 als Liste");
  });
});
