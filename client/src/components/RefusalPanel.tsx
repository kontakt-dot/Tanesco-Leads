import { ChevronDown, X } from "lucide-react";
import DownloadMenu, { type DownloadFormat } from "@/components/DownloadMenu";
import type { BuyerRefusals, RefusalAnalysis, RefusalSplit } from "../../../shared/refusal-analysis";

/**
 * v472 (Auftrag vom 09.12.: „Kontrollier mal noch mal wirklich, ob das so ist, ob da irgendwo ein Fehler ist, woran das liegt“):
 * „Absagen auswerten“ auf der Seite „API-Fehler“ – je Käufer der Grund jeder Absage in einfachen Worten mit dem Wortlaut der Antwort,
 * was auffällig oft abgelehnt wird, und aufklappbar der Anteil der Absagen nach Bundesland, Uhrzeit, Lead-Kategorie und (bei Aroundhome)
 * nach den Antworten des Kunden im Fragebogen. Gerechnet aus den gespeicherten Antworten der Käufer – auch für frühere Übergaben.
 * v473: Jeder Lead zählt einmal (letzte Antwort) – die Zahl aller Versuche steht dabei, wenn Leads mehrmals rausgingen.
 * v476 (Wunsch vom 10.12.: „das als extra Fenster bei API-Fehler“): ein eigenes Fenster – oben auf „API-Fehler“ der Knopf „Absagen auswerten“ (`onClose` schließt es).
 */
const count = (value: number) => value.toLocaleString("de-DE");
const words = (value: number, one: string, many: string) => `${count(value)} ${value === 1 ? one : many}`;

function SplitTable({ rows, first, label }: { rows: RefusalSplit[]; first: string; label: string }) {
  return <table className="af-rf-table" aria-label={label}>
    <thead><tr><th scope="col">{first}</th><th scope="col" className="num" title="Angenommen oder abgelehnt – ohne Dubletten und ohne technische Fehler. Jeder Lead zählt einmal.">Leads</th><th scope="col" className="num">Abgelehnt</th><th scope="col" className="num">Anteil</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.label} className={row.notable ? "is-notable" : undefined}>
      <th scope="row">{row.label}{row.notable && <em>auffällig</em>}</th><td className="num">{count(row.answered)}</td><td className="num">{count(row.refused)}</td>
      <td className="num"><span className="af-rf-share"><i aria-hidden="true"><b style={{ width: `${Math.min(100, row.percent)}%` }} /></i><span>{row.percent} %</span></span></td>
    </tr>)}</tbody>
  </table>;
}

function BuyerCard({ buyer }: { buyer: BuyerRefusals }) {
  const base = buyer.accepted + buyer.refused;
  return <li className="af-rf-buyer" aria-label={`Absagen: ${buyer.buyerName}`}>
    <header><strong>{buyer.buyerName}</strong>
      <span>{words(buyer.sent, "Lead", "Leads")}: {[`${count(buyer.accepted)} angenommen`, buyer.duplicates ? words(buyer.duplicates, "Dublette", "Dubletten") : null, buyer.refused ? `${count(buyer.refused)} abgelehnt` : null, buyer.faults ? `${count(buyer.faults)} technisch fehlgeschlagen` : null].filter(Boolean).join(" · ")}{buyer.percent !== null && buyer.refused > 0 ? ` – abgelehnt wurden ${buyer.percent} % (ohne Dubletten)` : ""}</span>
      {buyer.attempts > buyer.sent && <span className="af-rf-attempts">Gesendet wurde {count(buyer.attempts)}-mal: Manche Leads gingen mehrmals raus. Hier zählt jeder Lead einmal – mit seiner letzten Antwort.</span>}</header>
    {buyer.reasons.length > 0 ? <div className="af-rf-block"><h3>Warum abgelehnt?</h3>
      <ul className="af-rf-reasons">{buyer.reasons.map((reason) => <li key={reason.cause}><b>{count(reason.count)} ×</b><div><strong>{reason.label}</strong><p>{reason.hint}</p>
        {reason.wordings.length > 0 && <small>Wortlaut des Käufers: {reason.wordings.map((wording) => `„${wording.text}“${reason.wordings.length > 1 ? ` (${count(wording.count)} ×)` : ""}`).join(" · ")}</small>}</div></li>)}</ul></div>
      : <p className="af-rf-note">Kein Lead wurde wegen seiner Angaben abgelehnt.</p>}
    {buyer.duplicates > 0 && <p className="af-rf-note">{words(buyer.duplicates, "Dublette", "Dubletten")}: Der Käufer kannte den Kontakt schon. Das ist kein Fehler – der Lead kostet ihn nichts und ist frei für andere Käufer.</p>}
    {buyer.notable.length > 0 && <div className="af-rf-block"><h3>Auffällig oft abgelehnt</h3>
      <ul className="af-rf-notable">{buyer.notable.map((row) => <li key={`${row.area}|${row.label}`}><span>{row.area}</span><strong>{row.label}</strong><em>{count(row.refused)} von {count(row.answered)} abgelehnt ({row.percent} %)</em></li>)}</ul>
      <small>Im Schnitt lehnt {buyer.buyerName} {buyer.percent ?? 0} % ab. Bei wenigen Leads kann eine Auffälligkeit Zufall sein.</small></div>}
    {base > 0 && buyer.refused > 0 && <div className="af-rf-details">
      <details><summary><ChevronDown aria-hidden="true" /> Nach Bundesland</summary><SplitTable rows={buyer.regions} first="Bundesland (aus der PLZ)" label={`${buyer.buyerName}: Absagen nach Bundesland`} /></details>
      <details><summary><ChevronDown aria-hidden="true" /> Nach Uhrzeit</summary><SplitTable rows={buyer.hours} first="Uhrzeit der Übergabe" label={`${buyer.buyerName}: Absagen nach Uhrzeit`} /></details>
      {buyer.categories.length > 1 && <details><summary><ChevronDown aria-hidden="true" /> Nach Lead-Kategorie</summary><SplitTable rows={buyer.categories} first="Lead-Kategorie" label={`${buyer.buyerName}: Absagen nach Lead-Kategorie`} /></details>}
      {buyer.questionnaires.map((sheet) => <details key={sheet.product}><summary><ChevronDown aria-hidden="true" /> Nach den Antworten des Kunden – {sheet.name}</summary>
        <p className="af-rf-hint">Die Antworten, die für den Lead in den Fragebogen von Aroundhome gehen – nach den heutigen Angaben des Leads. „Keine Antwort mitgesendet“: Dem Lead fehlt die Angabe.</p>
        {sheet.questions.map((question) => <div key={question.question} className="af-rf-question"><h4>{question.question}</h4><SplitTable rows={question.answers} first="Antwort" label={`${sheet.name}: ${question.question}`} /></div>)}
        {sheet.never.length > 0 && <p className="af-rf-hint">Zu diesen Fragen ging bei keinem Lead eine Antwort mit: {sheet.never.join(" · ")}</p>}
      </details>)}
    </div>}
  </li>;
}

/** v497: `onDownload` – „Absagen herunterladen“ (Excel oder CSV): jede Absage im Zeitraum, je Lead und Käufer, mit allen Angaben des Leads */
export default function RefusalPanel({ analysis, loading, periodText, onClose, onDownload, downloading }: { analysis: RefusalAnalysis | undefined; loading: boolean; periodText: string; onClose?: () => void; onDownload?: (format: DownloadFormat) => void; downloading?: boolean }) {
  const buyers = (analysis?.buyers ?? []).filter((buyer) => buyer.refused + buyer.duplicates > 0);
  return <section className="af-panel af-rf" aria-label="Absagen auswerten">
    <header className="af-head"><div><h2>Absagen auswerten</h2><p>Warum ein Käufer Leads nicht genommen hat – {periodText}. Gerechnet aus den Antworten der Käufer. Jeder Lead zählt einmal, auch wenn er mehrmals gesendet wurde. Zeitraum und Lead-Kategorien kommen aus der Leiste der Seite „API-Fehler“.</p></div>
      {(onDownload || onClose) && <div className="af-head-actions">{onDownload && <DownloadMenu label="Absagen herunterladen" busy={Boolean(downloading)} disabled={!buyers.length || Boolean(downloading)} onPick={onDownload} note={`Jede Absage ${periodText} – je Lead und Käufer, mit allen Angaben des Leads, der Antwort des Käufers und dem Verlauf`} />}{onClose && <button type="button" className="af-window-close" aria-label="Schließen" onClick={onClose}><X /></button>}</div>}</header>
    {loading ? <p className="af-empty">Wird geladen …</p> : !buyers.length ? <p className="af-empty">{analysis?.sent ? "Kein Käufer hat in diesem Zeitraum einen Lead abgelehnt." : "In diesem Zeitraum ging kein Lead über eine Schnittstelle an einen Käufer."}</p>
      : <ul className="af-rf-list">{buyers.map((buyer) => <BuyerCard key={buyer.key} buyer={buyer} />)}</ul>}
  </section>;
}
