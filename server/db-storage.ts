/**
 * v478 (nach dem 10.12.: Der Speicher der Datenbank bei Railway war voll – ab 11:55 Uhr ließ sich nichts mehr speichern):
 * Wie voll ist der Speicher der Datenbank, und was braucht am meisten Platz? Gelesen wird nur aus MySQL selbst (information_schema, Binärprotokolle) –
 * es wird nichts geändert. Die Größe des Volumes kennt MySQL nicht: Sie steht in DATABASE_VOLUME_GB (Standard 50 GB, eingestellt am 10.12.).
 */
import { sql } from "drizzle-orm";
import type { getDb } from "./db";
import { storageReport, type StorageReport, type StorageTableRow } from "../shared/db-storage";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** Zuletzt gemeldet: „Speicher der Datenbank voll“ (aus einem Fehler einer Abfrage) – bleibt bis zum Neustart des Servers. */
let lastFullAt: Date | null = null;
export const noteStorageFull = (at: Date = new Date()) => { lastFullAt = at; cached = null; };
export const lastStorageFullAt = () => lastFullAt;
/** für Tests: die Meldung „voll“ vergessen */
export const clearStorageFull = () => { lastFullAt = null; cached = null; };

let cached: { at: number; value: StorageReport } | null = null;
const CACHE_MS = 5 * 60_000;
export const forgetStorageReport = () => { cached = null; };

const rowsOf = (result: unknown): Array<Record<string, unknown>> => { const rows = Array.isArray(result) ? result[0] : (result as { rows?: unknown })?.rows; return Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : []; };
const num = (value: unknown): number => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0; };

/** Liest die Zahlen aus MySQL – jede Abfrage für sich, damit eine fehlende Berechtigung nicht alles verhindert. */
export async function databaseStorage(db: Db, options: { now?: Date; force?: boolean; volumeGb?: number } = {}): Promise<StorageReport> {
  const now = options.now ?? new Date();
  if (!options.force && cached && now.getTime() - cached.at < CACHE_MS) return cached.value;
  const volumeGb = options.volumeGb ?? (Number(process.env.DATABASE_VOLUME_GB) > 0 ? Number(process.env.DATABASE_VOLUME_GB) : 50);
  // frische Zahlen: MySQL merkt sich die Größen sonst bis zu einem Tag – auf einer eigenen Verbindung abfragen, die das abstellt
  const tables: StorageTableRow[] = await db.transaction(async (tx) => {
    await tx.execute(sql`SET SESSION information_schema_stats_expiry = 0`).catch(() => undefined);
    const result = await tx.execute(sql`SELECT TABLE_NAME AS name, COALESCE(DATA_LENGTH, 0) + COALESCE(INDEX_LENGTH, 0) AS bytes, COALESCE(DATA_FREE, 0) AS free, TABLE_ROWS AS tableRows FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()`);
    return rowsOf(result).map((row) => ({ name: String(row.name ?? row.TABLE_NAME ?? ""), bytes: num(row.bytes), free: num(row.free), rows: row.tableRows === null || row.tableRows === undefined ? null : num(row.tableRows) }));
  }).catch(() => []);
  // Dateien von InnoDB (Tabellen, Rückgängig-Speicher, Systemdateien) – so viel liegt wirklich auf der Platte
  const files = await db.execute(sql`SELECT COALESCE(SUM(TOTAL_EXTENTS * EXTENT_SIZE), 0) AS bytes FROM information_schema.FILES WHERE ENGINE = 'InnoDB'`).then((result) => num(rowsOf(result)[0]?.bytes), () => null);
  // Binärprotokolle: MySQL hebt jede Änderung auf (Standard 30 Tage) – das braucht oft mehr Platz als die Daten selbst
  const binlogs = await db.execute(sql`SHOW BINARY LOGS`).then((result) => { const rows = rowsOf(result); return { bytes: rows.reduce((sum, row) => sum + num(row.File_size ?? row.file_size), 0), files: rows.length }; }, () => null);
  const settings = await db.execute(sql`SELECT @@log_bin AS logBin, @@binlog_expire_logs_seconds AS expire, @@binlog_row_image AS rowImage`).then((result) => { const row = rowsOf(result)[0] ?? {}; return { logBin: row.logBin === null || row.logBin === undefined ? null : num(row.logBin) === 1, expireSeconds: row.expire === null || row.expire === undefined ? null : num(row.expire), rowImage: row.rowImage ? String(row.rowImage) : null }; }, () => ({ logBin: null, expireSeconds: null, rowImage: null }));
  const redo = await db.execute(sql`SELECT @@innodb_redo_log_capacity AS bytes`).then((result) => num(rowsOf(result)[0]?.bytes) || null, () => null);
  const value = storageReport({ now, volumeGb, tables, innodbFilesBytes: files, binlogBytes: binlogs?.bytes ?? null, binlogFiles: binlogs?.files ?? null, redoBytes: redo, settings, lastFullAt });
  cached = { at: now.getTime(), value };
  return value;
}
