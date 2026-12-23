import { trpc } from "@/lib/trpc";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { CALL_SUMMARY_BUTTON, CALL_SUMMARY_HINT, summaryFileName } from "../../../shared/call-summary";
import { buildCallSummaryPdf } from "../../../shared/call-summary-pdf";

/**
 * v549 (Wunsch vom 23.12., 11:00: „… bei Gespräche eine Zusammenfassung runterladen können, aber ohne, dass man irgendwas von der Aufnahme merkt …
 * bei Leads … und auch generell bei der Qualitätskontrolle“): Knopf „Zusammenfassung herunterladen“ – im Gespräch und auf der Lead-Seite.
 * Der Server liefert den Text (shared/call-summary.ts), der Browser baut daraus das PDF und lädt es herunter.
 */
export function savePdf(bytes: ArrayBuffer, fileName: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = fileName; document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export default function CallSummaryDownload({ callId, className = "" }: { callId: number; className?: string }) {
  const make = trpc.leadops.callSummaryDownload.useMutation({
    onSuccess: (data) => {
      try { const fileName = summaryFileName(data); savePdf(buildCallSummaryPdf(data), fileName); toast.success(`${fileName} heruntergeladen.`); }
      catch (error) { toast.error(error instanceof Error ? error.message : "Die Datei ließ sich nicht erstellen."); }
    },
    onError: (error) => toast.error(error.message),
  });
  return <button type="button" className={`csd-button ${className}`.trim()} disabled={make.isPending} title={CALL_SUMMARY_HINT} onClick={() => make.mutate({ callId })}><Download aria-hidden="true" /><span>{make.isPending ? "Wird erstellt …" : CALL_SUMMARY_BUTTON}</span></button>;
}
