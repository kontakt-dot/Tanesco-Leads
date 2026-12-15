/**
 * v515 (Wunsch vom 15.12., 13:29 – ergoflix anbinden: „kannst du alles bauen ohne dass ich was machen muss?“): Format-Regeln für Platzhalter in der
 * Vorlage einer Schnittstelle. Ein Käufer will Werte oft in genau einer Form – ergoflix zum Beispiel die Größe nur als Zahl in cm („175“), das Gewicht
 * ohne Komma („80“), das Geburtsdatum als TT.MM.JJJJ und Ja/Nein-Fragen als „Ja“ oder „Nein“. Am Lead stehen die Angaben aber so, wie der Kunde sie
 * gesagt hat („1,75 m“, „80 kg“, „14.3.52“, „ja“). Mit einer Regel hinter dem Platzhalter kommt der Wert in die gewünschte Form:
 *
 *   {{custom_data.groesse|cm}}          „1,75 m“ → „175“, „175 cm“ → „175“
 *   {{custom_data.gewicht_kg|zahl}}     „80 kg“ → „80“, „80,5“ → „81“ (ganze Zahl)
 *   {{custom_data.geburtsdatum|datum}}  „14.3.52“ → „14.03.1952“, „1952-03-14“ → „14.03.1952“
 *   {{custom_data.rezept|janein}}       „ja“, „yes“, „true“ → „Ja“ · „nein“, „no“ → „Nein“
 *   {{custom_data.exklusiv|bool}}       „ja“ → „true“ · „nein“ → „false“
 *
 * Passt ein Wert nicht (keine Zahl, kein Datum, weder ja noch nein), geht das Feld leer raus ("") – nie ein halber oder falscher Wert.
 * Ohne Regel bleibt alles wie bisher. Reine Logik ohne Server- oder Browserabhängigkeit – Server und Vorschau rechnen gleich.
 */
export const TEMPLATE_FORMATS = ["zahl", "cm", "datum", "janein", "bool"] as const;
export type TemplateFormat = (typeof TEMPLATE_FORMATS)[number];
export const isTemplateFormat = (value: unknown): value is TemplateFormat => typeof value === "string" && (TEMPLATE_FORMATS as readonly string[]).includes(value);

/** Für die Hilfe im Editor: was jede Regel macht (Beispiel links → rechts). */
export const TEMPLATE_FORMAT_HELP: Record<TemplateFormat, string> = {
  zahl: "nur die ganze Zahl – „80 kg“ → 80",
  cm: "Größe in cm – „1,75 m“ → 175",
  datum: "Datum TT.MM.JJJJ – „14.3.52“ → 14.03.1952",
  janein: "„Ja“ oder „Nein“ – „ja“ → Ja",
  bool: "true oder false – „ja“ → true",
};

const text = (value: unknown) => (value === null || value === undefined ? "" : typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : Array.isArray(value) ? value.map((item) => String(item)).join(", ") : "").trim();

/** Erste Zahl im Text („ca. 1,75 m“ → 1.75, „80kg“ → 80, „1.234“ → 1234). null ohne Zahl. */
export function firstNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = text(value); if (!raw) return null;
  const match = /-?\d+(?:[.,]\d+)*/.exec(raw); if (!match) return null;
  let digits = match[0];
  // Tausenderpunkt („1.234“) vs. Komma als Dezimalzeichen („1,75“): ein Punkt mit genau drei Ziffern danach und ohne Komma ist ein Tausenderpunkt
  if (/^-?\d{1,3}(\.\d{3})+$/.test(digits)) digits = digits.replace(/\./g, "");
  else digits = digits.replace(/\.(?=.*[.,])/g, "").replace(",", ".");
  const number = Number(digits);
  return Number.isFinite(number) ? number : null;
}

const pad = (value: number) => String(value).padStart(2, "0");
const validDay = (year: number, month: number, day: number) => { const date = new Date(Date.UTC(year, month - 1, day)); return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day; };

/**
 * Datum als TT.MM.JJJJ. Versteht „14.03.1952“, „14.3.52“, „14/03/1952“, „14-03-1952“, „1952-03-14“ (auch mit Uhrzeit) und ein Datum als Wert.
 * Zweistellige Jahre: bei einem Geburtsdatum (`birth`) 19xx, wenn das Jahr sonst in der Zukunft läge – sonst 20xx. null, wenn es kein gültiges Datum ist.
 */
export function germanDate(value: unknown, options: { birth?: boolean; now?: Date } = {}): string | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? `${pad(value.getDate())}.${pad(value.getMonth() + 1)}.${value.getFullYear()}` : null;
  const raw = text(value); if (!raw) return null;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(raw);
  let year: number; let month: number; let day: number;
  if (iso) { year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3]); }
  else {
    const german = /^(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{2}|\d{4})\.?$/.exec(raw);
    if (!german) return null;
    day = Number(german[1]); month = Number(german[2]); year = Number(german[3]);
    if (german[3].length === 2) {
      const now = options.now ?? new Date(); const current = now.getFullYear() % 100; const century = Math.floor(now.getFullYear() / 100) * 100;
      year = options.birth ? (year > current ? century - 100 + year : century + year) : century + year;
    }
  }
  if (!validDay(year, month, day) || year < 1900 || year > 2100) return null;
  return `${pad(day)}.${pad(month)}.${year}`;
}

const YES = /^(ja|j|yes|y|true|wahr|1|x|vorhanden)\b/i;
const NO = /^(nein|n|no|false|falsch|0)\b/i;
/** Ja/Nein aus einer Antwort („ja“, „Ja, gerne“, „yes“, „true“ → true · „nein“, „no“, „false“ → false). null, wenn es keins von beiden ist. */
export function yesNo(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  const raw = text(value); if (!raw) return null;
  if (NO.test(raw)) return false;
  if (YES.test(raw)) return true;
  return null;
}

/** Ist dieses Feld ein Geburtsdatum (für zweistellige Jahre)? Am Namen des Feldes erkannt. */
export const isBirthKey = (key: string) => /geburt|birth|dob\b|jahrgang/i.test(key);

/**
 * Wert in die Form der Regel bringen. Passt er nicht, kommt "" zurück. `key` ist der Name des Platzhalters (für Geburtsdaten).
 * Ohne Wert (leer) bleibt es leer.
 */
export function formatTemplateValue(value: unknown, format: TemplateFormat, key = "", now?: Date): string {
  if (value === null || value === undefined || text(value) === "" && typeof value !== "boolean") return "";
  switch (format) {
    case "zahl": { const number = firstNumber(value); return number === null ? "" : String(Math.round(number)); }
    case "cm": {
      const number = firstNumber(value); if (number === null || number <= 0) return "";
      // „1,75“ oder „1.75 m“ sind Meter – Menschen sind nicht kleiner als 3 cm und nicht größer als 3 m
      const centimetres = number < 3 && !/cm/i.test(text(value)) ? number * 100 : number;
      return String(Math.round(centimetres));
    }
    case "datum": return germanDate(value, { birth: isBirthKey(key), now }) ?? "";
    case "janein": { const answer = yesNo(value); return answer === null ? "" : answer ? "Ja" : "Nein"; }
    case "bool": { const answer = yesNo(value); return answer === null ? "" : answer ? "true" : "false"; }
    default: return text(value);
  }
}
