import { trpc } from "@/lib/trpc";
import { Info, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { FOREIGN_GAP_TEXT, monthRange, payoutMonths, payoutRange } from "../../../shared/wattfox-payout";

/**
 * v586 (Wunsch vom 31.12., 15:21: „um den eigentlichen Betrag zu sehen, der WattFox uns auszahlt … Moderationszeitraum, Datum auswählen und nur die bestätigten
 * Leads … Können wir das bei Plattformen widerspiegeln?“; 15:27 Möglichkeit 1, 15:33 „echte Gesamtsumme ab jetzt“): Bereich „Auszahlung von WattFox“ auf der
 * Karte von WattFox – Zeitraum wählen (Monat oder eigener Zeitraum, unabhängig vom Zeitraum oben), nur bestätigte Bestellungen nach dem Tag der Bestätigung.
 * Oben die Summe der Provision und die Anzahl, daneben „davon über Tanesco Leads“ und „davon nicht über uns“, darunter die Liste zum Aufklappen.
 */
const euro = (value: number) => value.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const count = (value: number) => value.toLocaleString("de-DE");
const dayText = (value: string) => new Date(value).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" });
const shortDay = (day: string) => { const [year, month, date] = day.split("-"); return `${date}.${month}.${year}`; };
const orders = (value: number) => `${count(value)} ${value === 1 ? "Bestellung" : "Bestellungen"}`;

export function WattfoxPayout({ accountId, who = "WattFox" }: { accountId: number; who?: string }) {
  const months = useMemo(() => payoutMonths(new Date(), 12), []);
  const [choice, setChoice] = useState(months[0].key); const [custom, setCustom] = useState({ from: months[0].from, to: months[0].to });
  const range = useMemo(() => { if (choice !== "custom") return monthRange(choice); try { return payoutRange(custom.from, custom.to); } catch { return null; } }, [choice, custom]);
  const payout = trpc.leadops.wattfoxPayout.useQuery({ accountId, from: range?.from ?? months[0].from, to: range?.to ?? months[0].to }, { enabled: Boolean(range), retry: false });
  const data = payout.data; const label = choice === "custom" ? (range ? `${shortDay(range.from)} – ${shortDay(range.to)}` : "eigener Zeitraum") : months.find((month) => month.key === choice)?.label ?? "";
  return <section className="pr-payout" aria-label={`Auszahlung von ${who}`}>
    <div className="pr-payout-head">
      <h4><Wallet aria-hidden="true" />Auszahlung von {who}<span>Nur bestätigte Bestellungen – gezählt nach dem Moderationsdatum wie im Portal: dem Tag der letzten Meldung von {who} zur Bestellung. Der Zeitraum gilt nur hier.</span></h4>
      <div className="pr-payout-pick">
        <label><span>Zeitraum</span><select value={choice} onChange={(event) => setChoice(event.target.value)} aria-label={`Zeitraum der Auszahlung von ${who}`}>{months.map((month) => <option key={month.key} value={month.key}>{month.label}</option>)}<option value="custom">Eigener Zeitraum</option></select></label>
        {choice === "custom" && <><label><span>von</span><input type="date" value={custom.from} onChange={(event) => setCustom((value) => ({ ...value, from: event.target.value }))} aria-label="Moderiert ab" /></label><label><span>bis</span><input type="date" value={custom.to} onChange={(event) => setCustom((value) => ({ ...value, to: event.target.value }))} aria-label="Moderiert bis" /></label></>}
      </div>
    </div>
    {!range ? <p className="pr-note">Bitte ein Datum von und bis wählen.</p> : payout.error ? <p className="pr-note is-bad">{payout.error.message}</p> : !data ? <p className="pr-note">Wird berechnet …</p> : <>
      <div className="pr-payout-values">
        <div className="pr-payout-value is-total"><span>Summe der Provision</span><strong>{euro(data.total)}</strong><small>{orders(data.count)} bestätigt · {label}</small></div>
        <div className="pr-payout-value"><span>Bestätigte Bestellungen</span><strong>{count(data.count)}</strong><small>{data.count ? `Ø ${euro(data.total / data.count)} je Bestellung` : `${who} hat in diesem Zeitraum nichts bestätigt`}</small></div>
        <div className="pr-payout-value"><span>davon über Tanesco Leads</span><strong>{euro(data.ours.total)}</strong><small>{orders(data.ours.count)} zu Leads von uns</small></div>
        <div className="pr-payout-value"><span>davon nicht über uns</span><strong>{euro(data.foreign.total)}</strong><small>{orders(data.foreign.count)} aus einer anderen Software</small></div>
      </div>
      {data.missingForeign && <p className="pr-payout-gap" role="note"><Info aria-hidden="true" />{FOREIGN_GAP_TEXT}</p>}
      {data.rows.length > 0 && <details className="pr-payout-list"><summary>Bestellungen ansehen <span>{count(data.rows.length)}</span></summary>
        <div className="pr-table-wrap"><table className="pr-table"><thead><tr><th>Moderiert am</th><th>Bestell-ID</th><th>Herkunft</th><th className="num">Provision</th></tr></thead>
          <tbody>{data.rows.map((row) => <tr key={`${row.order}-${row.at}`}><td>{dayText(row.at)}</td><td>{row.order}</td><td>{row.ours ? <>über Tanesco Leads{row.leadPublicId ? <> · <a href={`/?page=Leads&lead=${encodeURIComponent(row.leadPublicId)}`}>{row.leadPublicId}</a></> : null}</> : "nicht über uns"}{row.paid ? <span className="pr-payout-paid"> · ausgezahlt</span> : null}</td><td className="num">{euro(row.commission)}</td></tr>)}</tbody>
          <tfoot><tr><th colSpan={3}>Summe</th><td className="num"><b>{euro(data.total)}</b></td></tr></tfoot></table></div>
      </details>}
    </>}
  </section>;
}
