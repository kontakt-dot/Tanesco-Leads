/**
 * v494 (Frage vom 11.12.: „Was heißt hier dieses ‚Hängend‘? Was ist das? Wir müssen das auch fixen.“): Warum ein Lead „Hängend“ ist – in einfachen Worten,
 * aus dem Vermerk im Lead-Log, mit dem er „Hängend“ wurde. „Hängend“ heißt: Der Lead kommt allein nicht weiter, ein Mensch muss entscheiden.
 *  - kurz: steht in der Liste unter dem Status („3× nicht angekommen“), lang: beim Drüberfahren, im Weg des Leads und über der Liste.
 */
export type HoldKind = "auslieferung" | "gespraech" | "regel" | "kein_kaeufer" | "sonst";
export type HoldReason = { kind: HoldKind; short: string; long: string };

const WHAT_NOW = "Selbst entscheiden: noch einmal ausliefern, an einen anderen Käufer geben oder deaktivieren.";

export function holdReasonOf(note: string | null | undefined): HoldReason {
  const text = String(note ?? "").trim();
  const gaveUp = /nach (\d+) Versuchen aufgegeben/i.exec(text);
  if (gaveUp) { const tries = Number(gaveUp[1]); return { kind: "auslieferung", short: `${tries}× nicht angekommen`, long: `Die Software hat den Lead ${tries}-mal an die Auslieferung geschickt – er kam nicht an (Absage oder keine Antwort). Dann hat sie aufgehört. ${WHAT_NOW}` }; }
  const days = /seit (\d+) Tagen nicht angekommen(?: \((\d+) Versuche\))?/i.exec(text);
  if (days) return { kind: "auslieferung", short: `${days[1]} Tage nicht angekommen`, long: `Die Software hat es ${days[1]} Tage lang alle 2½ Stunden versucht${days[2] ? ` (${days[2]}-mal)` : ""} – der Empfänger war nicht erreichbar oder gestört. Dann hat sie aufgehört. ${WHAT_NOW}` };
  if (/^Automatisierung:/i.test(text)) return { kind: "regel", short: "Regel: prüfen", long: `Eine Regel unter „Automatisierung“ hat den Lead zum Prüfen angehalten (${text.replace(/^Automatisierung:\s*/i, "") || "ohne Namen"}). Ansehen und freigeben, ausliefern oder deaktivieren.` };
  if (/Auslieferung ohne Abnehmer/i.test(text)) return { kind: "kein_kaeufer", short: "kein Käufer nahm ihn", long: `Kein Käufer der Lieferkette hat den Lead genommen. ${WHAT_NOW}` };
  if (/Gespr(ä|ae)ch|Pr(ü|ue)fung|Pr(ü|ue)ffrage|Nachpr(ü|ue)fung|Einarbeitung/i.test(text)) return { kind: "gespraech", short: "Gespräch prüfen", long: "Das Gespräch steht auf „Zur Prüfung“. Der Lead geht erst raus, wenn jemand das Gespräch anhört und freigibt (unter „Gespräche“)." };
  return { kind: "sonst", short: "bitte ansehen", long: "Der Lead kommt allein nicht weiter – bitte ansehen und selbst entscheiden (Lead-Log)." };
}
/** Über der Liste im Reiter „Hängend“: was das heißt und was zu tun ist. */
export const HOLD_EXPLAINED = "„Hängend“ heißt: Der Lead kommt allein nicht weiter – ein Mensch muss entscheiden. Unter dem Status steht der Grund: Die Software hat ihn mehrmals vergeblich ausgeliefert und aufgehört, sein Gespräch wartet auf eine Prüfung, oder eine Regel hat ihn angehalten. Was du tun kannst: anhaken → „Ausliefern“ (noch einmal oder an einen anderen Käufer), das Gespräch prüfen – oder deaktivieren.";
