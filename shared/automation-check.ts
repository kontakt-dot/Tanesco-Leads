/**
 * v441 – Regel-Check (Wunsch vom 04.12.: „Der Automatisierungsbuilder funktioniert nicht“ – auf die Rückfrage: „Die Regel greift nicht“).
 * Sagt je Regel in einfachen Worten, was sie aufhält – pausiert, gelöschte Kategorie, ein Feld, das es nicht gibt oder das nie ausgefüllt ist,
 * eine Auslieferung, die diese Kategorie gar nicht nimmt – und was sie in den letzten 14 Tagen getan hat. Gemeinsam für Server und Vorschau.
 * `problems` halten die Regel auf (sie greift dann nicht oder nicht so, wie beschrieben); `hints` erklären, was sie zuletzt getan hat.
 */
import { STANDARD_RULE_FIELDS, builderFieldKey, type BuilderField } from "./automation-builder";

export type CheckRule = { id: number; status: string; triggerType: string; sourceCategoryId: number; conditions: unknown; actionType: string | null; actionConfig: unknown; falseActionType: string | null; falseActionConfig: unknown };
export type CheckOrder = { id: number; orderNumber: string; status: string; categoryIds: number[]; active: boolean; hasBuyer: boolean };
export type CheckRuns = { executed: number; skipped: number; lastSkipped: string | null };
export type CheckInput = {
  categories: Array<{ id: number; name: string }>;
  /** Fachfelder je Kategorie (Schlüssel und Bezeichnung) */
  fieldsOf: (categoryId: number) => BuilderField[];
  /** neue Leads je Kategorie in den letzten 14 Tagen */
  leadsIn14Days: Map<number, number>;
  /** Wie oft war das Feld bei den letzten Leads der Kategorie ausgefüllt? `null` = keine Stichprobe */
  filled: (categoryId: number, fieldKey: string) => { filled: number; of: number } | null;
  orders: CheckOrder[];
  tagIds: Set<number>;
  statuses: readonly string[];
  /** Gespräche: „Freigeben & verkaufen“ an – nur dann laufen bei Leads aus Gesprächen die Regeln */
  callsRunRules: boolean;
  runs: CheckRuns;
};
export type RuleCheck = { problems: string[]; hints: string[] };

const TRIGGER_RUNS: Record<string, string> = { lead_erstellt: "wenn ein Lead neu entsteht", status_geändert: "wenn sich der Status eines Leads ändert" };
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});

export function checkRule(rule: CheckRule, input: CheckInput): RuleCheck {
  const problems: string[] = []; const hints: string[] = [];
  if (rule.status !== "aktiv") problems.push("Pausiert – die Regel läuft erst, wenn du sie einschaltest.");
  const category = input.categories.find((item) => item.id === Number(rule.sourceCategoryId)) ?? null;
  if (!category) problems.push("Die Ausgangs-Kategorie gibt es nicht mehr – bitte in der Regel eine Kategorie wählen.");
  // Bedingungen: Gibt es das Feld in dieser Kategorie – und ist es bei ihren Leads überhaupt ausgefüllt?
  const fields: BuilderField[] = [...STANDARD_RULE_FIELDS, ...(category ? input.fieldsOf(category.id) : [])];
  const conditions = Array.isArray(rule.conditions) ? rule.conditions as Array<{ field?: unknown; operator?: unknown }> : [];
  for (const condition of conditions) {
    const field = String(condition.field ?? "").trim(); if (!field) continue;
    const key = builderFieldKey(field, fields);
    if (!key) {
      // v442: Kein Feld der Kategorie – aber Angaben aus Anzeigen, Gesprächen oder der Schnittstelle stehen oft unter eigenem Namen in den Angaben des Leads
      // (die Regel liest auch sie). Nur wenn die letzten Leads es dort auch nicht haben, trifft die Bedingung nie zu. Bis v441 hieß es hier immer „trifft nie zu“.
      const stat = category ? input.filled(category.id, field) : null;
      if (stat && stat.filled > 0) continue;
      if (category && stat && stat.of >= 3) problems.push(`Das Feld „${field}“ gibt es in „${category.name}“ nicht, und es stand bei keinem der letzten ${stat.of} Leads in den Angaben – diese Bedingung trifft nie zu.`);
      else if (category) hints.push(`„${field}“ ist kein Feld der Kategorie „${category.name}“ – die Bedingung zählt nur, wenn die Leads es in ihren Angaben mitbringen.`);
      else problems.push(`Das Feld „${field}“ gibt es nicht – diese Bedingung trifft nie zu.`);
      continue;
    }
    if (!category || condition.operator === "gesetzt") continue;
    const stat = input.filled(category.id, key); const label = fields.find((item) => item.key === key)?.label ?? key;
    if (stat && stat.of >= 3 && stat.filled === 0) hints.push(`„${label}“ war bei keinem der letzten ${stat.of} Leads aus „${category.name}“ ausgefüllt – ohne Wert entscheidet die Regel so, als stünde dort nichts (bei Zahlen: 0).`);
  }
  // Aktionen: Auslieferung, Tag, Status – gibt es sie, und nimmt die Auslieferung Leads dieser Kategorie?
  const branch = (type: string | null, config: unknown, label: string) => {
    if (!type) return; const conf = record(config); const where = label ? ` (${label})` : "";
    if (type === "lead_bestellung_zuordnen") {
      const id = Number(conf.orderId) || 0; const order = input.orders.find((item) => item.id === id);
      if (!id) problems.push(`Keine Auslieferung gewählt${where} – bitte in der Regel unter „Offene Auslieferung“ wählen.`);
      else if (!order) problems.push(`Die gewählte Auslieferung${where} gibt es nicht mehr – bitte eine andere wählen.`);
      else if (!["offen", "aktiv"].includes(order.status)) problems.push(`Auslieferung ${order.orderNumber}${where} ist ${order.status} – sie nimmt keine Leads mehr.`);
      else {
        if (!order.active) problems.push(`Auslieferung ${order.orderNumber}${where} ist ausgeschaltet.`);
        if (!order.hasBuyer) problems.push(`Auslieferung ${order.orderNumber}${where} hat noch keinen Käufer.`);
        if (category && !order.categoryIds.includes(category.id)) {
          const names = order.categoryIds.map((categoryId) => input.categories.find((item) => item.id === categoryId)?.name).filter(Boolean).join(", ");
          problems.push(`Auslieferung ${order.orderNumber}${where} nimmt keine Leads der Kategorie „${category.name}“${names ? ` (nur ${names})` : ""} – bitte dort die Kategorie ergänzen oder eine andere Auslieferung wählen.`);
        }
      }
    }
    if (type === "lead_tags_setzen" && !input.tagIds.has(Number(conf.tagId) || 0)) problems.push(`Kein Tag gewählt${where} – bitte in der Regel einen wählen.`);
    if (type === "lead_status_aendern" && !input.statuses.includes(String(conf.status ?? ""))) problems.push(`Kein Status gewählt${where} – bitte in der Regel einen wählen.`);
  };
  branch(rule.actionType, rule.actionConfig, rule.falseActionType ? "wenn zutrifft" : "");
  branch(rule.falseActionType, rule.falseActionConfig, "sonst");
  // Was sie zuletzt getan hat
  if (category) {
    const recent = input.leadsIn14Days.get(category.id) ?? 0; const runs = input.runs.executed + input.runs.skipped;
    if (!recent) {
      const top = Array.from(input.leadsIn14Days.entries()).filter(([id, count]) => id !== category.id && count > 0).sort((a, b) => b[1] - a[1])[0];
      const other = top ? input.categories.find((item) => item.id === top[0]) : null;
      hints.push(`In den letzten 14 Tagen kam kein neuer Lead in „${category.name}“ – die Regel gilt nur für Leads dieser Kategorie.${other ? ` Die meisten kamen in „${other.name}“ (${top![1]}).` : ""}`);
    } else hints.push(`Letzte 14 Tage: ${recent} neue ${recent === 1 ? "Lead" : "Leads"} in „${category.name}“ – die Regel ${runs ? `lief ${runs}-mal (${input.runs.executed} ausgeführt, ${input.runs.skipped} übersprungen)` : `lief nie${rule.status === "aktiv" && TRIGGER_RUNS[rule.triggerType] ? ` (sie läuft, ${TRIGGER_RUNS[rule.triggerType]})` : ""}`}.`);
  }
  if (!input.callsRunRules) hints.push("Leads aus Gesprächen: „Freigeben & verkaufen“ ist aus – bei ihnen läuft keine Regel.");
  if (input.runs.lastSkipped) hints.push(`Zuletzt übersprungen: ${input.runs.lastSkipped}`);
  return { problems: Array.from(new Set(problems)), hints: Array.from(new Set(hints)) };
}

/** Ist das Feld bei diesem Lead ausgefüllt? Wie die Regel es liest: Fachfelder aus den Angaben, dazu Name, Kontakt, PLZ, Ort, Status, Lieferant. */
export function leadFieldFilled(lead: { metadata: unknown; firstName?: string | null; lastName?: string | null; email?: string | null; phone?: string | null; postcode?: string | null; city?: string | null; status?: string | null; supplierName?: string | null }, key: string): boolean {
  const data: Record<string, unknown> = { ...record(lead.metadata), firstName: lead.firstName, lastName: lead.lastName, email: lead.email, phone: lead.phone, postcode: lead.postcode, city: lead.city, status: lead.status, supplierName: lead.supplierName };
  const value = data[key]; return value !== null && value !== undefined && String(value).trim() !== "";
}
