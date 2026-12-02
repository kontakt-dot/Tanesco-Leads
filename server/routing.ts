export type ChainCandidate = { id: number; priority: number; status: "aktiv" | "inaktiv"; stopCount: number; hasOrder?: boolean };
export type FieldCondition = { field: string; operator: "gleich" | "ungleich" | "größer_als" | "kleiner_als" | "größer_gleich" | "kleiner_gleich" | "zwischen" | "nicht_zwischen" | "enthält" | "gesetzt"; value?: string };

/**
 * Feste Verteilung: Passen mehrere Ketten zu einem Lead, kommt immer zuerst die mit der kleinsten Zahl bei „Reihenfolge“
 * (bei gleicher Zahl die ältere Kette). Es wird nicht abgewechselt – dieselbe Art Lead geht immer denselben Weg.
 */
export function selectNextChain(chains: ChainCandidate[]) {
  return chains.filter((chain) => chain.status === "aktiv" && chain.stopCount > 0).sort((a, b) => a.priority - b.priority || a.id - b.id)[0];
}

/**
 * v430: Zahl aus einem Feldwert – auch mit Einheit oder deutscher Schreibweise („150 kg“ → 150, „1.200 kWh“ → 1200, „12,5“ → 12,5).
 * Bis v429 zählte nur eine reine Zahl; „150 kg“ war keine – „über 140 kg“ traf dann nie zu und die Regel nahm den Sonst-Zweig.
 */
export function numericValue(value: string): number {
  const text = value.trim(); if (!text) return 0; // wie bisher (Number("") = 0): ein leeres Feld zählt als 0
  const direct = Number(text.replace(",", ".")); if (Number.isFinite(direct)) return direct;
  const match = /-?\d[\d.\s]*(?:,\d+)?/.exec(text); if (!match) return Number.NaN;
  let raw = match[0].replace(/\s/g, "").replace(/\.$/, "");
  if (raw.includes(",")) raw = raw.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(raw)) raw = raw.replace(/\./g, "");
  return Number(raw);
}
/** v430: „gleich“/„ungleich“ ohne Rücksicht auf Groß- und Kleinschreibung und Leerzeichen am Rand („Satteldach“ = „satteldach “). */
const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export function conditionsMatch(data: Record<string, unknown>, conditions: FieldCondition[], mode: "alle" | "mindestens_eine") {
  if (!conditions.length) return true;
  const matches = conditions.map((condition) => {
    const raw = data[condition.field]; const value = raw === undefined || raw === null ? "" : String(raw);
    if (condition.operator === "gesetzt") return value.trim().length > 0;
    if (condition.operator === "gleich") return sameText(value, condition.value ?? "");
    if (condition.operator === "ungleich") return !sameText(value, condition.value ?? "");
    if (condition.operator === "enthält") return value.toLowerCase().includes((condition.value ?? "").toLowerCase());
    const number = numericValue(value); const comparison = condition.value ?? "";
    if (!Number.isFinite(number)) return false;
    if (condition.operator === "größer_als") return number > numericValue(comparison);
    if (condition.operator === "kleiner_als") return number < numericValue(comparison);
    if (condition.operator === "größer_gleich") return number >= numericValue(comparison);
    if (condition.operator === "kleiner_gleich") return number <= numericValue(comparison);
    const [from, until] = comparison.split("|").map((part) => numericValue(part));
    const within = Number.isFinite(from) && Number.isFinite(until) && number >= from && number <= until;
    return condition.operator === "zwischen" ? within : !within;
  });
  return mode === "alle" ? matches.every(Boolean) : matches.some(Boolean);
}

export function canExecuteAutomation(source: { supplierId: number | null; metadata: Record<string, unknown> }, rule: { supplierId: number | null; conditions: FieldCondition[]; conditionMode: "alle" | "mindestens_eine" }) {
  if (rule.supplierId && rule.supplierId !== source.supplierId) return false;
  return conditionsMatch(source.metadata, rule.conditions, rule.conditionMode);
}
