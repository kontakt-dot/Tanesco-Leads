import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { confirmAction } from "@/lib/confirm";
import { trpc } from "@/lib/trpc";
import { AlertTriangle, Building2, CheckCircle2, ExternalLink, Hash, KeyRound, Landmark, Link2, Loader2, PenLine, RefreshCw, Save, Unlink } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DEFAULT_NUMBER_FORMAT, formatInvoiceNumber, formatDate, type InvoiceProfile } from "../../../shared/invoices";

/**
 * Einstellungen der Rechnungen (Version 393): Angaben des Rechnungsstellers (Pflichtangaben einer Rechnung), Steuer und Bank, Nummernkreis und
 * Zahlungsziel, Texte – und die Verbindung zu lexoffice. Der lexoffice-Schlüssel wird nur geschrieben, nie angezeigt.
 */
const FORMATS = [DEFAULT_NUMBER_FORMAT, "{PREFIX}{JJ}{MM}-{NNNN}", "{PREFIX}-{NNNNN}", "{JJJJ}-{NNNN}"];
type Form = InvoiceProfile & { prefix: string; vatRate: string; nextNumberText: string };

export default function InvoiceSettingsPanel() {
  const utils = trpc.useUtils();
  const settings = trpc.leadops.invoiceSettings.useQuery(undefined, { retry: false });
  const [form, setForm] = useState<Form | null>(null);
  useEffect(() => { if (settings.data) setForm({ ...settings.data.profile, prefix: settings.data.prefix, vatRate: String(settings.data.vatRate).replace(".", ","), nextNumberText: settings.data.profile.nextNumber ? String(settings.data.profile.nextNumber) : "" }); }, [settings.data]);
  const save = trpc.leadops.saveInvoiceSettings.useMutation({ onSuccess: async () => { toast.success("Rechnungsangaben gespeichert."); await Promise.all([utils.leadops.invoiceSettings.invalidate(), utils.leadops.invoiceDetail.invalidate()]); }, onError: (error) => toast.error(error.message) });
  if (settings.isLoading || !form) return <p className="em-loading"><Loader2 className="inline h-4 w-4 animate-spin" /> Einstellungen werden geladen …</p>;
  if (settings.error) return <p className="em-loading is-bad">{settings.error.message}</p>;
  const set = (key: keyof Form) => (event: { target: { value: string } }) => setForm((current) => current ? { ...current, [key]: event.target.value } : current);
  const submit = () => { const vatRate = Number(form.vatRate.replace(",", ".")); const next = form.nextNumberText.trim() ? Number(form.nextNumberText) : null; if (next !== null && (!Number.isInteger(next) || next < 1)) { toast.error("Die nächste Nummer muss eine ganze Zahl ab 1 sein."); return; } const { prefix, vatRate: _vat, nextNumberText: _next, ...profile } = form; save.mutate({ prefix, vatRate, profile: { ...profile, paymentTermsDays: Number(profile.paymentTermsDays) || 0, nextNumber: next } }); };
  const preview = formatInvoiceNumber(form.prefix || "RE", new Date(), form.nextNumberText ? Number(form.nextNumberText) || 1 : Number((settings.data!.nextNumber.match(/(\d+)\D*$/) ?? ["", "1"])[1]), form.numberFormat);
  const missing = settings.data!.missing;
  return <div className="iv-settings">
    {missing.length > 0 && <div className="iv-banner" role="status"><AlertTriangle aria-hidden="true" /><span><b>Pflichtangaben fehlen:</b> {missing.join(", ")}. Ohne sie lässt sich keine Rechnung festschreiben.</span></div>}
    <div className="iv-settings-grid">
      <section className="surface-panel iv-card iv-form" aria-label="Rechnungssteller"><h3><Building2 aria-hidden="true" />Rechnungssteller</h3><p className="iv-muted">Steht oben und unten auf jeder Rechnung.</p>
        <div className="iv-grid"><label className="iv-wide">Firma *<input className="fx-field" value={form.company} onChange={set("company")} placeholder="z. B. Tanesco Digital GmbH" /></label><label className="iv-wide">Straße und Hausnummer *<input className="fx-field" value={form.street} onChange={set("street")} /></label><label>PLZ *<input className="fx-field" value={form.postalCode} onChange={set("postalCode")} /></label><label>Ort *<input className="fx-field" value={form.city} onChange={set("city")} /></label><label>E-Mail<input className="fx-field" type="email" value={form.email} onChange={set("email")} /></label><label>Telefon<input className="fx-field" value={form.phone} onChange={set("phone")} /></label><label>Website<input className="fx-field" value={form.website} onChange={set("website")} /></label><label>Geschäftsführung<input className="fx-field" value={form.managingDirector} onChange={set("managingDirector")} /></label><label className="iv-wide">Handelsregister<input className="fx-field" value={form.register} onChange={set("register")} placeholder="z. B. Amtsgericht Berlin, HRB 12345" /></label></div></section>
      <section className="surface-panel iv-card iv-form" aria-label="Steuer und Bank"><h3><Landmark aria-hidden="true" />Steuer und Bank</h3><p className="iv-muted">Steuernummer oder USt-IdNr. muss auf jeder Rechnung stehen.</p>
        <div className="iv-grid"><label>Steuernummer<input className="fx-field" value={form.taxNumber} onChange={set("taxNumber")} placeholder="12/345/67890" /></label><label>USt-IdNr.<input className="fx-field" value={form.vatId} onChange={set("vatId")} placeholder="DE123456789" /></label><label>Steuersatz in %<input className="fx-field" inputMode="decimal" value={form.vatRate} onChange={set("vatRate")} disabled={form.smallBusiness} /></label><label className="iv-switch"><Switch checked={form.smallBusiness} onCheckedChange={(checked) => setForm({ ...form, smallBusiness: checked })} aria-label="Kleinunternehmer" /><span><b>Kleinunternehmer (§ 19 UStG)</b><small>Rechnungen ohne Umsatzsteuer, mit Hinweis</small></span></label><label className="iv-wide">IBAN<input className="fx-field" value={form.iban} onChange={set("iban")} placeholder="DE00 0000 0000 0000 0000 00" /></label><label>BIC<input className="fx-field" value={form.bic} onChange={set("bic")} /></label><label>Bank<input className="fx-field" value={form.bankName} onChange={set("bankName")} /></label></div></section>
      <section className="surface-panel iv-card iv-form" aria-label="Nummern und Zahlungsziel"><h3><Hash aria-hidden="true" />Nummern und Zahlungsziel</h3><p className="iv-muted">Die Nummer vergibt die Plattform beim Festschreiben – fortlaufend je Jahr, ohne Lücken.</p>
        <div className="iv-grid"><label>Kürzel<input className="fx-field" value={form.prefix} onChange={set("prefix")} maxLength={24} /></label><label>Aufbau der Nummer<select className="fx-select" value={form.numberFormat} onChange={set("numberFormat")}>{FORMATS.map((format) => <option key={format} value={format}>{formatInvoiceNumber(form.prefix || "RE", new Date(), 1, format)}</option>)}</select></label><label>Nächste Nummer (freiwillig)<input className="fx-field" inputMode="numeric" value={form.nextNumberText} onChange={set("nextNumberText")} placeholder="z. B. beim Umstieg aus einem anderen Programm" /></label><label>Zahlungsziel in Tagen<input className="fx-field" type="number" min={0} max={365} value={String(form.paymentTermsDays)} onChange={(event) => setForm({ ...form, paymentTermsDays: Number(event.target.value) })} /></label></div>
        <p className="iv-preview-number">Nächste Rechnung: <b>{preview}</b></p></section>
      <section className="surface-panel iv-card iv-form" aria-label="Texte"><h3><PenLine aria-hidden="true" />Texte</h3><p className="iv-muted">Platzhalter im Schlusstext: {"{nummer}"}, {"{faellig}"}, {"{betrag}"}.</p>
        <div className="iv-grid"><label className="iv-wide">Einleitung<textarea className="fx-field" rows={3} value={form.intro} onChange={set("intro")} /></label><label className="iv-wide">Schlusstext (Zahlungshinweis)<textarea className="fx-field" rows={3} value={form.closing} onChange={set("closing")} /></label></div></section>
    </div>
    <div className="iv-savebar"><span>{missing.length ? "Pflichtangaben ergänzen und speichern." : "Alles da, was eine Rechnung braucht."}</span><Button className="flux-button" onClick={submit} disabled={save.isPending}>{save.isPending ? <Loader2 className="animate-spin" /> : <Save />} Speichern</Button></div>
    <LexofficeCard />
  </div>;
}

function LexofficeCard() {
  const utils = trpc.useUtils();
  const settings = trpc.leadops.invoiceSettings.useQuery(undefined, { retry: false });
  const status = settings.data?.lexoffice;
  const [key, setKey] = useState("");
  const after = async () => { setKey(""); await Promise.all([utils.leadops.invoiceSettings.invalidate(), utils.leadops.invoiceOverview.invalidate()]); };
  const saveKey = trpc.leadops.saveLexofficeSettings.useMutation({ onError: (error) => toast.error(error.message) });
  const test = trpc.leadops.testLexoffice.useMutation({ onError: (error) => toast.error(error.message) });
  const sync = trpc.leadops.syncLexoffice.useMutation({ onError: (error) => toast.error(error.message) });
  if (!status) return null;
  const connect = async () => { const value = key.trim(); if (!value) { toast.error("Bitte den Schlüssel aus lexoffice einfügen."); return; } const result = await saveKey.mutateAsync({ apiKey: value }).catch(() => null); if (!result) return; toast.success(`Verbunden mit lexoffice${result.company ? ` (${result.company})` : ""}.`); await after(); };
  const disconnect = async () => { if (!(await confirmAction("Verbindung zu lexoffice trennen? Der Schlüssel wird gelöscht. Bereits übertragene Rechnungen bleiben in lexoffice.", { confirmLabel: "Trennen", danger: true }))) return; if (await saveKey.mutateAsync({ apiKey: null }).catch(() => null)) { toast.success("Verbindung getrennt."); await after(); } };
  const option = async (patch: { autoSync?: boolean; finalize?: boolean }) => { if (await saveKey.mutateAsync(patch).catch(() => null)) { toast.success("Gespeichert."); await after(); } };
  const check = async () => { const result = await test.mutateAsync().catch(() => null); if (result) { toast.success(`Verbindung steht${result.company ? ` – ${result.company}` : ""}.`); await after(); } else await after(); };
  const pull = async () => { const result = await sync.mutateAsync().catch(() => null); if (!result) { await after(); return; } toast.success(result.checked ? `${result.checked} offene Rechnungen abgeglichen – ${result.paid} bezahlt${result.cancelled ? `, ${result.cancelled} storniert` : ""}.` : "Keine offene Rechnung in lexoffice."); await Promise.all([after(), utils.leadops.invoiceDetail.invalidate()]); };
  const busy = saveKey.isPending || test.isPending || sync.isPending;
  return <section className={`surface-panel iv-card iv-lexcard ${status.connected ? "is-on" : ""}`} aria-label="lexoffice">
    <div className="iv-lexcard-head"><span className="iv-lexcard-mark" aria-hidden="true"><Link2 /></span><div><h3>lexoffice</h3><p>{status.connected ? <><CheckCircle2 aria-hidden="true" className="iv-ok" /> Verbunden mit <b>{status.company ?? "lexoffice"}</b>{status.connectedAt ? ` seit ${formatDate(status.connectedAt)}` : ""}</> : "Rechnungen und Kunden gehen auf Knopfdruck oder automatisch nach lexoffice, Zahlungseingänge kommen zurück."}</p></div></div>
    {status.lastError && <p className="iv-lex-state is-bad"><AlertTriangle aria-hidden="true" />{status.lastError}</p>}
    <div className="iv-lexcard-body">
      <div className="iv-lexcard-key"><label>API-Schlüssel aus lexoffice<span className="iv-keyfield"><KeyRound aria-hidden="true" /><input className="fx-field" type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} placeholder={status.connected ? `${status.keySaved} (gespeichert – zum Ersetzen neuen einfügen)` : "Schlüssel einfügen"} aria-label="API-Schlüssel aus lexoffice" /></span></label>
        <div className="iv-card-actions"><Button className="flux-button" onClick={() => void connect()} disabled={busy || !key.trim()}>{saveKey.isPending ? <Loader2 className="animate-spin" /> : <Link2 />} {status.connected ? "Schlüssel ersetzen" : "Verbinden"}</Button>{status.connected && <><Button variant="outline" onClick={() => void check()} disabled={busy}><CheckCircle2 /> Verbindung prüfen</Button><Button variant="outline" onClick={() => void pull()} disabled={busy}><RefreshCw /> Zahlungen abgleichen</Button><Button variant="ghost" onClick={() => void disconnect()} disabled={busy}><Unlink /> Trennen</Button></>}</div>
        {status.connected && <p className="iv-muted">{status.lastSyncAt ? `Zuletzt abgeglichen: ${new Date(status.lastSyncAt).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })} · ` : ""}Offene Rechnungen gleicht die Plattform alle 30 Minuten ab.</p>}
      </div>
      <div className="iv-lexcard-options">
        <label className="iv-switch"><Switch checked={status.autoSync} disabled={!status.connected || busy} onCheckedChange={(checked) => void option({ autoSync: checked })} aria-label="Beim Festschreiben automatisch übertragen" /><span><b>Beim Festschreiben automatisch übertragen</b><small>Jede festgeschriebene Rechnung geht samt Kunde sofort nach lexoffice.</small></span></label>
        <label className="iv-switch"><Switch checked={status.finalize} disabled={!status.connected || busy} onCheckedChange={(checked) => void option({ finalize: checked })} aria-label="In lexoffice festschreiben" /><span><b>In lexoffice gleich festschreiben</b><small>Aus: Die Rechnung kommt dort als Entwurf an und du schreibst sie in lexoffice fest.</small></span></label>
      </div>
    </div>
    <details className="iv-help"><summary>So bekommst du den Schlüssel</summary><ol><li>In Lexware Office (ab Version XL) die Seite <a href="https://app.lexware.de/addons/public-api" target="_blank" rel="noreferrer">app.lexware.de/addons/public-api <ExternalLink aria-hidden="true" /></a> öffnen.</li><li>„API-Schlüssel erstellen“ klicken und Rechte für Kontakte, Rechnungen, Gutschriften, Zahlungen und Belege geben.</li><li>Den Schlüssel kopieren – er wird nur einmal angezeigt – und hier einfügen. Er gilt höchstens 24 Monate.</li></ol><p>Der Schlüssel liegt verschlüsselt bei dir und wird nirgends angezeigt.</p></details>
  </section>;
}
