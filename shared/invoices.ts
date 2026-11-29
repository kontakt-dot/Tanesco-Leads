/**
 * Rechnungen (Version 393): alles, was Server, Vorschau und Tests gleich rechnen müssen – Beträge, Status, Nummern, Leistungszeitraum,
 * Abrechnung aus Lieferungen, Steuerfall, Mahnstufen und die Übergabe an lexoffice. Keine Datenbank, kein Netzwerk.
 */

export type InvoiceKind = "rechnung" | "gutschrift" | "storno";
export type InvoiceStatus = "entwurf" | "offen" | "teilbezahlt" | "bezahlt" | "überfällig" | "storniert";
export type TaxMode = "standard" | "reverse_charge" | "kleinunternehmer" | "steuerfrei";
export type ItemKind = "leistung" | "gutschrift" | "text";
export type InvoiceItemInput = { kind?: ItemKind; title: string; description?: string | null; quantity: number; unitName?: string | null; unitPrice: number; categoryId?: number | null };

/** Angaben des Rechnungsstellers und Vorgaben – gespeichert je Mandant (tenantSettings.invoiceProfile). */
export type InvoiceProfile = {
  company: string; street: string; postalCode: string; city: string; country: string;
  taxNumber: string; vatId: string; iban: string; bic: string; bankName: string;
  email: string; phone: string; website: string; managingDirector: string; register: string;
  /** Kleinunternehmer nach § 19 UStG: keine Umsatzsteuer */
  smallBusiness: boolean;
  paymentTermsDays: number;
  /** z. B. „{PREFIX}-{JJJJ}-{NNNN}“ → RE-2026-0001 */
  numberFormat: string;
  /** nächste laufende Nummer, wenn bewusst gesetzt (z. B. beim Umstieg aus einem anderen Programm) */
  nextNumber: number | null;
  intro: string;
  closing: string;
};

export const DEFAULT_NUMBER_FORMAT = "{PREFIX}-{JJJJ}-{NNNN}";
export const DEFAULT_INTRO = "vielen Dank für Ihren Auftrag. Wir berechnen Ihnen folgende Leistungen:";
export const DEFAULT_CLOSING = "Bitte überweisen Sie den Rechnungsbetrag bis zum {faellig} unter Angabe der Rechnungsnummer {nummer} auf das unten genannte Konto.";
export const DEFAULT_PROFILE: InvoiceProfile = { company: "", street: "", postalCode: "", city: "", country: "DE", taxNumber: "", vatId: "", iban: "", bic: "", bankName: "", email: "", phone: "", website: "", managingDirector: "", register: "", smallBusiness: false, paymentTermsDays: 14, numberFormat: DEFAULT_NUMBER_FORMAT, nextNumber: null, intro: DEFAULT_INTRO, closing: DEFAULT_CLOSING };

const text = (value: unknown, max = 300) => String(value ?? "").trim().slice(0, max);
/** Gespeichertes Profil lesen – fehlende Angaben mit den Vorgaben auffüllen, Unsinn verwerfen. */
export function normalizeProfile(raw: unknown, fallback: Partial<InvoiceProfile> = {}): InvoiceProfile {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pick = (key: keyof InvoiceProfile, max = 300) => text(value[key] ?? fallback[key] ?? DEFAULT_PROFILE[key], max);
  const days = Number(value.paymentTermsDays ?? fallback.paymentTermsDays ?? DEFAULT_PROFILE.paymentTermsDays);
  const next = value.nextNumber === null || value.nextNumber === undefined || value.nextNumber === "" ? null : Number(value.nextNumber);
  const format = pick("numberFormat", 60);
  return {
    company: pick("company", 160), street: pick("street", 200), postalCode: pick("postalCode", 16), city: pick("city", 120), country: (pick("country", 2) || "DE").toUpperCase(),
    taxNumber: pick("taxNumber", 40), vatId: pick("vatId", 32).replace(/\s+/g, "").toUpperCase(), iban: pick("iban", 42).replace(/\s+/g, "").toUpperCase(), bic: pick("bic", 11).replace(/\s+/g, "").toUpperCase(), bankName: pick("bankName", 120),
    email: pick("email", 320), phone: pick("phone", 60), website: pick("website", 200), managingDirector: pick("managingDirector", 200), register: pick("register", 200),
    smallBusiness: Boolean(value.smallBusiness ?? fallback.smallBusiness ?? false),
    paymentTermsDays: Number.isInteger(days) && days >= 0 && days <= 365 ? days : DEFAULT_PROFILE.paymentTermsDays,
    numberFormat: format.includes("{N") ? format : DEFAULT_NUMBER_FORMAT,
    nextNumber: next !== null && Number.isInteger(next) && next > 0 && next < 10_000_000 ? next : null,
    intro: text(value.intro ?? fallback.intro ?? DEFAULT_INTRO, 1000), closing: text(value.closing ?? fallback.closing ?? DEFAULT_CLOSING, 1000),
  };
}

/** Was vor dem Festschreiben fehlt (Pflichtangaben einer Rechnung) – leer heißt: alles da. */
export function missingIssuerFields(profile: InvoiceProfile): string[] {
  const missing: string[] = [];
  if (!profile.company) missing.push("Firmenname");
  if (!profile.street || !profile.postalCode || !profile.city) missing.push("Anschrift");
  if (!profile.taxNumber && !profile.vatId) missing.push("Steuernummer oder USt-IdNr.");
  return missing;
}
export function missingRecipientFields(recipient: { recipientName?: string | null; recipientStreet?: string | null; recipientPostalCode?: string | null; recipientCity?: string | null }): string[] {
  const missing: string[] = [];
  if (!text(recipient.recipientName)) missing.push("Name des Empfängers");
  if (!text(recipient.recipientStreet) || !text(recipient.recipientPostalCode) || !text(recipient.recipientCity)) missing.push("Anschrift des Empfängers");
  return missing;
}

/* ---------- Beträge ---------- */

export const round2 = (value: number) => Math.round((value + (value >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100) / 100;
export const money = (value: number | string | null | undefined) => round2(Number(value) || 0);
export const lineNetOf = (item: Pick<InvoiceItemInput, "kind" | "quantity" | "unitPrice">) => item.kind === "text" ? 0 : round2((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0));
/** Steuersatz, der wirklich gilt: nur im Normalfall der eingetragene, sonst 0 %. */
export const effectiveTaxRate = (taxRate: number, taxMode: TaxMode) => taxMode === "standard" ? Math.max(0, Number(taxRate) || 0) : 0;
export function invoiceTotals(items: Array<Pick<InvoiceItemInput, "kind" | "quantity" | "unitPrice">>, taxRate: number, taxMode: TaxMode) {
  const net = round2(items.reduce((sum, item) => sum + lineNetOf(item), 0));
  const rate = effectiveTaxRate(taxRate, taxMode);
  const tax = round2(net * rate / 100);
  return { net, taxRate: rate, tax, gross: round2(net + tax) };
}
export const euro = (value: number | string | null | undefined) => money(value).toLocaleString("de-DE", { style: "currency", currency: "EUR" });

/* ---------- Status ---------- */

const DAY = 86_400_000;
const dayStart = (value: Date) => Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());
/** Status, wie er angezeigt wird: Überfällig ergibt sich aus dem Fälligkeitsdatum, Bezahlt/Teilbezahlt aus den Zahlungen. */
export function invoiceState(row: { status: string; kind?: string | null; amount: number | string; paidAmount?: number | string | null; dueAt?: Date | string | null }, now = new Date()): { status: InvoiceStatus; open: number; daysOverdue: number; dueInDays: number | null } {
  const gross = money(row.amount); const paid = money(row.paidAmount); const open = round2(Math.max(0, gross - paid));
  if (row.status === "entwurf") return { status: "entwurf", open: gross, daysOverdue: 0, dueInDays: null };
  if (row.status === "storniert") return { status: "storniert", open: 0, daysOverdue: 0, dueInDays: null };
  if (row.kind === "storno" || row.kind === "gutschrift") return { status: "bezahlt", open: 0, daysOverdue: 0, dueInDays: null }; // Stornorechnung: erledigt mit der Stornierung
  if (gross > 0 && paid >= gross - 0.004) return { status: "bezahlt", open: 0, daysOverdue: 0, dueInDays: null };
  const due = row.dueAt ? new Date(row.dueAt) : null;
  const days = due && !Number.isNaN(due.getTime()) ? Math.round((dayStart(due) - dayStart(now)) / DAY) : null;
  const overdue = days !== null && days < 0;
  if (paid > 0) return { status: overdue ? "überfällig" : "teilbezahlt", open, daysOverdue: overdue ? -days! : 0, dueInDays: days };
  return { status: overdue ? "überfällig" : "offen", open, daysOverdue: overdue ? -days! : 0, dueInDays: days };
}
export const STATUS_LABEL: Record<InvoiceStatus, string> = { entwurf: "Entwurf", offen: "Offen", teilbezahlt: "Teilbezahlt", bezahlt: "Bezahlt", überfällig: "Überfällig", storniert: "Storniert" };
/** Farbe je Status (wie bei den Leads: Punkt und Schrift in der Farbe, Fläche zart). */
export const STATUS_COLOR: Record<InvoiceStatus, string> = { entwurf: "#667085", offen: "#0ea5e9", teilbezahlt: "#7c3aed", bezahlt: "#16a34a", überfällig: "#dc2626", storniert: "#98a2b3" };
export const KIND_LABEL: Record<InvoiceKind, string> = { rechnung: "Rechnung", gutschrift: "Gutschrift", storno: "Stornorechnung" };
export const dueDateOf = (invoiceDate: Date, termsDays: number) => new Date(invoiceDate.getTime() + Math.max(0, termsDays) * DAY);

/* ---------- Nummern ---------- */

const pad = (value: number, size: number) => String(value).padStart(size, "0");
export function formatInvoiceNumber(prefix: string, date: Date, sequence: number, format = DEFAULT_NUMBER_FORMAT) {
  const year = berlinParts(date).year; const month = berlinParts(date).month;
  return (format || DEFAULT_NUMBER_FORMAT)
    .replace(/\{PREFIX\}/g, prefix.trim() || "RE")
    .replace(/\{JJJJ\}/g, String(year)).replace(/\{JJ\}/g, String(year).slice(-2)).replace(/\{MM\}/g, pad(month, 2))
    .replace(/\{N+\}/g, (token) => pad(sequence, Math.max(1, token.length - 2)));
}
/** Nächste laufende Nummer im Jahr der Rechnung: höchste vorhandene + 1 (mindestens die bewusst gesetzte). Nummern anderer Jahre zählen nicht. */
export function nextInvoiceSequence(existing: string[], prefix: string, date: Date, format = DEFAULT_NUMBER_FORMAT, minimum: number | null = null) {
  const year = berlinParts(date).year; const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const source = (format || DEFAULT_NUMBER_FORMAT).split(/(\{PREFIX\}|\{JJJJ\}|\{JJ\}|\{MM\}|\{N+\})/).map((part) => part === "{PREFIX}" ? escape(prefix.trim() || "RE") : part === "{JJJJ}" ? String(year) : part === "{JJ}" ? String(year).slice(-2) : part === "{MM}" ? "\\d{2}" : /^\{N+\}$/.test(part) ? "(\\d+)" : escape(part)).join("");
  const pattern = new RegExp(`^${source}$`); // laufende Nummer je Jahr – auch, wenn der Monat in der Nummer steht
  let highest = 0; for (const number of existing) { const match = pattern.exec(number); if (match) highest = Math.max(highest, Number(match[1])); }
  return Math.max(highest + 1, minimum ?? 1);
}
export const isDraftNumber = (number: string) => number.startsWith("ENTWURF-");

/* ---------- Datum und Leistungszeitraum (deutsche Zeit) ---------- */

/** Jahr, Monat, Tag in deutscher Zeit – unabhängig von der Zeitzone des Servers. */
export function berlinParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day") };
}
/** Abstand der deutschen Zeit zu UTC an diesem Tag in Minuten (60 im Winter, 120 im Sommer). */
export function berlinOffsetMinutes(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"));
  return Math.round((asUtc - Math.floor(date.getTime() / 60_000) * 60_000) / 60_000);
}
/** Mitternacht deutscher Zeit am angegebenen Tag als Zeitpunkt. */
export function berlinMidnight(year: number, month: number, day: number) {
  const guess = new Date(Date.UTC(year, month - 1, day, 0, 0));
  return new Date(guess.getTime() - berlinOffsetMinutes(new Date(guess.getTime() - 120 * 60_000)) * 60_000);
}
/** Kalendermonat in deutscher Zeit: erster Tag 00:00 bis letzter Tag 23:59:59.999. */
export function monthPeriod(year: number, month: number) {
  const start = berlinMidnight(year, month, 1); const next = month === 12 ? berlinMidnight(year + 1, 1, 1) : berlinMidnight(year, month + 1, 1);
  return { start, end: new Date(next.getTime() - 1) };
}
export function lastMonthPeriod(now = new Date()) { const { year, month } = berlinParts(now); return month === 1 ? monthPeriod(year - 1, 12) : monthPeriod(year, month - 1); }
/** Kalendertag (deutsche Zeit) um Tage verschieben – gerechnet auf dem Kalender, nicht in Stunden (Sommer-/Winterzeit). */
function shiftCalendarDay(parts: { year: number; month: number; day: number }, days: number) { const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days)); return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }; }
/** Montag 00:00 (deutsche Zeit) der Woche, in der der Zeitpunkt liegt. */
export function weekStartOf(date: Date) { const parts = berlinParts(date); const weekday = (new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay() + 6) % 7; const monday = shiftCalendarDay(parts, -weekday); return berlinMidnight(monday.year, monday.month, monday.day); }
/** Fester Anfang der 14-Tage-Abschnitte („alle 2 Wochen“): Montag, 1. Januar 2024. */
const TWO_WEEK_ANCHOR = { year: 2024, month: 1, day: 1 };
/**
 * Abrechnungszeitraum für „Wöchentlich“ (Montag bis Sonntag) und „Alle 2 Wochen“ (14 Tage ab einem Montag, fest ab dem 1. Januar 2024) –
 * der Zeitraum, in dem der Zeitpunkt liegt (v397).
 */
export function rhythmPeriodOf(interval: "weekly" | "biweekly", date: Date) {
  const monday = berlinParts(weekStartOf(date));
  let first = monday;
  if (interval === "biweekly") { const days = Math.round((Date.UTC(monday.year, monday.month - 1, monday.day) - Date.UTC(TWO_WEEK_ANCHOR.year, TWO_WEEK_ANCHOR.month - 1, TWO_WEEK_ANCHOR.day)) / 86_400_000); first = shiftCalendarDay(monday, -(((days % 14) + 14) % 14)); }
  const next = shiftCalendarDay(first, interval === "weekly" ? 7 : 14);
  return { start: berlinMidnight(first.year, first.month, first.day), end: new Date(berlinMidnight(next.year, next.month, next.day).getTime() - 1) };
}
/** Der zuletzt abgeschlossene Zeitraum (der vor dem laufenden) – den rechnet die Software am Montag ab. */
export function lastRhythmPeriod(interval: "weekly" | "biweekly", now = new Date()) { return rhythmPeriodOf(interval, new Date(rhythmPeriodOf(interval, now).start.getTime() - 1)); }
export const formatDate = (value: Date | string | null | undefined) => value ? new Date(value).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }) : "–";
/**
 * Ende eines Leistungszeitraums, wie es gemeint ist (v397): Die Datenbank speichert ganze Sekunden und rundet 23:59:59,999 auf 00:00 des
 * nächsten Tages – ein Ende genau um Mitternacht (deutsche Zeit) gehört darum noch zum Vortag.
 */
export function periodEndOf(value: Date | string): Date { const date = new Date(value); const parts = berlinParts(date); return berlinMidnight(parts.year, parts.month, parts.day).getTime() === date.getTime() ? new Date(date.getTime() - 1) : date; }
/** Auf ganze Sekunden abgerundet – so speichert die Datenbank den Zeitpunkt, ohne ihn auf den nächsten Tag zu runden. */
export const wholeSecond = (value: Date | string | null | undefined) => value ? new Date(Math.floor(new Date(value).getTime() / 1000) * 1000) : null;
export const periodLabel = (start: Date | string | null | undefined, end: Date | string | null | undefined) => start && end ? `${formatDate(start)} – ${formatDate(periodEndOf(end))}` : start ? formatDate(start) : "";
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
export const monthLabel = (date: Date) => { const { year, month } = berlinParts(date); return `${MONTHS[month - 1]} ${year}`; };
/** Datum im Format, das lexoffice erwartet: 2026-11-30T00:00:00.000+01:00 (deutsche Zeit). */
export function lexofficeDate(date: Date) {
  const offset = berlinOffsetMinutes(date); const local = new Date(date.getTime() + offset * 60_000);
  const sign = offset >= 0 ? "+" : "-"; const abs = Math.abs(offset);
  return `${local.toISOString().slice(0, 23)}${sign}${pad(Math.floor(abs / 60), 2)}:${pad(abs % 60, 2)}`;
}

/* ---------- Steuerfall ---------- */

export const EU_COUNTRIES = ["AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK"];
/** Vorschlag für den Steuerfall: Kleinunternehmer → ohne USt; Kunde in der EU mit USt-IdNr. → Reverse Charge; Kunde außerhalb der EU → nicht steuerbar; sonst 19 %. */
export function suggestTaxMode(input: { country?: string | null; vatId?: string | null; smallBusiness?: boolean }): TaxMode {
  if (input.smallBusiness) return "kleinunternehmer";
  const country = String(input.country ?? "DE").trim().toUpperCase() || "DE";
  if (country === "DE") return "standard";
  if (EU_COUNTRIES.includes(country)) return String(input.vatId ?? "").trim() ? "reverse_charge" : "standard";
  return "steuerfrei";
}
export const TAX_MODE_LABEL: Record<TaxMode, string> = { standard: "Umsatzsteuer", reverse_charge: "Reverse Charge (EU)", kleinunternehmer: "Kleinunternehmer (§ 19 UStG)", steuerfrei: "Nicht steuerbar (Drittland)" };
/** Hinweis, der auf der Rechnung stehen muss, wenn keine Umsatzsteuer berechnet wird. */
export function taxNote(taxMode: TaxMode) {
  if (taxMode === "reverse_charge") return "Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge, § 13b UStG).";
  if (taxMode === "kleinunternehmer") return "Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.";
  if (taxMode === "steuerfrei") return "Nicht im Inland steuerbare Leistung (§ 3a Abs. 2 UStG).";
  return "";
}

/* ---------- Texte mit Platzhaltern ---------- */

export function fillInvoiceText(template: string, values: { nummer?: string; faellig?: string; betrag?: string; kunde?: string; zeitraum?: string }) {
  return template.replace(/\{(nummer|faellig|betrag|kunde|zeitraum)\}/g, (_match, key: keyof typeof values) => values[key] ?? "");
}
/** Mahnstufen: 1 = Zahlungserinnerung, 2 = 1. Mahnung, 3 = 2. Mahnung (letzte). */
export const DUNNING_LABEL = ["", "Zahlungserinnerung", "1. Mahnung", "2. Mahnung"] as const;
export const MAX_DUNNING = 3;
export function dunningText(level: number, values: { nummer: string; faellig: string; betrag: string; firma: string }) {
  if (level <= 1) return `sicher ist es Ihnen nur entgangen: Die Rechnung ${values.nummer} über ${values.betrag} war am ${values.faellig} fällig. Bitte überweisen Sie den offenen Betrag in den nächsten Tagen. Falls Sie bereits gezahlt haben, betrachten Sie diese Nachricht bitte als gegenstandslos.`;
  if (level === 2) return `leider konnten wir zur Rechnung ${values.nummer} über ${values.betrag} (fällig am ${values.faellig}) noch keinen Zahlungseingang feststellen. Bitte überweisen Sie den offenen Betrag innerhalb von 7 Tagen.`;
  return `trotz unserer Erinnerungen ist die Rechnung ${values.nummer} über ${values.betrag} (fällig am ${values.faellig}) weiterhin offen. Bitte begleichen Sie den Betrag umgehend, spätestens innerhalb von 5 Tagen. Danach behalten wir uns weitere Schritte vor.`;
}

/* ---------- Abrechnung aus Lieferungen ---------- */

export type BillableDelivery = { id: number; leadId: number; result: string; unitPrice: number | string; occurredAt: Date | string; categoryId: number | null; categoryName: string; invoiceId?: number | null; creditInvoiceId?: number | null };
const BILLABLE = new Set(["angeboten", "angenommen"]);
/**
 * Positionen für einen Käufer und einen Zeitraum: je Lead-Kategorie und Preis eine Zeile „Leads …“ (jeder Lead einmal, schon abgerechnete nie
 * doppelt), dazu Gutschriften für Leads, die früher abgerechnet und inzwischen reklamiert wurden. Liegen die Gutschriften über den Leads,
 * bleiben sie für den nächsten Monat liegen – eine Rechnung wird nie negativ.
 */
export function billingLines(rows: BillableDelivery[], period: { start: Date; end: Date }) {
  const seen = new Set<number>(); const unique = rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)));
  const billedLeads = new Set(unique.filter((row) => row.invoiceId).map((row) => row.leadId));
  const from = period.start.getTime(); const to = period.end.getTime();
  const bill: BillableDelivery[] = []; const takenLeads = new Set<number>();
  for (const row of [...unique].sort((a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime())) {
    const at = new Date(row.occurredAt).getTime(); const price = money(row.unitPrice);
    if (!BILLABLE.has(row.result) || row.invoiceId || price <= 0 || at < from || at > to) continue;
    if (billedLeads.has(row.leadId) || takenLeads.has(row.leadId)) continue; // derselbe Lead nie zweimal
    takenLeads.add(row.leadId); bill.push(row);
  }
  const credit = unique.filter((row) => row.result === "reklamiert" && row.invoiceId && !row.creditInvoiceId && money(row.unitPrice) > 0);
  const label = periodLabel(period.start, period.end);
  const group = (list: BillableDelivery[], kind: "leistung" | "gutschrift") => {
    const map = new Map<string, { name: string; categoryId: number | null; price: number; count: number }>();
    for (const row of list) { const price = money(row.unitPrice); const key = `${row.categoryId ?? "-"}|${price}`; const entry = map.get(key) ?? { name: row.categoryName || "Leads", categoryId: row.categoryId, price, count: 0 }; entry.count += 1; map.set(key, entry); }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, "de") || b.price - a.price).map((entry): InvoiceItemInput => kind === "leistung"
      ? { kind, title: `Leads ${entry.name}`, description: `Leistungszeitraum ${label}`, quantity: entry.count, unitName: entry.count === 1 ? "Lead" : "Leads", unitPrice: entry.price, categoryId: entry.categoryId }
      : { kind, title: `Gutschrift reklamierte Leads ${entry.name}`, description: "aus früheren Rechnungen", quantity: entry.count, unitName: entry.count === 1 ? "Lead" : "Leads", unitPrice: -entry.price, categoryId: entry.categoryId });
  };
  const items = group(bill, "leistung"); let credits = group(credit, "gutschrift"); let creditIds = credit.map((row) => row.id);
  const positive = round2(items.reduce((sum, item) => sum + lineNetOf(item), 0)); const negative = round2(credits.reduce((sum, item) => sum + lineNetOf(item), 0));
  if (positive + negative < 0) { credits = []; creditIds = []; } // Gutschriften größer als die Leads: im nächsten Monat verrechnen
  const all = [...items, ...credits];
  return { items: all, billIds: bill.map((row) => row.id), creditIds, leads: bill.length, credits: creditIds.length, net: round2(all.reduce((sum, item) => sum + lineNetOf(item), 0)) };
}

/* ---------- lexoffice ---------- */

export type LexofficeInvoiceSource = {
  kind: InvoiceKind; recipientName: string; recipientCompany?: string | null; recipientStreet?: string | null; recipientPostalCode?: string | null; recipientCity?: string | null; recipientCountry?: string | null;
  invoiceDate: Date; periodStart?: Date | null; periodEnd?: Date | null; taxRate: number; taxMode: TaxMode; paymentTermsDays: number; intro?: string | null; remark?: string | null; invoiceNumber: string;
};
/** lexoffice-Steuerart je Steuerfall (Leads sind Dienstleistungen). */
export const LEXOFFICE_TAX_TYPE: Record<TaxMode, string> = { standard: "net", reverse_charge: "externalService13b", kleinunternehmer: "vatfree", steuerfrei: "thirdPartyCountryService" };
/** Rechnung bzw. Gutschrift im Format von lexoffice (POST /v1/invoices bzw. /v1/credit-notes). Bei einer Stornorechnung stehen die Beträge positiv – die Belegart sagt „Gutschrift“. */
export function lexofficeVoucherPayload(invoice: LexofficeInvoiceSource, items: InvoiceItemInput[], contactId?: string | null) {
  const rate = effectiveTaxRate(invoice.taxRate, invoice.taxMode); const credit = invoice.kind !== "rechnung";
  const address = contactId ? { contactId } : { name: invoice.recipientCompany || invoice.recipientName, ...(invoice.recipientCompany && invoice.recipientCompany !== invoice.recipientName ? { supplement: `z. Hd. ${invoice.recipientName}` } : {}), street: invoice.recipientStreet ?? undefined, zip: invoice.recipientPostalCode ?? undefined, city: invoice.recipientCity ?? undefined, countryCode: (invoice.recipientCountry || "DE").toUpperCase() };
  const lineItems = items.map((item) => item.kind === "text"
    ? { type: "text", name: item.title.slice(0, 255), description: item.description ?? undefined }
    : { type: "custom", name: item.title.slice(0, 255), description: item.description ?? undefined, quantity: Number(item.quantity), unitName: item.unitName || "Stück", unitPrice: { currency: "EUR", netAmount: credit ? Math.abs(money(item.unitPrice)) : money(item.unitPrice), taxRatePercentage: rate }, discountPercentage: 0 });
  const shipping = invoice.periodStart && invoice.periodEnd ? { shippingType: "serviceperiod", shippingDate: lexofficeDate(invoice.periodStart), shippingEndDate: lexofficeDate(periodEndOf(invoice.periodEnd)) } : { shippingType: "service", shippingDate: lexofficeDate(invoice.invoiceDate) };
  return {
    archived: false, voucherDate: lexofficeDate(invoice.invoiceDate), address, lineItems, totalPrice: { currency: "EUR" }, taxConditions: { taxType: LEXOFFICE_TAX_TYPE[invoice.taxMode] },
    ...(credit ? {} : { paymentConditions: { paymentTermLabel: invoice.paymentTermsDays > 0 ? `Zahlbar innerhalb von ${invoice.paymentTermsDays} Tagen ohne Abzug.` : "Zahlbar sofort ohne Abzug.", paymentTermDuration: invoice.paymentTermsDays } }),
    shippingConditions: shipping, title: credit ? "Stornorechnung" : "Rechnung", introduction: invoice.intro || undefined, remark: [invoice.remark, `Unsere Rechnungsnummer: ${invoice.invoiceNumber}`].filter(Boolean).join("\n"),
  };
}
/** Kontakt für lexoffice (POST /v1/contacts): Firma oder Person, Rechnungsanschrift, E-Mail, USt-IdNr. */
export function lexofficeContactPayload(input: { name: string; company?: string | null; email?: string | null; street?: string | null; postalCode?: string | null; city?: string | null; country?: string | null; vatId?: string | null }) {
  const billing = input.street || input.postalCode || input.city ? [{ street: input.street ?? undefined, zip: input.postalCode ?? undefined, city: input.city ?? undefined, countryCode: (input.country || "DE").toUpperCase() }] : [];
  const [firstName, ...rest] = input.name.trim().split(/\s+/);
  return {
    version: 0, roles: { customer: {} },
    ...(input.company ? { company: { name: input.company, ...(input.vatId ? { vatRegistrationId: input.vatId } : {}), contactPersons: input.name && input.name !== input.company ? [{ firstName: rest.length ? firstName : undefined, lastName: rest.length ? rest.join(" ") : firstName, primary: true, ...(input.email ? { emailAddress: input.email } : {}) }] : undefined } } : { person: { firstName: rest.length ? firstName : undefined, lastName: rest.length ? rest.join(" ") : firstName } }),
    ...(billing.length ? { addresses: { billing } } : {}),
    ...(input.email ? { emailAddresses: { business: [input.email] } } : {}),
  };
}
/** Stand in lexoffice → unser Status (nur, was lexoffice wirklich weiß: bezahlt oder storniert). */
export function statusFromLexoffice(payment: { paymentStatus?: string | null; voucherStatus?: string | null; openAmount?: number | null }): "bezahlt" | "storniert" | "offen" | "teilbezahlt" {
  if (payment.voucherStatus === "voided") return "storniert";
  if (payment.voucherStatus === "paid" || payment.voucherStatus === "paidoff" || payment.paymentStatus === "balanced") return "bezahlt";
  return "offen";
}
export const LEXOFFICE_APP_URL = "https://app.lexware.de";
export const lexofficeInvoiceLink = (id: string, kind: InvoiceKind = "rechnung") => `${LEXOFFICE_APP_URL}/permalink/${kind === "rechnung" ? "invoices" : "credit-notes"}/view/${id}`;

/* ---------- E-Mail mit der Rechnung ---------- */

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
/** Schlichte, gut lesbare Mail (Tabellen-Layout für alle Mailprogramme): Text, Kasten mit Nummer/Betrag/Fälligkeit, Hinweis auf das PDF im Anhang. */
export function invoiceEmailHtml(input: { company: string; paragraphs: string[]; number: string; amount: string; due: string | null; footer: string }) {
  const cell = (label: string, value: string) => `<td style="padding:14px 18px;font-size:13px;color:#667085;vertical-align:top">${label}<br><b style="display:inline-block;margin-top:3px;color:#101828;font-size:15px">${escapeHtml(value)}</b></td>`;
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#101828">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:28px 12px"><tr><td align="center">`
    + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #e4e7ec;border-radius:14px;overflow:hidden">`
    + `<tr><td style="height:4px;background:#bc001d;font-size:0;line-height:0">&nbsp;</td></tr>`
    + `<tr><td style="padding:26px 32px 6px;font-size:18px;font-weight:700">${escapeHtml(input.company || "Rechnung")}</td></tr>`
    + `<tr><td style="padding:10px 32px 4px;font-size:15px;line-height:1.6"><p style="margin:0 0 14px">Sehr geehrte Damen und Herren,</p>${input.paragraphs.filter(Boolean).map((paragraph) => `<p style="margin:0 0 14px">${escapeHtml(paragraph)}</p>`).join("")}</td></tr>`
    + `<tr><td style="padding:4px 32px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f8fa;border-radius:10px"><tr>${cell("Rechnungsnummer", input.number)}${cell("Betrag", input.amount)}${input.due ? cell("Fällig am", input.due) : ""}</tr></table></td></tr>`
    + `<tr><td style="padding:0 32px 26px;font-size:15px;line-height:1.6">Die Rechnung finden Sie als PDF im Anhang.<br><br>Mit freundlichen Grüßen<br>${escapeHtml(input.company)}</td></tr>`
    + `<tr><td style="padding:16px 32px;border-top:1px solid #eaecf0;font-size:12px;line-height:1.5;color:#98a2b3">${escapeHtml(input.footer)}</td></tr>`
    + `</table></td></tr></table></body></html>`;
}
