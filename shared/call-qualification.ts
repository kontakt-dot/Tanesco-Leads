import { soundsLike } from "./sounds-like";
import { brandSoundSpots } from "./brand-sound";
/** Qualifizierungsfragen je Kampagne (Gesprächsbewertung): Standardfragen + regelbasierte Auswertung eines Transkripts. */
/**
 * Regel je Frage: „ko“ = Nein führt zur Zurückweisung, „required“ = Ja ist Pflicht für die Freigabe, „info“ = nur zur Auswertung.
 * v452 „review“ (Prüfen): Nein = zur Prüfung – ein Mensch schaut es sich an; nie zurückgewiesen, nie allein freigegeben
 * (Wunsch vom 08.12.: „einmal bei Nein nachbohren – mehr als zweimal muss man individuell prüfen“).
 */
export type QualificationRule = "ko" | "required" | "review" | "info";
export const QUALIFICATION_RULES: readonly QualificationRule[] = ["ko", "required", "review", "info"];
/** „onlyFor“: Frage gilt nur, wenn es im Gespräch um dieses Produkt geht – sonst entfällt sie (zählt als erfüllt). */
export type QuestionScope = "photovoltaik" | "waermepumpe" | "energieberatung" | "wintergarten";
/** v467: alle Produkte, für die eine Frage allein gelten kann – Energieberatung und Wintergarten kamen für die Vorlage von Aroundhome dazu. */
export const QUESTION_SCOPES: readonly QuestionScope[] = ["photovoltaik", "waermepumpe", "energieberatung", "wintergarten"];
export type QualificationQuestion = { key: string; label: string; hint?: string; rule?: QualificationRule; onlyFor?: QuestionScope | null };
export const SCOPE_LABEL: Record<QuestionScope, string> = { photovoltaik: "Photovoltaik", waermepumpe: "Wärmepumpe", energieberatung: "Energieberatung", wintergarten: "Wintergarten" };
const SCOPE_PATTERN: Record<QuestionScope, RegExp> = { photovoltaik: /photovoltaik|pv-?anlage|solaranlage|solarstrom|solarmodul|\bpv\b/i, waermepumpe: /wärmepumpe|waermepumpe/i, energieberatung: /energieberat|sanierungsfahrplan|energieausweis/i, wintergarten: /wintergarten|wintergärten|wintergaerten/i };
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
  for (const item of input ?? []) { const label = String(item?.label ?? "").trim(); if (!label) continue; let key = String(item?.key ?? "").trim() || slug(label); while (seen.has(key)) key = `${key}_2`; seen.add(key); const rule: QualificationRule = item?.rule && QUALIFICATION_RULES.includes(item.rule) ? item.rule : "info"; out.push({ key, label: label.slice(0, 200), rule, ...(item?.hint ? { hint: String(item.hint).slice(0, 500) } : {}), ...(item?.onlyFor && QUESTION_SCOPES.includes(item.onlyFor) ? { onlyFor: item.onlyFor } : {}) }); }
  return out;
}

/** v484: Der Kunde wirkt genervt – Sätze aus dem Gesprächstext (den Tonfall hört die Software nicht). */
const ANNOYED = /[^.?!\n]{0,40}(?:keine zeit (?:für so ?was|dafür|für sowas)|schon (?:der|das) (?:zweite|dritte|vierte|fünfte|x-te|zigste|\d+\.?) ?(?:mal|anruf)|ständig (?:an)?ruf|dauernd (?:an)?ruf|zum (?:x-ten|zigsten|dritten|vierten) mal|lassen sie mich (?:bitte )?in ruhe|das nervt|nervt mich|sie nerven|nervig|kommen sie (?:bitte )?(?:endlich )?zum punkt|ich hab(?:e)? (?:doch |ihnen )?(?:schon|bereits) (?:gesagt|mehrfach)|belästig)[^.?!\n]{0,30}/i;
const NEG = /(kein interesse|nicht interessiert|nein danke|keinen bedarf|nicht anrufen|nicht mehr anrufen|nicht angerufen|keine anrufe|keine weitergabe|daten löschen|löschen sie meine daten|nicht gewünscht|nicht erwünscht|kein termin|keinen termin)/i;
const OFFERS_LABEL = /bis zu (3|drei)|(3|drei) angebote|fachpartner/; const HANDOVER_LABEL = /angebotsvergleich|meldet sich|übergabe/;
/** Regelbasierte Antworten aus dem Transkript (ohne KI): Stichworte je Frage; „unklar“, wenn nichts Belastbares gefunden wird. */
export function answerQuestionsHeuristically(questions: QualificationQuestion[], transcript: string, options: { /** v473: Tag des Gesprächs – für Monatsnamen, Jahreszeiten und Feste */ callDate?: Date | string | number | null } = {}): Record<string, QualificationAnswer> {
  const text = transcript.toLowerCase(); const answers: Record<string, QualificationAnswer> = {};
  const mentions = (pattern: RegExp) => pattern.test(text);
  /** „bis zu 3 Angebote von Fachpartnern“ */
  const offersAnswer = (): QualificationAnswer => mentions(/(bis zu|maximal|höchstens|bis) (3|drei) (angebote|angeboten|fachpartner\w*|fachbetrieb\w*|partner\w*|firmen|anbieter\w*|installateur\w*|unternehmen)|(3|drei) (angebote|fachpartner\w*|fachbetrieb\w*) (bekommen|erhalten|melden|zugeschickt)/) ? { answer: "ja", note: "Bis zu 3 Angebote von Fachpartnern wurden angekündigt" } : mentions(/(3|drei) (angebote|fachpartner|fachbetriebe|partner)|mehrere angebote|angebote vergleichen/) ? { answer: "unklar", note: "Angebote erwähnt, die Zahl „bis zu 3“ nicht eindeutig" } : { answer: "nein", note: "Nicht gesagt, dass der Kunde bis zu 3 Angebote von Fachpartnern bekommt" };
  /** „Photovoltaik Angebotsvergleich meldet sich“ */
  const handoverAnswer = (): QualificationAnswer => mentions(/angebotsvergleich/) && mentions(/meldet sich|melden sich|wird sich .{0,60}melden|werden sich .{0,60}melden|ruft (sie )?an|kommt auf sie zu|kontaktiert sie|nimmt kontakt|setzt sich .{0,20}in verbindung/) ? { answer: "ja", note: "Übergabe an „Photovoltaik Angebotsvergleich“ wurde angekündigt" } : mentions(/angebotsvergleich/) ? { answer: "unklar", note: "Angebotsvergleich genannt, Ankündigung unklar" } : { answer: "nein", note: "Keine Ankündigung, dass sich Photovoltaik Angebotsvergleich meldet" };
  // v459 – nur was der Kunde sagt (ohne Sprecher-Angaben: alles) und ohne Fragesätze: „Ist das Asbest?“ ist keine Aussage
  const customer = withoutAgent(transcript).toLowerCase(); const statements = customer.replace(/[^.?!\n]*\?/g, " ");
  /** v459 „Asbest-Dach muss raus“: Nein nur, wenn der Kunde ein Dach mit Asbest nennt – nicht bei „kein Asbest“ und nicht, wenn er es selbst nicht weiß */
  const asbestosAnswer = (): QualificationAnswer => {
    const cleared = statements.replace(ASBESTOS_NEGATED, " "); const hit = /[^.?!\n]{0,70}asbest[^.?!\n]{0,70}/.exec(cleared);
    if (hit && ASBESTOS_UNSURE.test(hit[0])) return { answer: "unklar", note: "Der Kunde ist sich nicht sicher, ob sein Dach Asbest enthält – bitte reinhören" };
    if (hit) { const said = hit[0].replace(/\s+/g, " ").trim(); const at = transcript.toLowerCase().indexOf(said); return { answer: "nein", note: `Der Kunde nennt ein Dach mit Asbest: „${at >= 0 ? transcript.slice(at, at + said.length) : said}“` }; }
    if (ASBESTOS_WORD.test(statements)) return { answer: "ja", note: "Der Kunde sagt, dass sein Dach kein Asbest enthält" };
    if (ASBESTOS_WORD.test(text)) return { answer: "unklar", note: "Nach Asbest wurde gefragt – die Antwort des Kunden bitte reinhören" };
    if (ASBESTOS_MAYBE.test(text)) return { answer: "unklar", note: "Eternit, Faserzement oder Wellplatten genannt – ob Asbest enthalten ist, bitte reinhören" };
    return { answer: "ja", note: "Im Gespräch ist von Asbest keine Rede" };
  };
  /** v459 – der Satz am Ende: „… und Aroundhome wird sich telefonisch bei Ihnen melden“ (Pflichtwort „telefonisch“) */
  const phoneHandoverAnswer = (): QualificationAnswer => {
    // v473: auch mit Akzent gesprochen oder von der Abschrift verzerrt („Arend Ome“, „Ar Home“) – es reicht, wenn vermutlich diese Firma gemeint ist
    const heard = aroundhomeMentions(transcript); const spots = heard.map((spot) => spot.index);
    if (!spots.length) return { answer: "unklar", note: "Aroundhome wurde nicht angesprochen" };
    const heardAs = heard.some((spot) => AROUNDHOME_WORD.test(spot.said)) ? "" : ` (in der Abschrift: „${heard[0].said}“)`;
    if (mentions(/nicht anrufen|nicht mehr anrufen|keine anrufe|nicht telefonisch|keine weitergabe|nicht gewünscht|nicht erwünscht/)) return { answer: "nein", note: "Der Kunde möchte nicht angerufen werden" };
    const near = spots.map((at) => text.slice(Math.max(0, at - 160), at + 220)).join(" … ");
    if (PHONE_WORD.test(near)) return { answer: "ja", note: `Angekündigt: Aroundhome meldet sich telefonisch${heardAs}` };
    if (/\bruft\b[^.?!]{0,30}\ban\b|anruf|per telefon|am telefon/.test(near)) return { answer: "unklar", note: "Aroundhome wurde angekündigt, das Wort „telefonisch“ fehlt – bitte reinhören" };
    return { answer: "nein", note: "Aroundhome wurde angekündigt, aber ohne das Wort „telefonisch“" };
  };
  /** v459 – „Im Endeffekt entscheiden Sie, ob Sie eine PV-Anlage besitzen wollen oder nicht“: nötig nur bei einem unsicheren Kunden */
  const decideSentenceAnswer = (): QualificationAnswer => saysDecideSentence(text) ? { answer: "ja", note: "Der Satz ist gefallen" } : UNSURE_CUSTOMER.test(customer) ? { answer: "nein", note: "Der Kunde wirkt unsicher, der Satz „Im Endeffekt entscheiden Sie …“ fehlt" } : { answer: "ja", note: "Entfällt – der Kunde wirkt nicht unsicher" };
  /** v484 – eingebaute Fragen: Kontakt, Reetdach, Stimmung */
  const contactAnswer = (): QualificationAnswer => { const found = contactRefusal(transcript); return found ? { answer: "nein", note: found.deletion ? `Der Kunde will, dass seine Daten gelöscht werden: „${found.quote}“` : `Der Kunde will keine Anrufe: „${found.quote}“` } : { answer: "ja", note: "Der Kunde hat keine Anrufe abgelehnt und keine Löschung verlangt" }; };
  const thatchAnswer = (): QualificationAnswer => { const said = thatchQuote(transcript); return said ? { answer: "nein", note: `Der Kunde nennt ein Reetdach: „${said}“` } : { answer: "ja", note: "Im Gespräch ist von einem Reetdach keine Rede" }; };
  const moodAnswer = (): QualificationAnswer => { const hit = ANNOYED.exec(withoutAgent(transcript)); return hit ? { answer: "nein", note: `Der Kunde wirkt genervt: „${hit[0].replace(/^[\s\S]*?\b(?:kunde|kundin|interessent\w*|anrufer\w*)\s*:\s*/i, "").replace(/\s+/g, " ").trim()}“` } : { answer: "ja", note: "Kein Hinweis, dass der Kunde genervt ist" }; };
  for (const question of questions) {
    const label = question.label.toLowerCase(); const key = question.key;
    let answer: QualificationAnswer = { answer: "unklar" };
    const frame = /6 monate|sechs monate|monaten/.test(label) ? timeframeFacts(transcript, timeframeLimit(question.label), options.callDate) : null;
    if (key === CONTACT_KEY) answer = contactAnswer();
    else if (key === THATCH_KEY) answer = thatchAnswer();
    else if (key === MOOD_KEY) answer = moodAnswer();
    // v485 – Wärmekraft: wurde nach den Angaben gefragt? (nur zur Auswertung; Wärmekraft nimmt jede Antwort)
    else if (key === "angaben_haus") answer = mentions(/einfamilienhaus|zweifamilienhaus|mehrfamilienhaus|doppelhaus|reihen(?:mittel|end)?haus|freistehend|firmengelände|gebäude|baujahr|gebaut|wohnfläche|quadratmeter|\bqm\b/) ? { answer: "ja", note: "Nach dem Haus wurde gefragt" } : { answer: "nein", note: "Keine Angaben zum Haus im Gespräch" };
    else if (key === "angaben_heizung") answer = mentions(/heizung|heizen|heizt|heizöl|pellet|holz|nachtspeicher|fernwärme/) ? { answer: "ja", note: "Die Heizung wurde besprochen" } : { answer: "nein", note: "Keine Angaben zur Heizung im Gespräch" };
    else if (key === "angaben_wunsch") answer = mentions(/luftwärmepumpe|luft-wasser|offen für alles|beratung|personen|haushalt|solar|photovoltaik|pv-anlage/) ? { answer: "ja", note: "Wunsch, Haushalt oder Solar wurden besprochen" } : { answer: "nein", note: "Weder die gewünschte Wärmepumpe noch Haushalt oder Solar im Gespräch" };
    else if (key === "uebergabe_fachbetrieb") answer = mentions(/(?:fachbetrieb|wärmekraft|waermekraft|partner|firma)[^.?!]{0,80}(?:meldet|melden|anrufen|ruft)|(?:meldet|melden)[^.?!]{0,80}(?:fachbetrieb|wärmekraft|waermekraft)/) ? { answer: "ja", note: "Angekündigt: Ein Fachbetrieb meldet sich beim Kunden" } : { answer: "nein", note: "Nicht angekündigt, dass sich ein Fachbetrieb meldet" };
    else if (isPhoneHandoverQuestion(question)) answer = phoneHandoverAnswer();
    // v462: Stichwort-Regel fürs Nachhaken (ohne KI und in der Vorschau): dreimal oder öfter „wirklich/sicher/doch“ vom Mitarbeiter nach einem Nein = Nein, sonst Ja
    else if (/nachgehakt|nachhak/.test(label)) { const pushes = (transcript.match(/(?:agent|mitarbeiter)\s*:[^\n]{0,160}?\b(?:wirklich|ganz sicher|doch nicht|nochmal überlegen|noch mal überlegen)\b/gi) ?? []).length; answer = pushes > 2 ? { answer: "nein", note: `Der Mitarbeiter hakt ${pushes}-mal nach` } : { answer: "ja", note: pushes ? `${pushes}-mal nachgehakt – in Ordnung` : "Kein wiederholtes Nachhaken" }; }
    else if (isAsbestosQuestion(question)) answer = asbestosAnswer();
    else if (isDecideSentenceQuestion(question)) answer = decideSentenceAnswer();
    else if (/hauskompass/.test(label)) answer = mentions(/hauskompass|haus-kompass|haus kompass/) || soundsLike(transcript, "HausKompass") || hausKompassMentions(transcript).length > 0 /* v484: nach dem Klang */ ? { answer: "ja", note: "HausKompass (oder ein gleich klingender Name) wurde genannt" } : isCallback(transcript) ? { answer: "ja", note: "Rückruf – der Firmenname muss nicht noch einmal genannt werden" } : { answer: "nein", note: "HausKompass kommt im Gespräch nicht vor" };
    else if (/eigentümer|eigentuemer|entscheider/.test(label)) answer = mentions(/(bin|sind) (nicht|kein) (der )?eigentümer|mieter|gehört (mir )?nicht|muss (ich )?(erst )?(meine|meinen|mit)/) ? { answer: "nein", note: "Kunde ist nicht Eigentümer/Entscheider oder muss Rücksprache halten" } : mentions(/eigentümer|eigentuemer|gehört (uns|mir)|unser haus|mein haus|entscheide/) ? { answer: "ja", note: "Eigentum/Entscheidung wurde angesprochen" } : { answer: "unklar" };
    // v459: Fristen des Kunden zuerst – „in sechs Wochen“ liegt innerhalb von 6 Monaten, „in zwei Jahren“ nicht
    else if (frame && frame.within.length && !frame.beyond.length && !frame.later.length) answer = { answer: "ja", note: `Kunde nennt „${frame.within[0]}“ – das liegt innerhalb der Frist (ein genauer Termin ist nicht nötig)` };
    else if (frame && (frame.beyond.length || frame.later.length) && !frame.within.length) answer = { answer: "nein", note: `Kunde nennt „${frame.beyond[0] ?? frame.later[0]}“ – das liegt nicht innerhalb der Frist` };
    else if (/6 monate|sechs monate|monaten/.test(label)) answer = mentions(/(?<![\d])(1|2|3|4|5|6|ein|zwei|drei|vier|fünf|sechs) monat|zeitnah|so schnell wie möglich|schnellstmöglich|möglichst (schnell|bald)|sofort|umgehend|diesen (sommer|herbst|winter|frühling)|dieses jahr|nächsten (monat|wochen)|bald|frühjahr|kommt auf das angebot|je nach angebot|wenn das angebot (passt|stimmt)|hängt vom angebot/) ? { answer: "ja", note: "Kunde will zeitnah umsetzen (ein genauer Termin ist nicht nötig)" } : mentions(/nächstes jahr|übernächstes|in (ein|zwei|drei) jahr|irgendwann|frühestens in (7|8|9|10|11|12)|erst in (7|8|9|10|11|12|einem jahr)|länger als (6|sechs) monate/) ? { answer: "nein", note: "Kunde will ausdrücklich erst später als in 6 Monaten umsetzen" } : { answer: "unklar" };
    else if (OFFERS_LABEL.test(label) && HANDOVER_LABEL.test(label)) { const handover = handoverAnswer(); const offers = offersAnswer(); answer = handover.answer === "ja" && offers.answer === "ja" ? { answer: "ja", note: "Übergabe angekündigt: „Photovoltaik Angebotsvergleich“ meldet sich, bis zu 3 Angebote von Fachpartnern" } : handover.answer === "nein" || offers.answer === "nein" ? { answer: "nein", note: [handover.answer === "nein" ? handover.note : null, offers.answer === "nein" ? offers.note : null].filter(Boolean).join(" · ") } : { answer: "unklar", note: [handover.answer !== "ja" ? handover.note : null, offers.answer !== "ja" ? offers.note : null].filter(Boolean).join(" · ") }; } // beides in einer Frage (Wattfox): Ja nur, wenn beides gesagt wurde
    else if (OFFERS_LABEL.test(label)) answer = offersAnswer();
    else if (HANDOVER_LABEL.test(label)) answer = handoverAnswer();
    else if (/dachfläche|dachflaeche|quadratmeter|\bqm\b|m²/.test(label)) { const sizes = Array.from(text.matchAll(/(\d{1,4})(?:[.,]\d+)?\s*(?:qm|m²|m2|quadratmeter)/g)).map((match) => Number(match[1])); const small = mentions(/(unter|weniger als|kleiner als|keine|nicht mal|nur) (\d|1\d|zwanzig|zehn|fünfzehn) (qm|m²|quadratmeter)|dach (ist )?(zu|sehr) klein|kein(e)? (eigenes )?dach|keine dachfläche/); answer = small || (sizes.length > 0 && Math.max(...sizes) <= 20) ? { answer: "nein", note: "Dachfläche ist nicht größer als 20 m²" } : sizes.length > 0 ? { answer: "ja", note: `Dachfläche genannt: ${Math.max(...sizes)} m²` } : mentions(/(über|mehr als|größer als|mindestens) (20|zwanzig)|genug (dach)?fläche|ausreichend (dach)?fläche|großes dach|große dachfläche|dachfläche (ist )?(groß|ausreichend)/) ? { answer: "ja", note: "Dachfläche ist größer als 20 m²" } : { answer: "unklar" }; }
    else if (/erdgas|gas-?wärmepumpe|gaswärmepumpe/.test(label)) answer = mentionsGasHeatPump(text) ? { answer: "nein", note: "Kunde interessiert sich vor allem für eine Erdgas-Wärmepumpe" } : mentions(/wärmepumpe|waermepumpe/) ? { answer: "ja", note: "Keine Erdgas-Wärmepumpe als Hauptinteresse erkennbar" } : { answer: "unklar" };
    else if (/am herzen/.test(label)) answer = mentions(/am herzen|noch (?:eine |irgendwelche |weitere )?fragen|sonst noch (?:etwas|was|fragen)|gibt es noch etwas/) ? { answer: "ja", note: "Der Mitarbeiter fragt am Ende, ob noch etwas offen ist" } : { answer: "nein", note: "Keine Frage wie „Liegt Ihnen noch etwas am Herzen?“" }; // v459 (nur Auswertung)
    else if (/gefragt/.test(label) && /photovoltaik|\bpv\b/.test(label)) answer = { answer: mentions(/photovoltaik|pv-anlage|solaranlage/) ? "ja" : "nein", note: mentions(/photovoltaik|pv-anlage|solaranlage/) ? "Photovoltaik wurde angesprochen" : "Kein Hinweis auf Photovoltaik" }; // v459: „… gefragt, ob noch Interesse an einer Photovoltaikanlage besteht“ – es zählt die Frage, nicht das Interesse
    else if (/interesse/.test(label)) answer = NEG.test(text) ? { answer: "nein", note: "Kunde äußert kein Interesse" } : mentions(/interess|gerne|klingt gut|möchte|hätte gern|angebot/) ? { answer: "ja", note: "Kunde zeigt Interesse" } : { answer: "unklar" };
    else if (/photovoltaik|pv\b/.test(label)) answer = { answer: mentions(/photovoltaik|pv-anlage|solaranlage/) ? "ja" : "nein", note: mentions(/photovoltaik|pv-anlage|solaranlage/) ? "Photovoltaik wurde angesprochen" : "Kein Hinweis auf Photovoltaik" };
    else if (/wärmepumpe|waermepumpe/.test(label)) answer = { answer: mentions(/wärmepumpe|waermepumpe/) ? "ja" : "nein", note: mentions(/wärmepumpe|waermepumpe/) ? "Wärmepumpe wurde angesprochen" : "Kein Hinweis auf Wärmepumpe" };
    else if (/energieberat/.test(label)) answer = mentions(/sanier|dämm|daemm|förder|foerder|energieausweis|sanierungsfahrplan|energiekosten|heizkosten/) ? { answer: "ja", note: "Der Anlass für die Energieberatung wurde besprochen" } : mentions(/energieberat/) ? { answer: "nein", note: "Worum es dem Kunden bei der Energieberatung geht, wurde nicht geklärt" } : { answer: "unklar" }; // v467 (nur Auswertung)
    else if (/wintergarten/.test(label)) answer = { answer: mentions(/wintergarten|glashaus|terrassenüberdachung/) ? "ja" : "nein", note: mentions(/wintergarten/) ? "Wintergarten wurde angesprochen" : "Kein Hinweis auf Wintergarten" };
    else if (/vor-ort|vor ort|termin/.test(label)) answer = mentions(/kein termin|keinen termin|nicht vor ort/) ? { answer: "nein", note: "Kunde lehnt Termin ab" } : mentions(/termin|vor ort|vorbeikommen|besichtigung|aufmaß/) && mentions(/monat|woche|tage|nächste|kommende|zeitnah|bald|ja,? gerne|passt/) ? { answer: "ja", note: "Termin innerhalb eines Monats zugesagt" } : mentions(/termin|vor ort/) ? { answer: "unklar", note: "Termin angesprochen, Zeitraum unklar" } : { answer: "unklar" };
    else if (/telefon|kontaktaufnahme|rückruf|anruf/.test(label)) answer = mentions(/nicht anrufen|nicht mehr anrufen|nicht angerufen|keine anrufe|nicht telefonisch|keine weitergabe/) ? { answer: "nein", note: "Kunde möchte nicht angerufen werden" } : mentions(/anrufen|rückruf|telefonisch|erreichbar|melden sie sich|kontakt aufnehmen/) ? { answer: "ja", note: "Telefonische Kontaktaufnahme gewünscht" } : { answer: "unklar" };
    else if (/alle fragen/.test(label)) { const pool = questions.filter((item) => !BUILT_IN_KEYS.has(item.key)); /* v433: die eingebauten Fragen zählen hier nicht mit (seit v484 auch Kontakt, Reetdach, Stimmung) */ const asked = pool.filter((item) => item.key !== key && answers[item.key]?.answer !== "unklar" && answers[item.key]?.answer !== undefined).length; answer = asked >= Math.max(1, pool.length - 2) ? { answer: "ja", note: `${asked} von ${pool.length - 1} Fragen belegt` } : { answer: "nein", note: `${asked} von ${pool.length - 1} Fragen belegt` }; }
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
export type Fulfilment = { yes: number; no: number; unclear: number; total: number; percent: number; /** Fragen mit „Nein“ (für den Hinweis am Smiley) */ failed?: string[]; /** Fragen, die unklar geblieben sind */ open?: string[]; /** v461: alle Fragen des Gesprächs (auch „Prüfen“ und „Nur Auswertung“) – davon mit Ja */ allYes?: number; allTotal?: number };
export function questionFulfilment(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer> | null | undefined): Fulfilment | null {
  if (!answers || !Object.keys(answers).length) return null;
  const decisive = decisiveQuestions(questions); const counted = decisive.length ? decisive : questions;
  if (!counted.length) return null;
  let yes = 0; let no = 0; let unclear = 0; const failed: string[] = []; const open: string[] = [];
  for (const question of counted) { const answer = answers[question.key]?.answer ?? "unklar"; if (answer === "ja") yes += 1; else if (answer === "nein") { no += 1; failed.push(question.label); } else { unclear += 1; open.push(question.label); } }
  // v461 (Frage vom 08.12.: „Wieso steht 7/7, wenn es eigentlich mehr Fragen sind?“): gezeigt wird „x von y erfüllt“ über ALLE Fragen des Gesprächs
  const allYes = questions.filter((question) => answers[question.key]?.answer === "ja").length;
  return { yes, no, unclear, total: counted.length, percent: Math.round((yes / counted.length) * 100), failed, open, allYes, allTotal: questions.length };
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
  return questions.some((question) => isDecisive(question) && !BUILT_IN_KEYS.has(question.key)) ? questions.filter(isDecisive) : []; // v484: alle eingebauten Fragen wie die zur Herkunft der Daten
}
export function decideByQuestions(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer> | null | undefined): QuestionDecision {
  const value = (key: string) => answers?.[key]?.answer ?? "unklar";
  const decisive = decisiveQuestions(questions);
  // v452: „Prüfen“ = Nein → zur Prüfung (nach Zurückweisungen, damit ein K.-o. oder eine Pflichtfrage immer zuerst zählt)
  const reviewNo = questions.find((question) => question.rule === "review" && value(question.key) === "nein");
  const review = reviewNo ? { decision: "pruefen" as const, reason: `Prüffrage „${reviewNo.label}“ = Nein – bitte reinhören` } : null;
  if (!decisive.length) { const builtIn = questions.find((question) => BUILT_IN_KEYS.has(question.key) && question.rule === "ko" && value(question.key) === "nein"); return builtIn ? { decision: "zurueckgewiesen", reason: `K.-o.: „${builtIn.label}“ = Nein` } : review; }
  const koNo = decisive.find((question) => question.rule === "ko" && value(question.key) === "nein");
  if (koNo) return { decision: "zurueckgewiesen", reason: `K.-o.: „${koNo.label}“ = Nein` };
  const requiredNo = decisive.find((question) => question.rule === "required" && value(question.key) === "nein");
  if (requiredNo) return { decision: "zurueckgewiesen", reason: `Pflichtfrage „${requiredNo.label}“ = Nein` };
  const unclear = decisive.find((question) => value(question.key) === "unklar");
  if (unclear) return { decision: "pruefen", reason: `„${unclear.label}“ ist unklar – bitte reinhören` };
  if (review) return review;
  return { decision: "freigegeben", reason: `Alle ${decisive.length} entscheidenden Fragen erfüllt` };
}

/* ───────── v459: Fragen, die erst ab einem Zeitpunkt gelten ─────────
 * Kommt eine Frage zu einer Vorlage dazu, die schon im Einsatz ist (08.12.: Asbest-Dach und der Satz bei einem unsicheren Kunden für Aroundhome),
 * gilt sie nur für Gespräche ab diesem Zeitpunkt. Ältere Gespräche bekommen sie nicht nachträglich: Die Nachprüfung holt sie dort nicht nach, sie
 * steht dort nicht in der Liste und zählt bei der Entscheidung nicht mit – nichts wirkt rückwirkend. Ein Gespräch, das zum ersten Mal bewertet
 * wird, bekommt immer alle Fragen der Kampagne; hat ein Gespräch die Antwort schon, bleibt die Frage.
 * Der Zeitpunkt liegt bewusst kurz NACH der Umstellung (Mitternacht): Was davor schon bewertet war, bleibt, wie es ist.
 */
export const QUESTION_SINCE: Record<string, string> = { kein_asbest: "2026-12-08T23:00:00Z", satz_bei_unsicherheit: "2026-12-08T23:00:00Z" };
export function questionAppliesTo(question: Pick<QualificationQuestion, "key">, call: { createdAt?: Date | string | number | null; answers?: Record<string, QualificationAnswer> | null }): boolean {
  const since = QUESTION_SINCE[question.key]; if (!since) return true;
  if (call.answers === undefined || call.answers?.[question.key]) return true; // noch nie bewertet – oder die Antwort ist schon da
  const created = call.createdAt === null || call.createdAt === undefined ? NaN : new Date(call.createdAt).getTime();
  return Number.isFinite(created) ? created >= Date.parse(since) : true;
}

/* ───────── v459: Aroundhome – „telefonisch“, Asbest-Dach, Satz bei unsicherem Kunden (Wunsch 08.12.) ─────────
 * Solche Fragen erkennt man am Wortlaut (wie die Erdgas-Wärmepumpe) – die Regeln gelten damit für die Vorlage und für eigene Fragen gleichermaßen.
 */
/** Schreibweisen von „Aroundhome“ in der Abschrift: „Around Home“, „Aroundhom“, „Arround Home“. */
const AROUNDHOME_WORD = /ar+ound[\s-]?hom/i;
/** Das Pflichtwort im Satz am Ende: „Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden.“ (v473: auch „telefonish“, „telefonnisch“ – Akzent oder Abschrift) */
const PHONE_WORD = /tele(?:f|ph)on+i(?:sch|sh|ch)/i;
/* ───────── v473: „Aroundhome“ mit Akzent (Wunsch vom 09.12.) ─────────
 * „Manchmal sagt der Agent Aroundhome mit Akzent – so etwas wie ‚Arend Ome‘ oder ‚Ar Home‘. Das geht auch durch: Nicht jeder Agent kann das perfekt
 * aussprechen. Es reicht, wenn es sich vermutlich um diese Firma handelt.“
 * Die Abschrift schreibt, was sie hört. Als „Aroundhome“ gilt deshalb alles, was so klingt: ein Anfang wie „Around / Araund / Arend / Erand / Aron“
 * (auch „A Round“, „Round“, „Ground“, „Allround“) und dahinter etwas wie „Home / Hom / Ome / Ohm“ – zusammen oder getrennt; dazu die Kurzform
 * „Ar Home“ und das Wort „Around“ allein (das gibt es im Deutschen sonst nicht). „Home Office“ und „Homepage“ sind nicht gemeint.
 */
const AH_HOME = "(?:h?o(?:h|u|o)?m(?:es|e|s)?|haum)";
const AROUNDHOME_SOUND = new RegExp(
  "(?<![a-zäöüß])(?:"
  + `(?:aa|[aeä])h?r{1,2}(?:ou|au|ow|ao|äu|eu|o|a|e|u|ö){1,2}n?[dt]{0,2}[\\s-]{0,2}${AH_HOME}` // Around Home, Araund Hom, Arend Ome, Erand Home, Aron Home, Arrow Home
  + `|(?:(?:all?|a|e)[\\s-]{0,2})?g?r(?:ou|au|u|o)n[dt][\\s-]{0,2}${AH_HOME}` // A Round Home, Round Home, Raund Hom, Ground Home, Allround Home
  + "|a[ah]?r{1,2}[\\s-]{1,2}(?:home|hom|ome|ohm)" // Ar Home – die Mitte verschluckt
  + ")(?![a-zäöüß])(?![\\s-]?(?:office|page|story|kino|cinema|trainer|staging|entertainment|assistant))"
  + "|(?<![a-zäöüß])[ae]r{1,2}(?:ou|au)n[dt](?![a-zäöüß])", "gi"); // „Around“ allein
/** Wo in der Abschrift vermutlich „Aroundhome“ gesagt wird – im Wortlaut der Abschrift. */
export function aroundhomeMentions(transcript: string): Array<{ index: number; said: string }> {
  const text = String(transcript ?? ""); const out: Array<{ index: number; said: string }> = []; const scan = new RegExp(AROUNDHOME_SOUND.source, "gi"); let match: RegExpExecArray | null;
  while ((match = scan.exec(text))) { if (!match[0].length) { scan.lastIndex += 1; continue; } out.push({ index: match.index, said: match[0].replace(/\s+/g, " ").trim() }); }
  // v484 (Wunsch vom 10.12.: „baut es so um, dass es anhand des Wortklangs erkannt wird“): dazu alles, was nach dem KLANG „Aroundhome“ ist – „Auer und Horn“,
  // „Ahornthon“, „Oranthon“, „Euronorm“, „eurem Home“ … (Kölner Phonetik, shared/brand-sound.ts). Ähnlich klingende Wörter nur an der Stelle des Namens („… wird sich telefonisch melden“).
  for (const spot of brandSoundSpots(text, "aroundhome")) if (!out.some((item) => spot.index < item.index + item.said.length && item.index < spot.index + spot.said.length)) out.push({ index: spot.index, said: spot.said });
  return out.sort((a, b) => a.index - b.index);
}
/** Klingt etwas in der Abschrift nach „Aroundhome“? Gibt die Stelle im Wortlaut zurück, sonst null. */
export const soundsLikeAroundhome = (transcript: string): string | null => aroundhomeMentions(transcript)[0]?.said ?? null;
/** Fragen, in denen es um Aroundhome geht (am Wortlaut erkannt). */
export const isAroundhomeQuestion = (question: Pick<QualificationQuestion, "label">) => AROUNDHOME_WORD.test(question.label);
/** Woran der Beleg der KI erkennen lässt, dass sie den Namen, die Ankündigung oder das Wort „telefonisch“ vermisst. */
const ABOUT_NAME = "(?:aroundhome|around\\s?home|firma|firmennamen?|namen?|unternehmen|anbieter|ankündigung|angekündigt|satz|telefonisch|übergabe)";
const NAME_MISSED = new RegExp(`${ABOUT_NAME}[^.!?]{0,90}(?:nicht|fehlt|kein|unverständlich|unklar|ander)|(?:nicht|kein(?:e|en|er)?|fehlt|ohne|ander(?:e|er|en|es))[^.!?]{0,70}${ABOUT_NAME}`, "i");
/** … und woran, dass es am Kunden liegt: Er lehnt ab oder hat nicht zugestimmt – dann bleibt die Antwort der KI. */
const CONSENT_ISSUE = /(?:zustimmung|einverständnis|einwilligung|bestätigung|reaktion)[^.!?]{0,60}(?:fehlt|nicht|unklar|offen|bleibt aus)|(?:nicht|kein(?:e|en)?|unklar,? ob)[^.!?]{0,50}(?:einverstanden|zugestimmt|zustimm|bestätigt|reagiert)|lehnt[^.!?]{0,60}\bab\b|abgelehnt|ablehn|widerspr|möchte[^.!?]{0,40}(?:keinen|nicht)|will[^.!?]{0,40}(?:keinen|nicht)|kein interesse/i;
const NO_CALLS = /nicht anrufen|nicht mehr anrufen|keine anrufe|nicht telefonisch|keine weitergabe|nicht gewünscht|nicht erwünscht/i;
/**
 * v473 – Gegenprüfung nach der KI: Sagt sie bei einer Frage zu Aroundhome Nein oder unklar, weil sie den Namen (oder den Satz) vermisst, in der
 * Abschrift steht aber etwas, das nach Aroundhome klingt, gilt Ja – beim Satz am Ende nur, wenn nahe dabei auch „telefonisch“ fällt (das Pflichtwort
 * bleibt Pflicht). Lehnt der Kunde ab oder fehlt seine Zustimmung, bleibt die Antwort der KI. Nennt die KI beim Satz am Ende einen anderen Grund, wird
 * aus einem Nein ein „unklar“ (bitte reinhören). Antworten von Hand laufen nicht hier durch.
 */
export function applyAroundhomeSound(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const mentions = aroundhomeMentions(transcript); if (!mentions.length) return answers;
  const text = String(transcript ?? ""); const out = { ...answers };
  const announced = mentions.find((spot) => PHONE_WORD.test(text.slice(Math.max(0, spot.index - 160), spot.index + spot.said.length + 220)));
  const refusedInCall = NO_CALLS.test(withoutAgent(text));
  for (const question of questions) {
    const current = out[question.key];
    if (!isAroundhomeQuestion(question) || !current || current.answer === "ja" || /^Entfällt/i.test(current.note ?? "")) continue;
    const phone = isPhoneHandoverQuestion(question); const heard = phone ? announced : mentions[0];
    if (!heard) continue; // beim Satz am Ende bleibt „telefonisch“ Pflicht
    const note = current.note ?? "";
    if (refusedInCall || CONSENT_ISSUE.test(note)) continue; // es liegt am Kunden – das bleibt
    const how = AROUNDHOME_WORD.test(heard.said) ? `„${heard.said}“` : `„${heard.said}“ – das klingt nach Aroundhome (mit Akzent gesprochen oder von der Abschrift verzerrt)`;
    const also = phone ? ", und das Wort „telefonisch“ fällt" : ""; const view = note ? ` Einschätzung der KI: ${note.slice(0, 200)}` : "";
    if (NAME_MISSED.test(note)) out[question.key] = { answer: "ja", note: `Im Gesprächstext steht ${how}${also}. Es reicht, wenn vermutlich diese Firma gemeint ist.${view}` };
    else if (phone && current.answer === "nein") out[question.key] = { answer: "unklar", note: `Im Gesprächstext steht ${how}${also} – die KI meint trotzdem Nein. Bitte reinhören.${view}` }; // nur beim Satz am Ende: Er ist belegt
  }
  return out;
}
/* ───────── v484: „HausKompass“ nach dem Klang (Wunsch vom 10.12.: „beim Wort HausKompass war es genau das gleiche“) ─────────
 * Der Mitarbeiter ruft im Namen von HausKompass an (Aroundhome und die Vorlage „Photovoltaik & Wärmepumpe – HausKompass“). Die Abschrift macht daraus
 * „Haus Campus“, „House Compass“, „Hauskompas“ oder „Auskompass“. Gegenprüfung wie bei Aroundhome: Meint die KI, der Name fehle, im Gesprächstext steht
 * aber etwas, das nach HausKompass klingt (Kölner Phonetik), gilt Ja. Nennt die KI einen anderen Grund, bleibt ihre Antwort.
 */
const HAUSKOMPASS_WORD = /haus[\s-]?kompa(?:ss|ß|s)/i;
export const isHausKompassQuestion = (question: Pick<QualificationQuestion, "label">) => /haus\s?kompass/i.test(question.label);
/** Wo in der Abschrift vermutlich „HausKompass“ gesagt wird – im Wortlaut der Abschrift. */
export function hausKompassMentions(transcript: string): Array<{ index: number; said: string }> {
  const text = String(transcript ?? ""); const out: Array<{ index: number; said: string }> = []; const scan = new RegExp(HAUSKOMPASS_WORD.source, "gi"); let match: RegExpExecArray | null;
  while ((match = scan.exec(text))) out.push({ index: match.index, said: match[0].replace(/\s+/g, " ").trim() });
  for (const spot of brandSoundSpots(text, "hauskompass")) if (!out.some((item) => spot.index < item.index + item.said.length && item.index < spot.index + spot.said.length)) out.push({ index: spot.index, said: spot.said });
  return out.sort((a, b) => a.index - b.index);
}
const HK_ABOUT = "(?:hauskompass|haus\\s?kompass|firma|firmennamen?|namen?|unternehmen|vorstellung|vorgestellt)";
const HK_NAME_MISSED = new RegExp(`${HK_ABOUT}[^.!?]{0,90}(?:nicht|fehlt|kein|unverständlich|unklar|ander)|(?:nicht|kein(?:e|en|er)?|fehlt|ohne|ander(?:e|er|en|es))[^.!?]{0,70}${HK_ABOUT}`, "i");
export function applyHausKompassSound(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const mentions = hausKompassMentions(transcript); if (!mentions.length) return answers;
  const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isHausKompassQuestion(question) || !current || current.answer === "ja" || /^Entfällt/i.test(current.note ?? "")) continue;
    const note = current.note ?? ""; if (note && !HK_NAME_MISSED.test(note)) continue; // die KI nennt einen anderen Grund – der bleibt
    const heard = mentions[0]; const how = HAUSKOMPASS_WORD.test(heard.said) ? `„${heard.said}“` : `„${heard.said}“ – das klingt nach HausKompass (von der Abschrift verzerrt)`;
    out[question.key] = { answer: "ja", note: `Im Gesprächstext steht ${how}. Es reicht, wenn vermutlich diese Firma gemeint ist.${note ? ` Einschätzung der KI: ${note.slice(0, 200)}` : ""}` };
  }
  return out;
}
export const saysPhoneWord = (transcript: string) => PHONE_WORD.test(transcript);
/** Frage nach der Ankündigung „Aroundhome meldet sich telefonisch“ – das Pflichtwort steht in der Frage. */
export const isPhoneHandoverQuestion = (question: Pick<QualificationQuestion, "label">) => PHONE_WORD.test(question.label) && AROUNDHOME_WORD.test(question.label);
/**
 * „telefonisch“ ist Pflicht: Ein „Ja“ der KI zählt nur, wenn das Wort im Gesprächstext steht. Fehlt es dort (überhört – oder von der Spracherkennung
 * verschluckt), ist die Frage unklar: Das Gespräch geht zur Prüfung, ein Mensch hört rein. Ein „Nein“ der KI bleibt. Antworten von Hand laufen nicht hier durch.
 */
export function requirePhoneWord(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  if (saysPhoneWord(transcript)) return answers;
  const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isPhoneHandoverQuestion(question) || current?.answer !== "ja") continue;
    out[question.key] = { answer: "unklar", note: `Das Wort „telefonisch“ steht nicht im Gesprächstext – bitte reinhören.${current.note ? ` Einschätzung der KI: ${current.note}` : ""}` };
  }
  return out;
}
/* ───────── v462: „Photovoltaik Angebotsvergleich“ in verzerrter Schreibweise (Bild vom 08.12.) ─────────
 * Die KI hatte „Nein“ gesagt, obwohl der Mitarbeiter die Übergabe nannte – die Abschrift hatte „Photovoltaik“ und „drei Fachbetriebe“ verzerrt
 * („3-fach-Fahrt“). Wunsch: „Auch wenn ein Agent etwas Ähnliches sagt wie ‚Fotovoltec‘ – er meint ja Photovoltaik.“
 * Gegenprüfung (wie beim Wort „telefonisch“, nur umgekehrt): Sagt die KI Nein, in der Abschrift steht aber etwas, das wie „Photovoltaik“ klingt
 * und nahe bei „Angebot“ / „Vergleich“ steht, ist die Frage unklar – das Gespräch geht zur Prüfung statt zurückgewiesen zu werden.
 */
const BRAND_QUESTION = /angebots\s?vergleich/i;
/** „Photovoltaik“, „Fotovoltaik“, „Foto Voltaik“, „Fotovoltec“, „Photovoltec“, „PV“ … */
const PV_SOUND = /\b(?:(?:ph|f)o(?:t|d)o[\s-]?vol(?:t|d)\w*|pv)\b/i;
export const isBrandQuestion = (question: Pick<QualificationQuestion, "label">) => BRAND_QUESTION.test(question.label);
/** Steht in der Abschrift etwas wie „Photovoltaik … Angebot(s) … Vergleich“ (verzerrt erlaubt, höchstens 60 Zeichen auseinander)? */
export function soundsLikeBrand(transcript: string): string | null {
  const text = String(transcript ?? ""); const scan = new RegExp(PV_SOUND.source, "gi"); let match: RegExpExecArray | null;
  while ((match = scan.exec(text))) {
    const near = text.slice(match.index, match.index + match[0].length + 60);
    if (/angebot|vergleich/i.test(near.slice(match[0].length))) return near.replace(/\s+/g, " ").trim().slice(0, 80);
  }
  return null;
}
export function applyBrandRule(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const heard = soundsLikeBrand(transcript); if (!heard) return answers;
  const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isBrandQuestion(question) || current?.answer !== "nein" || /^Entfällt/i.test(current.note ?? "")) continue;
    out[question.key] = { answer: "unklar", note: `Im Gesprächstext steht „${heard}“ – das klingt nach „Photovoltaik Angebotsvergleich“ (die Abschrift verzerrt Namen oft). Bitte reinhören.${current.note ? ` Einschätzung der KI: ${current.note.slice(0, 200)}` : ""}` };
  }
  return out;
}
/** Fragen zum Asbest-Dach erkennt man am Wortlaut. */
export const isAsbestosQuestion = (question: Pick<QualificationQuestion, "label">) => /asbest/i.test(question.label);
const ASBESTOS_WORD = /asbest/i;
/** Baustoffe, in denen Asbest stecken kann – ohne das Wort „Asbest“ bleibt offen, ob welcher drin ist. */
const ASBESTOS_MAYBE = /eternit|faser\s?zement|well\s?platte|kunstschiefer/i;
/** „kein Asbest“, „ohne Asbest“, „asbestfrei“, „Asbest haben wir nicht“ – innerhalb eines Satzteils */
const ASBESTOS_NEGATED = /\b(?:kein|keine|keinen|keinem|keiner|keinerlei|ohne|nicht|frei von|weder)\b[^.?!,;\n]{0,30}asbest\w*|asbest[\s-]?frei\w*|asbest\w*[^.?!,;\n]{0,30}\b(?:nicht|keins|keiner|keines|kein)\b/gi;
const ASBESTOS_UNSURE = /wei(?:ß|ss) (?:ich |es |man )?(?:gar |auch |noch )?nicht|keine ahnung|vielleicht|eventuell|möglicherweise|könnte|kann sein|glaube|vermut|\bob (?:das|da|es|die|der)\b/i;
/** Kommt im Gespräch Asbest vor – oder ein Baustoff, in dem er stecken kann? */
export const mentionsAsbestos = (transcript: string) => ASBESTOS_WORD.test(transcript) || ASBESTOS_MAYBE.test(transcript);
/**
 * Asbest-Dach: Ein „Nein“ (= K.-o.) braucht einen Anhalt im Gesprächstext. Ist dort weder von Asbest noch von Eternit, Faserzement o. Ä. die Rede,
 * gilt Ja – ein „unklar“ ginge sonst bei jedem Gespräch zur Prüfung. Meint die KI trotzdem Nein, ist die Frage unklar (bitte reinhören).
 */
export function applyAsbestosRule(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  if (mentionsAsbestos(transcript)) return answers;
  const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isAsbestosQuestion(question) || !current || current.answer === "ja") continue;
    out[question.key] = current.answer === "nein" ? { answer: "unklar", note: `Die KI meint Nein${current.note ? ` („${current.note.slice(0, 140)}“)` : ""}, im Gesprächstext ist von Asbest aber keine Rede – bitte reinhören.` } : { answer: "ja", note: "Im Gespräch ist von Asbest keine Rede." };
  }
  return out;
}
/** Frage nach dem Satz „Im Endeffekt entscheiden Sie, ob Sie eine PV-Anlage besitzen wollen oder nicht“. */
export const isDecideSentenceQuestion = (question: Pick<QualificationQuestion, "label">) => /entscheiden sie/i.test(question.label);
const DECIDE_SENTENCE = /(?:im endeffekt|am ende|letztendlich|letztlich|letzten endes|schlussendlich|schlußendlich)\b[^.?!\n]{0,40}\bentscheiden sie\b|\bentscheiden sie\b[^.?!\n]{0,80}\b(?:besitzen|haben)\s+(?:wollen|möchten|moechten)\b|\bentscheiden sie\b[^.?!\n]{0,20}\b(?:selbst|selber)\b[^.?!\n]{0,60}\bob\b/i;
export const saysDecideSentence = (transcript: string) => DECIDE_SENTENCE.test(transcript);
/** Woran man einen unsicheren Kunden am Wortlaut erkennt (nur für die Stichwort-Regeln ohne KI). */
const UNSURE_CUSTOMER = /wei(?:ß|ss) (?:ich |es )?(?:noch |jetzt |gerade )?nicht|nicht (?:ganz |so |wirklich )?sicher|unsicher|unschl(?:ü|ue)ssig|mal (?:sehen|schauen|gucken|abwarten)|(?:ü|ue)berlegen|schwer zu sagen|keine ahnung/i;

/* ───────── v459: Zeitrahmen – Wochen sind keine Monate (Bild vom 08.12.) ─────────
 * Die KI hatte „In sechs Wochen … Mitte Januar“ bei der Frage „Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?“ mit Nein beantwortet
 * („nach über 6 Wochen“) – ein K.-o. für einen guten Lead. Daran darf es nicht hängen: Nennt der Kunde eine Frist, die klar innerhalb der Monate aus
 * der Frage liegt, und nichts Späteres, gilt ein „Nein“ der KI nicht – die Frage ist dann unklar (Zur Prüfung, ein Mensch hört rein). Umgekehrt genauso:
 * „Ja“ der KI, der Kunde nennt aber nur eine spätere Frist. Gezählt wird nur, was der Kunde sagt – keine Fragesätze, keine Verneinungen („nicht in 6 Wochen“).
 */
const TIME_NUMBER = "(?:\\d{1,3}|ein(?:e|en|em|er)?|zwei|drei|vier|fünf|fuenf|sechs|sieben|acht|neun|zehn|elf|zwölf|zwoelf|anderthalb|eineinhalb|(?:ein )?paar)";
const TIME_WORDS: Record<string, number> = { ein: 1, eine: 1, einen: 1, einem: 1, einer: 1, zwei: 2, drei: 3, vier: 4, "fünf": 5, fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, "zwölf": 12, zwoelf: 12, anderthalb: 1.5, eineinhalb: 1.5, paar: 3, "ein paar": 3 };
const timeNumber = (word: string): number => (/^\d+$/.test(word) ? Number(word) : TIME_WORDS[word.trim()] ?? NaN);
const unitMonths = (unit: string): number => (/^tag/.test(unit) ? 1 / 30 : /^woche/.test(unit) ? 12 / 52 : /^monat/.test(unit) ? 1 : 12);
const TIME_SPAN = new RegExp(`\\b(?:in|innerhalb(?: von den| von| der)?|binnen)\\s+(?:(?:den|der|die)\\s+)?(?:(?:nächsten|naechsten|kommenden)\\s+)?(?:(?:etwa|circa|ca\\.?|ungefähr|ungefaehr|rund|so|spätestens|spaetestens|frühestens|fruehestens|maximal|höchstens|hoechstens)\\s+)?(${TIME_NUMBER})(?:\\s*(?:bis|-|–|oder)\\s*(${TIME_NUMBER}))?\\s+(tag(?:e|en)?|wochen?|monat(?:e|en|s)?|jahr(?:e|en|es)?)\\b`, "gi");
const TIME_PART_YEAR = /\b(?:in|innerhalb von|binnen)\s+(?:(?:etwa|circa|ca\.?|ungefähr|rund|so|spätestens|frühestens)\s+)?(?:einem\s+|nem\s+)?(halben|viertel|dreiviertel)\s?jahr\b/gi;
const TIME_NEXT = /\b(?:nächste[nr]?|naechste[nr]?|kommende[nr]?)\s+(wochen?|monat|tage)\b/gi;
/** v484: Spannen ohne „in“ – „so 4 bis 6 Monate“, „zwischen vier und sechs Monaten“ (es zählt das Ende der Spanne) */
const TIME_RANGE = new RegExp(`(?<![a-zäöüß\\d])(?:zwischen\\s+)?(${TIME_NUMBER})\\s*(?:bis|-|–|und)\\s*(${TIME_NUMBER})\\s+(wochen?|monat(?:e|en|s)?)\\b`, "gi");
/** v484 (Wunsch vom 10.12.): „nach der Heizperiode“ = April */
const TIME_HEATING = /\b(?:(?:nach|ende|zum ende|am ende|außerhalb)\s+(?:der|dieser|von der)\s+heiz(?:periode|saison|phase|zeit)|heiz(?:periode|saison|phase|zeit)\s+(?:ist\s+)?(?:vorbei|vorüber|zu ende|rum|durch)|wenn (?:nicht mehr|keiner mehr|man nicht mehr) (?:ge)?heiz\w*)/gi;
/** v484: „Mitte nächsten Jahres“ = Juni des nächsten Jahres (es zählt der Beginn) */
const TIME_YEAR_MID = /\bmitte\s+(?:des\s+)?(?:nächsten|naechsten|kommenden)\s+jahr(?:es)?\b|\bmitte\s+(?:nächstes|naechstes|kommendes)\s+jahr\b/gi;
/** v485: „in mehr als 12 Monaten“, „länger als ein Jahr“ – ab der Frist sicher nicht innerhalb (unter der Frist: offen, z. B. „mehr als 3 Monate“) */
const TIME_MORE = new RegExp(`(?<![a-zäöüß])(?:mehr als|länger als|laenger als|über|ueber)\\s+(${TIME_NUMBER})\\s+(wochen?|monat(?:e|en|s)?|jahr(?:e|en|es)?)\\b`, "gi");
const TIME_SOON = /so schnell wie möglich|so schnell wie moeglich|schnellstmöglich|schnellstmoeglich|möglichst (?:schnell|bald|zeitnah)|baldmöglichst|zeitnah|demnächst|demnaechst|in kürze|in kuerze|kurzfristig|\bsofort\b|\bumgehend\b|am liebsten (?:gleich|sofort|direkt)|\bbald\b/gi;
const TIME_LATER = /übernächstes jahr|uebernaechstes jahr|in ein paar jahren|\birgendwann\b|erst ?mal nicht|vorerst nicht|nicht in absehbarer zeit/gi;
const TIME_NEXT_YEAR = /(?:nächstes|naechstes|kommendes) jahr|im (?:nächsten|naechsten|kommenden) jahr/gi;
const MONTH_NAMES = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
const TIME_MONTH = /\b(?:(?:anfang|mitte|ende|im|bis|ab|zum|spätestens|frühestens)\s+(?:im\s+)?)?(januar|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember)\b/gi;
const NEGATED_BEFORE = /(?:\bnicht|\bkein(?:e|en|em)?|\bniemals|auf keinen fall)\s+(?:schon\s+|erst\s+|mehr\s+|unbedingt\s+)?$/;
/* v473 – Jahreszeiten, Feste und Abschnitte des Jahres (Wunsch vom 09.12.: „Frühjahr sind ab jetzt auch 6 Monate – 6 Monate müssen immer erkannt werden“).
 * Gerechnet wird vom Tag des Gesprächs bis zum BEGINN des genannten Zeitraums, in ganzen Monaten wie bei den Monatsnamen:
 * Frühjahr/Frühling = März, Sommer = Juni, Herbst = September, Winter = Dezember; „nach dem Winter“ = März, „Ende des Sommers“ = August;
 * „Anfang nächsten Jahres“, „im neuen Jahr“ = Januar; Ostern = April, Pfingsten = Mai, Weihnachten = Dezember; Quartale; Jahreszahlen („Frühjahr 2028“). */
const SEASON_START: Record<string, number> = { "frühjahr": 2, fruehjahr: 2, "frühling": 2, fruehling: 2, sommer: 5, herbst: 8, winter: 11 };
const TIME_SEASON = /\b(?:(nach dem|nach|ende|mitte|anfang|vor dem|bis zum|bis|zum|im|ab dem|ab)\s+)?(?:(des|nächste[nsr]?|naechste[nsr]?|kommende[nsr]?|diese[nmsr]?|letzte[nsr]?|vorige[nsr]?|vergangene[nsr]?)\s+)?(frühjahr|fruehjahr|frühling|fruehling|sommer|herbst|winter)s?\b/gi;
/** Januar: „Anfang nächsten Jahres“, „im neuen Jahr“, „nach Neujahr“ … – Gruppe 1 steht, wenn ausdrücklich das NÄCHSTE Jahr gemeint ist */
const TIME_YEAR_START = /\b(?:(?:anfang|beginn)\s+(?:des\s+)?(nächsten|naechsten|kommenden)\s+jahr(?:es)?|anfang\s+(nächstes|naechstes|kommendes)\s+jahr|jahresanfang|jahresbeginn|(?:gleich\s+)?im neuen jahr|nach (?:dem )?(?:jahreswechsel|neujahr|silvester)|nach den feiertagen|zum jahreswechsel)\b/gi;
/** Dezember dieses Jahres: „bis Jahresende“, „noch dieses Jahr“ */
const TIME_YEAR_END = /\b(?:ende des jahres|jahresende|ende (?:dieses|diesen) jahres|noch (?:in )?diese[sm] jahr|diese[sm] jahr noch|in diesem jahr noch)\b/gi;
const FEAST_MONTH: Record<string, number> = { ostern: 3, pfingsten: 4, weihnachten: 11 };
const TIME_FEAST = /\b(?:(nach|vor|bis|zu|um|an)\s+)?(ostern|pfingsten|weihnachten)\b/gi;
const TIME_QUARTER = /\b(?:(nächste[nsr]?|naechste[nsr]?|kommende[nsr]?)\s+quartal|(?:im\s+|ab\s+(?:dem\s+)?|bis\s+(?:zum\s+)?)?(ersten|zweiten|dritten|vierten|[1-4]\.)\s*quartal)\b/gi;
/** Jahreszahl mit einem Wort davor („erst 2028“, „Anfang 2027“) – nie eine Zahl mit Einheit („2028 kWh“) */
const TIME_YEAR = /\b(anfang|mitte|ende|im jahr|erst|ab|bis|frühestens|fruehestens|spätestens|spaetestens|in|im)\s+(20[2-9]\d)\b(?!\s*(?:kwh|kilowatt|kwp|kw|watt|euro|€|uhr|qm|m²|quadratmeter))/gi;
const NEXT_YEAR_NEAR = /(?:nächstes|naechstes|kommendes|nächsten|naechsten|kommenden) jahr/;
/** Was vorbei ist, ist keine Frist: „seit März“, „letzten Sommer“ – und „im Sommer hatten wir schon ein Angebot“ */
const PAST_BEFORE = /(?:\bseit|\bletzte[nsr]?|\bvorige[nsr]?|\bvergangene[nsr]?)\s+(?:dem\s+|den\s+)?$/;
const PAST_AFTER = /^[^.?!\n]{0,50}\b(?:hatten|hatte|waren|war|gab es|wurde|wurden|gewesen|gehabt|haben wir (?:schon|bereits)|habe ich (?:schon|bereits)|ist (?:schon|bereits))\b/;
/** Frage nach einem Zeitrahmen in Monaten („… innerhalb von höchstens 6 Monaten …“). */
export const isTimeframeQuestion = (question: Pick<QualificationQuestion, "label">) => /(?:\d{1,2}|zwei|drei|vier|fünf|sechs|neun|zwölf)\s+monat/i.test(question.label);
/** Die Monate aus der Frage („höchstens 6 Monaten“ → 6). */
export function timeframeLimit(label: string): number {
  const hit = /(\d{1,2}|zwei|drei|vier|fünf|sechs|neun|zwölf)\s+monat/i.exec(label); const value = hit ? timeNumber(hit[1].toLowerCase()) : NaN;
  return Number.isFinite(value) && value > 0 ? value : 6;
}
export type TimeframeFacts = {
  /** Fristen des Kunden innerhalb der Grenze – im Wortlaut */ within: string[];
  /** ausdrückliche Dauern jenseits der Grenze („in 9 Monaten“, „in zwei Jahren“) – nur sie machen aus einem „Ja“ der KI ein „unklar“ */ beyond: string[];
  /** vage oder mehrdeutige Hinweise auf später („irgendwann“, ein ferner Monatsname, „nächstes Jahr“) – sie lassen ein „Nein“ der KI stehen, mehr nicht */ later: string[];
};
/** Monat (0 = Januar) und Jahr eines Zeitpunkts in deutscher Zeit. */
export function berlinMonthYear(day: Date): { month: number; year: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", year: "numeric", month: "numeric" }).formatToParts(day);
  const month = Number(parts.find((part) => part.type === "month")?.value) - 1; const year = Number(parts.find((part) => part.type === "year")?.value);
  return Number.isFinite(month) && Number.isFinite(year) ? { month, year } : { month: day.getUTCMonth(), year: day.getUTCFullYear() };
}
/** Welche Fristen nennt der Kunde? `callDate` (Tag des Gesprächs) wird für Monatsnamen, Jahreszeiten, Feste, Jahreszahlen und „nächstes Jahr“ gebraucht – ohne ihn zählen nur Dauern und Worte wie „zeitnah“. */
export function timeframeFacts(transcript: string, limitMonths = 6, callDate?: Date | string | number | null): TimeframeFacts {
  // „Bis bald“ ist ein Abschied, keine Frist (gleich lange Lücke – die Stellen in beiden Texten bleiben dieselben)
  const raw = withoutAgent(transcript).replace(/[^.?!\n]*\?/g, " ").replace(/bis bald/gi, (said) => " ".repeat(said.length)); const text = raw.toLowerCase(); const within: string[] = []; const beyond: string[] = []; const later: string[] = [];
  const negated = (index: number) => NEGATED_BEFORE.test(text.slice(Math.max(0, index - 24), index));
  const quote = (value: string) => value.replace(/\s+/g, " ").trim();
  // Zitate im Wortlaut des Gesprächs (gesucht wird klein geschrieben – die Stelle ist dieselbe, solange beide Texte gleich lang sind)
  const each = (pattern: RegExp, use: (match: RegExpExecArray) => void) => { const scan = new RegExp(pattern.source, pattern.flags); let match: RegExpExecArray | null; while ((match = scan.exec(text))) { if (negated(match.index)) continue; if (raw.length === text.length) match[0] = raw.slice(match.index, match.index + match[0].length); use(match); } };
  const sort = (months: number, upper: number, said: string, far: string[] = beyond) => { if (!Number.isFinite(months) || !Number.isFinite(upper)) return; if (upper <= limitMonths) within.push(quote(said)); else if (months > limitMonths) far.push(quote(said)); /* „6 bis 8 Monate“: weder noch */ };
  each(TIME_SPAN, (match) => { const factor = unitMonths(match[3].toLowerCase()); const low = timeNumber(match[1].toLowerCase()) * factor; const high = match[2] ? timeNumber(match[2].toLowerCase()) * factor : low; sort(Math.min(low, high), Math.max(low, high), match[0]); });
  each(TIME_PART_YEAR, (match) => { const months = match[1] === "halben" ? 6 : match[1] === "viertel" ? 3 : 9; sort(months, months, match[0]); });
  each(TIME_NEXT, (match) => { const months = unitMonths(match[1].toLowerCase()); sort(months, months, match[0]); });
  each(TIME_RANGE, (match) => { if (/\b(?:in|innerhalb|binnen)\s+(?:\S+\s+){0,3}$/.test(text.slice(Math.max(0, match.index - 30), match.index))) return; /* „in 4 bis 6 Monaten“ zählt schon oben */ const factor = unitMonths(match[3].toLowerCase()); const low = timeNumber(match[1].toLowerCase()) * factor; const high = timeNumber(match[2].toLowerCase()) * factor; sort(Math.min(low, high), Math.max(low, high), match[0]); });
  each(TIME_MORE, (match) => { const months = timeNumber(match[1].toLowerCase()) * unitMonths(match[2].toLowerCase()); if (months >= limitMonths) beyond.push(quote(match[0])); }); // v485
  each(TIME_SOON, (match) => { within.push(quote(match[0])); });
  each(TIME_LATER, (match) => { later.push(quote(match[0])); });
  const day = callDate === null || callDate === undefined ? null : new Date(callDate);
  if (day && Number.isFinite(day.getTime())) {
    // v474: Monat und Jahr des Gesprächs in deutscher Zeit – wie im Kalender für die KI (callCalendarText). Bis v473 nach Weltzeit: Ein Gespräch
    // in der ersten Stunde eines Monats (0 bis 1 Uhr, im Sommer bis 2 Uhr) zählte noch zum Monat davor.
    const { month: now, year } = berlinMonthYear(day);
    const past = (match: RegExpExecArray) => PAST_BEFORE.test(text.slice(Math.max(0, match.index - 28), match.index)) || PAST_AFTER.test(text.slice(match.index + match[0].length, match.index + match[0].length + 60));
    const yearAfter = (match: RegExpExecArray): number | null => { const hit = /^\s*(?:des jahres\s+)?(20\d{2})\b/.exec(text.slice(match.index + match[0].length, match.index + match[0].length + 16)); return hit ? Number(hit[1]) : null; };
    const nextYearNear = (match: RegExpExecArray) => NEXT_YEAR_NEAR.test(text.slice(Math.max(0, match.index - 40), match.index + match[0].length + 30));
    /** Monate vom Gespräch bis zum Beginn des Monats: der nächste dieses Namens – mit Jahreszahl oder „nächstes Jahr“ genau; null = schon vorbei */
    const until = (month: number, match: RegExpExecArray): number | null => {
      const stated = yearAfter(match); if (stated !== null) { const exact = (stated - year) * 12 + (month - now); return exact < 0 ? null : exact; }
      const ahead = (month - now + 12) % 12; return nextYearNear(match) && month >= now ? ahead + 12 : ahead; // „nächstes Jahr im Mai“, gesagt im März: nicht dieser Mai
    };
    /** ein ferner Monat kann auch Vergangenes meinen („im August hatten wir …“) → nur vage; mit Jahreszahl („im März 2028“) ist es eindeutig */
    const calendar = (month: number, match: RegExpExecArray) => { if (past(match)) return; const ahead = until(((month % 12) + 12) % 12, match); if (ahead === null) return; const stated = yearAfter(match); sort(ahead, ahead, stated === null ? match[0] : `${match[0]} ${stated}`, stated === null ? later : beyond); };
    each(TIME_MONTH, (match) => { const name = match[1].toLowerCase() === "maerz" ? "märz" : match[1].toLowerCase(); calendar(MONTH_NAMES.indexOf(name), match); });
    // v473: Jahreszeiten – es zählt der Beginn; läuft die Jahreszeit gerade, ist es „jetzt“
    each(TIME_SEASON, (match) => {
      const prep = (match[1] ?? "").toLowerCase(); const det = (match[2] ?? "").toLowerCase(); const start = SEASON_START[match[3].toLowerCase()];
      if (start === undefined || /^(?:letzte|vorige|vergangene)/.test(det) || past(match)) return;
      const shift = /^nach/.test(prep) ? 3 : prep === "ende" ? 2 : prep === "mitte" ? 1 : 0; const month = (start + shift) % 12;
      const stated = yearAfter(match);
      if (stated !== null) { const exact = (stated - year) * 12 + (month - now); if (exact >= 0) sort(exact, exact, `${match[0]} ${stated}`); return; } // mit Jahreszahl eindeutig
      const running = !shift && (now - start + 12) % 12 < 3; const next = /^(?:nächste|naechste|kommende)/.test(det);
      let ahead = running ? 0 : (month - now + 12) % 12;
      if (running && next) ahead = (start - now + 12) % 12 || 12; // „nächsten Winter“ mitten im Winter: der nächste
      else if (!next && nextYearNear(match) && (running || month >= now)) ahead += 12; // „nächstes Jahr im Sommer“, gesagt im März
      sort(ahead, ahead, match[0], later);
    });
    each(TIME_YEAR_START, (match) => { if (past(match)) return; const ahead = match[1] || match[2] ? 12 - now : (12 - now) % 12; sort(ahead, ahead, match[0], later); });
    // v484: „Mitte nächsten Jahres“ beginnt im Juni; „nach der Heizperiode“ ist April
    each(TIME_YEAR_MID, (match) => { if (past(match)) return; const ahead = 12 - now + 5; sort(ahead, ahead, match[0], later); });
    each(TIME_HEATING, (match) => { if (past(match)) return; calendar(3, match); });
    each(TIME_YEAR_END, (match) => {
      // „dieses Jahr nicht mehr“ heißt später
      if (/^\s*(?:wird (?:das|es) |geht (?:das|es) |klappt (?:das|es) |schaffen wir (?:das|es) )?(?:nicht|nichts|nix|kein)/.test(text.slice(match.index + match[0].length, match.index + match[0].length + 34))) { later.push(quote(match[0])); return; }
      const ahead = 11 - now; sort(ahead, ahead, match[0], later);
    });
    each(TIME_FEAST, (match) => { const base = FEAST_MONTH[match[2].toLowerCase()]; if (base === undefined) return; calendar(base + (/^nach/.test((match[1] ?? "").toLowerCase()) ? 1 : 0), match); });
    each(TIME_QUARTER, (match) => {
      if (past(match)) return;
      if (match[1]) { const ahead = 3 - (now % 3); sort(ahead, ahead, match[0], later); return; } // „nächstes Quartal“
      const word = (match[2] ?? "").toLowerCase(); const index = /^(?:ersten|1)/.test(word) ? 0 : /^(?:zweiten|2)/.test(word) ? 1 : /^(?:dritten|3)/.test(word) ? 2 : 3;
      if (Math.floor(now / 3) === index && yearAfter(match) === null && !nextYearNear(match)) { sort(0, 0, match[0], later); return; } // das Quartal läuft gerade
      calendar(index * 3, match);
    });
    each(TIME_YEAR, (match) => {
      const pre = (match[1] ?? "").toLowerCase(); const stated = Number(match[2]); if (stated < year || past(match)) return;
      if (stated === year) { sort(0, 11 - now, match[0], later); return; } // noch in diesem Jahr
      const base = (stated - year) * 12 - now; // Januar des genannten Jahres
      const low = base + (pre === "mitte" ? 5 : pre === "ende" ? 9 : 0); const high = pre === "anfang" ? base + 2 : pre === "mitte" ? base + 5 /* v484: es zählt der Beginn (Juni) */ : base + 11;
      // ausdrücklich später („erst 2028“, „Ende 2027“) → eindeutig; „ab 2028 gilt ja …“ kann auch ein Gesetz meinen → nur vage
      sort(low, high, match[0], /^(?:erst|frühestens|fruehestens|anfang|mitte|ende)$/.test(pre) ? beyond : later);
    });
    // „nächstes Jahr“ allein: nur dann sicher zu spät, wenn bis zum Januar schon mehr Monate liegen als erlaubt (im Dezember kann es der Januar sein)
    const anyDate = new RegExp(`${TIME_MONTH.source}|${TIME_SEASON.source}|${TIME_FEAST.source}|quartal`, "i");
    if (12 - now > limitMonths) each(TIME_NEXT_YEAR, (match) => { if (!anyDate.test(text.slice(match.index, match.index + 60)) && !/(?:anfang|beginn)\s+(?:des\s+)?$/.test(text.slice(Math.max(0, match.index - 12), match.index))) later.push(quote(match[0])); });
  }
  return { within: Array.from(new Set(within)), beyond: Array.from(new Set(beyond)), later: Array.from(new Set(later)) };
}
/** v473: Die Frist aus der Frage selbst („innerhalb von 6 Monaten“, „später als 6 Monate“) ist keine Angabe des Kunden – sie fällt aus dem Beleg der KI heraus. */
function withoutLimitPhrase(note: string, limitMonths: number): string {
  const words = Object.entries(TIME_WORDS).filter(([word, value]) => value === limitMonths && !word.includes(" ")).map(([word]) => word); const count = `(?:${[String(limitMonths), ...words].join("|")})`;
  const span = `${count}[\\s-]*monat(?:e|en|s)?${limitMonths === 6 ? "|(?:ein(?:em|es)?\\s+)?halbe[sn]?\\s+jahr(?:es)?" : ""}`;
  return note
    .replace(new RegExp(`(?:innerhalb|au(?:ß|ss)erhalb|binnen|später als|spaeter als|länger als|laenger als|mehr als|über|ueber|unter|weniger als|höchstens|hoechstens|maximal|frist von|grenze von|zeitraum von|(?:den|der|die) nächsten)\\s+(?:von\\s+|in\\s+|der\\s+|des\\s+|eines\\s+)?(?:höchstens\\s+|maximal\\s+)?(?:den\\s+|der\\s+)?(?:nächsten\\s+|kommenden\\s+)?(?:${span})`, "gi"), " ")
    .replace(new RegExp(`(?:${span})[\\s-]*(?:frist|grenze|zeitraum|zeitrahmen|fenster|regel|vorgabe)`, "gi"), " ")
    .replace(new RegExp(`${count}[\\s-]*monats[\\s-]*(?:frist|grenze|zeitraum|zeitrahmen|fenster)`, "gi"), " ");
}
/**
 * v473: Welche Fristen nennt die KI selbst in ihrem Beleg? Dieselbe Rechnung wie für den Kunden – dazu Dauern ohne „in“ davor
 * („nach über 6 Wochen“, „rund 2 Monate“). Daran zeigt sich, ob ein Nein der KI nur ein Rechenfehler ist.
 */
export function citedTimeframe(note: string | null | undefined, limitMonths = 6, callDate?: Date | string | number | null): TimeframeFacts {
  const text = withoutLimitPhrase(String(note ?? ""), limitMonths).replace(/[„“”"‚‘’'»«]/g, " ");
  const facts = timeframeFacts(text, limitMonths, callDate); const within = [...facts.within]; const beyond = [...facts.beyond];
  const low = text.toLowerCase(); const scan = new RegExp(`(?<![a-zäöüß\\d])(${TIME_NUMBER})(?:\\s*(?:bis|-|–|oder)\\s*(${TIME_NUMBER}))?\\s*(tag(?:e|en)?|wochen?|monat(?:e|en|s)?|jahr(?:e|en|es)?)\\b`, "gi"); let match: RegExpExecArray | null;
  while ((match = scan.exec(low))) {
    if (/(?:\bnicht|\bkein(?:e|en|em)?)\s+(?:\S+\s+){0,2}$/.test(low.slice(Math.max(0, match.index - 30), match.index))) continue;
    const factor = unitMonths(match[3]); const first = timeNumber(match[1]) * factor; const second = match[2] ? timeNumber(match[2]) * factor : first; if (!Number.isFinite(first) || !Number.isFinite(second)) continue;
    const said = match[0].replace(/\s+/g, " ").trim();
    if (Math.max(first, second) <= limitMonths) within.push(said); else if (Math.min(first, second) > limitMonths) beyond.push(said);
  }
  const unique = (list: string[]) => list.filter((item, index) => list.findIndex((other) => other.toLowerCase() === item.toLowerCase()) === index); // v484: „2 bis 3 Monate“ nicht zweimal (Spanne und Dauer)
  return { within: unique(within), beyond: unique(beyond), later: facts.later };
}
/** v484 (Wunsch vom 10.12.): „Kommt auf das Angebot / den Preis an“ – ohne späteren Zeitpunkt zählt das als Ja (der Kunde setzt um, wenn das Angebot passt). */
const OFFER_DEPENDS = /kommt (?:ganz )?(?:drauf|darauf) an,? (?:wie|was|ob|welches)?[^.?!]{0,30}(?:angebot|preis|kosten)|kommt (?:ganz )?(?:auf|aufs) (?:das |den |die )?(?:angebot|preis|kosten)(?:\s+an)?|h(?:ä|ae)ngt (?:vom|von dem|von den|von der) (?:angebot|preis|kosten)(?:\s+ab)?|wenn (?:das |der |die )?(?:angebot|preis|kosten) (?:passt|stimmt|gut ist|stimmen|passen)/i;
/** Der Beleg der KI sagt, dass der Kunde unsicher ist oder gar nicht über den Zeitpunkt gesprochen wurde – dann bleibt ein „unklar“. */
const UNSURE_NOTE = /unsicher|wei(?:ß|ss)[^.]{0,24}nicht|mal sehen|überleg|ueberleg|unentschlossen|vielleicht|eventuell|abwarten|kommt darauf an|hängt[^.]{0,40}\bab\b|nicht (?:danach |nach dem zeitpunkt |nach der umsetzung )?gefragt|nicht (?:besprochen|thematisiert|angesprochen)|kein(?:e|en)? (?:angabe|aussage|zeitangabe)/i;
/** v473: Kalender zum Nachrechnen für die KI – vom Tag des Gesprächs aus: welcher Monat in 1, 3, 6 und 12 Monaten ist und wann die Jahreszeiten beginnen. */
export function callCalendarText(callDate: Date | string | number | null | undefined): string {
  const day = callDate === null || callDate === undefined ? null : new Date(callDate); if (!day || !Number.isFinite(day.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", year: "numeric", month: "numeric" }).formatToParts(day);
  const month = Number(parts.find((part) => part.type === "month")?.value) - 1; const year = Number(parts.find((part) => part.type === "year")?.value); if (!Number.isFinite(month) || !Number.isFinite(year)) return "";
  const names = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
  const at = (plus: number) => `${names[(month + plus) % 12]} ${year + Math.floor((month + plus) / 12)}`;
  const season = (name: string, start: number) => { if ((month - start + 12) % 12 < 3) return `${name} läuft gerade`; const ahead = (start - month + 12) % 12; return `${name} beginnt in ${ahead} ${ahead === 1 ? "Monat" : "Monaten"} (${names[start]})`; };
  return ` Zum Nachrechnen: Vom Gespräch (${names[month]} ${year}) aus ist in 1 Monat ${at(1)}, in 3 Monaten ${at(3)}, in 6 Monaten ${at(6)} und in 12 Monaten ${at(12)}. ${season("Das Frühjahr", 2)}, ${season("der Sommer", 5)}, ${season("der Herbst", 8)}, ${season("der Winter", 11)}.`;
}
/**
 * Antwort der KI auf eine Zeitrahmen-Frage gegenprüfen: „Nein“, obwohl der Kunde nur Fristen innerhalb der Grenze nennt → unklar. „Ja“, obwohl er nur
 * eine ausdrücklich spätere Dauer nennt („in zwei Jahren“) → unklar; vage Worte wie „irgendwann“ oder ein ferner Monatsname reichen dafür nicht.
 * Sonst bleibt die Antwort. Antworten von Hand laufen nicht durch diese Regel.
 * v473 („6 Monate müssen immer erkannt werden“): Nennt die KI in ihrem Beleg selbst nur Fristen, die innerhalb liegen („im Frühjahr“ bei einem Gespräch
 * im Dezember, „nach über 6 Wochen“), ist ihr Nein ein Rechenfehler – dann gilt Ja statt „unklar“. Genauso bei einem „unklar“ der KI, wenn der Kunde
 * laut Beleg eine Frist innerhalb nennt und nicht unsicher ist. Fehlt im Beleg jede Frist, bleibt es wie bisher bei „unklar“ (ein Mensch hört rein).
 */
export function applyTimeframeRule(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string, options: { callDate?: Date | string | number | null } = {}): Record<string, QualificationAnswer> {
  const out = { ...answers };
  const called = options.callDate === null || options.callDate === undefined ? null : new Date(options.callDate);
  const dayText = called && Number.isFinite(called.getTime()) ? new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(called) : null;
  for (const question of questions) {
    const current = out[question.key];
    if (!isTimeframeQuestion(question) || !current || /^Entfällt/i.test(current.note ?? "")) continue;
    const limit = timeframeLimit(question.label); const facts = timeframeFacts(transcript, limit, options.callDate); const months = limit === 1 ? "einem Monat" : `${limit} Monaten`;
    const view = current.note ? ` Einschätzung der KI: ${current.note.slice(0, 240)}` : "";
    const onlyWithin = facts.within.length > 0 && !facts.beyond.length && !facts.later.length;
    // v473: Was nennt die KI selbst? Nur wenn auch ihr Beleg nichts Späteres enthält, wird aus Nein/unklar ein Ja
    const cited = onlyWithin && current.answer !== "ja" ? citedTimeframe(current.note, limit, options.callDate) : null;
    const citedWithin = Boolean(cited && cited.within.length && !cited.beyond.length && !cited.later.length);
    const said = cited?.within.map((item) => facts.within.find((fact) => fact.toLowerCase().includes(item.toLowerCase()) || item.toLowerCase().includes(fact.toLowerCase()))).find(Boolean) ?? facts.within[0];
    const counted = `Der Kunde nennt „${said}“ – ${dayText ? `vom Tag des Gesprächs (${dayText}) aus gerechnet ` : ""}liegt das innerhalb von ${months}`;
    if (current.answer === "nein" && onlyWithin) out[question.key] = citedWithin
      ? { answer: "ja", note: `${counted}. Die KI hatte Nein gesagt – nachgerechnet ist es Ja.${view}` }
      : { answer: "unklar", note: `Die KI meint Nein, der Kunde nennt aber „${facts.within[0]}“ – das liegt innerhalb von ${months}. Bitte reinhören.${view}` };
    else if (current.answer === "unklar" && citedWithin && !UNSURE_NOTE.test(current.note ?? "")) out[question.key] = { answer: "ja", note: `${counted}; ein genauer Termin ist nicht nötig.${view}` };
    else if (current.answer === "ja" && facts.beyond.length && !facts.within.length) out[question.key] = { answer: "unklar", note: `Die KI meint Ja, der Kunde nennt aber „${facts.beyond[0]}“ – das liegt nicht innerhalb von ${months}. Bitte reinhören.${view}` };
    // v484: „kommt auf das Angebot an“ ohne späteren Zeitpunkt = Ja (bis v483 blieb die KI oft bei „unklar“ – 35 von 384 Abweichungen am 10.12.)
    else if (current.answer === "unklar" && !facts.beyond.length && !facts.later.length) { const depends = OFFER_DEPENDS.exec(withoutAgent(transcript)); if (depends) out[question.key] = { answer: "ja", note: `Der Kunde sagt „${depends[0].replace(/\s+/g, " ").trim()}“ – ohne späteren Zeitpunkt zählt das als Ja.${view}` }; }
  }
  return out;
}

/* ───────── v459: Gesprächsliste – in Worten, warum die Ampel so steht ─────────
 * Frage vom 08.12. (Bild der Liste, „86 %“ einmal orange, einmal rot): „Wieso sind manche so rot und manche orange? Das ist verwirrend – mach es direkt
 * einfach verständlich.“ Statt „86 % · 1× unklar“ steht dort jetzt, woran es liegt: „Vor-Ort-Termin unklar“ (orange) bzw. „Eigentümer: Nein“ (rot) –
 * und bei Grün „Alles erfüllt“; die Prozentzahl bleibt klein darunter. Bekannte Fragen bekommen ein kurzes Thema, eigene stehen im Wortlaut (ohne Fragezeichen).
 */
export function questionTopic(label: string): string {
  const text = String(label ?? "").trim(); const low = text.toLowerCase(); const has = (pattern: RegExp) => pattern.test(low);
  if (has(/woher/) && has(/daten|nummer|adresse/)) return "Herkunft der Daten";
  if (has(/weiterem kontakt/)) return "Kontakt erwünscht"; // v484
  if (has(/reetdach/)) return "Reetdach"; // v484
  if (has(/genervt/)) return "Stimmung des Kunden"; // v484
  if (has(/asbest/)) return "Asbest-Dach";
  if (has(/entscheiden sie/)) return "Satz bei unsicherem Kunden";
  if (AROUNDHOME_WORD.test(low)) return has(/telefonisch/) ? "Aroundhome meldet sich telefonisch" : "Aroundhome meldet sich";
  if (has(/hauskompass/)) return "HausKompass genannt";
  if (has(/erdgas|gas-?\s?wärmepumpe/)) return "Erdgas-Wärmepumpe";
  if (has(/angebotsvergleich/)) return has(/bis zu (3|drei)|(3|drei) angebote/) ? "Übergabe am Ende" : "Angebotsvergleich meldet sich";
  if (has(/bis zu (3|drei)|(3|drei) angebote/)) return "Bis zu 3 Angebote";
  if (has(/eigentümer|eigentuemer/)) return has(/entscheider/) ? "Eigentümer / Entscheider" : "Eigentümer";
  if (has(/entscheider/)) return "Entscheider";
  if (has(/dachfläche|dachflaeche|quadratmeter|\bqm\b|m²/)) return "Dachfläche";
  if (has(/am herzen/)) return "„Noch etwas am Herzen?“";
  if (has(/nachgehakt|nachhak/)) return "Nachhaken";
  if (has(/vor-ort|vor ort|termin/)) return "Vor-Ort-Termin";
  if (has(/monat/)) return has(/\b6\b|sechs/) ? "Umsetzung in 6 Monaten" : "Umsetzung";
  if (has(/umsetzung|zeitrahmen/)) return "Umsetzung";
  if (has(/wintergarten/)) return has(/gefragt/) ? "Nach Wintergarten gefragt" : "Wintergarten";
  if (has(/gefragt/) && has(/wärmepumpe|waermepumpe/)) return "Nach Wärmepumpe gefragt";
  if (has(/gefragt/) && has(/photovoltaik|\bpv\b/)) return "Nach Photovoltaik gefragt";
  if (has(/interesse/)) return "Interesse";
  if (has(/wärmepumpe|waermepumpe/)) return "Wärmepumpe";
  if (has(/photovoltaik|\bpv\b/)) return "Photovoltaik";
  if (has(/telefon|kontaktaufnahme|rückruf|anruf/)) return "Anruf erwünscht";
  if (has(/alle fragen/)) return "Alle Fragen gestellt";
  return text.replace(/\s*\?+\s*$/, "") || "Frage";
}
/** Was mit einer Frage nicht stimmt – so, dass man es ohne Nachdenken versteht: „Eigentümer: Nein“, „Vor-Ort-Termin unklar“, „Asbest-Dach“. */
export function questionIssue(label: string, answer: "nein" | "unklar"): string {
  const low = String(label ?? "").toLowerCase(); const no = answer === "nein";
  if (/woher/.test(low) && /daten|nummer|adresse/.test(low)) return no ? "Kunde fragt, woher die Daten sind" : "Herkunft der Daten unklar";
  if (/weiterem kontakt/.test(low)) return no ? "Kunde will keine Anrufe oder gelöscht werden" : "Kontakt erwünscht? unklar"; // v484
  if (/reetdach/.test(low)) return no ? "Reetdach" : "Reetdach unklar"; // v484
  if (/genervt/.test(low)) return no ? "Kunde wirkt genervt" : "Stimmung unklar"; // v484
  if (/asbest/.test(low)) return no ? "Asbest-Dach" : "Asbest im Dach unklar";
  if (/entscheiden sie/.test(low)) return no ? "Satz bei unsicherem Kunden fehlt" : "Satz bei unsicherem Kunden unklar";
  if (/erdgas|gas-?\s?wärmepumpe/.test(low)) return no ? "Erdgas-Wärmepumpe" : "Erdgas-Wärmepumpe unklar";
  if (/nachgehakt|nachhak/.test(low)) return no ? "Öfter als zweimal nachgehakt" : "Nachhaken unklar";
  if (/dachfläche|dachflaeche|quadratmeter|\bqm\b|m²/.test(low)) return no ? "Dachfläche zu klein" : "Dachfläche unklar";
  const topic = questionTopic(label);
  return no ? `${topic}: Nein` : `${topic} unklar`;
}
export type AmpelText = { /** fett, in der Farbe der Ampel: woran es liegt */ head: string; /** klein darunter: was noch dazukommt – oder wie viele Fragen erfüllt sind */ sub: string };
/**
 * Zwei Zeilen neben dem Smiley. Grün: „Alles erfüllt“. Orange: was unklar ist. Rot: wozu Nein gesagt wurde. Darunter steht, ob noch mehr dazukommt –
 * sonst „6 von 7 erfüllt“. Entscheidet etwas anderes als die Prüffragen (von Hand, „Prüfen“-Frage, K.-o. ohne eigene Pflichtfragen), steht das da.
 * null = noch keine Antworten (dann zeigt die Liste wie bisher „Noch nicht bewertet“ o. Ä.).
 */
export function ampelText(call: { mood: string; fulfilment?: Fulfilment | null; decidedBy?: string | null; nextStep?: string | null }): AmpelText | null {
  const info = call.fulfilment; if (!info) return null;
  const allYes = info.allYes ?? info.yes; const allTotal = info.allTotal ?? info.total; // v461: alle Fragen des Gesprächs
  const count = `${allYes} von ${allTotal} erfüllt`; const failed = info.failed ?? []; const open = info.open ?? [];
  const more = (rest: number) => (rest > 0 ? `und ${rest} ${rest === 1 ? "weiterer Punkt" : "weitere Punkte"}` : count);
  const manual = call.decidedBy === "manuell"; const step = String(call.nextStep ?? "");
  const fromStep = (pattern: RegExp) => pattern.exec(step)?.[1] ?? null;
  if (call.mood === "gruen") {
    if (!info.no && !info.unclear) return { head: allYes >= allTotal ? "Alles erfüllt" : "Freigegeben", sub: count }; // v461: „Alles erfüllt“ nur, wenn wirklich alle Fragen Ja sind
    return { head: manual ? "Von Hand freigegeben" : "Freigegeben", sub: failed.length ? questionIssue(failed[0], "nein") : open.length ? questionIssue(open[0], "unklar") : count };
  }
  if (call.mood === "rot") {
    if (failed.length) return { head: questionIssue(failed[0], "nein"), sub: more(failed.length - 1 + open.length) };
    const label = fromStep(/K\.-o\.: „(.+?)“ = Nein/) ?? fromStep(/Pflichtfrage „(.+?)“ = Nein/);
    if (label) return { head: questionIssue(label, "nein"), sub: count };
    return { head: manual ? "Von Hand zurückgewiesen" : "Zurückgewiesen", sub: open.length ? questionIssue(open[0], "unklar") : count };
  }
  if (call.mood === "gelb") {
    if (failed.length) return { head: questionIssue(failed[0], "nein"), sub: more(failed.length - 1 + open.length) };
    if (open.length) return { head: questionIssue(open[0], "unklar"), sub: more(open.length - 1) };
    const label = fromStep(/Prüffrage „(.+?)“ = Nein/);
    if (label) return { head: questionIssue(label, "nein"), sub: "bitte reinhören" };
    return { head: manual ? "Von Hand zur Prüfung" : "Bitte reinhören", sub: count };
  }
  return null;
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
  // v484 (Wunsch vom 10.12.: „Wattfox soll strenger sein mit ‚Woher haben Sie meine Daten?‘“): auch „Woher kennen Sie mich?“ und „Ich habe mich nirgends eingetragen“ – und es bleibt Nein
  hint: "Nein, wenn der Kunde fragt, woher wir seine Daten, seine Nummer, seine Adresse oder seinen Namen haben – z. B. „Woher haben Sie meine Daten?“, „Woher kennen Sie mich?“, „Wie kommen Sie auf mich?“ – oder sagt, er habe sich nirgends eingetragen oder wisse nicht, woher wir sie haben. Das bleibt Nein, auch wenn er sich nach einer Erklärung doch erinnert. Fragt er nicht danach, ist die Antwort Ja.",
};
/**
 * v454 – Wunsch 08.12.: „Bei Aroundhome darf der Agent einmal nachhaken, wenn er fragt, woher die Daten sind – bei Wattfox nicht.“ Dieselbe Frage (gleicher
 * Schlüssel, gleiche Regel, gleicher Text), nur der Hinweis für die KI ist anders: Es zählt, was der Kunde nach dem einen Nachhaken sagt.
 * Welche Kampagne das darf: dataOriginFollowUpOf (shared/call-qa-presets.ts).
 */
export const DATA_ORIGIN_FOLLOW_UP_QUESTION: QualificationQuestion = {
  ...DATA_ORIGIN_QUESTION,
  // v484 (Wunsch vom 10.12.: „bei Aroundhome können wir etwas lockerer sein“): Ja auch, wenn der Kunde nach der Erklärung einfach mit Interesse weitermacht
  hint: "Fragt der Kunde, woher wir seine Daten, seine Nummer oder seine Adresse haben (z. B. „Woher haben Sie meine Daten?“), oder sagt er, er wisse es nicht, darf der Mitarbeiter in dieser Kampagne nachhaken – z. B. erklären, wo der Kunde sich für ein Angebot interessiert hat. Ja, wenn der Kunde danach Bescheid weiß oder einverstanden ist („Ach ja, stimmt“) – oder einfach mit Interesse weitermacht (Fragen beantwortet, einem Termin oder Anruf zustimmt); er muss nicht ausdrücklich sagen, dass er sich erinnert. Nein, wenn er danach ablehnt, abstreitet, sich beschwert oder gelöscht werden will. Fragt der Kunde gar nicht danach, ist die Antwort Ja.",
};
/*
 * v484 – drei neue eingebaute Fragen (Wunsch vom 10.12. nach der Auswertung der KI-Abweichungen: „Neue Nein-Gründe: lehnt Anrufe ab · will gelöscht werden ·
 * Reetdach bei PV“ und „Kannst du erkennen, ob jemand genervt ist?“ – als Hinweis). Wie die Frage zur Herkunft der Daten stehen sie in keiner Kampagne und
 * gelten für jedes Gespräch, das ab jetzt zum ersten Mal bewertet wird – ältere Gespräche bekommen sie nicht (auch nicht beim „Neu bewerten“).
 *  - Kontakt (K.-o.): Will der Kunde keine Anrufe mehr oder seine Daten gelöscht haben, geht der Lead nicht raus.
 *  - Reetdach (K.-o., nur Photovoltaik): Auf ein Reetdach kommt keine Photovoltaik.
 *  - Stimmung (nur Hinweis): Wirkt der Kunde genervt? Entscheidet nichts – die KI liest es aus dem Text, den Tonfall hört sie nicht.
 */
export const CONTACT_KEY = "_kontakt"; export const THATCH_KEY = "_reetdach"; export const MOOD_KEY = "_genervt";
export const CONTACT_QUESTION: QualificationQuestion = {
  key: CONTACT_KEY, rule: "ko", label: "Ist der Kunde mit weiterem Kontakt einverstanden?",
  hint: "Nein, wenn der Kunde keine Anrufe mehr will (z. B. „Rufen Sie mich nicht mehr an“, „Bitte nur per E-Mail“) oder verlangt, dass seine Daten gelöscht werden („Löschen Sie meine Daten“). Nimmt er eine Absage an Anrufe später ausdrücklich zurück, zählt seine letzte Aussage – eine verlangte Löschung bleibt Nein. Sonst Ja.",
};
export const THATCH_QUESTION: QualificationQuestion = {
  key: THATCH_KEY, rule: "ko", onlyFor: "photovoltaik", label: "Photovoltaik: Ist das Dach kein Reetdach?",
  hint: "Nur bei Photovoltaik. Nein, wenn der Kunde sagt, dass sein Dach mit Reet oder Stroh gedeckt ist („Reetdach“, „Strohdach“, „reetgedeckt“) – darauf kommt keine Photovoltaik. Sonst Ja – auch wenn über das Dach nicht gesprochen wurde.",
};
export const MOOD_QUESTION: QualificationQuestion = {
  key: MOOD_KEY, rule: "info", label: "Wirkt der Kunde entspannt (nicht genervt)?",
  hint: "Nur ein Hinweis, entscheidet nichts. Nein, wenn der Kunde genervt, gereizt oder ungeduldig wirkt – z. B. „Ich habe keine Zeit für so was“, „Das ist schon der dritte Anruf“, „Kommen Sie zum Punkt“, „Lassen Sie mich in Ruhe“ – oder das Gespräch schnell beenden will. Im Beleg den Satz des Kunden nennen. Den Tonfall hört die KI nicht, es zählt der Gesprächstext. Sonst Ja.",
};
/** Alle eingebauten Fragen (stehen in keiner Kampagne). */
export const BUILT_IN_KEYS: ReadonlySet<string> = new Set([DATA_ORIGIN_KEY, CONTACT_KEY, THATCH_KEY, MOOD_KEY]);
/**
 * Für ein neues Gespräch immer; für ein bewertetes nur, wenn es die Antwort schon hat (ältere Gespräche bleiben, wie sie waren).
 * v454: `followUp` – in dieser Kampagne darf der Mitarbeiter einmal nachhaken (anderer Hinweis für die KI, gleiche Frage).
 */
export function withDataOriginCheck(questions: QualificationQuestion[], answers?: Record<string, QualificationAnswer> | null, options: { followUp?: boolean; /** v459: wann das Gespräch angelegt wurde – Fragen mit „seit“ (QUESTION_SINCE) gelten dann nur für Gespräche ab diesem Zeitpunkt */ createdAt?: Date | string | number | null } = {}): QualificationQuestion[] {
  const own = questions.filter((question) => !BUILT_IN_KEYS.has(question.key) && (options.createdAt === undefined || questionAppliesTo(question, { createdAt: options.createdAt, answers })));
  // v484: dazu die neuen eingebauten Fragen – bei einem neuen Gespräch alle, bei einem bewerteten nur die, deren Antwort es schon hat (nichts wirkt rückwirkend)
  const has = (key: string) => answers === undefined || Boolean(answers && answers[key]);
  const builtIn = [has(DATA_ORIGIN_KEY) ? (options.followUp ? DATA_ORIGIN_FOLLOW_UP_QUESTION : DATA_ORIGIN_QUESTION) : null, has(CONTACT_KEY) ? CONTACT_QUESTION : null, has(THATCH_KEY) ? THATCH_QUESTION : null, has(MOOD_KEY) ? MOOD_QUESTION : null];
  return [...own, ...builtIn.filter((question): question is QualificationQuestion => Boolean(question))];
}
const DATA_NOUN = "(?:daten|kontaktdaten|telefonnummer|handynummer|handy-?nummer|rufnummer|nummer|adresse|anschrift|e-?mail(?:-?adresse)?|namen)"; // v484: auch „meinen Namen“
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
  // v484 (Wattfox strenger): „Woher kennen Sie mich?“ · „Woher wissen Sie von mir / wer ich bin?“
  new RegExp(`\\bwoher${FILLER}\\s+(?:kennen|kennt|kennst|wissen|wisst|weißt|weisst)${FILLER}\\s+${WHO}${FILLER}\\s+(?:mich|uns|von\\s+mir|von\\s+uns|meinen\\s+namen|wer\\s+ich\\s+bin)\\b`, "i"),
  // „Wie kommen Sie (denn) auf mich?“ · „Wie sind Sie auf mich gekommen?“
  new RegExp(`\\bwie${FILLER}\\s+(?:kommen|kommt|kommst|sind|seid|bist)${FILLER}\\s+${WHO}${FILLER}\\s+(?:auf|zu)\\s+(?:mich|uns)\\b`, "i"),
  // „Ich habe mich nirgends eingetragen“ · „Ich habe keine Anfrage gestellt“ · „Ich habe nichts angefragt“
  /\bich\s+(?:habe|hab)\s+(?:mich\s+)?(?:doch\s+|aber\s+|echt\s+)?(?:nirgends|nirgendwo|nie|niemals)\s+(?:\w+\s+){0,2}?(?:eingetragen|angemeldet|registriert|gemeldet)\b/i,
  /\bich\s+(?:habe|hab)\s+(?:doch\s+|gar\s+|überhaupt\s+|da\s+|aber\s+)?(?:keine\s+anfrage|nichts)\s+(?:\w+\s+){0,2}?(?:gestellt|angefragt|ausgefüllt|angefordert)\b/i,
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
const DATA_ORIGIN_SOFT = new RegExp(`\\bwoher\\b(?!\\s+(?:rufen|ruft|rufst)\\b)[^.?!]{0,40}\\b(?:${DATA_NOUN}|mich)\\b|\\bvon\\s+wem\\b[^.?!]{0,40}\\b${DATA_NOUN}\\b|\\bwer\\b[^.?!]{0,30}\\b(?:ihnen|euch)\\b[^.?!]{0,30}\\b${DATA_NOUN}\\b|\\bwie\\s+(?:kommen|kommt|sind|seid)\\s+(?:sie|ihr)\\b[^.?!]{0,30}\\b(?:${DATA_NOUN}|mich)\\b|\\bwoher\\s+(?:kennen|wissen)\\s+sie\\b`, "i");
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
  // v484 – ohne Nachhaken (z. B. Wattfox) strenger: Deutet im Gespräch etwas darauf hin, dass der Kunde nach der Herkunft seiner Daten fragt, und die KI meint
  // trotzdem Ja, hört ein Mensch rein (so waren die zwei Wattfox-Gespräche, die die KI freigegeben hatte)
  if (!options.followUp && current?.answer === "ja" && hinted) return { ...answers, [DATA_ORIGIN_KEY]: { answer: "unklar", note: `Der Kunde fragt womöglich, woher wir seine Daten haben – in dieser Kampagne ist das ein K.-o. Bitte reinhören.${current.note ? ` Einschätzung der KI: ${current.note.slice(0, 200)}` : ""}` } };
  return { ...answers, [DATA_ORIGIN_KEY]: current?.answer === "ja" ? current : { answer: "ja", note: "Der Kunde hat nicht gefragt, woher wir seine Daten haben." } };
}

/* ───────── v484: Kontakt und Reetdach – Gegenprüfung wie bei der Herkunft der Daten ───────── */
/** Der Kunde will keine Anrufe mehr („Rufen Sie mich nicht mehr an“, „Bitte nur per E-Mail“). */
const CALL_REFUSAL: RegExp[] = [
  /\b(?:rufen|ruf)\s+sie\s+mich\s+(?:bitte\s+)?(?:nie\s+wieder|nie\s+mehr|nicht\s+mehr|nicht\s+wieder|bloß\s+nicht|bitte\s+nicht|nicht)\s+an\b/i,
  /\b(?:bitte\s+)?(?:nicht|nie)\s+(?:mehr|wieder)\s+an(?:zu)?rufen\b/i,
  /\b(?:ich\s+)?(?:will|möchte|wünsche)\s+(?:bitte\s+)?(?:keine|keinen)\s+(?:weiteren\s+)?(?:anrufe?|telefonate?|rückruf)\b/i,
  /\bkeine\s+(?:anrufe|telefonate|werbeanrufe)\s+mehr\b/i,
  /\b(?:nur|ausschließlich|lieber\s+nur)\s+(?:noch\s+)?(?:per|über|via|als)\s+(?:e-?mail|mail|post|brief|whatsapp|sms)\b/i,
  /\b(?:bitte\s+)?nicht\s+(?:mehr\s+)?telefonisch\s+(?:kontaktier\w*|melden|anrufen)\b/i,
];
/** Der Kunde will, dass seine Daten gelöscht werden. */
const DELETION_WISH: RegExp[] = [
  /\blöschen\s+sie\s+(?:\S+\s+){0,3}?(?:meine|meinen|die|alle)\b[^.?!]{0,20}?\b(?:daten|nummer|kontaktdaten|telefonnummer|adresse|eintrag|e-?mail)/i,
  /\b(?:meine|die)\s+(?:daten|nummer|kontaktdaten|telefonnummer|adresse)\s+(?:bitte\s+)?(?:sofort\s+|umgehend\s+)?(?:löschen|entfernen|sperren)\b/i,
  /\b(?:will|möchte|wollte|würde)\s+(?:gerne\s+|gern\s+|bitte\s+)?(?:gelöscht\s+werden|dass\s+(?:sie\s+)?meine\s+daten\s+gelöscht)/i,
  /\b(?:streichen|nehmen|löschen)\s+sie\s+mich\s+(?:bitte\s+)?(?:aus|von)\s+(?:ihrer|der|ihren)\s+(?:liste|datenbank|kartei|verteiler)/i,
  /\bwiderspreche\b[^.?!]{0,40}\b(?:daten|verwendung|nutzung|speicherung|weitergabe)/i,
  /\bwiderrufe\b[^.?!]{0,40}\b(?:einwilligung|zustimmung|einverständnis)/i,
];
const CONTACT_SOFT = /nicht\s+(?:mehr\s+)?an(?:ge)?ruf|keine\s+anrufe|lösch|nur\s+(?:per\s+)?(?:e-?mail|mail|post)|schriftlich|in\s+ruhe|belästig|widersp|widerruf/i;
/** Will der Kunde keine Anrufe mehr oder seine Daten gelöscht haben? Gibt die Stelle im Gespräch zurück (nur was der Kunde sagt), sonst null. */
export function contactRefusal(transcript: string): { quote: string; deletion: boolean } | null {
  const text = withoutAgent(transcript);
  for (const pattern of DELETION_WISH) { const hit = pattern.exec(text); if (hit) return { quote: hit[0].replace(/\s+/g, " ").trim(), deletion: true }; }
  for (const pattern of CALL_REFUSAL) { const hit = pattern.exec(text); if (hit) return { quote: hit[0].replace(/\s+/g, " ").trim(), deletion: false }; }
  return null;
}
/**
 * Antwort auf die eingebaute Frage „Ist der Kunde mit weiterem Kontakt einverstanden?“: Eine verlangte Löschung ist immer Nein. Lehnt der Kunde Anrufe
 * ausdrücklich ab, gilt Nein – meint die KI trotzdem Ja (er hat es sich z. B. anders überlegt), hört ein Mensch rein. Ohne einen solchen Satz bleibt die KI –
 * ein Nein ohne jeden Hinweis im Gespräch geht zur Prüfung, sonst gilt Ja.
 */
export function applyContactRule(answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const found = contactRefusal(transcript); const current = answers[CONTACT_KEY]; const view = current?.note ? ` Einschätzung der KI: ${current.note.slice(0, 200)}` : "";
  if (found?.deletion) return { ...answers, [CONTACT_KEY]: { answer: "nein", note: `Der Kunde will, dass seine Daten gelöscht werden: „${found.quote.slice(0, 160)}“.` } };
  if (found) return { ...answers, [CONTACT_KEY]: current?.answer === "ja" ? { answer: "unklar", note: `Der Kunde sagt: „${found.quote.slice(0, 160)}“ – die KI meint trotzdem Ja. Bitte reinhören.${view}` } : { answer: "nein", note: `Der Kunde will keine Anrufe: „${found.quote.slice(0, 160)}“.` } };
  const hinted = CONTACT_SOFT.test(withoutAgent(transcript));
  if (current?.answer === "nein") return hinted ? answers : { ...answers, [CONTACT_KEY]: { answer: "unklar", note: `Die KI meint Nein${current.note ? ` („${current.note.slice(0, 140)}“)` : ""}, ein passender Satz des Kunden fehlt aber – bitte reinhören.` } };
  if (current?.answer === "unklar" && hinted) return answers;
  return { ...answers, [CONTACT_KEY]: current?.answer === "ja" ? current : { answer: "ja", note: "Der Kunde hat keine Anrufe abgelehnt und keine Löschung verlangt." } };
}
/** „Reetdach“, „reetgedeckt“, „Strohdach“, „Rieddach“ */
const THATCH_WORD = /\breet\w*|\bstroh\s?(?:dach|gedeckt)\w*|\bried\s?dach\w*/i;
const THATCH_NEGATED = /\b(?:kein|keine|keinen|keinem|nicht|ohne)\b[^.?!,;\n]{0,25}(?:reet|stroh|ried)\w*|(?:reet|stroh|ried)\w*[^.?!,;\n]{0,25}\b(?:nicht|kein|keins)\b/gi;
/** Nennt der Kunde ein Reetdach (nicht „kein Reetdach“, keine Frage)? Gibt die Stelle zurück, sonst null. */
export function thatchQuote(transcript: string): string | null {
  const statements = withoutAgent(transcript).replace(/[^.?!\n,]*\?/g, " ").replace(THATCH_NEGATED, " "); // nur der fragende Teil fällt weg: „Wir haben ein Reetdach, geht das?“ bleibt eine Aussage
  const hit = new RegExp(`[^.?!\\n]{0,60}(?:${THATCH_WORD.source})[^.?!\\n]{0,40}`, "i").exec(statements);
  return hit ? hit[0].replace(/\s+/g, " ").trim() : null;
}
/** Reetdach: ohne ein Wort über Reet oder Stroh gilt Ja (wie beim Asbest-Dach); nennt der Kunde ein Reetdach und die KI meint trotzdem Ja, hört ein Mensch rein. */
export function applyThatchRule(answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const current = answers[THATCH_KEY];
  if (!current) return THATCH_WORD.test(String(transcript ?? "")) ? answers : { ...answers, [THATCH_KEY]: { answer: "ja", note: "Im Gespräch ist von einem Reetdach keine Rede." } }; // keine Antwort der KI: ohne ein Wort über Reet oder Stroh gilt Ja
  if (/^Entfällt/i.test(current.note ?? "")) return answers;
  if (!THATCH_WORD.test(String(transcript ?? ""))) return current.answer === "ja" ? answers : { ...answers, [THATCH_KEY]: current.answer === "nein" ? { answer: "unklar", note: `Die KI meint Nein${current.note ? ` („${current.note.slice(0, 140)}“)` : ""}, im Gesprächstext ist von Reet oder Stroh aber keine Rede – bitte reinhören.` } : { answer: "ja", note: "Im Gespräch ist von einem Reetdach keine Rede." } };
  const said = thatchQuote(transcript);
  if (said && current.answer === "ja") return { ...answers, [THATCH_KEY]: { answer: "unklar", note: `Im Gesprächstext steht „${said.slice(0, 140)}“ – die KI meint trotzdem Ja. Bitte reinhören.${current.note ? ` Einschätzung der KI: ${current.note.slice(0, 200)}` : ""}` } };
  return answers;
}
/** v484: alle Regeln der eingebauten Fragen in einem Zug – nur für die Fragen, die das Gespräch hat. */
export function applyBuiltInRules(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string, options: { followUp?: boolean } = {}): Record<string, QualificationAnswer> {
  let out = answers; const has = (key: string) => questions.some((question) => question.key === key);
  if (has(DATA_ORIGIN_KEY)) out = applyDataOriginRule(out, transcript, options);
  if (has(CONTACT_KEY)) out = applyContactRule(out, transcript);
  if (has(THATCH_KEY)) out = applyThatchRule(out, transcript);
  return out;
}
