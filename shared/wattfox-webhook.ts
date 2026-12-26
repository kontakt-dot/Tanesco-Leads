/**
 * WattFox meldet zurück – über die Webhooks im WattFox-Partnerportal (seit v402).
 *
 * Im Portal unter Integrationen → Webhooks gibt es vier Reiter:
 *  - Ziel-Konfigurationen: WOHIN WattFox ruft („Tracking-URL“, Connector type GET) und welche Felder es mitschickt. Den Wert jedes
 *    Feldes wählt man aus einer Liste (Order ID #{ORDER_ID}, Conversion status #{CONVERSION_STATUS}, Commission amount #{COMM_AMOUNT},
 *    Timestamp #{TIME_STAMP}, Note #{CONVERSION_NOTE} …) – so steht es im Portal (Bild vom 30.11.2026, v403).
 *  - Regeln: WANN eine Ziel-Konfiguration aufgerufen wird – Zustellungsart „Serverseite“, Werbefläche und Advertiser „Alle“.
 *  - Ersetzungen: Werte umschreiben (z. B. einen Status-Code in ein Wort). Meist nicht nötig.
 *  - Logs: jeder Aufruf mit der Antwort (200 OK = bei uns angekommen).
 *
 * Die Software gibt die Adresse mit leeren Feldern vor (bestell_id, status, provision, zeitpunkt, grund). Beim Einfügen zeigt WattFox
 * die Felder unter „Parameter“; man wählt nur noch den passenden Wert. Gelesen werden auch andere übliche Feldnamen – auch die der
 * Verbindung zu Leadfy (order, status, note, amount, ts) –, damit eine kopierte Ziel-Konfiguration ebenso funktioniert.
 * Leadfy erkennt die Leads nur über die Order ID: Das ist die Nummer, die WattFox beim Senden zurückgibt (wf_leadid) – bei uns die
 * Partner-Referenz bzw. „Nummer beim Käufer“ im Lead-Log.
 */

/**
 * So zählt die Software einen Status von WattFox. „unknown“ zählt wie offen – die Liste zeigt ihn, damit man ihn zuordnen kann.
 * Seit v406 dieselben Wörter wie überall im Reiter „Plattformen“ (Offen, Validiert – bis v558 „Anerkannt“ –, Ausgezahlt, Storniert) – groß geschrieben wie dort.
 */
export type WattfoxKind = "open" | "confirmed" | "paid" | "cancelled" | "unknown";
export const WATTFOX_KIND: Record<WattfoxKind, { label: string; tone: "good" | "bad" | "calm" | "warn" }> = {
  open: { label: "Offen", tone: "calm" },
  confirmed: { label: "Validiert", tone: "good" },
  paid: { label: "Ausgezahlt", tone: "good" },
  cancelled: { label: "Storniert", tone: "bad" },
  unknown: { label: "Unbekannt – zählt als offen", tone: "warn" },
};
/** Status der Transaktion in der Statistik: anerkannt (auch ausgezahlt), storniert oder offen (auch unbekannt). */
export const wattfoxTxStatus = (kind: WattfoxKind): "open" | "confirmed" | "cancelled" => (kind === "confirmed" || kind === "paid" ? "confirmed" : kind === "cancelled" ? "cancelled" : "open");

/**
 * Die Felder der Adresse – in dieser Reihenfolge stehen sie in der Ziel-Konfiguration bei WattFox. `placeholder` und `code` sind
 * genau die Einträge der Auswahlliste im WattFox-Portal (seit v403; vorher geraten: Bestell-ID, Status, Provision …).
 */
export type WattfoxField = { key: string; placeholder: string; code: string; need: "Pflicht" | "Wichtig" | "Gut zu haben"; what: string };
export const WATTFOX_WEBHOOK_FIELDS: WattfoxField[] = [
  { key: "bestell_id", placeholder: "Order ID", code: "#{ORDER_ID}", need: "Pflicht", what: "die Nummer des Leads bei WattFox – daran erkennt die Software den Lead" },
  { key: "status", placeholder: "Conversion status", code: "#{CONVERSION_STATUS}", need: "Pflicht", what: "offen, bestätigt, abgelehnt …" },
  { key: "provision", placeholder: "Commission amount", code: "#{COMM_AMOUNT}", need: "Wichtig", what: "was WattFox für den Lead zahlt" },
  { key: "zeitpunkt", placeholder: "Timestamp", code: "#{TIME_STAMP}", need: "Gut zu haben", what: "Zeitpunkt der Bestellung – gilt der erste, der ankommt" },
  { key: "grund", placeholder: "Note", code: "#{CONVERSION_NOTE}", need: "Gut zu haben", what: "Hinweis von WattFox, z. B. warum abgelehnt" },
];

/** Die Schritte im WattFox-Partnerportal – so stehen sie auch auf der Karte im Reiter „Plattformen“. */
export const WATTFOX_PORTAL_STEPS: Array<{ title: string; text: string }> = [
  { title: "Adresse kopieren", text: "Klick auf „Adresse kopieren“. Die Adresse enthält schon die fünf Felder, die WattFox füllen soll." },
  { title: "Ziel-Konfiguration anlegen", text: "Im WattFox-Partnerportal: Integrationen → Webhooks → Reiter „Ziel-Konfigurationen“ → „+“. Name zum Beispiel „Tanesco Leads“, Connector type „GET“, bei „Tracking-URL“ die Adresse einfügen. Unter „Parameter“ stehen dann die fünf Felder." },
  { title: "Werte auswählen", text: "Wähl bei jedem Feld rechts den passenden Wert aus der Liste: bestell_id → „Order ID“, status → „Conversion status“, provision → „Commission amount“, zeitpunkt → „Timestamp“, grund → „Note“ (siehe Tabelle). Speichern." },
  // v404: WattFox erlaubt nur eine aktive Regel für dieselbe Werbefläche, denselben Advertiser, dasselbe Conversion-Target und dieselbe
  // Tracking-Kategorie (Fehlermeldung im Portal vom 30.11.2026). Gibt es schon eine Regel mit „Alle“, wird sie umgestellt – nicht verdoppelt.
  { title: "Regel umstellen oder anlegen", text: "Reiter „Regeln“. Gibt es schon eine aktive Regel mit Werbefläche und Advertiser „Alle“ (zum Beispiel für eine andere Software), bearbeite diese und wähl als Ziel-Konfiguration „Tanesco Leads“ – WattFox erlaubt nur eine aktive Regel für dieselben Einstellungen. Sonst „Regel anlegen“: Name zum Beispiel „Tanesco Leads“, Ziel-Konfiguration „Tanesco Leads“, Ersetzungen leer lassen, Zustellungsart „Serverseite“, Werbefläche und Advertiser „Alle“. Speichern und einschalten." },
  { title: "Prüfen", text: "Sobald sich bei einer Bestellung etwas ändert, ruft WattFox die Adresse auf. Bei WattFox unter „Logs“ steht dann „200 OK“ – und hier erscheint die Meldung in der Liste." },
];
/** So liest die Software den Status – als Legende neben der Anleitung. */
export const WATTFOX_STATUS_LEGEND: Array<{ from: string; kind: WattfoxKind }> = [
  { from: "Offen", kind: "open" },
  { from: "Bestätigt oder Genehmigt", kind: "confirmed" },
  { from: "Ausgezahlt oder Bezahlt", kind: "paid" },
  { from: "Abgelehnt oder Storniert", kind: "cancelled" },
];

/** Adresse für WattFox mit den leeren Feldern – WattFox zeigt sie beim Einfügen in „Tracking-URL“ unter „Parameter“. */
export function wattfoxWebhookAddress(trackingUrl: string): string {
  const base = trackingUrl.trim(); if (!base) return "";
  return `${base}${base.includes("?") ? "&" : "?"}${WATTFOX_WEBHOOK_FIELDS.map((field) => `${field.key}=`).join("&")}`;
}
/** Die Adresse zum Zeigen: Der geheime Teil steht nur gekürzt da (kopiert wird die ganze Adresse). */
export function maskWattfoxAddress(address: string): string {
  return address.replace(/(\/api\/partner\/wattfox\/)([^/?#]+)/, (_match, path: string, token: string) => `${path}••••••••${token.slice(-4)}`);
}

/* ------------------------------------------------------------------ Werte lesen */

/** Schlüssel vergleichbar machen: klein, „-“ und Leerzeichen wie „_“ („Bestell-ID“ → „bestell_id“). */
const normalizeKey = (key: string) => key.toLowerCase().trim().replace(/[\s-]+/g, "_").replace(/[^a-z0-9_]/g, "");
/** Ein Platzhalter, den WattFox nicht ersetzt hat („#{ORDER_ID}“, „{status}“ …), oder ein Leerwert zählt als leer. */
const LEFTOVER = /^(#\{[^}]*\}|\$\{[^}]*\}|\{\{?\s*[\w .:-]+\s*\}?\}|\[[\w .:-]+\]|%[\w.:-]+%|null|undefined|none|n\/a|-+)$/i;
export function cleanValue(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : typeof value === "number" && Number.isFinite(value) ? String(value) : typeof value === "boolean" ? String(value) : "";
  return text && !LEFTOVER.test(text) ? text : "";
}

/**
 * Was gespeichert wird: höchstens 40 Felder, jedes höchstens 500 Zeichen. Felder, die nach Zugangsdaten aussehen, gehen nicht in die
 * Datenbank. Verschachteltes wird als Text gekürzt.
 */
export function cleanCallbackParams(params: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawKey, value] of Object.entries(params ?? {})) {
    if (Object.keys(out).length >= 40) break;
    const key = rawKey.trim().slice(0, 60); if (!key || /token|secret|passw|api_?key|authorization|signature|^(key|auth|sig|pwd)$/i.test(key)) continue; // v403: auch „key“ (so heißt der Schlüssel bei Leadfy)
    const text = value !== null && typeof value === "object" ? (() => { try { return JSON.stringify(value); } catch { return ""; } })() : typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : "";
    out[key] = text.slice(0, 500);
  }
  return out;
}

const ALIASES = {
  order: ["bestell_id", "bestellid", "bestellnummer", "bestell_nr", "order", "order_id", "orderid", "order_number", "ordernumber", "transaction_id", "transactionid", "conversion_id", "conversionid"],
  reference: ["wf_leadid", "leadid", "uuid", "id", "reference", "referenz", "partner_reference"],
  ourLead: ["lead_id", "external_id", "publisher_lead_id", "lead_public_id", "sub_id", "subid"],
  leadNumber: ["lead_number", "lead_nr", "leadnummer"],
  status: ["status", "state", "conversion_status", "transaction_status", "zustand", "event"],
  reason: ["grund", "ablehnungsgrund", "stornogrund", "reason", "reason_text", "reason_code", "code", "cancel_reason", "cancellation_reason", "note", "kommentar", "comment", "bemerkung"],
  commission: ["provision", "commission", "amount", "betrag", "payout", "verguetung", "vergtung", "publisher_commission", "commission_amount"],
  at: ["zeitpunkt", "datum", "date", "conversion_date", "conversion_time", "created_at", "transaction_date", "order_date", "bestelldatum"],
  statusAt: ["ts", "timestamp", "status_date", "processed_at", "updated_at"],
  category: ["sparte", "kategorie", "category", "product", "produkt", "conversion_target", "target", "tracking_category", "trackingkategorie", "vertical"],
  subId: ["sub_id", "subid", "publisher_sub_id", "subid1"],
  campaign: ["kampagne", "campaign", "campaign_name", "advertiser", "werbemittel"],
  cancelled: ["cancelled", "canceled", "storniert"],
} as const;

/** Geld aus Text: „45,00“, „45.00“, „1.234,56 €“, „1,234.56“ – sonst leer. */
export function parseAmount(value: unknown): number | null {
  let raw = cleanValue(value).replace(/[^\d,.-]/g, ""); if (!/\d/.test(raw)) return null;
  const comma = raw.lastIndexOf(","); const dot = raw.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) raw = comma > dot ? raw.replace(/\./g, "").replace(",", ".") : raw.replace(/,/g, "");
  else if (comma >= 0) raw = (raw.match(/,/g) ?? []).length > 1 ? raw.replace(/,/g, "") : raw.replace(",", ".");
  else if ((raw.match(/\./g) ?? []).length > 1) raw = raw.replace(/\./g, "");
  const amount = Number(raw); return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : null;
}

/** Zeitpunkt in deutscher Zeit (Europe/Berlin) → Date. */
function berlinTime(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date | null {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s); if (Number.isNaN(guess)) return null;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(guess));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const shown = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return new Date(guess - (shown - guess));
}
/** Datum aus Text: Sekunden oder Millisekunden seit 1970, „30.11.2026 14:05“, „2026-11-30 14:05“ (deutsche Zeit) oder ISO mit Zone. */
export function parseWhen(value: unknown): Date | null {
  const text = cleanValue(value); if (!text) return null;
  let at: Date | null = null;
  if (/^\d{9,11}$/.test(text)) at = new Date(Number(text) * 1000);
  else if (/^\d{12,14}$/.test(text)) at = new Date(Number(text));
  else {
    const german = text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    const plain = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$/);
    if (german) at = berlinTime(Number(german[3]), Number(german[2]), Number(german[1]), Number(german[4] ?? 0), Number(german[5] ?? 0), Number(german[6] ?? 0));
    else if (plain) at = berlinTime(Number(plain[1]), Number(plain[2]), Number(plain[3]), Number(plain[4] ?? 0), Number(plain[5] ?? 0), Number(plain[6] ?? 0));
    else { const parsed = new Date(text); at = Number.isNaN(parsed.getTime()) ? null : parsed; }
  }
  if (!at || Number.isNaN(at.getTime())) return null;
  const year = at.getUTCFullYear(); return year >= 2000 && year <= 2100 ? at : null;
}

const fold = (text: string) => text.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[\s_-]+/g, " ").trim();
const CANCEL = /storn|cancel|abgelehnt|ablehn|reject|declin|denied|\bdeny|widerruf|zurueckgezogen|ungueltig|invalid|verworfen|refus|duplicat|dublett|fraud|betrug|\bvoid/;
const NEGATED = /\b(nicht|not|kein|keine)\b|\bun(confirmed|approved|bestaetigt|paid|bezahlt)\b/;
const PAID = /ausgezahlt|ausbezahlt|bezahlt|\bpaid\b|payout|abgerechnet|verguetet|gutgeschrieben/;
const CONFIRMED = /bestaetigt|genehmigt|freigegeben|akzeptiert|angenommen|approv|confirm|accept|\bvalid|qualif|verkauft|\bsold\b|success|erfolgreich|\bwon\b|gewonnen|\bclosed\b|abgeschlossen|\bok\b|positiv/;
const OPEN = /\boffen\b|\bopen\b|pending|wartend|ausstehend|\bneu\b|\bnew\b|pruef|review|\bhold\b|vorgemerkt|registriert|registered|\bcreated\b|angelegt|eingegangen|received|tracked|bearbeitung|in progress|processing/;
/** Status von WattFox → offen, anerkannt, ausgezahlt, storniert oder unbekannt. Deutsch und Englisch, groß oder klein. */
export function wattfoxStatusKind(status: string): WattfoxKind {
  const text = fold(cleanValue(status)); if (!text) return "unknown";
  if (NEGATED.test(text) && (CONFIRMED.test(text) || PAID.test(text))) return "unknown";
  if (CANCEL.test(text)) return "cancelled";
  if (PAID.test(text)) return "paid";
  if (CONFIRMED.test(text)) return "confirmed";
  if (OPEN.test(text)) return "open";
  return "unknown";
}

export type WattfoxCallback = {
  /** Bestell-ID bei WattFox – die Nummer der Transaktion */ order: string;
  /** Nummern, unter denen WattFox den Lead kennt (Bestell-ID, WattFox-Lead-Nummer …) – zum Vergleich mit der Partner-Referenz des Leads */ references: string[];
  /** unsere Lead-Nummer (öffentlich), falls WattFox sie mitschickt */ ourLeadIds: string[]; leadNumber: number | null;
  status: string; reason: string; kind: WattfoxKind; commission: number | null;
  /** Zeitpunkt der Bestellung · Zeitpunkt des Status (ältere Tracking-URL: ts/timestamp) */ at: Date | null; statusAt: Date | null;
  category: string; subId: string; campaign: string;
};
/** Einen Aufruf von WattFox lesen – egal, ob die Felder „bestell_id“, „order“ oder „order_id“ heißen. */
export function readWattfoxCallback(params: Record<string, unknown>): WattfoxCallback {
  const values = new Map<string, string>();
  for (const [key, value] of Object.entries(params ?? {})) { const name = normalizeKey(key); const text = cleanValue(value); if (name && text && !values.has(name)) values.set(name, text); }
  const first = (keys: readonly string[]) => { for (const key of keys) { const value = values.get(key); if (value) return value; } return ""; };
  const all = (keys: readonly string[]) => Array.from(new Set(keys.map((key) => values.get(key) ?? "").filter(Boolean)));
  const order = first(ALIASES.order).slice(0, 160); const status = first(ALIASES.status).slice(0, 80); const reason = first(ALIASES.reason).slice(0, 255);
  let kind = wattfoxStatusKind(status);
  const flagged = /^(1|true|ja|yes)$/i.test(first(ALIASES.cancelled));
  if (kind === "unknown" && (flagged || CANCEL.test(fold(reason)))) kind = "cancelled";
  const leadNumber = Number(first(ALIASES.leadNumber));
  return {
    order, references: Array.from(new Set([order, ...all(ALIASES.reference)].filter(Boolean))).slice(0, 4), ourLeadIds: all(ALIASES.ourLead).slice(0, 4),
    leadNumber: Number.isInteger(leadNumber) && leadNumber > 0 ? leadNumber : null,
    status, reason, kind, commission: parseAmount(first(ALIASES.commission)), at: parseWhen(first(ALIASES.at)), statusAt: parseWhen(first(ALIASES.statusAt)),
    category: first(ALIASES.category).slice(0, 160), subId: first(ALIASES.subId).slice(0, 120), campaign: first(ALIASES.campaign).slice(0, 240),
  };
}
