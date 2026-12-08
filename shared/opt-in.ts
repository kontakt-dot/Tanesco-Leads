/**
 * Opt-in-Nachweis: die dokumentierte Einwilligung eines Interessenten (§ 7 Abs. 2 Nr. 1 und § 7a UWG, DSGVO) –
 *  - „formular“: Einwilligung aus dem Online-Formular (Meta Lead Ads) für unseren eigenen Anruf,
 *  - „sprache“: Voice-Opt-in im Gespräch – nur der Einwilligungsabschnitt wird aufgezeichnet (Zustimmung zur Aufnahme vorab,
 *    Datum/Uhrzeit/Name gesprochen, vollständiger Text, eindeutiges „Ja“, Widerrufshinweis) – für den Anruf des Fachbetriebs,
 *  - „sms“: Bestätigung per SMS-Link mit Firmennamen (wenn der Käufer im Gespräch noch nicht feststand oder keine Aufnahme möglich war).
 * Gemeinsam für Server, Chat-Demo und Oberfläche: Skript zum Vorlesen, Prüfung der Pflichtbestandteile, Status, Aufbewahrung (5 Jahre
 * ab Erteilung und nach jeder Verwendung neu).
 */
export type OptInKind = "formular" | "sprache" | "sms";
export type OptInStatus = "offen" | "gueltig" | "unvollstaendig" | "abgelehnt" | "widerrufen";
export type OptInGrantee = "eigen" | "kaeufer";
export const OPT_IN_KIND_LABEL: Record<OptInKind, string> = { formular: "Formular", sprache: "Sprachaufnahme", sms: "SMS-Bestätigung" };
export const OPT_IN_STATUS_LABEL: Record<OptInStatus, string> = { offen: "offen", gueltig: "gültig", unvollstaendig: "unvollständig", abgelehnt: "abgelehnt", widerrufen: "widerrufen" };
export const OPT_IN_GRANTEE_LABEL: Record<OptInGrantee, string> = { eigen: "für unseren Anruf", kaeufer: "für den Fachbetrieb" };
export const RETENTION_YEARS = 5;

/**
 * Die Pflichtbestandteile einer telefonischen Einwilligung – jeder muss in der Aufnahme zu hören sein.
 * v430 (Auslegungshinweise der Bundesnetzagentur vom 07.07.2022): Im Voicefile müssen Datum und Uhrzeit sowie die Beteiligten genannt oder abgefragt
 * werden, zur Reichweite gehören die genannten Unternehmen mit ihren Leistungen. Darum vier Punkte mehr: Datum und Uhrzeit, Name des Kunden, unsere
 * Firma und die Leistung. Zustimmung zur Aufnahme (Aufzeichnung nur mit Erlaubnis) und Widerrufshinweis (DSGVO) bleiben.
 * Jeder Punkt ist `true` (gefunden), `false` (geprüft, nicht gefunden) oder fehlt im Datensatz (nicht geprüft – z. B. ältere Prüfungen vor v430
 * oder die Bestätigung des Agenten, die nur „Aufnahme“ und „Ja“ betrifft). Nur `false` gilt als „fehlt“ – nichts wirkt rückwirkend.
 */
export const CHECK_KEYS = ["aufnahme", "datum", "name", "anrufer", "leistung", "firma", "zweck", "kanaele", "widerruf", "ja"] as const;
export type CheckKey = (typeof CHECK_KEYS)[number];
export type OptInChecks = { [K in CheckKey]?: boolean } & { by: "agent" | "regeln" | "ki" | null };
export const CHECK_LABEL: Record<CheckKey, string> = { aufnahme: "Zustimmung zur Aufnahme", datum: "Datum und Uhrzeit genannt", name: "Name des Kunden genannt", anrufer: "Unsere Firma genannt", leistung: "Leistung genannt (z. B. Photovoltaik)", firma: "Fachbetrieb genannt", zweck: "Zweck (Anfrage und Weitergabe)", kanaele: "Kanäle (Telefon, E-Mail)", widerruf: "Widerrufshinweis", ja: "Eindeutiges „Ja“" };
/** Noch nichts geprüft (Aufnahme läuft, SMS noch nicht bestätigt, keine Abschrift). */
export const EMPTY_CHECKS: OptInChecks = { by: null };
/** Alle Punkte gefunden (SMS-Klick, Bestätigung mit vollem Text). */
export const FULL_CHECKS = (by: OptInChecks["by"]): OptInChecks => ({ ...Object.fromEntries(CHECK_KEYS.map((key) => [key, true])), by }) as OptInChecks;
/** Was fehlt: nur Punkte, die geprüft und nicht gefunden wurden (ungeprüft heißt nicht „fehlt“). */
export const missingKeysOf = (checks: OptInChecks | null | undefined): CheckKey[] => (checks?.by ? CHECK_KEYS.filter((key) => checks[key] === false) : []);
export const missingOf = (checks: OptInChecks | null | undefined): string[] => missingKeysOf(checks).map((key) => CHECK_LABEL[key]);
export const allChecked = (checks: OptInChecks | null | undefined): boolean => Boolean(checks?.by) && CHECK_KEYS.every((key) => checks![key] !== false);

/* ---------------------------------------------------------------- Einstellungen (Firma, Texte) */
export type OptInSettings = {
  companyName: string;      // wer die Einwilligung einholt (wir)
  companyAddress: string;
  revokeEmail: string;      // wohin der Widerruf geht
  privacyUrl: string;
  channels: string;         // „telefonisch und per E-Mail“
  consentTemplate: string;  // Schritt 2 – mit Platzhaltern
  smsTemplate: string;      // SMS-Bestätigung – mit Platzhaltern
  autoSms: boolean;         // nach der Zuteilung automatisch eine SMS-Bestätigung schicken, wenn der Käufer im Gespräch nicht genannt war
};
export const FALLBACK_BUYER = "einen Fachbetrieb aus Ihrer Region, dessen Namen wir Ihnen per SMS mitteilen";
export const DEFAULT_CONSENT_TEMPLATE = "Heute ist der {{datum}}, {{uhrzeit}} Uhr. Ich spreche mit {{name}}, Telefonnummer {{telefon}}. Sie haben eine Anfrage zum Thema {{kategorie}} gestellt{{ort}}. Sind Sie damit einverstanden, dass {{firma}} Ihren Namen, Ihre Adresse, Ihre Telefonnummer und Ihre Angaben zur Anfrage an {{kaeufer}} weitergibt und dieser Betrieb Sie dazu {{kanaele}} kontaktiert?";
export const DEFAULT_SMS_TEMPLATE = "{{firma}}: Hallo {{vorname}}, bitte bestätigen Sie mit einem Klick, dass {{kaeufer}} Sie zu Ihrer Anfrage ({{kategorie}}) telefonisch und per E-Mail kontaktieren darf: {{link}} – Widerruf jederzeit möglich.";
export const DEFAULT_OPT_IN_SETTINGS: OptInSettings = { companyName: "", companyAddress: "", revokeEmail: "", privacyUrl: "", channels: "telefonisch und per E-Mail", consentTemplate: DEFAULT_CONSENT_TEMPLATE, smsTemplate: DEFAULT_SMS_TEMPLATE, autoSms: false };
export const OPT_IN_PLACEHOLDERS: Array<[string, string]> = [["{{datum}}", "Datum"], ["{{uhrzeit}}", "Uhrzeit"], ["{{name}}", "Name des Kunden"], ["{{vorname}}", "Vorname"], ["{{telefon}}", "Telefonnummer"], ["{{ort}}", "„ für Ihr Haus in <Ort>“"], ["{{kategorie}}", "Lead-Kategorie"], ["{{firma}}", "unsere Firma"], ["{{kaeufer}}", "Fachbetrieb (Name, Ort)"], ["{{kanaele}}", "Kanäle"], ["{{link}}", "Bestätigungslink (nur SMS)"]];
export function normalizeOptInSettings(input: unknown): OptInSettings {
  const raw = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const text = (key: keyof OptInSettings, max: number, fallback: string) => { const value = raw[key]; return typeof value === "string" ? value.trim().slice(0, max) || fallback : fallback; };
  return { companyName: text("companyName", 160, ""), companyAddress: text("companyAddress", 240, ""), revokeEmail: text("revokeEmail", 320, ""), privacyUrl: text("privacyUrl", 400, ""), channels: text("channels", 120, DEFAULT_OPT_IN_SETTINGS.channels), consentTemplate: text("consentTemplate", 2000, DEFAULT_CONSENT_TEMPLATE), smsTemplate: text("smsTemplate", 600, DEFAULT_SMS_TEMPLATE), autoSms: raw.autoSms === true };
}

/* ---------------------------------------------------------------- Skript zum Vorlesen */
export type ScriptValues = { now: Date | string; name: string; firstName?: string | null; phone: string; city?: string | null; category: string; buyerName?: string | null; link?: string | null };
export type ScriptStep = { key: "aufnahme" | "einwilligung" | "abschluss"; title: string; text: string; expectYes: boolean; hint: string };
const dateDe = (value: Date | string) => new Date(value).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Berlin" });
const timeDe = (value: Date | string) => new Date(value).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
export function scriptPlaceholders(settings: OptInSettings, values: ScriptValues): Record<string, string> {
  const firma = settings.companyName || "unsere Firma";
  return { datum: dateDe(values.now), uhrzeit: timeDe(values.now), name: values.name || "dem Interessenten", vorname: values.firstName?.trim() || values.name || "", telefon: values.phone || "–", ort: values.city ? ` für Ihr Haus in ${values.city}` : "", kategorie: values.category || "Ihre Anfrage", firma, kaeufer: values.buyerName?.trim() || FALLBACK_BUYER, kanaele: settings.channels || DEFAULT_OPT_IN_SETTINGS.channels, link: values.link ?? "" };
}
export const fillOptIn = (template: string, placeholders: Record<string, string>) => template.replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (_match, key: string) => placeholders[key] ?? "");
/** Die drei Schritte: 1. Erlaubnis für die Aufnahme (noch ohne Aufnahme), 2. Einwilligung (auf der Aufnahme), 3. Widerruf, Speicherdauer, Datenschutz. */
export function consentScript(settings: OptInSettings, values: ScriptValues): { steps: ScriptStep[]; fullText: string; placeholders: Record<string, string> } {
  const placeholders = scriptPlaceholders(settings, values);
  const firma = placeholders.firma;
  const aufnahme = `${values.name ? `${values.name}, ` : ""}damit der Fachbetrieb Sie kontaktieren darf, halte ich Ihre Zustimmung jetzt kurz fest. Sind Sie einverstanden, dass ich die nächsten 30 Sekunden aufzeichne?`;
  const einwilligung = fillOptIn(settings.consentTemplate || DEFAULT_CONSENT_TEMPLATE, placeholders);
  const abschluss = `Diese Einwilligung können Sie jederzeit widerrufen${settings.revokeEmail ? `, zum Beispiel per E-Mail an ${settings.revokeEmail}` : ""}. Die Aufnahme bewahren wir ${RETENTION_YEARS} Jahre als Nachweis auf${settings.privacyUrl ? `, mehr dazu steht in unserer Datenschutzerklärung unter ${settings.privacyUrl}` : ", mehr dazu steht in unserer Datenschutzerklärung"}. Vielen Dank.`;
  const steps: ScriptStep[] = [
    { key: "aufnahme", title: "1. Erlaubnis für die Aufnahme", text: aufnahme, expectYes: true, hint: "Noch ohne Aufnahme vorlesen. Erst nach dem „Ja“ auf „Aufnahme starten“ klicken." },
    { key: "einwilligung", title: "2. Einwilligung (auf der Aufnahme)", text: einwilligung, expectYes: true, hint: "Satz für Satz vorlesen, nichts zusammenfassen. Das Ja muss ein Wort sein – kein „Mhm“. Am besten: „Sagen Sie bitte noch einmal mit Ihrem Namen, dass Sie einverstanden sind.“" },
    { key: "abschluss", title: "3. Abschluss (auf der Aufnahme)", text: abschluss, expectYes: false, hint: `Danach „Aufnahme beenden“. ${firma} nennt sich dabei nie „Beratungsstelle“ – wir sind der Anrufer.` },
  ];
  return { steps, fullText: steps.map((step) => step.text).join("\n\n"), placeholders };
}
export const smsText = (settings: OptInSettings, values: ScriptValues) => fillOptIn(settings.smsTemplate || DEFAULT_SMS_TEMPLATE, scriptPlaceholders(settings, values));

/* ---------------------------------------------------------------- Prüfung einer Abschrift nach Regeln (ohne KI) */
const normalize = (text: string) => text.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
/** Zählt eigenständige Zustimmungen („ja“, „einverstanden“, „ja, bin ich“) – Verneinungen wie „nein“ oder „nicht einverstanden“ zählen nicht. */
export function countYes(transcript: string): number {
  // Nur Antworten zählen: ein Ja am Satz- oder Zeilenanfang (nach . ? ! oder einem Sprecher wie „Kunde:“) – nicht das „einverstanden“ in der Frage des Agenten
  const text = normalize(transcript).replace(/nicht einverstanden|kein(e|en)? einverst\w*|nein,? ich bin nicht einverstanden/g, " ");
  const matches = text.match(/(^|[.?!\n]\s*)(?:[a-z]+\s*:\s*)?(ja|jawohl|einverstanden|ich bin einverstanden|bin einverstanden|ich stimme zu|stimme zu)(?=$|[^a-z])/g);
  return matches ? matches.length : 0;
}
/** Erwartete Angaben für die Prüfung: Fachbetrieb (leer = Ersatzformulierung erlaubt), unsere Firma, Name des Kunden, Leistung (Lead-Kategorie). */
export type ConsentExpect = { buyerName?: string | null; companyName?: string | null; customerName?: string | null; category?: string | null };
const LEGAL_FORM = /^(gmbh|mbh|ag|kg|ug|ohg|gbr|co|und|aus|der|die|das|ev|inh|inhaber|haftungsbeschraenkt)$/;
/** Wörter eines Namens zum Wiederfinden in der Abschrift (ab 3 Zeichen, ohne Rechtsform). */
const nameWords = (value: string | null | undefined) => normalize(value ?? "").split(/[^a-z0-9]+/).filter((word) => word.length >= 3 && !LEGAL_FORM.test(word));
/** Ganzes Wort in der Abschrift – lange Wörter auch zusammengeschrieben („Haus Kompass“ = „HausKompass“). */
const saidWord = (text: string, compact: string, word: string) => new RegExp(`(^|[^a-z0-9])${word}([^a-z0-9]|$)`).test(text) || (word.length >= 6 && compact.includes(word));
const MONTHS = "januar|jaenner|februar|maerz|april|mai|juni|juli|august|september|oktober|november|dezember";
/** Regelprüfung: Sind die Pflichtbestandteile in der Abschrift? Ohne Abschrift ist nichts prüfbar (by = null → Status „offen“, nichts „fehlt“). */
export function checkConsentText(transcript: string | null | undefined, expect: ConsentExpect): OptInChecks {
  const raw = (transcript ?? "").trim(); if (!raw) return { ...EMPTY_CHECKS };
  const text = normalize(raw).replace(/fotovolt/g, "photovolt"); const compact = text.replace(/[^a-z0-9]/g, "");
  const buyerWords = (expect.buyerName ?? "").split(/[\s,–-]+/).map((word) => normalize(word)).filter((word) => word.length >= 3 && !/^(gmbh|ag|kg|ug|ohg|und|aus|der|die|das|e\.v\.)$/.test(word));
  // v451: Ein langer Name, den die Spracherkennung in zwei Wörter teilt („Around Home“ statt „Aroundhome“), zählt auch – zwei Wörter direkt hintereinander
  const tokens = text.split(/[^a-z0-9]+/).filter(Boolean); const split = (word: string) => word.length >= 8 && tokens.some((token, index) => index + 1 < tokens.length && token + tokens[index + 1] === word);
  const firma = expect.buyerName ? buyerWords.some((word) => text.includes(word) || split(word)) : /fachbetrieb|betrieb|firma|partner/.test(text);
  // v430 – Beteiligte „genannt bzw. abgefragt“: der Kunde mit Namen, wir als Firma; dazu Datum, Uhrzeit und die Leistung (Reichweite der Einwilligung)
  const customer = nameWords(expect.customerName); const company = nameWords(expect.companyName);
  const category = nameWords(expect.category?.replace(/fotovolt/gi, "photovolt")).filter((word) => word.length >= 4 && !/^(ihre|anfrage|sonstige?s?|allgemein)$/.test(word));
  return {
    aufnahme: /aufzeichn|aufnehm|aufnahme|mitschn/.test(text),
    datum: (new RegExp(`(^|[^a-z])(${MONTHS})([^a-z]|$)`).test(text) || /\b\d{1,2}\.\s?\d{1,2}\.|heute ist der|\bdatum\b/.test(text)) && /\b\d{1,2}:\d{2}\b|\buhr(zeit)?\b/.test(text),
    name: customer.length ? customer.some((word) => saidWord(text, compact, word)) : /ich spreche mit|spreche ich mit|mein name ist|ihr name|(herr|frau) [a-z]{2,}/.test(text),
    anrufer: company.length ? company.some((word) => saidWord(text, compact, word)) : /firma|gmbh|gbr|unternehmen|(^|[^a-z])(ug|ag|kg)([^a-z]|$)/.test(text),
    leistung: category.length ? category.some((word) => text.includes(word) || (word.length >= 8 && text.includes(word.slice(0, 6)))) : /zum thema|anfrage (zu|zur|zum|fuer|ueber|wegen)|interesse an/.test(text),
    firma,
    zweck: /anfrage/.test(text) && /weiterg(a|e|i)b|weiterleit|uebermitt/.test(text),
    kanaele: /telefon/.test(text) && /e-?mail|mail/.test(text),
    widerruf: /widerruf|widerrufen|zuruecknehmen|jederzeit zurueck/.test(text),
    ja: countYes(raw) >= 2, // einmal für die Aufnahme, einmal für die Einwilligung
    by: "regeln",
  };
}
/** Die Stelle in der Abschrift, an der die Einwilligung erteilt wird (für den Nachweis zitiert): vom Beginn der Aufnahmefrage bis zum letzten Ja danach. */
export function consentQuote(transcript: string | null | undefined, maxLength = 900): string | null {
  const raw = (transcript ?? "").replace(/\s+/g, " ").trim(); if (!raw) return null;
  const lower = raw.toLowerCase(); // gleiche Länge wie `raw` (keine Umlaut-Ersetzung), damit die Positionen stimmen
  const hit = Math.max(0, lower.search(/damit der fachbetrieb|aufzeichn|aufnehm|einverstanden, dass|sind sie damit einverstanden/));
  const boundary = Math.max(lower.lastIndexOf(". ", hit), lower.lastIndexOf("? ", hit), lower.lastIndexOf("! ", hit)); const start = boundary >= 0 ? boundary + 2 : 0; // ab Satzanfang (mit Anrede/Name)
  const tail = lower.slice(start); const lastYes = Math.max(tail.lastIndexOf("einverstanden"), tail.lastIndexOf(" ja"), tail.lastIndexOf("vielen dank"));
  const rough = lastYes > 0 ? Math.min(raw.length, start + lastYes + 40) : Math.min(raw.length, start + maxLength);
  // v455: nicht mitten im Wort enden – bis zum Ende des Satzes mit dem letzten Ja; findet sich keins, am letzten ganzen Wort mit „…“
  let end = rough; let open = false;
  if (lastYes > 0 && rough < raw.length) {
    const from = start + lastYes; const stop = sentenceEnd(raw.slice(from, from + 160));
    if (stop >= 0) end = from + stop + 1;
    else { const space = raw.lastIndexOf(" ", rough); if (space > from) { end = space; open = true; } }
  }
  const quote = raw.slice(start, end).trim();
  if (quote.length > maxLength) return `${quote.slice(0, maxLength).trimEnd()} …`;
  return quote ? (open ? `${quote} …` : quote) : null;
}
/** Position des ersten Satzendes (. ! ?) – Abkürzungen („z. B.“) und Zahlen („am 3. Mai“) zählen nicht. -1, wenn keins da ist. */
function sentenceEnd(text: string): number {
  const mark = /[.!?](\s|$)/g; let hit: RegExpExecArray | null;
  while ((hit = mark.exec(text))) {
    const at = hit.index; const single = /^(^|[\s.])[a-zäöü]$/i.test(text.slice(Math.max(0, at - 2), at)); const number = text[at] === "." && /\d/.test(text[at - 1] ?? "");
    if (!single && !number) return at;
  }
  return -1;
}

/* ---------------------------------------------------------------- Aufbewahrung, Status */
export function retainUntil(givenAt: Date | string | null | undefined, lastUsedAt?: Date | string | null): Date | null {
  const base = lastUsedAt ?? givenAt; if (!base) return null;
  const date = new Date(base); date.setFullYear(date.getFullYear() + RETENTION_YEARS); return date;
}
/** Status aus Prüfung und Bestätigung: alles da → gültig, sonst unvollständig (offen, solange noch nichts geprüft/bestätigt ist). */
export function statusFromChecks(checks: OptInChecks | null | undefined): OptInStatus { return checks?.by ? (allChecked(checks) ? "gueltig" : "unvollstaendig") : "offen"; }
/** v430: Opt-in aus einem Gespräch ohne Abschrift – es lässt sich nichts prüfen, also „fehlt“ auch nichts (ältere Nachweise zeigen es genauso). */
export const notCheckable = (optIn: { kind: string; source?: unknown; hasTranscript?: boolean | null }) => optIn.kind === "sprache" && optIn.hasTranscript === false && ((optIn.source ?? {}) as { via?: unknown }).via === "gespraech";
export const CHECKED_BY_LABEL: Record<NonNullable<OptInChecks["by"]>, string> = { ki: "KI-Prüfung der Abschrift", regeln: "Regelprüfung", agent: "Bestätigung des Agenten" };
export type CheckResult = { state: "nicht_pruefbar" | "offen" | "fehlt" | "agent" | "vollstaendig"; missing: string[]; by: string | null; text: string };
/**
 * v430 – Was zur Prüfung im Opt-in steht (Lead-Seite, Gespräch, Nachweis-PDF, Schild): nur, was wirklich fehlt („Fehlt: …“), sonst ein Satz.
 * Wunsch vom 02.12.: „dass nur die Felder, die fehlen, auch tatsächlich im Opt-in dabei stehen“. Ohne Abschrift: „Nicht prüfbar“ statt alles „fehlt“;
 * die Bestätigung des Agenten betrifft nur „Aufnahme“ und „Ja“ (ältere Datensätze führten dabei alle übrigen Punkte als fehlend).
 */
export function checkResult(optIn: { kind: string; checks?: OptInChecks | null; missing?: string[] | null; source?: unknown; hasTranscript?: boolean | null }): CheckResult {
  if (notCheckable(optIn)) return { state: "nicht_pruefbar", missing: [], by: null, text: "Nicht prüfbar – keine Abschrift des Gesprächs" };
  const checks = optIn.checks ?? null;
  if (!checks?.by) return { state: "offen", missing: optIn.kind === "sms" ? optIn.missing ?? [] : [], by: null, text: optIn.kind === "sms" ? "Wartet auf die Bestätigung per Klick" : "Noch nicht geprüft" };
  const by = CHECKED_BY_LABEL[checks.by];
  const missing = checks.by === "agent" ? (["aufnahme", "ja"] as const).filter((key) => checks[key] === false).map((key) => CHECK_LABEL[key]) : optIn.missing ?? missingOf(checks);
  if (missing.length) return { state: "fehlt", missing, by, text: `Fehlt: ${missing.join(", ")}` };
  if (checks.by === "agent") return { state: "agent", missing: [], by, text: "Vom Agenten bestätigt: Zustimmung zur Aufnahme und eindeutiges „Ja“" };
  return { state: "vollstaendig", missing: [], by, text: "Alle Pflichtbestandteile gefunden" };
}
export type OptInUsage = { at: string; kind: "zustellung" | "angebot" | "export"; buyerName: string | null; buyerUserId: number | null; orderId: number | null };
/** Kurzzeile für Listen: „Sprachaufnahme · gültig · für Müller Solartechnik · 01.11.2026“. */
export function optInLine(optIn: { kind: OptInKind; status: OptInStatus; buyerName?: string | null; grantedTo: OptInGrantee; givenAt?: Date | string | null }): string {
  const who = optIn.grantedTo === "kaeufer" ? (optIn.buyerName ? `für ${optIn.buyerName}` : "für den Fachbetrieb") : "für unseren Anruf";
  return [OPT_IN_KIND_LABEL[optIn.kind], OPT_IN_STATUS_LABEL[optIn.status], who, optIn.givenAt ? new Date(optIn.givenAt).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" }) : null].filter(Boolean).join(" · ");
}
/** Prüfsummen-Grundlage: die unveränderlichen Angaben in fester Reihenfolge (Server rechnet SHA-256 darüber). */
export function canonicalOptIn(record: { number: string; leadId: number; kind: string; grantedTo: string; buyerName: string | null; consentText: string; givenAt: Date | string | null; collectedBy: string | null; quote: string | null; recordingUrl: string | null; confirmedAt: Date | string | null; source: unknown }): string {
  const at = (value: Date | string | null) => (value ? new Date(value).toISOString() : "");
  return JSON.stringify({ n: record.number, l: record.leadId, k: record.kind, g: record.grantedTo, b: record.buyerName ?? "", t: record.consentText, a: at(record.givenAt), c: record.collectedBy ?? "", q: record.quote ?? "", r: record.recordingUrl ?? "", f: at(record.confirmedAt), s: record.source ?? null });
}
/** Einfache Prüfsumme für den Chat-Build (im Browser ohne Krypto-Modul) – der Server nutzt SHA-256. */
export function fnvHash(text: string): string {
  let h1 = 0x811c9dc5; let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) { const code = text.charCodeAt(i); h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0; h2 = Math.imul(h2 ^ code, 0x811c9dc5) >>> 0; }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}
export const newOptInNumber = (seq: number, now: Date = new Date()) => `OPT-${now.getFullYear()}-${String(seq).padStart(6, "0")}`;
