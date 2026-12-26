import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Plus, X } from "lucide-react";
import { REFILL_CHOOSABLE_DAYS, REFILL_DAY_NAMES, REFILL_HOUR, REFILL_KOMBI_NOT_READY, REFILL_KOMBI_OFF, refillKombiText, refillSummary, type RefillPlan } from "../../../shared/refill";

/** v562: Stand der Kombi-Leads für den Haken „Kombi-Leads mitliefern“ (getOrderWorkspace) */
export type RefillKombi = { ready: boolean; enabled: boolean; waitDays: number; categoryId: number | null; others: Array<{ orderNumber: string; name: string; buyerName: string }> };

/**
 * v560 – Kasten „Nachliefern“ in der Auslieferung (Wunsch vom 26.12., 16:23: „… bei der Auslieferung einfach einstellen … wann wir was nochmal ausliefern, die Menge,
 * Wochentage, Wartezeit“; 16:27: „… simpel, selbsterklärend“). Ist das Kontingent im Dashboard voll, warten weitere Leads – hier steht, wann sie nachgeliefert
 * werden: an welchen Tagen, wie viele je Tag („leer“ = der Rest), je ab 8 Uhr, nie montags; spätestens am letzten Tag in der Woche danach.
 */
export function RefillBox({ value, onChange, kombi = null }: { value: RefillPlan; onChange: (next: RefillPlan) => void; /** v562 */ kombi?: RefillKombi | null }) {
  const used = new Set(value.days.map((entry) => entry.day));
  const free = REFILL_CHOOSABLE_DAYS.filter((day) => !used.has(day));
  const setDay = (index: number, patch: Partial<RefillPlan["days"][number]>) => onChange({ ...value, days: value.days.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)).sort((a, b) => a.day - b.day) });
  const remove = (index: number) => onChange({ ...value, days: value.days.filter((_, at) => at !== index) });
  const add = () => { if (free.length) onChange({ ...value, days: [...value.days, { day: free[0], amount: null }].sort((a, b) => a.day - b.day) }); };
  return <div className="of-refill">
    <label className="of-refill-switch"><div><strong>Wartende Leads nachliefern</strong><small>Ist das Kontingent im Dashboard voll, warten weitere Leads. Hier stellst du ein, wann sie nachgeliefert werden – nur so viele, wie ins Kontingent passen.</small></div><Switch checked={value.on} onCheckedChange={(checked) => onChange({ ...value, on: checked })} aria-label="Wartende Leads nachliefern" /></label>
    {value.on ? <>
      <ul className="of-refill-days" aria-label="Tage zum Nachliefern">
        {value.days.map((entry, index) => <li key={entry.day}>
          <select className="of-refill-day" aria-label="Wochentag" value={entry.day} onChange={(event) => setDay(index, { day: Number(event.target.value) })}>
            {REFILL_CHOOSABLE_DAYS.filter((day) => day === entry.day || !used.has(day)).map((day) => <option key={day} value={day}>{REFILL_DAY_NAMES[day - 1]}</option>)}
          </select>
          <span className="of-refill-amount"><Input type="number" min="1" inputMode="numeric" aria-label={`Leads am ${REFILL_DAY_NAMES[entry.day - 1]} – leer heißt: der Rest`} placeholder="der Rest" value={entry.amount ?? ""} onChange={(event) => { const raw = event.target.value.trim(); const amount = raw === "" ? null : Math.round(Number(raw)); setDay(index, { amount: amount !== null && Number.isFinite(amount) && amount >= 1 ? amount : null }); }} /><em>Leads</em></span>
          <span className="of-refill-from">ab {REFILL_HOUR} Uhr</span>
          {value.days.length > 1 ? <button type="button" className="of-refill-remove" aria-label={`${REFILL_DAY_NAMES[entry.day - 1]} entfernen`} onClick={() => remove(index)}><X aria-hidden="true" /></button> : null}
        </li>)}
      </ul>
      {free.length ? <button type="button" className="of-refill-add" onClick={add}><Plus aria-hidden="true" /> Tag</button> : null}
      <p className="of-refill-note">Montags wird nicht nachgeliefert – montags laufen die neuen Leads. Leeres Feld = <b>der Rest</b>: An diesem Tag gehen alle übrigen raus, soweit Platz ist.</p>
    </> : null}
    <p className="of-refill-summary" role="status">{refillSummary(value)}</p>
    {/* v562 (Wunsch vom 26.12., 16:27: „Bei den wartenden Leads mit Kombi-Leads will ich keine extra Auslieferung … alles in einer Auslieferung einstellen und steuern“) */}
    {kombi ? <div className={`of-refill-kombi${value.kombi ? " is-on" : ""}`}>
      <label className="of-refill-kombi-row"><Checkbox checked={value.kombi === true} disabled={!kombi.ready && value.kombi !== true} onCheckedChange={(checked) => onChange({ ...value, kombi: checked === true })} aria-label="Kombi-Leads mitliefern" /><span><strong>Kombi-Leads mitliefern</strong><small>{kombi.ready ? refillKombiText(value, kombi.waitDays) : REFILL_KOMBI_NOT_READY}</small></span></label>
      {kombi.ready && value.kombi && !kombi.enabled ? <p className="of-refill-kombi-warn" role="note">{REFILL_KOMBI_OFF}</p> : null}
      {kombi.ready && value.kombi && kombi.others.length ? <p className="of-refill-kombi-note">Auch {kombi.others.map((order) => `„${order.name}“ (${order.buyerName})`).join(", ")} {kombi.others.length === 1 ? "liefert" : "liefern"} Kombi-Leads mit – die Tage bestimmt die zuerst angelegte Auslieferung.</p> : null}
    </div> : null}
  </div>;
}
