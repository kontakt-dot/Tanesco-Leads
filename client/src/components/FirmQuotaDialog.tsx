import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { X } from "lucide-react";
import { useEffect } from "react";
import { QuotaEditor, type QuotaSparte } from "./PartnerReport";

/**
 * v528 (Wunsch vom 21.12., 15:47: „Ich will, dass man bei Firmenkunden auch Wochenkontingente einstellen kann“): das Fenster mit den Kontingenten eines
 * Firmenkunden – dieselben Felder wie auf einer Karte unter „Plattformen“ (Menge, je Tag, Woche oder Monat, Kategorien). Es liest den Kunden immer neu
 * aus `firmQuotas`: Nach dem ersten Speichern hat er ein Konto, die Kontingente stehen dann gleich da.
 */
export default function FirmQuotaDialog({ firmKey, categories, onClose }: { firmKey: string; categories: QuotaSparte[]; onClose: () => void }) {
  const list = trpc.leadops.firmQuotas.useQuery(undefined, { retry: false });
  const firm = list.data?.firms.find((item) => item.key === firmKey) ?? null;
  useEffect(() => { const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); }; window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close); }, [onClose]);
  return <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 px-4 py-6" onClick={onClose}>
    <section className="surface-panel fq-dialog mx-auto w-full max-w-3xl p-6" role="dialog" aria-modal="true" aria-label={`Kontingent: ${firm?.name ?? "Firmenkunde"}`} onClick={(event) => event.stopPropagation()}>
      <header className="fq-head"><div><span className="eyebrow">KONTINGENT</span><h2>{firm?.name ?? "Firmenkunde"}</h2><p>So viele Leads soll der Kunde je Woche (oder je Tag, je Monat) bekommen – für alle Kategorien oder je Kategorie. Gezählt wird, was bei ihm angekommen ist, im laufenden Zeitraum – wie bei den Plattformen.</p></div>
        <Button type="button" variant="ghost" size="sm" className="fq-close" aria-label="Schließen" onClick={onClose}><X aria-hidden="true" /></Button></header>
      {list.isLoading ? <p className="fq-note" role="status">Wird geladen …</p>
        : list.error ? <p className="fq-note is-bad">{list.error.message}</p>
        : !firm ? <p className="fq-note">Diesen Firmenkunden gibt es nicht mehr.</p>
        : firm.accountId === null ? <p className="fq-note">Für „{firm.name}“ gibt es bei uns kein Konto – nur Auslieferungen unter diesem Namen. Leg den Kunden unter „Kunden“ an, dann lässt sich ein Kontingent eintragen.</p>
        : <div className="pr fq-scope"><QuotaEditor key={firm.accountId} accountId={firm.accountId} quotas={firm.quotas} categories={categories} who={firm.name} startNew /></div>}
    </section>
  </div>;
}
