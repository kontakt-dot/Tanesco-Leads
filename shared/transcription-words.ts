/**
 * v573 – Auswertung der KI-Abweichungen vom 28.12., Punkt A1 (Go des Nutzers: „passt alles“): Die Abschrift kennt die Firmennamen.
 * Der Dienst, der die Aufnahme in Text umwandelt, bekommt HausKompass, Aroundhome, Wärmekraft, WattFox und „Photovoltaik Angebotsvergleich“ mit –
 * dann schreibt er sie öfter richtig (statt „A&O“, „R&V“ oder „Haus Campus“). Hilft bei HausKompass, dem Aroundhome-Satz, „Wärmekraft am Ende“ und
 * dem Wattfox-Schlusssatz. Kostet nichts extra.
 *  - OpenAI (Whisper): als `prompt` – ein kurzer deutscher Satz mit den Namen.
 *  - Deepgram (nova-2): als `keywords` – einzelne Wörter mit leichtem Schub (1,5).
 * Damit sich die Abschrift nichts ausdenkt: Whisper schreibt den Satz manchmal in stille Stellen. Eine bloße Liste dieser Namen in der Abschrift zählt
 * deshalb nicht – sie wird vor der Bewertung entfernt (withoutNameList). Nichts wirkt rückwirkend: nur Aufnahmen, die ab jetzt abgeschrieben werden.
 */
export const TRANSCRIPTION_NAMES = ["HausKompass", "Aroundhome", "Wärmekraft", "WattFox"] as const;
/** Der Satz für Whisper (`prompt`) – Sprache Deutsch wie die Aufnahme. */
export const TRANSCRIPTION_PROMPT = "Telefonat auf Deutsch. Firmennamen: HausKompass, Aroundhome, Wärmekraft, WattFox, Photovoltaik Angebotsvergleich.";
/** Wörter für Deepgram (`keywords`, je Wort ein Parameter) – einzelne Wörter, keine Wortgruppen. */
export const DEEPGRAM_KEYWORDS: ReadonlyArray<readonly [string, number]> = [["HausKompass", 1.5], ["Aroundhome", 1.5], ["Wärmekraft", 1.5], ["WattFox", 1.5], ["Photovoltaik", 1], ["Angebotsvergleich", 1]];
/** Die Parameter für Deepgram – an die Adresse angehängt (`&keywords=…`). */
export const deepgramKeywordParams = () => DEEPGRAM_KEYWORDS.map(([word, boost]) => `&keywords=${encodeURIComponent(`${word}:${boost}`)}`).join("");

const NAME = "(?:haus\\s?kompass|around\\s?home|w(?:ä|ae)rme\\s?kraft|watt\\s?fox|photovoltaik[\\s-]?angebots?[\\s-]?vergleich|photovoltaik|angebotsvergleich)";
const GLUE = "(?:\\s*[,;/·|]\\s*|\\s+(?:und|oder|sowie)\\s+|\\s+)";
/** Drei oder mehr der Namen hintereinander, nur durch Komma, „und“ oder Leerzeichen getrennt – so redet niemand am Telefon. */
const NAME_LIST = new RegExp(`(?:firmennamen\\s*:\\s*)?${NAME}(?:${GLUE}${NAME}){2,}\\s*[.!]?`, "gi");
/** Der Satz für Whisper selbst (oder sein Anfang) – falls die Abschrift ihn wiedergibt. */
const PROMPT_ECHO = /telefonat\s+auf\s+deutsch\.?/gi;

/**
 * Bloße Namenslisten (und den Satz für Whisper) aus einer Abschrift entfernen. Ein Name im Satz („… hier ist Maya vom HausKompass“) bleibt –
 * nur Listen aus drei oder mehr Namen ohne andere Wörter dazwischen fallen weg.
 */
export function withoutNameList(text: string): string {
  const source = String(text ?? ""); if (!source) return source;
  const cleaned = source.replace(NAME_LIST, " ").replace(PROMPT_ECHO, " ");
  if (cleaned === source) return source;
  return cleaned.replace(/[ \t]{2,}/g, " ").replace(/ +\n/g, "\n").replace(/\n +/g, "\n").trim();
}
/** Steht in der Abschrift eine bloße Namensliste (oder der Satz für Whisper)? */
export const hasNameList = (text: string) => new RegExp(NAME_LIST.source, "i").test(String(text ?? "")) || new RegExp(PROMPT_ECHO.source, "i").test(String(text ?? ""));
