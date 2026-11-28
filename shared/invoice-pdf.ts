/**
 * Rechnung als PDF (Version 393) – jsPDF, läuft im Browser (Vorschau) und auf dem Server (Download, E-Mail-Anhang).
 * Aufbau nach DIN 5008: Absenderzeile über der Anschrift, rechts die Rechnungsangaben, Positionen als Tabelle, Summen, Steuerhinweis,
 * Zahlungstext und unten auf jeder Seite drei Spalten mit Firma, Kontakt/Steuer und Bankverbindung. Entwürfe tragen „ENTWURF“.
 */
import { jsPDF } from "jspdf";
import { effectiveTaxRate, fillInvoiceText, formatDate, isDraftNumber, KIND_LABEL, lineNetOf, money, periodLabel, taxNote, type InvoiceItemInput, type InvoiceKind, type InvoiceProfile, type TaxMode } from "./invoices";

export type InvoicePdfInput = {
  invoice: {
    invoiceNumber: string; kind: InvoiceKind; status: string; recipientName: string; recipientCompany?: string | null; recipientStreet?: string | null; recipientPostalCode?: string | null; recipientCity?: string | null; recipientCountry?: string | null; recipientVatId?: string | null;
    invoiceDate?: Date | string | null; dueAt?: Date | string | null; periodStart?: Date | string | null; periodEnd?: Date | string | null; netAmount: number | string; taxRate: number | string; taxAmount: number | string; amount: number | string; taxMode: TaxMode;
    intro?: string | null; remark?: string | null; relatedNumber?: string | null; customerNumber?: string | null; dunningLevel?: number;
  };
  items: Array<InvoiceItemInput & { lineNet?: number | string }>;
  profile: InvoiceProfile;
};

/** Markenrot der Rechnung – im PDF und in der Vorschau auf der Seite gleich, unabhängig vom hellen oder dunklen Design. */
export const INVOICE_BRAND = "#bc001d";
const INK: [number, number, number] = [16, 24, 40]; const MUTED: [number, number, number] = [102, 112, 133]; const LINE: [number, number, number] = [228, 231, 236]; const BRAND: [number, number, number] = [188, 0, 29]; const SOFT: [number, number, number] = [247, 248, 250];
const W = 210; const H = 297; const L = 20; const R = 190; const FOOTER = 268;
const eur = (value: number | string) => money(value).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
const qty = (value: number) => Number(value).toLocaleString("de-DE", { maximumFractionDigits: 3 });
const clean = (value: string | null | undefined) => String(value ?? "").replace(/[^\S\n]+/g, " ").trim();
const COUNTRY: Record<string, string> = { AT: "Österreich", CH: "Schweiz", NL: "Niederlande", BE: "Belgien", LU: "Luxemburg", FR: "Frankreich", IT: "Italien", ES: "Spanien", PL: "Polen", DK: "Dänemark", CZ: "Tschechien", US: "USA", GB: "Vereinigtes Königreich", TR: "Türkei" };

export function buildInvoicePdf(input: InvoicePdfInput): jsPDF {
  const { invoice, items, profile } = input;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const color = (rgb: [number, number, number]) => doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  const fill = (rgb: [number, number, number]) => doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  const stroke = (rgb: [number, number, number]) => doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  const font = (style: "normal" | "bold", size: number) => { doc.setFont("helvetica", style); doc.setFontSize(size); };
  const draft = invoice.status === "entwurf" || isDraftNumber(invoice.invoiceNumber);
  const number = draft ? "Entwurf" : invoice.invoiceNumber;
  const title = invoice.kind === "storno" ? "Stornorechnung" : invoice.dunningLevel ? KIND_LABEL.rechnung : KIND_LABEL[invoice.kind] ?? "Rechnung";

  const footer = () => {
    stroke(LINE); doc.setLineWidth(0.2); doc.line(L, FOOTER, R, FOOTER);
    font("normal", 7.2); color(MUTED);
    const col1 = [profile.company, profile.street, [profile.postalCode, profile.city].filter(Boolean).join(" "), profile.managingDirector ? `Geschäftsführung: ${profile.managingDirector}` : ""].filter(Boolean);
    const col2 = [profile.email, profile.phone, profile.website, profile.vatId ? `USt-IdNr.: ${profile.vatId}` : "", profile.taxNumber ? `Steuernummer: ${profile.taxNumber}` : "", profile.register].filter(Boolean);
    const col3 = [profile.bankName, profile.iban ? `IBAN: ${profile.iban.replace(/(.{4})/g, "$1 ").trim()}` : "", profile.bic ? `BIC: ${profile.bic}` : ""].filter(Boolean);
    [col1, col2, col3].forEach((lines, index) => lines.slice(0, 6).forEach((line, row) => doc.text(clean(line).slice(0, 60), L + index * 58, FOOTER + 4.5 + row * 3.4)));
  };
  const watermark = () => {
    if (!draft) return;
    doc.saveGraphicsState(); doc.setGState(new (doc as unknown as { GState: new (options: { opacity: number }) => unknown }).GState({ opacity: 0.08 }) as never);
    font("bold", 92); color(INK); doc.text("ENTWURF", W / 2, H / 2 + 10, { align: "center", angle: 35 }); doc.restoreGraphicsState();
  };
  const newPage = () => { footer(); watermark(); doc.addPage(); fill(BRAND); doc.rect(0, 0, W, 2.2, "F"); return 24; };

  // Kopf: schmales Band in Markenrot, Firma links, Anschrift und Kontakt rechts
  fill(BRAND); doc.rect(0, 0, W, 2.2, "F");
  font("bold", 17); color(INK); doc.text(clean(profile.company) || "Rechnungssteller", L, 22);
  font("normal", 8.5); color(MUTED);
  [profile.street, [profile.postalCode, profile.city].filter(Boolean).join(" "), profile.email, profile.phone, profile.website].filter(Boolean).forEach((line, index) => doc.text(clean(line), R, 15 + index * 4, { align: "right" }));

  // Absenderzeile und Anschrift (Fensterbereich)
  font("normal", 7); color(MUTED);
  const sender = [profile.company, profile.street, [profile.postalCode, profile.city].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
  if (sender) { doc.text(clean(sender).slice(0, 90), L, 50); stroke(LINE); doc.setLineWidth(0.15); doc.line(L, 51.2, L + Math.min(85, doc.getTextWidth(clean(sender).slice(0, 90))), 51.2); }
  font("normal", 10.5); color(INK);
  const company = clean(invoice.recipientCompany); const person = clean(invoice.recipientName);
  const recipient = [company || person, company && person && company !== person ? `z. Hd. ${person}` : "", clean(invoice.recipientStreet), [clean(invoice.recipientPostalCode), clean(invoice.recipientCity)].filter(Boolean).join(" "), invoice.recipientCountry && invoice.recipientCountry.toUpperCase() !== "DE" ? (COUNTRY[invoice.recipientCountry.toUpperCase()] ?? invoice.recipientCountry.toUpperCase()) : ""].filter(Boolean);
  recipient.slice(0, 6).forEach((line, index) => doc.text(line.slice(0, 60), L, 57 + index * 5));

  // Rechnungsangaben rechts
  const meta: Array<[string, string]> = [["Rechnungsnummer", number], ["Rechnungsdatum", invoice.invoiceDate ? formatDate(invoice.invoiceDate) : formatDate(new Date())]];
  if (invoice.periodStart && invoice.periodEnd) meta.push(["Leistungszeitraum", periodLabel(invoice.periodStart, invoice.periodEnd)]);
  else meta.push(["Leistungsdatum", invoice.invoiceDate ? formatDate(invoice.invoiceDate) : formatDate(new Date())]);
  if (invoice.customerNumber) meta.push(["Kundennummer", invoice.customerNumber]);
  if (invoice.recipientVatId) meta.push(["USt-IdNr. Kunde", invoice.recipientVatId]);
  if (invoice.kind === "rechnung" && invoice.dueAt) meta.push(["Fällig am", formatDate(invoice.dueAt)]);
  if (invoice.relatedNumber) meta.push([invoice.kind === "storno" ? "Storniert" : "Bezug", invoice.relatedNumber]);
  fill(SOFT); doc.roundedRect(120, 46, R - 120, 9 + meta.length * 5.2, 2, 2, "F");
  meta.forEach(([label, value], index) => { const y = 52.5 + index * 5.2; font("normal", 8.3); color(MUTED); doc.text(label, 124, y); font("bold", 8.6); color(INK); doc.text(value.slice(0, 32), R - 4, y, { align: "right" }); });

  // Titel und Einleitung
  let y = 104;
  font("bold", 16); color(INK); doc.text(`${title} ${draft ? "(Entwurf)" : number}`, L, y); y += 9;
  font("normal", 10); color(INK);
  const intro = clean(invoice.intro);
  if (intro) { const greeting = /^(sehr|hallo|guten|liebe)/i.test(intro) ? "" : "Sehr geehrte Damen und Herren,"; if (greeting) { doc.text(greeting, L, y); y += 6; } for (const line of doc.splitTextToSize(intro, R - L) as string[]) { doc.text(line, L, y); y += 4.8; } y += 3; }

  // Positionen
  const cols = { pos: L + 2, title: L + 12, qty: 128, unit: 131, price: 163, total: R - 2 };
  const head = () => { fill(SOFT); doc.rect(L, y - 4.6, R - L, 7.2, "F"); font("bold", 8.3); color(MUTED); doc.text("Pos.", cols.pos, y); doc.text("Beschreibung", cols.title, y); doc.text("Menge", cols.qty, y, { align: "right" }); doc.text("Einheit", cols.unit, y); doc.text("Einzelpreis", cols.price, y, { align: "right" }); doc.text("Gesamt", cols.total, y, { align: "right" }); y += 7; };
  head();
  let position = 0;
  for (const item of items) {
    const isText = item.kind === "text";
    const titleLines = doc.splitTextToSize(clean(item.title), isText ? R - L - 14 : 100) as string[]; const descLines = item.description ? doc.splitTextToSize(clean(item.description), isText ? R - L - 14 : 100) as string[] : [];
    const needed = titleLines.length * 4.6 + descLines.length * 4 + 3.4;
    if (y + needed > FOOTER - 32) { y = newPage(); head(); }
    if (!isText) { position += 1; font("normal", 9.3); color(MUTED); doc.text(String(position), cols.pos, y); }
    font(isText ? "normal" : "bold", 9.3); color(INK); titleLines.forEach((line, index) => doc.text(line, cols.title, y + index * 4.6));
    if (!isText) {
      font("normal", 9.3); color(INK);
      doc.text(qty(Number(item.quantity)), cols.qty, y, { align: "right" }); doc.text(clean(item.unitName) || "Stück", cols.unit, y);
      doc.text(eur(item.unitPrice), cols.price, y, { align: "right" }); doc.text(eur(item.lineNet ?? lineNetOf(item)), cols.total, y, { align: "right" });
    }
    let rowY = y + titleLines.length * 4.6;
    if (descLines.length) { font("normal", 8.2); color(MUTED); descLines.forEach((line) => { doc.text(line, cols.title, rowY - 0.6); rowY += 4; }); }
    y = rowY + 1.4; stroke(LINE); doc.setLineWidth(0.15); doc.line(L, y - 2.6, R, y - 2.6); y += 2;
  }

  // Summen
  if (y + 34 > FOOTER - 6) y = newPage();
  const rate = effectiveTaxRate(Number(invoice.taxRate), invoice.taxMode);
  const sums: Array<[string, string, boolean]> = [["Nettobetrag", eur(invoice.netAmount), false], [invoice.taxMode === "standard" ? `zzgl. Umsatzsteuer ${rate.toLocaleString("de-DE")} %` : "Umsatzsteuer", eur(invoice.taxAmount), false], [invoice.kind === "storno" ? "Stornobetrag" : "Rechnungsbetrag", eur(invoice.amount), true]];
  y += 2;
  sums.forEach(([label, value, strong]) => {
    if (strong) { stroke(INK); doc.setLineWidth(0.35); doc.line(120, y - 4.2, R, y - 4.2); }
    font(strong ? "bold" : "normal", strong ? 11 : 9.5); color(INK); doc.text(label, 122, y); doc.text(value, R - 2, y, { align: "right" }); y += strong ? 7 : 5.6;
  });
  stroke(BRAND); doc.setLineWidth(0.6); doc.line(120, y - 5.4, R, y - 5.4);
  y += 4;

  // Hinweise: Steuer, Zahlung, Bemerkung
  font("normal", 9.5); color(INK);
  const paragraphs = [taxNote(invoice.taxMode), invoice.kind === "rechnung" && !draft ? fillInvoiceText(clean(profile.closing), { nummer: invoice.invoiceNumber, faellig: invoice.dueAt ? formatDate(invoice.dueAt) : "", betrag: eur(invoice.amount) }) : invoice.kind === "rechnung" ? "Rechnungsnummer und Fälligkeit werden beim Festschreiben vergeben." : "Der Betrag wird mit der stornierten Rechnung verrechnet.", clean(invoice.remark)].filter(Boolean);
  for (const paragraph of paragraphs) {
    const lines = doc.splitTextToSize(paragraph, R - L) as string[];
    if (y + lines.length * 4.8 > FOOTER - 6) y = newPage();
    for (const line of lines) { doc.text(line, L, y); y += 4.8; }
    y += 2.4;
  }
  if (y + 10 < FOOTER - 6) { doc.text("Mit freundlichen Grüßen", L, y + 2); font("bold", 9.5); doc.text(clean(profile.company), L, y + 7); }

  footer(); watermark();
  // Seitenzahlen
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) { doc.setPage(page); font("normal", 7.2); color(MUTED); doc.text(`Seite ${page} von ${pages}`, R, FOOTER + 25, { align: "right" }); if (page > 1) { font("bold", 8); color(INK); doc.text(`${title} ${number}`, L, 14); } }
  return doc;
}

export const invoiceFileName = (invoice: { invoiceNumber: string; kind: InvoiceKind; status: string }) => `${invoice.kind === "storno" ? "Stornorechnung" : "Rechnung"}_${invoice.status === "entwurf" || isDraftNumber(invoice.invoiceNumber) ? "Entwurf" : invoice.invoiceNumber}.pdf`.replace(/[^\wÄÖÜäöüß.\-]+/g, "_");
