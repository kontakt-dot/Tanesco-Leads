import { useState } from "react";
import { HardDrive, RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { formatBytes, type StorageReport } from "../../../shared/db-storage";

/**
 * v478 (nach dem 10.12.: Der Speicher der Datenbank bei Railway war voll – ab 11:55 Uhr ließ sich nichts mehr speichern):
 * Auf der Seite Gespräche steht der Speicher direkt neben „KI heute“ (Wunsch vom 10.12.: „da, wo wir auch die Kosten von den Gesprächen sehen“).
 * Ein Klick öffnet das Fenster „Speicher der Datenbank“: wie voll, was braucht am meisten Platz, was ist zu tun.
 * Ab 80 % (oder wenn er voll war) steht zusätzlich oben im Dashboard eine Warnung – „Ansehen“ öffnet dasselbe Fenster.
 * Nur Inhaber und Admins sehen die Zahlen – für alle anderen bleibt alles leer.
 */
const STATE_LABEL: Record<StorageReport["state"], string> = { gut: "genug Platz", knapp: "wird knapp", voll: "voll" };
const percentText = (report: StorageReport) => `${report.percent.toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;
const measuredText = (iso: string) => new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
const usedText = (report: StorageReport) => `${formatBytes(report.usedBytes)} von ${report.volumeGb.toLocaleString("de-DE")} GB belegt`;
const QUERY = { retry: false, staleTime: 5 * 60_000, refetchInterval: 10 * 60_000 } as const;

export function StorageMeter({ report }: { report: StorageReport }) {
  return <div className={`af-storage-meter is-${report.state}`}>
    <div className="af-storage-top"><strong>{usedText(report)}</strong><span>{percentText(report)} · {STATE_LABEL[report.state]}</span></div>
    <i role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, report.percent)} aria-label="Belegter Speicher der Datenbank"><b style={{ width: `${Math.max(1, Math.min(100, report.percent))}%` }} /></i>
  </div>;
}

/** Das Fenster „Speicher der Datenbank“ (aus Gespräche und aus der Warnung im Dashboard). */
export function StorageDialog({ onClose }: { onClose: () => void }) {
  const utils = trpc.useUtils();
  const storage = trpc.leadops.databaseStorage.useQuery(undefined, QUERY);
  const [busy, setBusy] = useState(false);
  const report = storage.data;
  const measure = async () => { setBusy(true); try { utils.leadops.databaseStorage.setData(undefined, await utils.client.leadops.databaseStorage.query({ force: true })); } catch { /* bleibt beim letzten Stand */ } finally { setBusy(false); } };
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="fx-scope db-storage-dialog">
      <DialogHeader><DialogTitle>Speicher der Datenbank</DialogTitle><DialogDescription>Wie voll der Speicher bei Railway ist und was am meisten Platz braucht. Ist er voll, lässt sich nichts mehr speichern – kein Gespräch, keine Entscheidung, kein Lead.</DialogDescription></DialogHeader>
      {storage.error ? <p className="af-empty">Die Zahlen sehen nur Inhaber und Admins.</p> : !report ? <p className="af-empty">Wird gemessen …</p> : <div className="af-storage-body">
        <StorageMeter report={report} />
        {report.lastFullAt ? <p className="af-storage-full" role="status"><TriangleAlert aria-hidden="true" /> Am {measuredText(report.lastFullAt)} Uhr war der Speicher voll – da ließ sich nichts speichern.</p> : null}
        <ul className="af-storage-parts" aria-label="Was am meisten Platz braucht">{report.parts.map((part) => <li key={part.key}><span>{part.label}{part.hint ? <small>{part.hint}</small> : null}</span><b>{formatBytes(part.bytes)}</b></li>)}</ul>
        <ul className="af-storage-advice">{report.advice.map((text) => <li key={text}>{text}</li>)}</ul>
        <div className="af-storage-foot">
          <small className="af-storage-note">Gemessen am {measuredText(report.checkedAt)} Uhr. Die Größe ({report.volumeGb.toLocaleString("de-DE")} GB) ist bei Railway eingestellt; die belegten Zahlen sind ungefähr.{report.binlogBytes === null ? " Binärprotokolle: keine Angabe." : ""}</small>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void measure()}><RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} /> {busy ? "Wird gemessen …" : "Neu messen"}</Button>
        </div>
      </div>}
    </DialogContent>
  </Dialog>;
}

/** Knopf in der Werkzeugzeile der Gespräche, direkt neben „KI heute“: belegt / Größe, ein kleiner Balken – ab 80 % mit „wird knapp“, ab 95 % „voll“. */
export default function StorageChip() {
  const storage = trpc.leadops.databaseStorage.useQuery(undefined, QUERY);
  const [open, setOpen] = useState(false);
  const report = storage.data;
  if (storage.error || !report) return null; // nur Inhaber und Admins
  const title = `Speicher der Datenbank: ${usedText(report)} (${percentText(report)}) – ${STATE_LABEL[report.state]}.\nKlick: was am meisten Platz braucht und was zu tun ist.`;
  return <>
    <button type="button" className={`cq-tool cq-storage is-${report.state}`} title={title} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <HardDrive aria-hidden="true" /><span>Speicher <b>{formatBytes(report.usedBytes)}</b> / {report.volumeGb.toLocaleString("de-DE")} GB{report.state !== "gut" ? <em> · {STATE_LABEL[report.state]}</em> : null}</span>
      <i className="cq-storage-bar" aria-hidden="true"><b style={{ width: `${Math.max(4, Math.min(100, report.percent))}%` }} /></i>
    </button>
    {open && <StorageDialog onClose={() => setOpen(false)} />}
  </>;
}

/** Warnung oben im Dashboard – erst ab 80 % (oder wenn der Speicher voll war). „Ansehen“ öffnet das Fenster gleich hier. */
export function StorageWarning() {
  const storage = trpc.leadops.databaseStorage.useQuery(undefined, QUERY);
  const [open, setOpen] = useState(false);
  const report = storage.data;
  if (!report || report.state === "gut") return null;
  return <div className={`db-storage-warning is-${report.state}`} role="alert">
    <HardDrive aria-hidden="true" />
    <p><strong>{report.state === "voll" ? "Der Speicher der Datenbank ist voll." : "Der Speicher der Datenbank wird knapp."}</strong> {usedText(report)} ({percentText(report)}). Bitte bei Railway vergrößern – sonst lässt sich bald nichts mehr speichern.</p>
    <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Ansehen</Button>
    {open && <StorageDialog onClose={() => setOpen(false)} />}
  </div>;
}
