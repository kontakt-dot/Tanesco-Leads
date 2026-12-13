import { Button } from "@/components/ui/button";
import { ChevronDown, Download, FileSpreadsheet, FileText, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type DownloadFormat = "xlsx" | "csv";

/**
 * v497: Knopf „Herunterladen“ mit der Wahl Excel oder CSV – aussehen und bedienen wie „Leads exportieren“ (Seite „API-Fehler“ und Fenster
 * „Absagen auswerten“). Klick daneben oder Esc schließt das Menü.
 */
export default function DownloadMenu({ label, note, busy, disabled, onPick, menuLabel }: { label: string; note: string; busy: boolean; disabled?: boolean; onPick: (format: DownloadFormat) => void; menuLabel?: string }) {
  const [open, setOpen] = useState(false); const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", onDown); window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("pointerdown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);
  const pick = (format: DownloadFormat) => { setOpen(false); onPick(format); };
  return <div className="lt-export af-download" ref={ref}>
    <Button type="button" variant="outline" size="sm" aria-haspopup="menu" aria-expanded={open} disabled={disabled || busy} onClick={() => setOpen((value) => !value)}>
      {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}{busy ? "Wird erstellt …" : label}<ChevronDown className="lt-export-caret" aria-hidden="true" />
    </Button>
    {open && <div className="lt-export-menu" role="menu" aria-label={menuLabel ?? label}>
      <p>{note}</p>
      <button type="button" role="menuitem" onClick={() => pick("xlsx")}><FileSpreadsheet aria-hidden="true" /><span><b>Excel</b><small>.xlsx – für Excel und Numbers</small></span></button>
      <button type="button" role="menuitem" onClick={() => pick("csv")}><FileText aria-hidden="true" /><span><b>CSV</b><small>.csv – für alle anderen Programme</small></span></button>
    </div>}
  </div>;
}
