import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import { ChevronDown, CircleAlert, Copy, Hourglass, Link2, PlugZap } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { AppRouter } from "../../../server/routers";
import { euro, type ReportCard } from "../../../shared/partner-report";
import { WATTFOX_KIND, WATTFOX_PORTAL_STEPS, WATTFOX_STATUS_LEGEND, WATTFOX_WEBHOOK_FIELDS, maskWattfoxAddress } from "../../../shared/wattfox-webhook";

/**
 * Version 402 – WattFox verbinden, direkt im Reiter „Plattformen“ auf der Karte von WattFox.
 * WattFox meldet jede Änderung an einer Bestellung über einen Webhook aus dem WattFox-Partnerportal (Integrationen → Webhooks).
 * Die Karte zeigt: die Adresse mit den Feldern (erzeugen und kopieren), die Schritte im Portal, welcher Wert der Auswahlliste in welches Feld
 * gehören, wie die Software den Status liest – und danach die letzten Rückmeldungen. Die Adresse sehen nur Inhaber und Admin.
 * Seit v406 heißt der Bereich „Meldungen von WattFox“: je Meldung zuerst der Lead (mit Namen), dann Bestell-ID, Zeit, Stand bei uns und
 * was WattFox geschrieben hat – dieselben Wörter wie auf der Karte.
 */
export type WattfoxConnection = inferRouterOutputs<AppRouter>["leadops"]["wattfoxConnection"];

const count = (value: number) => value.toLocaleString("de-DE");
const stamp = (value: Date | string) => new Date(value).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
function ago(value: Date | string | null): string {
  if (!value) return "noch nie"; const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return "gerade eben"; const minutes = Math.round(seconds / 60); if (minutes < 60) return `vor ${minutes} Min.`;
  const hours = Math.round(minutes / 60); if (hours < 48) return `vor ${hours} Std.`; return `vor ${Math.round(hours / 24)} Tagen`;
}

/** Adresse, Schritte, Felder und Status-Legende. `embedded`: als Teil des aufgeklappten Bereichs (ohne eigenen Kopf und Rahmen). */
export function WattfoxConnect({ card, connection, embedded = false }: { card: ReportCard; connection: WattfoxConnection | undefined; embedded?: boolean }) {
  const utils = trpc.useUtils(); const account = card.account;
  const create = trpc.leadops.createWattfoxAccount.useMutation({
    onSuccess: () => { toast.success("Adresse für WattFox erzeugt – jetzt kopieren und bei WattFox als Tracking-URL eintragen."); void utils.leadops.partnerReport.invalidate(); void utils.leadops.wattfoxConnection.invalidate(); void utils.leadops.getBuyerFeedback.invalidate(); },
    onError: (error) => toast.error(error.message),
  });
  const hasAddress = Boolean(connection?.hasAddress); const buyerUserId = connection?.buyerUserId ?? account.buyerUserId ?? null;
  const copy = async () => {
    if (!connection?.address) return;
    try { await navigator.clipboard.writeText(connection.address); toast.success("Adresse kopiert – jetzt bei WattFox als Tracking-URL einfügen."); }
    catch { toast.error("Kopieren nicht möglich – bitte die Adresse von Hand markieren."); }
  };
  return <section className={`wf-connect ${embedded ? "is-embedded" : ""}`} aria-label="WattFox verbinden">
    {!embedded && <header className="wf-head"><span className="wf-icon" aria-hidden="true"><PlugZap /></span><div><h4>WattFox verbinden</h4><p>WattFox meldet jede Änderung an einer Bestellung an diese Software – ob offen, anerkannt oder storniert, mit Provision. Dafür legst du im WattFox-Partnerportal einen Webhook an. Das dauert etwa fünf Minuten.</p></div></header>}
    <div className="wf-address">
      {connection?.address ? <>
        <span className="wf-label">Adresse für WattFox – mit den Feldern</span>
        <div className="wf-address-row"><code title="Der geheime Teil steht nur gekürzt da. „Adresse kopieren“ kopiert die ganze Adresse.">{maskWattfoxAddress(connection.address)}</code><Button type="button" className="flux-button" onClick={() => void copy()}><Copy aria-hidden="true" /> Adresse kopieren</Button></div>
        <small>Gilt nur für {account.buyerName ?? "diesen Käufer"}. Wer die Adresse kennt, kann Meldungen schicken – gib sie nur bei WattFox ein.</small>
      </> : hasAddress ? <p className="wf-muted">Die Adresse ist erzeugt. Sie sehen nur Inhaber und Admin.</p>
        : connection && !connection.canManage ? <p className="wf-muted">Noch keine Adresse für WattFox. Sie erzeugen Inhaber oder Admin – hier auf der Karte.</p>
        : <div className="wf-address-row"><Button type="button" className="flux-button" disabled={!buyerUserId || create.isPending || !connection} onClick={() => { if (buyerUserId) create.mutate({ label: "", reclaimOnCancel: true, reclaimReasonId: null, buyerUserId }); }}><Link2 aria-hidden="true" /> {create.isPending ? "Wird erzeugt …" : "Adresse für WattFox erzeugen"}</Button><small>Die Adresse gehört zu {account.buyerName ?? "diesem Käufer"}. Meldet WattFox ein Storno, wird daraus von selbst eine Reklamation zur Prüfung – abschalten lässt sich das beim Käufer.</small></div>}
    </div>
    {hasAddress && connection && connection.total === 0 && <p className="wf-wait"><Hourglass aria-hidden="true" /><span>Wartet auf die erste Meldung von WattFox. Sie kommt, sobald sich bei einer Bestellung etwas ändert.</span></p>}
    <div className="wf-body">
      <ol className="wf-steps" aria-label="Schritte im WattFox-Partnerportal">{WATTFOX_PORTAL_STEPS.map((step, index) => <li key={step.title}><b>{index === 0 && !hasAddress ? "Adresse erzeugen und kopieren" : step.title}</b><span>{index === 0 && !hasAddress ? "Klick auf „Adresse für WattFox erzeugen“ und dann auf „Adresse kopieren“. Die Adresse enthält schon die fünf Felder, die WattFox füllen soll." : step.text}</span></li>)}</ol>
      <div className="wf-side">
        <div className="pr-table-wrap"><table className="pr-table wf-fields"><caption>Felder der Adresse – und welchen Wert du bei WattFox auswählst</caption><thead><tr><th>Feld</th><th>Wert in der Liste bei WattFox</th><th>Nötig</th></tr></thead>
          <tbody>{WATTFOX_WEBHOOK_FIELDS.map((field) => <tr key={field.key}><td><code>{field.key}</code></td><td><b>{field.placeholder}</b><span className="wf-code">{field.code}</span><small>{field.what}</small></td><td className={`wf-need is-${field.need === "Pflicht" ? "must" : field.need === "Wichtig" ? "should" : "may"}`}>{field.need}</td></tr>)}</tbody></table></div>
        <div className="wf-legend" role="list" aria-label="So zählt die Software den Status"><b>So zählt die Software den Status</b>{WATTFOX_STATUS_LEGEND.map((item) => <span key={item.from} role="listitem">{item.from} <i aria-hidden="true">→</i> <em className={`pr-status is-${WATTFOX_KIND[item.kind].tone}`}>{WATTFOX_KIND[item.kind].label}</em></span>)}</div>
        <p className="pr-note">Einen anderen Status zählt die Software als offen und zeigt ihn in der Liste. Dann bei WattFox unter „Ersetzungen“ eine Ersetzung anlegen (z. B. „1“ → „bestätigt“) und an die Regel hängen. WattFox meldet für dieselbe Werbefläche und denselben Advertiser nur an eine Adresse: Stellst du die Regel einer anderen Software auf „Tanesco Leads“ um, bekommt diese ab dann keine Meldungen mehr. Den festen Wert „key“ aus einer anderen Verbindung brauchst du hier nicht: Der Schlüssel steckt schon in der Adresse.</p>
      </div>
    </div>
  </section>;
}

/** Die letzten Meldungen von WattFox – um welchen Lead es geht, was WattFox geschrieben hat und welchen Stand er bei uns hat. */
export function WattfoxLog({ card, connection }: { card: ReportCard; connection: WattfoxConnection }) {
  const [shown, setShown] = useState(10); const rows = connection.recent.slice(0, shown);
  const unknown = Array.from(new Set(connection.recent.filter((row) => row.kind === "unknown").map((row) => row.status || "leer")));
  return <div className="wf-log">
    <p className="wf-live"><span className="wf-dot" aria-hidden="true" /><span><b>{count(connection.total)} {connection.total === 1 ? "Meldung" : "Meldungen"}</b> · letzte {ago(connection.lastAt)}{connection.unmatched ? ` · ${count(connection.unmatched)} ohne Lead bei uns` : ""}{connection.enabled ? "" : " · pausiert – WattFox bekommt gerade „403“"}</span></p>
    {unknown.length > 0 && <p className="wf-warn"><CircleAlert aria-hidden="true" /><span>WattFox schickt einen Status, den die Software nicht kennt: {unknown.slice(0, 3).map((status) => `„${status}“`).join(", ")}. Er zählt als offen. Leg bei WattFox unter Webhooks → „Ersetzungen“ eine Ersetzung an (zum Beispiel „{unknown[0]}“ → „bestätigt“) und häng sie an die Regel.</span></p>}
    {connection.unmatched > 0 && <p className="pr-note">„Ohne Lead bei uns“: Die Bestell-ID passt zu keinem Lead, den diese Software an {card.account.buyerName ?? "WattFox"} geschickt hat – zum Beispiel Leads aus einer anderen Software. Sie zählen nur mit ihrer Provision (Bereich „Bestellungen ohne Lead bei uns“).</p>}
    <div className="pr-table-wrap"><table className="pr-table wf-calls"><caption>Letzte Meldungen – die neueste zuerst</caption><thead><tr><th>Lead</th><th>Bestell-ID</th><th>Gemeldet am</th><th>Stand</th><th>WattFox schreibt</th><th className="num">Provision</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>
        <td>{row.leadPublicId ? <a href={`/?page=Leads&lead=${encodeURIComponent(row.leadPublicId)}`}><b>{row.leadName || row.leadPublicId}</b><small>{row.leadName ? row.leadPublicId : ""}{row.claimId ? `${row.leadName ? " · " : ""}Reklamation angelegt` : ""}</small></a> : <span className="wf-muted">ohne Lead bei uns</span>}</td>
        <td><code>{row.order ?? "—"}</code></td><td>{stamp(row.at)}</td>
        <td><span className={`pr-status is-${WATTFOX_KIND[row.kind].tone}`}>{WATTFOX_KIND[row.kind].label}</span></td>
        <td>{row.status || "—"}{row.reason ? <small title={row.reason}>{row.reason}</small> : null}</td>
        <td className="num">{row.commission !== null ? euro(row.commission) : "—"}</td></tr>)}</tbody></table></div>
    {(connection.recent.length > rows.length || connection.total > connection.recent.length) && <div className="pr-more">{connection.recent.length > rows.length && <Button type="button" variant="outline" size="sm" onClick={() => setShown(connection.recent.length)}>Weitere anzeigen ({count(connection.recent.length - rows.length)})</Button>}<small>{count(rows.length)} von {count(connection.total)} {connection.total === 1 ? "Meldung" : "Meldungen"} angezeigt{connection.total > connection.recent.length ? ` – hier stehen die letzten ${count(connection.recent.length)}` : ""}</small></div>}
  </div>;
}

/** Der Bereich zum Aufklappen, sobald WattFox gemeldet hat (seit v406 „Meldungen von WattFox“): Liste oben, Adresse und Anleitung darunter. */
export function WattfoxFold({ card, connection }: { card: ReportCard; connection: WattfoxConnection }) {
  return <details className="pr-fold wf-fold"><summary><ChevronDown aria-hidden="true" /><span>Meldungen von WattFox</span><em>{count(connection.total)}</em></summary><div className="pr-fold-body">
    <p className="pr-note">Jede Meldung von WattFox, die neueste zuerst: um welchen Lead es geht, welchen Stand er bei uns hat und was WattFox geschrieben hat.</p>
    <WattfoxLog card={card} connection={connection} />
    <details className="wf-howto"><summary><ChevronDown aria-hidden="true" /> Adresse und Anleitung</summary><WattfoxConnect card={card} connection={connection} embedded /></details>
  </div></details>;
}
