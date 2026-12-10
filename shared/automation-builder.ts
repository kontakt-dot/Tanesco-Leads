/**
 * v430 – Automatisierungsbuilder (Wunsch vom 02.12.: „ich hab dem Builder erklärt, welche Leads bzw. welcher Auslieferung er es zuordnen soll – es greift nicht, fix das“).
 * Bis v429 kannte der Builder weder die Felder für Bedingungen noch die offenen Auslieferungen: Er wählte „Auslieferung zuordnen“, ließ die Auslieferung aber
 * leer („Auslieferung wählen“) und erfand manchmal Feldnamen, die nie zutreffen. Jetzt bekommt er die echten Felder, Auslieferungen, Tags, Status und
 * Kategorien, trägt die genannte Auslieferung (bzw. Tag, Status, Kategorie) in die Aktion ein – und was er nicht eindeutig findet, bleibt leer, mit Hinweis.
 * Gemeinsam für Server und Chat-Vorschau.
 */
export type BuilderField = { key: string; label: string; options?: string[] };
export type BuilderOrder = { id: number; orderNumber: string; name: string | null; buyerName: string | null; categories: string[] };
export type BuilderContext = { fields: BuilderField[]; orders: BuilderOrder[]; tags: Array<{ id: number; name: string }>; statuses: readonly string[]; categories: Array<{ id: number; name: string }> };
export type BuilderCondition = { field: string; operator: string; value?: string };
export type BuilderConfig = Partial<Record<"orderId" | "tagId" | "status" | "categoryId", unknown>>;

/** Felder, die jede Regel prüfen kann (wie im Regel-Editor) – dazu kommen die Fachfelder der Ausgangs-Kategorie. */
export const STANDARD_RULE_FIELDS: BuilderField[] = [
  { key: "postcode", label: "PLZ" }, { key: "city", label: "Ort" }, { key: "firstName", label: "Vorname" }, { key: "lastName", label: "Nachname" },
  { key: "email", label: "E-Mail" }, { key: "phone", label: "Telefon" }, { key: "status", label: "Lead-Status" }, { key: "supplierName", label: "Lieferant (Name)" },
];
const SYNONYMS: Record<string, string> = { plz: "postcode", postleitzahl: "postcode", zip: "postcode", postalcode: "postcode", ort: "city", stadt: "city", wohnort: "city", vorname: "firstName", nachname: "lastName", name: "lastName", email: "email", mail: "email", emailadresse: "email", telefon: "phone", telefonnummer: "phone", handy: "phone", rufnummer: "phone", status: "status", leadstatus: "status", lieferant: "supplierName", lieferantenname: "supplierName", supplier: "supplierName" };
const plain = (value: string) => value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]/g, "");

/** Feldname aus dem Entwurf → Schlüssel aus der Liste (Schlüssel, Bezeichnung oder gängiges Wort wie „PLZ“); unbekannt → null. */
export function builderFieldKey(field: string, fields: BuilderField[]): string | null {
  const wanted = plain(field); if (!wanted) return null;
  const exact = fields.find((item) => item.key === field) ?? fields.find((item) => plain(item.key) === wanted) ?? fields.find((item) => plain(item.label) === wanted);
  if (exact) return exact.key;
  const synonym = SYNONYMS[wanted]; return synonym && fields.some((item) => item.key === synonym) ? synonym : null;
}

/** Text für die KI: welche Felder, Auslieferungen, Tags, Status und Kategorien es gibt – mit den IDs, die sie eintragen darf. */
export function builderContextText(context: BuilderContext): string {
  const lines = ["Felder für Bedingungen (field = Schlüssel vor dem Doppelpunkt, nur diese):", ...context.fields.map((field) => `- ${field.key}: ${field.label}${field.options?.length ? ` (Werte: ${field.options.slice(0, 12).join(", ")})` : ""}`)];
  lines.push("", "Offene Auslieferungen (für actionType lead_bestellung_zuordnen → actionConfig.orderId = ID vor dem Doppelpunkt):", ...(context.orders.length ? context.orders.map((order) => `- ${order.id}: ${order.orderNumber}${order.name ? ` · ${order.name}` : ""}${order.buyerName ? ` · Käufer ${order.buyerName}` : ""}${order.categories.length ? ` · Kategorien ${order.categories.join(", ")}` : ""}`) : ["- (keine offene Auslieferung)"]));
  lines.push("", "Tags (für lead_tags_setzen → actionConfig.tagId):", ...(context.tags.length ? context.tags.map((tag) => `- ${tag.id}: ${tag.name}`) : ["- (keine Tags)"]));
  lines.push("", `Lead-Status (für lead_status_aendern → actionConfig.status): ${context.statuses.join(", ")}`);
  lines.push("", "Lead-Kategorien (für lead_sparte_aendern oder lead_typ_duplizieren → actionConfig.categoryId):", ...context.categories.map((category) => `- ${category.id}: ${category.name}`));
  return lines.join("\n");
}
export const BUILDER_RULES_TEXT = "Regeln für den Entwurf: Für field nur Schlüssel aus der Liste. Zahlen ohne Einheit als Vergleichswert („über 140 kg“ → größer_als 140). PLZ-Gebiete als Bereich mit Operator „zwischen“, z. B. „60000|69999“ für alle PLZ, die mit 6 beginnen. Nennt der Nutzer eine Auslieferung (Nummer, Name, Käufer oder Kategorie – auch abgekürzt, z. B. „Around“ für Aroundhome), trage deren ID als actionConfig.orderId ein; nennt er einen Tag, Status oder eine Kategorie, ebenso tagId, status oder categoryId – immer nur Werte aus den Listen. Sagt er, was sonst passieren soll („wenn nicht“, „sonst“, „alle anderen“), ist das der Sonst-Zweig: falseActionType und falseActionConfig nach denselben Regeln (z. B. die andere Auslieferung). Ohne Sonst-Wunsch bleibt falseActionType leer. Passt keine oder passen mehrere gleich gut, lass den Wert weg; die Regel bleibt pausiert und wird danach geprüft.";

/** Wörter der Beschreibung (klein, Umlaute ausgeschrieben). */
const wordsOf = (text: string) => text.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").split(/[^a-z0-9]+/).filter(Boolean);
/** Nennt die Beschreibung diesen Namen? Ganzes Wort – oder abgekürzt ab 5 Buchstaben („Around“ für „Aroundhome“). */
const namesIt = (words: string[], name: string) => wordsOf(name).filter((word) => word.length >= 4 && !/^(gmbh|gbr|mbh|und|der|die|das)$/.test(word)).some((part) => words.some((word) => word === part || (word.length >= 5 && part.startsWith(word))));
/** Auslieferung aus der Beschreibung, wenn die KI keine (gültige) gewählt hat: Nummer, Name oder Käufer – nur wenn genau eine passt. */
export function orderFromDescription(description: string, orders: BuilderOrder[], sourceCategory?: string | null): BuilderOrder | null {
  const text = plain(description); const words = wordsOf(description);
  const byNumber = orders.filter((order) => order.orderNumber && text.includes(plain(order.orderNumber))); if (byNumber.length === 1) return byNumber[0];
  const byName = orders.filter((order) => order.name && plain(order.name).length >= 4 && text.includes(plain(order.name))); if (byName.length === 1) return byName[0];
  const byBuyer = orders.filter((order) => order.buyerName && namesIt(words, order.buyerName));
  if (byBuyer.length === 1) return byBuyer[0];
  const fitting = byBuyer.filter((order) => sourceCategory && order.categories.some((name) => plain(name) === plain(sourceCategory))); if (fitting.length === 1) return fitting[0];
  return null;
}
/** Wo beginnt in der Beschreibung der Sonst-Teil („wenn nicht“, „sonst“, „ansonsten“, „alle anderen“ …)? */
export function splitOtherwise(description: string): { then: string; otherwise: string | null } {
  const match = /\b(wenn nicht|falls nicht|sonst|ansonsten|andernfalls|alle anderen|alle übrigen|den rest|der rest)\b/i.exec(description);
  return match ? { then: description.slice(0, match.index), otherwise: description.slice(match.index) } : { then: description, otherwise: null };
}
/** Zahl-Bedingung aus der Beschreibung („über 140 kg“) – Feld über Einheit oder Stichwort; nur wenn ein passendes Feld da ist. Für die Vorschau ohne KI. */
export function numericConditionFrom(description: string, fields: BuilderField[]): BuilderCondition | null {
  const match = /(über|mehr als|größer als|groesser als|ab|unter|weniger als|kleiner als|bis)\s+(\d+(?:[.,]\d+)?)\s*([a-zäöüß²]*)/i.exec(description); if (!match) return null;
  const operator = /über|mehr|größer|groesser/i.test(match[1]) ? "größer_als" : /^ab$/i.test(match[1]) ? "größer_gleich" : /^bis$/i.test(match[1]) ? "kleiner_gleich" : "kleiner_als";
  const hint = `${match[3]} ${description}`.toLowerCase();
  const stems = [[/\bkg\b|wieg|gewicht/, "gewicht"], [/kwh|verbrauch/, "verbrauch"], [/m²|qm|quadratmeter|fläche|flaeche/, "flaech"], [/jahr|alter|baujahr/, "jahr"], [/€|euro|preis|budget/, "preis"]] as const;
  for (const [test, stem] of stems) if (test.test(hint)) { const field = fields.find((item) => plain(item.key).includes(stem) || plain(item.label).includes(stem)); if (field) return { field: field.key, operator, value: match[2].replace(",", ".") }; }
  return null;
}

/** Eine Aktion (Dann- oder Sonst-Zweig) fertig machen: Auslieferung, Tag, Status oder Kategorie nur aus den Listen – sonst aus dem passenden Teil der Beschreibung. */
function finishAction(actionType: string, config: BuilderConfig, context: BuilderContext, text: string, sourceCategory: string | null | undefined, branch: string, notes: string[]): Record<string, string> {
  const out: Record<string, string> = {}; const where = branch ? ` (${branch})` : "";
  if (actionType === "lead_bestellung_zuordnen") {
    const wanted = String(config.orderId ?? "").trim();
    const chosen = context.orders.find((order) => String(order.id) === wanted) ?? context.orders.find((order) => wanted && plain(order.orderNumber) === plain(wanted)) ?? orderFromDescription(text, context.orders, sourceCategory);
    if (chosen) out.orderId = String(chosen.id);
    // v441: Nimmt die Auslieferung Leads der Ausgangs-Kategorie gar nicht, greift die Regel nie – gleich sagen
    if (chosen && sourceCategory && chosen.categories.length && !chosen.categories.some((name) => plain(name) === plain(sourceCategory))) notes.push(`Die Auslieferung ${chosen.orderNumber}${where} nimmt keine Leads der Kategorie „${sourceCategory}“ (nur ${chosen.categories.join(", ")}) – bitte dort die Kategorie ergänzen oder eine andere Auslieferung wählen.`);
    if (!chosen) notes.push(context.orders.length ? `Welche Auslieferung${where}? Der Builder hat keine eindeutig gefunden – bitte in der Regel unter „Offene Auslieferung“ wählen.` : "Es gibt noch keine offene Auslieferung – bitte zuerst eine anlegen und dann in der Regel wählen.");
  }
  if (actionType === "lead_tags_setzen") {
    const wanted = String(config.tagId ?? "").trim(); const named = context.tags.filter((item) => plain(item.name).length >= 3 && plain(text).includes(plain(item.name)));
    const tag = context.tags.find((item) => String(item.id) === wanted) ?? context.tags.find((item) => wanted && plain(item.name) === plain(wanted)) ?? (named.length === 1 ? named[0] : null);
    if (tag) out.tagId = String(tag.id); else notes.push(`Welcher Tag${where}? Bitte in der Regel wählen.`);
  }
  if (actionType === "lead_status_aendern") {
    const wanted = String(config.status ?? "").trim(); const status = context.statuses.find((item) => item === wanted) ?? context.statuses.find((item) => wanted && plain(item) === plain(wanted));
    if (status) out.status = status; else notes.push(`Welcher Status${where}? Bitte in der Regel wählen.`);
  }
  if (actionType === "lead_sparte_aendern" || actionType === "lead_typ_duplizieren") {
    const wanted = String(config.categoryId ?? "").trim(); const category = context.categories.find((item) => String(item.id) === wanted) ?? context.categories.find((item) => wanted && plain(item.name) === plain(wanted));
    if (category) out.categoryId = String(category.id); // sonst gilt die Ziel-Kategorie der Regel
  }
  return out;
}
/**
 * Den Entwurf der KI prüfen und fertig machen: Felder auf echte Schlüssel bringen („PLZ“ → postcode, „6xxxx“ → 60000|69999), die Auslieferung (Tag, Status,
 * Kategorie) nur aus den Listen übernehmen – sonst aus der Beschreibung, wenn genau eine passt (für den Sonst-Zweig aus dem Teil nach „wenn nicht“/„sonst“).
 * `notes` sagt, was der Nutzer noch prüfen oder wählen muss.
 */
export function finishBuilderDraft(draft: { actionType: string; conditions: BuilderCondition[]; actionConfig?: BuilderConfig | null; falseActionType?: string | null; falseActionConfig?: BuilderConfig | null }, context: BuilderContext, description: string, sourceCategory?: string | null): { conditions: BuilderCondition[]; actionConfig: Record<string, string>; falseActionType: string | null; falseActionConfig: Record<string, string> | null; notes: string[] } {
  const notes: string[] = [];
  const conditions = draft.conditions.map((condition) => {
    const key = builderFieldKey(condition.field, context.fields); const field = key ?? condition.field;
    if (!key) notes.push(`Das Feld „${condition.field}“ gibt es nicht – bitte in der Bedingung ein Feld aus der Liste wählen.`);
    const prefix = field === "postcode" ? /^(\d{1,4})[x*]*$/i.exec((condition.value ?? "").replace(/\s+/g, "")) : null;
    if (prefix && (condition.operator === "enthält" || (condition.operator === "gleich" && /[x*]/i.test(condition.value ?? "")))) { const digits = prefix[1]; return { field, operator: "zwischen", value: `${digits.padEnd(5, "0")}|${digits.padEnd(5, "9")}` }; }
    return { ...condition, field };
  });
  const parts = splitOtherwise(description); const otherwise = draft.falseActionType || null;
  const actionConfig = finishAction(draft.actionType, draft.actionConfig ?? {}, context, otherwise && parts.otherwise ? parts.then : description, sourceCategory, otherwise ? "wenn die Bedingung zutrifft" : "", notes);
  const falseActionConfig = otherwise ? finishAction(otherwise, draft.falseActionConfig ?? {}, context, parts.otherwise ?? description, sourceCategory, "sonst", notes) : null;
  if (otherwise && !conditions.length) notes.push("Für „sonst“ braucht die Regel eine Bedingung – bitte unter „Bedingungen“ ergänzen.");
  return { conditions, actionConfig, falseActionType: otherwise, falseActionConfig, notes: Array.from(new Set(notes)) };
}
