import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { WATTFOX_PORTAL_STEPS } from "../shared/wattfox-webhook";

/**
 * Version 404 – WattFox erlaubt nur eine aktive Regel für dieselbe Kombination aus Advertiser, Werbefläche, Conversion-Target und
 * Tracking-Kategorie (Fehlermeldung im Portal vom 30.11.2026). Gibt es schon eine Regel mit „Alle“ (z. B. für eine andere Software),
 * wird sie auf die Ziel-Konfiguration „Tanesco Leads“ umgestellt. Dass zwei Regeln parallel laufen, stand bis v403 falsch in der Anleitung.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 404 – bestehende WattFox-Regel umstellen statt eine zweite anlegen", () => {
  it("Schritt 4 heißt „Regel umstellen oder anlegen“ und sagt, warum", () => {
    const step = WATTFOX_PORTAL_STEPS[3];
    expect(step.title).toBe("Regel umstellen oder anlegen");
    expect(step.text).toContain("bearbeite diese und wähl als Ziel-Konfiguration „Tanesco Leads“");
    expect(step.text).toContain("WattFox erlaubt nur eine aktive Regel für dieselben Einstellungen");
    expect(step.text).toContain("Zustellungsart „Serverseite“"); expect(step.text).toContain("Werbefläche und Advertiser „Alle“");
  });

  it("nirgends steht mehr, dass beide Regeln parallel laufen", () => {
    const texts = [read("../client/src/components/WattfoxConnect.tsx"), read("../shared/help-knowledge.ts"), read("../shared/wattfox-webhook.ts")].join("\n");
    expect(texts).not.toContain("beide Adressen"); expect(texts).not.toContain("darf weiterlaufen");
    expect(read("../client/src/components/WattfoxConnect.tsx")).toContain("Stellst du die Regel einer anderen Software auf „Tanesco Leads“ um, bekommt diese ab dann keine Meldungen mehr.");
  });

  it("die Hilfe erklärt die Fehlermeldung von WattFox", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "wattfox-webhook")!;
    expect(topic.answer).toContain("Eine andere aktive Regel zielt bereits auf dieselbe Kombination");
    for (const question of ["Bei WattFox kommt: Eine andere aktive Regel zielt bereits auf dieselbe Kombination", "Was heißt Geltungsbereich bei der WattFox-Regel?"]) {
      expect(helpAnswer(question), question).toContain("diese bearbeiten und als Ziel-Konfiguration „Tanesco Leads“ wählen");
    }
  });
});
