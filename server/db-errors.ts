/**
 * v477 (Fehler vom 10.12.: Beim Freigeben eines Gesprächs stand „Failed query: update `callRecords` set `decision` = ? … params: …“ auf dem Bildschirm):
 *  - Kurze Störungen der Datenbank (zwei Vorgänge greifen im selben Moment auf dieselbe Zeile zu, eine Verbindung bricht ab) werden erkannt
 *    und – wo ein zweiter Versuch nichts doppelt macht – von selbst wiederholt (`retryOnTransientDb`).
 *  - Statt des technischen Texts (mit der Abfrage und ihren Werten) bekommt der Nutzer einen klaren Satz mit einem kurzen Code (`friendlyDbMessage`).
 *    Die Werte der Abfrage (Namen, E-Mail-Adressen …) stehen nirgends mehr – auch nicht im Protokoll des Servers.
 */

/** Codes von MySQL/mysql2, die nur einen Moment dauern: ein zweiter Versuch klappt in aller Regel. */
const LOCK_CODES = new Set(["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"]);
const CONNECTION_CODES = new Set(["PROTOCOL_CONNECTION_LOST", "ECONNRESET", "ETIMEDOUT", "EPIPE", "ECONNREFUSED", "PROTOCOL_SEQUENCE_TIMEOUT", "ER_CON_COUNT_ERROR", "ER_SERVER_SHUTDOWN", "ER_CLIENT_INTERACTION_TIMEOUT"]);
/** Codes von MySQL (ER_…), von mysql2 (PROTOCOL_…, HANDSHAKE_…) und vom Netz (ECONNRESET …) – nicht die Codes von tRPC wie INTERNAL_SERVER_ERROR */
const DB_CODE = /^(ER_[A-Z0-9_]+|PROTOCOL_[A-Z0-9_]+|HANDSHAKE_[A-Z0-9_]+|E[A-Z]{3,})$/;
const ERRNO_CODES: Record<number, string> = { 1213: "ER_LOCK_DEADLOCK", 1205: "ER_LOCK_WAIT_TIMEOUT", 1040: "ER_CON_COUNT_ERROR", 1053: "ER_SERVER_SHUTDOWN", 4031: "ER_CLIENT_INTERACTION_TIMEOUT", 1114: "ER_RECORD_FILE_FULL", 1021: "ER_DISK_FULL", 1026: "ER_ERROR_ON_WRITE", 3: "ER_ERROR_ON_WRITE" };
/** Der Speicher der Datenbank ist voll – dann scheitert jedes Speichern, bis bei Railway mehr Platz da ist */
const STORAGE_CODES = new Set(["ER_RECORD_FILE_FULL", "ER_DISK_FULL", "ER_ERROR_ON_WRITE", "ER_OUT_OF_RESOURCES", "ER_OUTOFMEMORY"]);

export type DbErrorInfo = {
  /** ein Fehler der Datenbank (Abfrage gescheitert) – nicht eine unserer eigenen Meldungen */ database: boolean;
  /** Code von MySQL bzw. der Verbindung, z. B. ER_LOCK_DEADLOCK oder ECONNRESET */ code: string | null;
  /** Nummer von MySQL, z. B. 1213 */ errno: number | null;
  kind: "sperre" | "verbindung" | "speicher" | "anderer" | null;
};

/** Liest aus einem Fehler (auch aus seinen Ursachen – drizzle legt den Fehler von mysql2 in `cause`), ob die Datenbank ihn meldete und mit welchem Code. */
export function dbErrorInfo(error: unknown): DbErrorInfo {
  let code: string | null = null; let errno: number | null = null; let database = false; let noSpace = false;
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current && typeof current === "object"; depth += 1) {
    const item = current as { message?: unknown; code?: unknown; errno?: unknown; sqlMessage?: unknown; sqlState?: unknown; cause?: unknown };
    if (typeof item.message === "string" && /^Failed query:/i.test(item.message)) database = true;
    if (typeof item.sqlMessage === "string" || typeof item.sqlState === "string") database = true;
    if (typeof item.sqlMessage === "string" && /no space left|is full|errno: ?28\b/i.test(item.sqlMessage)) noSpace = true;
    if (!code && typeof item.code === "string" && DB_CODE.test(item.code)) code = item.code;
    if (errno === null && typeof item.errno === "number" && item.errno > 0) errno = item.errno;
    current = item.cause;
  }
  if (!code && errno !== null && ERRNO_CODES[errno]) code = ERRNO_CODES[errno];
  if (code && (LOCK_CODES.has(code) || CONNECTION_CODES.has(code) || STORAGE_CODES.has(code))) database = true;
  const kind = !database ? null : code && LOCK_CODES.has(code) ? "sperre" : code && CONNECTION_CODES.has(code) ? "verbindung" : (code && STORAGE_CODES.has(code)) || noSpace ? "speicher" : "anderer";
  return { database, code, errno, kind };
}

/** Lohnt ein zweiter Versuch? Nur bei kurzen Sperren und abgerissenen Verbindungen – nie bei falschen Daten. */
export const isTransientDbError = (error: unknown) => { const info = dbErrorInfo(error); return info.kind === "sperre" || info.kind === "verbindung"; };

/**
 * Führt einen Schritt aus und wiederholt ihn bei einer kurzen Störung der Datenbank – höchstens `tries`-mal, mit kurzer Pause dazwischen.
 * Nur für Schritte, die ein zweites Mal nichts doppelt machen (z. B. eine Zeile auf denselben Stand setzen) – nie für Einfügen oder Versenden.
 */
export async function retryOnTransientDb<T>(work: () => Promise<T>, options: { tries?: number; pauseMs?: number; label?: string } = {}): Promise<T> {
  const tries = Math.max(1, options.tries ?? 3); const pause = options.pauseMs ?? 250;
  for (let attempt = 1; ; attempt += 1) {
    try { return await work(); }
    catch (error) {
      if (attempt >= tries || !isTransientDbError(error)) throw error;
      const info = dbErrorInfo(error);
      console.warn(`[Datenbank] ${options.label ?? "Schritt"}: kurz gestört (${info.code ?? info.errno ?? "ohne Code"}) – Versuch ${attempt + 1} von ${tries}`);
      await new Promise((resolve) => setTimeout(resolve, pause * attempt));
    }
  }
}

/** Der Satz für den Bildschirm – ohne Abfrage und ohne ihre Werte, mit kurzem Code. */
export function friendlyDbMessage(error: unknown): string {
  const info = dbErrorInfo(error); const code = info.code ?? (info.errno ? String(info.errno) : null); const tail = code ? ` (Code: ${code})` : "";
  if (info.kind === "sperre") return `Das ging gerade nicht: Ein anderer Vorgang hat denselben Eintrag im selben Moment bearbeitet. Bitte noch einmal klicken.${tail}`;
  if (info.kind === "verbindung") return `Die Datenbank war kurz nicht erreichbar. Bitte noch einmal klicken.${tail}`;
  if (info.kind === "speicher") return `Der Speicher der Datenbank ist voll – es lässt sich nichts mehr speichern. Bei Railway muss der Speicher der Datenbank (Volume) vergrößert werden.${tail}`;
  return `Das konnte gerade nicht gespeichert werden – die Datenbank hat es abgelehnt. Bitte noch einmal versuchen. Klappt es wieder nicht, gib den Code weiter.${tail}`;
}

/** Für das Protokoll des Servers: welcher Schritt, welcher Code – ohne die Werte der Abfrage (sie können Namen und Kontaktdaten enthalten). */
export function dbErrorLogLine(error: unknown, path?: string): string {
  const info = dbErrorInfo(error);
  const statement = (() => { let current: unknown = error; for (let depth = 0; depth < 6 && current && typeof current === "object"; depth += 1) { const message = (current as { message?: unknown }).message; if (typeof message === "string" && /^Failed query:/i.test(message)) return message.replace(/^Failed query:\s*/i, "").split(/\nparams:/i)[0].replace(/\s+/g, " ").slice(0, 90); current = (current as { cause?: unknown }).cause; } return ""; })();
  const sqlMessage = (() => { let current: unknown = error; for (let depth = 0; depth < 6 && current && typeof current === "object"; depth += 1) { const value = (current as { sqlMessage?: unknown }).sqlMessage; if (typeof value === "string") return value.replace(/'[^']*'/g, "'…'").slice(0, 160); current = (current as { cause?: unknown }).cause; } return ""; })();
  return `[Datenbank] ${path ?? "Abfrage"} gescheitert: ${info.code ?? "ohne Code"}${info.errno ? ` (${info.errno})` : ""}${sqlMessage ? ` – ${sqlMessage}` : ""}${statement ? ` · ${statement}` : ""}`;
}
