import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Version 425 (02.12.): „Der Lead-Log hier ist nicht angepasst – der Text geht weiter, als die Breite es zulässt.“ Lange Antworten der
 * Schnittstelle (JSON ohne Leerzeichen, z. B. die Rückmeldung von Wattfox) verbreiterten die Spalte im Lead-Log; der Rest wurde abgeschnitten.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 425 – Lead-Log bleibt in seiner Breite", () => {
  it("lange Antworten der Schnittstelle (ohne Leerzeichen) brechen um, statt die Spalte zu verbreitern", () => {
    const css = read("../client/src/index.css");
    expect(css).toContain(".lead-log-list{position:relative;margin:0;padding:0;list-style:none;display:grid;grid-template-columns:minmax(0,1fr);gap:14px}");
    expect(css).toContain(".lead-log-item{position:relative;display:flex;gap:12px;align-items:flex-start;min-width:0}");
    expect(css).toContain(".lead-log-item p,.lead-log-item strong{overflow-wrap:anywhere;word-break:break-word}");
  });
});
