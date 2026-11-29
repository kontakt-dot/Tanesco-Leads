import { Info } from "lucide-react";
import { useRef, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * v400: ⓘ mit Erklärung zum Anklicken bzw. Antippen. Bis v399 stand die Erklärung nur im „title“ – beim Klicken kam nichts,
 * auf dem Handy nie. Mit der Maus öffnet sie schon beim Drüberfahren; ein Klick lässt sie offen, ein zweiter Klick,
 * ein Klick daneben oder Esc schließt sie.
 */
export function InfoTip({ label, text, className = "" }: { label: string; text: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  return <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) pinned.current = false; }}>
    <PopoverTrigger asChild>
      <button type="button" className={`info-tip-trigger ${className}`.trim()} aria-label={`Erklärung: ${label}`}
        onPointerEnter={(event) => { if (event.pointerType === "mouse") setOpen(true); }}
        onPointerLeave={(event) => { if (event.pointerType === "mouse" && !pinned.current) setOpen(false); }}
        onClick={(event) => { event.preventDefault(); event.stopPropagation(); if (open && pinned.current) { pinned.current = false; setOpen(false); } else { pinned.current = true; setOpen(true); } }}>
        <Info aria-hidden="true" />
      </button>
    </PopoverTrigger>
    <PopoverContent side="top" align="center" sideOffset={6} className="info-tip" onOpenAutoFocus={(event) => event.preventDefault()} onCloseAutoFocus={(event) => event.preventDefault()}>
      <strong>{label}</strong><span>{text}</span>
    </PopoverContent>
  </Popover>;
}
