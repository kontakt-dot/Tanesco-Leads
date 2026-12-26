import { useState } from "react";
import { toast } from "sonner";
import DownloadMenu, { type DownloadFormat } from "@/components/DownloadMenu";
import { downloadCsv, downloadXlsxBook } from "@/lib/table-download";
import { trpc } from "@/lib/trpc";
import { DELIVERY_REPORT_EMPTY, DELIVERY_REPORT_MENU_NOTE, reportCsvCells } from "../../../shared/delivery-report";

/** v563: die Filter des Dashboards (dieselben wie die Auslieferungsverteilung) */
export type DeliveryReportInput = { from?: Date; until?: Date; categoryIds?: number[]; customers?: unknown; suppliers?: unknown };

/**
 * v563 – Knopf „Lieferbericht“ über der Auslieferungsverteilung (Wunsch vom 26.12., 16:05: „Lieferbericht download – Excel/CSV, Kunde, Leads, wann, Gebiete, Geld,
 * KPIs, Kategorie, Auslieferzeit“). Excel: Blätter „Übersicht“ (je Kunde) und „Leads“ (je angekommenem Lead) · CSV: die Leads.
 */
export default function DeliveryReportButton({ input }: { input: DeliveryReportInput | null }) {
  const utils = trpc.useUtils(); const [busy, setBusy] = useState(false);
  const pick = async (format: DownloadFormat) => {
    if (!input || busy) return; setBusy(true);
    try {
      const report = await utils.leadops.deliveryReport.fetch(input as never);
      if (!report.shown) { toast.info(DELIVERY_REPORT_EMPTY); return; }
      if (format === "xlsx") await downloadXlsxBook([report.overview, report.leads], report.fileName);
      else { const csv = reportCsvCells(report.leads); downloadCsv(csv.columns, csv.rows, report.fileName); }
      toast.success(`${report.title}: ${report.shown.toLocaleString("de-DE")} ${report.shown === 1 ? "Lead" : "Leads"} heruntergeladen.`);
      for (const note of report.notes) toast.info(note);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Der Lieferbericht ließ sich nicht erstellen."); }
    finally { setBusy(false); }
  };
  return <DownloadMenu label="Lieferbericht" menuLabel="Lieferbericht herunterladen" note={DELIVERY_REPORT_MENU_NOTE} busy={busy} disabled={!input} onPick={(format) => void pick(format)} />;
}
