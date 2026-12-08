import { soundsLike } from "./sounds-like";
/** Qualifizierungsfragen je Kampagne (Gesprächsbewertung): Standardfragen + regelbasierte Auswertung eines Transkripts. */
/**
 * Regel je Frage: „ko“ = Nein führt zur Zurückweisung, „required“ = Ja ist Pflicht für die Freigabe, „info“ = nur zur Auswertung.
 * v452 „review“ (Prüfen): Nein = zur Prüfung – ein Mensch schaut es sich an; nie zurückgewiesen, nie allein freigegeben
 * (Wunsch vom 08.12.: „einmal bei Nein nachbohren – mehr als zweimal muss man individuell prüfen“).
 */
export type QualificationRule = "ko" | "required" | "review" | "info";
export const QUALIFICATION_RULES: readonly QualificationRule[] = ["ko", "required", "review", "info"];
/** „onlyFor“: Frage gilt nur, wenn es im Gespräch um dieses Produkt geht – sonst entfällt sie (zählt als erfüllt). */
export type QuestionScope = "photovoltaik" | "waermepumpe";
export type QualificationQuestion = { key: string; label: string; hint?: string; rule?: QualificationRule; onlyFor?: QuestionScope | null };
export const SCOPE_LABEL: Record<QuestionScope, string> = { photovoltaik: "Photovoltaik", waermepumpe: "Wärmepumpe" };
const SCOPE_PATTERN: Record<QuestionScope, RegExp> = { photovoltaik: /photovoltaik|pv-?anlage|solaranlage|solarstrom|solarmodul|\bpv\b/i, waermepumpe: /wärmepumpe|waermepumpe/i };
/** Geht es im Gespräch um dieses Produkt? */
export const transcriptCovers = (transcript: string, scope: QuestionScope) => SCOPE_PATTERN[scope].test(transcript);
/** Rückruf erkennen: Kunde und Mitarbeiter hatten schon Kontakt – der Firmenname muss dann nicht noch einmal fallen. */
export const isCallback = (transcript: string) => /rückruf|zurückruf|ruf(e|en)? (sie |dich |nochmal |noch mal |kurz )*zurück|zurückgerufen|zurückrufen|wie (besprochen|vereinbart|verabredet|abgesprochen)|wir (hatten|haben) (ja |doch )?(schon|bereits|gestern|vorhin|heute|neulich|letzte woche|vor kurzem|kürzlich)( \w+){0,3} (telefoniert|gesprochen)|(letztes|letzten|vorigen|unser) (gespräch|telefonat)|sie hatten (mich |uns )?(um (einen )?(rück)?anruf|angerufen)|hatten sie (mich |uns )?angerufen|ich melde mich (wie|nochmal|noch mal|erneut)/i.test(transcript);
/** Fragen, die für dieses Gespräch nicht gelten (z. B. Dachfläche bei einem reinen Wärmepumpen-Gespräch), zählen als erfüllt. */
export function applyQuestionScope(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const out = { ...answers };
  for (const question of questions) if (question.onlyFor && !transcriptCovers(transcript, question.onlyFor)) out[question.key] = { answer: "ja", note: `Entfällt – im Gespräch geht es nicht um ${SCOPE_LABEL[question.onlyFor]}.` };
  return out;
}
/** Wird im Gespräch ausdrücklich eine Gas-Wärmepumpe bzw. Gas-Hybridheizung genannt? Dass der Kunde heute mit Gas heizt, zählt nicht. */
const GAS_HEAT_PUMP = /(erd|flüssig)?gas[- ]?wärmepumpe|gasbetriebene[nr]? wärmepumpe|gas[- ]?hybrid|hybrid[- ]?(heizung|wärmepumpe|anlage|gerät|system)|wärmepumpe (mit|auf|über) (erd|flüssig)?gas\b/i;
export const mentionsGasHeatPump = (transcript: string) => GAS_HEAT_PUMP.test(transcript);
/** Fragen zur Erdgas-Wärmepumpe erkennt man am Wortlaut (Vorlage Wattfox und eigene Fragen gleichermaßen). */
export const isGasHeatPumpQuestion = (question: Pick<QualificationQuestion, "label">) => /erdgas|gas-?\s?wärmepumpe/i.test(question.label);
/**
 * Erdgas-Wärmepumpe: Ein „Nein“ der KI zählt nur, wenn im Gespräch ausdrücklich eine Gas-Wärmepumpe (oder Gas-Hybridheizung) genannt wird.
 * Schließt die KI nur aus Andeutungen darauf (z. B. „heizt heute mit Gas“), ist die Frage unklar – das Gespräch geht zur Prüfung statt in die Zurückweisung.
 * Antworten von Hand laufen nicht durch diese Regel.
 */
export function softenGasHeatPumpNo(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isGasHeatPumpQuestion(question) || current?.answer !== "nein" || mentionsGasHeatPump(transcript)) continue;
    out[question.key] = { answer: "unklar", note: `Nicht eindeutig: Im Gespräch wird keine Erdgas-Wärmepumpe genannt – bitte reinhören.${current.note ? ` Einschätzung der KI: ${current.note}` : ""}` };
  }
  return out;
}
export const RULE_LABEL: Record<QualificationRule, string> = { ko: "K.-o. (Nein = zurückgewiesen)", required: "Pflicht (Ja für Freigabe)", review: "Prüfen (Nein = zur Prüfung)", info: "Nur Auswertung" };
export type QualificationAnswer = { answer: "ja" | "nein" | "unklar"; note?: string };
export const DEFAULT_QUALIFICATION_QUESTIONS: QualificationQuestion[] = [
  { key: "frage_photovoltaik", label: "Hat der Mitarbeiter nach Photovoltaik gefragt?", rule: "info" },
  { key: "frage_waermepumpe", label: "Hat der Mitarbeiter nach einer Wärmepumpe gefragt?", rule: "info" },
  { key: "frage_wintergarten", label: "Hat der Mitarbeiter nach einem Wintergarten gefragt?", rule: "info" },
  { key: "interesse", label: "Hat der Kunde generell Interesse?", rule: "ko" },
  { key: "vor_ort_termin", label: "Stimmt der Kunde einem Vor-Ort-Termin innerhalb eines Monats zu?", rule: "required" },
  { key: "telefonische_kontaktaufnahme", label: "Ist eine telefonische Kontaktaufnahme erwünscht?", rule: "required" },
  { key: "alle_fragen_gestellt", label: "Wurden alle Fragen gestellt?", rule: "info" },
];
const slug = (text: string) => text.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48) || "frage";
export function normalizeQuestions(input: Array<Partial<QualificationQuestion>> | null | undefined): QualificationQuestion[] {
  const seen = new Set<string>(); const out: QualificationQuestion[] = [];
  for (const item of input ?? []) { const label = String(item?.label ?? "").trim(); if (!label) continue; let key = String(item?.key ?? "").trim() || slug(label); while (seen.has(key)) key = `${key}_2`; seen.add(key); const rule: QualificationRule = item?.rule && QUALIFICATION_RULES.includes(item.rule) ? item.rule : "info"; out.push({ key, label: label.slice(0, 200), rule, ...(item?.hint ? { hint: String(item.hint).slice(0, 500) } : {}), ...(item?.onlyFor === "photovoltaik" || item?.onlyFor === "waermepumpe" ? { onlyFor: item.onlyFor } : {}) }); }
  return out;
}

const NEG = /(kein interesse|nicht interessiert|nein danke|keinen bedarf|nicht anrufen|nicht mehr anrufen|nicht angerufen|keine anrufe|keine weitergabe|daten löschen|löschen sie meine daten|nicht gewünscht|nicht erwünscht|kein termin|keinen termin)/i;
const OFFERS_LABEL = /bis zu (3|drei)|(3|drei) angebote|fachpartner/; const HANDOVER_LABEL = /angebotsvergleich|meldet sich|übergabe/;
/** Regelbasierte Antworten aus dem Transkript (ohne KI): Stichworte je Frage; „unklar“, wenn nichts Belastbares gefunden wird. */
export function answerQuestionsHeuristically(questions: QualificationQuestion[], transcript: string): Record<string, QualificationAnswer> {
  const text = transcript.toLowerCase(); const answers: Record<string, QualificationAnswer> = {};
  const mentions = (pattern: RegExp) => pattern.test(text);
  /** „bis zu 3 Angebote von Fachpartnern“ */
  const offersAnswer = (): QualificationAnswer => mentions(/(bis zu|maximal|höchstens|bis) (3|drei) (angebote|angeboten|fachpartner\w*|fachbetrieb\w*|partner\w*|firmen|anbieter\w*|installateur\w*|unternehmen)|(3|drei) (angebote|fachpartner\w*|fachbetrieb\w*) (bekommen|erhalten|melden|zugeschickt)/) ? { answer: "ja", note: "Bis zu 3 Angebote von Fachpartnern wurden angekündigt" } : mentions(/(3|drei) (angebote|fachpartner|fachbetriebe|partner)|mehrere angebote|angebote vergleichen/) ? { answer: "unklar", note: "Angebote erwähnt, die Zahl „bis zu 3“ nicht eindeutig" } : { answer: "nein", note: "Nicht gesagt, dass der Kunde bis zu 3 Angebote von Fachpartnern bekommt" };
  /** „Photovoltaik Angebotsvergleich meldet sich“ */
  const handoverAnswer = (): QualificationAnswer => mentions(/angebotsvergleich/) && mentions(/meldet sich|melden sich|wird sich .{0,60}melden|werden sich .{0,60}melden|ruft (sie )?an|kommt auf sie zu|kontaktiert sie|nimmt kontakt|setzt sich .{0,20}in verbindung/) ? { answer: "ja", note: "Übergabe an „Photovoltaik Angebotsvergleich“ wurde angekündigt" } : mentions(/angebotsvergleich/) ? { answer: "unklar", note: "Angebotsvergleich genannt, Ankündigung unklar" } : { answer: "nein", note: "Keine Ankündigung, dass sich Photovoltaik Angebotsvergleich meldet" };
  for (const question of questions) {
    const label = question.label.toLowerCase(); const key = question.key;
    let answer: QualificationAnswer = { answer: "unklar" };
    if (/hauskompass/.test(label)) answer = mentions(/hauskompass|haus-kompass|haus kompass/) || soundsLike(transcript, "HausKompass") ? { answer: "ja", note: "HausKompass (oder ein gleich klingender Name) wurde genannt" } : isCallback(transcript) ? { answer: "ja", note: "Rückruf – der Firmenname muss nicht noch einmal genannt werden" } : { answer: "nein", note: "HausKompass kommt im Gespräch nicht vor" };
    else if (/eigentümer|eigentuemer|entscheider/.test(label)) answer = mentions(/(bin|sind) (nicht|kein) (der )?eigentümer|mieter|gehört (mir )?nicht|muss (ich )?(erst )?(meine|meinen|mit)/) ? { answer: "nein", note: "Kunde ist nicht Eigentümer/Entscheider oder muss Rücksprache halten" } : mentions(/eigentümer|eigentuemer|gehört (uns|mir)|unser haus|mein haus|entscheide/) ? { answer: "ja", note: "Eigentum/Entscheidung wurde angesprochen" } : { answer: "unklar" };
    else if (/6 monate|sechs monate|monaten/.test(label)) answer = mentions(/(1|2|3|4|5|6|ein|zwei|drei|vier|fünf|sechs) monat|zeitnah|so schnell wie möglich|schnellstmöglich|möglichst (schnell|bald)|sofort|umgehend|diesen (sommer|herbst|winter|frühling)|dieses jahr|nächsten (monat|wochen)|bald|frühjahr|kommt auf das angebot|je nach angebot|wenn das angebot (passt|stimmt)|hängt vom angebot/) ? { answer: "ja", note: "Kunde will zeitnah umsetzen (ein genauer Termin ist nicht nötig)" } : mentions(/nächstes jahr|übernächstes|in (ein|zwei|drei) jahr|irgendwann|frühestens in (7|8|9|10|11|12)|erst in (7|8|9|10|11|12|einem jahr)|länger als (6|sechs) monate/) ? { answer: "nein", note: "Kunde will ausdrücklich erst später als in 6 Monaten umsetzen" } : { answer: "unklar" };
    else if (OFFERS_LABEL.test(label) && HANDOVER_LABEL.test(label)) { const handover = handoverAnswer(); const offers = offersAnswer(); answer = handover.answer === "ja" && offers.answer === "ja" ? { answer: "ja", note: "Übergabe angekündigt: „Photovoltaik Angebotsvergleich“ meldet sich, bis zu 3 Angebote von Fachpartnern" } : handover.answer === "nein" || offers.answer === "nein" ? { answer: "nein", note: [handover.answer === "nein" ? handover.note : null, offers.answer === "nein" ? offers.note : null].filter(Boolean).join(" · ") } : { answer: "unklar", note: [handover.answer !== "ja" ? handover.note : null, offers.answer !== "ja" ? offers.note : null].filter(Boolean).join(" · ") }; } // beides in einer Frage (Wattfox): Ja nur, wenn beides gesagt wurde
    else if (OFFERS_LABEL.test(label)) answer = offersAnswer();
    else if (HANDOVER_LABEL.test(label)) answer = handoverAnswer();
    else if (/dachfläche|dachflaeche|quadratmeter|\bqm\b|m²/.test(label)) { const sizes = Array.from(text.matchAll(/(\d{1,4})(?:[.,]\d+)?\s*(?:qm|m²|m2|quadratmeter)/g)).map((match) => Number(match[1])); const small = mentions(/(unter|weniger als|kleiner als|keine|nicht mal|nur) (\d|1\d|zwanzig|zehn|fünfzehn) (qm|m²|quadratmeter)|dach (ist )?(zu|sehr) klein|kein(e)? (eigenes )?dach|keine dachfläche/); answer = small || (sizes.length > 0 && Math.max(...sizes) <= 20) ? { answer: "nein", note: "Dachfläche ist nicht größer als 20 m²" } : sizes.length > 0 ? { answer: "ja", note: `Dachfläche genannt: ${Math.max(...sizes)} m²` } : mentions(/(über|mehr als|größer als|mindestens) (20|zwanzig)|genug (dach)?fläche|ausreichend (dach)?fläche|großes dach|große dachfläche|dachfläche (ist )?(groß|ausreichend)/) ? { answer: "ja", note: "Dachfläche ist größer als 20 m²" } : { answer: "unklar" }; }
    else if (/erdgas|gas-?wärmepumpe|gaswärmepumpe/.test(label)) answer = mentionsGasHeatPump(text) ? { answer: "nein", note: "Kunde interessiert sich vor allem für eine Erdgas-Wärmepumpe" } : mentions(/wärmepumpe|waermepumpe/) ? { answer: "ja", note: "Keine Erdgas-Wärmepumpe als Hauptinteresse erkennbar" } : { answer: "unklar" };
    else if (/interesse/.test(label)) answer = NEG.test(text) ? { answer: "nein", note: "Kunde äußert kein Interesse" } : mentions(/interess|gerne|klingt gut|möchte|hätte gern|angebot/) ? { answer: "ja", note: "Kunde zeigt Interesse" } : { answer: "unklar" };
    else if (/photovoltaik|pv\b/.test(label)) answer = { answer: mentions(/photovoltaik|pv-anlage|solaranlage/) ? "ja" : "nein", note: mentions(/photovoltaik|pv-anlage|solaranlage/) ? "Photovoltaik wurde angesprochen" : "Kein Hinweis auf Photovoltaik" };
    else if (/wärmepumpe|waermepumpe/.test(label)) answer = { answer: mentions(/wärmepumpe|waermepumpe/) ? "ja" : "nein", note: mentions(/wärmepumpe|waermepumpe/) ? "Wärmepumpe wurde angesprochen" : "Kein Hinweis auf Wärmepumpe" };
    else if (/wintergarten/.test(label)) answer = { answer: mentions(/wintergarten|glashaus|terrassenüberdachung/) ? "ja" : "nein", note: mentions(/wintergarten/) ? "Wintergarten wurde angesprochen" : "Kein Hinweis auf Wintergarten" };
    else if (/vor-ort|vor ort|termin/.test(label)) answer = mentions(/kein termin|keinen termin|nicht vor ort/) ? { answer: "nein", note: "Kunde lehnt Termin ab" } : mentions(/termin|vor ort|vorbeikommen|besichtigung|aufmaß/) && mentions(/monat|woche|tage|nächste|kommende|zeitnah|bald|ja,? gerne|passt/) ? { answer: "ja", note: "Termin innerhalb eines Monats zugesagt" } : mentions(/termin|vor ort/) ? { answer: "unklar", note: "Termin angesprochen, Zeitraum unklar" } : { answer: "unklar" };
    else if (/telefon|kontaktaufnahme|rückruf|anruf/.test(label)) answer = mentions(/nicht anrufen|nicht mehr anrufen|nicht angerufen|keine anrufe|nicht telefonisch|keine weitergabe/) ? { answer: "nein", note: "Kunde möchte nicht angerufen werden" } : mentions(/anrufen|rückruf|telefonisch|erreichbar|melden sie sich|kontakt aufnehmen/) ? { answer: "ja", note: "Telefonische Kontaktaufnahme gewünscht" } : { answer: "unklar" };
    else if (/alle fragen/.test(label)) { const pool = questions.filter((item) => item.key !== DATA_ORIGIN_KEY); /* v433: die eingebaute Frage zählt hier nicht mit */ const asked = pool.filter((item) => item.key !== key && answers[item.key]?.answer !== "unklar" && answers[item.key]?.answer !== undefined).length; answer = asked >= Math.max(1, pool.length - 2) ? { answer: "ja", note: `${asked} von ${pool.length - 1} Fragen belegt` } : { answer: "nein", note: `${asked} von ${pool.length - 1} Fragen belegt` }; }
    answers[key] = answer;
  }
  return applyQuestionScope(questions, answers, transcript);
}
export function summarizeAnswers(records: Array<Record<string, QualificationAnswer> | null | undefined>, questions: QualificationQuestion[]) {
  return questions.map((question) => { let ja = 0; let nein = 0; let unklar = 0; for (const record of records) { const item = record?.[question.key]; if (!item) continue; if (item.answer === "ja") ja += 1; else if (item.answer === "nein") nein += 1; else unklar += 1; } const total = ja + nein + unklar; return { key: question.key, label: question.label, ja, nein, unklar, total, jaShare: total ? Math.round((ja / total) * 100) : 0 }; });
}

export type QuestionDecision = { decision: "freigegeben" | "pruefen" | "zurueckgewiesen"; reason: string } | null;
/** Entscheidung allein nach den Kampagnenfragen. null = keine entscheidende Frage in der Kampagne (dann greift die allgemeine Bewertung). */
/** Erfüllung: Wie viele der entscheidenden Prüffragen (K.-o./Pflicht) sind mit Ja beantwortet? Passt zur Ampel: grün = 100 %. Ohne entscheidende Fragen zählen alle Fragen. */
export type Fulfilment = { yes: number; no: number; unclear: number; total: number; percent: number; /** Fragen mit „Nein“ (für den Hinweis am Smiley) */ failed?: string[]; /** Fragen, die unklar geblieben sind */ open?: string[] };
export function questionFulfilment(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer> | null | undefined): Fulfilment | null {
  if (!answers || !Object.keys(answers).length) return null;
  const decisive = decisiveQuestions(questions); const counted = decisive.length ? decisive : questions;
  if (!counted.length) return null;
  let yes = 0; let no = 0; let unclear = 0; const failed: string[] = []; const open: string[] = [];
  for (const question of counted) { const answer = answers[question.key]?.answer ?? "unklar"; if (answer === "ja") yes += 1; else if (answer === "nein") { no += 1; failed.push(question.label); } else { unclear += 1; open.push(question.label); } }
  return { yes, no, unclear, total: counted.length, percent: Math.round((yes / counted.length) * 100), failed, open };
}
/**
 * Die Prüffrage, wegen der die Nachprüfung ein Gespräch strenger entschieden hat – gelesen aus „Nachprüfung: …“ (Gründe von decideByQuestions).
 * Damit lässt sich erkennen, ob die Frage noch zur Kampagne des Gesprächs gehört (z. B. nach dem Verschieben in eine andere Kampagne).
 */
export function recheckReasonLabel(nextStep: string | null | undefined): string | null {
  const text = String(nextStep ?? "").trim(); const prefix = "Nachprüfung: "; if (!text.startsWith(prefix)) return null;
  const reason = text.slice(prefix.length);
  const match = /^K\.-o\.: „(.+)“ = Nein$/.exec(reason) ?? /^Pflichtfrage „(.+)“ = Nein$/.exec(reason) ?? /^„(.+)“ ist unklar – bitte reinhören$/.exec(reason) ?? /^Prüffrage „(.+)“ = Nein – bitte reinhören$/.exec(reason);
  return match ? match[1] : null;
}
/**
 * Entscheidende Fragen (K.-o./Pflicht). v433: Die eingebaute Frage zur Herkunft der Daten zählt nur mit, wenn die Kampagne selbst entscheidende Fragen hat –
 * sonst entscheidet wie bisher die allgemeine Bewertung, und die eingebaute Frage kann nur zurückweisen (nie allein freigeben).
 */
function decisiveQuestions(questions: QualificationQuestion[]): QualificationQuestion[] {
  const isDecisive = (question: QualificationQuestion) => question.rule === "ko" || question.rule === "required";
  return questions.some((question) => isDecisive(question) && question.key !== DATA_ORIGIN_KEY) ? questions.filter(isDecisive) : [];
}
export function decideByQuestions(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer> | null | undefined): QuestionDecision {
  const value = (key: string) => answers?.[key]?.answer ?? "unklar";
  const decisive = decisiveQuestions(questions);
  // v452: „Prüfen“ = Nein → zur Prüfung (nach Zurückweisungen, damit ein K.-o. oder eine Pflichtfrage immer zuerst zählt)
  const reviewNo = questions.find((question) => question.rule === "review" && value(question.key) === "nein");
  const review = reviewNo ? { decision: "pruefen" as const, reason: `Prüffrage „${reviewNo.label}“ = Nein – bitte reinhören` } : null;
  if (!decisive.length) { const builtIn = questions.find((question) => question.key === DATA_ORIGIN_KEY); return builtIn && value(builtIn.key) === "nein" ? { decision: "zurueckgewiesen", reason: `K.-o.: „${builtIn.label}“ = Nein` } : review; }
  const koNo = decisive.find((question) => question.rule === "ko" && value(question.key) === "nein");
  if (koNo) return { decision: "zurueckgewiesen", reason: `K.-o.: „${koNo.label}“ = Nein` };
  const requiredNo = decisive.find((question) => question.rule === "required" && value(question.key) === "nein");
  if (requiredNo) return { decision: "zurueckgewiesen", reason: `Pflichtfrage „${requiredNo.label}“ = Nein` };
  const unclear = decisive.find((question) => value(question.key) === "unklar");
  if (unclear) return { decision: "pruefen", reason: `„${unclear.label}“ ist unklar – bitte reinhören` };
  if (review) return review;
  return { decision: "freigegeben", reason: `Alle ${decisive.length} entscheidenden Fragen erfüllt` };
}

/* ───────── v433: eingebautes K.-o.-Kriterium „Herkunft der Daten“ ─────────
 * Wunsch vom 03.12.: „wenn jemand den Satz nennt ‚Woher haben Sie meine Daten?‘ oder ‚Ich weiß nicht, woher Sie das haben, meine Daten‘,
 * dann soll es auch als K.-o.-Kriterium markiert werden“. Gilt für jedes neue Gespräch, steht aber in keiner Kampagne: So holt die Nachprüfung
 * (neue Prüffragen bei älteren Gesprächen) sie nicht nach – nichts wirkt rückwirkend. Ältere Gespräche zeigen sie nicht.
 * Die KI beantwortet sie wie jede Prüffrage (auch sinngemäß); sagt der Kunde einen der Sätze ausdrücklich, gilt Nein – auch wenn die KI es übersieht.
 */
export const DATA_ORIGIN_KEY = "_datenherkunft";
export const DATA_ORIGIN_QUESTION: QualificationQuestion = {
  key: DATA_ORIGIN_KEY, rule: "ko", label: "Weiß der Kunde, woher wir seine Daten haben?",
  hint: "Nein, wenn der Kunde fragt, woher wir seine Daten, seine Nummer oder seine Adresse haben – z. B. „Woher haben Sie meine Daten?“ – oder sagt, er wisse nicht, woher wir sie haben. Fragt er nicht danach, ist die Antwort Ja.",
};
/**
 * v454 – Wunsch 08.12.: „Bei Aroundhome darf der Agent einmal nachhaken, wenn er fragt, woher die Daten sind – bei Wattfox nicht.“ Dieselbe Frage (gleicher
 * Schlüssel, gleiche Regel, gleicher Text), nur der Hinweis für die KI ist anders: Es zählt, was der Kunde nach dem einen Nachhaken sagt.
 * Welche Kampagne das darf: dataOriginFollowUpOf (shared/call-qa-presets.ts).
 */
export const DATA_ORIGIN_FOLLOW_UP_QUESTION: QualificationQuestion = {
  ...DATA_ORIGIN_QUESTION,
  hint: "Fragt der Kunde, woher wir seine Daten, seine Nummer oder seine Adresse haben (z. B. „Woher haben Sie meine Daten?“), oder sagt er, er wisse es nicht, darf der Mitarbeiter in dieser Kampagne EINMAL nachhaken – z. B. erklären, wo der Kunde sich für ein Angebot interessiert hat, und fragen, ob er sich erinnert. Ja, wenn der Kunde nach diesem einen Nachhaken Bescheid weiß oder einverstanden ist (z. B. „Ach ja, stimmt“). Nein, wenn er es danach immer noch nicht weiß, es abstreitet oder nicht einverstanden ist – oder wenn der Mitarbeiter mehr als einmal nachhaken muss. Fragt der Kunde gar nicht danach, ist die Antwort Ja.",
};
/**
 * Für ein neues Gespräch immer; für ein bewertetes nur, wenn es die Antwort schon hat (ältere Gespräche bleiben, wie sie waren).
 * v454: `followUp` – in dieser Kampagne darf der Mitarbeiter einmal nachhaken (anderer Hinweis für die KI, gleiche Frage).
 */
export function withDataOriginCheck(questions: QualificationQuestion[], answers?: Record<string, QualificationAnswer> | null, options: { followUp?: boolean } = {}): QualificationQuestion[] {
  const own = questions.filter((question) => question.key !== DATA_ORIGIN_KEY);
  return answers === undefined || (answers && answers[DATA_ORIGIN_KEY]) ? [...own, options.followUp ? DATA_ORIGIN_FOLLOW_UP_QUESTION : DATA_ORIGIN_QUESTION] : own;
}
const DATA_NOUN = "(?:daten|kontaktdaten|telefonnummer|handynummer|handy-?nummer|rufnummer|nummer|adresse|anschrift|e-?mail(?:-?adresse)?)";
const FILLER = "(?:\\s+(?:denn|eigentlich|überhaupt|ueberhaupt|bitte|jetzt|nochmal|noch mal|genau|bloß|bloss|nur|so))*";
const WHO = "(?:sie|ihr|du|die|man|ihre firma|die firma)";
const MINE = "(?:meine|meinen|meiner|meines|die|diese)";
/** „die Daten zum Verbrauch“ o. Ä. – dann geht es nicht um seine Kontaktdaten */
const NOT_HIS = "(?!\\s+(?:zu|zum|zur|über|ueber|für|fuer|vom)\\b)";
const DATA_ORIGIN_PATTERNS: RegExp[] = [
  // „Woher haben Sie (denn) meine Daten?“ · „Woher hat die Firma meine Nummer?“ · „Woher haben Sie die Daten?“
  new RegExp(`\\bwoher${FILLER}\\s+(?:haben|habt|hast|hat|hätten|bekommen|bekommt|kriegen)${FILLER}\\s+${WHO}${FILLER}\\s+${MINE}\\s+${DATA_NOUN}\\b${NOT_HIS}`, "i"),
  // „Von wem haben Sie meine Nummer?“
  new RegExp(`\\bvon\\s+wem${FILLER}\\s+(?:haben|habt|hast|hat|bekommen|bekommt|kriegen)${FILLER}\\s+${WHO}${FILLER}\\s+${MINE}\\s+${DATA_NOUN}\\b${NOT_HIS}`, "i"),
  // „Wer hat Ihnen meine Nummer gegeben?“
  new RegExp(`\\bwer${FILLER}\\s+hat${FILLER}\\s+(?:ihnen|euch|dir)${FILLER}\\s+(?:meine|meinen|meiner)\\s+${DATA_NOUN}\\b`, "i"),
  // „Wo haben Sie meine Nummer her?“
  new RegExp(`\\bwo${FILLER}\\s+(?:haben|habt|hast|hat)${FILLER}\\s+${WHO}${FILLER}\\s+${MINE}\\s+${DATA_NOUN}${FILLER}\\s+her\\b`, "i"),
  // „Wie kommen Sie an meine Nummer?“ · „Wie sind Sie an meine Daten gekommen?“
  new RegExp(`\\bwie${FILLER}\\s+(?:kommen|kommt|kommst|sind|seid|bist|ist)${FILLER}\\s+${WHO}${FILLER}\\s+(?:an|zu)\\s+${MINE}\\s+${DATA_NOUN}\\b`, "i"),
  // „Woher stammen meine Daten?“
  new RegExp(`\\bwoher${FILLER}\\s+(?:stammen|kommen)${FILLER}\\s+(?:meine|meinen|meiner)\\s+${DATA_NOUN}\\b`, "i"),
];
/** „Ich weiß nicht, woher Sie das haben“ – zählt, wenn in der Nähe von Daten, Nummer oder Adresse die Rede ist (davor oder danach). */
const DONT_KNOW = /\bich\s+wei(?:ß|ss|s)\s+(?:gar\s+|überhaupt\s+|ueberhaupt\s+|auch\s+|echt\s+)?nicht,?\s+(?:mehr\s+)?woher\s+(?:sie|ihr|du|die)\s+(?:das|die|diese|meine|meinen|meiner)\b[^.?!]{0,40}?\b(?:haben|habt|hast|hat|bekommen)\b/i;
const NEAR_DATA = new RegExp(`\\b${DATA_NOUN}\\b`, "i");
/** Was der Mitarbeiter sagt, zählt nicht („Sie fragen sich vielleicht, woher wir Ihre Daten haben …“): Abschnitte mit „Agent:“, „Mitarbeiter:“ o. Ä. fallen weg. */
const SPEAKER = /(?:^|\n|\s)(agent(?:in)?|mitarbeiter(?:in)?|berater(?:in)?|verkäufer(?:in)?|verkaeufer(?:in)?|callcenter|kunde|kundin|interessent(?:in)?|anrufer(?:in)?)\s*:/gi;
function withoutAgent(transcript: string): string {
  const text = String(transcript ?? ""); const marks = Array.from(text.matchAll(SPEAKER));
  if (!marks.length) return text;
  let out = text.slice(0, marks[0].index);
  marks.forEach((mark, index) => { const end = index + 1 < marks.length ? marks[index + 1].index : text.length; if (!/^(agent|mitarbeiter|berater|verk|callcenter)/i.test(mark[1])) out += `\n${text.slice(mark.index, end)}`; });
  return out;
}
/** Fragt der Kunde ausdrücklich, woher wir seine Daten haben? Gibt die Stelle im Gespräch zurück (für den Beleg), sonst null. */
export function dataOriginQuote(transcript: string): string | null {
  const text = withoutAgent(transcript);
  for (const pattern of DATA_ORIGIN_PATTERNS) { const hit = pattern.exec(text); if (hit) return hit[0].replace(/\s+/g, " ").trim(); }
  const doubt = DONT_KNOW.exec(text);
  if (doubt) { const around = text.slice(Math.max(0, doubt.index - 80), doubt.index + doubt[0].length + 60); if (NEAR_DATA.test(around)) { const tail = text.slice(doubt.index + doubt[0].length, doubt.index + doubt[0].length + 30).match(/^[\s,]*(?:meine|meinen|meiner)\s+\S+/i)?.[0] ?? ""; return `${doubt[0]}${tail}`.replace(/\s+/g, " ").trim(); } }
  return null;
}
/** Hinweise, dass es um die Herkunft der Daten gehen könnte – dann gilt ein „Nein“ der KI, ein „unklar“ bleibt stehen (bitte reinhören). */
const DATA_ORIGIN_SOFT = new RegExp(`\\bwoher\\b[^.?!]{0,40}\\b(?:${DATA_NOUN}|mich)\\b|\\bvon\\s+wem\\b[^.?!]{0,40}\\b${DATA_NOUN}\\b|\\bwer\\b[^.?!]{0,30}\\b(?:ihnen|euch)\\b[^.?!]{0,30}\\b${DATA_NOUN}\\b|\\bwie\\s+(?:kommen|kommt|sind|seid)\\s+(?:sie|ihr)\\b[^.?!]{0,30}\\b(?:${DATA_NOUN}|mich)\\b|\\bwoher\\s+(?:kennen|wissen)\\s+sie\\b`, "i");
/**
 * Antwort auf die eingebaute Frage festlegen: Sagt der Kunde einen der Sätze, gilt Nein (mit der Stelle als Beleg). Sonst bleibt die Antwort der KI –
 * ein „unklar“ nur, wenn das Gespräch Hinweise darauf enthält; ohne Hinweis gilt Ja (sonst ginge jedes Gespräch zur Prüfung).
 * v454 – `followUp` (z. B. Aroundhome): Der Mitarbeiter darf einmal nachhaken. Sagt der Kunde einen der Sätze, zählt das Urteil der KI über das, was danach kam:
 * Ja (nach einem Nachhaken geklärt) bleibt Ja, Nein bleibt Nein – ohne klares Urteil (unklar, keine Antwort der KI) geht das Gespräch zur Prüfung.
 */
export function applyDataOriginRule(answers: Record<string, QualificationAnswer>, transcript: string, options: { followUp?: boolean } = {}): Record<string, QualificationAnswer> {
  const quote = dataOriginQuote(transcript);
  if (quote && options.followUp) {
    const judged = answers[DATA_ORIGIN_KEY]; const asked = `Der Kunde fragt, woher wir seine Daten haben: „${quote.slice(0, 160)}“.`;
    if (judged?.answer === "ja") return { ...answers, [DATA_ORIGIN_KEY]: { answer: "ja", note: `${asked} Nach einem Nachhaken geklärt${judged.note ? `: ${judged.note.slice(0, 240)}` : "."}` } };
    if (judged?.answer === "nein") return { ...answers, [DATA_ORIGIN_KEY]: { answer: "nein", note: `${asked} Auch nach dem Nachhaken nicht geklärt${judged.note ? `: ${judged.note.slice(0, 240)}` : "."}` } };
    return { ...answers, [DATA_ORIGIN_KEY]: { answer: "unklar", note: `${asked} Ob das eine Nachhaken gereicht hat, bitte reinhören.` } };
  }
  if (quote) return { ...answers, [DATA_ORIGIN_KEY]: { answer: "nein", note: `Der Kunde fragt, woher wir seine Daten haben: „${quote.slice(0, 160)}“.` } };
  const current = answers[DATA_ORIGIN_KEY]; const hinted = DATA_ORIGIN_SOFT.test(withoutAgent(transcript));
  if (current?.answer === "nein") return hinted ? answers /* die KI hat es sinngemäß erkannt */ : { ...answers, [DATA_ORIGIN_KEY]: { answer: "unklar", note: `Die KI meint Nein${current.note ? ` („${current.note.slice(0, 140)}“)` : ""}, ein passender Satz des Kunden fehlt aber – bitte reinhören.` } };
  if (current?.answer === "unklar" && hinted) return answers;
  return { ...answers, [DATA_ORIGIN_KEY]: current?.answer === "ja" ? current : { answer: "ja", note: "Der Kunde hat nicht gefragt, woher wir seine Daten haben." } };
}
