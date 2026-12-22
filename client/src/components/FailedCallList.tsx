import { ChevronRight } from "lucide-react";
import { useState } from "react";
import type { FailedCallGroup } from "../../../shared/call-failure";

/** Erst so viele Zeilen – „Alle … zeigen“ klappt den Rest auf (höchstens die neuesten FAILED_CALLS_SHOWN, also 30). */
export const FAILED_LIST_FIRST = 10;

/**
 * v546 (Wunsch vom 22.12., 19:33, Bild der fehlgeschlagenen Gespräche: „Das will ich als Liste angezeigt bekommen“): die Gespräche hinter „Welche:“
 * als Liste statt als Fließtext mit Punkten – je Gespräch eine Zeile mit Tag und Uhrzeit und der Kampagne; ein Klick auf die Zeile öffnet das Gespräch.
 * Dieselbe Liste in der Qualitätskontrolle (Knopf, `open`) und unter API Controlling → „Fehlgeschlagene Gespräche“ (Link, `href`).
 */
export function FailedCallList({ group, moment, open, href }: { group: FailedCallGroup | undefined; moment: (at: string | null) => string; open?: (callId: number) => void; href?: (callId: number) => string }) {
  const [all, setAll] = useState(false);
  if (!group?.calls.length) return null;
  const total = group.calls.length + group.more;
  const rows = all ? group.calls : group.calls.slice(0, FAILED_LIST_FIRST);
  const folded = group.calls.length - rows.length;
  return <div className="fc-list">
    <p className="fc-list-head">{total === 1 ? "Welches:" : `Welche (${total.toLocaleString("de-DE")}):`}</p>
    <ul aria-label={total === 1 ? "Welches Gespräch" : "Welche Gespräche"}>
      {rows.map((call) => {
        const title = `Gespräch öffnen${call.campaign ? ` – Kampagne „${call.campaign}“` : ""}`;
        const inner = <><b className="fc-when">{moment(call.at)}</b><span className="fc-what">{call.campaign ?? ""}</span><ChevronRight aria-hidden="true" className="fc-go" /></>;
        return <li key={call.id}>{href ? <a className="fc-row" href={href(call.id)} title={title}>{inner}</a> : <button type="button" className="fc-row" title={title} onClick={() => open?.(call.id)}>{inner}</button>}</li>;
      })}
    </ul>
    {group.calls.length > FAILED_LIST_FIRST ? <button type="button" className="fc-more" aria-expanded={all} onClick={() => setAll((value) => !value)}>{all ? "Weniger zeigen" : `Alle ${group.calls.length} zeigen (noch ${folded})`}</button> : null}
    {group.more ? <p className="fc-rest">und {group.more.toLocaleString("de-DE")} weitere – die neuesten {group.calls.length} stehen hier</p> : null}
  </div>;
}
