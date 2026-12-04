import { describe, expect, it } from "vitest";
import { checkRule, type CheckInput } from "../shared/automation-check";

/**
 * Version 442 – Regel-Check: Ein Feld, das kein Feld der Kategorie ist, kann trotzdem in den Angaben der Leads stehen (aus Anzeigen, Gesprächen
 * oder der Schnittstelle, z. B. „zeitrahmen“) – die Regel liest auch diese Angaben. Version 441 meldete dafür immer „trifft nie zu“. Jetzt nur,
 * wenn die letzten Leads es auch nicht mitbringen; ohne Stichprobe ein Hinweis. Alle Namen erfunden.
 */
const input = (filled: CheckInput["filled"]): CheckInput => ({
  categories: [{ id: 2, name: "Photovoltaik" }], fieldsOf: () => [], leadsIn14Days: new Map([[2, 30]]), filled,
  orders: [], tagIds: new Set(), statuses: ["neu", "genehmigt"], callsRunRules: true, runs: { executed: 4, skipped: 0, lastSkipped: null },
});
const rule = { id: 1, status: "aktiv", triggerType: "lead_erstellt", sourceCategoryId: 2, conditions: [{ field: "zeitrahmen", operator: "gleich", value: "sofort" }], actionType: "lead_freigeben", actionConfig: {}, falseActionType: null, falseActionConfig: null };

describe("Version 442 – Regel-Check liest die Angaben der Leads", () => {
  it("kommt das Feld in den Angaben der letzten Leads vor, hält es die Regel nicht auf", () => {
    expect(checkRule(rule, input(() => ({ filled: 9, of: 30 }))).problems).toEqual([]);
  });
  it("haben es die letzten Leads auch nicht: trifft nie zu – mit der Zahl der geprüften Leads", () => {
    expect(checkRule(rule, input(() => ({ filled: 0, of: 30 }))).problems).toEqual(["Das Feld „zeitrahmen“ gibt es in „Photovoltaik“ nicht, und es stand bei keinem der letzten 30 Leads in den Angaben – diese Bedingung trifft nie zu."]);
  });
  it("zu wenige oder keine Leads zum Prüfen: nur ein Hinweis, kein „greift nicht“", () => {
    for (const sample of [null, { filled: 0, of: 2 }]) {
      const check = checkRule(rule, input(() => sample));
      expect(check.problems).toEqual([]); expect(check.hints).toContain("„zeitrahmen“ ist kein Feld der Kategorie „Photovoltaik“ – die Bedingung zählt nur, wenn die Leads es in ihren Angaben mitbringen.");
    }
  });
});
