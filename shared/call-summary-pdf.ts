/**
 * v549 – Gesprächszusammenfassung als PDF (jsPDF – läuft im Browser): zeichnet genau die Zeilen aus summaryLines (shared/call-summary.ts).
 * Kein Logo, keine Angaben zu Aufnahme, Agent, Bewertung oder KI – siehe dort.
 */
import { jsPDF } from "jspdf";
import { summaryLines, type CallSummaryDownload } from "./call-summary";

const PAGE = { width: 210, height: 297, margin: 20 };
const FONT = { body: 10.5, heading: 12.5, title: 18, meta: 10, small: 8.5 };
const INK: [number, number, number] = [16, 24, 40]; const SOFT: [number, number, number] = [90, 90, 110];

export function buildCallSummaryPdf(data: CallSummaryDownload, createdAt: Date = new Date()): ArrayBuffer {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setProperties({ title: "Gesprächszusammenfassung" });
  const width = PAGE.width - PAGE.margin * 2; let y = PAGE.margin;
  const ensure = (needed: number) => { if (y + needed > PAGE.height - PAGE.margin) { doc.addPage(); y = PAGE.margin; } };
  const write = (value: string, size: number, style: "normal" | "bold" = "normal", color = INK, indent = 0, prefix = "") => {
    doc.setFont("helvetica", style); doc.setFontSize(size); doc.setTextColor(...color);
    const lines = doc.splitTextToSize(value, width - indent) as string[]; const lineHeight = size * 0.3527 * 1.45;
    lines.forEach((line, index) => { ensure(lineHeight); if (prefix && index === 0) doc.text(prefix, PAGE.margin + indent - 4, y); doc.text(line, PAGE.margin + indent, y); y += lineHeight; });
  };
  let ruled = false; const rule = () => { ensure(4); doc.setDrawColor(210, 210, 220); doc.setLineWidth(0.3); doc.line(PAGE.margin, y, PAGE.margin + width, y); y += 4; ruled = true; };
  for (const line of summaryLines(data, createdAt)) {
    if (!ruled && (line.kind === "heading" || line.kind === "text")) { y += 2; rule(); } // ohne Zeile „Kunde“: der Strich unter dem Kopf trotzdem
    if (line.kind === "title") { write(line.text, FONT.title, "bold"); y += 1; }
    else if (line.kind === "meta") write(line.text, FONT.meta, "normal", SOFT);
    else if (line.kind === "customer") { y += 1; write(line.text, FONT.body); y += 2; rule(); }
    else if (line.kind === "heading") { y += 3; write(line.text, FONT.heading, "bold"); y += 1; }
    else if (line.kind === "text") write(line.text, FONT.body);
    else if (line.kind === "item") write(line.text, FONT.body, "normal", INK, 5, "–");
    else if (line.kind === "row") write(`${line.label}: ${line.text}`, FONT.body);
    else if (line.kind === "foot") { y += 6; rule(); write(line.text, FONT.small, "normal", SOFT); }
  }
  return doc.output("arraybuffer");
}
