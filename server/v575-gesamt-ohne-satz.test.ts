import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/**
 * Version 575 – Bild vom 29.12., 14:19 (Dashboard → Auslieferungsverteilung, Zeile „Gesamt“):
 * „unten dieses Gesamt – die Beschreibung brauchen wir nicht“. Der Satz „Umsatz gesamt … = … PPL (Firmenkunden: …) + … validiert (Plattformen: …)“
 * unter „Gesamt“ ist weg. Die Zahlen bleiben: der Betrag in „Gesamt“ (= Gesamtumsatz oben), beim Drüberfahren „… PPL + … validiert“.
 */
describe("Version 575 – kein Satz unter „Gesamt“", () => {
  const dashboard = read("../client/src/components/LiveDashboard.tsx");
  const css = read("../client/src/bausteine.css");

  it("die Zeile mit dem Satz gibt es nicht mehr", () => {
    expect(dashboard).not.toContain("CashSumRow");
    expect(dashboard).not.toContain("db-cash-sum");
    expect(dashboard).not.toContain("Umsatz gesamt <b>");
    expect(dashboard).not.toContain("(Firmenkunden: jeder ausgelieferte Lead wird bezahlt)");
    expect(dashboard).not.toContain("(Plattformen: Geld aus Partnerprogramm und Schnittstelle)");
    expect(css).not.toContain(".db-cash-sum");
  });

  it("der Betrag in „Gesamt“ bleibt – mit der Aufteilung beim Drüberfahren", () => {
    expect(dashboard).toContain('return <span className="db-cash is-total" title={`${money(cash.ppl)} PPL + ${money(cash.validated)} validiert`}><b>{money(cash.amount)}</b></span>;');
    expect(dashboard).toContain("{/* v575 (Bild vom 29.12., 14:19): kein erklärender Satz mehr unter „Gesamt“");
  });

  it("Hilfe", () => {
    expect(helpAnswer("Wie lese ich den Umsatz Gesamt im Dashboard – PPL und validiert?")).toContain("Seit Version 575 steht unter „Gesamt“ kein erklärender Satz mehr");
  });
});
