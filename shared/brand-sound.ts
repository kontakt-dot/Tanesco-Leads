/**
 * v484 – Firmennamen nach dem Klang erkennen (Wunsch vom 10.12.: „Hier sind noch ein paar Begriffe, die die KI falsch erkannt hat bei Around Home …
 * beim Wort HausKompass war es genau das gleiche. Also baut es so um, dass es anhand des Wortklangs erkannt wird.“).
 *
 * Die Abschrift schreibt, was sie hört: Aus „Aroundhome“ wird „Auer und Horn“, „Ahornthon“, „Oranthon“ oder „Euronorm“, aus „HausKompass“
 * „Haus Campus“ oder „House Compass“. Statt jede Schreibweise einzeln zu kennen, vergleicht die Software den KLANG: Jedes Wort bekommt seinen
 * Klang-Code nach der Kölner Phonetik (dem Verfahren für deutsche Aussprache – gleich klingende Wörter haben denselben Code, z. B. „Meier“,
 * „Maier“ und „Mayer“). Dann wird verglichen, wie viele Stellen des Codes sich vom Code des Firmennamens unterscheiden.
 *
 * Damit nicht jedes ähnliche Wort zählt, gilt der Klang nur dort, wo der Name stehen muss:
 *  - „Aroundhome“ in der Nähe von „telefonisch“, „meldet sich“ oder „ruft … an“ (der Satz, dass sich Aroundhome meldet),
 *  - „HausKompass“ in der Vorstellung („… von HausKompass“, „im Auftrag von …“, „hier ist … von …“).
 * Direkt vor „wird sich … melden“ (bzw. nach „im Auftrag von“) ist der Name sehr wahrscheinlich – dort reicht ein entfernterer Klang (bis zwei Stellen).
 * Anderswo im Gespräch zählt nur genau derselbe Klang-Code – sonst würden Wörter wie „Ehrenamt“ oder „Art Home“ in einem Satz mit „meldet sich“ zum Firmennamen.
 * Gemeinsam für Server und Vorschau.
 */

/** Kölner Phonetik: Klang-Code eines Wortes (nur Ziffern; „Aroundhome“ → „07626“, „HausKompass“ → „084618“). */
export function soundCode(word: string): string {
  const letters = String(word ?? "").toLowerCase().replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ß/g, "s").replace(/[^a-z]/g, "");
  if (!letters) return "";
  const codes: string[] = [];
  for (let index = 0; index < letters.length; index += 1) {
    const letter = letters[index]; const before = letters[index - 1] ?? ""; const after = letters[index + 1] ?? "";
    let code = "";
    if ("aeijouy".includes(letter)) code = "0";
    else if (letter === "h") code = "";
    else if (letter === "b") code = "1";
    else if (letter === "p") code = after === "h" ? "3" : "1";
    else if (letter === "d" || letter === "t") code = "csz".includes(after) && after ? "8" : "2";
    else if (letter === "f" || letter === "v" || letter === "w") code = "3";
    else if (letter === "g" || letter === "k" || letter === "q") code = "4";
    else if (letter === "c") {
      if (index === 0) code = "ahkloqrux".includes(after) && after ? "4" : "8";
      else code = "sz".includes(before) && before ? "8" : "ahkoqux".includes(after) && after ? "4" : "8";
    } else if (letter === "x") code = "ckq".includes(before) && before ? "8" : "48";
    else if (letter === "l") code = "5";
    else if (letter === "m" || letter === "n") code = "6";
    else if (letter === "r") code = "7";
    else if (letter === "s" || letter === "z") code = "8";
    codes.push(code);
  }
  // gleiche Ziffern direkt hintereinander zusammenfassen, danach alle „0“ außer am Anfang weglassen
  const joined = codes.join(""); let collapsed = "";
  for (const digit of joined) if (digit !== collapsed[collapsed.length - 1]) collapsed += digit;
  return collapsed.slice(0, 1) + collapsed.slice(1).replace(/0/g, "");
}

/** Wie viele Stellen zwei Codes trennen (einfügen, weglassen, austauschen – je 1). */
export function codeDistance(a: string, b: string): number {
  if (a === b) return 0; if (!a.length) return b.length; if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let row = 1; row <= a.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= b.length; column += 1) current[column] = Math.min(previous[column] + 1, current[column - 1] + 1, previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1));
    previous = current;
  }
  return previous[b.length];
}

/** v498: dazu „Wärmekraft“ (Wunsch vom 13.12.: „am Ende muss die Firma Wärmekraft genannt werden und alles, was in diesem Wortlaut ist“) – wie Aroundhome im Satz „… meldet sich bei Ihnen“ */
export type BrandKey = "aroundhome" | "hauskompass" | "waermekraft";
type Brand = { code: string; minLetters: number; /** so weit darf der Klang abweichen – überall bzw. an der Stelle, wo der Name stehen muss */ near: number; slot: number };
const BRANDS: Record<BrandKey, Brand> = {
  aroundhome: { code: wordsCode(["Aroundhome"]), minLetters: 5, near: 0, slot: 2 },
  hauskompass: { code: wordsCode(["Haus", "Kompass"]), minLetters: 7, near: 0, slot: 2 },
  waermekraft: { code: wordsCode(["Wärme", "Kraft"]), minLetters: 8, near: 0, slot: 2 },
};

/** Kleine Wörter, mit denen eine Wortgruppe weder anfängt noch aufhört („und Horn“, „Haus von“). In der Mitte dürfen sie stehen („Auer und Horn“). */
const SMALL = new Set(["und", "oder", "die", "der", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "sie", "ihnen", "ihr", "ihre", "ihren", "wir", "ich", "er", "es", "man", "bei", "mit", "von", "vom", "im", "in", "an", "am", "auf", "aus", "zu", "zum", "zur", "ist", "sind", "wird", "werden", "sich", "dann", "auch", "noch", "so", "ja", "nein", "okay", "ok", "also", "genau", "gerne", "gern", "da", "hier", "jetzt", "nicht", "nur", "schon", "mal", "denn", "doch", "wie", "was", "wer", "wo", "wenn", "dass", "weil", "als", "um", "für", "über", "unter", "nach", "vor", "bis", "frau", "herr", "hallo", "guten", "tag", "danke", "bitte"]);
/** Wörter, die selbst nie ein verhörter Firmenname sind (der Satz rund um den Namen). */
const NEVER = /^(?:telefon\w*|melde\w*|meldet|anruf\w*|anrufen|ruft|rufen|kontakt\w*|anfrage\w*|system\w*|eintragen|tragen|termin\w*|angebot\w*|kunde\w*|firma|unternehmen|photovoltaik\w*|wärmepumpe\w*|waermepumpe\w*|heizung\w*|dach\w*|jemand|niemand|einer|keiner|trotzdem|nochmal|nochmals|gleich|sofort|morgen|heute|direkt|demnächst|umgehend|kurzfristig|persönlich|zeitnah|einmal|schnell\w*|später|wieder|eventuell|vielleicht|natürlich|selbst|sicher|bestimmt|wahrscheinlich|außerdem|zuerst|zunächst|anschließend|danach|nachher|vorher|dort|mitarbeiter\w*|kolleg\w*|berater\w*|partner\w*|fachbetrieb\w*|fachfirm\w*|fachmann|fachleute|experte\w*|techniker\w*|monteur\w*|team|kundenservice|service|betrieb\w*|installateur\w*|handwerker\w*|energieberater\w*|vertrieb\w*|außendienst\w*|ansprechpartner\w*|vertreter\w*|auskunft|ausgabe\w*|ausgang|ausweis\w*|ausbau|austausch|hausbesuch\w*|hausbesitzer\w*|hauskauf|haushalt\w*|hausrat\w*|hausverwaltung\w*)$/i;
/** Ein Name nach „Herr“ oder „Frau“ ist eine Person („Herr Arendt“), nie die Firma. */
const SALUTATION = /\b(?:herr|herrn|frau)[\s,]*$/i;
/** Der Satz, in dem „Aroundhome“ stehen muss: „… wird sich telefonisch bei Ihnen melden“, „… meldet sich“, „… ruft Sie an“. */
const AROUNDHOME_AFTER = /^[\s,.-]*(?:wird|würde|werden|soll|kann|dann|auch|noch|sich|ihnen|sie|bei|telefonisch|schnellstmöglich|zeitnah|direkt|in|den|nächsten|tagen|kürze|\s)*?(?:sich\s+(?:\w+\s+){0,4}?melden|meldet\s+sich|melden\s+sich|ruft\s+(?:\w+\s+){0,3}?an|anrufen|kontaktier\w*|telefonisch)/i;
const AROUNDHOME_BEFORE = /(?:von|vom|durch|über|bei|mit|und|dass|damit|firma|unternehmen|partner|kollegen|kollegin)[\s,]*$/i;
const PHONE_NEAR = /tele(?:f|ph)on+i(?:sch|sh|ch)|meld(?:et|en|e)\b|ruf(?:t|en)?\s+(?:\w+\s+){0,3}?an\b|anruf|kontaktier/i;
/** Die Vorstellung, in der „HausKompass“ stehen muss: „… von HausKompass“, „im Auftrag von …“, „hier ist … von …“, „Firma …“. */
const HAUSKOMPASS_BEFORE = /(?:von|vom|bei|firma|unternehmen|auftrag\s+von|namen\s+von|seitens|team\s+von|hier\s+ist|hier\s+spricht)[\s,]*(?:der\s+|die\s+|dem\s+)?$/i;
const HAUSKOMPASS_AFTER = /^[\s,.-]*(?:hier|und|wir|ich|rufe|rufen|melde|melden|guten|grüß|hallo|sie|haben|hatten|wegen|bezüglich)\b/i;
const INTRO_NEAR = /\bvon\b|\bauftrag\b|\bhier ist\b|\bmein name\b|\bfirma\b|\brufe\b|\bmelde mich\b/i;

export type BrandSpot = { index: number; said: string; distance: number; slot: boolean };
/** Klang-Code mehrerer Wörter: jedes Wort für sich (ein „C“ am Wortanfang klingt wie „K“: „Haus Campus“), dann zusammen – ohne „0“ außer am Anfang. */
export function wordsCode(words: string[]): string {
  const joined = words.map((word) => soundCode(word)).join(""); let collapsed = "";
  for (const digit of joined) if (digit !== collapsed[collapsed.length - 1]) collapsed += digit;
  return collapsed.slice(0, 1) + collapsed.slice(1).replace(/0/g, "");
}
type Token = { word: string; start: number; end: number };
const tokensOf = (text: string): Token[] => { const out: Token[] = []; const scan = /[A-Za-zÄÖÜäöüß]+(?:['’][A-Za-zÄÖÜäöüß]+)?/g; let match: RegExpExecArray | null; while ((match = scan.exec(text))) out.push({ word: match[0], start: match.index, end: match.index + match[0].length }); return out; };

/**
 * Stellen, an denen der Firmenname vermutlich gesagt wird – nach dem Klang. Eine bis drei Wörter hintereinander werden verglichen
 * („Auer und Horn“ = drei Wörter). Ergebnis nach der Stelle im Text; an einer Stelle gilt die Wortgruppe mit dem nächsten Klang.
 */
export function brandSoundSpots(transcript: string, brand: BrandKey): BrandSpot[] {
  const text = String(transcript ?? ""); const target = BRANDS[brand]; const tokens = tokensOf(text);
  const candidates: Array<BrandSpot & { end: number }> = [];
  for (let first = 0; first < tokens.length; first += 1) {
    for (let size = 1; size <= 3 && first + size <= tokens.length; size += 1) {
      const group = tokens.slice(first, first + size);
      const head = group[0].word.toLowerCase(); const tail = group[group.length - 1].word.toLowerCase();
      if (SMALL.has(head) || SMALL.has(tail) || group.some((token) => NEVER.test(token.word))) continue;
      if (group.slice(1, -1).some((token) => token.word.length > 4 && !SMALL.has(token.word.toLowerCase()))) continue; // in der Mitte nur kurze Füllwörter („und“)
      if (/[.!?;:]/.test(text.slice(group[0].end, group[group.length - 1].start))) continue; // nie über das Ende eines Satzes hinweg
      if (group.map((token) => token.word).join("").length < target.minLetters) continue;
      const code = wordsCode(group.map((token) => token.word)); if (code.length < Math.max(3, target.code.length - 2)) continue;
      const distance = codeDistance(code, target.code); if (distance > target.slot) continue;
      const start = group[0].start; const end = group[group.length - 1].end;
      const before = text.slice(Math.max(0, start - 40), start); const after = text.slice(end, end + 90);
      if (SALUTATION.test(before)) continue;
      const slot = brand !== "hauskompass" ? AROUNDHOME_AFTER.test(after) || (AROUNDHOME_BEFORE.test(before) && PHONE_NEAR.test(text.slice(Math.max(0, start - 120), end + 160))) // Aroundhome und Wärmekraft: der Satz, dass sich die Firma meldet
        : HAUSKOMPASS_BEFORE.test(before) || (HAUSKOMPASS_AFTER.test(after) && INTRO_NEAR.test(text.slice(Math.max(0, start - 80), start)));
      if (distance > (slot ? target.slot : target.near)) continue;
      candidates.push({ index: start, end, said: text.slice(start, end).replace(/\s+/g, " ").trim(), distance, slot });
    }
  }
  // je Stelle die Wortgruppe mit dem nächsten Klang (bei gleichem Klang die kürzere) – Stellen überlappen sich nicht
  candidates.sort((a, b) => a.distance - b.distance || Number(b.slot) - Number(a.slot) || (a.end - a.index) - (b.end - b.index) || a.index - b.index);
  const taken: Array<BrandSpot & { end: number }> = [];
  for (const spot of candidates) if (!taken.some((item) => spot.index < item.end && item.index < spot.end)) taken.push(spot);
  return taken.sort((a, b) => a.index - b.index).map(({ end: _end, ...spot }) => spot);
}

/*
 * v528 (Auswertung der KI-Abweichungen vom 21.12. – 43-mal meinte die KI „HausKompass nicht genannt“, ein Mensch hat es gehört; dazu der Hinweis einer Agentin,
 * dass HausKompass nicht richtig erkannt wird): Bei der Vorstellung verzerrt die Abschrift den Namen oft stärker, als der Klang erlaubt – „von Hauskontakt“,
 * „vom Haustraufpass“, „von Hausfunk“, „von Hausplan Parteco“, „von Auskunft“, „… ist mein Hauskumpel“. Ein Wort mit „Haus“ (oder „House“) vorn – bzw.
 * „Auskunft“ – gleich nach „von“, „vom“, „bei“, „im Auftrag von“, „Firma“ oder „mein“ und im ersten Teil des Gesprächs gilt als HausKompass.
 * Gewöhnliche Haus-Wörter („Haushalt“, „Hausdach“, „Hausbesitzer“ …) zählen nicht, ebenso nichts, was der Kunde sagt (wo die Abschrift Sprecher kennt).
 */
const HK_INTRO_WORD = /^(?:haus|house|hause|hauß|hous)[a-zäöüß]{3,}$|^auskunft$/i;
const HK_COMMON = /^haus(?:halt|besitz|eigent|dach|nummer|verwalt|arzt|ärzt|frau|mann|männ|meister|wand|tür|tuer|anschlu|bau|tier|aufgab|ordnung|flur|kauf|bank|geld|schuh|rat|haltung|bewohn|nachbar|kost|preis|heizung|strom|wirt|gemeinschaft|typ|art|form|grund|stück|stueck|eingang|front|seite)/i;
const HK_INTRO_BEFORE = /(?:\bvon|\bvom|\bbei|auftrag\s+von|namen\s+von|\bfirma|\bmein|\bunserer?\s+firma)[\s,]*(?:der\s+|dem\s+|die\s+)?$/i;
const HK_CUSTOMER_LINE = /^\s*(?:kunde|kundin|interessent(?:in)?|anrufer(?:in)?)\s*:/i;
export function hausKompassIntroSpots(transcript: string): BrandSpot[] {
  const text = String(transcript ?? ""); const limit = Math.min(text.length, Math.max(500, Math.round(text.length * 0.25)));
  const tokens = tokensOf(text.slice(0, limit)); const out: BrandSpot[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]; if (!HK_INTRO_WORD.test(token.word) || HK_COMMON.test(token.word)) continue;
    const before = text.slice(Math.max(0, token.start - 30), token.start); if (!HK_INTRO_BEFORE.test(before) || SALUTATION.test(before)) continue;
    const lineStart = text.lastIndexOf("\n", token.start) + 1; if (HK_CUSTOMER_LINE.test(text.slice(lineStart, token.start))) continue; // der Kunde spricht
    // ein zweites Wort gehört dazu, wenn es groß geschrieben folgt und kein Füllwort ist („Hausplan Parteco“)
    const next = tokens[index + 1];
    const withNext = Boolean(next && /^[A-ZÄÖÜ]/.test(next.word) && !SMALL.has(next.word.toLowerCase()) && !NEVER.test(next.word) && /^\s{1,2}$/.test(text.slice(token.end, next.start)));
    const end = withNext ? next!.end : token.end;
    out.push({ index: token.start, said: text.slice(token.start, end).replace(/\s+/g, " ").trim(), distance: 2, slot: true });
  }
  return out;
}
