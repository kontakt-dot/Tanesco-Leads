/**
 * Verträge (Menü „Vertrieb“): aus Bausteinen bauen (Logo, Text, Vertragsparteien, Felder für den Kunden, Datum, Unterschrift …),
 * per E-Mail zur Unterschrift schicken, der Kunde unterschreibt online – mit Nachweis (Zeitpunkt, IP-Adresse, Gerät, Prüfsummen)
 * und PDF der unterschriebenen Fassung. Drei Ansichten: Übersicht, Builder (links Bausteine, rechts die Vorschau), Detail mit Verlauf.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { confirmAction } from "@/lib/confirm";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { CONTRACT_DELETED_KEEP_DAYS, CONTRACT_PLACEHOLDERS, CONTRACT_STATUS_LABEL, contractDetails, contractGoneAt, formatContractStamp, missingDetails, unsignedProviderBlocks, newContractBlock, renderContractHtml, type ContractBlock, type ContractStatus, type ContractValues } from "../../../shared/contracts";
import { buildContractPdf } from "../../../shared/contract-pdf";
import { Archive, ArchiveRestore, ArrowLeft, Ban, BookMarked, Building2, Check, Copy, Download, ExternalLink, Eye, Link2, PenLine, Pencil, Plus, Redo2, RefreshCw, RotateCcw, Search, Send, ShieldCheck, Sparkles, Trash2, Undo2, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { ContractStand, ContractTimeline, MiniTrack, TrackerSteps } from "@/components/ContractTracking";
import ContractTemplates, { type ContractSeed, type TemplateTarget } from "@/components/ContractTemplates";
import ContractDocEditor, { type BlockChange } from "@/components/ContractDocEditor";
import { EMPTY_TRACKING, trackingHint, trackingLine, whenText } from "../../../shared/contract-tracking";

type ContractRow = inferRouterOutputs<AppRouter>["leadops"]["listContracts"][number];
type ContractDetail = inferRouterOutputs<AppRouter>["leadops"]["getContract"];
type TemplateRow = inferRouterOutputs<AppRouter>["leadops"]["listContractTemplates"][number];
/** v492: „Archiv“ – archivierte Verträge (bleiben gültig) und darunter die gelöschten der letzten 30 Tage zum Zurückholen. Die anderen Reiter zeigen nur, was nicht archiviert ist. */
type ContractFilter = ContractStatus | "alle" | "offen" | "archiv";
const STATUS_FILTERS: Array<[ContractFilter, string]> = [["alle", "Alle"], ["entwurf", "Entwürfe"], ["offen", "Beim Kunden"], ["unterschrieben", "Unterschrieben"], ["abgelehnt", "Abgelehnt"], ["archiv", "Archiv"]];
const dateLabel = (value: Date | string | null | undefined) => value ? new Date(value).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " Uhr" : "–";
const isOpen = (status: string) => status === "gesendet" || status === "angesehen";
const downloadBytes = (bytes: ArrayBuffer | Uint8Array, fileName: string) => { const blob = new Blob([bytes as BlobPart], { type: "application/pdf" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = fileName; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000); };

type View = { kind: "liste" } | { kind: "editor"; id: number | null; seed?: ContractSeed } | { kind: "detail"; id: number } | { kind: "vorlage"; target: TemplateTarget };
const customerOf = (row: { values: ContractValues; recipientName?: string | null; recipientEmail?: string | null }) => row.values.firma || row.recipientName || row.recipientEmail || "";
/** Eine Zeile in Worten: was zuletzt mit dem Vertrag passiert ist. */
const rowLine = (row: ContractRow) => row.status === "entwurf" ? "Entwurf – noch nicht gesendet" : row.status === "unterschrieben" ? `unterschrieben ${whenText(row.signedAt)}${row.signerName ? ` von ${row.signerName}` : ""}` : row.status === "abgelehnt" ? `abgelehnt ${whenText(row.declinedAt)}${row.declineReason ? ` – „${row.declineReason}“` : ""}` : row.status === "storniert" ? "storniert – der Link funktioniert nicht mehr" : trackingLine(row.tracking ?? EMPTY_TRACKING) || "gesendet";
/** v492: Was ein Löschen bedeutet – je nach Stand des Vertrags, für die Rückfrage. */
const deleteQuestion = (row: { title: string; number: string; status: ContractStatus }) => `${row.status === "unterschrieben" ? `Vertrag „${row.title}“ (${row.number}) löschen? Er ist unterschrieben – mit ihm verschwindet der Nachweis der Unterschrift, und der Link beim Kunden funktioniert nicht mehr. Willst du ihn nur aus der Liste haben, nimm lieber „Archivieren“.` : row.status === "gesendet" || row.status === "angesehen" ? `Vertrag „${row.title}“ (${row.number}) löschen? Er liegt gerade beim Kunden – der Link funktioniert danach nicht mehr.` : `Vertrag „${row.title}“ (${row.number}) löschen?`} ${CONTRACT_DELETED_KEEP_DAYS} Tage lang kannst du ihn unter „Archiv“ zurückholen.`;
type ShelfItem = { id: number; number: string; title: string; status: ContractStatus };
/**
 * v492 (Wunsch vom 11.12.: „Dass man hier auch die Verträge wieder löschen kann oder archivieren“): Archivieren, Löschen und Zurückholen – in der Liste
 * und in der Ansicht eines Vertrags. Löschen fragt vorher nach; jede Meldung hat „Rückgängig“ (8 Sekunden). Gelöschte bleiben 30 Tage unter „Archiv“.
 */
function useContractShelf(onChanged: () => void) {
  const archive = trpc.leadops.archiveContract.useMutation({ onError: (error) => toast.error(error.message) });
  const remove = trpc.leadops.deleteContract.useMutation({ onError: (error) => toast.error(error.message) });
  const restore = trpc.leadops.restoreContract.useMutation({ onError: (error) => toast.error(error.message) });
  const restoreRow = async (row: ShelfItem) => { const ok = await restore.mutateAsync({ id: row.id }).then(() => true, () => false); if (!ok) return false; onChanged(); toast.success(`${row.number} ist wieder da.`); return true; };
  const setArchived = async (row: ShelfItem, archived: boolean) => {
    const ok = await archive.mutateAsync({ id: row.id, archived }).then(() => true, () => false); if (!ok) return false; onChanged();
    toast.success(archived ? `${row.number} archiviert – liegt jetzt unter „Archiv“ und bleibt gültig.` : `${row.number} zurückgeholt – steht wieder in der Liste.`, { duration: 8000, action: { label: "Rückgängig", onClick: () => { void archive.mutateAsync({ id: row.id, archived: !archived }).then(onChanged, () => undefined); } } });
    return true;
  };
  const deleteRow = async (row: ShelfItem) => {
    if (!(await confirmAction(deleteQuestion(row), { danger: true, confirmLabel: row.status === "unterschrieben" ? "Trotzdem löschen" : "Löschen" }))) return false;
    const ok = await remove.mutateAsync({ id: row.id }).then(() => true, () => false); if (!ok) return false; onChanged();
    toast.success(`${row.number} gelöscht.`, { description: `${CONTRACT_DELETED_KEEP_DAYS} Tage lang unter „Archiv“ zurückholbar.`, duration: 8000, action: { label: "Rückgängig", onClick: () => { void restoreRow(row); } } });
    return true;
  };
  return { setArchived, deleteRow, restoreRow, busy: archive.isPending || remove.isPending || restore.isPending };
}
const rowWhen = (row: ContractRow): [string, Date | string | null | undefined] => row.status === "unterschrieben" ? ["Unterschrieben", row.signedAt] : isOpen(row.status) ? ["Gesendet", row.tracking?.sent.lastAt ?? row.sentAt] : row.status === "abgelehnt" ? ["Abgelehnt", row.declinedAt] : row.status === "storniert" ? ["Storniert", row.updatedAt] : ["Angelegt", row.createdAt];

export default function ContractsWorkspace() {
  const list = trpc.leadops.listContracts.useQuery(undefined, { retry: false, refetchInterval: 60_000 });
  const templates = trpc.leadops.listContractTemplates.useQuery(undefined, { retry: false });
  const defaults = trpc.leadops.contractDefaults.useQuery(undefined, { retry: false, staleTime: 300_000 });
  const utils = trpc.useUtils(); const refresh = () => { void utils.leadops.listContracts.invalidate(); void utils.leadops.getContract.invalidate(); void utils.leadops.listContractTemplates.invalidate(); void utils.leadops.contractDefaults.invalidate(); };
  const [view, setView] = useState<View>(() => { try { const id = Number(new URLSearchParams(window.location.search).get("vertrag") ?? ""); return id > 0 ? { kind: "detail", id } : { kind: "liste" }; } catch { return { kind: "liste" }; } });
  const [tab, setTab] = useState<"vertraege" | "vorlagen">("vertraege");
  const [filter, setFilter] = useState<ContractFilter>("alle"); const [search, setSearch] = useState(""); const [newMenu, setNewMenu] = useState(false); const [aiOpen, setAiOpen] = useState(false);
  const shelf = useContractShelf(refresh);
  const duplicate = trpc.leadops.duplicateContract.useMutation({ onSuccess: (result) => { toast.success(`Kopie ${result.number} angelegt.`); refresh(); setView({ kind: "editor", id: result.id }); }, onError: (error) => toast.error(error.message) });
  // v492: in der Liste nur, was nicht archiviert und nicht gelöscht ist; „Archiv“ zeigt die archivierten, darunter die gelöschten (30 Tage)
  const shelves = useMemo(() => { const data = list.data ?? []; const live = data.filter((row) => !row.deletedAt); return { active: live.filter((row) => !row.archivedAt), archived: live.filter((row) => Boolean(row.archivedAt)), deleted: data.filter((row) => Boolean(row.deletedAt)).sort((a, b) => new Date(b.deletedAt ?? 0).getTime() - new Date(a.deletedAt ?? 0).getTime()) }; }, [list.data]);
  const matches = (row: ContractRow, needle: string) => !needle || [row.title, row.number, row.recipientName, row.recipientEmail, row.values.firma].some((value) => String(value ?? "").toLowerCase().includes(needle));
  const rows = useMemo(() => { const needle = search.trim().toLowerCase(); if (filter === "archiv") return shelves.archived.filter((row) => matches(row, needle)); return shelves.active.filter((row) => (filter === "alle" ? true : filter === "offen" ? isOpen(row.status) : filter === "abgelehnt" ? row.status === "abgelehnt" || row.status === "storniert" : row.status === filter) && matches(row, needle)); }, [shelves, filter, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const deletedRows = useMemo(() => { const needle = search.trim().toLowerCase(); return shelves.deleted.filter((row) => matches(row, needle)); }, [shelves, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => { const active = shelves.active; return { alle: active.length, entwurf: active.filter((row) => row.status === "entwurf").length, offen: active.filter((row) => isOpen(row.status)).length, unterschrieben: active.filter((row) => row.status === "unterschrieben").length, abgelehnt: active.filter((row) => row.status === "abgelehnt" || row.status === "storniert").length, archiv: shelves.archived.length }; }, [shelves]);
  if (view.kind === "editor") return <ContractEditor key={`vertrag-${view.id ?? "neu"}`} id={view.id} seed={view.seed} defaults={defaults.data ?? null} onClose={() => { setView({ kind: "liste" }); refresh(); }} onSaved={(id, send) => { refresh(); setView({ kind: "detail", id }); if (send) setTimeout(() => window.dispatchEvent(new CustomEvent("tanesco:vertrag-senden", { detail: { id } })), 50); }} />;
  if (view.kind === "vorlage") return <ContractEditor key={`vorlage-${view.target.starterKind ?? view.target.id ?? "neu"}`} id={null} seed={{ title: view.target.title, blocks: view.target.blocks }} template={view.target} defaults={defaults.data ?? null} onClose={() => { setTab("vorlagen"); setView({ kind: "liste" }); refresh(); }} onSaved={() => undefined} />;
  if (view.kind === "detail") return <ContractDetailView id={view.id} onBack={() => { setView({ kind: "liste" }); refresh(); }} onEdit={(id) => setView({ kind: "editor", id })} onCopy={(id) => duplicate.mutate({ id })} />;
  const startNew = (seed: ContractSeed) => { setNewMenu(false); setView({ kind: "editor", id: null, seed }); };
  const all = shelves.active; const anyContract = (list.data ?? []).length > 0;
  return <div className="vt">
    <header className="page-intro compact"><div><span className="eyebrow">VERTRIEB</span><h1>Verträge</h1><p>Vertrag schreiben, per E-Mail zur Unterschrift schicken – und sehen, was der Kunde damit macht: geöffnet, gelesen, unterschrieben.</p></div>
      <div className="people-header-actions vt-head-actions">
        <div className="dashboard-segments" role="tablist" aria-label="Bereich"><button type="button" role="tab" aria-selected={tab === "vertraege"} className={tab === "vertraege" ? "active" : ""} onClick={() => setTab("vertraege")}>Verträge<span className="count">{all.length}</span></button><button type="button" role="tab" aria-selected={tab === "vorlagen"} className={tab === "vorlagen" ? "active" : ""} onClick={() => setTab("vorlagen")}>Vorlagen<span className="count">{(defaults.data?.starters.length ?? 0) + (templates.data?.length ?? 0)}</span></button></div>
        <div className="relative"><Button className="flux-button" onClick={() => setNewMenu((value) => !value)}><Plus /> Neuer Vertrag</Button>{newMenu && <div className="starter-menu" role="menu"><button type="button" role="menuitem" className="is-ai" onClick={() => { setNewMenu(false); setAiOpen(true); }}><strong><Sparkles className="inline h-3.5 w-3.5" /> Mit KI schreiben</strong><small>Beschreibe in deinen Worten, was im Vertrag stehen soll – die KI schreibt ihn, du prüfst und passt an</small></button>{(defaults.data?.starters ?? []).map((starter) => <button key={starter.kind} type="button" role="menuitem" onClick={() => startNew({ title: starter.title, blocks: starter.blocks })}><strong>{starter.label}</strong><small>{starter.hint}</small></button>)}{(templates.data ?? []).map((template) => <button key={template.id} type="button" role="menuitem" className="is-templates" onClick={() => startNew({ title: template.title ?? template.name, blocks: template.blocks, templateId: template.id })}><strong><BookMarked className="inline h-3.5 w-3.5" /> {template.name}</strong><small>{template.outline.sections} Abschnitte{template.outline.details ? ` · ${template.outline.details} Angaben` : ""}{template.outline.fields ? ` · ${template.outline.fields} Felder für den Kunden` : ""}</small></button>)}</div>}</div>
      </div></header>
    <AiContractDialog open={aiOpen} current={null} onClose={() => setAiOpen(false)} onResult={(result) => { setAiOpen(false); startNew({ title: result.title, blocks: result.blocks }); }} />
    {tab === "vorlagen" ? <ContractTemplates defaults={defaults.data ?? null} templates={templates.data ?? []} onUse={startNew} onEdit={(target) => setView({ kind: "vorlage", target })} onChanged={refresh} /> : <>
      <ContractStand rows={shelves.active.map((row) => ({ id: row.id, status: row.status, tracking: row.tracking, title: row.title, customer: customerOf(row) }))} onOpen={(id) => setView({ kind: "detail", id })} />
      <section className="surface-panel operations-panel vt-panel">
        <div className="vt-toolbar"><div className="dashboard-segments" role="tablist" aria-label="Verträge filtern">{STATUS_FILTERS.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={filter === key} className={filter === key ? "active" : ""} onClick={() => setFilter(key)}>{label}<span className="count">{counts[key as keyof typeof counts] ?? 0}</span></button>)}</div><label className="vt-search"><Search aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Suchen: Titel, Nummer, Kunde" aria-label="Verträge durchsuchen" /></label></div>
        {!anyContract ? <p className="vt-empty">Noch kein Vertrag. „Neuer Vertrag“ bringt den Leadliefervertrag fertig geschrieben mit – Kunde eintragen, Eckdaten ausfüllen, zur Unterschrift schicken.</p> : !rows.length ? <p className="vt-empty">{filter === "archiv" ? (search.trim() ? "Im Archiv passt kein Vertrag zur Suche." : "Im Archiv liegt noch nichts. Mit dem Archiv-Knopf nimmst du einen Vertrag aus der Liste – er bleibt gültig, der Link beim Kunden geht weiter.") : "Kein Vertrag passt zu Filter oder Suche."}</p> : <ul className="vt-list">{rows.map((row) => { const [whenLabel, whenValue] = rowWhen(row); const hint = trackingHint(row.tracking ?? EMPTY_TRACKING, row.status); const customer = customerOf(row); return <li key={row.id} className={`vt-row is-${row.status}${row.archivedAt ? " is-archived" : ""}`} data-contract={row.id}>
          <button type="button" className="vt-row-main" onClick={() => setView({ kind: "detail", id: row.id })}>
            <MiniTrack tracking={row.tracking} status={row.status} result={{ signedAt: row.signedAt, signerName: row.signerName, declinedAt: row.declinedAt, declineReason: row.declineReason }} />
            <span className="vt-row-text"><strong>{row.title}</strong><span className="vt-row-sub"><span className="vt-num">{row.number}</span><span className="vt-customer"><Building2 aria-hidden="true" />{customer || "Kunde noch nicht eingetragen"}{row.values.firma && (row.recipientName || row.values.name) ? `, ${row.recipientName || row.values.name}` : ""}</span></span><span className="vt-row-line">{rowLine(row)}</span></span>
          </button>
          <div className="vt-row-when"><span>{whenLabel}</span><strong>{whenText(whenValue)}</strong></div>
          <div className="vt-row-side"><span className={`vt-pill is-${row.status}`}>{CONTRACT_STATUS_LABEL[row.status]}</span>{hint && (row.tracking?.views.count ?? 0) > 0 && <span className="vt-nudge" title={hint}>Nachfassen lohnt sich</span>}
            <div className="campaign-actbar">{row.status === "entwurf" && <button type="button" className="campaign-act is-primary" onClick={() => setView({ kind: "detail", id: row.id })}><Send /> Senden</button>}{row.status === "entwurf" && <button type="button" className="campaign-act is-icon" title="Bearbeiten" aria-label="Bearbeiten" onClick={() => setView({ kind: "editor", id: row.id })}><Pencil /></button>}<button type="button" className="campaign-act is-icon" title="Kopie anlegen" aria-label="Kopie anlegen" disabled={duplicate.isPending} onClick={() => duplicate.mutate({ id: row.id })}><Copy /></button>{row.archivedAt ? <button type="button" className="campaign-act vt-unarchive" title="Aus dem Archiv zurück in die Liste" disabled={shelf.busy} onClick={() => { void shelf.setArchived(row, false); }}><ArchiveRestore /> Zurückholen</button> : <button type="button" className="campaign-act is-icon vt-archive" title="Archivieren – aus der Liste nehmen, bleibt gültig" aria-label="Archivieren" disabled={shelf.busy} onClick={() => { void shelf.setArchived(row, true); }}><Archive /></button>}<button type="button" className="campaign-act is-icon vt-delete" title="Löschen" aria-label="Löschen" disabled={shelf.busy} onClick={() => { void shelf.deleteRow(row); }}><Trash2 /></button></div></div>
        </li>; })}</ul>}
        {filter === "archiv" && deletedRows.length > 0 && <details className="vt-deleted" open={shelves.archived.length === 0 || undefined}><summary><Trash2 aria-hidden="true" />Gelöscht – noch zurückholbar <span className="count">{deletedRows.length}</span></summary>
          <p className="vt-deleted-note">Gelöschte Verträge bleiben {CONTRACT_DELETED_KEEP_DAYS} Tage hier. Danach sind Inhalt, Unterschrift und Verlauf endgültig weg – die Nummer wird nie neu vergeben.</p>
          <ul>{deletedRows.map((row) => <li key={row.id} className="vt-deleted-row" data-contract={row.id}><span className="vt-deleted-text"><strong>{row.title}</strong><small><span className="vt-num">{row.number}</span><span>{customerOf(row) || "ohne Kunde"}</span><span>{CONTRACT_STATUS_LABEL[row.status]}</span><span>gelöscht {whenText(row.deletedAt)}</span><span>endgültig weg am {row.deletedAt ? contractGoneAt(row.deletedAt).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }) : "–"}</span></small></span><button type="button" className="campaign-act vt-restore" disabled={shelf.busy} onClick={() => { void shelf.restoreRow(row); }}><RotateCcw /> Zurückholen</button></li>)}</ul>
        </details>}
      </section>
    </>}
  </div>;
}

/* ---------------- Builder ---------------- */
type EditorForm = { title: string; blocks: ContractBlock[]; values: ContractValues; templateId: number | null; leadId: number | null };
function ContractEditor({ id, seed, template = null, defaults, onClose, onSaved }: { id: number | null; seed?: ContractSeed; /** gesetzt = es wird eine Vorlage bearbeitet (kein Kunde, kein Versand) */ template?: TemplateTarget | null; defaults: inferRouterOutputs<AppRouter>["leadops"]["contractDefaults"] | null; onClose: () => void; onSaved: (id: number, send: boolean) => void }) {
  const existing = trpc.leadops.getContract.useQuery({ id: id ?? 0 }, { enabled: id !== null, retry: false });
  const [form, setForm] = useState<EditorForm | null>(null); const [dirty, setDirty] = useState(false); const [saveAsTemplate, setSaveAsTemplate] = useState(false); const [templateName, setTemplateName] = useState(template?.name ?? ""); const [aiOpen, setAiOpen] = useState(false); const [signOpen, setSignOpen] = useState(false); const [activeId, setActiveId] = useState<string | null>(null); const [previewOpen, setPreviewOpen] = useState(false);
  useEffect(() => { if (form) return; if (id !== null && existing.data) setForm({ title: existing.data.title, blocks: existing.data.blocks, values: { ...existing.data.ownValues }, templateId: existing.data.templateId ?? null, leadId: existing.data.leadId ?? null }); else if (id === null && seed) setForm({ title: seed.title, blocks: seed.blocks, values: {}, templateId: seed.templateId ?? null, leadId: null }); }, [id, existing.data, seed, form]);
  /*
   * v489 (Wunsch vom 11.12.: „Ich komme beim Vertrag gar nicht mehr zurück, wenn ich etwas rückgängig machen will … auch Sachen, die man löscht“):
   * Verlauf im Editor – „Rückgängig“ und „Wiederholen“ (auch Strg+Z / Strg+Umschalt+Z außerhalb von Textfeldern). Tippen im selben Feld zählt als
   * ein Schritt (bis 1,2 Sekunden Pause); Entfernen, Verschieben und Einfügen sind je ein eigener Schritt. Gilt bis zum Verlassen des Editors.
   */
  const formRef = useRef<EditorForm | null>(form); formRef.current = form;
  const history = useRef<{ past: EditorForm[]; future: EditorForm[]; lastKey: string | null; lastAt: number }>({ past: [], future: [], lastKey: null, lastAt: 0 });
  const [, setSteps] = useState(0); const bump = () => setSteps((count) => count + 1);
  const update = (patch: Partial<EditorForm>, key: string | null = null) => {
    const current = formRef.current; if (!current) return;
    const steps = history.current; const now = Date.now();
    if (!(key !== null && key === steps.lastKey && now - steps.lastAt < 1200)) { steps.past.push(current); if (steps.past.length > 200) steps.past.shift(); }
    steps.future = []; steps.lastKey = key; steps.lastAt = now;
    const next = { ...current, ...patch }; formRef.current = next; setForm(next); setDirty(true); bump();
  };
  const undo = () => { const steps = history.current; const current = formRef.current; const previous = steps.past.pop(); if (!current || !previous) return; steps.future.push(current); steps.lastKey = null; formRef.current = previous; setForm(previous); setDirty(true); bump(); };
  const redo = () => { const steps = history.current; const current = formRef.current; const next = steps.future.pop(); if (!current || !next) return; steps.past.push(current); steps.lastKey = null; formRef.current = next; setForm(next); setDirty(true); bump(); };
  const canUndo = history.current.past.length > 0; const canRedo = history.current.future.length > 0;
  /** Gelöschten Baustein an seine alte Stelle zurück (aus der Meldung „… entfernt“) – auch, wenn danach schon weiter bearbeitet wurde. */
  const restoreBlock = (block: ContractBlock, index: number) => { const current = formRef.current; if (!current) return; if (current.blocks.some((item) => item.id === block.id)) { toast("Der Baustein ist schon wieder da."); return; } const blocks = [...current.blocks]; blocks.splice(Math.min(index, blocks.length), 0, block); update({ blocks }); toast.success("Baustein ist wieder da."); };
  const onBlocks = (blocks: ContractBlock[], change?: BlockChange) => {
    update({ blocks }, change?.kind === "edit" ? `baustein:${change.id}` : null);
    if (change?.kind === "remove") toast(`${change.label} entfernt.`, { duration: 8000, action: { label: "Rückgängig", onClick: () => restoreBlock(change.block, change.index) } });
  };
  const setValue = (key: string, value: string) => form && update({ values: { ...form.values, [key]: value } }, `wert:${key}`);
  const lockedNow = Boolean(existing.data && existing.data.status !== "entwurf" && existing.data.status !== "abgelehnt" && existing.data.status !== "storniert");
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || lockedNow) return;
      const key = event.key.toLowerCase(); if (key !== "z" && key !== "y") return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='alertdialog']")) return; // im Textfeld gilt sein eigenes Rückgängig
      event.preventDefault(); if (key === "y" || event.shiftKey) redo(); else undo();
    };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  });
  const save = trpc.leadops.saveContract.useMutation({ onError: (error) => toast.error(error.message) });
  const saveTemplate = trpc.leadops.saveContractTemplate.useMutation({ onSuccess: () => { toast.success("Als Vorlage gespeichert – steht unter „Neuer Vertrag“."); setSaveAsTemplate(false); }, onError: (error) => toast.error(error.message) });
  const saveOwnTemplate = trpc.leadops.saveContractTemplate.useMutation({ onError: (error) => toast.error(error.message) });
  const submitTemplate = async () => { if (!form || !template) return; const name = template.starterKind ? template.name : templateName.trim(); if (!name) { toast.error("Bitte einen Namen für die Vorlage eingeben."); return; } if (!form.title.trim()) { toast.error("Bitte einen Titel eingeben."); return; } const result = await saveOwnTemplate.mutateAsync({ id: template.id, name, title: form.title, blocks: form.blocks, starterKind: template.starterKind }).catch(() => null); if (!result) return; toast.success(template.starterKind ? `Vorlage „${name}“ angepasst – neue Verträge starten jetzt mit deiner Fassung.` : "Vorlage gespeichert."); setDirty(false); onClose(); };
  const providerValues = useMemo<ContractValues>(() => ({ ...(defaults?.values ?? {}), ...(existing.data?.values ?? {}), ...(form?.values ?? {}) }), [defaults, existing.data, form]);
  const previewHtml = useMemo(() => form ? renderContractHtml({ title: form.title, blocks: form.blocks }, { mode: "entwurf", values: providerValues, logoBase: window.location.origin }) : "", [form, providerValues]);
  const submit = async (send: boolean) => { if (!form) return; if (!form.title.trim()) { toast.error("Bitte einen Titel eingeben."); return; } if (send && !form.blocks.some((block) => block.type === "signature" && block.party === "kunde")) { toast.error("Zum Senden braucht der Vertrag den Baustein „Unterschrift Kunde“."); return; } const open = missingDetails(form.blocks); if (send && open.length) { toast.error(`Bitte vor dem Senden ausfüllen: ${open.join(", ")}`); return; } if (send && unsignedProviderBlocks(form.blocks).length && !(await confirmAction("Du hast den Vertrag selbst noch nicht unterschrieben. Trotzdem senden? Der Kunde sieht dann ein leeres Feld „Unterschrift Anbieter“.", { confirmLabel: "Trotzdem senden" }))) return; const result = await save.mutateAsync({ id, title: form.title, blocks: form.blocks, values: form.values, recipientEmail: form.values.email || null, recipientName: form.values.name || null, templateId: form.templateId, leadId: form.leadId, ourSignerName: form.values.anbieterVertreter || null }); toast.success(id ? "Vertrag gespeichert." : `Vertrag ${result.number} angelegt.`); setDirty(false); onSaved(result.id, send); };
  const close = async () => { if (dirty && !(await confirmAction(template ? "Änderungen verwerfen? Die Vorlage wurde noch nicht gespeichert." : "Änderungen verwerfen? Der Vertrag wurde noch nicht gespeichert.", { confirmLabel: "Ja, verwerfen" }))) return; onClose(); };
  if (!form) return <p className="text-sm text-slate-400">Wird geladen …</p>;
  /** Zu einem Baustein im Blatt springen – und ihn auf Wunsch gleich zum Bearbeiten öffnen. */
  const jump = (blockId: string, edit = true) => { if (edit) setActiveId(blockId); window.setTimeout(() => { const node = document.querySelector<HTMLElement>(`.vd-sheet [data-b="${blockId.replace(/"/g, "")}"]`); node?.scrollIntoView?.({ behavior: "smooth", block: "center" }); }, 30); };
  const outline = form.blocks.filter((block): block is Extract<ContractBlock, { type: "heading" }> => block.type === "heading");
  const partiesBlock = form.blocks.find((block) => block.type === "parties") ?? null; const customerSignature = form.blocks.some((block) => block.type === "signature" && block.party === "kunde");
  const todo: Array<{ key: string; text: string; run: () => void }> = [
    ...(!form.values.firma && !form.values.name ? [{ key: "kunde", text: "Kunde eintragen", run: () => (partiesBlock ? jump(partiesBlock.id) : toast("Füge den Baustein „Vertragsparteien“ ein – dort trägst du den Kunden ein.")) }] : []),
    ...(!form.values.email ? [{ key: "email", text: "E-Mail des Kunden eintragen", run: () => (partiesBlock ? jump(partiesBlock.id) : toast("Füge den Baustein „Vertragsparteien“ ein – dort trägst du die E-Mail ein.")) }] : []),
    ...contractDetails(form.blocks).filter((block) => !block.value.trim()).map((block) => ({ key: block.id, text: `${block.label || "Angabe"} ausfüllen`, run: () => jump(block.id) })),
    ...(unsignedProviderBlocks(form.blocks).length ? [{ key: "eigene", text: "Selbst unterschreiben", run: () => setSignOpen(true) }] : []),
    ...(!customerSignature ? [{ key: "kundensignatur", text: "Feld „Unterschrift Kunde“ einfügen", run: () => { const block = newContractBlock("signature"); update({ blocks: [...form.blocks, block] }); jump(block.id, false); } }] : []),
  ];
  const locked = Boolean(existing.data && existing.data.status !== "entwurf" && existing.data.status !== "abgelehnt" && existing.data.status !== "storniert");
  return <div className="ct-editor vt">
    <header className="page-intro compact"><div><button type="button" className="mb-2 flex items-center gap-1 text-sm text-slate-400 hover:text-slate-100" onClick={close}><ArrowLeft className="h-4 w-4" /> {template ? "Vorlagen" : "Verträge"}</button><h1>{template ? (template.starterKind ? `Vorlage „${template.name}“ anpassen` : template.id ? "Vorlage bearbeiten" : "Neue Vorlage") : id ? `${existing.data?.number ?? ""} bearbeiten` : "Neuer Vertrag"}</h1><p>{template ? "Klick in der Vorlage auf eine Stelle, um sie zu ändern. Kundendaten und Unterschriften gehören nicht in die Vorlage – die kommen erst im Vertrag dazu." : "Klick im Vertrag auf eine Stelle, um sie genau dort zu ändern. Unter „Noch offen“ siehst du, was noch fehlt."}</p></div><div className="flex flex-wrap gap-2">{!locked && <div className="vd-history" role="group" aria-label="Verlauf"><Button variant="outline" className="vd-undo" disabled={!canUndo} title="Letzte Änderung zurücknehmen (Strg+Z)" onClick={undo}><Undo2 /> Rückgängig</Button><Button variant="outline" className="vd-redo" disabled={!canRedo} title="Wiederholen (Strg+Umschalt+Z)" aria-label="Wiederholen" onClick={redo}><Redo2 /></Button></div>}<Button variant="outline" className="vd-preview-open" onClick={() => setPreviewOpen(true)}><Eye /> Kundenansicht</Button><Button variant="outline" disabled={locked} onClick={() => setAiOpen(true)}><Sparkles /> Mit KI schreiben</Button>{template ? <Button className="flux-button vt-save-template" disabled={saveOwnTemplate.isPending} onClick={submitTemplate}>{saveOwnTemplate.isPending ? "Speichert …" : "Vorlage speichern"}</Button> : <><Button variant="outline" onClick={() => setSaveAsTemplate(true)}><BookMarked /> Als Vorlage</Button><Button variant="outline" disabled={save.isPending || locked} onClick={() => submit(false)}>{save.isPending ? "Speichert …" : "Speichern"}</Button><Button className="flux-button" disabled={save.isPending || locked} onClick={() => submit(true)}><Send /> Speichern & senden</Button></>}</div></header>
    {locked && <p className="cl-archive-hint">Dieser Vertrag ist schon beim Kunden – Änderungen sind nicht mehr möglich. Lege eine Kopie an, wenn du etwas ändern möchtest.</p>}
    <div className="vd-layout">
      <div className="vd-stage"><ContractDocEditor blocks={form.blocks} onBlocks={onBlocks} values={form.values} onValue={setValue} shownValues={providerValues} leadId={form.leadId} onLead={(leadId, picked) => update(picked ? { leadId, values: { ...form.values, ...picked } } : { leadId })} template={Boolean(template)} locked={locked} active={activeId} onActive={setActiveId} onSign={() => setSignOpen(true)} /></div>
      <aside className="vd-rail" aria-label="Vertrag: Titel, offene Punkte und Gliederung">
        <section className="vd-card"><h2>{template ? "Vorlage" : "Vertrag"}</h2>{template && (template.starterKind ? <p className="vd-help">Mitgelieferte Vorlage „{template.name}“. Deine Fassung ersetzt sie unter „Neuer Vertrag“ – zurücksetzen geht jederzeit bei den Vorlagen.</p> : <label className="ct-field"><span>Name der Vorlage</span><Input className="vt-template-name" value={templateName} placeholder="z. B. Leadliefervertrag PV" onChange={(event) => { setTemplateName(event.target.value); setDirty(true); }} /></label>)}<label className="ct-field"><span>{template ? "Titel des Vertrags" : "Titel"}</span><Input value={form.title} disabled={locked} onChange={(event) => update({ title: event.target.value }, "titel")} /></label></section>
        {!template && <section className="vd-card vd-todo"><h2>Noch offen</h2>{todo.length ? <ul>{todo.map((item) => <li key={item.key}><button type="button" onClick={item.run}><i aria-hidden="true" />{item.text}</button></li>)}</ul> : <p className="vd-done"><Check aria-hidden="true" /> Alles ausgefüllt – der Vertrag kann raus.</p>}</section>}
        {template && <section className="vd-card"><h2>Gut zu wissen</h2><p className="vd-help">Angaben wie Liefergebiet oder Preis darfst du leer lassen – sie werden im Vertrag ausgefüllt. Was du hier einträgst, steht in jedem neuen Vertrag schon drin.</p></section>}
        {outline.length > 0 && <section className="vd-card vd-outline"><h2>Gliederung</h2><ol>{outline.map((block) => <li key={block.id}><button type="button" onClick={() => jump(block.id, false)}>{block.text || "Ohne Titel"}</button></li>)}</ol></section>}
        <p className="vd-rail-help">Platzhalter in Texten: {CONTRACT_PLACEHOLDERS.join(" ")} – und die Schlüssel deiner Angaben, z. B. {"{{preis}}"}.</p>
      </aside>
    </div>
    <Dialog open={previewOpen} onOpenChange={(open) => { if (!open) setPreviewOpen(false); }}><DialogContent className="ct-customer-dialog"><DialogHeader><DialogTitle>So sieht der Kunde den Vertrag</DialogTitle><DialogDescription>Genau diese Seite öffnet sich hinter dem Link aus der E-Mail – dort kommen noch die Felder zum Unterschreiben dazu.</DialogDescription></DialogHeader>{previewOpen && <div className="vd-preview"><ContractPreviewFrame html={previewHtml} focusId={null} /></div>}</DialogContent></Dialog>
    <SignDialog open={signOpen} name={form.values.anbieterVertreter ?? ""} onClose={() => setSignOpen(false)} onSigned={(image, name) => { setSignOpen(false); update({ blocks: signProviderBlocks(form.blocks, image, name), values: { ...form.values, anbieterVertreter: form.values.anbieterVertreter || name } }); toast.success("Unterschrieben – wird mit dem Vertrag gespeichert."); }} />
    <AiContractDialog open={aiOpen} current={{ title: form.title, blocks: form.blocks }} onClose={() => setAiOpen(false)} onResult={(result) => { setAiOpen(false); update({ title: result.title, blocks: result.blocks }); toast.success(result.source === "ki" ? "Die KI hat den Vertrag geschrieben – bitte prüfen und Angaben ergänzen." : "Ohne KI-Anbindung: passende Vorlage eingesetzt."); }} />
    <Dialog open={saveAsTemplate} onOpenChange={(open) => { if (!open) setSaveAsTemplate(false); }}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>Als Vorlage speichern</DialogTitle><DialogDescription>Die Bausteine werden als Vorlage gesichert – Kundendaten nicht. Neue Verträge daraus startest du über „Neuer Vertrag“.</DialogDescription></DialogHeader><Input autoFocus value={templateName} placeholder="Name der Vorlage, z. B. Leadliefervertrag PV" onChange={(event) => setTemplateName(event.target.value)} /><div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setSaveAsTemplate(false)}>Abbrechen</Button><Button className="flux-button" disabled={!templateName.trim() || saveTemplate.isPending} onClick={() => saveTemplate.mutate({ name: templateName.trim(), title: form.title, blocks: form.blocks })}>Speichern</Button></div></DialogContent></Dialog>
  </div>;
}


/* ---------------- Detail ---------------- */
function ContractDetailView({ id, onBack, onEdit, onCopy }: { id: number; onBack: () => void; onEdit: (id: number) => void; onCopy: (id: number) => void }) {
  const detail = trpc.leadops.getContract.useQuery({ id }, { retry: false, refetchInterval: 20_000 });
  const utils = trpc.useUtils(); const refresh = () => { void utils.leadops.getContract.invalidate({ id }); void utils.leadops.listContracts.invalidate(); };
  const shelf = useContractShelf(refresh);
  const data = detail.data;
  // v498 (Bild vom 13.12.: „Man sieht die Verträge nicht mehr, wenn die unterschrieben sind“): nur die Nummer – der Server nimmt den Vertrag aus der Datenbank.
  // Bis v497 gingen alle Bausteine samt Unterschrift-Bild in der Adresse mit; mit Unterschrift war die Adresse zu lang, und die Vorschau blieb leer.
  const preview = trpc.leadops.contractPreviewHtml.useQuery({ id, title: data?.title ?? "", blocks: [], values: null }, { enabled: Boolean(data), retry: false });
  const previewStand = data ? `${data.status}|${data.signedAt ? String(data.signedAt) : ""}|${data.blocks.length}` : "";
  useEffect(() => { if (previewStand) void preview.refetch(); }, [previewStand]); // eslint-disable-line react-hooks/exhaustive-deps -- neu zeichnen, sobald unterschrieben oder geändert
  const [sendOpen, setSendOpen] = useState(false); const [customerView, setCustomerView] = useState(false);
  useEffect(() => { const handler = (event: Event) => { if ((event as CustomEvent<{ id: number }>).detail?.id === id) setSendOpen(true); }; window.addEventListener("tanesco:vertrag-senden", handler); return () => window.removeEventListener("tanesco:vertrag-senden", handler); }, [id]);
  // Eingebettete Kundenansicht (Chat-Demo): Unterschrift oder Ablehnung kommen als Nachricht aus dem Rahmen und werden im Demo-Speicher verbucht
  useEffect(() => { const handler = async (event: MessageEvent) => { const data = event.data as { type?: string; token?: string; payload?: unknown; reason?: string } | null; if (!data || typeof data !== "object" || !data.type?.startsWith("tanesco:vertrag-")) return; const call = window.__tanescoDemo?.call; if (!call) return; try { if (data.type === "tanesco:vertrag-unterschrieben") { await call("leadops.signContractDemo", { token: data.token, ...(data.payload as Record<string, unknown>) }); toast.success("Unterschrieben – Nachweis und PDF liegen jetzt am Vertrag."); } else if (data.type === "tanesco:vertrag-abgelehnt") { await call("leadops.declineContractDemo", { token: data.token, reason: data.reason ?? null }); toast("Der Kunde hat abgelehnt."); } setCustomerView(false); refresh(); void utils.leadops.contractPreviewHtml.invalidate(); } catch (error) { toast.error(error instanceof Error ? error.message : "Das hat nicht geklappt."); } }; window.addEventListener("message", handler); return () => window.removeEventListener("message", handler); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const remind = trpc.leadops.remindContract.useMutation({ onSuccess: (result) => { toast.success(result.mail === "simuliert" ? `Erinnerung simuliert – ${result.note ?? "kein Mail-Versand eingerichtet"}.` : "Erinnerung gesendet."); refresh(); }, onError: (error) => toast.error(error.message) });
  const cancel = trpc.leadops.cancelContract.useMutation({ onSuccess: () => { toast.success("Vertrag storniert – der Link funktioniert nicht mehr."); refresh(); }, onError: (error) => toast.error(error.message) });
  const pdfQuery = utils.leadops.contractPdf; const [signOpen, setSignOpen] = useState(false);
  const saveOwn = trpc.leadops.saveContract.useMutation({ onSuccess: () => { toast.success("Unterschrieben."); refresh(); void utils.leadops.contractPreviewHtml.invalidate(); }, onError: (error) => toast.error(error.message) });
  const downloadPdf = async () => { try { const result = await pdfQuery.fetch({ id }); const bytes = Uint8Array.from(atob(result.base64), (char) => char.charCodeAt(0)); downloadBytes(bytes, result.fileName); } catch { if (data) { const bytes = buildContractPdf({ title: data.title, blocks: data.blocks, values: data.values, fieldValues: data.values, signature: data.signedAt ? { name: data.signerName ?? "", image: data.signatureImage, signedAt: data.signedAt, ip: data.signerIp, userAgent: data.signerUserAgent, documentHash: data.documentHash, signedHash: data.signatureHash } : null, events: data.events }); downloadBytes(bytes, `${data.number}.pdf`); } } };
  // v492: gelöscht (oder nie da) – statt endlos „Wird geladen“ ein klarer Satz und der Weg zurück
  if (!data && detail.error) return <div className="cd-page vt vt-detail"><button type="button" className="vt-back" onClick={onBack}><ArrowLeft aria-hidden="true" /> Alle Verträge</button><p className="vt-empty vt-gone">{/nicht gefunden/i.test(detail.error.message) ? "Diesen Vertrag gibt es nicht mehr – er wurde gelöscht. Unter „Archiv“ → „Gelöscht“ kannst du ihn 30 Tage lang zurückholen." : detail.error.message}</p></div>;
  if (!data) return <p className="text-sm text-slate-400">Wird geladen …</p>;
  const link = data.token ? `${window.location.origin}/vertrag/${data.token}` : null;
  const copyLink = async () => { if (!link) return; try { await navigator.clipboard.writeText(link); toast.success("Link kopiert."); } catch { toast.error("Kopieren hat nicht geklappt – Link: " + link); } };
  return <div className="cd-page vt vt-detail">
    <button type="button" className="vt-back" onClick={onBack}><ArrowLeft aria-hidden="true" /> Alle Verträge</button>
    <header className="cd-head vt-detail-head"><div className="cd-title"><h1>{data.title}</h1><p className="vt-detail-meta"><span className={`vt-pill is-${data.status}`}>{CONTRACT_STATUS_LABEL[data.status]}</span>{data.archivedAt && <span className="vt-pill is-archiv">Archiviert</span>}<span className="vt-num">{data.number}</span>{data.values.firma && <span><Building2 aria-hidden="true" />{data.values.firma}</span>}{data.recipientEmail && <span>{data.recipientEmail}</span>}</p></div>
      <div className="cd-actions">{data.status === "entwurf" && <button type="button" className="campaign-act is-primary" onClick={() => setSendOpen(true)}><Send /> Zur Unterschrift senden</button>}{isOpen(data.status) && <button type="button" className="campaign-act is-primary" disabled={remind.isPending} onClick={() => remind.mutate({ id })}><RefreshCw /> {remind.isPending ? "Sendet …" : "Erinnerung senden"}</button>}{(data.status === "abgelehnt" || data.status === "storniert") && <button type="button" className="campaign-act is-primary" onClick={() => setSendOpen(true)}><Send /> Erneut senden</button>}{(data.status === "entwurf" || data.status === "abgelehnt" || data.status === "storniert") && <button type="button" className="campaign-act" onClick={() => onEdit(id)}><Pencil /> Bearbeiten</button>}{link && <button type="button" className="campaign-act" onClick={copyLink}><Link2 /> Link kopieren</button>}{link && <button type="button" className="campaign-act" onClick={() => setCustomerView(true)}><Eye /> Kundenansicht</button>}<button type="button" className="campaign-act" onClick={downloadPdf}><Download /> PDF</button><button type="button" className="campaign-act" onClick={() => onCopy(id)}><Copy /> Kopie</button>{data.archivedAt ? <button type="button" className="campaign-act vt-unarchive" disabled={shelf.busy} onClick={() => { void shelf.setArchived(data, false); }}><ArchiveRestore /> Zurückholen</button> : <button type="button" className="campaign-act vt-archive" disabled={shelf.busy} onClick={async () => { if (await shelf.setArchived(data, true)) onBack(); }}><Archive /> Archivieren</button>}<button type="button" className="campaign-act vt-delete" disabled={shelf.busy} onClick={async () => { if (await shelf.deleteRow(data)) onBack(); }}><Trash2 /> Löschen</button>{isOpen(data.status) && <button type="button" className="campaign-act" disabled={cancel.isPending} onClick={async () => { if (await confirmAction("Vertrag stornieren? Der Kunde kann ihn dann nicht mehr unterschreiben.", { danger: true, confirmLabel: "Stornieren" })) cancel.mutate({ id }); }}><Ban /> Stornieren</button>}</div></header>
    {(data.status === "entwurf" || data.status === "abgelehnt" || data.status === "storniert") && unsignedProviderBlocks(data.blocks).length > 0 && <div className="ct-sign-banner"><PenLine className="h-4 w-4" aria-hidden="true" /><span><strong>Deine Unterschrift fehlt noch.</strong> Unterschreib den Vertrag hier selbst – danach geht er zum Kunden, der online über seinen Link unterschreibt.</span><Button className="flux-button" size="sm" disabled={saveOwn.isPending} onClick={() => setSignOpen(true)}><PenLine /> Jetzt unterschreiben</Button></div>}
    {data.status === "entwurf" && !unsignedProviderBlocks(data.blocks).length && <div className="ct-sign-banner is-ok"><UserCheck className="h-4 w-4" aria-hidden="true" /><span><strong>Von dir unterschrieben.</strong> Jetzt „Zur Unterschrift senden“ – der Kunde unterschreibt online, du siehst es sofort hier.</span></div>}
    {(data.status !== "entwurf" || (data.tracking?.sent.count ?? 0) > 0) && <TrackerSteps tracking={data.tracking} status={data.status} result={{ signedAt: data.signedAt, signerName: data.signerName, declinedAt: data.declinedAt, declineReason: data.declineReason }} />}
    <div className="ct-detail-grid">
      <div className="ct-detail-preview"><iframe title="Vertrag" srcDoc={preview.data?.html ?? ""} sandbox="allow-same-origin" /></div>
      <aside className="ct-detail-side">
        {data.signedAt && <section className="cd-panel ct-proof"><div className="cd-panel-head"><strong><ShieldCheck className="mr-1 inline h-4 w-4" />Elektronisch unterschrieben</strong></div>{data.signatureImage && <div className="ct-sig-img"><img src={data.signatureImage} alt="Unterschrift" /></div>}<dl><dt>Von</dt><dd>{data.signerName}{data.signerEmail ? ` · ${data.signerEmail}` : ""}</dd><dt>Zeitpunkt</dt><dd>{formatContractStamp(data.signedAt)}</dd><dt>IP-Adresse</dt><dd>{data.signerIp ?? "–"}</dd><dt>Gerät</dt><dd className="ct-ua">{data.signerUserAgent ?? "–"}</dd><dt>Prüfsumme Dokument</dt><dd className="ct-hash">{data.documentHash ?? "–"}</dd><dt>Prüfsumme Unterschrift</dt><dd className="ct-hash">{data.signatureHash ?? "–"}</dd></dl></section>}
        <section className="cd-panel"><div className="cd-panel-head"><strong>Kunde</strong>{data.leadId && <span className="text-xs text-slate-500">aus der Pipeline</span>}</div><dl className="ct-dl"><dt>Firma</dt><dd>{data.values.firma || "–"}</dd><dt>Ansprechpartner</dt><dd>{data.recipientName || data.values.name || "–"}</dd><dt>E-Mail</dt><dd>{data.recipientEmail || data.values.email || "–"}</dd><dt>Anschrift</dt><dd>{[data.values.strasse, data.values.plzOrt].filter(Boolean).join(", ") || "–"}</dd></dl>{data.message && <p className="ct-message">Nachricht beim Versand: „{data.message}“</p>}</section>
        <section className="cd-panel vt-history"><div className="cd-panel-head"><strong>Verlauf</strong><span className="text-xs text-slate-500">{data.events.length === 1 ? "1 Eintrag" : `${data.events.length} Einträge`}</span></div><ContractTimeline events={data.events} /></section>
      </aside>
    </div>
    <SignDialog open={signOpen} name={data.values.anbieterVertreter ?? ""} onClose={() => setSignOpen(false)} onSigned={(image, name) => { setSignOpen(false); saveOwn.mutate({ id, title: data.title, blocks: signProviderBlocks(data.blocks, image, name), values: { ...data.ownValues, anbieterVertreter: data.ownValues.anbieterVertreter || name }, recipientEmail: data.recipientEmail, recipientName: data.recipientName, leadId: data.leadId, templateId: data.templateId }); }} />
    <SendContractDialog open={sendOpen} onClose={() => setSendOpen(false)} contract={data} onSent={() => { setSendOpen(false); refresh(); }} />
    <Dialog open={customerView} onOpenChange={(open) => { if (!open) setCustomerView(false); }}><DialogContent className="ct-customer-dialog"><DialogHeader><DialogTitle>So sieht der Kunde den Vertrag</DialogTitle><DialogDescription>Die öffentliche Seite hinter dem Unterschriftslink.{link ? <> <a className="underline" href={link} target="_blank" rel="noreferrer">In neuem Tab öffnen <ExternalLink className="inline h-3 w-3" /></a></> : null}</DialogDescription></DialogHeader><iframe title="Kundenansicht" className="ct-customer-frame" srcDoc={preview.data?.html ?? ""} sandbox="allow-same-origin allow-scripts allow-forms" /></DialogContent></Dialog>
  </div>;
}

function SendContractDialog({ open, onClose, contract, onSent }: { open: boolean; onClose: () => void; contract: ContractDetail; onSent: () => void }) {
  const [email, setEmail] = useState(contract.recipientEmail ?? contract.values.email ?? ""); const [name, setName] = useState(contract.recipientName ?? contract.values.name ?? ""); const [message, setMessage] = useState(contract.message ?? "");
  useEffect(() => { if (open) { setEmail(contract.recipientEmail ?? contract.values.email ?? ""); setName(contract.recipientName ?? contract.values.name ?? ""); setMessage(contract.message ?? ""); } }, [open, contract]);
  const send = trpc.leadops.sendContract.useMutation({ onSuccess: (result) => { toast.success(result.mail === "simuliert" ? `Vertrag bereit – E-Mail-Versand ist nicht eingerichtet (${result.note ?? "simuliert"}). Du kannst den Link kopieren und selbst schicken.` : `Vertrag an ${email} gesendet.`, { duration: 8000 }); onSent(); }, onError: (error) => toast.error(error.message) });
  return <Dialog open={open} onOpenChange={(value) => { if (!value) onClose(); }}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>Zur Unterschrift senden</DialogTitle><DialogDescription>Der Kunde bekommt eine E-Mail mit einem persönlichen Link, prüft den Vertrag und unterschreibt online. Danach erhalten beide Seiten die unterschriebene Fassung als PDF.</DialogDescription></DialogHeader>
    <div className="grid gap-3"><label className="ct-field"><span>E-Mail des Kunden</span><Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@firma.de" /></label><label className="ct-field"><span>Name (für die Anrede)</span><Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Vor- und Nachname" /></label><label className="ct-field"><span>Persönliche Nachricht (optional)</span><textarea className="ct-textarea" rows={4} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="z. B. wie besprochen – bei Fragen einfach anrufen." /></label></div>
    <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Abbrechen</Button><Button className="flux-button" disabled={send.isPending || !email.trim()} onClick={() => send.mutate({ id: contract.id, recipientEmail: email.trim(), recipientName: name.trim() || null, message: message.trim() || null })}><Send /> {send.isPending ? "Sendet …" : "Jetzt senden"}</Button></div>
  </DialogContent></Dialog>;
}

/** Vertrag mit KI: in eigenen Worten beschreiben → die KI schreibt den Vertrag (neu oder als Überarbeitung des bisherigen). */
const AI_EXAMPLES = ["Testphase für Photovoltaik-Leads: 4 Wochen, bis zu 20 Leads, die ersten 10 kostenlos, danach 49 € netto je Lead. Danach nur weiter, wenn beide zustimmen.", "Leadliefervertrag Wärmepumpe für Region Stuttgart, 30 Leads im Monat, 89 € je Lead, monatlich kündbar, Reklamation innerhalb 7 Tagen.", "Vereinbarung zur Vermittlung: wir bekommen 5 % Provision auf jeden Abschluss, Abrechnung monatlich, Laufzeit 12 Monate."];
function AiContractDialog({ open, current, onClose, onResult }: { open: boolean; current: { title: string; blocks: ContractBlock[] } | null; onClose: () => void; onResult: (result: { title: string; blocks: ContractBlock[]; source: "ki" | "vorlage" }) => void }) {
  const [prompt, setPrompt] = useState(""); const [mode, setMode] = useState<"neu" | "ueberarbeiten">("neu");
  const draft = trpc.leadops.draftContractAi.useMutation({ onSuccess: (result) => { onResult(result as { title: string; blocks: ContractBlock[]; source: "ki" | "vorlage" }); setPrompt(""); }, onError: (error) => toast.error(error.message) });
  const hasCurrent = Boolean(current && current.blocks.some((block) => block.type === "text" || block.type === "bullets"));
  const run = async () => { if (prompt.trim().length < 10) { toast.error("Bitte beschreibe kurz, worum es im Vertrag gehen soll."); return; } if (hasCurrent && mode === "neu" && !(await confirmAction("Der bisherige Inhalt wird durch den neuen Vertrag ersetzt. Weiter?", { confirmLabel: "Ja, neu schreiben" }))) return; draft.mutate({ prompt: prompt.trim(), current: hasCurrent && mode === "ueberarbeiten" ? current : null }); };
  return <Dialog open={open} onOpenChange={(value) => { if (!value && !draft.isPending) onClose(); }}><DialogContent className="ct-ai-dialog"><DialogHeader><DialogTitle><Sparkles className="inline h-4 w-4" /> Vertrag mit KI schreiben</DialogTitle><DialogDescription>Schreib in deinen Worten, was vereinbart werden soll – Leistung, Preise, Dauer, Besonderheiten. Die KI macht daraus einen fertigen Vertrag mit Paragrafen. Eckdaten landen als Angaben, die du danach noch ändern kannst.</DialogDescription></DialogHeader>
    {hasCurrent && <div className="dashboard-segments"><button type="button" className={mode === "neu" ? "active" : ""} onClick={() => setMode("neu")}>Neu schreiben</button><button type="button" className={mode === "ueberarbeiten" ? "active" : ""} onClick={() => setMode("ueberarbeiten")}>Bisherigen Vertrag überarbeiten</button></div>}
    <textarea className="ct-textarea ct-ai-prompt" rows={7} autoFocus value={prompt} disabled={draft.isPending} placeholder={mode === "ueberarbeiten" ? "z. B. Füge eine Mindestlaufzeit von 3 Monaten hinzu und mach die Reklamationsfrist 10 Tage." : "z. B. Testphase über 4 Wochen für PV-Leads, die ersten 10 kostenlos …"} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void run(); }} />
    {!prompt && mode === "neu" && <div className="ct-ai-examples"><span>Beispiele:</span>{AI_EXAMPLES.map((example) => <button key={example} type="button" onClick={() => setPrompt(example)}>{example}</button>)}</div>}
    <p className="text-xs text-slate-500">Kein Rechtsrat – lies den Vertrag vor dem Senden durch und lass wichtige Verträge im Zweifel prüfen.</p>
    <div className="flex justify-end gap-2"><Button variant="outline" disabled={draft.isPending} onClick={onClose}>Abbrechen</Button><Button className="flux-button" disabled={draft.isPending || prompt.trim().length < 10} onClick={() => void run()}><Sparkles /> {draft.isPending ? "KI schreibt …" : mode === "ueberarbeiten" ? "Überarbeiten" : "Vertrag schreiben"}</Button></div>
  </DialogContent></Dialog>;
}

/* ---------------- Eigene Unterschrift (Anbieter) ---------------- */
const MY_SIGNATURE_KEY = "tanesco-vertrag-meine-unterschrift";
const readMySignature = (): { image: string; name: string } | null => { try { const raw = window.localStorage.getItem(MY_SIGNATURE_KEY); const parsed = raw ? JSON.parse(raw) : null; return parsed && typeof parsed.image === "string" && parsed.image.startsWith("data:image/png") ? parsed : null; } catch { return null; } };
/** Setzt die eigene Unterschrift in alle Felder „Unterschrift Anbieter“ (mit Name und Zeitpunkt). */
function signProviderBlocks(blocks: ContractBlock[], image: string, name: string): ContractBlock[] {
  const signedAt = new Date().toISOString(); let found = false;
  const next = blocks.map((block) => { if (block.type === "signature" && block.party === "anbieter") { found = true; return { ...block, image, signedName: name, signedAt }; } return block; });
  if (found) return next;
  // Kein Anbieter-Feld vorhanden → vor der Kundenunterschrift einfügen
  const field: ContractBlock = { ...(newContractBlock("signature") as Extract<ContractBlock, { type: "signature" }>), party: "anbieter", label: "Unterschrift Anbieter", image, signedName: name, signedAt };
  const at = next.findIndex((block) => block.type === "signature"); const copy = [...next]; copy.splice(at < 0 ? copy.length : at, 0, field); return copy;
}
function SignDialog({ open, name, onClose, onSigned }: { open: boolean; name: string; onClose: () => void; onSigned: (image: string, name: string) => void }) {
  const [mode, setMode] = useState<"zeichnen" | "tippen" | "gespeichert">("zeichnen"); const [signer, setSigner] = useState(name); const [typed, setTyped] = useState(name); const [dirty, setDirty] = useState(false); const [remember, setRemember] = useState(true);
  const canvasRef = useRef<HTMLCanvasElement | null>(null); const saved = open ? readMySignature() : null;
  useEffect(() => { if (open) { setSigner(name || saved?.name || ""); setTyped(name || saved?.name || ""); setDirty(false); setMode(saved ? "gespeichert" : "zeichnen"); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const setupCanvas = (canvas: HTMLCanvasElement | null) => {
    canvasRef.current = canvas; if (!canvas || canvas.dataset.ready) return; canvas.dataset.ready = "1";
    const ratio = window.devicePixelRatio || 1; const rect = canvas.getBoundingClientRect(); canvas.width = Math.max(1, rect.width * ratio); canvas.height = Math.max(1, rect.height * ratio);
    const ctx = canvas.getContext("2d"); if (!ctx) return; ctx.scale(ratio, ratio); ctx.lineWidth = 2.4; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#101828";
    let drawing = false; let last: { x: number; y: number } | null = null; const pos = (event: PointerEvent) => { const box = canvas.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; };
    canvas.addEventListener("pointerdown", (event) => { drawing = true; last = pos(event); canvas.setPointerCapture(event.pointerId); ctx.beginPath(); ctx.arc(last.x, last.y, 1.1, 0, Math.PI * 2); ctx.fillStyle = "#101828"; ctx.fill(); setDirty(true); });
    canvas.addEventListener("pointermove", (event) => { if (!drawing || !last) return; const point = pos(event); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(point.x, point.y); ctx.stroke(); last = point; });
    const stop = () => { drawing = false; last = null; }; canvas.addEventListener("pointerup", stop); canvas.addEventListener("pointerleave", stop); canvas.addEventListener("pointercancel", stop);
  };
  const clear = () => { const canvas = canvasRef.current; if (!canvas) return; canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height); setDirty(false); };
  const typedImage = (text: string) => { const canvas = document.createElement("canvas"); canvas.width = 900; canvas.height = 220; const ctx = canvas.getContext("2d"); if (!ctx) return ""; ctx.fillStyle = "#101828"; ctx.font = "italic 96px 'Brush Script MT','Segoe Script','Snell Roundhand',cursive"; ctx.textBaseline = "middle"; ctx.fillText(text, 24, 115, 852); return canvas.toDataURL("image/png"); };
  const confirm = () => {
    const who = signer.trim(); if (who.length < 3) { toast.error("Bitte deinen vollständigen Namen eintragen."); return; }
    let image = ""; if (mode === "gespeichert" && saved) image = saved.image; else if (mode === "tippen") { if (!typed.trim()) { toast.error("Bitte die Unterschrift eintippen."); return; } image = typedImage(typed.trim()); } else { if (!dirty || !canvasRef.current) { toast.error("Bitte im Feld unterschreiben."); return; } image = canvasRef.current.toDataURL("image/png"); }
    if (remember && mode !== "gespeichert") { try { window.localStorage.setItem(MY_SIGNATURE_KEY, JSON.stringify({ image, name: who })); } catch { /* egal */ } }
    onSigned(image, who);
  };
  return <Dialog open={open} onOpenChange={(value) => { if (!value) onClose(); }}><DialogContent className="ct-sign-dialog"><DialogHeader><DialogTitle>Vertrag unterschreiben</DialogTitle><DialogDescription>Deine Unterschrift als Anbieter. Sie steht im Vertrag und im PDF – mit deinem Namen und dem Zeitpunkt.</DialogDescription></DialogHeader>
    <label className="ct-field"><span>Dein vollständiger Name</span><Input value={signer} placeholder="Vor- und Nachname" onChange={(event) => setSigner(event.target.value)} /></label>
    <div className="dashboard-segments">{saved && <button type="button" className={mode === "gespeichert" ? "active" : ""} onClick={() => setMode("gespeichert")}>Gespeicherte</button>}<button type="button" className={mode === "zeichnen" ? "active" : ""} onClick={() => setMode("zeichnen")}>Zeichnen</button><button type="button" className={mode === "tippen" ? "active" : ""} onClick={() => setMode("tippen")}>Tippen</button></div>
    {mode === "zeichnen" && <div className="ct-pad"><canvas ref={setupCanvas} aria-label="Unterschriftsfeld" /><button type="button" onClick={clear}>Löschen</button>{!dirty && <span className="ct-pad-hint">Hier mit Maus oder Finger unterschreiben</span>}</div>}
    {mode === "tippen" && <div className="ct-typed"><Input value={typed} placeholder="Namen als Unterschrift tippen" onChange={(event) => setTyped(event.target.value)} /><div className="ct-typed-preview">{typed || " "}</div></div>}
    {mode === "gespeichert" && saved && <div className="ct-pad is-saved"><img src={saved.image} alt="Gespeicherte Unterschrift" /></div>}
    {mode !== "gespeichert" && <label className="lead-action-check text-xs"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /> Unterschrift in diesem Browser merken – beim nächsten Vertrag mit einem Klick einsetzen</label>}
    <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Abbrechen</Button><Button className="flux-button" onClick={confirm}><PenLine /> Unterschreiben</Button></div>
  </DialogContent></Dialog>;
}

/* ---------------- Kunde aus den Kontakten wählen ---------------- */

/* ---------------- Vorschau: bleibt beim Tippen an der richtigen Stelle ---------------- */
function ContractPreviewFrame({ html, focusId }: { html: string; focusId: string | null }) {
  const ref = useRef<HTMLIFrameElement>(null); const scrollRef = useRef(0); const focusRef = useRef<string | null>(focusId); const lastFocus = useRef<string | null>(null);
  const [shown, setShown] = useState(html);
  useEffect(() => { const timer = window.setTimeout(() => setShown(html), 180); return () => window.clearTimeout(timer); }, [html]); // nicht bei jedem Tastendruck neu laden
  focusRef.current = focusId;
  const place = (smooth: boolean) => {
    const doc = ref.current?.contentDocument; const win = ref.current?.contentWindow; if (!doc || !win) return;
    const id = focusRef.current; const target = id ? doc.querySelector<HTMLElement>(`[data-b="${CSS.escape(id)}"]`) : null;
    doc.querySelectorAll(".is-focus").forEach((el) => el.classList.remove("is-focus"));
    if (target) { target.classList.add("is-focus"); const top = target.getBoundingClientRect().top + win.scrollY - win.innerHeight / 2 + target.offsetHeight / 2; win.scrollTo({ top: Math.max(0, top), behavior: smooth ? "smooth" : "auto" }); }
    else win.scrollTo({ top: scrollRef.current });
  };
  useEffect(() => { if (focusId !== lastFocus.current) { lastFocus.current = focusId; place(true); } }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps
  const onLoad = () => { const win = ref.current?.contentWindow; if (!win) return; win.addEventListener("scroll", () => { scrollRef.current = win.scrollY; }, { passive: true }); place(false); };
  return <iframe ref={ref} title="Vorschau des Vertrags" srcDoc={shown} sandbox="allow-same-origin" onLoad={onLoad} />;
}

