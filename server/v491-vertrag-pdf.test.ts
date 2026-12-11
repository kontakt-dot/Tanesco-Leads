import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildContractPdf } from "../shared/contract-pdf";
import { contractFileName, contractStarter, type ContractBlock } from "../shared/contracts";

/**
 * Version 491 – „Achte drauf, dass man den Vertrag richtig runterladen kann“ (11.12.): Dateiname ohne Umlaute (beim Hochladen wurde aus „Wärmepumpen“
 * „W_rmepumpen“), „PDF herunterladen“ lädt die Datei wirklich herunter, Datum bleibt bei den Unterschriften, keine Überschrift allein unten auf einer Seite,
 * lange Aufzählungspunkte mit hängendem Einzug. Alle Angaben erfunden.
 */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const values = { firma: "Beispiel GmbH", name: "Max Mustermann", strasse: "Musterstraße 1", plzOrt: "60311 Frankfurt am Main", email: "max@example.com", anbieterFirma: "Tanesco Digital GbR", anbieterAdresse: "Musterweg 1, 55252 Musterstadt", anbieterVertreter: "Erika Beispiel" };
/** Seiteninhalte der PDF (jsPDF schreibt je Seite einen Inhalts-Strom, ohne Kompression) */
const pages = (bytes: ArrayBuffer) => { const raw = Buffer.from(bytes).toString("latin1"); return raw.split("endstream").map((part) => part.slice(part.lastIndexOf("stream") + 6)).filter((part) => /\) Tj/.test(part)); };
const pageWith = (list: string[], text: string) => list.findIndex((page) => page.includes(`(${text}`));

describe("v491 – Vertrag als PDF richtig herunterladen", () => {
  it("Dateiname: ohne Umlaute und Sonderzeichen, mit Vertragsnummer – auch bei leerem Titel", () => {
    expect(contractFileName("V-2026-0002", "Rahmenvertrag Wärmepumpen-Leads")).toBe("V-2026-0002-Rahmenvertrag_Waermepumpen-Leads.pdf");
    expect(contractFileName("V-2026-0003", "Vertrag für Ölheizung – Spezial & Co.")).toBe("V-2026-0003-Vertrag_fuer_Oelheizung_Spezial_Co.pdf");
    expect(contractFileName("V-2026-0004", "Straße / Größe: Café")).toBe("V-2026-0004-Strasse_Groesse_Cafe.pdf");
    expect(contractFileName("", "   ")).toBe("Vertrag.pdf");
    expect(contractFileName("V-2026-0005", "x".repeat(200))).toMatch(/^V-2026-0005-x{60}\.pdf$/);
    for (const name of [contractFileName("V-1", "Wärme Öl Über"), contractFileName("V-2", "„Zitat“ € 45,00")]) expect(name).toMatch(/^[A-Za-z0-9._-]+$/);
  });

  it("Server, Seite des Kunden und Vorschau nutzen denselben Dateinamen; „PDF herunterladen“ lädt als Datei", () => {
    const server = read("server/contracts.ts");
    expect(server.match(/contractFileName\(row\.number, row\.title\)/g)?.length).toBe(3); // App, Seite des Kunden, Anhang der E-Mail
    expect(server).not.toContain('replace(/[^a-z0-9äöüß-]+/gi, "_")');
    expect(server).toContain("/api/vertrag/${row.token}/pdf?download=1");
    const route = read("server/contract-routes.ts");
    expect(route).toContain('String(req.query.download ?? "") === "1" ? "attachment" : "inline"');
    expect(route).toContain("filename*=UTF-8''${encodeURIComponent(fileName)}");
    expect(read("client/src/demo/" + "back" + "end.ts")).toContain("fileName: contractFileName(String(row.number ?? \"\"), String(row.title ?? \"\"))");
  });

  it("Datum und Unterschriften stehen zusammen auf einer Seite – auch ohne Seitenumbruch in der Vorlage", () => {
    for (const kind of ["waermekraft", "leadliefervertrag", "testphase"] as const) {
      const { title, blocks } = contractStarter(kind);
      const list = pages(buildContractPdf({ title, blocks, values }));
      const date = pageWith(list, "Datum: ");
      expect(date, kind).toBeGreaterThanOrEqual(0);
      expect(pageWith(list, "Unterschrift Kunde"), kind).toBe(date);
      expect(pageWith(list, "Unterschrift Anbieter"), kind).toBe(date);
    }
    // ohne Seitenumbruch und mit viel Text davor: das Datum rutscht mit den Unterschriften auf die nächste Seite
    const filler: ContractBlock[] = Array.from({ length: 38 }, (_, i) => ({ id: `t${i}`, type: "text", text: `Absatz ${i + 1}: Dieser Text füllt die Seite, damit das Datum unten ankommt.` }));
    const tail: ContractBlock[] = [{ id: "d", type: "date", label: "Datum", mode: "unterschrift", value: null }, { id: "s1", type: "signature", party: "anbieter", label: "Unterschrift Anbieter" }, { id: "s2", type: "signature", party: "kunde", label: "Unterschrift Kunde" }];
    for (let count = 30; count <= 38; count += 1) {
      const list = pages(buildContractPdf({ title: "Probe", blocks: [...filler.slice(0, count), ...tail], values }));
      expect(pageWith(list, "Unterschrift Kunde"), `${count} Absätze`).toBe(pageWith(list, "Datum: "));
    }
  });

  it("keine Überschrift allein unten; Aufzählung mit hängendem Einzug (Punkt und Text getrennt gesetzt)", () => {
    const pdf = read("shared/contract-pdf.ts");
    expect(pdf).toContain('case "heading": keep(24, 4);');
    expect(pdf).toContain('if (index === 0) doc.text("•", PAGE.margin + 2, y); doc.text(part, PAGE.margin + 6, y);');
    const blocks: ContractBlock[] = [{ id: "b", type: "bullets", items: ["Projektstart: so schnell wie möglich, in 1 bis 3 Monaten, in 3 bis 6 Monaten – nicht in 6 bis 12 Monaten oder später", ""] }];
    const page = pages(buildContractPdf({ title: "Probe", blocks, values }))[0];
    expect(page.match(/\(\x95\) Tj/g)?.length).toBe(1); // ein Punkt – der leere Eintrag bekommt keinen
    expect(page).toContain("(Monaten oder sp"); // zweite Zeile als eigene Zeile, ohne Punkt davor
  });
});
