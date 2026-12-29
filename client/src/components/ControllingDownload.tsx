import DownloadMenu, { type DownloadFormat } from "@/components/DownloadMenu";
import { toDateInput } from "@/lib/dashboardPeriod";
import { downloadCsv, downloadXlsx } from "@/lib/table-download";
import { trpc } from "@/lib/trpc";
import { useState } from "react";
import { toast } from "sonner";
import type { CallPeriodKey } from "../../../shared/call-period";
import { CONTROLLING_EXPORT_NAME, type ControllingExportArea } from "../../../shared/controlling-export";

/** v571: was zusätzlich zum Kunden in der Datei steht – im Menü in einem Satz */
export const CONTROLLING_DOWNLOAD_NOTE: Record<ControllingExportArea, string> = {
  nicht_ausgeliefert: "warum er nicht rausgeht und was hilft",
  kontingent: "auf wessen Kontingent er wartet und wann er rausgeht",
  gespraeche: "Zeit, Kampagne und Grund des Gesprächs",
  tracking: "wann er rausging, an wen, wie und wie lange er gewartet hat", // v576
};

/**
 * v571 (Wünsche vom 28.12., 16:54 und 16:59: „… bei API Controlling will ich generell jeden Lead auch als Liste runterladen können, Excel oder CSV“): „Liste
 * herunterladen“ in jedem Bereich von API Controlling – die angezeigten Leads (bei einer Auswahl nur die ausgewählten) mit den Angaben des Kunden und den
 * Spalten des Bereichs. Agent, Aufnahme, Gespräch und Opt-in stehen nie darin (shared/controlling-export.ts).
 */
export function ControllingDownload({ area, publicIds, period, total, picked = 0 }: { area: ControllingExportArea; /** die angezeigten bzw. ausgewählten Leads – ohne: alle des Bereichs */ publicIds?: string[]; /** Zeitraum der Gespräche */ period?: CallPeriodKey; total: number; picked?: number }) {
  const exporter = trpc.leadops.exportControllingLeads.useMutation(); const [busy, setBusy] = useState(false);
  const name = CONTROLLING_EXPORT_NAME[area];
  const pick = async (format: DownloadFormat) => {
    if (busy) return;
    if (publicIds && !publicIds.length) { toast.error("Es gibt keine Leads zum Herunterladen."); return; }
    setBusy(true);
    try {
      const table = await exporter.mutateAsync({ area, publicIds, period: period ?? null });
      if (!table.rows.length) { toast.error("Es gibt keine Leads zum Herunterladen."); return; }
      const file = `${name} ${toDateInput(new Date())}`;
      if (format === "xlsx") await downloadXlsx(table.columns, table.rows, file, name.slice(0, 31)); else downloadCsv(table.columns, table.rows, file);
      toast.success(`${table.rows.length.toLocaleString("de-DE")} ${table.rows.length === 1 ? "Zeile" : "Zeilen"} als ${format === "xlsx" ? "Excel-Datei" : "CSV-Datei"} gespeichert.`);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Das Herunterladen hat nicht geklappt."); } finally { setBusy(false); }
  };
  const what = picked ? (picked === 1 ? "Der ausgewählte Lead" : `Die ${picked.toLocaleString("de-DE")} ausgewählten Leads`) : total === 1 ? "Der eine Eintrag der Liste" : `Alle ${total.toLocaleString("de-DE")} Einträge der Liste`;
  return <DownloadMenu label="Liste herunterladen" menuLabel={`${name}: Liste herunterladen`} busy={busy} disabled={!total || busy} onPick={(format) => void pick(format)}
    note={`${what} – mit den Angaben des Kunden und dazu, ${CONTROLLING_DOWNLOAD_NOTE[area]}. Agent, Aufnahme und Gespräch stehen nicht darin.`} />;
}
