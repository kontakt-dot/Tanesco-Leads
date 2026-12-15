/**
 * v515 (Wunsch vom 15.12.: Umlaute in Feldnamen – „groesse“ statt „gr_e“): Umlaute und ß werden beim Bilden eines Feldnamens umgeschrieben
 * (ä → ae, ö → oe, ü → ue, ß → ss), statt zu verschwinden. Bis v514 wurde aus „Größe“ der Feldname „gr_e“ – Käufer wie ergoflix erwarten „groesse“.
 */
export function transliterateUmlauts(value: string) {
  return value.replace(/Ä/g, "Ae").replace(/Ö/g, "Oe").replace(/Ü/g, "Ue").replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/ẞ/g, "SS");
}
/** Feldname aus einer Bezeichnung: klein, Umlaute umgeschrieben, alles andere zu „_“ („Gewicht (kg)“ → „gewicht_kg“, „Größe“ → „groesse“). */
export function fieldKeyFromText(value: string) {
  return transliterateUmlauts(value).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}
/** Beim Eintippen eines Feldnamens: Umlaute umschreiben, sonst nur a–z, 0–9 und „_“ (wie bisher, ohne Kürzen). */
export function typedFieldKey(value: string) {
  return transliterateUmlauts(value).toLowerCase().replace(/[^a-z0-9_]/g, "_");
}
