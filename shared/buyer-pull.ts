/**
 * v487 – Abholen per Schnittstelle (Wunsch vom 11.12., Wärmekraft): Der Käufer holt seine Leads selbst ab. Hier steht, was ein abgeholter Lead enthält –
 * dieselbe Grundlage wie bei einer Schnittstelle zum Käufer (leadTemplateValues: ohne Gespräch, Aufnahme, Opt-in und Agenten).
 * Server und Vorschau nutzen dieselbe Datei.
 */
export const BUYER_PULL_SCOPE = "buyer:leads";
export const BUYER_PULL_TOKEN_PREFIX = "Käufer-Token #";
export const BUYER_PULL_PATH = "/api/v1/buyer/leads";
export const BUYER_PULL_DEFAULT_LIMIT = 50;
export const BUYER_PULL_MAX_LIMIT = 100;
/** Höchstens so viele Abrufe je Minute und Token. */
export const BUYER_PULL_RATE = 60;
/** Gehört dieser Token zum Abholen per Schnittstelle (Käufer-Token)? */
export const isBuyerPullToken = (scopes: unknown) => Array.isArray(scopes) && scopes.includes(BUYER_PULL_SCOPE);
export const clampPullLimit = (value: unknown) => { const number = Math.floor(Number(value)); return Number.isFinite(number) && number > 0 ? Math.min(number, BUYER_PULL_MAX_LIMIT) : BUYER_PULL_DEFAULT_LIMIT; };

export type BuyerPullItem = {
  delivery_id: number; lead_id: string; lead_number: number; delivered_at: string; category: string | null; price_net: string;
  /** „duplicate“ / „reclaimed“: schon zurückgemeldet – null: offen */
  reported: "duplicate" | "reclaimed" | null;
  /** v488: true = erfundener Testlead aus dem Testmodus (?test=1) – nie berechnet, nie gespeichert; echte Leads: false */
  test: boolean;
  salutation: string; first_name: string; last_name: string; email: string; phone: string;
  street: string; house_number: string; postal_code: string; city: string; country_code: string;
  /** die Angaben des Interessenten (z. B. Gebäudetyp, Heizung, Projektstart) – Feldnamen wie in der Lead-Kategorie */
  answers: Record<string, string>;
};

/** Felder, die schon oben stehen – sie stehen nicht noch einmal unter „answers“. */
const TOP_LEVEL = new Set(["salutation", "anrede", "street", "strasse", "straße", "house_number", "hausnummer", "first_name", "firstname", "vorname", "last_name", "lastname", "nachname", "email", "e-mail", "phone", "telefon", "postal_code", "postcode", "plz", "city", "ort", "country", "country_code"]);
const text = (value: unknown) => value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);

export function buyerPullItem(input: { deliveryId: number; deliveredAt: Date | string; price: unknown; categoryName: string | null; reported: "duplicate" | "reclaimed" | null; values: Record<string, unknown>; /** v488: Testlead (?test=1) */ test?: boolean }): BuyerPullItem {
  const values = input.values;
  const answers: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    if (!key.startsWith("custom_data.")) continue;
    const name = key.slice("custom_data.".length); if (!name || TOP_LEVEL.has(name.toLowerCase())) continue;
    const shown = text(value).trim(); if (shown) answers[name] = shown;
  }
  const street = text(values.street_name).trim() || text(values.street).trim();
  return {
    delivery_id: input.deliveryId, lead_id: text(values.lead_id), lead_number: Number(values.lead_number) || 0,
    delivered_at: new Date(input.deliveredAt).toISOString(), category: input.categoryName, price_net: Number(input.price ?? 0).toFixed(2), reported: input.reported, test: input.test === true,
    salutation: text(values.salutation), first_name: text(values.first_name), last_name: text(values.last_name), email: text(values.email), phone: text(values.phone),
    street, house_number: text(values.house_number), postal_code: text(values.postal_code), city: text(values.city), country_code: text(values.country_code) || "DE",
    answers,
  };
}

/**
 * v516 (Wunsch vom 16.12., 10:22 – Wärmekraft schickt eine eigene Eingangs-Adresse: Leads per Push statt Abholen): Vorlage „wie beim Abholen“ für die
 * Schnittstelle zu einem Käufer. Steht in der Vorlage nur dieser Platzhalter, baut die Software den Body selbst – genau wie einen Eintrag beim Abholen
 * (lead_id, lead_number, delivered_at, category, price_net, test, Kontakt mit Straße und Hausnummer, „answers“). Nur delivery_id und reported fehlen: die gibt
 * es nur beim Abholen. So muss die IT eines Käufers, die das Abholen schon kennt, nichts umbauen. Nie dabei: Gespräch, Aufnahme, Agent, Einwilligung
 * (dieselben Werte wie beim Abholen: leadTemplateValues).
 */
export const PULL_FORMAT_TEMPLATE = "{{lead_wie_beim_abholen}}";
export const isPullFormatTemplate = (template: string | null | undefined) => (template ?? "").trim() === PULL_FORMAT_TEMPLATE;
export type BuyerPushItem = Omit<BuyerPullItem, "delivery_id" | "reported">;
/** Ein Lead für den Push „wie beim Abholen“ – aus denselben Werten wie jede Schnittstelle (Preis aus der Auslieferung, Testlead: test true). */
export function buyerPushItem(values: Record<string, unknown>, now = new Date()): BuyerPushItem {
  const category = typeof values.lead_type === "string" && values.lead_type.trim() ? values.lead_type : null;
  const { delivery_id: _delivery, reported: _reported, ...item } = buyerPullItem({ deliveryId: 0, deliveredAt: now, price: values.unit_price ?? 0, categoryName: category, reported: null, values, test: values.test === true });
  const { test: _testMark, ...answers } = item.answers; // die Kennzeichnung des Testleads steht oben („test“), nicht unter den Antworten
  return { ...item, answers };
}

/*
 * v488 – Testleads zum Abholen (Wunsch vom 11.12.: „Wir brauchen da Testleads auch für die“): Hängt der Käufer „?test=1“ an die Adresse, bekommt er
 * drei erfundene Leads – mit den Feldern seiner Lead-Kategorie, so wie ein echter Lead aussieht, aber mit test: true. Nichts wird berechnet, nichts
 * gespeichert, an der Auslieferung ändert sich nichts. Dubletten-Meldung im Testmodus (…/duplicate?test=1): Lead 1 und 2 antworten wie ein echter
 * Lead, Lead 3 ist schon als Dublette gemeldet (409) – so lassen sich beide Antworten ausprobieren.
 */
export const BUYER_PULL_TEST_PARAM = "test";
/** Wie viele Testleads der Testmodus liefert. */
export const BUYER_PULL_TEST_COUNT = 3;
/** „?test=1“ (auch true, ja, yes) – Testmodus. */
export const isBuyerPullTest = (value: unknown) => /^(1|true|ja|yes)$/i.test(String(Array.isArray(value) ? value[0] : value ?? "").trim());

/** Die erfundenen Personen der Testleads – Telefonnummern mit „0“ nach der Vorwahl gibt es nicht, E-Mails nur unter example.com. */
export const BUYER_TEST_PEOPLE: ReadonlyArray<{ salutation: string; firstName: string; lastName: string; email: string; phone: string; street: string; postcode: string; city: string; minutesAgo: number; reported: "duplicate" | null }> = [
  { salutation: "Herr", firstName: "Max", lastName: "Mustermann", email: "max.mustermann@example.com", phone: "+49 69 00000001", street: "Musterstraße 1", postcode: "60311", city: "Frankfurt am Main", minutesAgo: 30, reported: null },
  { salutation: "Frau", firstName: "Erika", lastName: "Mustermann", email: "erika.mustermann@example.com", phone: "+49 6151 00000002", street: "Beispielweg 12a", postcode: "64283", city: "Darmstadt", minutesAgo: 20, reported: null },
  { salutation: "Herr", firstName: "Jonas", lastName: "Beispiel", email: "jonas.beispiel@example.com", phone: "+49 621 00000003", street: "Testallee 7", postcode: "68159", city: "Mannheim", minutesAgo: 10, reported: "duplicate" },
];
/** Kennung eines Testleads („TEST-1“ …) – die Nummer (lead_number) ist 1, 2, 3. */
export const buyerTestLeadId = (number: number) => `TEST-${number}`;

/** Eine Seite aus fertigen Leads (Testmodus): wie beim echten Abholen – nach delivery_id, älteste zuerst, `after` und `limit`. */
export function pageBuyerItems(items: readonly BuyerPullItem[], input: { after?: unknown; limit?: unknown }) {
  const after = Math.max(0, Math.floor(Number(input.after) || 0)); const limit = clampPullLimit(input.limit);
  const open = items.filter((item) => item.delivery_id > after).sort((a, b) => a.delivery_id - b.delivery_id);
  const page = open.slice(0, limit);
  return { leads: page, next_after: page.length ? page[page.length - 1].delivery_id : after, has_more: open.length > limit };
}

/** Testlead zur Angabe im Pfad (…/<lead_id>/duplicate): Nummer (1, 2, 3) oder Kennung („TEST-1“, Groß-/Kleinschreibung egal). */
export function findBuyerTestItem(items: readonly BuyerPullItem[], key: string) {
  const wanted = key.trim(); if (!wanted) return undefined;
  return /^\d+$/.test(wanted) ? items.find((item) => item.lead_number === Number(wanted)) : items.find((item) => item.lead_id.toLowerCase() === wanted.toLowerCase());
}
