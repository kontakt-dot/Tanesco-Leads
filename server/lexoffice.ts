/**
 * lexoffice / Lexware Office (Version 393): Anbindung über die Public API (https://api.lexware.io, Bearer-Schlüssel, höchstens 2 Anfragen je Sekunde).
 * Der Schlüssel liegt verschlüsselt beim Mandanten und kommt nie zurück in den Browser – auch nicht in Fehlermeldungen oder Protokollen.
 */
export class LexofficeError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = "LexofficeError"; }
}

const baseUrl = () => (process.env.LEXOFFICE_API_URL || "https://api.lexware.io").replace(/\/+$/, "");
const minGap = () => { const value = Number(process.env.LEXOFFICE_MIN_GAP_MS ?? 550); return Number.isFinite(value) && value >= 0 ? value : 550; };
const retryDelay = () => { const value = Number(process.env.LEXOFFICE_RETRY_MS ?? 800); return Number.isFinite(value) && value >= 0 ? value : 800; };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let nextSlot = 0;
/** höchstens 2 Anfragen je Sekunde – über alle Mandanten dieses Servers */
async function throttle() { const now = Date.now(); const wait = Math.max(0, nextSlot - now); nextSlot = Math.max(now, nextSlot) + minGap(); if (wait > 0) await sleep(wait); }

type IssueList = { IssueList?: Array<{ i18nKey?: string; source?: string; type?: string }>; message?: string; error?: string };
const ISSUE: Record<string, string> = { missing_entity: "fehlt", invalid_value: "ist ungültig", not_unique: "gibt es schon", technical_error: "technischer Fehler" };
/** Fehler in Klartext – ohne Schlüssel, ohne technische Rohdaten. */
export async function describeLexofficeError(response: Response): Promise<string> {
  let body: IssueList = {};
  try { body = JSON.parse(await response.text()) as IssueList; } catch { /* keine JSON-Antwort */ }
  const issues = (body.IssueList ?? []).map((issue) => [issue.source, ISSUE[issue.i18nKey ?? ""] ?? issue.i18nKey].filter(Boolean).join(" ")).filter(Boolean);
  if (response.status === 401) return "lexoffice lehnt den Schlüssel ab. Bitte prüfe, ob er vollständig kopiert und noch gültig ist (Schlüssel gelten höchstens 24 Monate).";
  if (response.status === 402) return "Für die Schnittstelle ist Lexware Office XL nötig.";
  if (response.status === 403) return "Dem Schlüssel fehlen Rechte – er braucht Zugriff auf Kontakte, Rechnungen, Gutschriften, Zahlungen und Belege.";
  if (response.status === 404) return "lexoffice kennt diesen Beleg nicht (mehr).";
  if (response.status === 409) return "lexoffice meldet einen Konflikt – der Beleg wurde dort inzwischen geändert.";
  if (response.status === 429) return "lexoffice nimmt gerade keine weiteren Anfragen an. Bitte gleich noch einmal versuchen.";
  if (response.status >= 500) return "lexoffice ist gerade nicht erreichbar. Bitte später noch einmal versuchen.";
  const detail = issues.length ? issues.join(", ") : body.message || body.error || `Fehler ${response.status}`;
  return `lexoffice meldet: ${String(detail).slice(0, 300)}`;
}

/** Eine Anfrage an lexoffice: drosselt, wiederholt bei 429 bis zu dreimal, wirft LexofficeError mit verständlichem Text. */
export async function lexofficeRequest<T = unknown>(apiKey: string, method: "GET" | "POST" | "PUT", path: string, options: { body?: unknown; accept?: string; binary?: boolean } = {}): Promise<T> {
  if (!apiKey) throw new LexofficeError("Kein lexoffice-Schlüssel hinterlegt.", 0);
  for (let attempt = 0; ; attempt += 1) {
    await throttle();
    let response: Response;
    try {
      response = await fetch(`${baseUrl()}${path}`, { method, headers: { Authorization: `Bearer ${apiKey}`, Accept: options.accept ?? "application/json", ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: options.body !== undefined ? JSON.stringify(options.body) : undefined, signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new LexofficeError("lexoffice ist nicht erreichbar. Bitte später noch einmal versuchen.", 0);
    }
    if (response.status === 429 && attempt < 3) { await sleep(retryDelay() * (attempt + 1)); continue; }
    if (!response.ok) throw new LexofficeError(await describeLexofficeError(response), response.status);
    if (options.binary) return Buffer.from(await response.arrayBuffer()) as unknown as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
}

export type LexofficeProfile = { organizationId?: string; companyName?: string; taxType?: string; smallBusiness?: boolean; businessFeatures?: string[] };
export const getLexofficeProfile = (apiKey: string) => lexofficeRequest<LexofficeProfile>(apiKey, "GET", "/v1/profile");

/** Kunden-Kontakt suchen: erst über die E-Mail-Adresse, dann über den Namen (lexoffice sucht ab 3 Zeichen). */
export async function findLexofficeContact(apiKey: string, query: { email?: string | null; name?: string | null }): Promise<string | null> {
  const tries = [query.email ? `email=${encodeURIComponent(query.email)}` : "", query.name && query.name.trim().length >= 3 ? `name=${encodeURIComponent(query.name.trim())}` : ""].filter(Boolean);
  for (const filter of tries) {
    const page = await lexofficeRequest<{ content?: Array<{ id: string; roles?: { customer?: unknown } }> }>(apiKey, "GET", `/v1/contacts?${filter}&customer=true&size=5`);
    const hit = (page.content ?? []).find((contact) => contact.roles?.customer !== undefined) ?? (page.content ?? [])[0];
    if (hit?.id) return hit.id;
  }
  return null;
}
export const createLexofficeContact = async (apiKey: string, payload: unknown) => (await lexofficeRequest<{ id: string }>(apiKey, "POST", "/v1/contacts", { body: payload })).id;

export type LexofficeVoucher = { id: string; voucherNumber?: string; voucherStatus?: string; totalPrice?: { totalGrossAmount?: number } };
export async function createLexofficeVoucher(apiKey: string, kind: "invoice" | "credit-note", payload: unknown, options: { finalize: boolean; precedingId?: string | null }): Promise<LexofficeVoucher> {
  const params = new URLSearchParams(); if (options.finalize) params.set("finalize", "true"); if (options.precedingId) params.set("precedingSalesVoucherId", options.precedingId);
  const path = `/v1/${kind === "invoice" ? "invoices" : "credit-notes"}${params.toString() ? `?${params.toString()}` : ""}`;
  const created = await lexofficeRequest<{ id: string }>(apiKey, "POST", path, { body: payload });
  return getLexofficeVoucher(apiKey, kind, created.id);
}
export const getLexofficeVoucher = (apiKey: string, kind: "invoice" | "credit-note", id: string) => lexofficeRequest<LexofficeVoucher>(apiKey, "GET", `/v1/${kind === "invoice" ? "invoices" : "credit-notes"}/${encodeURIComponent(id)}`);
export type LexofficePayment = { openAmount?: number; paymentStatus?: string; voucherStatus?: string; paidDate?: string | null; paymentItems?: Array<{ paymentItemType?: string; postingDate?: string; amount?: number }> };
export const getLexofficePayments = (apiKey: string, id: string) => lexofficeRequest<LexofficePayment>(apiKey, "GET", `/v1/payments/${encodeURIComponent(id)}`);
/** PDF des Belegs aus lexoffice (bei Entwürfen gibt es noch keins – dann 409). */
export const getLexofficeFile = (apiKey: string, kind: "invoice" | "credit-note", id: string) => lexofficeRequest<Buffer>(apiKey, "GET", `/v1/${kind === "invoice" ? "invoices" : "credit-notes"}/${encodeURIComponent(id)}/file`, { accept: "application/pdf", binary: true });
