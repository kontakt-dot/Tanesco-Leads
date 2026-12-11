/**
 * Version 492 – Verträge archivieren und löschen (Wunsch vom 11.12.: „Dass man hier auch die Verträge wieder löschen kann oder archivieren“).
 * Archivieren, Zurückholen, Löschen und Wiederherstellen stehen im Verlauf in der App – nie im Nachweis beim Kunden (PDF und Vertragsseite).
 * Gelöschte Verträge bleiben 30 Tage zurückholbar; die Datenbank bekommt dafür archivedAt, deletedAt und purgedAt.
 * Alle Namen und Angaben sind erfunden.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CONTRACT_DELETED_KEEP_DAYS, CONTRACT_EVENT_LABEL, CONTRACT_PURGED_TITLE, contractGoneAt, contractStarter, renderContractHtml, type ContractEventKind } from "../shared/contracts";
import { proofEvents, summarizeContractEvents } from "../shared/contract-tracking";

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 11, 9, minutes));
const events: Array<{ kind: ContractEventKind; createdAt: Date; note?: string | null }> = [
  { kind: "erstellt", createdAt: at(0) }, { kind: "gesendet", createdAt: at(1), note: "an kunde@beispiel.example" }, { kind: "angesehen", createdAt: at(5) },
  { kind: "unterschrieben", createdAt: at(9), note: "Max Beispiel (gezeichnet)" }, { kind: "archiviert", createdAt: at(20) }, { kind: "zurueckgeholt", createdAt: at(21) },
  { kind: "geloescht", createdAt: at(22) }, { kind: "wiederhergestellt", createdAt: at(23) },
];

describe("Version 492 – Verträge archivieren und löschen", () => {
  it("v492.1 Archiv und Löschen stehen nie im Nachweis beim Kunden – nur die Schritte der Unterschrift", () => {
    expect(proofEvents(events).map((event) => event.kind)).toEqual(["erstellt", "gesendet", "angesehen", "unterschrieben"]);
    const starter = contractStarter("leer");
    const html = renderContractHtml({ title: "Testvertrag", blocks: starter.blocks }, { mode: "unterschrieben", values: { firma: "Beispiel GmbH" }, signature: { name: "Max Beispiel", image: null, signedAt: at(9), ip: "203.0.113.5", userAgent: "Test", documentHash: "a".repeat(64), signedHash: "b".repeat(64) }, events });
    expect(html).toContain("Elektronisch unterschrieben");
    for (const kind of ["archiviert", "zurueckgeholt", "geloescht", "wiederhergestellt"] as const) expect(html).not.toContain(CONTRACT_EVENT_LABEL[kind]);
    // die Zählung des Verlaufs (geöffnet, gelesen …) bleibt davon unberührt
    expect(summarizeContractEvents(events).views.count).toBe(1);
  });

  it("v492.2 eigene Wörter im Verlauf der App; 30 Tage zurückholbar – danach steht ein fester Titel, die Nummer bleibt", () => {
    expect([CONTRACT_EVENT_LABEL.archiviert, CONTRACT_EVENT_LABEL.zurueckgeholt, CONTRACT_EVENT_LABEL.geloescht, CONTRACT_EVENT_LABEL.wiederhergestellt]).toEqual(["Archiviert", "Aus dem Archiv zurückgeholt", "Gelöscht", "Wiederhergestellt"]);
    expect(CONTRACT_DELETED_KEEP_DAYS).toBe(30);
    expect(contractGoneAt("2026-12-11T20:40:00.000Z").toISOString()).toBe("2027-01-10T20:40:00.000Z");
    expect(CONTRACT_PURGED_TITLE).toBe("Gelöschter Vertrag");
  });

  it("v492.3 Datenbank: drei neue Spalten an den Verträgen, vier neue Schritte im Verlauf – Migration 0150 im Verzeichnis", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const sql = fs.readFileSync(path.join(root, "drizzle", "0150_vertraege_archiv.sql"), "utf8");
    for (const column of ["archivedAt", "deletedAt", "purgedAt"]) expect(sql).toContain(`ALTER TABLE \`contracts\` ADD \`${column}\` timestamp NULL;`);
    expect(sql).toContain("'archiviert','zurueckgeholt','geloescht','wiederhergestellt'");
    const journal = JSON.parse(fs.readFileSync(path.join(root, "drizzle", "meta", "_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string }> };
    expect(journal.entries.find((entry) => entry.idx === 150)).toMatchObject({ idx: 150, tag: "0150_vertraege_archiv" }); // v493: danach 0151
  });
});
