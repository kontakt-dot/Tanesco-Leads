import { Button } from "@/components/ui/button";
import { confirmAction } from "@/lib/confirm";
import { trpc } from "@/lib/trpc";
import { Ban, Search, ShieldOff, UserX, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { BLOCK_REASONS, BLOCK_REASON_LABEL, type BlockReason, type BlockSource } from "../../../shared/lead-contact-blocks";

/**
 * v474 – Sperrliste für Leads (Wunsch vom 09.12.: „Bau eine Sperrliste ein – bei API-Fehler und bei Leads soll es möglich sein und auch bei Gespräche“).
 * Gesperrt wird der Kontakt: seine Rufnummer und seine E-Mail-Adresse. Er geht an keinen Käufer mehr – weder von selbst noch von Hand.
 *  - <BlockContactButton>: „Kontakt sperren“ an einem Lead, an einem API-Fehler oder in einem Gespräch; ist der Kontakt schon gesperrt, steht es dort.
 *  - <BlockContactsDialog>: Grund wählen, optional ein Satz dazu, sperren (auch für mehrere Leads auf einmal).
 *  - <ContactBlockListButton>: die Sperrliste – wer gesperrt ist, warum, seit wann, von wem; „Sperre aufheben“.
 * Die Sperrliste der E-Mail-Kampagnen (BlockContactDialog) ist etwas anderes.
 */
const count = (value: number, one: string, many: string) => `${value.toLocaleString("de-DE")} ${value === 1 ? one : many}`;
const day = (value: Date | string) => new Date(value).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" });

function Modal({ title, wide = false, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, [onClose]);
  return createPortal(<div className="app-confirm-backdrop" onClick={onClose} role="presentation"><div className={`app-confirm cb-modal${wide ? " is-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
    <header className="cb-head"><h2>{title}</h2><button type="button" className="cb-close" aria-label="Schließen" title="Schließen" onClick={onClose}><X aria-hidden="true" /></button></header>
    {children}
  </div></div>, document.body);
}

function useRefreshAfterBlock() {
  const utils = trpc.useUtils();
  return () => { utils.leadops.listContactBlocks.invalidate(); utils.leadops.contactBlockState.invalidate(); utils.leadops.listLeadsPaged.invalidate(); utils.leadops.leadsOverview.invalidate(); utils.leadops.getLeadDetail.invalidate(); utils.leadops.getLeadAuditLog.invalidate(); utils.leadops.apiErrorOverview.invalidate(); utils.leadops.apiErrorCount.invalidate(); utils.leadops.getCall.invalidate(); };
}

/** Fenster „Kontakt sperren“ – für einen Lead, mehrere Leads oder ein Gespräch. */
export function BlockContactsDialog({ publicIds, callId, source, label, onClose, onDone }: { publicIds?: string[]; callId?: number; source: BlockSource; /** Name des Kontakts, wenn es einer ist */ label?: string | null; onClose: () => void; onDone?: () => void }) {
  const [reason, setReason] = useState<BlockReason>("kein_kontakt"); const [note, setNote] = useState(""); const refresh = useRefreshAfterBlock();
  const many = (publicIds?.length ?? 0) > 1; const title = many ? `${publicIds!.length} Kontakte sperren` : "Kontakt sperren";
  const block = trpc.leadops.blockContacts.useMutation({
    onSuccess: (result) => {
      refresh();
      const who = result.blocked === 1 ? (result.names[0] ?? label ?? "Der Kontakt") : count(result.blocked, "Kontakt", "Kontakte");
      const leads = result.deactivated ? ` ${count(result.deactivated, "Lead ist", "Leads sind")} jetzt „Deaktiviert“.` : "";
      if (result.blocked) toast.success(`${who} ${result.blocked === 1 ? "ist" : "sind"} gesperrt – ${result.blocked === 1 ? "er geht" : "sie gehen"} an keinen Käufer mehr.${leads}${result.already ? ` ${count(result.already, "stand", "standen")} schon auf der Sperrliste.` : ""}${result.skipped ? ` ${count(result.skipped, "Lead", "Leads")} ohne Rufnummer und E-Mail-Adresse übersprungen.` : ""}`, { duration: 8000 });
      else if (result.already) toast.message(`${result.already === 1 ? "Der Kontakt steht" : "Die Kontakte stehen"} schon auf der Sperrliste.${leads}`);
      else toast.error("Nichts gesperrt: Am Lead steht weder eine Rufnummer noch eine E-Mail-Adresse.");
      onDone?.(); onClose();
    },
    onError: (error) => toast.error(error.message),
  });
  return <Modal title={title} onClose={onClose}>
    <p className="app-confirm-text">{many ? "Diese Kontakte gehen" : <>{label ? <b>{label}</b> : "Der Kontakt"} geht</>} an keinen Käufer mehr – weder von selbst noch von Hand. Gesperrt werden Rufnummer und E-Mail-Adresse.</p>
    <ul className="cb-points"><li>Leads des Kontakts, die noch bei keinem Käufer liegen, werden „Deaktiviert“.</li><li>Schon ausgelieferte Leads bleiben, wie sie sind.</li><li>Kommt der Kontakt noch einmal als Lead herein, geht auch der nicht raus.</li></ul>
    <label className="cb-label" htmlFor="cb-reason">Grund</label>
    <select id="cb-reason" className="filter-select cb-select" value={reason} onChange={(event) => setReason(event.target.value as BlockReason)}>{BLOCK_REASONS.map((key) => <option key={key} value={key}>{BLOCK_REASON_LABEL[key]}</option>)}</select>
    <label className="cb-label" htmlFor="cb-note">Ein Satz dazu (freiwillig)</label>
    <input id="cb-note" className="app-confirm-input" maxLength={300} placeholder="z. B. Möchte nicht mehr angerufen werden" value={note} onChange={(event) => setNote(event.target.value)} />
    <div className="cb-actions"><Button variant="outline" onClick={onClose}>Abbrechen</Button><Button className="flux-button" disabled={block.isPending} onClick={() => block.mutate({ publicIds: publicIds?.length ? publicIds : undefined, callId, reason, note: note.trim() || null, source })}><UserX className="h-4 w-4" /> {block.isPending ? "Wird gesperrt …" : "Sperren"}</Button></div>
  </Modal>;
}

/**
 * Knopf „Kontakt sperren“. Ist der Kontakt schon gesperrt, steht stattdessen „Kontakt gesperrt“ mit Grund und Datum –
 * und (wo erlaubt) „Sperre aufheben“.
 */
export function BlockContactButton({ publicId, callId, source, label, size = "sm", variant = "outline", canUnblock = true, checkState = true, onDone }: { publicId?: string; callId?: number; source: BlockSource; label?: string | null; size?: "sm" | "default"; variant?: "outline" | "ghost"; /** „Sperre aufheben“ anbieten (nicht für die Qualitätskontrolle) */ canUnblock?: boolean; /** nachsehen, ob der Kontakt schon gesperrt ist – aus in langen Listen (dort stehen nur offene Leads; je Zeile eine Abfrage wäre zu viel) */ checkState?: boolean; onDone?: () => void }) {
  const [open, setOpen] = useState(false); const refresh = useRefreshAfterBlock();
  const state = trpc.leadops.contactBlockState.useQuery({ publicIds: publicId ? [publicId] : undefined, callId }, { retry: false, enabled: checkState && Boolean(publicId || callId) });
  const unblock = trpc.leadops.unblockContact.useMutation({ onSuccess: (result) => { refresh(); toast.success(`Sperre aufgehoben.${result.restored ? ` ${count(result.restored, "Lead hat", "Leads haben")} den Status von vorher zurück.` : ""}`); onDone?.(); }, onError: (error) => toast.error(error.message) });
  const entries = state.data?.entries ?? [];
  if (entries.length) return <span className="cb-state" title={entries.map((entry) => entry.text).join(" · ")}><Ban aria-hidden="true" /><b>Kontakt gesperrt</b><small>{entries[0].text}</small>{canUnblock && <button type="button" className="cb-undo" disabled={unblock.isPending} onClick={async () => { if (await confirmAction("Sperre aufheben? Der Kontakt darf dann wieder an Käufer gehen. Leads, die wegen der Sperre deaktiviert wurden, bekommen ihren Status von vorher zurück.")) for (const entry of entries) unblock.mutate({ id: entry.id }); }}>Sperre aufheben</button>}</span>;
  return <><Button size={size} variant={variant} onClick={() => setOpen(true)} title="Der Kontakt geht an keinen Käufer mehr (Rufnummer und E-Mail-Adresse)"><UserX className="h-4 w-4" /> Kontakt sperren</Button>
    {open && <BlockContactsDialog publicIds={publicId ? [publicId] : undefined} callId={callId} source={source} label={label} onClose={() => setOpen(false)} onDone={onDone} />}</>;
}

/** Knopf „Sperrliste“ mit der Zahl der Einträge – öffnet die Liste. */
export function ContactBlockListButton({ variant = "outline" }: { variant?: "outline" | "ghost" }) {
  const [open, setOpen] = useState(false);
  const list = trpc.leadops.listContactBlocks.useQuery(undefined, { retry: false });
  if (list.error) return null; // kein Zugang zur Liste (z. B. Qualitätskontrolle) – dann gibt es den Knopf nicht
  return <><Button variant={variant} onClick={() => setOpen(true)} title="Kontakte, die an keinen Käufer gehen"><ShieldOff className="h-4 w-4" /> Sperrliste{list.data?.length ? <span className="cb-count">{list.data.length.toLocaleString("de-DE")}</span> : null}</Button>
    {open && <ContactBlockList onClose={() => setOpen(false)} />}</>;
}

function ContactBlockList({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState(""); const refresh = useRefreshAfterBlock();
  const list = trpc.leadops.listContactBlocks.useQuery(undefined, { retry: false });
  const unblock = trpc.leadops.unblockContact.useMutation({ onSuccess: (result) => { refresh(); toast.success(`Sperre aufgehoben.${result.restored ? ` ${count(result.restored, "Lead hat", "Leads haben")} den Status von vorher zurück.` : ""}`); }, onError: (error) => toast.error(error.message) });
  const rows = useMemo(() => { const needle = query.trim().toLowerCase(); const all = list.data ?? []; return needle ? all.filter((row) => [row.name, row.phone, row.email, row.reasonText, row.createdBy, row.leadPublicId].some((value) => String(value ?? "").toLowerCase().includes(needle))) : all; }, [list.data, query]);
  const total = list.data?.length ?? 0;
  return <Modal title="Sperrliste" wide onClose={onClose}>
    <p className="app-confirm-text">Diese Kontakte gehen an keinen Käufer – weder von selbst noch von Hand. Gesperrt sind Rufnummer und E-Mail-Adresse, auch wenn der Kontakt noch einmal als Lead hereinkommt.</p>
    {total > 6 && <div className="cb-search"><Search aria-hidden="true" /><input aria-label="Sperrliste durchsuchen" placeholder="Name, Rufnummer, E-Mail, Grund …" value={query} onChange={(event) => setQuery(event.target.value)} /></div>}
    {list.isLoading ? <p className="cb-empty">Lädt …</p> : total === 0 ? <p className="cb-empty"><b>Noch niemand gesperrt.</b> Sperren kannst du unter „Leads“, unter „API-Fehler“ und im Gespräch – über „Kontakt sperren“.</p> : rows.length === 0 ? <p className="cb-empty">Kein Eintrag passt zur Suche.</p> :
      <div className="cb-table-wrap"><table className="cb-table" aria-label="Gesperrte Kontakte"><thead><tr><th>Kontakt</th><th>Grund</th><th>Gesperrt</th><th aria-label="Aktion" /></tr></thead><tbody>
        {rows.map((row) => <tr key={row.id}>
          <td><b>{row.name ?? "Ohne Namen"}</b>{row.phone && <span>{row.phone}</span>}{row.email && <span>{row.email}</span>}</td>
          <td>{row.reasonText}</td>
          <td><span>{day(row.createdAt)}{row.createdBy ? ` · ${row.createdBy}` : ""}</span>{row.source && <small>unter „{row.source}“{row.leadPublicId ? ` · Lead ${row.leadPublicId}` : ""}</small>}</td>
          <td><button type="button" className="cb-undo" disabled={unblock.isPending} onClick={async () => { if (await confirmAction(`Sperre für ${row.name ?? "diesen Kontakt"} aufheben? Der Kontakt darf dann wieder an Käufer gehen. Leads, die wegen der Sperre deaktiviert wurden, bekommen ihren Status von vorher zurück.`)) unblock.mutate({ id: row.id }); }}>Sperre aufheben</button></td>
        </tr>)}
      </tbody></table></div>}
    <div className="cb-actions"><span className="cb-total">{total ? count(total, "Eintrag", "Einträge") : ""}</span><Button variant="outline" onClick={onClose}>Schließen</Button></div>
  </Modal>;
}
