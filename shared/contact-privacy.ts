/**
 * v483 – Wunsch vom 10.12.: „Bau eine neue Funktion ein bei der Qualitätskontrolle: Wenn ich einen Mitarbeiter dort anlege, will ich die Option haben,
 * dass er die Kontaktdaten nicht sieht – die sollen zensiert werden, nur der Name soll da sein.“
 *
 * Kontaktdaten verbergen: Ein Teammitglied der Qualitätskontrolle mit diesem Schalter (beim Anlegen oder Team → Person → „Ansicht“ – nur Inhaber
 * und Admins) bekommt vom Server keine Telefonnummern, E-Mail-Adressen und Anschriften (Straße, Hausnummer, PLZ, Ort) – weder in Feldern noch im
 * Gesprächstext, in den Belegen der KI, in der Memo des Dialers oder im Lead-Log. Der Name bleibt sichtbar. Die Aufnahme bleibt, wie sie ist (sie muss
 * ganz angehört werden). Server und Vorschau nutzen dieselbe Logik – verborgen wird, bevor die Daten das Haus verlassen.
 */

/** So steht ein verborgener Wert in einem Feld (z. B. Telefon, E-Mail, PLZ, Ort). */
export const HIDDEN_CONTACT = "verborgen";
/** So stehen verborgene Angaben in einem Text (Gesprächstext, Beleg der KI, Lead-Log). */
export const HIDDEN_EMAIL = "[E-Mail verborgen]";
export const HIDDEN_PHONE = "[Telefon verborgen]";
export const HIDDEN_ADDRESS = "[Adresse verborgen]";
export const HIDE_CONTACTS_SEARCH = "Kontaktdaten sind für dich verborgen – such bitte nach dem Namen, nicht nach Telefon oder E-Mail.";
export const HIDE_CONTACTS_FILTER = "Kontaktdaten sind für dich verborgen – nach E-Mail, Telefon, PLZ, Ort oder Bundesland kannst du nicht filtern.";
export const HIDE_CONTACTS_NOTE = "Kontaktdaten sind für dich verborgen – du siehst von jedem Kontakt nur den Namen.";
export const isHiddenContact = (value: unknown): boolean => value === HIDDEN_CONTACT;

/* ───────── Welche Felder Kontaktdaten sind – am Namen des Feldes („phone“, „pv_email“, „Telefonnummer“, „PLZ“, „Straße und Hausnummer“) ───────── */
const EXACT = new Set(["phone", "phones", "tel", "telephone", "mobile", "mobil", "handy", "fax", "email", "emails", "mail", "mails", "posta", "eposta", "street", "streets", "str", "zip", "plz", "postcode", "postleitzahl", "city", "ort", "wohnort", "stadt", "address", "adresse", "anschrift", "ip"]);
const PREFIX = ["telefon", "rufnummer", "handynummer", "mobilnummer", "festnetz", "emailadres", "mailadres", "strasse", "straße", "hausnummer", "housenumber", "postleitzahl", "postcode", "postalcode", "zipcode", "anschrift", "adress", "address"];
const PAIRS: Array<[string, string]> = [["house", "number"], ["postal", "code"], ["zip", "code"], ["haus", "nummer"], ["street", "address"]];
/** „contactPhone“ → contact, phone · „E-Mail-Adresse“ → e, mail, adresse · „pv_email“ → pv, email */
export function keyWords(key: string): string[] {
  return key.replace(/([a-zäöüß0-9])([A-ZÄÖÜ])/g, "$1 $2").toLowerCase().split(/[^a-zäöüß0-9]+/).filter(Boolean);
}
const isContactWord = (word: string) => EXACT.has(word) || PREFIX.some((stem) => word.startsWith(stem));
/** Ist ein Feld dieses Namens eine Kontaktangabe (Telefon, E-Mail, Straße, Hausnummer, PLZ, Ort, Anschrift)? Der Name eines Kontakts zählt nicht. */
export function isContactKey(key: string): boolean {
  const words = keyWords(key); if (!words.length) return false;
  if (words.some(isContactWord)) return true;
  return PAIRS.some(([first, second]) => words.some((word, index) => word === first && words[index + 1] === second));
}
/** Zahlen werden nur verborgen, wenn das letzte Wort des Namens die Kontaktangabe ist („zip“, „plz“) – nicht „mailCount“. */
const isContactNumberKey = (key: string) => { const words = keyWords(key); const last = words[words.length - 1]; return Boolean(last && isContactWord(last)); };

/* ───────── Was im Text verborgen wird ───────── */
export type KnownContact = { emails: string[]; phones: string[]; postcodes: string[]; places: string[] };
export const emptyKnown = (): KnownContact => ({ emails: [], phones: [], postcodes: [], places: [] });
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** „max punkt mustermann at web punkt de“ – eine gesprochene E-Mail-Adresse in der Abschrift */
const SPOKEN_EMAIL = new RegExp(String.raw`[\p{L}\d._-]+(?:\s+(?:punkt|dot|minus|bindestrich|unterstrich)\s+[\p{L}\d_-]+)*\s+(?:at|ät|@)\s+[\p{L}\d-]+(?:\s+(?:punkt|dot)\s+[\p{L}]{2,})+`, "giu");
/** Rufnummern: mindestens 7 Ziffern, auch mit Leerzeichen, „/“, „-“ und Klammern – aber kein Datum (2026-12-10) */
const PHONE = new RegExp(String.raw`(?<![\p{L}\d])(?:\+|00)?\d(?:[\d \t/()-]*\d)?(?![\p{L}\d])`, "gu");
/** gesprochene Ziffern: „null eins sieben null eins zwei drei“ – sechs und mehr hintereinander */
const SPOKEN_DIGITS = new RegExp(String.raw`(?<![\p{L}])(?:(?:null|eins|ein|zwei|zwo|drei|vier|fünf|fuenf|sechs|sieben|acht|neun)(?:[\s,.-]+|$)){6,}`, "giu");
/** „Hauptstraße 12“, „Am Mühlweg 3a“, „Lindenallee 7“ */
const STREET = new RegExp(String.raw`(?<![\p{L}])[\p{L}][\p{L}.-]*(?:straße|strasse|str\.?|weg|allee|gasse|platz|ring|damm|ufer|chaussee|steig|pfad|stieg)\s+\d{1,4}\s?[a-zA-Z]?(?![\p{L}\d])`, "giu");
/** „01067 Dresden“ – fünf Ziffern und ein Ortsname (nicht „12000 Kilowattstunden“, „45000 Euro“) */
const POSTCODE_CITY = new RegExp(String.raw`(?<![\d.,])\d{5}\s+(?!(?:[Ee]uro|EUR|[Ww]att|[Kk]ilowatt\p{L}*|[Kk][Ww][Hh]|[Kk][Ww][Pp]|[Qq]uadratmeter|[Ss]tück|[Ll]eads?|[Jj]ahre?n?|[Mm]onate?n?|[Tt]age?n?|[Mm]enschen|[Pp]ersonen|[Ll]iter|[Kk]ilometer|[Mm]eter|[Gg]rad|[Pp]rozent|[Mm]al|[Kk]unden|[Aa]nrufe?)(?![\p{L}]))[A-ZÄÖÜ][\p{L}-]{2,}(?:\s+(?:an der|am|im|in der|bei)\s+[A-ZÄÖÜ][\p{L}-]{2,})?`, "gu");
/** „PLZ 01067“, „Postleitzahl: „1067““ */
const POSTCODE_SAID = /\b(PLZ|Postleitzahl)([\s:„“"'-]{0,6})\d{4,5}\b/gi;
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const digitsOf = (value: string) => value.replace(/\D/g, "");
/** Rufnummer ohne Landesvorwahl und führende Null: „+49 170 1234567“ → 1701234567 */
const nationalDigits = (value: string) => digitsOf(value).replace(/^(?:00)?49/, "").replace(/^0+/, "");

/** Verbirgt Kontaktangaben in einem Text: bekannte Werte dieses Kontakts, E-Mail-Adressen, Rufnummern, gesprochene Ziffern, Straßen mit Hausnummer, PLZ. */
export function maskContactText(text: string, known: KnownContact = emptyKnown(), options: { phones?: boolean } = {}): string {
  if (!text) return text;
  let out = text;
  for (const email of known.emails) if (email.includes("@")) out = out.replace(new RegExp(escape(email), "gi"), HIDDEN_EMAIL);
  if (out.includes("@")) out = out.replace(EMAIL, HIDDEN_EMAIL);
  if (/\s(?:at|ät|@)\s/i.test(out)) out = out.replace(SPOKEN_EMAIL, HIDDEN_EMAIL);
  for (const phone of known.phones) {
    const national = nationalDigits(phone); if (national.length < 6) continue;
    const pattern = national.split("").map(escape).join("[\\s/().-]*");
    out = out.replace(new RegExp(`(?:(?:\\+|00)\\s*49[\\s/().-]*(?:\\(0\\)[\\s]*)?|0[\\s/().-]*)?${pattern}(?!\\d)`, "g"), HIDDEN_PHONE);
  }
  if (options.phones !== false && /\d[\d \t/()-]{5,}\d/.test(out)) {
    out = out.replace(PHONE, (match) => { const digits = digitsOf(match); if (digits.length < 7 || digits.length > 16) return match; if (/^\d{4}-\d{2}-\d{2}/.test(match.trim())) return match; return HIDDEN_PHONE; });
  }
  if (/(?:null|eins|zwei|zwo|drei|vier|fünf|fuenf|sechs|sieben|acht|neun)[\s,.-]+(?:null|eins|ein|zwei|zwo|drei|vier|fünf|fuenf|sechs|sieben|acht|neun)/i.test(out)) out = out.replace(SPOKEN_DIGITS, (match) => `${HIDDEN_PHONE}${match.match(/[\s,.-]*$/)?.[0] ?? ""}`);
  if (/\d/.test(out)) out = out.replace(STREET, HIDDEN_ADDRESS);
  if (/\d{5}\s+[A-ZÄÖÜ]/.test(out)) out = out.replace(POSTCODE_CITY, HIDDEN_ADDRESS);
  if (/plz|postleitzahl/i.test(out)) out = out.replace(POSTCODE_SAID, (_match, word: string, gap: string) => `${word}${gap}${HIDDEN_ADDRESS}`);
  for (const postcode of known.postcodes) { const digits = digitsOf(postcode); if (digits.length >= 4) out = out.replace(new RegExp(`(?<!\\d)0?${escape(digits.replace(/^0/, ""))}(?!\\d)`, "g"), HIDDEN_ADDRESS); }
  for (const place of known.places) { const clean = place.trim(); if (clean.length >= 3) out = out.replace(new RegExp(`(?<![\\p{L}\\d])${escape(clean)}(?![\\p{L}\\d])`, "giu"), HIDDEN_ADDRESS); }
  return out;
}

const LETTER = new RegExp(String.raw`\p{L}`, "u");
const STREET_VALUE = new RegExp(String.raw`^(.*?\p{L})\s+\d+\s?[a-zA-Z]?$`, "u");
/** Felder, deren Text unverändert bleibt: Adressen von Dateien und Seiten (die Aufnahme muss abspielbar bleiben). */
const KEEP_TEXT_KEY = /(url|uri|href|src|path)$/i;
/** Felder mit Kennungen: dort sind lange Ziffernfolgen keine Rufnummern („externalCallId“: „123456789“). */
const ID_KEY = /(^id$|Id$|ID$|Ids$|uuid|token|hash|^key$)/;
/** Bei Formularfeldern („key“: „email“, „value“: …) stehen die Werte in diesen Feldern. */
const VALUE_KEYS = new Set(["value", "original", "before", "after", "from", "to", "old", "new", "current", "previous", "next", "display", "suggestion", "raw"]);
const NAME_KEYS = ["key", "field", "fieldKey", "name", "label"];
const isPlainObject = (value: unknown): value is Record<string, unknown> => { if (!value || typeof value !== "object") return false; const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; };

/** Sammelt die Kontaktangaben aus Feldern (für das Verbergen im Text): E-Mail, Rufnummer, PLZ, Straße und Ort. */
export function collectContactValues(data: unknown, into: KnownContact = emptyKnown(), key = "", depth = 0): KnownContact {
  if (depth > 40 || data === null || data === undefined) return into;
  if (typeof data === "string" || typeof data === "number") {
    if (!key || !isContactKey(key)) return into;
    const value = String(data).trim(); if (!value || value === HIDDEN_CONTACT) return into;
    if (value.includes("@")) into.emails.push(value);
    else if (/^\d{4,5}$/.test(value) && !/phone|telefon|handy|mobil|fax|rufnummer/i.test(key)) into.postcodes.push(value);
    else if (digitsOf(value).length >= 6 && /^[\d\s+/().-]+$/.test(value)) into.phones.push(value);
    else if (LETTER.test(value) && value.length <= 120) { into.places.push(value); const street = value.match(STREET_VALUE); if (street) into.places.push(street[1]); }
    return into;
  }
  if (Array.isArray(data)) { for (const item of data) collectContactValues(item, into, key, depth + 1); return into; }
  if (isPlainObject(data)) {
    const fieldName = NAME_KEYS.map((name) => data[name]).find((value): value is string => typeof value === "string" && isContactKey(value));
    for (const [childKey, value] of Object.entries(data)) collectContactValues(value, into, fieldName && VALUE_KEYS.has(childKey) ? fieldName : childKey, depth + 1);
  }
  return into;
}

/**
 * Verbirgt alle Kontaktangaben in einer Antwort des Servers: Felder wie „phone“, „email“, „postcode“, „city“, „street“ (auch in den Rohdaten des Dialers),
 * Formularfelder („key“: „email“ → „value“: „verborgen“, dazu „hidden“: true) und Texte (Abschrift, Belege, Memo, Lead-Log).
 * Leere Werte bleiben leer – so sieht man weiter, ob eine Angabe fehlt. Datumswerte, Zahlen und Adressen von Dateien bleiben, wie sie sind.
 */
export function maskContacts<T>(data: T, known: KnownContact = emptyKnown()): T {
  const all = collectContactValues(data, { emails: [...known.emails], phones: [...known.phones], postcodes: [...known.postcodes], places: [...known.places] });
  const unique: KnownContact = { emails: Array.from(new Set(all.emails)).slice(0, 200), phones: Array.from(new Set(all.phones)).slice(0, 200), postcodes: Array.from(new Set(all.postcodes)).slice(0, 200), places: Array.from(new Set(all.places)).sort((a, b) => b.length - a.length).slice(0, 200) };
  // In langen Listen (viele Leads) nur Felder und Muster – die Werte aller Kontakte in jedem Text zu suchen, wäre zu langsam
  const textKnown = unique.emails.length + unique.phones.length + unique.postcodes.length + unique.places.length > 60 ? emptyKnown() : unique;
  const walk = (value: unknown, key: string, depth: number): unknown => {
    if (depth > 40 || value === null || value === undefined) return value;
    if (typeof value === "string") {
      if (key && isContactKey(key)) return value.trim() ? HIDDEN_CONTACT : value;
      if (key && KEEP_TEXT_KEY.test(key)) return value;
      return maskContactText(value, textKnown, { phones: !(key && ID_KEY.test(key)) });
    }
    if (typeof value === "number") return key && isContactNumberKey(key) ? HIDDEN_CONTACT : value;
    if (Array.isArray(value)) return value.map((item) => walk(item, key, depth + 1));
    if (isPlainObject(value)) {
      const fieldName = NAME_KEYS.map((name) => value[name]).find((item): item is string => typeof item === "string" && isContactKey(item));
      const out: Record<string, unknown> = {};
      for (const [childKey, child] of Object.entries(value)) out[childKey] = fieldName && VALUE_KEYS.has(childKey) && typeof child === "string" ? (child.trim() ? HIDDEN_CONTACT : child) : walk(child, childKey, depth + 1);
      if (fieldName && "value" in value) out.hidden = true;
      return out;
    }
    return value; // Datum, Buffer usw.
  };
  return walk(data, "", 0) as T;
}

/** Eine Suche nach Telefon oder E-Mail (oder ein Filter nach Anschrift) wäre ein Umweg an die verborgenen Daten – deshalb gesperrt. */
export function contactSearchProblem(input: unknown): string | null {
  if (!isPlainObject(input)) return null;
  for (const key of ["search", "query"]) { const value = input[key]; if (typeof value === "string" && (value.includes("@") || digitsOf(value).length >= 5)) return HIDE_CONTACTS_SEARCH; }
  for (const key of ["email", "phone", "postcode", "postcodePrefixes", "city", "state"]) { const value = input[key]; if ((typeof value === "string" && value.trim()) || (Array.isArray(value) && value.length)) return HIDE_CONTACTS_FILTER; }
  return null;
}

/** Abfragen, deren Antwort nichts von Kontakten enthält (eigener Zugang, Profilbilder, Namen der Agenten, Kategorien) – dort wird nichts verborgen. */
export const PRIVACY_FREE_PROCEDURES: ReadonlySet<string> = new Set(["customerAccess", "avatarDirectory", "callAgentNames", "listCategories", "listCallQaCampaigns", "callCategoryOptions"]);

/** Ein Platzhalter statt eines echten Werts („verborgen“, „[E-Mail verborgen]“ …) – darf nie gespeichert werden. */
export const isHiddenPlaceholder = (value: string) => { const text = (value ?? "").trim(); return text.toLowerCase() === HIDDEN_CONTACT || /\[[^\]]*verborgen\]/i.test(text); };

/**
 * Lead-Daten im Gespräch (v464) speichern – mit verborgenen Kontaktdaten. Ein „verborgen“ (oder „[E-Mail verborgen]“ …) überschreibt nie den echten
 * Wert. Eine fehlende Kontaktangabe darf sie nachtragen, z. B. die E-Mail-Adresse aus dem Gespräch.
 * v486 (Wunsch vom 11.12.: „… die sollen die Möglichkeit haben, eine neue E-Mail oder Nummer oder generell neue Daten reinzuschreiben – aber die
 * bestehenden bleiben verborgen“): Eine vorhandene Kontaktangabe darf sie durch eine NEUE ersetzen – die bisherige sieht sie dabei nie. Leer lassen
 * löscht nichts: Ohne neue Angabe bleibt die bisherige stehen.
 */
export function allowedLeadDataValues(values: Record<string, string>, current: ReadonlyArray<{ key: string; value: string }>): Record<string, string> {
  const now = new Map(current.map((field) => [field.key, field.value]));
  return Object.fromEntries(Object.entries(values).filter(([key, value]) => {
    if (!isContactKey(key)) return true;
    if (isHiddenPlaceholder(value ?? "")) return false;
    if (!(now.get(key) ?? "").trim()) return true; // fehlt – nachtragen
    return Boolean((value ?? "").trim()); // vorhanden – nur durch eine neue Angabe ersetzen, nie leeren
  }));
}
