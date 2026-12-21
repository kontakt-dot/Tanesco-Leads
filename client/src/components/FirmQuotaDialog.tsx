import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { X } from "lucide-react";
import { useEffect } from "react";
import { firmOf } from "../../../shared/order-quota";
import { QuotaEditor, type QuotaSparte } from "./PartnerReport";

/**
 * v528 (Wunsch vom 21.12., 15:47: „Ich will, dass man bei Firmenkunden auch Wochenkontingente einstellen kann“): das Fenster mit den Kontingenten eines
 * Firmenkunden – dieselben Felder wie auf einer Karte unter „Plattformen“ (Menge, je Tag, Woche oder Monat, Kategorien). Es liest den Kunden immer neu
 * aus `firmQuotas`: Nach dem ersten Speichern hat er ein Konto, die Kontingente stehen dann gleich da.
 * v530 (Wunsch vom 21.12., 17:55): auch für Plattformen – `firmKey` ist der Schlüssel oder der Name des Kunden (wie in der Tabelle); bei einer Plattform
 * wird auf ihrer Karte unter „Plattformen“ gespeichert.
 */
export default function FirmQuotaDialog({ firmKey, categories, onClose }: { firmKey: string; categories: QuotaSparte[]; onClose: () => void }) {
  const list = trpc.leadops.firmQuotas.useQuery(undefined, { retry: false });
  const all = [...(list.data?.firms ?? []), ...(list.data?.platforms ?? [])];
  const firm = all.find((item) => item.key === firmKey) ?? firmOf(all, firmKey); const platform = firm?.kind === "plattform";
  useEffect(() => { const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); }; window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close); }, [onClose]);
  return <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 px-4 py-6" onClick={onClose}>
    <section className="surface-panel fq-dialog mx-auto w-full max-w-3xl p-6" role="dialog" aria-modal="true" aria-label={`Kontingent: ${firm?.name ?? firmKey}`} onClick={(event) => event.stopPropagation()}>
      <header className="fq-head"><div><span className="eyebrow">KONTINGENT</span><h2>{firm?.name ?? firmKey}</h2><p>So viele Leads soll der Kunde je Woche (oder je Tag, je Monat) bekommen – für alle Kategorien oder je Kategorie. Gezählt wird, was bei ihm angekommen ist, im laufenden Zeitraum – wie bei den Plattformen.</p>{platform ? <p className="fq-platform">Das ist dasselbe Kontingent wie auf der Karte{firm?.title ? ` „${firm.title}“` : ""} unter „Plattformen“ – ändern geht hier und dort.</p> : null}</div>
        <Button type="button" variant="ghost" size="sm" className="fq-close" aria-label="Schließen" onClick={onClose}><X aria-hidden="true" /></Button></header>
      {list.isLoading ? <p className="fq-note" role="status">Wird geladen …</p>
        : list.error ? <p className="fq-note is-bad">{list.error.message}</p>
        : !firm ? <p className="fq-note">Zu „{firmKey}“ gibt es bei uns kein Konto – nur Auslieferungen unter diesem Namen. Leg den Kunden unter „Kunden“ an, dann lässt sich ein Kontingent eintragen.</p>
        : firm.accountId === null ? <p className="fq-note">{platform ? `Für „${firm.name}“ gibt es unter „Plattformen“ noch keine Karte und bei uns kein Konto. Leg die Plattform unter „Plattformen“ an, dann lässt sich ein Kontingent eintragen.` : `Für „${firm.name}“ gibt es bei uns kein Konto – nur Auslieferungen unter diesem Namen. Leg den Kunden unter „Kunden“ an, dann lässt sich ein Kontingent eintragen.`}</p>
        : <div className="pr fq-scope"><QuotaEditor key={firm.accountId} accountId={firm.accountId} quotas={firm.quotas} categories={categories} who={firm.name} startNew /></div>}
    </section>
  </div>;
}
