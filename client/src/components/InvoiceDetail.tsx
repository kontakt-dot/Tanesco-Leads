import { Button } from "@/components/ui/button";
import { confirmAction, promptAction } from "@/lib/confirm";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { AlertTriangle, ArrowLeft, Ban, BellRing, CheckCircle2, CircleDollarSign, Download, ExternalLink, FileCheck2, FilePlus2, Link2, Loader2, Mail, Plus, RefreshCw, Send, Trash2, Undo2, Upload, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { berlinMidnight, berlinParts, DUNNING_LABEL, effectiveTaxRate, euro, fillInvoiceText, formatDate, invoiceTotals, KIND_LABEL, lineNetOf, MAX_DUNNING, periodEndOf, periodLabel, TAX_MODE_LABEL, taxNote, type InvoiceProfile, type ItemKind, type TaxMode } from "../../../shared/invoices";
import { StatusPill } from "./InvoicesWorkspace";
import { INVOICE_BRAND } from "../../../shared/invoice-pdf";

/**
 * Eine Rechnung (Version 393): links der Beleg, wie er gedruckt wird (im Entwurf: das Formular), rechts Betrag, Zahlungen, lexoffice und Verlauf.
 * Aktionen oben je nach Stand: Entwurf → Bearbeiten, Festschreiben, Löschen; offen → Zahlung erfassen, Mahnen, Senden, Stornieren, lexoffice.
 */
type Detail = inferRouterOutputs<AppRouter>["leadops"]["invoiceDetail"];
type DraftItem = { key: string; kind: ItemKind; title: string; description: string; quantity: string; unitName: string; unitPrice: string };
type Draft = { membershipId: number | null; recipientName: string; recipientCompany: string; recipientStreet: string; recipientPostalCode: string; recipientCity: string; recipientCountry: string; recipientEmail: string; recipientVatId: string; periodStart: string; periodEnd: string; taxRate: string; taxMode: TaxMode; paymentTermsDays: string; intro: string; remark: string; items: DraftItem[] };
const COUNTRIES = ["DE", "AT", "CH", "NL", "BE", "LU", "FR", "IT", "ES", "PL", "DK", "CZ", "SE", "US", "GB", "TR"];
const METHODS = ["Überweisung", "Lastschrift", "PayPal", "Karte", "Bar", "Verrechnung", "Sonstiges"];
let keySeq = 0; const newKey = () => `p${(keySeq += 1)}`;
/** „1.234,56“, „1234.56“ oder „39“ → Zahl */
export const parseDecimal = (value: string) => { const text = value.trim().replace(/\s/g, ""); if (!text) return NaN; const normalized = text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text; return Number(normalized); };
const decimalText = (value: number, digits = 2) => Number.isFinite(value) ? value.toLocaleString("de-DE", { minimumFractionDigits: digits === 0 ? 0 : 2, maximumFractionDigits: digits }) : "";
const dateInput = (value: Date | string | null | undefined) => { if (!value) return ""; const { year, month, day } = berlinParts(new Date(value)); return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`; };
const dateStart = (value: string) => { const [y, m, d] = value.split("-").map(Number); return y && m && d ? berlinMidnight(y, m, d) : null; };
const dateEnd = (value: string) => { const [y, m, d] = value.split("-").map(Number); return y && m && d ? new Date(berlinMidnight(y, m, d + 1).getTime() - 1) : null; }; // letzter Augenblick des Tages (deutsche Zeit)
const emptyItem = (kind: ItemKind = "leistung"): DraftItem => ({ key: newKey(), kind, title: "", description: "", quantity: kind === "text" ? "" : "1", unitName: kind === "text" ? "" : "Stück", unitPrice: kind === "text" ? "" : "0,00" });
const downloadPdf = (base64: string, fileName: string) => { const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)); const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })); const link = document.createElement("a"); link.href = url; link.download = fileName; document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1500); };

function draftFrom(detail: Detail | undefined, defaults: { vatRate: number; profile?: InvoiceProfile }): Draft {
  if (!detail) return { membershipId: null, recipientName: "", recipientCompany: "", recipientStreet: "", recipientPostalCode: "", recipientCity: "", recipientCountry: "DE", recipientEmail: "", recipientVatId: "", periodStart: "", periodEnd: "", taxRate: String(defaults.vatRate).replace(".", ","), taxMode: defaults.profile?.smallBusiness ? "kleinunternehmer" : "standard", paymentTermsDays: String(defaults.profile?.paymentTermsDays ?? 14), intro: defaults.profile?.intro ?? "", remark: "", items: [emptyItem()] };
  const invoice = detail.invoice;
  return { membershipId: invoice.membershipId ?? null, recipientName: invoice.recipientName, recipientCompany: invoice.recipientCompany ?? "", recipientStreet: invoice.recipientStreet ?? "", recipientPostalCode: invoice.recipientPostalCode ?? "", recipientCity: invoice.recipientCity ?? "", recipientCountry: invoice.recipientCountry ?? "DE", recipientEmail: invoice.recipientEmail ?? "", recipientVatId: invoice.recipientVatId ?? "", periodStart: dateInput(invoice.periodStart), periodEnd: dateInput(invoice.periodEnd ? periodEndOf(invoice.periodEnd) : null), taxRate: String(invoice.taxRate).replace(".", ","), taxMode: invoice.taxMode, paymentTermsDays: String(invoice.paymentTermsDays), intro: invoice.intro ?? "", remark: invoice.remark ?? "", items: detail.items.length ? detail.items.map((item) => ({ key: newKey(), kind: item.kind ?? "leistung", title: item.title, description: item.description ?? "", quantity: item.kind === "text" ? "" : decimalText(item.quantity, 3), unitName: item.unitName ?? "", unitPrice: item.kind === "text" ? "" : decimalText(item.unitPrice) })) : [emptyItem()] };
}
const draftItems = (draft: Draft) => draft.items.filter((item) => item.title.trim()).map((item) => ({ kind: item.kind, title: item.title.trim(), description: item.description.trim() || null, quantity: item.kind === "text" ? 0 : parseDecimal(item.quantity), unitName: item.unitName.trim() || null, unitPrice: item.kind === "text" ? 0 : parseDecimal(item.unitPrice) }));

export default function InvoiceDetail({ id, onBack, onOpen, onSettings }: { id: number | null; onBack: () => void; onOpen: (id: number) => void; onSettings: () => void }) {
  const utils = trpc.useUtils();
  const detail = trpc.leadops.invoiceDetail.useQuery({ id: id ?? 0 }, { enabled: Boolean(id), retry: false });
  const settings = trpc.leadops.invoiceSettings.useQuery(undefined, { retry: false });
  const [editing, setEditing] = useState(!id);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(undefined, { vatRate: 19 }));
  useEffect(() => { if (!id && settings.data) setDraft((current) => current.recipientName || current.items.some((item) => item.title) ? current : draftFrom(undefined, { vatRate: settings.data.vatRate, profile: settings.data.profile })); }, [id, settings.data]);
  useEffect(() => { if (detail.data) { setDraft(draftFrom(detail.data, { vatRate: settings.data?.vatRate ?? 19 })); setEditing((current) => current && detail.data.invoice.draft); } }, [detail.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = async () => { await Promise.all([utils.leadops.invoiceDetail.invalidate(), utils.leadops.invoiceOverview.invalidate()]); };
  const onError = (error: { message: string }) => toast.error(error.message);
  const save = trpc.leadops.saveInvoiceDraft.useMutation({ onError });
  const finalize = trpc.leadops.finalizeInvoice.useMutation({ onError });
  const remove = trpc.leadops.deleteInvoiceDraft.useMutation({ onError });
  const pay = trpc.leadops.recordInvoicePayment.useMutation({ onError });
  const unpay = trpc.leadops.deleteInvoicePayment.useMutation({ onError });
  const cancel = trpc.leadops.cancelInvoice.useMutation({ onError });
  const send = trpc.leadops.sendInvoiceEmail.useMutation({ onError });
  const remind = trpc.leadops.remindInvoice.useMutation({ onError });
  const push = trpc.leadops.pushInvoiceToLexoffice.useMutation({ onError });
  const sync = trpc.leadops.syncLexoffice.useMutation({ onError });
  const [paymentForm, setPaymentForm] = useState({ amount: "", paidAt: dateInput(new Date()), method: "Überweisung", note: "" });
  useEffect(() => { if (detail.data) setPaymentForm((current) => ({ ...current, amount: decimalText(detail.data.invoice.open) })); }, [detail.data?.invoice.open]); // eslint-disable-line react-hooks/exhaustive-deps

  const busy = save.isPending || finalize.isPending || remove.isPending || cancel.isPending || send.isPending || remind.isPending || push.isPending || sync.isPending;
  const payload = () => { const items = draftItems(draft); const taxRate = parseDecimal(draft.taxRate); const terms = Number(draft.paymentTermsDays); if (!draft.recipientName.trim()) throw new Error("Bitte einen Empfänger angeben (Name oder Ansprechpartner)."); if (!items.length) throw new Error("Bitte mindestens eine Position mit Bezeichnung eintragen."); const bad = items.find((item) => item.kind !== "text" && (!Number.isFinite(item.quantity) || !Number.isFinite(item.unitPrice))); if (bad) throw new Error(`Bitte Menge und Preis bei „${bad.title}“ prüfen.`); if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) throw new Error("Bitte den Steuersatz prüfen."); if (!Number.isInteger(terms) || terms < 0 || terms > 365) throw new Error("Das Zahlungsziel liegt zwischen 0 und 365 Tagen."); return { id: id ?? undefined, membershipId: draft.membershipId, recipientName: draft.recipientName.trim(), recipientCompany: draft.recipientCompany.trim() || null, recipientStreet: draft.recipientStreet.trim() || null, recipientPostalCode: draft.recipientPostalCode.trim() || null, recipientCity: draft.recipientCity.trim() || null, recipientCountry: draft.recipientCountry || "DE", recipientEmail: draft.recipientEmail.trim() || null, recipientVatId: draft.recipientVatId.trim() || null, periodStart: draft.periodStart ? dateStart(draft.periodStart) : null, periodEnd: draft.periodEnd ? dateEnd(draft.periodEnd) : draft.periodStart ? dateEnd(draft.periodStart) : null, taxRate, taxMode: draft.taxMode, paymentTermsDays: terms, intro: draft.intro.trim() || null, remark: draft.remark.trim() || null, items }; };
  const saveDraft = async (thenFinalize = false) => {
    let input; try { input = payload(); } catch (error) { toast.error((error as Error).message); return; }
    const result = await save.mutateAsync(input).catch(() => null); if (!result) return;
    if (thenFinalize) { if (!(await confirmAction("Rechnung festschreiben? Sie bekommt ihre fortlaufende Nummer und lässt sich danach nicht mehr ändern – nur noch stornieren.", { confirmLabel: "Festschreiben" }))) { await refresh(); if (!id) onOpen(result.id); return; } const done = await finalize.mutateAsync({ id: result.id }).catch(() => null); if (done) { toast.success(`Festgeschrieben als ${done.invoiceNumber}.`); if (done.lexoffice) toast[done.lexoffice.ok ? "success" : "error"](done.lexoffice.ok ? "Auch an lexoffice übertragen." : `lexoffice: ${done.lexoffice.message}`); } }
    else toast.success("Entwurf gespeichert.");
    await refresh(); setEditing(false); if (!id) onOpen(result.id);
  };

  if (id && detail.isLoading) return <div className="fx-scope em iv"><p className="em-loading"><Loader2 className="inline h-4 w-4 animate-spin" /> Rechnung wird geladen …</p></div>;
  if (id && (detail.error || !detail.data)) return <div className="fx-scope em iv"><button type="button" className="iv-back" onClick={onBack}><ArrowLeft aria-hidden="true" />Alle Rechnungen</button><p className="em-loading is-bad">{detail.error?.message ?? "Rechnung nicht gefunden."}</p></div>;
  const data = detail.data; const invoice = data?.invoice;
  const isDraft = !invoice || invoice.draft; const isInvoice = !invoice || invoice.kind === "rechnung";
  const open = invoice ? invoice.open : 0; const live = invoice && !invoice.draft && invoice.kind === "rechnung" && ["offen", "teilbezahlt", "überfällig"].includes(invoice.status);
  const lexoffice = data?.lexoffice ?? settings.data?.lexoffice;

  const doFinalize = async () => { if (!invoice) return; if (!(await confirmAction("Rechnung festschreiben? Sie bekommt ihre fortlaufende Nummer und lässt sich danach nicht mehr ändern – nur noch stornieren.", { confirmLabel: "Festschreiben" }))) return; const done = await finalize.mutateAsync({ id: invoice.id }).catch(() => null); if (!done) return; toast.success(`Festgeschrieben als ${done.invoiceNumber}.`); if (done.lexoffice) toast[done.lexoffice.ok ? "success" : "error"](done.lexoffice.ok ? "Auch an lexoffice übertragen." : `lexoffice: ${done.lexoffice.message}`); await refresh(); };
  const doDelete = async () => { if (!invoice || !(await confirmAction("Entwurf löschen? Die Leads darin lassen sich danach neu abrechnen.", { confirmLabel: "Ja, löschen", danger: true }))) return; if (await remove.mutateAsync({ id: invoice.id }).catch(() => null)) { toast.success("Entwurf gelöscht."); await utils.leadops.invoiceOverview.invalidate(); onBack(); } };
  const doPdf = async () => { if (!invoice) return; try { const file = await utils.leadops.invoicePdf.fetch({ id: invoice.id }); downloadPdf(file.base64, file.fileName); } catch (error) { toast.error((error as Error).message); } };
  const doLexPdf = async () => { if (!invoice) return; try { const file = await utils.leadops.lexofficePdf.fetch({ id: invoice.id }); downloadPdf(file.base64, file.fileName); } catch (error) { toast.error((error as Error).message); } };
  const doSend = async () => { if (!invoice) return; const to = await promptAction(`${invoice.kind === "storno" ? "Stornorechnung" : "Rechnung"} ${invoice.invoiceNumber} als PDF senden an:`, invoice.recipientEmail ?? "", "E-Mail-Adresse"); if (to === null) return; const result = await send.mutateAsync({ id: invoice.id, to: to.trim() }).catch(() => null); if (!result) return; toast[result.ok ? "success" : "error"](result.ok ? (result.status === "simuliert" ? "Versand simuliert – es ist noch kein E-Mail-Versand eingerichtet." : `Gesendet an ${to.trim()}.`) : `Nicht gesendet: ${result.note ?? "Fehler beim Versand"}`); await refresh(); };
  const doRemind = async () => { if (!invoice) return; const level = Math.min(MAX_DUNNING, invoice.dunningLevel + 1); if (!(await confirmAction(`${DUNNING_LABEL[level]} zu ${invoice.invoiceNumber} über ${euro(open)} an ${invoice.recipientEmail || "den Kunden"} senden?`, { confirmLabel: `${DUNNING_LABEL[level]} senden` }))) return; const result = await remind.mutateAsync({ id: invoice.id }).catch(() => null); if (!result) return; toast[result.ok ? "success" : "error"](result.ok ? `${DUNNING_LABEL[result.level]} gesendet.` : `Nicht gesendet: ${result.note ?? "Fehler beim Versand"}`); await refresh(); };
  const doCancel = async () => { if (!invoice) return; const reason = await promptAction(`Rechnung ${invoice.invoiceNumber} stornieren? Es entsteht eine Stornorechnung mit eigener Nummer, die Leads lassen sich danach neu abrechnen. Grund (steht auf der Stornorechnung, freiwillig):`, "", "z. B. falscher Betrag"); if (reason === null) return; const result = await cancel.mutateAsync({ id: invoice.id, reason: reason.trim() || null }).catch(() => null); if (!result) return; toast.success(result.stornoNumber ? `Storniert – Stornorechnung ${result.stornoNumber} angelegt.` : "Storniert."); if (result.lexoffice) toast[result.lexoffice.ok ? "success" : "error"](result.lexoffice.ok ? "Stornorechnung auch an lexoffice übertragen." : `lexoffice: ${result.lexoffice.message}`); await refresh(); };
  const doPush = async () => { if (!invoice) return; const result = await push.mutateAsync({ id: invoice.id }).catch(() => null); if (!result) { await refresh(); return; } toast.success(`An lexoffice übertragen${result.lexofficeNumber ? ` – Beleg ${result.lexofficeNumber}` : ""}.`); await refresh(); };
  const doSync = async () => { if (!invoice) return; const result = await sync.mutateAsync({ id: invoice.id }).catch(() => null); if (!result) return; toast.success(result.paid ? "In lexoffice bezahlt – Zahlung eingetragen." : result.cancelled ? "In lexoffice storniert – hier ebenso." : "Abgeglichen – in lexoffice noch offen."); await refresh(); };
  const doPay = async () => { if (!invoice) return; const amount = parseDecimal(paymentForm.amount); if (!(amount > 0)) { toast.error("Bitte einen Betrag eingeben."); return; } const paidAt = dateStart(paymentForm.paidAt) ?? new Date(); const result = await pay.mutateAsync({ invoiceId: invoice.id, amount, paidAt: new Date(paidAt.getTime() + 12 * 3_600_000), method: paymentForm.method, note: paymentForm.note.trim() || null }).catch(() => null); if (!result) return; toast.success(result.complete ? "Vollständig bezahlt." : `Zahlung erfasst – offen noch ${euro(Math.max(0, (invoice.amount ?? 0) - result.paid))}.`); setPaymentForm((current) => ({ ...current, note: "" })); await refresh(); };
  const doUnpay = async (paymentId: number, amount: number) => { if (!(await confirmAction(`Zahlung über ${euro(amount)} entfernen?`, { confirmLabel: "Ja, entfernen", danger: true }))) return; if (await unpay.mutateAsync({ paymentId }).catch(() => null)) { toast.success("Zahlung entfernt."); await refresh(); } };

  const related = data?.related ?? []; const relatedOriginal = related.find((item) => item.id === invoice?.relatedInvoiceId); const relatedStorno = related.find((item) => item.kind === "storno" && item.id !== invoice?.id);
  const title = !invoice ? "Neue Rechnung" : invoice.draft ? `${KIND_LABEL[invoice.kind]} (Entwurf)` : `${KIND_LABEL[invoice.kind]} ${invoice.invoiceNumber}`;
  const customer = invoice ? invoice.recipientCompany || invoice.recipientName : draft.recipientCompany || draft.recipientName || "Empfänger wählen";

  return <div className="fx-scope em iv iv-detail">
    <button type="button" className="iv-back" onClick={onBack}><ArrowLeft aria-hidden="true" />Alle Rechnungen</button>
    <header className="page-intro compact em-hero iv-hero iv-doc-hero">
      <div><span className="eyebrow">ABRECHNUNG · {invoice ? KIND_LABEL[invoice.kind].toUpperCase() : "NEU"}</span><h1>{title}</h1><p>{customer}{invoice?.invoiceDate ? ` · ${formatDate(invoice.invoiceDate)}` : ""}{invoice?.periodStart ? ` · Leistungszeitraum ${periodLabel(invoice.periodStart, invoice.periodEnd)}` : ""}</p></div>
      <div className="em-hero-side iv-actions">
        {invoice && <span className="iv-hero-status"><StatusPill status={invoice.status} kind={invoice.kind} /></span>}
        {isDraft && !editing && <Button variant="outline" onClick={() => setEditing(true)} disabled={busy}><FilePlus2 /> Bearbeiten</Button>}
        {isDraft && editing && <Button variant="outline" onClick={() => void saveDraft(false)} disabled={busy}>{save.isPending ? <Loader2 className="animate-spin" /> : null} Entwurf speichern</Button>}
        {invoice && <Button variant="outline" onClick={() => void doPdf()} disabled={busy}><Download /> PDF</Button>}
        {invoice && !invoice.draft && invoice.status !== "storniert" && <Button variant="outline" onClick={() => void doSend()} disabled={busy}><Mail /> Per E-Mail senden</Button>}
        {live && <Button variant="outline" onClick={() => void doRemind()} disabled={busy || invoice!.dunningLevel >= MAX_DUNNING}><BellRing /> {invoice!.dunningLevel >= MAX_DUNNING ? "Letzte Mahnstufe erreicht" : DUNNING_LABEL[invoice!.dunningLevel + 1]}</Button>}
        {invoice && !invoice.draft && isInvoice && invoice.status !== "storniert" && <Button variant="outline" onClick={() => void doCancel()} disabled={busy}><Ban /> Stornieren</Button>}
        {isDraft && invoice && !editing && <Button variant="outline" onClick={() => void doDelete()} disabled={busy}><Trash2 /> Löschen</Button>}
        {isDraft && <Button className="flux-button" onClick={() => editing ? void saveDraft(true) : void doFinalize()} disabled={busy}><FileCheck2 /> {editing ? "Speichern und festschreiben" : "Festschreiben"}</Button>}
      </div>
    </header>

    {invoice?.status === "storniert" && <div className="iv-banner is-muted" role="status"><Ban aria-hidden="true" /><span>Diese Rechnung ist storniert{relatedStorno ? ` – mit der Stornorechnung ${relatedStorno.invoiceNumber}` : ""}.</span>{relatedStorno && <button type="button" onClick={() => onOpen(relatedStorno.id)}>Stornorechnung öffnen</button>}</div>}
    {invoice?.kind === "storno" && relatedOriginal && <div className="iv-banner is-muted" role="status"><Undo2 aria-hidden="true" /><span>Stornorechnung zu {relatedOriginal.invoiceNumber}.</span><button type="button" onClick={() => onOpen(relatedOriginal.id)}>Rechnung öffnen</button></div>}
    {isDraft && (settings.data?.missing.length ?? 0) > 0 && <div className="iv-banner" role="status"><AlertTriangle aria-hidden="true" /><span><b>Zum Festschreiben fehlt noch:</b> {settings.data!.missing.join(", ")} (deine Angaben als Rechnungssteller).</span><button type="button" onClick={onSettings}>Jetzt ergänzen</button></div>}

    <div className="iv-layout">
      <div className="iv-main">{editing && isDraft ? <InvoiceEditor draft={draft} setDraft={setDraft} /> : data ? <InvoicePaper data={data} /> : null}</div>
      <aside className="iv-side" aria-label="Zusammenfassung">
        <SummaryCard draft={editing && isDraft ? draft : null} data={data} />
        {invoice && !invoice.draft && invoice.kind === "rechnung" && invoice.status !== "storniert" && <section className="surface-panel iv-card" aria-label="Zahlungen">
          <h3><CircleDollarSign aria-hidden="true" />Zahlungen</h3>
          {data!.payments.length ? <ul className="iv-payments">{data!.payments.map((payment) => <li key={payment.id}><span><b>{euro(payment.amount)}</b><small>{formatDate(payment.paidAt)} · {payment.method}{payment.note ? ` · ${payment.note}` : ""}</small></span>{payment.source === "manuell" && <button type="button" aria-label="Zahlung entfernen" title="Zahlung entfernen" onClick={() => void doUnpay(payment.id, payment.amount)}><X aria-hidden="true" /></button>}</li>)}</ul> : <p className="iv-muted">Noch keine Zahlung eingegangen.</p>}
          {open > 0 && <div className="iv-payform"><label>Betrag<input className="fx-field" inputMode="decimal" value={paymentForm.amount} onChange={(event) => setPaymentForm({ ...paymentForm, amount: event.target.value })} /></label><label>Eingang am<input className="fx-field" type="date" value={paymentForm.paidAt} onChange={(event) => setPaymentForm({ ...paymentForm, paidAt: event.target.value })} /></label><label>Zahlungsweg<select className="fx-select" value={paymentForm.method} onChange={(event) => setPaymentForm({ ...paymentForm, method: event.target.value })}>{METHODS.map((method) => <option key={method}>{method}</option>)}</select></label><label>Notiz<input className="fx-field" value={paymentForm.note} onChange={(event) => setPaymentForm({ ...paymentForm, note: event.target.value })} placeholder="z. B. Verwendungszweck" /></label><Button className="flux-button" onClick={() => void doPay()} disabled={pay.isPending}><CheckCircle2 /> Zahlung erfassen</Button></div>}
        </section>}
        {invoice && !invoice.draft && <section className="surface-panel iv-card" aria-label="lexoffice">
          <h3><Link2 aria-hidden="true" />lexoffice</h3>
          {invoice.lexofficeId ? <><p className="iv-lex-state is-on"><CheckCircle2 aria-hidden="true" />Übertragen{invoice.lexofficeNumber ? ` – Beleg ${invoice.lexofficeNumber}` : ""}{invoice.lexofficeStatus ? ` · ${invoice.lexofficeStatus === "draft" ? "Entwurf" : invoice.lexofficeStatus === "open" ? "offen" : invoice.lexofficeStatus === "paid" || invoice.lexofficeStatus === "paidoff" ? "bezahlt" : invoice.lexofficeStatus === "voided" ? "storniert" : invoice.lexofficeStatus}` : ""}</p>
            {invoice.lexofficeSyncedAt && <p className="iv-muted">Zuletzt abgeglichen {formatDate(invoice.lexofficeSyncedAt)}</p>}
            <div className="iv-card-actions">{invoice.lexofficeUrl && <a className="fx-tool" href={invoice.lexofficeUrl} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" />In lexoffice öffnen</a>}<button type="button" className="fx-tool" onClick={() => void doSync()} disabled={busy}><RefreshCw aria-hidden="true" />Abgleichen</button><button type="button" className="fx-tool" onClick={() => void doLexPdf()} disabled={busy}><Download aria-hidden="true" />PDF aus lexoffice</button></div></>
            : lexoffice?.connected ? <>{invoice.lexofficeError && <p className="iv-lex-state is-bad"><AlertTriangle aria-hidden="true" />{invoice.lexofficeError}</p>}<p className="iv-muted">{invoice.kind === "storno" ? "Stornorechnungen gehen als Gutschrift an lexoffice – mit Bezug auf die Rechnung." : "Noch nicht in lexoffice. Mit einem Klick geht sie samt Kunde dorthin."}</p><div className="iv-card-actions"><button type="button" className="fx-tool is-primary" onClick={() => void doPush()} disabled={busy}>{push.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}An lexoffice übertragen</button></div></>
            : <><p className="iv-muted">lexoffice ist nicht verbunden. Mit deinem Schlüssel aus lexoffice gehen Rechnungen und Kunden automatisch dorthin, Zahlungen kommen zurück.</p><div className="iv-card-actions"><button type="button" className="fx-tool" onClick={onSettings}><Link2 aria-hidden="true" />lexoffice verbinden</button></div></>}
        </section>}
        {data && data.events.length > 0 && <section className="surface-panel iv-card" aria-label="Verlauf"><h3><Send aria-hidden="true" />Verlauf</h3><ol className="iv-timeline">{data.events.map((event) => <li key={event.id} className={`is-${event.kind}`}><i aria-hidden="true" /><span><b>{event.title}</b><small>{new Date(event.createdAt).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}</small></span></li>)}</ol></section>}
      </aside>
    </div>
  </div>;
}

function SummaryCard({ draft, data }: { draft: Draft | null; data: Detail | undefined }) {
  const totals = useMemo(() => draft ? invoiceTotals(draftItems(draft).map((item) => ({ ...item, quantity: Number.isFinite(item.quantity) ? item.quantity : 0, unitPrice: Number.isFinite(item.unitPrice) ? item.unitPrice : 0 })), parseDecimal(draft.taxRate) || 0, draft.taxMode) : null, [draft]);
  if (draft && totals) return <section className="surface-panel iv-card iv-sum" aria-label="Betrag"><h3>Vorschau</h3><dl><div><dt>Netto</dt><dd>{euro(totals.net)}</dd></div><div><dt>{draft.taxMode === "standard" ? `Umsatzsteuer ${totals.taxRate.toLocaleString("de-DE")} %` : TAX_MODE_LABEL[draft.taxMode]}</dt><dd>{euro(totals.tax)}</dd></div><div className="is-total"><dt>Rechnungsbetrag</dt><dd>{euro(totals.gross)}</dd></div></dl></section>;
  if (!data) return null;
  const invoice = data.invoice; const paidShare = invoice.amount > 0 ? Math.min(100, Math.round((invoice.paidAmount / invoice.amount) * 100)) : 0;
  return <section className="surface-panel iv-card iv-sum" aria-label="Betrag">
    <h3>Betrag</h3><b className={`iv-big ${invoice.amount < 0 ? "is-negative" : ""}`}>{euro(invoice.amount)}</b><p className="iv-muted">netto {euro(invoice.netAmount)} · {invoice.taxMode === "standard" ? `USt ${invoice.taxRate.toLocaleString("de-DE")} %` : TAX_MODE_LABEL[invoice.taxMode]}</p>
    {invoice.kind === "rechnung" && !invoice.draft && invoice.status !== "storniert" && <><div className="iv-progress" role="img" aria-label={`${paidShare} % bezahlt`}><span style={{ width: `${paidShare}%` }} /></div><dl><div><dt>Bezahlt</dt><dd>{euro(invoice.paidAmount)}</dd></div><div><dt>Offen</dt><dd className={invoice.status === "überfällig" ? "iv-late" : ""}>{euro(invoice.open)}</dd></div><div><dt>Fällig am</dt><dd>{formatDate(invoice.dueAt)}{invoice.status === "überfällig" ? ` (seit ${invoice.daysOverdue} ${invoice.daysOverdue === 1 ? "Tag" : "Tagen"})` : ""}</dd></div>{invoice.dunningLevel > 0 && <div><dt>Mahnstufe</dt><dd>{DUNNING_LABEL[invoice.dunningLevel]}{invoice.lastDunningAt ? ` · ${formatDate(invoice.lastDunningAt)}` : ""}</dd></div>}{invoice.sentAt && <div><dt>Gesendet</dt><dd>{formatDate(invoice.sentAt)}</dd></div>}</dl></>}
  </section>;
}

/** Der Beleg, wie er gedruckt wird – auch im dunklen Design auf weißem Papier. */
function InvoicePaper({ data }: { data: Detail }) {
  const { invoice, items, profile } = data;
  const rate = effectiveTaxRate(invoice.taxRate, invoice.taxMode);
  const note = taxNote(invoice.taxMode);
  const closing = invoice.kind === "rechnung" ? (invoice.draft ? "Rechnungsnummer und Fälligkeit werden beim Festschreiben vergeben." : fillInvoiceText(profile.closing, { nummer: invoice.invoiceNumber, faellig: formatDate(invoice.dueAt), betrag: euro(invoice.amount) })) : "Der Betrag wird mit der stornierten Rechnung verrechnet.";
  const related = data.related.find((item) => item.id === invoice.relatedInvoiceId);
  let position = 0;
  return <article className={`iv-paper ${invoice.draft ? "is-draft" : ""}`} aria-label="Beleg">
    <div className="iv-paper-band" style={{ background: INVOICE_BRAND }} />
    <header className="iv-paper-head"><b>{profile.company || "Dein Firmenname"}</b><address>{[profile.street, [profile.postalCode, profile.city].filter(Boolean).join(" "), profile.email, profile.phone, profile.website].filter(Boolean).map((line) => <span key={line}>{line}</span>)}</address></header>
    <div className="iv-paper-top">
      <div><small className="iv-paper-sender">{[profile.company, profile.street, [profile.postalCode, profile.city].filter(Boolean).join(" ")].filter(Boolean).join(" · ")}</small><address className="iv-paper-to">{[invoice.recipientCompany || invoice.recipientName, invoice.recipientCompany && invoice.recipientName !== invoice.recipientCompany ? `z. Hd. ${invoice.recipientName}` : "", invoice.recipientStreet, [invoice.recipientPostalCode, invoice.recipientCity].filter(Boolean).join(" "), invoice.recipientCountry && invoice.recipientCountry !== "DE" ? invoice.recipientCountry : ""].filter(Boolean).map((line) => <span key={line}>{line}</span>)}</address></div>
      <dl className="iv-paper-meta"><div><dt>Rechnungsnummer</dt><dd>{invoice.draft ? "Entwurf" : invoice.invoiceNumber}</dd></div><div><dt>Rechnungsdatum</dt><dd>{formatDate(invoice.invoiceDate ?? new Date())}</dd></div><div><dt>{invoice.periodStart ? "Leistungszeitraum" : "Leistungsdatum"}</dt><dd>{invoice.periodStart ? periodLabel(invoice.periodStart, invoice.periodEnd) : formatDate(invoice.invoiceDate ?? new Date())}</dd></div>{invoice.customerNumber && <div><dt>Kundennummer</dt><dd>{invoice.customerNumber}</dd></div>}{invoice.recipientVatId && <div><dt>USt-IdNr. Kunde</dt><dd>{invoice.recipientVatId}</dd></div>}{invoice.kind === "rechnung" && invoice.dueAt && <div><dt>Fällig am</dt><dd>{formatDate(invoice.dueAt)}</dd></div>}{related && <div><dt>{invoice.kind === "storno" ? "Storniert" : "Bezug"}</dt><dd>{related.invoiceNumber}</dd></div>}</dl>
    </div>
    <h2 className="iv-paper-title">{KIND_LABEL[invoice.kind]} {invoice.draft ? "(Entwurf)" : invoice.invoiceNumber}</h2>
    {invoice.intro && <p className="iv-paper-text">{/^(sehr|hallo|guten|liebe)/i.test(invoice.intro) ? null : <>Sehr geehrte Damen und Herren,<br /></>}{invoice.intro}</p>}
    <table className="iv-paper-items no-stack"><thead><tr><th>Pos.</th><th>Beschreibung</th><th className="iv-num">Menge</th><th>Einheit</th><th className="iv-num">Einzelpreis</th><th className="iv-num">Gesamt</th></tr></thead>
      <tbody>{items.map((item, index) => item.kind === "text" ? <tr key={index} className="is-text"><td /><td colSpan={5}><b>{item.title}</b>{item.description && <small>{item.description}</small>}</td></tr> : <tr key={index}><td>{(position += 1)}</td><td><b>{item.title}</b>{item.description && <small>{item.description}</small>}</td><td className="iv-num">{Number(item.quantity).toLocaleString("de-DE", { maximumFractionDigits: 3 })}<span className="iv-m-unit"> {item.unitName || "Stück"}</span></td><td>{item.unitName || "Stück"}</td><td className="iv-num">{euro(item.unitPrice)}</td><td className="iv-num">{euro(item.lineNet ?? lineNetOf(item))}</td></tr>)}</tbody></table>
    <dl className="iv-paper-sums"><div><dt>Nettobetrag</dt><dd>{euro(invoice.netAmount)}</dd></div><div><dt>{invoice.taxMode === "standard" ? `zzgl. Umsatzsteuer ${rate.toLocaleString("de-DE")} %` : "Umsatzsteuer"}</dt><dd>{euro(invoice.taxAmount)}</dd></div><div className="is-total" style={{ borderBottomColor: INVOICE_BRAND }}><dt>{invoice.kind === "storno" ? "Stornobetrag" : "Rechnungsbetrag"}</dt><dd>{euro(invoice.amount)}</dd></div></dl>
    {note && <p className="iv-paper-text">{note}</p>}
    <p className="iv-paper-text">{closing}</p>
    {invoice.remark && <p className="iv-paper-text">{invoice.remark}</p>}
    <p className="iv-paper-text">Mit freundlichen Grüßen<br /><b>{profile.company}</b></p>
    <footer className="iv-paper-foot"><span>{[profile.company, profile.street, [profile.postalCode, profile.city].filter(Boolean).join(" "), profile.managingDirector ? `Geschäftsführung: ${profile.managingDirector}` : ""].filter(Boolean).map((line) => <i key={line}>{line}</i>)}</span><span>{[profile.email, profile.phone, profile.vatId ? `USt-IdNr.: ${profile.vatId}` : "", profile.taxNumber ? `Steuernummer: ${profile.taxNumber}` : "", profile.register].filter(Boolean).map((line) => <i key={line}>{line}</i>)}</span><span>{[profile.bankName, profile.iban ? `IBAN: ${profile.iban.replace(/(.{4})/g, "$1 ").trim()}` : "", profile.bic ? `BIC: ${profile.bic}` : ""].filter(Boolean).map((line) => <i key={line}>{line}</i>)}</span></footer>
  </article>;
}

/** Formular des Entwurfs: Empfänger (aus den Kunden übernehmen), Leistung und Steuer, Positionen, Texte. */
function InvoiceEditor({ draft, setDraft }: { draft: Draft; setDraft: (update: Draft | ((current: Draft) => Draft)) => void }) {
  const utils = trpc.useUtils();
  const members = trpc.leadops.listMembers.useQuery(undefined, { retry: false });
  const customers = (members.data ?? []).filter((member) => member.partnerType === "käufer" && member.role !== "inhaber").sort((a, b) => String(a.company || a.name).localeCompare(String(b.company || b.name), "de"));
  const set = (key: keyof Draft) => (event: { target: { value: string } }) => setDraft((current) => ({ ...current, [key]: event.target.value }));
  const setItem = (key: string, patch: Partial<DraftItem>) => setDraft((current) => ({ ...current, items: current.items.map((item) => item.key === key ? { ...item, ...patch } : item) }));
  const move = (key: string, delta: number) => setDraft((current) => { const items = [...current.items]; const index = items.findIndex((item) => item.key === key); const target = index + delta; if (index < 0 || target < 0 || target >= items.length) return current; [items[index], items[target]] = [items[target], items[index]]; return { ...current, items }; });
  const pickCustomer = async (value: string) => {
    const membershipId = Number(value) || null; if (!membershipId) { setDraft((current) => ({ ...current, membershipId: null })); return; }
    try { const info = await utils.leadops.customerBillingInfo.fetch({ membershipId }); setDraft((current) => ({ ...current, membershipId, recipientName: info.recipientName, recipientCompany: info.recipientCompany ?? "", recipientStreet: info.recipientStreet ?? "", recipientPostalCode: info.recipientPostalCode ?? "", recipientCity: info.recipientCity ?? "", recipientCountry: info.recipientCountry ?? "DE", recipientEmail: info.recipientEmail ?? "", recipientVatId: info.recipientVatId ?? "", taxRate: String(info.taxRate).replace(".", ","), taxMode: info.taxMode, paymentTermsDays: String(info.paymentTermsDays) })); }
    catch (error) { toast.error((error as Error).message); }
  };
  const rate = parseDecimal(draft.taxRate);
  return <section className="surface-panel iv-editor" aria-label="Rechnung bearbeiten">
    <div className="iv-editor-block"><h3>Empfänger</h3>
      <div className="iv-grid">
        <label className="iv-wide">Aus den Kunden übernehmen<select className="fx-select" value={draft.membershipId ?? ""} onChange={(event) => void pickCustomer(event.target.value)}><option value="">– frei eingeben –</option>{customers.map((member) => <option key={member.membershipId} value={member.membershipId}>{member.company || member.name}{member.company && member.name ? ` (${member.name})` : ""}</option>)}</select></label>
        <label>Firma<input className="fx-field" value={draft.recipientCompany} onChange={set("recipientCompany")} placeholder="z. B. Nordlicht Energie GmbH" /></label>
        <label>Ansprechpartner *<input className="fx-field" value={draft.recipientName} onChange={set("recipientName")} placeholder="Vor- und Nachname" /></label>
        <label className="iv-wide">Straße und Hausnummer<input className="fx-field" value={draft.recipientStreet} onChange={set("recipientStreet")} /></label>
        <label>PLZ<input className="fx-field" value={draft.recipientPostalCode} onChange={set("recipientPostalCode")} /></label>
        <label>Ort<input className="fx-field" value={draft.recipientCity} onChange={set("recipientCity")} /></label>
        <label>Land<select className="fx-select" value={draft.recipientCountry} onChange={set("recipientCountry")}>{COUNTRIES.map((code) => <option key={code}>{code}</option>)}</select></label>
        <label>USt-IdNr.<input className="fx-field" value={draft.recipientVatId} onChange={set("recipientVatId")} placeholder="nur bei Kunden im Ausland nötig" /></label>
        <label className="iv-wide">E-Mail für die Rechnung<input className="fx-field" type="email" value={draft.recipientEmail} onChange={set("recipientEmail")} placeholder="buchhaltung@kunde.de" /></label>
      </div></div>
    <div className="iv-editor-block"><h3>Leistung, Steuer, Zahlung</h3>
      <div className="iv-grid">
        <label>Leistung von<input className="fx-field" type="date" value={draft.periodStart} onChange={set("periodStart")} /></label>
        <label>bis<input className="fx-field" type="date" value={draft.periodEnd} onChange={set("periodEnd")} /></label>
        <label>Steuer<select className="fx-select" value={draft.taxMode} onChange={set("taxMode")}>{(Object.keys(TAX_MODE_LABEL) as TaxMode[]).map((mode) => <option key={mode} value={mode}>{TAX_MODE_LABEL[mode]}</option>)}</select></label>
        <label>Steuersatz in %<input className="fx-field" inputMode="decimal" value={draft.taxRate} onChange={set("taxRate")} disabled={draft.taxMode !== "standard"} /></label>
        <label>Zahlungsziel in Tagen<input className="fx-field" type="number" min={0} max={365} value={draft.paymentTermsDays} onChange={set("paymentTermsDays")} /></label>
      </div>
      {draft.taxMode !== "standard" && <p className="iv-hint">{taxNote(draft.taxMode)} – steht so auf der Rechnung.</p>}</div>
    <div className="iv-editor-block"><h3>Positionen</h3>
      <div className="iv-items">
        <div className="iv-items-head" aria-hidden="true"><span>Bezeichnung</span><span>Menge</span><span>Einheit</span><span>Einzelpreis netto</span><span>Gesamt</span><span /></div>
        {draft.items.map((item, index) => { const quantity = parseDecimal(item.quantity); const price = parseDecimal(item.unitPrice); const total = item.kind === "text" ? null : Number.isFinite(quantity) && Number.isFinite(price) ? Math.round(quantity * price * 100) / 100 : null; return <div key={item.key} className={`iv-item ${item.kind === "text" ? "is-text" : ""} ${item.kind === "gutschrift" || (Number.isFinite(price) && price < 0) ? "is-credit" : ""}`}>
          <div className="iv-item-title"><input className="fx-field" value={item.title} onChange={(event) => setItem(item.key, { title: event.target.value })} placeholder={item.kind === "text" ? "Zwischenüberschrift oder Hinweis" : "z. B. Leads Photovoltaik"} aria-label={`Bezeichnung Position ${index + 1}`} /><input className="fx-field iv-item-desc" value={item.description} onChange={(event) => setItem(item.key, { description: event.target.value })} placeholder="Beschreibung (freiwillig)" aria-label={`Beschreibung Position ${index + 1}`} /></div>
          {item.kind === "text" ? <span className="iv-item-note">Textzeile</span> : <><input className="fx-field" inputMode="decimal" value={item.quantity} onChange={(event) => setItem(item.key, { quantity: event.target.value })} aria-label={`Menge Position ${index + 1}`} /><input className="fx-field" value={item.unitName} onChange={(event) => setItem(item.key, { unitName: event.target.value })} aria-label={`Einheit Position ${index + 1}`} /><input className="fx-field" inputMode="decimal" value={item.unitPrice} onChange={(event) => setItem(item.key, { unitPrice: event.target.value })} aria-label={`Einzelpreis Position ${index + 1}`} /><b className="iv-item-total">{total === null ? "–" : euro(total)}</b></>}
          <div className="iv-item-tools"><button type="button" aria-label="nach oben" title="nach oben" onClick={() => move(item.key, -1)} disabled={index === 0}>↑</button><button type="button" aria-label="nach unten" title="nach unten" onClick={() => move(item.key, 1)} disabled={index === draft.items.length - 1}>↓</button><button type="button" aria-label="Position entfernen" title="Position entfernen" onClick={() => setDraft((current) => ({ ...current, items: current.items.length > 1 ? current.items.filter((entry) => entry.key !== item.key) : [emptyItem()] }))}><X aria-hidden="true" /></button></div>
        </div>; })}
        <div className="iv-items-add"><button type="button" className="fx-tool" onClick={() => setDraft((current) => ({ ...current, items: [...current.items, emptyItem()] }))}><Plus aria-hidden="true" />Position</button><button type="button" className="fx-tool" onClick={() => setDraft((current) => ({ ...current, items: [...current.items, { ...emptyItem(), kind: "gutschrift", title: "Gutschrift", unitName: "Stück", unitPrice: "-0,00" }] }))}><Undo2 aria-hidden="true" />Gutschrift</button><button type="button" className="fx-tool" onClick={() => setDraft((current) => ({ ...current, items: [...current.items, emptyItem("text")] }))}><Plus aria-hidden="true" />Textzeile</button></div>
      </div>
      {draft.taxMode === "standard" && !(rate >= 0) && <p className="iv-hint is-bad">Bitte einen gültigen Steuersatz eintragen.</p>}</div>
    <div className="iv-editor-block"><h3>Texte</h3>
      <div className="iv-grid">
        <label className="iv-wide">Einleitung<textarea className="fx-field" rows={3} value={draft.intro} onChange={set("intro")} placeholder="vielen Dank für Ihren Auftrag. Wir berechnen Ihnen folgende Leistungen:" /></label>
        <label className="iv-wide">Bemerkung (unter den Summen)<textarea className="fx-field" rows={2} value={draft.remark} onChange={set("remark")} placeholder="z. B. Bestellnummer des Kunden" /></label>
      </div></div>
  </section>;
}
