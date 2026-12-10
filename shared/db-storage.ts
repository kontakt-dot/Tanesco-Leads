/**
 * v478: Speicher der Datenbank – wie voll, was braucht am meisten Platz, was ist zu tun. Reine Rechnung (Server und Vorschau).
 * Anlass: Am 10.12. war der Speicher der Datenbank bei Railway voll (5 GB) – ab 11:55 Uhr ließ sich nichts mehr speichern, bis er auf 50 GB vergrößert war.
 */
export type StorageTableRow = { name: string; bytes: number; free?: number; rows: number | null };
export type StorageState = "gut" | "knapp" | "voll";
export type StoragePart = { key: string; label: string; bytes: number; hint?: string };
export type StorageReport = {
  checkedAt: string;
  volumeGb: number; volumeBytes: number;
  /** so viel liegt ungefähr auf der Platte: Dateien von InnoDB (sonst Tabellen) + Binärprotokolle + Wiederherstellungs-Protokoll */
  usedBytes: number; percent: number; state: StorageState;
  /** nur die Tabellen (Daten und Verzeichnisse) */ dataBytes: number;
  binlogBytes: number | null; binlogFiles: number | null;
  /** größter Teil zuerst */ parts: StoragePart[];
  settings: { logBin: boolean | null; expireDays: number | null; rowImage: string | null };
  /** zuletzt „Speicher voll“ gemeldet (seit dem letzten Neustart des Servers) */ lastFullAt: string | null;
  /** was zu tun ist – in einfachen Worten */ advice: string[];
};

const GB = 1024 ** 3;
export const KNAPP_PERCENT = 80; export const VOLL_PERCENT = 95;

/** Name der Tabelle → was darin steht (für die Anzeige) */
const TABLE_LABELS: Record<string, string> = {
  callRecords: "Gespräche (Abschriften, Bewertungen, Daten vom Dialer)", leads: "Leads", rawContacts: "Kontakte vom Dialer und Rohdaten", rawBatches: "Rohdaten-Listen",
  leadStatusEvents: "Lead-Log", integrationEvents: "Übergaben an Käufer (Antworten der Schnittstellen)", leadDeliveries: "Auslieferungen", claims: "Reklamationen",
  emailCampaignEvents: "E-Mail-Kampagnen: Ereignisse", emailCampaignRecipients: "E-Mail-Kampagnen: Empfänger", emailEvents: "E-Mails: Ereignisse", inboxMessages: "Postfach",
  outboundMessages: "Gesendete E-Mails", automationExecutionLogs: "Automatisierung: Protokoll", callAiFeedback: "KI-Abweichungen", optIns: "Opt-in-Nachweise", undoLog: "Rückgängig-Speicher",
  pipelineEvents: "Vertriebspipeline: Verlauf", adInsights: "Werbeanzeigen: Zahlen", partnerTransactions: "Rückmeldungen der Plattformen", dialerCalls: "Telefonie: Anrufe",
  leadCallAttempts: "Anrufversuche", sendLog: "Versandprotokoll", leadContactBlocks: "Sperrliste",
};
export const storageTableLabel = (name: string) => TABLE_LABELS[name] ?? name;

/** „4,8 GB“, „350 MB“ – deutsch, kurz */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes >= GB) return `${(bytes / GB).toLocaleString("de-DE", { maximumFractionDigits: bytes >= 100 * GB ? 0 : 1 })} GB`;
  const mb = bytes / 1024 ** 2; return `${mb.toLocaleString("de-DE", { maximumFractionDigits: mb >= 10 ? 0 : 1 })} MB`;
}

export function storageReport(input: {
  now: Date; volumeGb: number; tables: StorageTableRow[]; innodbFilesBytes: number | null; binlogBytes: number | null; binlogFiles: number | null; redoBytes: number | null;
  settings: { logBin: boolean | null; expireSeconds: number | null; rowImage: string | null }; lastFullAt: Date | null;
}): StorageReport {
  const volumeBytes = Math.max(1, input.volumeGb) * GB;
  const tables = input.tables.filter((row) => row.name).map((row) => ({ ...row, bytes: Math.max(0, row.bytes) })).sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
  const dataBytes = tables.reduce((sum, row) => sum + row.bytes, 0); const freeInside = tables.reduce((sum, row) => sum + Math.max(0, row.free ?? 0), 0);
  const filesBytes = input.innodbFilesBytes && input.innodbFilesBytes > 0 ? Math.max(input.innodbFilesBytes, dataBytes) : dataBytes + freeInside;
  const binlogBytes = input.binlogBytes ?? null; const redoBytes = input.redoBytes ?? 0;
  const usedBytes = filesBytes + (binlogBytes ?? 0) + redoBytes;
  const percent = Math.round((usedBytes / volumeBytes) * 1000) / 10;
  const recentFull = input.lastFullAt && input.now.getTime() - input.lastFullAt.getTime() < 24 * 3_600_000;
  const state: StorageState = percent >= VOLL_PERCENT || recentFull ? "voll" : percent >= KNAPP_PERCENT ? "knapp" : "gut";
  // die größten Teile: die sechs größten Tabellen, der Rest zusammen, die Binärprotokolle und was MySQL selbst braucht
  const shown = tables.slice(0, 6); const rest = tables.slice(6).reduce((sum, row) => sum + row.bytes, 0);
  const parts: StoragePart[] = shown.map((row) => ({ key: `t:${row.name}`, label: storageTableLabel(row.name), bytes: row.bytes, hint: row.rows !== null ? `etwa ${row.rows.toLocaleString("de-DE")} Einträge` : undefined }));
  if (rest > 0) parts.push({ key: "rest", label: `Weitere ${tables.length - shown.length} Tabellen`, bytes: rest });
  if (binlogBytes !== null && binlogBytes > 0) parts.push({ key: "binlog", label: "Binärprotokolle von MySQL (jede Änderung wird aufgehoben)", bytes: binlogBytes, hint: input.binlogFiles ? `${input.binlogFiles.toLocaleString("de-DE")} Dateien` : undefined });
  const system = usedBytes - dataBytes - (binlogBytes ?? 0);
  if (system > 0) parts.push({ key: "system", label: "Von MySQL selbst (freier Platz in den Dateien, Rückgängig- und Wiederherstellungs-Speicher)", bytes: system });
  parts.sort((a, b) => b.bytes - a.bytes);
  const expireDays = input.settings.expireSeconds !== null ? Math.round((input.settings.expireSeconds / 86_400) * 10) / 10 : null;
  const advice: string[] = [];
  if (state !== "gut") advice.push(`Bei Railway den Speicher vergrößern: Projekt → unter „MySQL“ das Feld „mysql-volume“ → Settings → „Live resize“ → „I want to resize the volume“ eintippen → neue Größe wählen.${state === "voll" ? " Solange der Speicher voll ist, lässt sich nichts speichern – kein Gespräch, keine Entscheidung, kein Lead." : ""}`);
  if (binlogBytes !== null && usedBytes > 0 && binlogBytes / usedBytes >= 0.25) advice.push(`Die Binärprotokolle brauchen ${formatBytes(binlogBytes)} – ${Math.round((binlogBytes / usedBytes) * 100)} % des Speichers. MySQL hebt jede Änderung ${expireDays !== null ? `${expireDays.toLocaleString("de-DE")} Tage` : "eine Zeit lang"} auf${input.settings.rowImage === "FULL" ? ", und zwar mit der ganzen Zeile (auch lange Abschriften)" : ""}. Kürzer aufheben würde viel Platz sparen – das ist eine Einstellung der Datenbank; bitte nur nach Rücksprache ändern.`);
  if (!advice.length) advice.push("Alles im grünen Bereich. Ab 80 % erscheint im Dashboard eine Warnung.");
  return { checkedAt: input.now.toISOString(), volumeGb: input.volumeGb, volumeBytes, usedBytes, percent, state, dataBytes, binlogBytes, binlogFiles: input.binlogFiles, parts, settings: { logBin: input.settings.logBin, expireDays, rowImage: input.settings.rowImage }, lastFullAt: input.lastFullAt ? input.lastFullAt.toISOString() : null, advice };
}
