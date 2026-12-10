import { Button } from "@/components/ui/button";
import { leadUrl, openInApp } from "@/lib/navigate";
import { Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { PlatformCancellation } from "../../../shared/partner-report";

const num = (value: number) => value.toLocaleString("de-DE");
const day = (value: string) => new Date(value).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });

/** v481: Lead-Nummern aus der Adresse – ein Klick auf „Storno“ im Dashboard öffnet die Liste mit genau diesen Leads (?page=Reklamationen&storno=…). */
export function readStornoPick(): string[] | null {
  try { const raw = new URLSearchParams(window.location.search).get("storno"); const ids = raw ? Array.from(new Set(raw.split(",").map((id) => id.trim()).filter(Boolean))).slice(0, 1000) : []; return ids.length ? ids : null; } catch { return null; }
}

/**
 * v481 (Wunsch vom 10.12.: „Lass Reklamiert raus … ich will nicht Ja oder Nein sagen fürs Erste … mach die Stornos = Reklamation im Menü bei uns auch“):
 * Stornos der Plattformen im Menü „Reklamationen“. Eine Plattform (z. B. WattFox oder Aroundhome) hat den Lead nach der Auslieferung storniert und zahlt dafür
 * nicht – das entscheidet die Plattform. Hier steht er nur zum Ansehen: kein Ja und kein Nein, nichts ändert sich.
 */
export default function PlatformCancellations({ rows, loading, error, picked, onShowAll, categoryName }: { rows: PlatformCancellation[]; loading: boolean; error: string | null; picked: string[] | null; onShowAll: () => void; categoryName: (id: number | null) => string | null }) {
  const [search, setSearch] = useState("");
  const pickedSet = useMemo(() => (picked ? new Set(picked) : null), [picked]);
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((row) => (!pickedSet || pickedSet.has(row.publicId)) && words.every((word) => `${row.name} ${row.publicId} ${row.city ?? ""} ${row.platform} ${row.buyerName ?? ""} ${row.reason ?? ""}`.toLowerCase().includes(word)));
  }, [rows, pickedSet, search]);
  const missing = picked && !loading && !error ? picked.filter((id) => !rows.some((row) => row.publicId === id)) : [];
  return <section className="tg-list rk-list rk-storno" aria-label="Stornos der Plattformen">
    <p className="rk-storno-intro"><b>Stornos der Plattformen:</b> Diese Leads hat eine Plattform (z. B. WattFox oder Aroundhome) nach der Auslieferung storniert – für sie zahlt sie nicht. Das entscheidet die Plattform, du musst hier nichts tun. Im Dashboard stehen dieselben Leads unter „Storno“.</p>
    {picked && <div className="af-picked rk-picked" role="status"><div><p><b>Aus dem Dashboard:</b> {num(picked.length)} {picked.length === 1 ? "stornierter Lead" : "stornierte Leads"}.{missing.length ? ` ${missing.length === 1 ? "Einer steht" : `${num(missing.length)} stehen`} hier nicht mehr – die Plattform hat den Storno inzwischen zurückgenommen.` : ""}</p></div><Button size="sm" variant="outline" onClick={onShowAll}>Alle Stornos zeigen</Button></div>}
    <div className="fx-toolrow">
      <label className="fx-search"><Search aria-hidden="true" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Lead, Ort, Plattform oder Grund" aria-label="Stornos durchsuchen" />{search && <button type="button" aria-label="Suche leeren" onClick={() => setSearch("")}><X aria-hidden="true" /></button>}</label>
      <span className="rk-storno-count" aria-live="polite">{loading ? "" : `${num(shown.length)} ${shown.length === 1 ? "Lead" : "Leads"}`}</span>
    </div>
    {loading ? <p className="tg-note">Stornos werden geladen …</p>
      : error ? <div className="rd-none"><p className="is-bad">Die Stornos konnten nicht geladen werden: {error}</p></div>
      : !shown.length ? <div className="rd-none"><p>{rows.length ? "Zu dieser Auswahl gibt es keinen Storno." : "Noch hat keine Plattform einen Lead storniert."}</p>{rows.length && (picked || search) ? <button type="button" className="fx-tool" onClick={() => { setSearch(""); onShowAll(); }}>Alle Stornos zeigen</button> : null}</div>
      : <div className="rk-storno-wrap"><table className="rk-storno-table">
        <thead><tr><th>Lead</th><th>Kategorie</th><th>Plattform</th><th>Storniert am</th><th>Grund</th></tr></thead>
        <tbody>{shown.map((row) => <tr key={row.key}>
          <td><a href={leadUrl(row.publicId)} onClick={(event) => { event.preventDefault(); openInApp(leadUrl(row.publicId)); }}><b>{row.name}</b><small>{[row.publicId, row.city].filter(Boolean).join(" · ")}</small></a></td>
          <td>{categoryName(row.categoryId) ?? "–"}</td>
          <td><b>{row.platform}</b>{row.buyerName ? <small>{row.buyerName}</small> : null}</td>
          <td>{day(row.cancelledAt)}</td>
          <td>{row.reason ?? "ohne Angabe"}</td>
        </tr>)}</tbody>
      </table></div>}
  </section>;
}
