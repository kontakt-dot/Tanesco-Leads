import { seesCampaign } from "./call-training";
import { campaignKey, leadCampaignCall } from "./dialer-campaign";

/**
 * v470 (Wunsch vom 09.12.: „Bau hier einen Filter ein mit Kampagne von den Gesprächen – also z. B. Aroundhome oder Wattfox auswählbar“):
 * Filter „Kampagne“ der Seite „Leads“.
 *
 * Die Kampagne eines Leads ist die Kampagne seines Gesprächs – desselben Gesprächs, das auch für die Auslieferung zählt („Leads aus dieser
 * Kampagne gehen an“): das neueste freigegebene, sonst das neueste mit Kampagne. Leads ohne Gespräch (z. B. von Lieferanten oder aus einer
 * Datei) haben keine Kampagne – sie stehen unter „Ohne Kampagne“.
 *
 * Die Kampagne bleibt intern: Käufer- und Lieferanten-Zugänge und die Qualitätskontrolle filtern nicht danach (der Server übergeht die
 * Eingabe dort). Wer unter „Gespräche“ nur bestimmte Kampagnen sieht (v468), bekommt auch hier nur sie zur Auswahl.
 * Reine Rechnung: Server und Vorschau geben dieselben Zeilen hinein.
 */
export type LeadCall = { id: number; leadId: number | null; campaign: string | null; decision?: string | null };

/** Je Lead der Name seiner Kampagne. Leads ohne Gespräch mit Kampagne fehlen in der Antwort. */
export function campaignByLead(calls: readonly LeadCall[]): Map<number, string> {
  const byLead = new Map<number, LeadCall[]>();
  for (const call of calls) { if (!call.leadId || !campaignKey(call.campaign)) continue; const list = byLead.get(call.leadId) ?? []; list.push(call); byLead.set(call.leadId, list); }
  const out = new Map<number, string>();
  for (const [leadId, list] of Array.from(byLead)) { const call = leadCampaignCall(list); if (call?.campaign) out.set(leadId, call.campaign); }
  return out;
}

/** Wert der Auswahl „Ohne Kampagne“. Kampagnen stehen als „k:Name“ im Auswahlfeld – so kann keine Kampagne wie diese Wahl heißen. */
export const NO_CAMPAIGN_VALUE = "ohne";
/** Der Wert einer Kampagne im Auswahlfeld. */
export const campaignValue = (name: string): string => `k:${name}`;

/** Die Wahl im Auswahlfeld in die Abfrage übersetzt: „k:Name“ = diese Kampagne, „ohne“ = Leads ohne Kampagne („“), leer = alle. */
export function campaignInput(value: string | null | undefined): { campaign?: string } {
  const text = String(value ?? "");
  if (text === NO_CAMPAIGN_VALUE) return { campaign: "" };
  if (text.startsWith("k:") && text.slice(2).trim()) return { campaign: text.slice(2).trim() };
  return {};
}

/** Gehört der Lead zur gewählten Kampagne? `wanted` „“ = Leads ohne Kampagne. Groß-/Kleinschreibung und Leerzeichen sind egal. */
export const leadInCampaign = (campaign: string | null | undefined, wanted: string): boolean =>
  campaignKey(wanted) ? campaignKey(campaign) === campaignKey(wanted) : !campaignKey(campaign);

/** Darf dieser Zugang nach dieser Kampagne filtern? Wer nur bestimmte Kampagnen sieht (v468), filtert nur nach ihnen – und nach „Ohne Kampagne“. */
export const mayFilterCampaign = (visible: readonly string[] | null | undefined, wanted: string): boolean =>
  !campaignKey(wanted) || seesCampaign(visible, wanted);

/** Für die Auswahl: eingerichtete Kampagnen und Kampagnen, die nur an Gesprächen stehen – jede einmal, nach Namen sortiert. */
export function campaignChoices(configured: ReadonlyArray<string | null | undefined>, fromCalls: ReadonlyArray<string | null | undefined>, visible?: readonly string[] | null): string[] {
  const byKey = new Map<string, string>();
  for (const name of [...configured, ...fromCalls]) {
    const text = String(name ?? "").replace(/\s+/g, " ").trim(); const key = campaignKey(text);
    if (key && !byKey.has(key) && seesCampaign(visible, text)) byKey.set(key, text);
  }
  return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b, "de"));
}

