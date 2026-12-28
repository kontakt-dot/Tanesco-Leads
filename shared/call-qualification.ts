import { soundsLike } from "./sounds-like";
import { brandSoundSpots, hausKompassIntroSpots } from "./brand-sound";
/** Qualifizierungsfragen je Kampagne (Gesprächsbewertung): Standardfragen + regelbasierte Auswertung eines Transkripts. */
/**
 * Regel je Frage: „ko“ = Nein führt zur Zurückweisung, „required“ = Ja ist Pflicht für die Freigabe, „info“ = nur zur Auswertung.
 * v452 „review“ (Prüfen): Nein = zur Prüfung – ein Mensch schaut es sich an; nie zurückgewiesen, nie allein freigegeben
 * (Wunsch vom 08.12.: „einmal bei Nein nachbohren – mehr als zweimal muss man individuell prüfen“).
 */
export type QualificationRule = "ko" | "required" | "review" | "info";
export const QUALIFICATION_RULES: readonly QualificationRule[] = ["ko", "required", "review", "info"];
/** „onlyFor“: Frage gilt nur, wenn es im Gespräch um dieses Produkt geht – sonst entfällt sie (zählt als erfüllt). */
export type QuestionScope = "photovoltaik" | "waermepumpe" | "energieberatung" | "wintergarten" | /** v526 */ "alarmanlage" | "treppenlift";
/** v467: alle Produkte, für die eine Frage allein gelten kann – Energieberatung und Wintergarten kamen für die Vorlage von Aroundhome dazu, v526 Alarmanlage und Treppenlift. */
export const QUESTION_SCOPES: readonly QuestionScope[] = ["photovoltaik", "waermepumpe", "energieberatung", "wintergarten", "alarmanlage", "treppenlift"];
export type QualificationQuestion = { key: string; label: string; hint?: string; rule?: QualificationRule; onlyFor?: QuestionScope | null };
export const SCOPE_LABEL: Record<QuestionScope, string> = { photovoltaik: "Photovoltaik", waermepumpe: "Wärmepumpe", energieberatung: "Energieberatung", wintergarten: "Wintergarten", alarmanlage: "Alarmanlage", treppenlift: "Treppenlift" };
const SCOPE_PATTERN: Record<QuestionScope, RegExp> = { photovoltaik: /photovoltaik|pv-?anlage|solaranlage|solarstrom|solarmodul|\bpv\b/i, waermepumpe: /wärmepumpe|waermepumpe/i, energieberatung: /energieberat|sanierungsfahrplan|energieausweis/i, wintergarten: /wintergarten|wintergärten|wintergaerten/i , /* v526 (Wunsch vom 18.12.: Alarmanlage und Treppenlift an Aroundhome) */ alarmanlage: /alarmanlage|alarmsystem|einbruchmelde|einbruchschutz/i, treppenlift: /treppenlift|treppen-lift|sitzlift|plattformlift|hublift|rollstuhllift/i };
/**
 * v496 (Punkt 8 der Auswertung vom 11.12.: „PV-Fragen nur bei PV-Leads“): „Photovoltaik Angebotsvergleich“ ist nur der Firmenname im Schlusssatz (Wattfox) –
 * fällt er in einem Wärmepumpen-Gespräch, geht es deswegen noch nicht um Photovoltaik. Bis v495 bekam so ein Wärmepumpen-Lead die Reetdach-Frage.
 */
const PV_BRAND_NAME = /(?:ph|f)o(?:t|d)o[\s-]?vol(?:t|d)\w*[\s-]+angebot\w*?[\s-]*(?:gleich|vergleich)\w*/gi;
/** Geht es im Gespräch um dieses Produkt? */
export const transcriptCovers = (transcript: string, scope: QuestionScope) => SCOPE_PATTERN[scope].test(scope === "photovoltaik" ? String(transcript ?? "").replace(PV_BRAND_NAME, " ") : String(transcript ?? ""));
/**
 * v496: Gilt eine Frage „nur bei …“ für dieses Gespräch? Ist das Produkt des Leads bekannt (seine Kategorie, sonst das Thema laut KI) und ist es ein anderes
 * Produkt ohne Photovoltaik (z. B. „Wärmepumpe“), entfallen die Photovoltaik-Fragen – auch wenn im Gespräch Photovoltaik vorkommt. Sonst zählt der Gesprächstext.
 */
export function scopeApplies(scope: QuestionScope, transcript: string, product?: string | null): boolean {
  const named = String(product ?? "").trim();
  if (scope === "photovoltaik" && named && !SCOPE_PATTERN.photovoltaik.test(named) && QUESTION_SCOPES.some((other) => other !== "photovoltaik" && SCOPE_PATTERN[other].test(named))) return false;
  return transcriptCovers(transcript, scope);
}
/** Rückruf erkennen: Kunde und Mitarbeiter hatten schon Kontakt – der Firmenname muss dann nicht noch einmal fallen. */
export const isCallback = (transcript: string) => /rückruf|zurückruf|ruf(e|en)? (sie |dich |nochmal |noch mal |kurz )*zurück|zurückgerufen|zurückrufen|wie (besprochen|vereinbart|verabredet|abgesprochen)|wir (hatten|haben) (ja |doch )?(schon|bereits|gestern|vorhin|heute|neulich|letzte woche|vor kurzem|kürzlich)( \w+){0,3} (telefoniert|gesprochen)|(letztes|letzten|vorigen|unser) (gespräch|telefonat)|sie hatten (mich |uns )?(um (einen )?(rück)?anruf|angerufen)|hatten sie (mich |uns )?angerufen|ich melde mich (wie|nochmal|noch mal|erneut)/i.test(transcript);
/** Fragen, die für dieses Gespräch nicht gelten (z. B. Dachfläche bei einem reinen Wärmepumpen-Gespräch), zählen als erfüllt. */
export function applyQuestionScope(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string, /** v496: Produkt des Leads (Kategorie oder Thema laut KI) */ product?: string | null): Record<string, QualificationAnswer> {
  const out = { ...answers };
  for (const question of questions) if (question.onlyFor && !scopeApplies(question.onlyFor, transcript, product)) out[question.key] = { answer: "ja", note: transcriptCovers(transcript, question.onlyFor) ? `Entfällt – der Lead gehört zu „${String(product ?? "").trim().slice(0, 60)}“, nicht zu ${SCOPE_LABEL[question.onlyFor]}.` : `Entfällt – im Gespräch geht es nicht um ${SCOPE_LABEL[question.onlyFor]}.` };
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
export function answerQuestionsHeuristically(questions: QualificationQuestion[], transcript: string, options: { /** v473: Tag des Gesprächs – für Monatsnamen, Jahreszeiten und Feste */ callDate?: Date | string | number | null; /** v496: Produkt des Leads – für Fragen „nur bei …“ */ product?: string | null } = {}): Record<string, QualificationAnswer> {
  const text = transcript.toLowerCase(); const answers: Record<string, QualificationAnswer> = {};
  const mentions = (pattern: RegExp) => pattern.test(text);
  /** „bis zu 3 Angebote von Fachpartnern“ */
  const offersAnswer = (): QualificationAnswer => mentions(/(bis zu|maximal|höchstens|bis) (3|drei) (angebote|angeboten|fachpartner\w*|fachbetrieb\w*|partner\w*|firmen|anbieter\w*|installateur\w*|unternehmen)|(3|drei) (angebote|fachpartner\w*|fachbetrieb\w*) (bekommen|erhalten|melden|zugeschickt)/) ? { answer: "ja", note: "Bis zu 3 Angebote von Fachpartnern wurden angekündigt" } : mentions(/(3|drei) (angebote|fachpartner|fachbetriebe|partner)|mehrere angebote|angebote vergleichen/) ? { answer: "unklar", note: "Angebote erwähnt, die Zahl „bis zu 3“ nicht eindeutig" } : { answer: "nein", note: "Nicht gesagt, dass der Kunde bis zu 3 Angebote von Fachpartnern bekommt" };
  /** „Photovoltaik Angebotsvergleich meldet sich“ */
  const handoverAnswer = (): QualificationAnswer => mentions(/angebotsvergleich/) && mentions(/meldet sich|melden sich|wird sich .{0,60}melden|werden sich .{0,60}melden|ruft (sie )?an|kommt auf sie zu|kontaktiert sie|nimmt kontakt|setzt sich .{0,20}in verbindung/) ? { answer: "ja", note: "Übergabe an „Photovoltaik Angebotsvergleich“ wurde angekündigt" } : handoverBySense(transcript) ? { answer: "ja", note: `Übergabe sinngemäß angekündigt: „${handoverBySense(transcript)}“ – der Name darf in der Abschrift verzerrt sein` } /* v496 (Punkt 1) */ : mentions(/angebotsvergleich/) ? { answer: "unklar", note: "Angebotsvergleich genannt, Ankündigung unklar" } : { answer: "nein", note: "Keine Ankündigung, dass sich Photovoltaik Angebotsvergleich meldet" };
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
    // v513 (Entscheidung A vom 14.12.): „ruft Sie an“, „Anruf“, „per Telefon“ zählen wie „telefonisch“ – der Sinn bleibt: Aroundhome ruft an
    if (PHONE_SENSE.test(near)) return { answer: "ja", note: `Angekündigt: Aroundhome ruft an${heardAs}` };
    return { answer: "nein", note: "Aroundhome wurde angekündigt, aber nicht, dass Aroundhome anruft („telefonisch“, „ruft Sie an“, „Anruf“)" };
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
    const frame = /6 monate|sechs monate|monaten/.test(label) ? timeframeScan(transcript, timeframeLimit(question.label), options.callDate) : null; const lastSaid = frame ? lastTimeframeWord(frame.order) : null; // v496: es zählt die letzte Aussage
    if (key === CONTACT_KEY) answer = contactAnswer();
    else if (key === THATCH_KEY) answer = thatchAnswer();
    else if (key === MOOD_KEY) answer = moodAnswer();
    // v485 – Wärmekraft: wurde nach den Angaben gefragt? (nur zur Auswertung; Wärmekraft nimmt jede Antwort)
    else if (key === "angaben_haus") answer = mentions(/einfamilienhaus|zweifamilienhaus|mehrfamilienhaus|doppelhaus|reihen(?:mittel|end)?haus|freistehend|firmengelände|gebäude|baujahr|gebaut|wohnfläche|quadratmeter|\bqm\b/) ? { answer: "ja", note: "Nach dem Haus wurde gefragt" } : { answer: "nein", note: "Keine Angaben zum Haus im Gespräch" };
    else if (key === "angaben_heizung") answer = mentions(/heizung|heizen|heizt|heizöl|pellet|holz|nachtspeicher|fernwärme/) ? { answer: "ja", note: "Die Heizung wurde besprochen" } : { answer: "nein", note: "Keine Angaben zur Heizung im Gespräch" };
    else if (key === "angaben_wunsch") answer = mentions(/luftwärmepumpe|luft-wasser|offen für alles|beratung|personen|haushalt|solar|photovoltaik|pv-anlage/) ? { answer: "ja", note: "Wunsch, Haushalt oder Solar wurden besprochen" } : { answer: "nein", note: "Weder die gewünschte Wärmepumpe noch Haushalt oder Solar im Gespräch" };
    // v498 – Wärmekraft: „am Ende muss die Firma Wärmekraft genannt werden“ – nach dem Klang, ab dem ersten Drittel des Gesprächs
    else if (isWaermekraftNameQuestion(question)) answer = waermekraftNameAnswer(transcript);
    // v498 – Hyper Energie Solutions: Stromverbrauch (K.-o. unter 2.500 kWh im Jahr); die übrigen Fragen: wurde danach gefragt? (nur zur Auswertung)
    else if (key === "stromverbrauch_2500") answer = powerUseAnswer(transcript);
    else if (key === "dachart_abgefragt") answer = mentions(/dach(?:art|form|neigung)?\b|satteldach|flachdach|pultdach|walmdach|zeltdach|mansard/) ? { answer: "ja", note: "Nach der Dachart wurde gefragt" } : { answer: "nein", note: "Keine Angaben zum Dach im Gespräch" };
    else if (key === "hausart_abgefragt") answer = mentions(/hausart|art (?:des|von (?:dem|ihrem)) haus|freistehend|doppelhaus|reihen(?:mittel|end)?haus|bungalow|einfamilienhaus|zweifamilienhaus/) ? { answer: "ja", note: "Nach der Hausart wurde gefragt" } : { answer: "nein", note: "Keine Angaben zur Hausart im Gespräch" };
    else if (key === "umsetzung_abgefragt") answer = mentions(/umsetz|umgesetzt|wann (?:möchten|wollen|würden|soll|sollte|planen)|zeitpunkt|zeitraum|so schnell wie möglich|schnellstmöglich|zeitnah|in (?:\d+|ein|einem|zwei|drei|vier|fünf|sechs) monat|nächste[ns]? jahr|frühjahr|loslegen|starten/) ? { answer: "ja", note: "Nach dem Zeitpunkt der Umsetzung wurde gefragt" } : { answer: "nein", note: "Nicht gefragt, wann der Kunde umsetzen möchte" };
    else if (key === "angebote_abgefragt") answer = mentions(/angebot/) ? { answer: "ja", note: "Über die Zahl der Angebote wurde gesprochen" } : { answer: "nein", note: "Nicht gefragt, wie viele Angebote der Kunde möchte" };
    else if (key === "bestandsanlage_abgefragt") answer = mentions(/bestand|(?:schon|bereits) (?:eine |ne )?(?:pv|photovoltaik|solar|anlage)|vorhandene (?:pv-?)?anlage|alte (?:pv-?)?anlage|anlage (?:schon|bereits)|(?:noch )?keine (?:pv-?|photovoltaik-?|solar)?anlage/) ? { answer: "ja", note: "Gefragt, ob es schon eine Anlage gibt" } : { answer: "nein", note: "Nicht gefragt, ob es schon eine Anlage gibt" };
    else if (key === "gebaeudetyp_abgefragt") answer = mentions(/gebäude|einfamilienhaus|zweifamilienhaus|mehrfamilienhaus|firmengebäude|gewerbe|wohnhaus|halle|bauernhof/) ? { answer: "ja", note: "Nach dem Gebäudetyp wurde gefragt" } : { answer: "nein", note: "Keine Angaben zum Gebäudetyp im Gespräch" };
    else if (key === "uebergabe_fachbetrieb") answer = mentions(/(?:fachbetrieb|wärmekraft|waermekraft|partner|firma)[^.?!]{0,80}(?:meldet|melden|anrufen|ruft)|(?:meldet|melden)[^.?!]{0,80}(?:fachbetrieb|wärmekraft|waermekraft)/) ? { answer: "ja", note: "Angekündigt: Ein Fachbetrieb meldet sich beim Kunden" } : { answer: "nein", note: "Nicht angekündigt, dass sich ein Fachbetrieb meldet" };
    else if (isPhoneHandoverQuestion(question)) answer = phoneHandoverAnswer();
    // v462: Stichwort-Regel fürs Nachhaken (ohne KI und in der Vorschau): dreimal oder öfter „wirklich/sicher/doch“ vom Mitarbeiter nach einem Nein = Nein, sonst Ja
    else if (/nachgehakt|nachhak/.test(label)) { const pushes = (transcript.match(/(?:agent|mitarbeiter)\s*:[^\n]{0,160}?\b(?:wirklich|ganz sicher|doch nicht|nochmal überlegen|noch mal überlegen)\b/gi) ?? []).length; answer = pushes > 2 ? { answer: "nein", note: `Der Mitarbeiter hakt ${pushes}-mal nach` } : { answer: "ja", note: pushes ? `${pushes}-mal nachgehakt – in Ordnung` : "Kein wiederholtes Nachhaken" }; }
    else if (isAsbestosQuestion(question)) answer = asbestosAnswer();
    else if (isDecideSentenceQuestion(question)) answer = decideSentenceAnswer();
    else if (/hauskompass/.test(label)) answer = mentions(/hauskompass|haus-kompass|haus kompass/) || soundsLike(transcript, "HausKompass") || hausKompassMentions(transcript).length > 0 /* v484: nach dem Klang */ ? { answer: "ja", note: "HausKompass (oder ein gleich klingender Name) wurde genannt" } : isCallback(transcript) ? { answer: "ja", note: "Rückruf – der Firmenname muss nicht noch einmal genannt werden" } : { answer: "nein", note: "HausKompass kommt im Gespräch nicht vor" };
    else if (/eigentümer|eigentuemer|entscheider/.test(label)) answer = ownerQuote(transcript) && !deferralQuote(transcript) ? { answer: "ja", note: `Der Kunde sagt „${ownerQuote(transcript)}“` } /* v496 (Punkt 4) */ : mentions(/(bin|sind) (nicht|kein) (der )?eigentümer|mieter|gehört (mir )?nicht|muss (ich )?(erst )?(meine|meinen|mit)/) ? { answer: "nein", note: "Kunde ist nicht Eigentümer/Entscheider oder muss Rücksprache halten" } : mentions(/eigentümer|eigentuemer|gehört (uns|mir)|unser haus|mein haus|entscheide/) ? { answer: "ja", note: "Eigentum/Entscheidung wurde angesprochen" } : { answer: "unklar" };
    // v459: Fristen des Kunden zuerst – „in sechs Wochen“ liegt innerhalb von 6 Monaten, „in zwei Jahren“ nicht
    else if (frame && frame.within.length && !frame.beyond.length && !frame.later.length) answer = { answer: "ja", note: `Kunde nennt „${frame.within[0]}“ – das liegt innerhalb der Frist (ein genauer Termin ist nicht nötig)` };
    else if (frame && (frame.beyond.length || frame.later.length) && !frame.within.length) answer = { answer: "nein", note: `Kunde nennt „${frame.beyond[0] ?? frame.later[0]}“ – das liegt nicht innerhalb der Frist` };
    // v496 (Punkt 3): nennt der Kunde einen früheren und einen späteren Zeitpunkt, zählt die letzte Aussage („erst nächstes Jahr – na gut, dann in drei Monaten“)
    else if (frame && frame.within.length && lastSaid && (lastSaid.kind === "beyond" || (lastSaid.kind === "within" && correctedEarlier(frame.order, lastSaid)))) answer = lastSaid.kind === "within" ? { answer: "ja", note: `Kunde sagt zuletzt „${lastSaid.said}“ – es zählt die letzte Aussage, das liegt innerhalb der Frist` } : { answer: "nein", note: `Kunde sagt zuletzt „${lastSaid.said}“ – es zählt die letzte Aussage, das liegt nicht innerhalb der Frist` };
    else if (/6 monate|sechs monate|monaten/.test(label)) answer = mentions(/(?<![\d])(1|2|3|4|5|6|ein|zwei|drei|vier|fünf|sechs) monat|zeitnah|so schnell wie möglich|schnellstmöglich|möglichst (schnell|bald)|sofort|umgehend|diesen (sommer|herbst|winter|frühling)|dieses jahr|nächsten (monat|wochen)|bald|frühjahr|kommt auf das angebot|je nach angebot|wenn das angebot (passt|stimmt)|hängt vom angebot/) ? { answer: "ja", note: "Kunde will zeitnah umsetzen (ein genauer Termin ist nicht nötig)" } : mentions(/nächstes jahr|übernächstes|in (ein|zwei|drei) jahr|irgendwann|frühestens in (7|8|9|10|11|12)|erst in (7|8|9|10|11|12|einem jahr)|länger als (6|sechs) monate/) ? { answer: "nein", note: "Kunde will ausdrücklich erst später als in 6 Monaten umsetzen" } : { answer: "unklar" };
    else if (OFFERS_LABEL.test(label) && HANDOVER_LABEL.test(label)) { const handover = handoverAnswer(); const offers = offersAnswer(); answer = handover.answer === "ja" && offers.answer === "ja" ? { answer: "ja", note: "Übergabe angekündigt: „Photovoltaik Angebotsvergleich“ meldet sich, bis zu 3 Angebote von Fachpartnern" } : handover.answer === "nein" || offers.answer === "nein" ? { answer: "nein", note: [handover.answer === "nein" ? handover.note : null, offers.answer === "nein" ? offers.note : null].filter(Boolean).join(" · ") } : { answer: "unklar", note: [handover.answer !== "ja" ? handover.note : null, offers.answer !== "ja" ? offers.note : null].filter(Boolean).join(" · ") }; } // beides in einer Frage (Wattfox): Ja nur, wenn beides gesagt wurde
    else if (OFFERS_LABEL.test(label)) answer = offersAnswer();
    else if (HANDOVER_LABEL.test(label)) answer = handoverAnswer();
    else if (/dachfläche|dachflaeche|quadratmeter|\bqm\b|m²/.test(label)) { const sizes = Array.from(text.matchAll(/(\d{1,4})(?:[.,]\d+)?\s*(?:qm|m²|m2|quadratmeter)/g)).map((match) => Number(match[1])); const small = mentions(/(unter|weniger als|kleiner als|keine|nicht mal|nur) (\d|1\d|zwanzig|zehn|fünfzehn) (qm|m²|quadratmeter)|dach (ist )?(zu|sehr) klein|kein(e)? (eigenes )?dach|keine dachfläche/); answer = small || (sizes.length > 0 && Math.max(...sizes) <= 20) ? { answer: "nein", note: "Dachfläche ist nicht größer als 20 m²" } : sizes.length > 0 ? { answer: "ja", note: `Dachfläche genannt: ${Math.max(...sizes)} m²` } : mentions(/(über|mehr als|größer als|mindestens) (20|zwanzig)|genug (dach)?fläche|ausreichend (dach)?fläche|großes dach|große dachfläche|dachfläche (ist )?(groß|ausreichend)/) ? { answer: "ja", note: "Dachfläche ist größer als 20 m²" } : { answer: "unklar" }; }
    else if (/erdgas|gas-?wärmepumpe|gaswärmepumpe/.test(label)) answer = mentionsGasHeatPump(text) ? { answer: "nein", note: "Kunde interessiert sich vor allem für eine Erdgas-Wärmepumpe" } : mentions(/wärmepumpe|waermepumpe/) ? { answer: "ja", note: "Keine Erdgas-Wärmepumpe als Hauptinteresse erkennbar" } : { answer: "unklar" };
    else if (/am herzen/.test(label)) answer = mentions(/am herzen|noch (?:eine |irgendwelche |weitere )?fragen|sonst noch (?:etwas|was|fragen)|gibt es noch etwas/) ? { answer: "ja", note: "Der Mitarbeiter fragt am Ende, ob noch etwas offen ist" } : { answer: "nein", note: "Keine Frage wie „Liegt Ihnen noch etwas am Herzen?“" }; // v459 (nur Auswertung)
    else if (/gefragt/.test(label) && /photovoltaik|\bpv\b/.test(label)) answer = { answer: mentions(/photovoltaik|pv-anlage|solaranlage/) ? "ja" : "nein", note: mentions(/photovoltaik|pv-anlage|solaranlage/) ? "Photovoltaik wurde angesprochen" : "Kein Hinweis auf Photovoltaik" }; // v459: „… gefragt, ob noch Interesse an einer Photovoltaikanlage besteht“ – es zählt die Frage, nicht das Interesse
    else if (/interesse/.test(label)) answer = NEG.test(text) ? { answer: "nein", note: "Kunde äußert kein Interesse" } : brushOffQuote(transcript) ? { answer: "unklar", note: `Der Kunde sagt „${brushOffQuote(transcript)}“ – nur Unterlagen oder Preise, keine Beratung: kein sicheres Interesse` } /* v496 (Punkt 5) */ : mentions(/interess|gerne|klingt gut|möchte|hätte gern|angebot/) ? { answer: "ja", note: "Kunde zeigt Interesse" } : { answer: "unklar" };
    else if (/photovoltaik|pv\b/.test(label)) answer = { answer: mentions(/photovoltaik|pv-anlage|solaranlage/) ? "ja" : "nein", note: mentions(/photovoltaik|pv-anlage|solaranlage/) ? "Photovoltaik wurde angesprochen" : "Kein Hinweis auf Photovoltaik" };
    else if (/wärmepumpe|waermepumpe/.test(label)) answer = { answer: mentions(/wärmepumpe|waermepumpe/) ? "ja" : "nein", note: mentions(/wärmepumpe|waermepumpe/) ? "Wärmepumpe wurde angesprochen" : "Kein Hinweis auf Wärmepumpe" };
    else if (/energieberat/.test(label)) answer = mentions(/sanier|dämm|daemm|förder|foerder|energieausweis|sanierungsfahrplan|energiekosten|heizkosten/) ? { answer: "ja", note: "Der Anlass für die Energieberatung wurde besprochen" } : mentions(/energieberat/) ? { answer: "nein", note: "Worum es dem Kunden bei der Energieberatung geht, wurde nicht geklärt" } : { answer: "unklar" }; // v467 (nur Auswertung)
    else if (/wintergarten/.test(label)) answer = { answer: mentions(/wintergarten|glashaus|terrassenüberdachung/) ? "ja" : "nein", note: mentions(/wintergarten/) ? "Wintergarten wurde angesprochen" : "Kein Hinweis auf Wintergarten" };
    // v526 – Aroundhome Alarmanlage & Treppenlift (nur Auswertung): wurde das Vorhaben bzw. der Bedarf geklärt?
    else if (/alarmanlage/.test(label)) answer = mentions(/wohnung|einfamilienhaus|reihenhaus|doppelhaus|gewerbe|büro|ladenlokal|funk|kabel|kamera|video|aufschalt|leitstelle|bewegungsmelder|sirene|einbruch/) ? { answer: "ja", note: "Das Vorhaben für die Alarmanlage wurde besprochen" } : mentions(/alarmanlage/) ? { answer: "nein", note: "Wo die Alarmanlage hin soll oder was sie können soll, wurde nicht geklärt" } : { answer: "unklar" };
    else if (/treppenlift/.test(label)) answer = mentions(/sitzlift|plattformlift|hublift|rollstuhl|kurvig|wendeltreppe|gerade[nr]?\s+treppe|treppe\s+(?:ist\s+)?(?:gerade|kurvig)|etage|stockwerk|obergeschoss|keller|\binnen\b|\baußen\b|\baussen\b|für\s+(?:meine|meinen|unsere|unseren|mich)\b/) ? { answer: "ja", note: "Der Bedarf für den Treppenlift wurde besprochen" } : mentions(/treppenlift/) ? { answer: "nein", note: "Für wen der Treppenlift ist oder welcher passt, wurde nicht geklärt" } : { answer: "unklar" };
    else if (/vor-ort|vor ort|termin/.test(label)) answer = mentions(/kein termin|keinen termin|nicht vor ort/) ? { answer: "nein", note: "Kunde lehnt Termin ab" } : mentions(/termin|vor ort|vorbeikommen|besichtigung|aufmaß/) && mentions(/monat|woche|tage|nächste|kommende|zeitnah|bald|ja,? gerne|passt/) ? { answer: "ja", note: "Termin innerhalb eines Monats zugesagt" } : mentions(/termin|vor ort/) ? { answer: "unklar", note: "Termin angesprochen, Zeitraum unklar" } : { answer: "unklar" };
    else if (/telefon|kontaktaufnahme|rückruf|anruf/.test(label)) answer = mentions(/nicht anrufen|nicht mehr anrufen|nicht angerufen|keine anrufe|nicht telefonisch|keine weitergabe/) ? { answer: "nein", note: "Kunde möchte nicht angerufen werden" } : mentions(/anrufen|rückruf|telefonisch|erreichbar|melden sie sich|kontakt aufnehmen/) ? { answer: "ja", note: "Telefonische Kontaktaufnahme gewünscht" } : { answer: "unklar" };
    else if (/alle fragen/.test(label)) { const pool = questions.filter((item) => !BUILT_IN_KEYS.has(item.key)); /* v433: die eingebauten Fragen zählen hier nicht mit (seit v484 auch Kontakt, Reetdach, Stimmung) */ const asked = pool.filter((item) => item.key !== key && answers[item.key]?.answer !== "unklar" && answers[item.key]?.answer !== undefined).length; answer = asked >= Math.max(1, pool.length - 2) ? { answer: "ja", note: `${asked} von ${pool.length - 1} Fragen belegt` } : { answer: "nein", note: `${asked} von ${pool.length - 1} Fragen belegt` }; }
    answers[key] = answer;
  }
  return applyQuestionScope(questions, answers, transcript, options.product);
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
/**
 * v513 (Auswertung der KI-Abweichungen vom 14.12., Entscheidung A des Nutzers: „Auch ‚ruft Sie an‘, ‚Anruf‘ oder ‚per Telefon‘ zählen“): Der Sinn bleibt –
 * Aroundhome ruft an. Am 14.12. hatte die KI 87 Gespräche am Aroundhome-Satz angehalten, in 53 davon fehlte ihr das Wort „telefonisch“.
 */
// v528 (Auswertung vom 21.12.): „… meldet sich bei Ihnen – wann sind Sie am besten erreichbar?“ heißt auch: Es wird angerufen (Erreichbarkeit, Nummer, Handy, Festnetz)
const PHONE_SENSE = /tele(?:f|ph)on+i(?:sch|sh|ch)|\b(?:ruft|rufen|ruf)\s+(?:sie|ihnen|euch|dich)\s+(?:[\wäöüß-]+\s+){0,4}?an\b|\banruf(?:e|en|t)?\b|\bangerufen\b|\b(?:per|am|übers|über|via)\s+telefon\b|\b(?:wann|wie)\s+(?:sind|wären|waeren)\s+sie\s+(?:[\wäöüß-]+\s+){0,3}?(?:erreichbar|zu\s+erreichen)\b|\berreichbarkeit\b|\bunter\s+(?:dieser|der|welcher|ihrer)\s+(?:nummer|telefonnummer|handynummer|rufnummer)\b|\bhandynummer\b|\bfestnetz\w*\b|\btelefonnummer\b/i;
/** Steht im Text, dass angerufen wird – „telefonisch“, „ruft Sie an“, „Anruf“, „per Telefon“? (v513) */
export const saysPhoneSense = (text: string) => PHONE_SENSE.test(String(text ?? ""));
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
/**
 * v513 (Auswertung vom 14.12., Punkt 6): Hörfehler, die der Klang allein nicht findet – „Alarm.com“ (für „aroundhome.de“) und „Fachpartner von AOL“.
 * „Raumturm“, „Aarons“, „AWATOM“ und „Norm und Tom“ findet der Klang an der Stelle des Namens schon (shared/brand-sound.ts).
 */
const AROUNDHOME_HEARD = /\balarm\s?\.?\s?(?:com|de)\b|(?<=\b(?:fachpartner|partner|partnerfirma|firma)\s+(?:von\s+|bei\s+)?)aol\b/gi;
/**
 * v573 (Auswertung vom 28.12., A2): Hörfehler der Abschrift bei der Ankündigung des Anrufs – „Firma A&O“, „R&V“, „A und O“ („Aroundhome“ verschluckt).
 * Zählt nur, wenn nahe dabei gesagt wird, dass angerufen wird (PHONE_SENSE) – „R&V“ ist sonst auch eine Versicherung.
 */
const AROUNDHOME_CALL_HEARD = /(?<![a-zäöüß])(?<!das\s)(?:a\s?(?:&|\+|und)\s?o|r\s?(?:&|\+|und)\s?v)(?![a-zäöüß])/gi; // nicht „das A und O“
/** Wo in der Abschrift vermutlich „Aroundhome“ gesagt wird – im Wortlaut der Abschrift. */
export function aroundhomeMentions(transcript: string): Array<{ index: number; said: string }> {
  const text = String(transcript ?? ""); const out: Array<{ index: number; said: string }> = []; const scan = new RegExp(AROUNDHOME_SOUND.source, "gi"); let match: RegExpExecArray | null;
  while ((match = scan.exec(text))) { if (!match[0].length) { scan.lastIndex += 1; continue; } out.push({ index: match.index, said: match[0].replace(/\s+/g, " ").trim() }); }
  const heard = new RegExp(AROUNDHOME_HEARD.source, "gi"); while ((match = heard.exec(text))) if (!out.some((item) => match!.index < item.index + item.said.length && item.index < match!.index + match![0].length)) out.push({ index: match.index, said: match[0].replace(/\s+/g, " ").trim() });
  // v484 (Wunsch vom 10.12.: „baut es so um, dass es anhand des Wortklangs erkannt wird“): dazu alles, was nach dem KLANG „Aroundhome“ ist – „Auer und Horn“,
  // „Ahornthon“, „Oranthon“, „Euronorm“, „eurem Home“ … (Kölner Phonetik, shared/brand-sound.ts). Ähnlich klingende Wörter nur an der Stelle des Namens („… wird sich telefonisch melden“).
  for (const spot of brandSoundSpots(text, "aroundhome")) if (!out.some((item) => spot.index < item.index + item.said.length && item.index < spot.index + spot.said.length)) out.push({ index: spot.index, said: spot.said });
  // v573 (A2): „A&O“ / „R&V“ nur bei der Ankündigung des Anrufs
  const call = new RegExp(AROUNDHOME_CALL_HEARD.source, "gi"); while ((match = call.exec(text))) { const at = match.index; const said = match[0]; if (out.some((item) => at < item.index + item.said.length && item.index < at + said.length)) continue; if (PHONE_SENSE.test(text.slice(Math.max(0, at - 160), at + said.length + 220))) out.push({ index: at, said: said.replace(/\s+/g, " ").trim() }); }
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
/*
 * v573 (Auswertung vom 28.12., A3 – 47 von 78 Abweichungen beim Aroundhome-Satz): Die KI zweifelt am Einverständnis, der Kunde nennt nach der Ankündigung
 * aber eine Uhrzeit, seine Erreichbarkeit oder seine Nummer – oder sagt „ja“, „okay“, „gerne“, „passt“. Das ist einverstanden. Sagt er „nein“, „lieber
 * nicht“, „erst ab …“ oder „wir melden uns selbst“, bleibt, was die KI sagt. Lehnt er laut KI ab, bleibt es auch.
 */
const CONSENT_REFUSED_NOTE = /lehnt[^.!?]{0,60}\bab\b|abgelehnt|ablehn|widerspr|möchte[^.!?]{0,40}(?:keinen|nicht)|will[^.!?]{0,40}(?:keinen|nicht)|kein interesse/i;
const TURN_LABEL = /(?:^|\n)\s*((?:sprecher|speaker)\s*\d+|agent(?:in)?|mitarbeiter(?:in)?|berater(?:in)?|callcenter|kunde|kundin|interessent(?:in)?|anrufer(?:in)?)\s*:/gi;
const REPLY_YES = /^[\s,.:;–-]*(?:ja|jo|jap|jawohl|joa|okay|ok|o\.\s?k\.?|gerne?|passt|in\s+ordnung|alles\s+klar|klar|einverstanden|kein\s+problem|machen\s+wir|das\s+(?:passt|geht|ist\s+(?:okay|ok|in\s+ordnung|gut))|gut|super|prima|sehr\s+gut|natürlich|selbstverständlich|sicher)(?![a-zäöüß])/i;
const REPLY_DETAIL = /\b\d{1,2}(?:[:.]\d{2})?\s*uhr\b|\b(?:vormittags?|nachmittags?|abends?|morgens?|mittags?|tagsüber|feierabend)\b|\b(?:ab|nach|zwischen|bis)\s+\d{1,2}\b|\berreichbar\b|\bjederzeit\b|\b(?:bin|sind)\s+(?:immer\s+|meistens\s+|eigentlich\s+)?(?:zu\s+hause|daheim|da)\b|\b(?:handy|festnetz|meine\s+nummer|unter\s+der\s+nummer)\b|\b0\d[\d\s/-]{5,}\d\b/i;
const REPLY_NO = /\b(?:nein|nee|nö|lieber\s+nicht|bitte\s+nicht|nicht\s+(?:anrufen|nötig|notwendig)|erst\s+(?:ab|im|nach|wieder|in)|wir\s+melden\s+uns|ich\s+melde\s+mich|melde(?:n)?\s+(?:mich|uns)\s+selbst|kein(?:e|en)?\s+(?:interesse|anrufe?|zeit)|möchte\s+ich\s+nicht|will\s+ich\s+nicht|brauche\s+ich\s+nicht|lieber\s+(?:per\s+)?(?:e-?mail|post|schriftlich))\b/i;
/** Was antwortet der Kunde auf die Ankündigung des Anrufs? Mit Sprecher-Angaben der nächste Redebeitrag eines anderen Sprechers, sonst der Text gleich danach. Gibt die Zustimmung im Wortlaut zurück, sonst null. */
export function consentReply(transcript: string, spot: { index: number; said: string }): string | null {
  const text = String(transcript ?? ""); const from = spot.index + spot.said.length;
  const phone = new RegExp(PHONE_SENSE.source, "gi"); phone.lastIndex = Math.max(0, spot.index - 160); let end = from; let hit: RegExpExecArray | null;
  while ((hit = phone.exec(text)) && hit.index <= from + 220) end = Math.max(end, hit.index + hit[0].length);
  const labels = Array.from(text.matchAll(TURN_LABEL)).map((match) => ({ at: (match.index ?? 0) + match[0].indexOf(match[1]), body: (match.index ?? 0) + match[0].length, who: match[1].toLowerCase().replace(/\s+/g, "") }));
  let reply: string;
  if (labels.length) {
    const own = labels.filter((label) => label.at <= spot.index).pop(); if (!own) return null;
    const next = labels.find((label) => label.at > end && label.who !== own.who); if (!next) return null;
    if (labels.some((label) => label.at > end && label.at < next.at) || next.at - end > 220) return null; // der Mitarbeiter redet erst noch weiter – dann ist die Antwort nicht sicher die auf die Ankündigung
    const after = labels.find((label) => label.at > next.at); reply = text.slice(next.body, after ? after.at : undefined);
  } else {
    const stop = text.slice(end).search(/[.?!\n]/); if (stop < 0 || stop > 220) return null;
    reply = text.slice(end + stop + 1);
  }
  reply = reply.replace(/\s+/g, " ").trim().slice(0, 160); if (!reply || REPLY_NO.test(reply)) return null;
  const yes = REPLY_YES.exec(reply); const detail = REPLY_DETAIL.exec(reply.slice(0, 120));
  if (!yes && !detail) return null;
  const cut = reply.search(/[.?!]/); return (cut > 0 && cut < 80 ? reply.slice(0, cut) : reply.slice(0, 80)).trim();
}
/**
 * v473 – Gegenprüfung nach der KI: Sagt sie bei einer Frage zu Aroundhome Nein oder unklar, weil sie den Namen (oder den Satz) vermisst, in der
 * Abschrift steht aber etwas, das nach Aroundhome klingt, gilt Ja – beim Satz am Ende nur, wenn nahe dabei auch „telefonisch“ fällt (das Pflichtwort
 * bleibt Pflicht). Lehnt der Kunde ab oder fehlt seine Zustimmung, bleibt die Antwort der KI. Nennt die KI beim Satz am Ende einen anderen Grund, wird
 * aus einem Nein ein „unklar“ (bitte reinhören). Antworten von Hand laufen nicht hier durch.
 */
export function applyAroundhomeSound(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const mentions = aroundhomeMentions(transcript); if (!mentions.length) return answers;
  const text = String(transcript ?? ""); const out = { ...answers };
  const announced = mentions.find((spot) => PHONE_SENSE.test(text.slice(Math.max(0, spot.index - 160), spot.index + spot.said.length + 220))); // v513: auch „ruft Sie an“, „Anruf“, „per Telefon“
  const refusedInCall = NO_CALLS.test(withoutAgent(text));
  for (const question of questions) {
    const current = out[question.key];
    if (!isAroundhomeQuestion(question) || !current || current.answer === "ja" || /^Entfällt/i.test(current.note ?? "")) continue;
    const phone = isPhoneHandoverQuestion(question); const heard = phone ? announced : mentions[0];
    if (!heard) continue; // beim Satz am Ende bleibt „telefonisch“ Pflicht
    const note = current.note ?? "";
    const how = AROUNDHOME_WORD.test(heard.said) ? `„${heard.said}“` : `„${heard.said}“ – das klingt nach Aroundhome (mit Akzent gesprochen oder von der Abschrift verzerrt)`;
    const also = phone ? ", und es wird gesagt, dass Aroundhome anruft" : ""; const view = note ? ` Einschätzung der KI: ${note.slice(0, 200)}` : "";
    if (refusedInCall) continue; // der Kunde will keine Anrufe – das bleibt
    if (CONSENT_ISSUE.test(note)) {
      // v573 (A3): die KI zweifelt nur am Einverständnis – nennt der Kunde nach der Ankündigung eine Zeit, seine Erreichbarkeit oder sagt „ja“, ist er einverstanden
      const reply = phone && !CONSENT_REFUSED_NOTE.test(note) ? consentReply(text, heard) : null;
      if (reply) out[question.key] = { answer: "ja", note: `Im Gesprächstext steht ${how}${also}. Danach sagt der Kunde „${reply}“ – das zählt als Einverständnis.${view}` };
      continue; // sonst liegt es am Kunden – das bleibt
    }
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
  for (const spot of [...brandSoundSpots(text, "hauskompass"), ...hausKompassIntroSpots(text) /* v528: „von Hauskontakt“, „vom Haustraufpass“, „von Auskunft“ */]) if (!out.some((item) => spot.index < item.index + item.said.length && item.index < spot.index + spot.said.length)) out.push({ index: spot.index, said: spot.said });
  return out.sort((a, b) => a.index - b.index);
}
/*
 * v528 (Auswertung der KI-Abweichungen vom 21.12.: 43-mal „HausKompass nicht genannt“ – ein Mensch hat Ja gehört; Hinweis der Agentin): Findet die Software
 * keinen Klang, kann der Anfang fehlen (die Aufnahme beginnt erst nach der Vorstellung) oder die Abschrift hat den Namen ganz verdreht („von Gutti Wind …“).
 * Dann wird aus „Nein“ ein „unklar“ – ein Mensch hört rein, statt dass zurückgewiesen wird. Ein Nein bleibt, wenn sich der Mitarbeiter ohne Firma vorstellt.
 */
const HK_GREETING = /guten\s+(?:tag|morgen|abend)|\bhallo\b|grüß|gruess|\bmein\s+name\b|\bhier\s+(?:ist|spricht)\b|\bich\s+(?:bin|heiße|heisse|rufe|melde)\b|\bam\s+apparat\b|\bspreche\s+ich\s+mit\b/i;
const HK_INTRO = /(?:\bmein\s+name\s+ist|\bhier\s+(?:ist|spricht)|\bich\s+bin|\bich\s+hei(?:ß|ss)e|\bich\s+rufe\s+(?:sie\s+|ihnen\s+)?an|\bich\s+melde\s+mich)\b[^.?!\n]{0,80}?\b(?:von|vom|im\s+auftrag\s+von|bei\s+der\s+firma|firma)\s+/i;
const HK_FIRM_WORDS = /^((?:[A-ZÄÖÜ][\wäöüß&.'’-]*)(?:\s+[A-ZÄÖÜ][\wäöüß&.'’-]*){0,2})/;
const HK_NOT_A_FIRM = /^(?:Ihnen|Ihrer|Ihrem|Ihren|Ihre|Ihr|Sie|Euch|Uns|Mir|Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag|Zuhause|Hause)\b/;
export function hausKompassUnheard(transcript: string): { kind: "anfang" } | { kind: "name"; said: string } | null {
  const text = String(transcript ?? "").trim(); if (text.length < 200) return null; // zu kurz zum Beurteilen – dann bleibt die KI
  if (!HK_GREETING.test(text.slice(0, 400))) return { kind: "anfang" };
  const head = text.slice(0, Math.min(text.length, Math.max(600, Math.round(text.length * 0.25)))); const intro = HK_INTRO.exec(head);
  const firm = intro ? HK_FIRM_WORDS.exec(head.slice(intro.index + intro[0].length)) : null; // groß geschrieben, wie ein Name
  if (firm && !HK_NOT_A_FIRM.test(firm[1]) && !aroundhomeMentions(firm[1]).length) return { kind: "name", said: firm[1].replace(/\s+/g, " ").trim() };
  return null;
}
const HK_ABOUT = "(?:hauskompass|haus\\s?kompass|firma|firmennamen?|namen?|unternehmen|vorstellung|vorgestellt)";
const HK_NAME_MISSED = new RegExp(`${HK_ABOUT}[^.!?]{0,90}(?:nicht|fehlt|kein|unverständlich|unklar|ander)|(?:nicht|kein(?:e|en|er)?|fehlt|ohne|ander(?:e|er|en|es))[^.!?]{0,70}${HK_ABOUT}`, "i");
export function applyHausKompassSound(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const mentions = hausKompassMentions(transcript);
  if (!mentions.length) { // v528: kein Klang – fehlt der Anfang oder steht bei der Vorstellung ein unbekannter Name, hört ein Mensch rein
    const unheard = hausKompassUnheard(transcript); if (!unheard) return answers;
    const marked = { ...answers };
    for (const question of questions) {
      const current = marked[question.key];
      if (!isHausKompassQuestion(question) || current?.answer !== "nein" || /^Entfällt/i.test(current.note ?? "")) continue;
      const note = current.note ?? ""; if (note && !HK_NAME_MISSED.test(note)) continue; // die KI nennt einen anderen Grund – der bleibt
      const view = note ? ` Einschätzung der KI: ${note.slice(0, 200)}` : "";
      marked[question.key] = { answer: "unklar", note: unheard.kind === "anfang" ? `Am Anfang des Gesprächstextes fehlt die Vorstellung – vermutlich beginnt die Aufnahme erst danach. Ob HausKompass genannt wurde, bitte reinhören.${view}` : `Bei der Vorstellung steht „von ${unheard.said}“ – das kann HausKompass sein, von der Abschrift verzerrt. Bitte reinhören.${view}` };
    }
    return marked;
  }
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
/* ───────── v498: Hyper Energie Solutions – Stromverbrauch im Jahr (Wunsch vom 13.12.: „Stromverbrauch mindestens 2500“) ─────────
 * Es zählt die Zahl, die der KUNDE nennt: mit „kWh“ dahinter, in seiner Antwort auf die Frage nach dem Verbrauch oder in einem Satz über seinen Verbrauch.
 * Eine Zahl ohne diesen Bezug (Baujahr „1985“, „140 Quadratmeter“, „100 Euro Abschlag“) zählt nie. „Unter 2.500“ ist weniger, „über 2.500“ mindestens so
 * viel; „200 kWh im Monat“ sind 2.400 im Jahr. Nennt der Kunde mehrere Zahlen, gilt die letzte (er korrigiert sich). Ohne Zahl: unklar – bitte reinhören.
 */
export const POWER_USE_MIN_KWH = 2500;
const POWER_WORD = /strom|verbrauch|kwh|kilowatt/i;
const TURN_MARK = /(?:^|\n|\s)(agent(?:in)?|mitarbeiter(?:in)?|berater(?:in)?|verkäufer(?:in)?|verkaeufer(?:in)?|callcenter|kunde|kundin|interessent(?:in)?|anrufer(?:in)?)\s*:/gi;
const NUMBER_WORDS: Record<string, number> = { ein: 1, eins: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12 };
/** Zahlen in einem Satz des Kunden: „4.000“, „3500“, „2 500“, „2,5 tausend“, „viertausend“, „zweitausendfünfhundert“, „zweieinhalbtausend“. */
function kwhNumbers(text: string): Array<{ value: number; at: number; said: string }> {
  const out: Array<{ value: number; at: number; said: string }> = [];
  const digits = /(?<![\d.,])(\d{1,2}(?:[.\s]\d{3})|\d{3,6}|\d{1,2}(?:[.,]\d)?\s*tausend)(?![\d]|[.,]\d)/gi; let match: RegExpExecArray | null;
  while ((match = digits.exec(text))) { const raw = match[1]; const value = /tausend/i.test(raw) ? Math.round(Number(raw.replace(/\s*tausend/i, "").replace(",", ".")) * 1000) : Number(raw.replace(/[.\s]/g, "")); out.push({ value, at: match.index, said: raw }); }
  const words = /\b(ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf)(einhalb)?tausend(?:(ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun)hundert)?/gi;
  while ((match = words.exec(text))) { const value = NUMBER_WORDS[match[1].toLowerCase()] * 1000 + (match[2] ? 500 : 0) + (match[3] ? NUMBER_WORDS[match[3].toLowerCase()] * 100 : 0); out.push({ value, at: match.index, said: match[0] }); }
  return out.sort((a, b) => a.at - b.at);
}
/** Eine Zahl, die sicher kein Verbrauch ist: Euro, Jahre, Quadratmeter, Personen, Baujahr, Postleitzahl … */
const NOT_POWER_AFTER = /^\s*(?:euro|€|eur\b|jahre?\b|personen|leute|qm|m²|m2|quadratmeter|uhr|prozent|%|cent|kw\b|kilowatt(?!stunde)|kwp|module|grad)/i;
const NOT_POWER_BEFORE = /(?:baujahr|gebaut|plz|postleitzahl|hausnummer|nummer|seit|im jahr(?:e)?|anno|von)\s*$/i;
/** Der Stromverbrauch im Jahr (kWh), wie ihn der Kunde nennt – oder null. `confirmed`: Antwort ohne Zahl auf „mindestens 2.500?“ („ja, drüber“). */
export function powerUseOf(transcript: string): { kwh: number; said: string } | { confirmed: boolean; said: string } | null {
  const text = String(transcript ?? ""); const marks = Array.from(text.matchAll(TURN_MARK));
  const turns = marks.length ? marks.map((mark, index) => ({ agent: /^(agent|mitarbeiter|berater|verk|callcenter)/i.test(mark[1]), text: text.slice((mark.index ?? 0) + mark[0].length, index + 1 < marks.length ? marks[index + 1].index : text.length) })) : [{ agent: false, text }];
  const found: Array<{ kwh: number; said: string }> = []; let confirmed: { confirmed: boolean; said: string } | null = null;
  turns.forEach((turn, index) => {
    if (turn.agent) return;
    const asked = index > 0 && turns[index - 1].agent && POWER_WORD.test(turns[index - 1].text); // die Antwort auf die Frage nach dem Verbrauch
    for (const sentence of turn.text.split(/(?<=[.!?])\s+|\n/)) {
      if (/\?\s*$/.test(sentence.trim()) && !asked) continue; // eine Rückfrage des Kunden ist keine Angabe
      for (const number of kwhNumbers(sentence)) {
        const after = sentence.slice(number.at + number.said.length); const before = sentence.slice(0, number.at);
        const unit = /^\s*(?:kwh|kilowattstunden?|kilowatt\s*stunden?)/i.test(after);
        if (!unit && !asked && !POWER_WORD.test(sentence)) continue;
        if (!unit && (NOT_POWER_AFTER.test(after) || NOT_POWER_BEFORE.test(before))) continue;
        if (number.value < 100 || number.value > 200_000) continue;
        const monthly = /^\s*(?:kwh|kilowattstunden?)?\s*(?:im|pro|je|in einem|jeden)\s+monat|^\s*(?:kwh)?\s*monatlich/i.test(after);
        let kwh = monthly ? number.value * 12 : number.value;
        if (/(?:unter|unterhalb|weniger als|nicht (?:ganz|mal|einmal)|knapp unter|keine)\s*$/i.test(before)) kwh = Math.min(kwh, number.value - 1);
        found.push({ kwh, said: sentence.slice(Math.max(0, number.at - 30), number.at + number.said.length + 25).replace(/\s+/g, " ").trim() });
      }
      if (!found.length && asked && new RegExp(String(POWER_USE_MIN_KWH).replace(/(\d)(\d{3})$/, "$1[.\\s]?$2")).test(turns[index - 1].text)) {
        const reply = sentence.trim();
        if (/^(?:ja|jawohl|genau|sicher|auf jeden fall|definitiv|locker|deutlich|eher mehr|mehr|drüber|darüber)\b/i.test(reply)) confirmed ??= { confirmed: true, said: reply.slice(0, 80) };
        else if (/^(?:nein|nee|weniger|drunter|darunter|eher weniger|nicht)\b/i.test(reply)) confirmed ??= { confirmed: false, said: reply.slice(0, 80) };
      }
    }
  });
  return found.length ? found[found.length - 1] : confirmed;
}
/** Antwort ohne KI (und in der Vorschau) auf „mindestens 2.500 kWh im Jahr?“. */
export function powerUseAnswer(transcript: string): QualificationAnswer {
  const use = powerUseOf(transcript); const min = POWER_USE_MIN_KWH.toLocaleString("de-DE");
  if (use && "kwh" in use) return use.kwh >= POWER_USE_MIN_KWH ? { answer: "ja", note: `Der Kunde sagt „${use.said}“ – das sind mindestens ${min} kWh im Jahr` } : { answer: "nein", note: `Der Kunde sagt „${use.said}“ – das sind weniger als ${min} kWh im Jahr` };
  if (use) return use.confirmed ? { answer: "ja", note: `Auf die Frage nach mindestens ${min} kWh sagt der Kunde „${use.said}“` } : { answer: "nein", note: `Auf die Frage nach mindestens ${min} kWh sagt der Kunde „${use.said}“` };
  return POWER_WORD.test(transcript) ? { answer: "unklar", note: "Über den Stromverbrauch wurde gesprochen, eine Zahl in kWh fehlt – bitte reinhören" } : { answer: "unklar", note: "Der Stromverbrauch wurde nicht abgefragt" };
}
/* ───────── v498: „Wärmekraft“ am Ende – nach dem Klang (Wunsch vom 13.12.: „am Ende muss die Firma Wärmekraft genannt werden und alles, was in diesem Wortlaut ist“) ─────────
 * Wie bei HausKompass und Aroundhome: Die Abschrift schreibt „Wärme Kraft“, „Werme Kraft“ oder „Warmekraft“ – es zählt der Klang (Kölner Phonetik), nicht die
 * Schreibweise. „Am Ende“ heißt: nach dem ersten Drittel des Gesprächs (am Anfang stellt sich der Mitarbeiter mit HausKompass vor). Meint die KI, der Name
 * fehle, im Gesprächstext steht aber eine solche Stelle, gilt Ja. Sagt die KI, der Name falle nur am Anfang, oder nennt sie einen anderen Grund, bleibt ihre Antwort.
 */
const WAERMEKRAFT_WORD = /w(?:ä|ae|a|e)rme[\s-]?kraft/i;
/** Ab hier zählt eine Stelle als „am Ende“: nach dem ersten Drittel des Gesprächstexts. */
const WAERMEKRAFT_LATE_SHARE = 1 / 3;
export const isWaermekraftNameQuestion = (question: Pick<QualificationQuestion, "label">) => /w(?:ä|ae)rme\s?kraft/i.test(question.label) && /genannt|nennt|name/i.test(question.label);
/** Wo in der Abschrift vermutlich „Wärmekraft“ gesagt wird – im Wortlaut der Abschrift, mit der Stelle im Text. */
export function waermekraftMentions(transcript: string): Array<{ index: number; said: string }> {
  const text = String(transcript ?? ""); const out: Array<{ index: number; said: string }> = []; const scan = new RegExp(WAERMEKRAFT_WORD.source, "gi"); let match: RegExpExecArray | null;
  while ((match = scan.exec(text))) out.push({ index: match.index, said: match[0].replace(/\s+/g, " ").trim() });
  for (const spot of brandSoundSpots(text, "waermekraft")) if (!out.some((item) => spot.index < item.index + item.said.length && item.index < spot.index + spot.said.length)) out.push({ index: spot.index, said: spot.said });
  return out.sort((a, b) => a.index - b.index);
}
/** Die Stellen „am Ende“ (nach dem ersten Drittel). */
export function lateWaermekraftMentions(transcript: string): Array<{ index: number; said: string }> {
  const length = String(transcript ?? "").length; return waermekraftMentions(transcript).filter((spot) => spot.index >= length * WAERMEKRAFT_LATE_SHARE);
}
const heardAsWaermekraft = (said: string) => WAERMEKRAFT_WORD.test(said) ? `„${said}“` : `„${said}“ – das klingt nach Wärmekraft (von der Abschrift verzerrt)`;
/** Antwort ohne KI (und in der Vorschau): Ja, wenn Wärmekraft am Ende fällt; nur am Anfang oder gar nicht = Nein. */
export function waermekraftNameAnswer(transcript: string): QualificationAnswer {
  const late = lateWaermekraftMentions(transcript);
  if (late.length) return { answer: "ja", note: `Am Ende genannt: ${heardAsWaermekraft(late[late.length - 1].said)}` };
  const early = waermekraftMentions(transcript)[0];
  return early ? { answer: "nein", note: `Wärmekraft fällt nur am Anfang („${early.said}“), nicht am Ende` } : { answer: "nein", note: "Die Firma Wärmekraft wurde am Ende nicht genannt" };
}
const WK_ABOUT = "(?:wärme\\s?kraft|waermekraft|firma|firmennamen?|namen?|unternehmen)";
const WK_NAME_MISSED = new RegExp(`${WK_ABOUT}[^.!?]{0,90}(?:nicht|fehlt|kein|unverständlich|unklar|ander)|(?:nicht|kein(?:e|en|er)?|fehlt|ohne|ander(?:e|er|en|es))[^.!?]{0,70}${WK_ABOUT}`, "i");
const WK_ONLY_EARLY = /anfang|beginn|zu früh/i; // „nur am Anfang genannt“ – die Stelle ist der Grund, nicht die Schreibweise
export function applyWaermekraftSound(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const mentions = lateWaermekraftMentions(transcript); if (!mentions.length) return answers;
  const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isWaermekraftNameQuestion(question) || !current || current.answer === "ja" || /^Entfällt/i.test(current.note ?? "")) continue;
    const note = current.note ?? ""; if (note && (!WK_NAME_MISSED.test(note) || WK_ONLY_EARLY.test(note))) continue; // ein anderer Grund – oder „nur am Anfang“: das bleibt
    out[question.key] = { answer: "ja", note: `Im Gesprächstext steht am Ende ${heardAsWaermekraft(mentions[mentions.length - 1].said)}. Es reicht, wenn vermutlich diese Firma gemeint ist.${note ? ` Einschätzung der KI: ${note.slice(0, 200)}` : ""}` };
  }
  return out;
}
export const saysPhoneWord = (transcript: string) => PHONE_WORD.test(transcript);
/** Frage nach der Ankündigung „Aroundhome meldet sich telefonisch“ – das Pflichtwort steht in der Frage. */
export const isPhoneHandoverQuestion = (question: Pick<QualificationQuestion, "label">) => PHONE_WORD.test(question.label) && AROUNDHOME_WORD.test(question.label);
/**
 * „telefonisch“ ist Pflicht: Ein „Ja“ der KI zählt nur, wenn das Wort im Gesprächstext steht. Fehlt es dort (überhört – oder von der Spracherkennung
 * verschluckt), ist die Frage unklar: Das Gespräch geht zur Prüfung, ein Mensch hört rein. Ein „Nein“ der KI bleibt. Antworten von Hand laufen nicht hier durch.
 * v513 (Entscheidung A vom 14.12.): „ruft Sie an“, „Anruf“ und „per Telefon“ zählen wie „telefonisch“.
 */
export function requirePhoneWord(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  if (saysPhoneSense(transcript)) return answers;
  const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isPhoneHandoverQuestion(question) || current?.answer !== "ja") continue;
    out[question.key] = { answer: "unklar", note: `Dass Aroundhome anruft („telefonisch“, „ruft Sie an“, „Anruf“), steht nicht im Gesprächstext – bitte reinhören.${current.note ? ` Einschätzung der KI: ${current.note}` : ""}` };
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
/**
 * v573 (Auswertung vom 28.12., A7 – Wattfox-Schlusssatz): Hörfehler wie „Fotovoltaik-Angebots vergleiche“ zählen. Steht so etwas im Gespräch und nahe dabei,
 * dass sich jemand beim Kunden meldet („… wird sich bei Ihnen melden“), ist der Satz gesagt – Ja statt „bitte reinhören“. Nicht bei Aroundhome (andere Firma).
 */
export function brandHandoverQuote(transcript: string): string | null {
  const text = String(transcript ?? ""); const scan = new RegExp(PV_SOUND.source, "gi"); let match: RegExpExecArray | null;
  while ((match = scan.exec(text))) {
    const near = text.slice(match.index, match.index + match[0].length + 60); if (!/angebot|vergleich/i.test(near.slice(match[0].length))) continue;
    const from = Math.max(0, match.index - 200); const around = text.slice(from, match.index + match[0].length + 260);
    if (!HANDOVER_ANNOUNCE.test(around) || aroundhomeMentions(around).length) continue;
    const words = Array.from(near.matchAll(/angebot\w*|vergleich\w*/gi)); const last = words[words.length - 1]; const cut = last ? (last.index ?? 0) + last[0].length : near.length;
    return near.slice(0, cut).replace(/\s+/g, " ").trim().slice(0, 80); // nur der Name, wie er in der Abschrift steht
  }
  return null;
}
export function applyBrandRule(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const heard = soundsLikeBrand(transcript); if (!heard) return answers;
  const out = { ...answers }; const handover = brandHandoverQuote(transcript); // v573 (A7)
  for (const question of questions) {
    const current = out[question.key];
    if (handover && isBrandQuestion(question) && current && current.answer !== "ja" && !/^Entfällt/i.test(current.note ?? "")) { out[question.key] = { answer: "ja", note: `Im Gesprächstext steht „${handover}“ – das ist „Photovoltaik Angebotsvergleich“, von der Abschrift verzerrt, und es wird gesagt, dass er sich beim Kunden meldet. Das zählt.${current.note ? ` Einschätzung der KI: ${current.note.slice(0, 200)}` : ""}` }; continue; }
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
  const { within, beyond, later } = timeframeScan(transcript, limitMonths, callDate); return { within, beyond, later };
}
/** v496 (Punkt 3 der Auswertung vom 11.12.: „Es zählt die letzte Aussage“): jede Angabe des Kunden mit ihrer Stelle im Gespräch. */
export type TimeframeStatement = { kind: "within" | "beyond" | "later"; said: string; at: number; /** Tage, Wochen, „sofort“ – oft ein Termin, nicht die Umsetzung */ short: boolean; /** „vielleicht bald“ */ hedged: boolean };
const HEDGE_BEFORE = /(?:vielleicht|eventuell|evtl\.?|möglicherweise|unter umständen|wenn überhaupt|irgendwann)\s*,?\s*(?:\S+\s+){0,2}$/;
/** Wie timeframeFacts – dazu `order`: alle Angaben der Reihe nach (die letzte ist die letzte Aussage des Kunden). */
export function timeframeScan(transcript: string, limitMonths = 6, callDate?: Date | string | number | null): TimeframeFacts & { order: TimeframeStatement[] } {
  // „Bis bald“ ist ein Abschied, keine Frist (gleich lange Lücke – die Stellen in beiden Texten bleiben dieselben)
  const raw = withoutAgent(transcript).replace(/[^.?!\n]*\?/g, " ").replace(/bis bald/gi, (said) => " ".repeat(said.length)); const text = raw.toLowerCase(); const within: string[] = []; const beyond: string[] = []; const later: string[] = [];
  const order: TimeframeStatement[] = []; let at = 0; const add = (list: string[], said: string, short = false) => { list.push(said); order.push({ kind: list === within ? "within" : list === beyond ? "beyond" : "later", said, at, short, hedged: HEDGE_BEFORE.test(text.slice(Math.max(0, at - 30), at)) }); };
  const negated = (index: number) => NEGATED_BEFORE.test(text.slice(Math.max(0, index - 24), index));
  const quote = (value: string) => value.replace(/\s+/g, " ").trim();
  // Zitate im Wortlaut des Gesprächs (gesucht wird klein geschrieben – die Stelle ist dieselbe, solange beide Texte gleich lang sind)
  const each = (pattern: RegExp, use: (match: RegExpExecArray) => void) => { const scan = new RegExp(pattern.source, pattern.flags); let match: RegExpExecArray | null; while ((match = scan.exec(text))) { if (negated(match.index)) continue; if (raw.length === text.length) match[0] = raw.slice(match.index, match.index + match[0].length); at = match.index; use(match); } };
  const sort = (months: number, upper: number, said: string, far: string[] = beyond) => { if (!Number.isFinite(months) || !Number.isFinite(upper)) return; if (upper <= limitMonths) add(within, quote(said), upper < 1); else if (months > limitMonths) add(far, quote(said)); /* „6 bis 8 Monate“: weder noch */ };
  each(TIME_SPAN, (match) => { const factor = unitMonths(match[3].toLowerCase()); const low = timeNumber(match[1].toLowerCase()) * factor; const high = match[2] ? timeNumber(match[2].toLowerCase()) * factor : low; sort(Math.min(low, high), Math.max(low, high), match[0]); });
  each(TIME_PART_YEAR, (match) => { const months = match[1] === "halben" ? 6 : match[1] === "viertel" ? 3 : 9; sort(months, months, match[0]); });
  each(TIME_NEXT, (match) => { const months = unitMonths(match[1].toLowerCase()); sort(months, months, match[0]); });
  each(TIME_RANGE, (match) => { if (/\b(?:in|innerhalb|binnen)\s+(?:\S+\s+){0,3}$/.test(text.slice(Math.max(0, match.index - 30), match.index))) return; /* „in 4 bis 6 Monaten“ zählt schon oben */ const factor = unitMonths(match[3].toLowerCase()); const low = timeNumber(match[1].toLowerCase()) * factor; const high = timeNumber(match[2].toLowerCase()) * factor; sort(Math.min(low, high), Math.max(low, high), match[0]); });
  each(TIME_MORE, (match) => { const months = timeNumber(match[1].toLowerCase()) * unitMonths(match[2].toLowerCase()); if (months >= limitMonths) add(beyond, quote(match[0])); }); // v485
  each(TIME_SOON, (match) => { add(within, quote(match[0]), true); });
  each(TIME_LATER, (match) => { add(later, quote(match[0])); });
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
      if (/^\s*(?:wird (?:das|es) |geht (?:das|es) |klappt (?:das|es) |schaffen wir (?:das|es) )?(?:nicht|nichts|nix|kein)/.test(text.slice(match.index + match[0].length, match.index + match[0].length + 34))) { add(later, quote(match[0])); return; }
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
    if (12 - now > limitMonths) each(TIME_NEXT_YEAR, (match) => { if (!anyDate.test(text.slice(match.index, match.index + 60)) && !/(?:anfang|beginn)\s+(?:des\s+)?$/.test(text.slice(Math.max(0, match.index - 12), match.index))) add(later, quote(match[0])); });
  }
  return { within: Array.from(new Set(within)), beyond: Array.from(new Set(beyond)), later: Array.from(new Set(later)), order: order.sort((a, b) => a.at - b.at) };
}
/** v496: die letzte Aussage zum Zeitrahmen – Fristen unter einem Monat („nächste Woche“, „sofort“) sind meist ein Termin und zählen hier nicht. */
export function lastTimeframeWord(order: TimeframeStatement[]): TimeframeStatement | null { for (let index = order.length - 1; index >= 0; index -= 1) if (!order[index].short) return order[index]; return null; }
/** Hat der Kunde sich korrigiert – kam vor der letzten (sicheren) Aussage innerhalb der Frist eine spätere? „Vielleicht bald“ zählt nicht. */
export const correctedEarlier = (order: TimeframeStatement[], last: TimeframeStatement) => !last.hedged && order.some((item) => item.at < last.at && item.kind !== "within");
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
const OFFER_DEPENDS = /kommt (?:ganz )?(?:drauf|darauf) an,? (?:wie|was|ob|welches)?[^.?!]{0,30}(?:angebot|preis|kosten)|kommt (?:ganz )?(?:auf|aufs) (?:das |den |die )?(?:angebot|preis|kosten)(?:\s+an)?|h(?:ä|ae)ngt (?:vom|von dem|von den|von der) (?:angebot|preis|kosten)(?:\s+ab)?|wenn (?:das |der |die )?(?:angebot|preis|kosten) (?:passt|stimmt|gut ist|stimmen|passen)|kommt (?:ganz )?(?:drauf|darauf) an,? (?:was|wie ?viel) (?:es|das|sie|die) (?:kostet|kosten)|je\s+nach(?:dem)?,?\s+(?:was\s+(?:es|das)\s+kostet|wie\s+teuer|(?:dem\s+|den\s+)?(?:angebot|preis|kosten)|(?:der\s+)?(?:förderung|foerderung|finanzierung))|h(?:ä|ae)ngt (?:von der|vom|von den|von dem) (?:förderung|foerderung|finanzierung|zuschuss|zuschüssen|zuschuessen)(?:\s+ab)?|(?:erst\s*mal|erstmal|zuerst)\s+(?:die\s+)?(?:angebote|preise)\s+(?:vergleichen|sehen|anschauen|ansehen|abwarten)/i; // v513 (Auswertung vom 14.12., Punkt 3)
/*
 * v573 (Auswertung vom 28.12., A4 – Go des Nutzers): „so schnell wie möglich“, „sobald es passt“, „sofort“, „zeitnah“ zur Umsetzung = Ja (alle Kampagnen).
 * Nicht, wenn es um einen Rückruf oder Termin geht („zeitnah einen Rückruf“, „wir melden uns so schnell wie möglich“), wenn der Kunde dabei unsicher ist
 * („weiß ich nicht“) oder etwas Späteres nennt. E1 (Entscheidung des Nutzers: „beim Zeitrahmen will ich nicht – kommt drauf an“): Ist der Kunde unsicher,
 * bleibt es, wie es ist – daran ändert diese Version nichts.
 */
const SOON_FIRM = /so\s+schnell\s+wie\s+m(?:ö|oe)glich|schnellstm(?:ö|oe)glich|m(?:ö|oe)glichst\s+(?:schnell|bald|zeitnah)|baldm(?:ö|oe)glichst|sobald\s+(?:wie\s+)?m(?:ö|oe)glich|sobald\s+(?:es|das)\s+(?:geht|passt|m(?:ö|oe)glich\s+ist)|\bzeitnah\b|(?:am\s+liebsten|lieber|gerne?|eigentlich|direkt|ab)\s+sofort\b|\bsofort\s+(?:umsetzen|loslegen|machen|anfangen|starten|beginnen|installieren|realisieren)\b/gi;
const SOON_BARE = /(?:^|\n|:)\s*(?:(?:also|ja|na\s+ja|äh|ähm)[,\s]+)?(?:sofort|zeitnah|so\s+schnell\s+wie\s+m(?:ö|oe)glich)\s*[.!]?\s*(?=\n|$)/gi;
const SOON_ABOUT_CALL = /^[^.?!\n]{0,40}\b(?:termin\w*|rückruf\w*|rueckruf\w*|anruf\w*|zurückruf\w*|zurueckruf\w*|melden|vorbei(?:kommen|schauen)|besuch\w*|zurückmelden|kontakt\w*)\b/i;
const SOON_PROMISE = /\b(?:melden|melde|rufen|rufe|kümmern|kümmere|schicken|schicke|kommen|komme|machen\s+wir|erledigen)\s+(?:uns\s+|mich\s+|ihnen\s+|sie\s+|das\s+)?(?:dann\s+|auch\s+)?$/i;
const TIMEFRAME_ASKED = /\b(?:wann|zeitraum|zeitrahmen|zeitpunkt|monat\w*|umsetz\w*|realisier\w*|install\w*|geplant|vorhaben|starten|anfangen|loslegen|projekt)\b[^.?!\n]{0,120}\?/i;
/** Sagt der Kunde „so schnell wie möglich“, „zeitnah“, „sofort“ zur Umsetzung? Gibt die Stelle im Wortlaut zurück, sonst null. */
export function soonQuote(transcript: string): string | null {
  const full = String(transcript ?? ""); const statements = statementsOf(full);
  const scan = new RegExp(SOON_FIRM.source, "gi"); let hit: RegExpExecArray | null;
  while ((hit = scan.exec(statements))) {
    const before = statements.slice(Math.max(0, hit.index - 40), hit.index); const after = statements.slice(hit.index + hit[0].length);
    if (SOON_ABOUT_CALL.test(after) || SOON_PROMISE.test(before)) continue; // ein Rückruf, Termin oder das Versprechen des Mitarbeiters – keine Frist zur Umsetzung
    if (UNSURE_CUSTOMER.test(statements.slice(Math.max(0, hit.index - 120), hit.index + hit[0].length + 120))) continue; // E1: unsicher – bleibt
    return hit[0].replace(/\s+/g, " ").trim();
  }
  // ein bloßes „Sofort.“ als Antwort – nur direkt nach einer Frage zum Zeitpunkt der Umsetzung
  const bare = new RegExp(SOON_BARE.source, "gi");
  while ((hit = bare.exec(full))) { const asked = full.slice(Math.max(0, hit.index - 220), hit.index); const question = asked.slice(asked.lastIndexOf("?") >= 0 ? Math.max(0, asked.lastIndexOf("?") - 140) : asked.length); if (TIMEFRAME_ASKED.test(question) && !/zurück|anruf|erreich|termin|melden/i.test(question)) return hit[0].replace(/^[\s\n:]+/, "").replace(/^(?:also|ja|na\s+ja|äh|ähm)[,\s]+/i, "").replace(/[.!\s]+$/, "").trim(); }
  return null;
}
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
    const limit = timeframeLimit(question.label); const facts = timeframeScan(transcript, limit, options.callDate); const months = limit === 1 ? "einem Monat" : `${limit} Monaten`; const last = lastTimeframeWord(facts.order); // v496: die letzte Aussage des Kunden (ab einem Monat – „nächste Woche“ ist meist der Termin)
    const view = current.note ? ` Einschätzung der KI: ${current.note.slice(0, 240)}` : "";
    const onlyWithin = facts.within.length > 0 && !facts.beyond.length && !facts.later.length;
    // v473: Was nennt die KI selbst? Nur wenn auch ihr Beleg nichts Späteres enthält, wird aus Nein/unklar ein Ja
    const cited = onlyWithin && current.answer !== "ja" ? citedTimeframe(current.note, limit, options.callDate) : null;
    const citedWithin = Boolean(cited && cited.within.length && !cited.beyond.length && !cited.later.length);
    const said = cited?.within.map((item) => facts.within.find((fact) => fact.toLowerCase().includes(item.toLowerCase()) || item.toLowerCase().includes(fact.toLowerCase()))).find(Boolean) ?? facts.within[0];
    const counted = `Der Kunde nennt „${said}“ – ${dayText ? `vom Tag des Gesprächs (${dayText}) aus gerechnet ` : ""}liegt das innerhalb von ${months}`;
    // v496 (Punkt 3): „nur Preise per Post oder E-Mail, keine Beratung“ – dann bleibt die Antwort der KI (nichts wird zu Ja); steht bald ein Beschluss oder Termin an
    // (z. B. Eigentümerversammlung im Januar) und der Kunde möchte vorher Angebote, ist das Ja
    const brushOff = brushOffQuote(transcript); const customerText = withoutAgent(transcript);
    const event = brushOff || current.answer === "ja" || facts.beyond.length || facts.later.length || !facts.within.length ? null : DECISION_EVENT.exec(customerText);
    const soon = current.answer === "ja" || facts.beyond.length || facts.later.length || brushOff ? null : soonQuote(transcript); // v573 (A4)
    if (event && (OFFERS_BEFORE.test(customerText) || wantsOffers(customerText))) out[question.key] = { answer: "ja", note: `Beim Kunden steht bald „${event[0].replace(/\s+/g, " ").trim()}“ an (${facts.within[0]}), und er möchte vorher Angebote – das zählt als Ja.${view}` };
    else if (soon) out[question.key] = { answer: "ja", note: `Der Kunde sagt „${soon}“ – zur Umsetzung zählt das als Ja (innerhalb von ${months}).${view}` };
    else if (current.answer === "nein" && onlyWithin && !brushOff) out[question.key] = citedWithin
      ? { answer: "ja", note: `${counted}. Die KI hatte Nein gesagt – nachgerechnet ist es Ja.${view}` }
      : { answer: "unklar", note: `Die KI meint Nein, der Kunde nennt aber „${facts.within[0]}“ – das liegt innerhalb von ${months}. Bitte reinhören.${view}` };
    else if (current.answer === "unklar" && citedWithin && !brushOff && !UNSURE_NOTE.test(current.note ?? "")) out[question.key] = { answer: "ja", note: `${counted}; ein genauer Termin ist nicht nötig.${view}` };
    // v496 (Punkt 3): nennt der Kunde einen späteren und danach einen früheren Zeitpunkt, zählt die letzte Aussage – statt eines K.-o. hört ein Mensch rein
    else if (current.answer === "nein" && last?.kind === "within" && correctedEarlier(facts.order, last) && !brushOff) out[question.key] = { answer: "unklar", note: `Die KI meint Nein, der Kunde sagt zuletzt aber „${last.said}“ – das liegt innerhalb von ${months}, und es zählt die letzte Aussage. Bitte reinhören.${view}` };
    else if (current.answer === "ja" && facts.beyond.length && (!facts.within.length || last?.kind === "beyond")) out[question.key] = { answer: "unklar", note: facts.within.length && last?.kind === "beyond" ? `Die KI meint Ja, der Kunde sagt zuletzt aber „${last.said}“ – das liegt nicht innerhalb von ${months}, und es zählt die letzte Aussage. Bitte reinhören.${view}` : `Die KI meint Ja, der Kunde nennt aber „${facts.beyond[0]}“ – das liegt nicht innerhalb von ${months}. Bitte reinhören.${view}` };
    // v484: „kommt auf das Angebot an“ ohne späteren Zeitpunkt = Ja (bis v483 blieb die KI oft bei „unklar“ – 35 von 384 Abweichungen am 10.12.)
    // v496 (Punkt 3): „kommt auf den Preis an“ ist auch bei einem Nein der KI ein Ja, wenn der Kunde Angebote möchte (und weder er noch der Beleg der KI später sagt)
    else if ((current.answer === "unklar" || current.answer === "nein") && !facts.beyond.length && !facts.later.length && !brushOff) {
      const depends = OFFER_DEPENDS.exec(customerText); const noted = current.answer === "nein" ? citedTimeframe(current.note, limit, options.callDate) : null;
      if (depends && !(noted && (noted.beyond.length || noted.later.length))) {
        const said = depends[0].replace(/\s+/g, " ").trim();
        if (current.answer === "unklar" || wantsOffers(customerText)) out[question.key] = { answer: "ja", note: `Der Kunde sagt „${said}“${current.answer === "nein" ? " und möchte Angebote" : ""} – ohne späteren Zeitpunkt zählt das als Ja.${view}` };
        else out[question.key] = { answer: "unklar", note: `Der Kunde sagt „${said}“ – ob er Angebote möchte, bitte reinhören.${view}` };
      }
    }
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
  if (has(/alarmanlage/) && !has(/interesse/)) return "Alarmanlage: Vorhaben"; // v526
  if (has(/treppenlift/) && !has(/interesse/)) return "Treppenlift: Bedarf"; // v526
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
    // v496: Widerspruch der KI (Punkt 6) bzw. der erste Teil des Gesprächs fehlt (Punkt 2) – das steht dann vorne
    if (!manual && /^Widerspruch:/.test(step)) return { head: "Widerspruch der KI", sub: failed.length ? questionIssue(failed[0], "nein") : "bitte reinhören" };
    if (!manual && /^Fortsetzung:/.test(step)) return { head: "Erster Teil fehlt", sub: "bitte reinhören" };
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
  // v496 (Punkt 7, Go des Nutzers vom 12.12.): einmal gefragt und freundlich weiter = unklar (ein Mensch hört rein); fragt er noch einmal oder beschwert sich = Nein
  // v573 (Auswertung vom 28.12., A5): erklärt der Mitarbeiter es und macht der Kunde danach weiter mit = Ja (bis v572: unklar)
  hint: "Fragt der Kunde, woher wir seine Daten, seine Nummer, seine Adresse oder seinen Namen haben – z. B. „Woher haben Sie meine Daten?“, „Woher kennen Sie mich?“, „Wie kommen Sie auf mich?“ – oder sagt er, er habe sich nirgends eingetragen: Erklärt der Mitarbeiter, woher die Daten kommen (z. B. wo der Kunde sich für ein Angebot interessiert hat), und macht der Kunde danach weiter mit (beantwortet Fragen, stimmt einem Termin oder Anruf zu), ist die Antwort Ja. Fragt er nur einmal, ohne dass es erklärt wird, und macht freundlich weiter, antworte unklar. Nein, wenn er noch einmal fragt (z. B. am Ende), sich beschwert, ablehnt oder nach der Erklärung nicht mehr will. „Das steht so im System“ ist keine Erklärung. Fragt er gar nicht danach, ist die Antwort Ja.",
};
/**
 * v454 – Wunsch 08.12.: „Bei Aroundhome darf der Agent einmal nachhaken, wenn er fragt, woher die Daten sind – bei Wattfox nicht.“ Dieselbe Frage (gleicher
 * Schlüssel, gleiche Regel, gleicher Text), nur der Hinweis für die KI ist anders: Es zählt, was der Kunde nach dem einen Nachhaken sagt.
 * Welche Kampagne das darf: dataOriginFollowUpOf (shared/call-qa-presets.ts).
 */
export const DATA_ORIGIN_FOLLOW_UP_QUESTION: QualificationQuestion = {
  ...DATA_ORIGIN_QUESTION,
  // v484 (Wunsch vom 10.12.: „bei Aroundhome können wir etwas lockerer sein“): Ja auch, wenn der Kunde nach der Erklärung einfach mit Interesse weitermacht
  hint: "Fragt der Kunde, woher wir seine Daten, seine Nummer oder seine Adresse haben (z. B. „Woher haben Sie meine Daten?“), oder sagt er, er wisse es nicht, darf der Mitarbeiter in dieser Kampagne nachhaken – z. B. erklären, wo der Kunde sich für ein Angebot interessiert hat („Das steht so im System“ ist keine Erklärung). Ja, wenn der Kunde danach Bescheid weiß oder einverstanden ist („Ach ja, stimmt“) – oder einfach mit Interesse weitermacht (Fragen beantwortet, einem Termin oder Anruf zustimmt); er muss nicht ausdrücklich sagen, dass er sich erinnert. Nein, wenn er danach ablehnt, abstreitet, sich beschwert oder gelöscht werden will. Fragt der Kunde gar nicht danach, ist die Antwort Ja.",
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
  hint: "Nur bei Photovoltaik. Nein, wenn der Kunde sagt, dass sein Dach mit Reet oder Stroh gedeckt ist („Reetdach“, „Strohdach“, „reetgedeckt“) – darauf kommt keine Photovoltaik. Schiefer, Ziegel, Blech, Bitumen oder Eternit sind kein Reet (Ja). Sonst Ja – auch wenn über das Dach nicht gesprochen wurde. Geht es um eine Wärmepumpe und nicht um Photovoltaik, gilt „Entfällt“ – der Firmenname „Photovoltaik Angebotsvergleich“ allein zählt nicht.",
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
 * v573 (A5): Wird nach der Frage des Kunden erklärt, woher die Daten kommen? Die Abschrift kennzeichnet die Sprecher oft nicht – darum zählt der Text
 * nach der Frage (bis 600 Zeichen): „informiert“, „interessiert“, „eine Anfrage gestellt“, „eingetragen“, „im Internet“, „Vergleichsportal“, „Formular“ …
 */
const ORIGIN_EXPLAINED = /\b(?:informiert|interessiert|angefragt|eingetragen|registriert|angemeldet|hinterlassen|angegeben|teilgenommen|formular\w*|internet\w*|online|webseite|website|homepage|portal\w*|vergleichs\w*|umfrage|anzeige|werbung|facebook|instagram|google)\b|\banfrage\s+(?:[\wäöüß-]+\s+){0,4}?(?:gestellt|abgeschickt|gemacht|ausgefüllt|abgegeben)\b/i; // nicht „Wir tragen Ihre Anfrage ein“ (der Schlusssatz)
export function originExplainedAfter(transcript: string, quote: string): boolean {
  const raw = String(transcript ?? ""); const words = quote.split(/\s+/).filter(Boolean).slice(0, 5).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const hit = words.length ? new RegExp(words.join("\\s+"), "i").exec(raw) : null; if (!hit) return false;
  const from = hit.index + hit[0].length; return ORIGIN_EXPLAINED.test(raw.slice(from, from + 600));
}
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
    // v496 (Punkt 7): „Das steht so im System“ ist keine Erklärung – dann hört ein Mensch rein
    const excuse = systemExcuse(transcript); if (judged?.answer === "ja" && excuse) return { ...answers, [DATA_ORIGIN_KEY]: { answer: "unklar", note: `${asked} Erklärt wird es mit „${excuse.slice(0, 80)}“ – das ist keine Erklärung. Bitte reinhören.` } };
    if (judged?.answer === "ja") return { ...answers, [DATA_ORIGIN_KEY]: { answer: "ja", note: `${asked} Nach einem Nachhaken geklärt${judged.note ? `: ${judged.note.slice(0, 240)}` : "."}` } };
    if (judged?.answer === "nein") return { ...answers, [DATA_ORIGIN_KEY]: { answer: "nein", note: `${asked} Auch nach dem Nachhaken nicht geklärt${judged.note ? `: ${judged.note.slice(0, 240)}` : "."}` } };
    return { ...answers, [DATA_ORIGIN_KEY]: { answer: "unklar", note: `${asked} Ob das eine Nachhaken gereicht hat, bitte reinhören.` } };
  }
  // v496 (Punkt 7 der Auswertung vom 11.12., Go vom 12.12.): ohne Nachhaken (z. B. Wattfox) nicht mehr sofort K.-o. – fragt der Kunde nur EINMAL und macht freundlich
  // weiter, hört ein Mensch rein („unklar“). Fragt er noch einmal (z. B. am Ende), beschwert sich oder lehnt er danach ab, bleibt es Nein.
  if (quote) {
    const asks = dataOriginAsks(transcript); const said = `„${quote.slice(0, 160)}“`; const judged = answers[DATA_ORIGIN_KEY];
    if (asks.length > 1) return { ...answers, [DATA_ORIGIN_KEY]: { answer: "nein", note: `Der Kunde fragt mehr als einmal, woher wir seine Daten haben: „${asks[0].quote.slice(0, 120)}“ und später „${asks[asks.length - 1].quote.slice(0, 120)}“.` } };
    const after = withoutAgent(transcript).slice(asks[0]?.end ?? 0); const complaint = ORIGIN_COMPLAINT.exec(after)?.[0] ?? contactRefusal(after)?.quote ?? null;
    if (complaint) return { ...answers, [DATA_ORIGIN_KEY]: { answer: "nein", note: `Der Kunde fragt, woher wir seine Daten haben (${said}), und danach: „${complaint.replace(/\s+/g, " ").trim().slice(0, 120)}“.` } };
    if (judged?.answer === "nein" && AI_ORIGIN_SEVERE.test(judged.note ?? "")) return { ...answers, [DATA_ORIGIN_KEY]: { answer: "nein", note: `Der Kunde fragt, woher wir seine Daten haben: ${said}. Einschätzung der KI: ${String(judged.note).slice(0, 200)}` } };
    const goesOn = after.replace(/\b(?:kunde|kundin|interessent(?:in)?)\s*:/gi, " ").trim().split(/\s+/).filter(Boolean).length >= 3;
    // v573 (A5): Laut KI wurde es erklärt und der Kunde macht danach weiter mit – das ist Ja (nicht mit „steht so im System“). Nach der Frage muss eine Erklärung
    // zu erkennen sein (z. B. „Sie hatten sich im Internet informiert“) – sonst bleibt es wie bisher „bitte reinhören“, auch wenn die KI Ja meint.
    if (judged?.answer === "ja" && goesOn && !systemExcuse(transcript) && originExplainedAfter(transcript, quote)) return { ...answers, [DATA_ORIGIN_KEY]: { answer: "ja", note: `Der Kunde fragt einmal, woher wir seine Daten haben (${said}); es wird erklärt, und er macht danach weiter mit – das zählt als Ja.${judged.note ? ` Einschätzung der KI: ${judged.note.slice(0, 200)}` : ""}` } };
    return { ...answers, [DATA_ORIGIN_KEY]: { answer: "unklar", note: goesOn ? `Der Kunde fragt einmal, woher wir seine Daten haben (${said}), und macht danach weiter – bitte reinhören.` : `Der Kunde fragt einmal, woher wir seine Daten haben (${said}) – bitte reinhören.` } };
  }
  const current = answers[DATA_ORIGIN_KEY]; const hinted = DATA_ORIGIN_SOFT.test(withoutAgent(transcript)) || Boolean(systemExcuse(transcript)); // v496: „steht so im System“ deutet auf die Frage hin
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
/** v513: Der Beleg der KI sagt, dass der Kunde es sich anders überlegt hat („nach dem Nachhaken doch einverstanden“). */
const MIND_CHANGED = /\b(?:dann\s+doch|doch\s+noch|doch\s+einverstanden|später|zuletzt|am\s+ende|schließlich|letztlich|überzeug\w*|zugestimmt|letzte\s+(?:aussage|antwort))\b|nach\s+(?:dem|einem|kurzem|erneutem)?\s*nachhak\w*|nach\s+der\s+argumentation|lässt\s+sich\s+(?:[\wäöüß]+\s+){0,2}?ein\b|willigt\s+(?:[\wäöüß]+\s+){0,3}?ein\b|stimmt\s+(?:[\wäöüß]+\s+){0,4}?zu\b/i;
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
  // v513 (Auswertung vom 14.12., Punkt 9): Es zählt die letzte Aussage – lehnt der Kunde Anrufe erst ab und ist nach dem Nachhaken doch einverstanden, und die KI
  // schreibt genau das in ihren Beleg, bleibt ihr Ja. Eine verlangte Löschung bleibt Nein (oben).
  if (found && current?.answer === "ja" && MIND_CHANGED.test(current.note ?? "")) return { ...answers, [CONTACT_KEY]: { answer: "ja", note: `Der Kunde hat Anrufe zuerst abgelehnt („${found.quote.slice(0, 120)}“), war danach aber einverstanden – es zählt die letzte Aussage.${view}` } };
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
  // v496 (Punkt 8: „Schiefer ist kein Reet“): nennt das Gespräch eine andere Dachdeckung (Schiefer, Ziegel, Blech …) und kein Reet, gilt Ja – auch wenn die KI Nein meint
  if (!THATCH_WORD.test(String(transcript ?? ""))) { const roof = current.answer === "ja" ? null : OTHER_ROOF.exec(String(transcript ?? "")); return current.answer === "ja" ? answers : { ...answers, [THATCH_KEY]: roof ? { answer: "ja", note: `Im Gespräch geht es um ein Dach mit „${roof[0]}“ – das ist kein Reet.${current.answer === "nein" && current.note ? ` Einschätzung der KI: ${current.note.slice(0, 160)}` : ""}` } : current.answer === "nein" ? { answer: "unklar", note: `Die KI meint Nein${current.note ? ` („${current.note.slice(0, 140)}“)` : ""}, im Gesprächstext ist von Reet oder Stroh aber keine Rede – bitte reinhören.` } : { answer: "ja", note: "Im Gespräch ist von einem Reetdach keine Rede." } }; }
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

/* ═════════ v496 – KI-Gespräche nach der Auswertung der KI-Abweichungen vom 11.12. (Go des Nutzers am 12.12.: alle 13 Vorschläge) ═════════
 * Am 11.12. waren Mensch und KI bei 21 Gesprächen nicht einig, alle bei Wattfox – 17-mal war die KI zu streng, 4-mal zu locker.
 * Die Regeln hier gelten für jede neue Bewertung (auch beim „Neu bewerten“). Was schon bewertet ist, bleibt, wie es ist – nichts wirkt rückwirkend.
 */

/* ───────── Punkt 1: Wattfox-Schlusssatz nach Klang und Sinn ─────────
 * Die Abschrift verzerrt den Namen („Photovoltaik-Angebote gleich …“). Wie beim Aroundhome-Satz in v484 zählt der Sinn: „… meldet sich …“ und
 * „bis zu drei Angebote / Fachpartner“ – egal, an welcher Stelle im Gespräch und wie der Name in der Abschrift steht.
 */
const HANDOVER_ANNOUNCE = /(?:meldet|melden)\s+sich|wird\s+sich\s+(?:[\wäöüß-]+[\s,]+){0,6}?melden|werden\s+sich\s+(?:[\wäöüß-]+[\s,]+){0,6}?melden|(?:ruft|rufen)\s+sie\s+(?:[\wäöüß-]+\s+){0,3}?an\b|(?:kommt|kommen)\s+(?:[\wäöüß-]+\s+){0,2}?auf\s+sie\s+zu|kontaktier\w*\s+sie|setz(?:t|en)\s+sich\s+(?:[\wäöüß-]+\s+){0,3}?in\s+verbindung/i;
// v528: bis zu vier Wörter dazwischen („bis zu drei kostenlose und unverbindliche Angebote“) – bis Version 527 zwei
const HANDOVER_OFFERS = /(?:bis\s+zu|maximal|höchstens)\s+(?:3|drei)\s+(?:[\wäöüß-]+\s+){0,4}?(?:angebot\w*|fachpartner\w*|fachbetrieb\w*|fachfirm\w*|partner\w*|firmen|anbieter\w*|installateur\w*|betrieb\w*)|(?:3|drei)[\s-]*fach[\s-]*(?:fahrt\w*|betrieb\w*|firm\w*|partner\w*)/i;
/** Steht sinngemäß im Gespräch, dass sich jemand meldet und der Kunde bis zu drei Angebote bekommt? Gibt die Stelle zurück, sonst null. */
export function handoverBySense(transcript: string): string | null {
  const text = String(transcript ?? ""); const offers = new RegExp(HANDOVER_OFFERS.source, "gi"); let match: RegExpExecArray | null;
  while ((match = offers.exec(text))) {
    const from = Math.max(0, match.index - 320); const around = text.slice(from, match.index + match[0].length + 320);
    const announce = HANDOVER_ANNOUNCE.exec(around); if (!announce || aroundhomeMentions(around).length) continue; // Aroundhome ist eine andere Firma – deren Satz zählt hier nicht
    const said = from + announce.index; const start = Math.min(said, match.index); const end = Math.max(said + announce[0].length, match.index + match[0].length);
    return text.slice(start, end).replace(/\s+/g, " ").trim().slice(0, 160);
  }
  return null;
}
/** Fragen nach der Übergabe am Ende („Photovoltaik Angebotsvergleich meldet sich“ bzw. „bis zu 3 Angebote“) – nicht der Aroundhome-Satz. */
export const isHandoverQuestion = (question: Pick<QualificationQuestion, "label">) => { const label = String(question.label ?? "").toLowerCase(); return !AROUNDHOME_WORD.test(label) && (/angebotsvergleich|übergabe|uebergabe/.test(label) || OFFERS_LABEL.test(label)); };
/** Sagt die KI bei der Übergabe Nein oder unklar, im Gespräch steht sie aber sinngemäß, gilt Ja. Antworten von Hand laufen nicht hier durch. */
export function applyHandoverSense(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const said = handoverBySense(transcript); if (!said) return answers; const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isHandoverQuestion(question) || !current || current.answer === "ja" || /^Entfällt/i.test(current.note ?? "")) continue;
    out[question.key] = { answer: "ja", note: `Sinngemäß gesagt: „${said}“ – dass sich jemand meldet und der Kunde bis zu drei Angebote bekommt, reicht; der Name darf in der Abschrift verzerrt sein.${current.note ? ` Einschätzung der KI: ${current.note.slice(0, 200)}` : ""}` };
  }
  return out;
}

/* ───────── Punkt 4: Eigentümer – „Ich bin Eigentümer“ ist Ja; wer die Entscheidung abschiebt, bleibt Nein ───────── */
const OWNER_SAYS = /\bich\s+bin\s+(?:auch\s+|ja\s+|selbst\s+|doch\s+|hier\s+)?(?:der\s+|die\s+|ein\s+|eine\s+)?(?:allein(?:ige)?[rn]?\s+)?(?:haus)?(?:eigentümer|eigentuemer|besitzer)(?:in)?\b|\b(?:das|dieses|unser)\s+haus\s+gehört\s+(?:mir|uns)\b(?!\s+nicht)/i;
const DEFERS = /\b(?:das|darüber|sowas|so\s+was)\s+entscheide[tn]?\s+(?:allein\s+|nur\s+|ganz\s+)?(?:mein|meine|unser|unsere)\s+[a-zäöüß]+\b(?!\s+(?:und|mit)\s+(?:ich|mir))|\bmüssen\s+sie\s+(?:mit\s+)?(?:meinem|meiner|meinen|unserem|unserer)\s+[a-zäöüß]+\s+(?:sprechen|reden|klären|besprechen)|\bda\s+(?:habe|hab)\s+ich\s+nichts\s+zu\s+(?:sagen|entscheiden|melden)|\bich\s+(?:entscheide|bestimme)\s+(?:das\s+|hier\s+)?nicht\b/i;
/** Sagt der Kunde ausdrücklich, dass er Eigentümer ist („Ich bin Eigentümer“, „Das Haus gehört mir“)? Nur Aussagen, keine Fragen. */
export function ownerQuote(transcript: string): string | null { const hit = OWNER_SAYS.exec(withoutAgent(transcript).replace(/[^.?!\n]*\?/g, " ")); return hit ? hit[0].replace(/\s+/g, " ").trim() : null; }
/** Schiebt der Kunde die Entscheidung ab („Das entscheidet mein Sohn“, „Da müssen Sie mit meinem Mann sprechen“)? */
export function deferralQuote(transcript: string): string | null { const hit = DEFERS.exec(withoutAgent(transcript)); return hit ? hit[0].replace(/\s+/g, " ").trim() : null; }
const isOwnerQuestion = (question: Pick<QualificationQuestion, "label">) => /eigentümer|eigentuemer/i.test(question.label);
/**
 * v513 (Auswertung der KI-Abweichungen vom 14.12., Punkt 4 – 26 Gespräche): Eigentümer ist auch Ja, wenn
 *  - der Ehepartner, ein Kind, ein Elternteil oder Geschwister die Angebote für den Eigentümer einholt („mein Mann kümmert sich darum“, „ich hole die Angebote für meine Mutter ein“),
 *  - das Haus gerade gekauft oder übertragen wird (Notartermin, Schlüsselübergabe),
 *  - es aus dem Gespräch klar ist („unser Haus“, „unser Dach“, „wir haben gebaut“) – das allein macht nur aus „unklar“ ein Ja, nie aus einem Nein.
 * Mieter und ein Kunde, der die Entscheidung abschiebt, bleiben Nein.
 */
const OWNER_FAMILY = /\b(?:mein|meine|unser|unsere)\s+(?:mann|frau|ehemann|ehefrau|gatte|gattin|sohn|tochter|vater|mutter|papa|mama|eltern|bruder|schwester|partner\w*|lebensgefährt\w*)\s+(?:kümmert\s+sich|macht\s+das|holt\s+(?:sich\s+)?(?:die\s+)?angebote|ist\s+(?:auch\s+)?(?:dabei|einverstanden)|entscheidet\s+mit)\b|\b(?:ich\s+)?(?:hole|frage)\s+(?:mir\s+)?(?:die\s+)?angebote\s+für\s+(?:meine[nmrs]?|unsere[nmrs]?)\s+[a-zäöüß]+(?:\s+ein)?\b/i;
const OWNER_BUYING = /\bnotar(?:termin)?\b|\bschlüsselübergabe\b|\b(?:das\s+)?(?:haus|immobilie|eigenheim)\s+(?:wird|ist)\s+(?:gerade\s+|bald\s+|jetzt\s+|uns\s+|mir\s+)?(?:übertragen|überschrieben|gekauft|übergeben)\b|\b(?:wir|ich)\s+(?:kaufen|kaufe|übernehmen|übernehme)\s+(?:gerade\s+)?(?:das|ein|unser)\s+(?:haus|eigenheim)\b|\b(?:wir|ich)\s+(?:haben|habe)\s+(?:gerade\s+|eben\s+|jetzt\s+)?(?:das|ein)\s+haus\s+gekauft\b/i;
const OWNER_CONTEXT = /\b(?:unser(?:em|en)?|mein(?:em|en)?)\s+(?:eigene[mn]?\s+)?(?:haus|dach|einfamilienhaus|eigenheim|zweifamilienhaus|doppelhaushälfte|reihenhaus)\b|\bwir\s+haben\s+(?:das\s+haus\s+|hier\s+)?(?:gebaut|gekauft|geerbt)\b/i;
const TENANT = /\bmiet(?:e|er|erin|wohnung|vertrag)\b|\bzur\s+miete\b|\bvermieter\w*|\bgehört\s+(?:mir|uns)\s+nicht\b/i;
const statementsOf = (transcript: string) => withoutAgent(transcript).replace(/[^.?!\n]*\?/g, " "); // nur Aussagen des Kunden, keine Fragen
/*
 * v573 (Auswertung vom 28.12., E2 – Entscheidung des Nutzers: „passt alles“): Gehört das Haus dem Ehepartner, den Eltern oder Kindern und entscheidet der
 * Kunde mit (z. B. „ich darf die Angebote einholen“, „wir entscheiden das zusammen“), zählt das als Ja – so steht es auch im Filter von Wärmekraft.
 * Mieter oder Fremde bleiben Nein; wer die Entscheidung abschiebt („Das entscheidet mein Sohn“), auch.
 */
const RELATIVE = "(?:mann|frau|ehemann|ehefrau|gatten?|gattin|sohn|tochter|vater|mutter|papa|mama|eltern|schwiegereltern|schwiegermutter|schwiegervater|bruder|schwester|geschwister(?:n)?|partner(?:in)?|lebensgefährt(?:e|en|in)|freund(?:in)?|kinder(?:n)?|oma|opa|großeltern|grosseltern)";
const RELATIVE_OWNS = new RegExp(`\\b(?:das\\s+haus|es|die\\s+immobilie|das\\s+gebäude|das\\s+grundstück)\\s+gehört\\s+(?:noch\\s+|eigentlich\\s+|offiziell\\s+)?(?:meine[mnr]?|unsere[mnr]?)\\s+${RELATIVE}\\b|\\b(?:meine[mnr]?|unsere[mnr]?)\\s+${RELATIVE}\\s+(?:ist|sind)\\s+(?:der\\s+|die\\s+)?(?:eigentlich\\s+)?(?:eigentümer|eigentuemer|besitzer)\\w*|\\b(?:eigentümer|eigentuemer|besitzer)\\w*\\s+(?:ist|sind)\\s+(?:meine[mnr]?|unsere[mnr]?)\\s+${RELATIVE}\\b`, "i");
const CO_DECIDES = /\b(?:wir|ich)\s+entscheide[nt]?\s+(?:das\s+)?(?:zusammen|gemeinsam|mit)\b|\bentscheiden\s+(?:das\s+)?(?:zusammen|gemeinsam)\b|\bich\s+(?:entscheide|bestimme|rede)\s+(?:da\s+|das\s+)?mit\b|\b(?:ich\s+)?(?:darf|soll|kann|möchte|will)\s+(?:für\s+(?:sie|ihn|die|uns)\s+)?(?:die\s+)?angebote\s+(?:einholen|holen|anfragen)\b|\bich\s+(?:kümmere|kuemmere)\s+mich\s+(?:darum|drum|um\s+(?:das|die|alles))\b|\bich\s+(?:hole|frage)\s+(?:die\s+)?angebote\s+(?:für\s+\w+\s+)?(?:ein|an)\b/i;
/** Gehört das Haus Angehörigen und entscheidet der Kunde mit? Gibt beide Stellen zurück, sonst null. */
export function relativeOwnerQuote(transcript: string): string | null {
  const customer = statementsOf(transcript); if (TENANT.test(customer)) return null;
  const owns = RELATIVE_OWNS.exec(customer); const decides = owns ? CO_DECIDES.exec(customer) : null; if (!owns || !decides) return null;
  return `${owns[0].replace(/\s+/g, " ").trim()}“ und „${decides[0].replace(/\s+/g, " ").trim()}`;
}
/** Sagt die KI Nein oder unklar, der Kunde sagt aber ausdrücklich „Ich bin Eigentümer“ (und schiebt die Entscheidung nicht ab), gilt Ja. Mieter bleiben Nein. */
export function applyOwnerRule(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  if (deferralQuote(transcript)) return answers;
  const said = ownerQuote(transcript); const customer = statementsOf(transcript); const tenant = TENANT.test(customer);
  const family = tenant ? null : OWNER_FAMILY.exec(customer) ?? OWNER_BUYING.exec(customer); const context = tenant ? null : OWNER_CONTEXT.exec(customer);
  const relative = tenant ? null : relativeOwnerQuote(transcript); // v573 (E2)
  if (!said && !family && !context && !relative) return answers;
  const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isOwnerQuestion(question) || !current || current.answer === "ja" || /^Entfällt/i.test(current.note ?? "") || /mieter|vermiet|zur miete/i.test(current.note ?? "")) continue;
    const view = current.note ? ` Einschätzung der KI: ${current.note.slice(0, 200)}` : "";
    if (said) out[question.key] = { answer: "ja", note: `Der Kunde sagt ausdrücklich „${said}“ – das zählt als Ja.${view}` };
    else if (family) out[question.key] = { answer: "ja", note: `Der Kunde sagt „${family[0].replace(/\s+/g, " ").trim()}“ – holt die Familie die Angebote für den Eigentümer ein oder wird das Haus gerade gekauft, zählt das als Ja.${view}` };
    else if (relative) out[question.key] = { answer: "ja", note: `Der Kunde sagt „${relative}“ – das Haus gehört Angehörigen, und er entscheidet mit. Das zählt als Ja.${view}` };
    else if (context && current.answer === "unklar") out[question.key] = { answer: "ja", note: `Der Kunde sagt „${context[0].replace(/\s+/g, " ").trim()}“ – aus dem Gespräch ist klar, dass es sein Haus ist. Das zählt als Ja.${view}` };
  }
  return out;
}

/* ───────── v513 (Auswertung vom 14.12., Punkt 5): die Frage nach der Wärmepumpe ─────────
 * Die KI hatte 31 Photovoltaik-Gespräche zurückgewiesen, weil sie die Frage nach der Wärmepumpe nicht fand – 10-mal stand in der Notiz „Wärmepumpe wurde erfragt“.
 * Seit v513 ist die Frage bei Aroundhome nur noch ein Hinweis für die Schulung (Entscheidung C des Nutzers). Die Erkennung: auch „Wärme Pumpe“, „WP“, „neue Heizung“,
 * „Wie heizen Sie?“. Steht eine Frage dazu im Gesprächstext, gilt Ja; fällt das Wort nur so, wird aus einem Nein „unklar“.
 */
const HEAT_PUMP_ASKED = /nach\s+(?:einer\s+)?w(?:ä|ae)rme[\s-]?pumpe\s+gefragt/i;
const HEAT_PUMP_WORD = /w(?:ä|ae)rme[\s-]?pump\w*|\bwp\b|\bheizungs?tausch\w*|\bneue[nrs]?\s+heizung\w*|\bwie\s+heizen\s+sie\b|\bheizen\s+sie\s+(?:aktuell|derzeit|momentan|noch|mit)\b/i;
const HEAT_PUMP_QUESTION = /[^.?!\n]{0,120}(?:w(?:ä|ae)rme[\s-]?pump\w*|\bwp\b|heizung\w*|\bheizen\b)[^.?!\n]{0,80}\?/i;
export const isHeatPumpAskedQuestion = (question: Pick<QualificationQuestion, "label">) => HEAT_PUMP_ASKED.test(question.label);
export function applyHeatPumpAskedRule(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const text = String(transcript ?? ""); if (!HEAT_PUMP_WORD.test(text)) return answers;
  const asked = HEAT_PUMP_QUESTION.exec(text); const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isHeatPumpAskedQuestion(question) || !current || current.answer === "ja" || /^Entfällt/i.test(current.note ?? "")) continue;
    const view = current.note ? ` Einschätzung der KI: ${current.note.slice(0, 200)}` : "";
    if (asked) out[question.key] = { answer: "ja", note: `Im Gespräch fällt die Frage „${asked[0].replace(/\s+/g, " ").trim().slice(0, 160)}“ – das zählt als Frage nach der Wärmepumpe.${view}` };
    else if (current.answer === "nein") out[question.key] = { answer: "unklar", note: `Im Gespräch ist von einer Wärmepumpe oder einer neuen Heizung die Rede – ob danach gefragt wurde, bitte reinhören.${view}` };
  }
  return out;
}

/* ───────── Punkt 5: Interesse strenger (gegen „KI zu locker“) ─────────
 * „Schicken Sie mir was zu“, „nur Preise, keine Beratung“ – das ist kein sicheres Interesse: Meint die KI Ja, hört ein Mensch rein („unklar“, nicht Nein).
 */
const BRUSH_OFF: RegExp[] = [
  /\bschicken\s+sie\s+(?:mir\s+|uns\s+)?(?:doch\s+|einfach\s+|mal\s+|bitte\s+|erstmal\s+|erst\s+mal\s+|lieber\s+)*(?:was|etwas|irgendwas|infos?|informationen|unterlagen|material|prospekte?|broschüren?|flyer|infomaterial|info-material)\b(?:\s+[\wäöüß-]+){0,3}?\s+(?:zu|per\s+(?:post|e-?mail|mail)|rüber|raus)\b/i,
  /\b(?:ich\s+)?(?:will|möchte|wollte|hätte\s+gerne?|brauche)\s+(?:(?:erst\s*mal|erstmal|bloß|nur|eigentlich)\s+)+(?:mal\s+)?(?:die\s+|ein\s+paar\s+|einen\s+|ne\s+)?(?:preise?|preisvorstellung|kosten|zahlen)\b/i,
  /\bnur\s+(?:die\s+|ein\s+paar\s+)?(?:preise|kosten|preisinfos?)\b/i,
  /\b(?:keine?n?|ohne)\s+(?:beratung|berater(?:in)?|vertreter(?:in)?|hausbesuch(?:e)?)\b/i,
];
/** Will der Kunde nur Unterlagen oder Preise, keine Beratung? Gibt die Stelle zurück (nur was der Kunde sagt, keine Fragen), sonst null. */
export function brushOffQuote(transcript: string): string | null {
  const text = withoutAgent(transcript).replace(/[^.?!\n]*\?/g, " ");
  for (const pattern of BRUSH_OFF) { const hit = pattern.exec(text); if (hit) return hit[0].replace(/\s+/g, " ").trim(); }
  return null;
}
const WANTS_OFFERS = /\b(?:gerne?|ja|okay|ok|klar|gut|bitte|machen\s+sie|schicken\s+sie|können\s+sie|würde\s+ich|hätte\s+ich|möchte\s+ich|will\s+ich|hätten\s+wir|möchten\s+wir|wollen\s+wir)\b[^.?!]{0,50}\bangebot|\bangebot\w*[^.?!]{0,40}\b(?:gerne?|einholen|bekommen|haben|anschauen|ansehen|vergleichen|zuschicken|schicken)\b/i;
/** Möchte der Kunde Angebote haben (nur was der Kunde sagt)? */
export const wantsOffers = (customerText: string) => WANTS_OFFERS.test(String(customerText ?? ""));
const isInterestQuestion = (question: Pick<QualificationQuestion, "label">) => /interesse/i.test(question.label) && !/gefragt/i.test(question.label);
/*
 * v573 (Auswertung vom 28.12., A6 – vor allem Wärmekraft): Zögert der Kunde nur am Anfang („im Moment eigentlich nicht“), beantwortet dann aber die Fragen
 * und will die Angebote, ist das Interesse – Ja. Will er nur Unterlagen oder etwas Schriftliches, bleibt es (siehe oben: kein sicheres Interesse).
 * Aus „unklar“ wird Ja; aus einem Nein nur, wenn die KI selbst notiert, dass der Kunde anfangs gezögert hat.
 */
const INTEREST_HESITATION_NOTE = /anfangs|anfänglich|zunächst|zuerst|am\s+anfang|zu\s+beginn|erst\s+(?:kein|nicht|zögerlich|skeptisch|zurückhaltend)|zögert|zögerlich|zurückhaltend|skeptisch/i;
const LATE_REFUSAL = /kein(?:\s+echtes|\s+wirkliches)?\s+interesse|nicht\s+interessiert|nein,?\s+danke|lassen\s+sie\s+(?:mich|es|das)\b|brauche\s+ich\s+nicht|will\s+ich\s+nicht|möchte\s+ich\s+nicht|kein(?:e|en)?\s+angebot/i;
/** Möchte der Kunde in der zweiten Hälfte des Gesprächs die Angebote – und lehnt danach nichts mehr ab? Gibt die Stelle zurück, sonst null. */
export function laterWantsOffers(transcript: string): string | null {
  const customer = statementsOf(transcript); if (contactRefusal(transcript)) return null;
  const half = customer.slice(Math.floor(customer.length / 2)); const offers = WANTS_OFFERS.exec(half);
  if (!offers || LATE_REFUSAL.test(half.slice(offers.index + offers[0].length))) return null;
  const stop = half.slice(offers.index).search(/[.?!\n]/); return half.slice(offers.index, offers.index + (stop > 0 && stop < 120 ? stop : Math.min(120, offers[0].length))).replace(/\s+/g, " ").trim(); // bis zum Satzende
}
export function applyInterestRule(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const said = brushOffQuote(transcript);
  if (!said) {
    const wants = laterWantsOffers(transcript); if (!wants) return answers; const out = { ...answers };
    for (const question of questions) {
      const current = out[question.key];
      if (!isInterestQuestion(question) || !current || current.answer === "ja" || /^Entfällt/i.test(current.note ?? "")) continue;
      if (current.answer === "nein" && !INTEREST_HESITATION_NOTE.test(current.note ?? "")) continue; // ein klares Nein bleibt
      out[question.key] = { answer: "ja", note: `Der Kunde zögert vielleicht am Anfang, sagt später aber „${wants}“ – er beantwortet die Fragen und will die Angebote. Das zählt als Interesse.${current.note ? ` Einschätzung der KI: ${current.note.slice(0, 200)}` : ""}` };
    }
    return out;
  }
  const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isInterestQuestion(question) || current?.answer !== "ja" || /^Entfällt/i.test(current.note ?? "")) continue;
    out[question.key] = { answer: "unklar", note: `Der Kunde sagt „${said}“ – nur Unterlagen oder Preise, keine Beratung: das ist kein sicheres Interesse. Bitte reinhören.${current.note ? ` Einschätzung der KI: ${current.note.slice(0, 200)}` : ""}` };
  }
  return out;
}

/* ───────── Punkt 3: bald ein Beschluss oder Termin, vorher Angebote (applyTimeframeRule) ───────── */
const DECISION_EVENT = /(?:eigentümer|eigentuemer|weg|hausverwaltungs?|mieter)?[\s-]?versammlung|\bbeschluss\w*|\babstimmung\w*|(?:bank|finanzierungs?|architekten|energieberater)[\s-]?(?:termin|gespräch)|\btermin\s+(?:mit|bei)\s+(?:der|dem|meiner|meinem|unserer|unserem)\s+(?:bank|architekt\w*|energieberater\w*|hausverwaltung)/i;
const OFFERS_BEFORE = /(?:vorher|davor|bis\s+dahin|vor\s+(?:der|dem)\s+(?:versammlung|termin|sitzung|beschluss|abstimmung))[^.?!]{0,60}angebot|angebot\w*[^.?!]{0,60}(?:vorher|davor|bis\s+dahin|vor\s+(?:der|dem)\s+(?:versammlung|termin|sitzung|beschluss|abstimmung))/i;

/* ───────── Punkt 7: „Woher haben Sie meine Daten?“ – wie oft gefragt, Beschwerde danach, „steht so im System“ ───────── */
/** Alle Stellen, an denen der Kunde fragt, woher wir seine Daten haben – eine zweite zählt nur in einem späteren Redebeitrag des Kunden (ohne Sprecher-Angaben: deutlich später), nicht im selben Atemzug. */
export function dataOriginAsks(transcript: string): Array<{ index: number; end: number; quote: string }> {
  const text = withoutAgent(transcript); const found: Array<{ index: number; end: number; quote: string }> = [];
  const collect = (pattern: RegExp, near?: (index: number, length: number) => boolean) => { const scan = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`); let match: RegExpExecArray | null; while ((match = scan.exec(text))) { if (!match[0].length) { scan.lastIndex += 1; continue; } if (near && !near(match.index, match[0].length)) continue; found.push({ index: match.index, end: match.index + match[0].length, quote: match[0].replace(/\s+/g, " ").trim() }); } };
  for (const pattern of DATA_ORIGIN_PATTERNS) collect(pattern);
  collect(DONT_KNOW, (index, length) => NEAR_DATA.test(text.slice(Math.max(0, index - 80), index + length + 60)));
  found.sort((a, b) => a.index - b.index);
  const out: typeof found = [];
  const labeled = /\n\s*(?:kunde|kundin|interessent\w*|anrufer\w*)\s*:/i.test(text);
  for (const item of found) { const previous = out[out.length - 1]; const between = previous ? text.slice(previous.end, item.index) : ""; if (previous && (labeled ? !/\n\s*(?:kunde|kundin|interessent\w*|anrufer\w*)\s*:/i.test(between) : item.index < previous.end + 150)) { previous.end = Math.max(previous.end, item.end); continue; } out.push({ ...item }); }
  return out;
}
const ORIGIN_COMPLAINT = /unseriös|unserioes|unverschämt|frechheit|datenschutz|dsgvo|anzeige|anwalt|verbraucherzentrale|belästig|abzocke|betrug|kein\s+interesse|nicht\s+interessiert|nein,?\s+danke|lassen\s+sie\s+mich\s+in\s+ruhe|ich\s+lege\s+(?:jetzt\s+)?auf/i;
const AI_ORIGIN_SEVERE = /noch\s?(?:ein)?mal|erneut|wieder\s+(?:gefragt|nach)|beschwer|lehnt|ablehn|verärger|misstrau|unseriös|abgebrochen|legt\s+auf|aufgelegt|datenschutz/i;
const SYSTEM_EXCUSE = /(?:steht|stehen|stand)\s+(?:[\wäöüß-]+\s+){0,3}?im\s+system|(?:aus|in)\s+(?:dem|unserem)\s+system\s+(?:[\wäöüß-]+\s+){0,2}?(?:haben|hab|habe|bekommen|kommen)/i;
/** Erklärt der Mitarbeiter die Herkunft der Daten nur mit „steht so im System“? (nur kurz nach einer Frage danach) – gibt die Stelle zurück, sonst null */
export function systemExcuse(transcript: string): string | null {
  const text = String(transcript ?? ""); const scan = /\bwoher\b|\bwie\s+kommen\s+sie\s+(?:an|auf)\b|\bvon\s+wem\b/gi; let match: RegExpExecArray | null;
  while ((match = scan.exec(text))) { const hit = SYSTEM_EXCUSE.exec(text.slice(match.index, match.index + 320)); if (hit) return hit[0].replace(/\s+/g, " ").trim(); }
  return null;
}

/* ───────── Punkt 8: andere Dachdeckungen sind kein Reet (applyThatchRule) ───────── */
const OTHER_ROOF = /\b(?:schiefer\w*|(?:dach)?ziegel\w*|dachstein\w*|betondach\w*|tondach\w*|blechdach\w*|trapezblech\w*|bitumen\w*|dachpappe\w*|eternit\w*|faserzement\w*|wellplatte\w*|flachdach\w*|schindel\w*)/i;

/* ───────── Punkt 6: Widersprüche der KI → Zur Prüfung ─────────
 * Die Bewertung hat zwei Teile: die Prüffragen (sie entscheiden) und das Gesamturteil der KI zu den Kriterien („verkaufbar“, „nachfassen“ …).
 * Widersprechen sie sich, entscheidet nicht die Software allein – das Gespräch geht zur Prüfung:
 *  - Eine K.-o.-Frage der Kampagne sagt Nein, die KI hält den Lead aber für verkaufbar (am 11.12. viermal). Fehlt eine Pflicht (z. B. HausKompass, „telefonisch“), bleibt es beim Zurückweisen.
 *  - Alle entscheidenden Fragen sind erfüllt, die KI meint aber „nicht verkaufbar“ oder „unklar“ – oder sie notiert im Beleg einer Ja-Antwort Zweifel.
 * Die eingebauten Fragen (Herkunft der Daten, Kontakt, Reetdach) bleiben, wie sie sind – sie beruhen auf einem Satz des Kunden.
 */
export type AiVerdictView = { verdict?: string | null; unscored?: boolean | null; nextStep?: string | null; /** v513 */ redFlags?: string[] | null; /** v573 (A8) */ summary?: string | null };
/**
 * v513 (Auswertung vom 14.12., Punkt 8 – 17 Gespräche „Widerspruch“, 16 davon freigegeben): Sagt die KI selbst, der Lead könne weitergegeben werden („Lead an
 * Aroundhome übergeben“, „grundsätzlich verkaufbar“), und gibt es kein ernstes Warnsignal, ist „nicht verkaufbar“ kein Widerspruch – dann ging es um Hinweise
 * für die Schulung (Herzensfrage, Formulierungen, eine Adresse zum Korrigieren). Ernste Warnsignale bleiben: Minderjährig, Widerruf, keine Anrufe, Löschung, Druck …
 */
const SELLABLE_STEP = /\b(?:ist|wäre)\s+(?:grundsätzlich\s+|durchaus\s+|damit\s+)?verkaufbar\b|\bkann\s+(?:(?:mit\s+einschränkungen|grundsätzlich|so|direkt|daher|also)\s+)?(?:an\s+[\wäöüß„“-]+(?:\s+[\wäöüß„“-]+)?\s+)?weiter(?:ge)?(?:geben|leitet)\s+werden\b|\blead\s+(?:an\s+[\wäöüß„“-]+(?:\s+[\wäöüß„“-]+)?\s+)?(?:weitergeben|übergeben|weiterleiten)\b/i;
const SERIOUS_FLAG = /minderjährig|widerruf|widersprich|widerspricht|nicht\s+(?:mehr\s+)?(?:kontaktiert|angerufen)|keine\s+anrufe|lösch|ohne\s+einwilligung|einwilligung\s+fehlt|unzulässig|druck|bedräng|falsche\s+(?:person|daten|nummer|angaben)|daten\s+(?:sind\s+)?falsch|kein\s+interesse|lehnt[^.]{0,40}\bab\b|abgelehnt|falsch(?:es)?\s+versprochen|irreführ|täusch/i;
/** v513 (Punkte 6 und 8): Hinweise für die Schulung und der Hörfehler „verbindlich“ (statt „unverbindlich“) sind kein Warnsignal (redFlag). */
const TRAINING_FLAG = /herzensfrage|liegt\s+ihnen\s+noch\s+etwas\s+am\s+herzen|eigene[nm]?\s+namen|namen\s+(?:des\s+mitarbeiters\s+)?(?:nicht\s+)?(?:genannt|vorgestellt)|satz\s+bei\s+unsicherheit|im\s+endeffekt\s+entscheiden\s+sie|formulier\w*|adresse\s+(?:[\wäöüß]+\s+){0,2}?(?:korrigier|prüf|aktualisier)\w*|frage\s+nach\s+(?:der\s+|einer\s+)?wärmepumpe/i;
export function minorFlag(flag: string): boolean {
  const text = String(flag ?? "");
  if (/\b(?:un)?verbindlich/i.test(text)) return !SERIOUS_FLAG.test(text.replace(/\b(?:un)?verbindlich\w*|falsch(?:es)?\s+versprochen|irreführ\w*|täusch\w*/gi, " ")); // „kostenlos und verbindlich“ = Hörfehler
  return TRAINING_FLAG.test(text) && !SERIOUS_FLAG.test(text);
}
export const sellableDespiteVerdict = (view: AiVerdictView) => SELLABLE_STEP.test(String(view.nextStep ?? "").replace(/nicht[\s_-]+(?:[\wäöüß]+\s+){0,3}?(?:verkaufbar|weiter(?:ge)?geben|übergeben)/gi, " ")) && !(view.redFlags ?? []).some((flag) => SERIOUS_FLAG.test(flag));
const VERDICT_WORD: Record<string, string> = { nicht_verkaufbar: "nicht verkaufbar", unklar: "unklar" };
const saysSellable = (text: string | null | undefined) => /\bverkaufbar\b/i.test(String(text ?? "").replace(/nicht[\s_-]+(?:[\wäöüß]+\s+)?verkaufbar|unverk(?:ä|ae)uflich/gi, " "));
const DOUBT = /skeptisch\w*|zweifel\w*|zögerlich\w*|zurückhaltend\w*|unsicher\w*|unentschlossen\w*|nicht\s+(?:ganz\s+|wirklich\s+|eindeutig\s+|sicher\s+|so\s+)?(?:klar|eindeutig|sicher|überzeugt|ernsthaft)\b|eher\s+(?:kein|nicht)\b|fraglich\w*|\bvage\b|nur\s+(?:preise|infos?|informationen|unterlagen)\b|keine\s+beratung|kein\s+echtes\s+interesse/i;
const DOUBT_NEGATED = /\b(?:kein(?:e|en|erlei)?|nicht|ohne)\s+(?:[\wäöüß]+\s+){0,2}?(?:zweifel\w*|skeptisch\w*|zögerlich\w*|zurückhaltend\w*|unsicher\w*|unentschlossen\w*)|zweifels(?:frei|ohne)|zweifellos|unzweifelhaft/gi;
const DOUBT_RESOLVED = /\b(?:dann\s+aber|aber\s+dann|dann\s+doch|doch\s+noch|hat\s+(?:dann|sich\s+dann)|schließlich|letztlich|am\s+ende|danach)\b/i;
/** Notiert die KI im Beleg einer Antwort Zweifel? Gibt den Satz zurück – außer „anfangs skeptisch, dann überzeugt“. */
export function doubtIn(note: string | null | undefined): string | null {
  const original = String(note ?? ""); const text = original.replace(DOUBT_NEGATED, (said) => " ".repeat(said.length));
  const scan = new RegExp(DOUBT.source, "gi"); let hit: RegExpExecArray | null;
  while ((hit = scan.exec(text))) {
    const start = Math.max(0, text.lastIndexOf(".", hit.index) + 1); const stop = text.indexOf(".", hit.index + hit[0].length); const sentenceRest = text.slice(hit.index, stop < 0 ? undefined : stop);
    if (DOUBT_RESOLVED.test(sentenceRest) || (/(?:zunächst|zuerst|anfangs|anfänglich)\b/i.test(text.slice(start, hit.index)) && DOUBT_RESOLVED.test(text.slice(hit.index)))) continue; // „anfangs skeptisch, dann überzeugt“
    return original.slice(start, stop < 0 ? undefined : stop).replace(/\s+/g, " ").trim().slice(0, 140);
  }
  return null;
}
/*
 * v573 (Auswertung vom 28.12., A8 – „KI zu locker“: dreimal ging ein Lead raus, obwohl die KI selbst Bedenken notiert hatte): Nie von selbst freigeben, wenn die
 * KI notiert, dass der Kunde später angerufen werden will, nur etwas Schriftliches möchte, keinen Vor-Ort-Termin will, kein Interesse hat oder über Anrufe
 * bzw. die Weitergabe seiner Daten verärgert ist – dann „Zur Prüfung“. „Anfangs kein Interesse, dann überzeugt“ ist kein Bedenken.
 */
const AI_CONCERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:möchte|will|wünscht|bittet)\b[^.!?]{0,40}\b(?:später|erst\s+(?:ab|im|nach|in|wieder)|nächste[nrs]?\s+(?:woche|monat|jahr)|im\s+(?:neuen\s+jahr|januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)|nach\s+(?:den\s+)?(?:feiertagen|weihnachten|neujahr|(?:dem|seinem|ihrem)\s+urlaub))\b[^.!?]{0,40}\b(?:angerufen|anrufe?n?|kontaktiert|zurückgerufen|rückruf\w*|gemeldet|melden)\b|\b(?:rückruf|anruf|kontakt)\w*\b[^.!?]{0,30}\b(?:erst\s+(?:ab|im|nach|in)|später)\s+(?:gewünscht|erwünscht|möglich)/i, "später angerufen werden will"],
  [/\b(?:möchte|will|wünscht)\s+(?:zunächst\s+|erst(?:\s*mal)?\s+|lieber\s+)?(?:nur|lediglich|ausschließlich)\s+(?:etwas\s+)?(?:schriftlich\w*|unterlagen|infomaterial|informationen|infos|(?:ein\s+)?angebot\w*\s+per\s+(?:post|e-?mail|mail))|\bnur\s+(?:etwas\s+)?schriftlich\w*|\bnur\s+per\s+(?:post|e-?mail|mail)\b/i, "nur etwas Schriftliches will"],
  [/\b(?:möchte|will|wünscht)\s+(?:aber\s+|jedoch\s+)?kein(?:en)?\s+(?:vor[\s-]?ort[\s-]?termin|termin\s+vor\s+ort|hausbesuch|besuch)|\b(?:vor[\s-]?ort[\s-]?termin|hausbesuch|termin\s+vor\s+ort)\w*\b[^.!?]{0,40}\b(?:abgelehnt|lehnt\b[^.!?]{0,20}\bab\b|nicht\s+gewünscht|nicht\s+erwünscht)/i, "keinen Vor-Ort-Termin will"],
  [/\bkein(?:\s+echtes|\s+wirkliches|\s+großes)?\s+interesse\b|\bnicht\s+interessiert\b|\bdesinteresse\w*/i, "kein Interesse hat"],
  [/\b(?:verärgert|genervt|verstimmt|empört|sauer|ärgert\s+sich|beschwert\s+sich|beschwerde)\b[^.!?]{0,60}\b(?:anruf\w*|telefonat\w*|kontaktaufnahme|weitergabe|daten|belästig\w*)|\b(?:anrufe?n?|weitergabe\s+(?:seiner|ihrer|der)\s+daten|kontaktaufnahme)\b[^.!?]{0,50}\b(?:verärgert|genervt|beschwert|ärgert)|\bzu\s+viele\s+anrufe\b|\bständig\s+angerufen\b/i, "über Anrufe oder die Weitergabe seiner Daten verärgert ist"],
];
const CONCERN_NEGATED = /\b(?:kein(?:e|en|erlei)?|nicht|ohne)\s+(?:[\wäöüß]+\s+){0,2}?(?:hinweis\w*|anzeichen|verärger\w*|genervt\w*|beschwer\w*)\b|\bnicht\s+(?:verärgert|genervt|sauer)\b|\bnicht\s+(?:nur\s+)?(?:etwas\s+)?schriftlich\w*/gi;
/** Notiert die KI selbst ein Bedenken gegen die Freigabe? Gibt Art und Satz zurück – außer „anfangs …, dann überzeugt“. */
export function aiConcern(view: AiVerdictView | null | undefined, answers?: Record<string, QualificationAnswer> | null): { what: string; said: string } | null {
  const texts = [view?.summary, view?.nextStep, ...(view?.redFlags ?? []), ...Object.values(answers ?? {}).filter((item) => item && (item as { by?: string }).by !== "hand").map((item) => item.note)].map((item) => String(item ?? "")).filter(Boolean);
  for (const original of texts) {
    const text = original.replace(CONCERN_NEGATED, (said) => " ".repeat(said.length));
    for (const [pattern, what] of AI_CONCERNS) {
      const hit = new RegExp(pattern.source, "i").exec(text); if (!hit) continue;
      const start = Math.max(0, Math.max(text.lastIndexOf(".", hit.index), text.lastIndexOf("!", hit.index), text.lastIndexOf("?", hit.index)) + 1); const stopAt = text.slice(hit.index + hit[0].length).search(/[.!?]/); const stop = stopAt < 0 ? text.length : hit.index + hit[0].length + stopAt;
      const sentence = text.slice(start, stop);
      if (DOUBT_RESOLVED.test(text.slice(hit.index, stop)) || (/(?:zunächst|zuerst|anfangs|anfänglich|am\s+anfang)\b/i.test(text.slice(start, hit.index)) && DOUBT_RESOLVED.test(text.slice(hit.index)))) continue; // „anfangs kein Interesse, dann doch“
      return { what, said: original.slice(start, stop).replace(/\s+/g, " ").trim().slice(0, 140) || sentence.trim().slice(0, 140) };
    }
  }
  return null;
}
export function resolveAiContradiction(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer> | null | undefined, decided: QuestionDecision, view: AiVerdictView | null | undefined): QuestionDecision {
  if (!decided || !view) return decided;
  const value = (key: string) => answers?.[key]?.answer ?? "unklar"; const decisive = decisiveQuestions(questions); const scored = !view.unscored;
  if (decided.decision === "zurueckgewiesen") {
    if (decisive.some((question) => BUILT_IN_KEYS.has(question.key) && question.rule === "ko" && value(question.key) === "nein")) return decided; // ein Satz des Kunden – das bleibt
    if (decisive.some((question) => question.rule === "required" && value(question.key) === "nein")) return decided; // eine Pflicht fehlt (z. B. HausKompass, „telefonisch“) – das bleibt, egal wie verkaufbar
    const failing = decisive.find((question) => question.rule === "ko" && value(question.key) === "nein");
    if (!failing || !scored || !(view.verdict === "verkaufbar" || saysSellable(view.nextStep))) return decided;
    return { decision: "pruefen", reason: `Widerspruch: Die KI hält den Lead für verkaufbar, aber „${failing.label}“ = Nein – bitte reinhören` };
  }
  if (decided.decision === "freigegeben") {
    if (scored && view.verdict && VERDICT_WORD[view.verdict] && !sellableDespiteVerdict(view)) return { decision: "pruefen", reason: `Widerspruch: Alle entscheidenden Fragen sind erfüllt, aber die KI meint „${VERDICT_WORD[view.verdict]}“ – bitte reinhören` }; // v513: sagt die KI selbst „weitergeben“, ist es kein Widerspruch
    for (const question of decisive) {
      if (value(question.key) !== "ja" || BUILT_IN_KEYS.has(question.key)) continue;
      const doubt = doubtIn(answers?.[question.key]?.note); if (doubt) return { decision: "pruefen", reason: `Widerspruch: „${question.label}“ = Ja, aber die KI notiert Zweifel („${doubt}“) – bitte reinhören` };
    }
    const concern = aiConcern(view, answers); if (concern) return { decision: "pruefen", reason: `Widerspruch: Alle entscheidenden Fragen sind erfüllt, aber die KI notiert, dass der Kunde ${concern.what} („${concern.said}“) – bitte reinhören` }; // v573 (A8)
  }
  return decided;
}

/* ───────── Punkt 2: Fortsetzung eines Gesprächs, der erste Teil fehlt → Zur Prüfung statt K.-o. ─────────
 * „Die Leitung war weg“, „Da bin ich wieder“: Fängt ein Gespräch so an und findet die Software den Teil davor nicht (derselbe Kunde, höchstens 60 Minuten
 * vorher), fehlt der KI der Anfang (z. B. HausKompass, Eigentümer) – dann wird nicht zurückgewiesen, sondern ein Mensch hört rein.
 */
const CONTINUATION = /(?:leitung|verbindung)\s+(?:war|ist|wurde)\s+(?:gerade\s+|eben\s+|kurz\s+|plötzlich\s+|einfach\s+)*(?:weg|unterbrochen|abgebrochen|getrennt|tot|gestört)|wir\s+wurden\s+(?:gerade\s+|eben\s+|kurz\s+)?(?:unterbrochen|getrennt)|(?:da|jetzt|so)\s+bin\s+ich\s+wieder|(?:sind|bin)\s+(?:sie\s+)?wieder\s+da\b|(?:ist|war)\s+(?:gerade|eben)\s+(?:rausgeflogen|abgebrochen|unterbrochen|weggebrochen)|wo\s+waren\s+wir\s+(?:stehen\s+geblieben|gerade|eben)|(?:sie\s+hatten|haben\s+sie)\s+(?:gerade|eben)\s+aufgelegt|weil\s+(?:die\s+)?(?:leitung|verbindung)\s+(?:weg|unterbrochen|abgebrochen)/i;
/** Klingt der Anfang des Gesprächs wie eine Fortsetzung? Gibt die Stelle zurück, sonst null. */
export function continuationQuote(transcript: string): string | null { const hit = CONTINUATION.exec(String(transcript ?? "").slice(0, 900)); return hit ? hit[0].replace(/\s+/g, " ").trim() : null; }
export const continuationReason = (quote: string) => `Fortsetzung: Das Gespräch klingt wie die Fortsetzung eines anderen („${quote.slice(0, 80)}“), der erste Teil fehlt – bitte reinhören`;

/* ═════════ v529 – KI-Gespräche nach der Auswertung der KI-Abweichungen vom 21.12. (Wunsch: „Hauskompass … optimiere diesen Punkt auf jeden Fall nochmal und
 * alle Erkenntnisse, die du hier aus den Abweichungen hervornehmen kannst“). Gilt für jede neue Bewertung – nichts wirkt rückwirkend. ═════════ */

/* ───────── „Liegt Ihnen noch etwas am Herzen?“ – andere Worte mit demselben Sinn (31-mal meinte die KI, die Frage fehle; ein Mensch hat sie gehört) ───────── */
export const isHeartQuestion = (question: Pick<QualificationQuestion, "label">) => /am\s+herzen/i.test(String(question.label ?? ""));
const HEART_ASKED = /\b(?:liegt|liegen)\s+ihnen\s+(?:sonst\s+)?noch\s+(?:[\wäöüß]+\s+){0,2}?(?:am|auf\s+dem)\s+herzen\b|\b(?:haben|hätten|haetten)\s+sie\s+(?:sonst\s+|denn\s+|jetzt\s+|vielleicht\s+)?noch\s+(?:[\wäöüß]+\s+){0,2}?(?:fragen|frage|wünsche|wuensche|anmerkungen|anliegen)\b|\bgibt\s+es\s+(?:sonst\s+|von\s+ihrer\s+seite\s+)?noch\s+(?:[\wäöüß]+\s+){0,2}?(?:fragen|etwas|was|anliegen)\b|\bkann\s+ich\s+(?:ihnen\s+)?(?:sonst\s+|jetzt\s+)?noch\s+(?:[\wäöüß]+\s+){0,3}?(?:helfen|tun|machen)\b|\b(?:irgendwelche|weitere|offene)\s+fragen\b|\bsonst\s+noch\s+(?:etwas|was|fragen|wünsche)\b/i;
const CUSTOMER_LINE = /^\s*(?:kunde|kundin|interessent(?:in)?|anrufer(?:in)?)\s*:/i;
/** Fragt der Mitarbeiter im zweiten Teil des Gesprächs, ob dem Kunden noch etwas am Herzen liegt (oder mit anderen Worten)? Gibt die Stelle zurück. */
export function heartQuestionQuote(transcript: string): string | null {
  const text = String(transcript ?? ""); const from = Math.floor(text.length * 0.4);
  const scan = new RegExp(HEART_ASKED.source, "gi"); scan.lastIndex = from; let hit: RegExpExecArray | null;
  while ((hit = scan.exec(text))) { const lineStart = text.lastIndexOf("\n", hit.index) + 1; if (CUSTOMER_LINE.test(text.slice(lineStart, hit.index))) continue; return hit[0].replace(/\s+/g, " ").trim(); }
  return null;
}
export function applyHeartQuestionRule(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string): Record<string, QualificationAnswer> {
  const said = heartQuestionQuote(transcript); if (!said) return answers; const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isHeartQuestion(question) || !current || current.answer === "ja" || /^Entfällt/i.test(current.note ?? "")) continue;
    out[question.key] = { answer: "ja", note: `Der Mitarbeiter fragt „${said}“ – andere Worte mit demselben Sinn zählen, die Stelle ist egal.${current.note ? ` Einschätzung der KI: ${current.note.slice(0, 200)}` : ""}` };
  }
  return out;
}

/* ───────── Zeitrahmen: Der Mitarbeiter schlägt eine Frist vor, der Kunde stimmt zu („in vier bis sechs Monaten?“ – „Ja, genau“) ─────────
 * Das zählt wie die eigene Aussage des Kunden. Nennt der Kunde irgendwo etwas Späteres, oder will er nur Preise ohne Beratung, bleibt die Antwort der KI. */
const MONTH_WORDS: Record<string, number> = { ein: 1, eins: 1, einem: 1, einen: 1, zwei: 2, drei: 3, vier: 4, "fünf": 5, fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, "zwölf": 12, zwoelf: 12 };
const PROPOSAL = /\b(?:in\s+(?:den\s+)?(?:nächsten\s+|naechsten\s+|kommenden\s+)?|innerhalb\s+(?:von\s+|der\s+nächsten\s+|der\s+naechsten\s+)?|bis\s+(?:zu\s+|in\s+)?)((?:\d{1,2}|ein(?:em|en|s)?|zwei|drei|vier|fünf|fuenf|sechs|sieben|acht|neun|zehn|zwölf|zwoelf)(?:\s*(?:bis|-|–|oder)\s*(?:\d{1,2}|zwei|drei|vier|fünf|fuenf|sechs|sieben|acht|neun|zehn|zwölf|zwoelf))?)\s+monat(?:e|en)?\b[^?.!\n]{0,60}\?/gi;
const AGREES = /^[\s,.-]*(?:(?:ja|jawohl|genau|klar|sicher|natürlich|natuerlich|auf\s+jeden\s+fall|gerne?|okay|ok|jo|jep|mhm|richtig|definitiv)\b|das\s+(?:passt|geht|klappt|wäre\s+(?:gut|möglich|machbar|realistisch))\b|(?:ich\s+)?denke\s+(?:schon|ja)\b|wäre\s+(?:möglich|machbar|realistisch|gut)\b|warum\s+nicht\b)/i;
const AGREE_BUT = /\b(?:aber|eher\s+(?:nicht|später)|später|spaeter|nicht|nö|noe|nein|weiß\s+(?:ich\s+)?(?:noch\s+)?nicht|keine\s+ahnung|mal\s+sehen|mal\s+schauen|vielleicht)\b/i;
const SPEAKER_MARK = /(?:^|\n)\s*(agent(?:in)?|mitarbeiter(?:in)?|berater(?:in)?|kunde|kundin|interessent(?:in)?|anrufer(?:in)?)\s*:/gi;
const monthValue = (word: string) => (/^\d+$/.test(word) ? Number(word) : MONTH_WORDS[word.toLowerCase()] ?? NaN);
/** Fragt der Mitarbeiter nach einer Frist innerhalb der Grenze und stimmt der Kunde gleich danach zu? Gibt Frage und Antwort zurück. */
export function agreedTimeframe(transcript: string, limit: number): { asked: string; answer: string } | null {
  const text = String(transcript ?? ""); const marks = Array.from(text.matchAll(SPEAKER_MARK));
  const scan = new RegExp(PROPOSAL.source, "gi"); let hit: RegExpExecArray | null;
  while ((hit = scan.exec(text))) {
    const numbers = hit[1].split(/\s*(?:bis|-|–|oder)\s*/i).map(monthValue).filter((value) => Number.isFinite(value));
    if (!numbers.length || Math.max(...numbers) > limit) continue;
    const lineStart = text.lastIndexOf("\n", hit.index) + 1; if (CUSTOMER_LINE.test(text.slice(lineStart, hit.index))) continue; // fragt der Kunde selbst, zählt es nicht
    const end = hit.index + hit[0].length;
    let answer: string;
    if (marks.length) { // mit Sprechern: die nächste Zeile muss vom Kunden sein
      const next = marks.find((mark) => (mark.index ?? 0) >= end); if (!next || !/^(kunde|kundin|interessent|anrufer)/i.test(next[1])) continue;
      const after = marks.find((mark) => (mark.index ?? 0) > (next.index ?? 0)); answer = text.slice((next.index ?? 0) + next[0].length, after?.index ?? text.length);
    } else answer = text.slice(end, end + 120);
    answer = answer.split(/[.!?\n]/)[0] ?? ""; if (!AGREES.test(answer) || AGREE_BUT.test(answer)) continue;
    const askedFrom = Math.max(lineStart, text.lastIndexOf(".", hit.index) + 1, hit.index - 80);
    return { asked: text.slice(askedFrom, end).replace(/^\s*(?:agent(?:in)?|mitarbeiter(?:in)?|berater(?:in)?)\s*:\s*/i, "").replace(/\s+/g, " ").trim(), answer: answer.replace(/\s+/g, " ").trim() };
  }
  return null;
}
export function applyAgreedTimeframe(questions: QualificationQuestion[], answers: Record<string, QualificationAnswer>, transcript: string, options: { callDate?: Date | string | number | null } = {}): Record<string, QualificationAnswer> {
  const out = { ...answers };
  for (const question of questions) {
    const current = out[question.key];
    if (!isTimeframeQuestion(question) || !current || current.answer === "ja" || /^Entfällt/i.test(current.note ?? "")) continue;
    const limit = timeframeLimit(question.label); const agreed = agreedTimeframe(transcript, limit); if (!agreed) continue;
    const facts = timeframeScan(transcript, limit, options.callDate); if (facts.beyond.length || facts.later.length || brushOffQuote(transcript)) continue; // der Kunde nennt Späteres – oder nur Preise ohne Beratung
    out[question.key] = { answer: "ja", note: `Der Mitarbeiter fragt „${agreed.asked}“ – der Kunde stimmt zu: „${agreed.answer}“. Das zählt wie seine eigene Aussage (innerhalb von ${limit === 1 ? "einem Monat" : `${limit} Monaten`}).${current.note ? ` Einschätzung der KI: ${current.note.slice(0, 200)}` : ""}` };
  }
  return out;
}
