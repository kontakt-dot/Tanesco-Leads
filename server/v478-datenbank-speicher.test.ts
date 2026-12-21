import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatBytes, storageReport, storageTableLabel } from "../shared/db-storage";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * Version 478 – nach dem 10.12. (der Speicher der Datenbank bei Railway war voll, ab 11:55 Uhr ließ sich nichts mehr speichern):
 * Der Speicher steht in Gespräche direkt neben „KI heute“ (Wunsch vom 10.12.: „da, wo wir auch die Kosten von den Gesprächen sehen“); ein Klick öffnet das Fenster
 * „Speicher der Datenbank“. Ab 80 % zusätzlich eine Warnung im Dashboard. Nur lesen – es wird nichts an der Datenbank geändert.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const GB = 1024 ** 3;
const base = { now: new Date("2026-12-10T12:00:00Z"), volumeGb: 50, innodbFilesBytes: null, binlogBytes: null, binlogFiles: null, redoBytes: null, settings: { logBin: true, expireSeconds: 2_592_000, rowImage: "FULL" }, lastFullAt: null };

describe("v478: Speicher der Datenbank rechnen", () => {
  it("belegt = Dateien von InnoDB + Binärprotokolle + Wiederherstellung; Anteil und Zustand", () => {
    const report = storageReport({ ...base, tables: [{ name: "callRecords", bytes: 3 * GB, rows: 21_000 }, { name: "leads", bytes: 0.5 * GB, rows: 9_000 }], innodbFilesBytes: 4 * GB, binlogBytes: 6 * GB, binlogFiles: 42, redoBytes: 0.1 * GB });
    expect(report.usedBytes).toBe(10.1 * GB); expect(report.percent).toBe(20.2); expect(report.state).toBe("gut"); expect(report.dataBytes).toBe(3.5 * GB);
    expect(report.parts.map((part) => [part.label, formatBytes(part.bytes)])).toEqual([["Binärprotokolle von MySQL (jede Änderung wird aufgehoben)", "6 GB"], ["Gespräche (Abschriften, Bewertungen, Daten vom Dialer)", "3 GB"], ["Von MySQL selbst (freier Platz in den Dateien, Rückgängig- und Wiederherstellungs-Speicher)", "614 MB"], ["Leads", "512 MB"]]);
    expect(report.parts.find((part) => part.key === "binlog")?.hint).toBe("42 Dateien"); expect(report.parts.find((part) => part.key === "t:callRecords")?.hint).toBe("etwa 21.000 Einträge");
    expect(report.settings).toEqual({ logBin: true, expireDays: 30, rowImage: "FULL" });
    expect(report.advice).toEqual(["Die Binärprotokolle brauchen 6 GB – 59 % des Speichers. MySQL hebt jede Änderung 30 Tage auf, und zwar mit der ganzen Zeile (auch lange Abschriften). Kürzer aufheben würde viel Platz sparen – das ist eine Einstellung der Datenbank; bitte nur nach Rücksprache ändern."]);
  });
  it("ab 80 % „wird knapp“, ab 95 % oder nach einer Meldung „voll“ – mit dem Weg bei Railway", () => {
    const knapp = storageReport({ ...base, tables: [{ name: "callRecords", bytes: 41 * GB, rows: null }] });
    expect(knapp).toMatchObject({ percent: 82, state: "knapp" }); expect(knapp.advice[0]).toContain("Bei Railway den Speicher vergrößern: Projekt → unter „MySQL“ das Feld „mysql-volume“ → Settings → „Live resize“ → „I want to resize the volume“ eintippen → neue Größe wählen.");
    expect(storageReport({ ...base, tables: [{ name: "callRecords", bytes: 48 * GB, rows: null }] }).state).toBe("voll");
    const full = storageReport({ ...base, tables: [{ name: "callRecords", bytes: 2 * GB, rows: null }], lastFullAt: new Date("2026-12-10T10:55:00Z") });
    expect(full).toMatchObject({ state: "voll", lastFullAt: "2026-12-10T10:55:00.000Z" }); expect(full.advice[0]).toContain("Solange der Speicher voll ist, lässt sich nichts speichern");
    expect(storageReport({ ...base, tables: [{ name: "callRecords", bytes: 2 * GB, rows: null }], lastFullAt: new Date("2026-12-08T10:55:00Z") }).state).toBe("gut"); // länger als einen Tag her
    expect(storageReport({ ...base, tables: [] }).advice).toEqual(["Alles im grünen Bereich. Ab 80 % erscheint im Dashboard eine Warnung."]);
  });
  it("ohne Angaben zu den Dateien: Tabellen samt freiem Platz darin; Namen in Worten; Größen deutsch", () => {
    const report = storageReport({ ...base, tables: [{ name: "leads", bytes: 100 * 1024 ** 2, free: 20 * 1024 ** 2, rows: 10 }, ...Array.from({ length: 8 }, (_, index) => ({ name: `t${index}`, bytes: 1024 ** 2, rows: 1 }))] });
    expect(report.usedBytes).toBe(128 * 1024 ** 2); expect(report.parts.find((part) => part.key === "rest")).toMatchObject({ label: "Weitere 3 Tabellen", bytes: 3 * 1024 ** 2 });
    expect(storageTableLabel("integrationEvents")).toBe("Übergaben an Käufer (Antworten der Schnittstellen)"); expect(storageTableLabel("unbekannt")).toBe("unbekannt");
    expect(formatBytes(4.8 * GB)).toBe("4,8 GB"); expect(formatBytes(350 * 1024 ** 2)).toBe("350 MB"); expect(formatBytes(0)).toBe("0 MB");
  });
});

describe("v478: Wo es steht und wer es sieht", () => {
  it("nur Inhaber und Admins: interne Abfrage, eingeschränkt, nur für Admins", () => {
    const routers = read("./routers.ts");
    for (const list of ["const INTERNAL_QUERIES = new Set([", "const RESTRICTED_QUERIES = new Set([", "const ADMIN_ONLY_QUERIES = new Set(["]) { const at = routers.indexOf(list); expect(routers.slice(at, routers.indexOf("]);", at)), list).toContain('"databaseStorage"'); }
    expect(routers).toContain("databaseStorage: leadopsProcedure.input(z.object({ force: z.boolean().optional() }).optional()).query(");
    const storage = read("./db-storage.ts"); expect(storage).toContain("SET SESSION information_schema_stats_expiry = 0"); expect(storage).toContain("SHOW BINARY LOGS"); expect(storage).not.toMatch(/\b(PURGE|SET PERSIST|SET GLOBAL|ALTER|DELETE|UPDATE)\b/); // nur lesen
    expect(read("./_core/trpc.ts")).toContain('if (database.kind === "speicher") noteStorageFull();');
  });
  it("Gespräche zeigt den Speicher direkt neben „KI heute“ (den Kosten der Gespräche) – nicht mehr auf API-Fehler; das Dashboard warnt ab 80 %", () => {
    const calls = read("../client/src/components/CallQaWorkspace.tsx"); expect(calls).toContain("<UsageStoragePanel />"); /* v501: „Dialer & Bewertung“ → „Verbrauch & Speicher“ (v499: Knopf oben rechts) */ expect(read("../client/src/components/UsageStorage.tsx")).toContain("<StorageDetails />");
    expect(read("../client/src/components/ApiErrorsWorkspace.tsx")).not.toContain("DatabaseStorage");
    expect(read("../client/src/components/LiveDashboard.tsx")).toContain("<StorageWarning />");
    const component = read("../client/src/components/DatabaseStorage.tsx"); expect(component).toContain('if (!report || report.state === "gut") return null;'); expect(component).toContain('storage.error ? <p className="af-empty">Die Zahlen sehen nur Inhaber und Admins.</p>');
    expect(component).toContain('<DialogContent className="fx-scope db-storage-dialog">'); expect(component.match(/\{open && <StorageDialog onClose=\{\(\) => setOpen\(false\)\} \/>\}/g)).toHaveLength(1); // v501: die Warnung öffnet das Fenster – in „Verbrauch & Speicher“ steht derselbe Inhalt gleich da
    const demo = read("../client/src/demo/" + "back" + "end.ts"); expect(demo).toContain('"leadops.databaseStorage": () => storageReport({');
  });
  it("Farben: rot nur im hellen, lila nur im dunklen Design", () => {
    const rules = read("../client/src/bausteine.css").split("\n").filter((line) => line.includes("cq-storage") || line.includes("db-storage-dialog"));
    expect(rules.length).toBeGreaterThan(10);
    for (const line of rules) { if (/#bc001d|#b42318|#fecdca|#fef3f2/i.test(line)) expect(line, line).toMatch(/^html:not\(\.dark\) /); if (/#a39bff|#c4b5fd|163,155,255/i.test(line)) expect(line, line).toMatch(/^html\.dark /); }
  });
  it("die Hilfe erklärt den Speicher und den Weg bei Railway", () => {
    expect(HELP_TOPICS.some((topic) => topic.id === "datenbank-speicher")).toBe(true); expect(HELP_TOPICS.at(-2)!.id).toBe("einstellungen");
    for (const question of ["Wie voll ist der Speicher der Datenbank?", "Wie vergrößere ich das Volume bei Railway?", "Was sind Binärprotokolle?", "Wo sehe ich den Speicher?"]) expect(helpAnswer(question), question).toContain("Speicher der Datenbank (seit Version 478");
    expect(helpAnswer("Wo sehe ich den Speicher?")).toContain("Qualitätskontrolle → „Controlling“ → links der Punkt „Verbrauch & Speicher“"); /* v499: oben rechts, v501: eigener Punkt, v524: „Einrichtung“ statt „Dialer & Bewertung“ */ expect(helpAnswer("Wo speichere ich die Einstellungen?")).not.toContain("Speicher der Datenbank (seit Version 478");
  });
});
