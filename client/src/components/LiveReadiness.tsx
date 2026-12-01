import { trpc } from "@/lib/trpc";
import { CircleAlert, CircleCheck, CircleX, Info, KeyRound, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import type { ReadinessTone } from "../../../shared/live-readiness";

/** Ein Zeichen je Stand: Haken, Ausrufezeichen, Kreuz oder i – nie nur die Farbe. */
function ToneIcon({ tone }: { tone: ReadinessTone }) {
  if (tone === "ok") return <CircleCheck className="lr-icon" aria-label="passt" />;
  if (tone === "warn") return <CircleAlert className="lr-icon" aria-label="Hinweis" />;
  if (tone === "fail") return <CircleX className="lr-icon" aria-label="fehlt" />;
  return <Info className="lr-icon" aria-label="Info" />;
}

/**
 * v419 (Wunsch vom 01.12.: „Wir wollen live arbeiten – kontrolliere alles, das muss sitzen“): „Startklar?“ unter Gespräche → Dialer & Bewertung →
 * Anbindung. Prüft mit den echten Einstellungen den Weg vom Gespräch bis zu Wattfox: Dialer, Abschrift, Einarbeitung, Qualitätskontrolle,
 * „Sofort ausliefern“, je Kampagne Käufer, Bestellung und Schnittstelle (live, Zugang, letzte Übergabe). „Anmeldung prüfen“ meldet sich nur
 * bei Wattfox an – es geht kein Lead raus. Die Rechnung steht in shared/live-readiness.ts.
 */
export default function LiveReadiness() {
  const query = trpc.leadops.liveReadiness.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const login = trpc.leadops.testDeliveryEndpoint.useMutation({
    onSuccess: (result) => { toast[result.ok ? "success" : "error"](result.loginOnly ? (result.ok ? "Anmeldung bei Wattfox klappt – kein Lead gesendet." : `Anmeldung bei Wattfox fehlgeschlagen (HTTP ${result.status || "–"}) – kein Lead gesendet. Benutzername und Passwort beim Käufer unter „Integration“ prüfen.`) : `Test: HTTP ${result.status}`); void query.refetch(); },
    onError: (error) => toast.error(error.message),
  });
  if (query.isLoading) return <section className="gs-box lr" aria-busy="true"><p className="lr-wait">„Startklar?“ wird geprüft …</p></section>;
  if (query.error || !query.data) return null;
  const { ready, summary, items, campaigns } = query.data;
  return <section className={`gs-box lr ${ready ? "is-ready" : "is-open"}`} aria-labelledby="lr-h">
    <header className="lr-head">
      <span className={`lr-state is-${ready ? "ok" : "fail"}`} aria-hidden="true">{ready ? <CircleCheck /> : <CircleX />}</span>
      <div><h3 id="lr-h">Startklar für den Live-Betrieb?</h3><p>{summary}</p></div>
      <button type="button" className="gs-textbtn lr-again" onClick={() => void query.refetch()} disabled={query.isFetching}><RefreshCw aria-hidden="true" />{query.isFetching ? "Prüft …" : "Neu prüfen"}</button>
    </header>
    <ul className="lr-list">{items.map((item) => <li key={item.key} className={`lr-item is-${item.tone}`}><ToneIcon tone={item.tone} /><span><b>{item.title}</b><small>{item.detail}</small></span></li>)}</ul>
    {campaigns.map((campaign) => <div key={campaign.name} className="lr-campaign">
      <div className="lr-campaign-head"><b>Kampagne „{campaign.name}“</b><small>{campaign.calls === 1 ? "1 Gespräch" : `${campaign.calls} Gespräche`} in 14 Tagen</small></div>
      <p className={`lr-item is-${campaign.buyerTone}`}><ToneIcon tone={campaign.buyerTone} /><span><b>Käufer</b><small>{campaign.buyerText}</small></span></p>
      {campaign.rows.length ? <ul className="lr-rows">{campaign.rows.map((row) => <li key={row.categoryId} className="lr-row">
        <div className="lr-cat"><b>{row.category}</b><small>{row.leads ? `${row.leads === 1 ? "1 Lead" : `${row.leads} Leads`} in 14 Tagen` : "noch kein Lead"}</small></div>
        <div className={`lr-cell is-${row.orderTone}`}><ToneIcon tone={row.orderTone} /><span><em>Bestellung</em>{row.orderText}</span></div>
        <div className={`lr-cell is-${row.endpointTone}`}><ToneIcon tone={row.endpointTone} /><span><em>Schnittstelle</em>{row.endpointText}</span>
          {row.endpoint?.kind === "wattfox-live" && <button type="button" className="gs-btn lr-login" disabled={login.isPending} title="Meldet sich bei Wattfox an – es wird kein Lead gesendet" onClick={() => login.mutate({ membershipId: row.endpoint!.membershipId, id: row.endpoint!.id })}><KeyRound aria-hidden="true" />{login.isPending ? "Prüft …" : "Anmeldung prüfen"}</button>}</div>
      </li>)}</ul> : <p className="lr-empty">Noch kein Lead aus dieser Kampagne und kein Käufer festgelegt – deshalb ist die Lead-Kategorie noch unbekannt.</p>}
    </div>)}
  </section>;
}
