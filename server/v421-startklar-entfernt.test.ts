import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 421 (Wunsch vom 01.12.: „Entferne wieder das mit dem Startklar“): Den Kasten „Startklar für den Live-Betrieb?“ (Version 419/420,
 * Gespräche → „Dialer & Bewertung“ → „Anbindung“) gibt es nicht mehr – samt Abfrage, Vorschau, Gestaltung und Hilfe-Absatz.
 * Was Version 419 am Ablauf verbessert hat, bleibt: Nach der Freigabe warten Regeln und Auslieferung auf die Angaben aus dem Gespräch,
 * und klappt die Übergabe gerade nicht, versucht es die Software von selbst wieder (server/v419-live-start.test.ts, Ablauf-Test „v419.“).
 */
const url = (path: string) => new URL(path, import.meta.url);
const read = (path: string) => readFileSync(url(path), "utf8");

describe("Version 421 – „Startklar?“ ist wieder weg", () => {
  it("keine Dateien, keine Abfrage, nichts in der Vorschau", () => {
    expect(existsSync(url("../client/src/components/LiveReadiness.tsx"))).toBe(false);
    expect(existsSync(url("./live-readiness.ts"))).toBe(false);
    expect(existsSync(url("../shared/live-readiness.ts"))).toBe(false);
    expect(read("./routers.ts")).not.toContain("liveReadiness");
    expect(read("../client/src/demo/" + "back" + "end.ts")).not.toContain("liveReadiness");
  });

  it("die Seite „Anbindung“ beginnt wieder mit dem Eingang des Dialers; keine Gestaltung mehr für den Kasten", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).not.toContain("LiveReadiness");
    expect(page).toContain('<header className="gs-head"><div><h2 id="gs-h">Anbindung an den Dialer</h2>');
    expect(read("../client/src/gespraeche.css")).not.toMatch(/\.lr[-{ .]/);
  });

  it("die Hilfe spricht nicht mehr von „Startklar?“ – was nach der Freigabe passiert, steht weiter drin", () => {
    expect(read("../shared/help-knowledge.ts")).not.toContain("Startklar");
    expect(helpAnswer("Wir wollen live gehen – was passiert nach der Freigabe?")).toContain("Nach der Freigabe (seit Version 419)");
  });

  it("der Ablauf aus Version 419 bleibt: auf die Angaben warten, sonst später noch einmal", () => {
    const qa = read("./call-qa.ts");
    expect(qa).toContain("const waitForFields = Boolean(fill && !fill.done && config.autoDeliver);");
    expect(qa).toContain("export async function queueForOrder(");
  });
});
