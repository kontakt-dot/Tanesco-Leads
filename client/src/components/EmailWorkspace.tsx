import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { confirmAction } from "@/lib/confirm";
import { catPill } from "@/lib/colors";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { AUDIENCE_LABEL } from "../../../shared/onboarding-mails";
import { BellRing, CircleCheck, Clock3, Eye, FileText, FlaskConical, Inbox, Mail, MailCheck, MailWarning, Play, RotateCcw, Search, Send, Settings2, SkipForward, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

type Overview = inferRouterOutputs<AppRouter>["leadops"]["emailOverview"];
type Template = Overview["templates"][number];
type EmailEvent = Overview["events"][number];
type Tab = "versand" | "vorlagen" | "ablauf";
/** v437: Für wen die Vorlagen gelten – Kunden (Sie) oder eine Rolle im Team (du). Die Erinnerungen gelten fürs ganze Team. */
type Audience = "kunden" | "vertrieb" | "admin" | "qualitaet" | /* v438 */ "agent";
const AUDIENCES: Array<{ key: Audience; hint: string }> = [
  { key: "kunden", hint: "Käufer und Lieferanten – im Sie." },
  { key: "vertrieb", hint: "Eigene Willkommensmail im Du. Die Erinnerungen gelten für das ganze Team." },
  { key: "admin", hint: "Eigene Willkommensmail im Du. Die Erinnerungen gelten für das ganze Team." },
  { key: "qualitaet", hint: "Eigene Willkommensmail im Du. Die Erinnerungen gelten für das ganze Team." },
  { key: "agent", hint: "Eigene Willkommensmail im Du – Meine Gespräche und Bestenliste. Die Erinnerungen gelten für das ganze Team." },
];
const audienceOf = (template: { audience?: string | null }) => template.audience ?? null;
/** Welche Vorlagen gehören zur gewählten Gruppe? Kunden: die ohne Zielgruppe. Team-Rolle: ihre Willkommensmail und die Erinnerungen fürs Team. */
const forAudience = (template: { kind: string | null; audience?: string | null }, audience: Audience) => audience === "kunden" ? !audienceOf(template) : template.kind === "willkommen" ? audienceOf(template) === audience : audienceOf(template) === "team";

/**
 * E-Mails (seit v392 neu gestaltet): roter Kopf (dunkel: lila) mit den vier Zahlen als Kacheln – ein Klick filtert das Versandprotokoll.
 * Die Willkommensmail und ihre Erinnerungen gehen nur raus, wenn sie beim Anlegen eines Kunden oder Teammitglieds angehakt wird (Standard: aus).
 */
const KIND: Record<string, { label: string; icon: LucideIcon }> = { willkommen: { label: "Willkommensmail", icon: Mail }, erinnerung_1: { label: "1. Erinnerung", icon: BellRing }, erinnerung_2: { label: "2. Erinnerung", icon: BellRing }, erinnerung_3: { label: "3. Erinnerung", icon: BellRing }, frei: { label: "Freie Vorlage", icon: FileText }, test: { label: "Testmail", icon: FlaskConical } };
const kindOf = (kind: string | null | undefined) => KIND[kind ?? "frei"] ?? { label: kind ?? "E-Mail", icon: Mail };
/** Status mit eigener Farbe (wie bei den Leads): Punkt und Schrift in der Farbe, Fläche zart. */
const STATUS: Record<string, { label: string; color: string }> = { geplant: { label: "Geplant", color: "#0ea5e9" }, gesendet: { label: "Gesendet", color: "#16a34a" }, simuliert: { label: "Simuliert (kein SMTP)", color: "#d97706" }, zugestellt: { label: "Zugestellt", color: "#16a34a" }, geöffnet: { label: "Geöffnet", color: "#16a34a" }, fehlgeschlagen: { label: "Fehlgeschlagen", color: "#dc2626" }, übersprungen: { label: "Übersprungen (angemeldet)", color: "#667085" }, abgebrochen: { label: "Abgebrochen", color: "#98a2b3" }, entwurf: { label: "Entwurf", color: "#98a2b3" } };
const statusOf = (status: string) => STATUS[status] ?? { label: status, color: "#667085" };
/** Die Kacheln im Kopf filtern das Protokoll – „Gesendet“ zählt auch die nur simulierten Mails (ohne SMTP). */
const TILES = [
  { key: "geplant", label: "Geplant", icon: Clock3, statuses: ["geplant"] },
  { key: "gesendet", label: "Gesendet", icon: MailCheck, statuses: ["gesendet", "zugestellt", "geöffnet", "simuliert"] },
  { key: "übersprungen", label: "Übersprungen", icon: SkipForward, statuses: ["übersprungen"] },
  { key: "fehlgeschlagen", label: "Fehlgeschlagen", icon: TriangleAlert, statuses: ["fehlgeschlagen"] },
] as const;
const ONBOARDING = ["willkommen", "erinnerung_1", "erinnerung_2", "erinnerung_3"];
const PLACEHOLDERS = ["{{vorname}}", "{{nachname}}", "{{name}}", "{{firma}}", "{{email}}", "{{login_url}}", "{{passwort}}", "{{firma_plattform}}"];
const SAMPLE = { vorname: "Sabine", nachname: "Krüger", name: "Sabine Krüger", firma: "Nordlicht Energie", email: "s.krueger@nordlicht-energie.de", login_url: "https://leads.tanesco.digital", passwort: "Beispiel-Passwort", firma_plattform: "Tanesco Leads" } as Record<string, string>;
const render = (text: string) => text.replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (_, key: string) => SAMPLE[key] ?? "");
const stamp = (value: Date | string | null | undefined) => value ? new Date(value).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "–";
const when = (event: EmailEvent) => event.sentAt ? { date: stamp(event.sentAt), label: "gesendet" } : event.scheduledFor ? { date: stamp(event.scheduledFor), label: event.deliveryStatus === "geplant" ? "geplant" : "war geplant" } : { date: stamp(event.createdAt), label: "angelegt" };
const initials = (name: string | null | undefined, email: string) => { const words = (name ?? "").trim().split(/\s+/).filter(Boolean); if (words.length > 1) return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase(); if (words.length === 1) return words[0].slice(0, 2).toUpperCase(); return email.slice(0, 2).toUpperCase(); };

export default function EmailWorkspace() {
  const [tab, setTab] = useState<Tab>("versand"); const [audience, setAudience] = useState<Audience>("kunden"); const [status, setStatus] = useState(""); const [query, setQuery] = useState(""); const [preview, setPreview] = useState<EmailEvent | null>(null);
  const utils = trpc.useUtils();
  const tile = TILES.find((item) => item.key === status);
  const overview = trpc.leadops.emailOverview.useQuery(tile ? { statuses: [...tile.statuses] } : { status: status || undefined }, { retry: false });
  const refresh = () => utils.leadops.emailOverview.invalidate();
  const onError = (error: { message: string }) => toast.error(error.message);
  const sendNow = trpc.leadops.sendEmailNow.useMutation({ onSuccess: (result) => { refresh(); toast[result.ok ? "success" : "error"](result.ok ? (result.status === "simuliert" ? "Versand simuliert (kein SMTP hinterlegt)." : "E-Mail gesendet.") : `Versand fehlgeschlagen: ${result.note ?? ""}`); }, onError });
  const cancel = trpc.leadops.cancelEmail.useMutation({ onSuccess: () => { refresh(); toast.success("E-Mail abgebrochen."); }, onError });
  const runQueue = trpc.leadops.runEmailQueue.useMutation({ onSuccess: (result) => { refresh(); toast.success(`Warteschlange geprüft: ${result.sent} gesendet, ${result.skipped} übersprungen, ${result.failed} fehlgeschlagen.`); }, onError });
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setPreview(null); }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, []);
  const counts = (overview.data?.counts ?? {}) as Record<string, number>;
  const smtp = overview.data?.smtp;
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const count = (statuses: readonly string[]) => statuses.reduce((sum, key) => sum + (counts[key] ?? 0), 0);
  const notes: Record<string, string> = { geplant: "warten auf ihren Termin", gesendet: counts.simuliert ? `davon ${counts.simuliert} nur simuliert (kein SMTP)` : "über SMTP verschickt", übersprungen: "Empfänger war schon angemeldet", fehlgeschlagen: counts.fehlgeschlagen ? "bitte prüfen" : "alles in Ordnung" };
  const events = useMemo(() => { const needle = query.trim().toLowerCase(); const all = overview.data?.events ?? []; return needle ? all.filter((event) => [event.recipientName, event.recipientEmail, event.recipientCompany, event.subject].some((value) => (value ?? "").toLowerCase().includes(needle))) : all; }, [overview.data?.events, query]);
  const templates = (overview.data?.templates ?? []).filter((template) => ONBOARDING.includes(String(template.kind)));
  const pickTile = (key: string) => { setTab("versand"); setStatus((current) => current === key ? "" : key); };
  const tabs: Array<{ key: Tab; label: string; icon: LucideIcon; badge?: number }> = [{ key: "versand", label: "Versand", icon: Send, badge: total }, { key: "vorlagen", label: "Vorlagen", icon: FileText, badge: templates.length }, { key: "ablauf", label: "Ablauf & SMTP", icon: Settings2 }];
  return <div className="fx-scope em">
    <header className="page-intro compact em-hero"><div><span className="eyebrow">KOMMUNIKATION</span><h1>E-Mails</h1><p>Willkommensmail mit Zugangsdaten und Erinnerungen für neue Zugänge – sie gehen nur raus, wenn du beim Anlegen „Willkommensmail mit Zugangsdaten schicken“ anhakst (standardmäßig aus). Hier siehst du jeden Versand und bearbeitest die Vorlagen.</p></div>
      <div className="em-hero-side"><span className={`em-smtp ${smtp?.configured ? "is-on" : "is-off"}`} role="status"><i aria-hidden="true" />{smtp?.configured ? "SMTP eingerichtet" : "Kein SMTP – nur simuliert"}</span><Button className="flux-button" disabled={runQueue.isPending} title="Schickt alle Mails, deren Termin erreicht ist – sonst macht das der Zeitplaner alle 15 Minuten." onClick={() => runQueue.mutate()}><Play /> Fällige jetzt senden</Button></div>
      <div className="em-kpis" aria-label="E-Mails nach Status">{TILES.map(({ key, label, icon: Icon, statuses }) => <button key={key} type="button" className={`em-kpi ${status === key ? "is-on" : ""} ${key === "fehlgeschlagen" && counts.fehlgeschlagen ? "is-alert" : ""}`} aria-pressed={status === key} title={status === key ? "Filter aufheben" : `Nur „${label}“ zeigen`} onClick={() => pickTile(key)}><small><Icon aria-hidden="true" />{label}</small><b>{count(statuses)}</b><em>{notes[key]}</em></button>)}</div>
    </header>

    <div className="em-tabs" role="tablist" aria-label="Bereiche der E-Mails">{tabs.map(({ key, label, icon: Icon, badge }) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "is-on" : ""} onClick={() => setTab(key)}><Icon aria-hidden="true" />{label}{badge !== undefined && <span>{badge}</span>}</button>)}</div>

    {tab === "versand" && <section className="surface-panel em-log" aria-label="Versandprotokoll">
      <div className="em-log-head"><div><h2>Versandprotokoll</h2><p>Jede Mail mit Status – ansehen, sofort senden oder abbrechen.</p></div>
        <div className="em-log-tools"><label className="fx-search em-search"><Search aria-hidden="true" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Empfänger oder Betreff suchen" aria-label="E-Mails durchsuchen" /></label>
          <select className="fx-select em-select" value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Status filtern"><option value="">Alle Status</option><option value="gesendet">Gesendet (auch simuliert)</option>{Object.entries(STATUS).filter(([key]) => key !== "gesendet").map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}</select></div></div>
      {overview.isLoading ? <p className="em-loading">Wird geladen …</p> : overview.error ? <p className="em-loading is-bad">{overview.error.message}</p> : !events.length ? <div className="em-empty"><span className="em-empty-icon" aria-hidden="true"><Inbox /></span>{status || query.trim() ? <><b>Keine E-Mails zu diesem Filter</b><p>Nimm den Filter weg, um wieder alle Mails zu sehen.</p><Button size="sm" variant="outline" onClick={() => { setStatus(""); setQuery(""); }}>Filter aufheben</Button></> : <><b>Noch keine E-Mails</b><p>Hakst du beim Anlegen eines Kunden oder Teammitglieds „Willkommensmail mit Zugangsdaten schicken“ an, erscheinen hier die Willkommensmail und ihre Erinnerungen.</p></>}</div> :
        <div className="overflow-x-auto"><table className="em-table"><thead><tr><th>Empfänger</th><th>Betreff</th><th>Status</th><th>Termin</th><th className="em-th-actions"><span className="sr-only">Aktionen</span></th></tr></thead><tbody>{events.map((event) => { const state = statusOf(event.deliveryStatus); const kind = kindOf(event.kind); const KindIcon = kind.icon; const time = when(event); const sub = [event.recipientCompany, event.recipientName ? event.recipientEmail : null].filter(Boolean).join(" · "); return <tr key={event.id}>
          <td><span className="em-who"><span className="em-avatar" aria-hidden="true">{initials(event.recipientName, event.recipientEmail)}</span><span className="em-who-text"><b>{event.recipientName ?? event.recipientEmail}</b>{sub && <small>{sub}</small>}</span></span></td>
          <td><span className="em-subject"><b title={event.subject}>{event.subject}</b><span className="em-kind"><KindIcon aria-hidden="true" />{kind.label}</span></span></td>
          <td><span className="lp-status" style={catPill(state.color)}><i />{state.label}</span>{event.note && <span className="em-note" title={event.note}>{event.note}</span>}</td>
          <td><span className="em-when"><b>{time.date}</b><small>{time.label}</small></span></td>
          <td><div className="em-actions"><Button size="sm" variant="ghost" title="Vorschau" aria-label="Vorschau" onClick={() => setPreview(event)}><Eye className="h-4 w-4" /></Button>{(event.deliveryStatus === "geplant" || event.deliveryStatus === "fehlgeschlagen") && <Button size="sm" variant="outline" disabled={sendNow.isPending} onClick={() => sendNow.mutate({ eventId: event.id })}><Send className="h-3.5 w-3.5" /> Jetzt senden</Button>}{(event.deliveryStatus === "gesendet" || event.deliveryStatus === "simuliert") && <Button size="sm" variant="outline" disabled={sendNow.isPending} onClick={() => sendNow.mutate({ eventId: event.id })}><RotateCcw className="h-3.5 w-3.5" /> Erneut</Button>}{event.deliveryStatus === "geplant" && <Button size="sm" variant="ghost" aria-label="Abbrechen" title="Abbrechen" onClick={async () => { if (await confirmAction("Geplante E-Mail wirklich abbrechen?")) cancel.mutate({ eventId: event.id }); }}><X className="h-4 w-4" /></Button>}</div></td></tr>; })}</tbody></table></div>}
    </section>}

    {tab === "vorlagen" && <>
      {/* v437: Willkommensmails je Rolle – erst wählen, für wen; dann stehen nur diese Vorlagen da */}
      <div className="em-aud"><div className="em-tabs" role="group" aria-label="Für wen">{AUDIENCES.map(({ key }) => <button key={key} type="button" aria-pressed={audience === key} className={audience === key ? "is-on" : ""} onClick={() => setAudience(key)}>{AUDIENCE_LABEL[key]}</button>)}</div><p>{AUDIENCES.find((item) => item.key === audience)!.hint}</p></div>
      <div className="em-tpls">{templates.filter((template) => forAudience(template, audience)).map((template) => <TemplateCard key={template.id} template={template} from={smtp?.from ?? null} onSaved={refresh} />)}{overview.data && !templates.length && <p className="em-loading">Vorlagen werden angelegt …</p>}</div>
    </>}

    {tab === "ablauf" && <div className="em-flow">
      <section className="surface-panel em-card"><h2>So läuft es</h2><p>Von der Anlage bis zur Anmeldung – nichts geht ungefragt raus.</p><ol className="em-steps">
        <li><span className="em-step-num" aria-hidden="true">1</span><div><b>Kunde oder Teammitglied anlegen</b><p>Unter Kunden → „Neuer Kunde“ oder Team → „Neues Teammitglied“. Nur wenn du „Willkommensmail mit Zugangsdaten schicken“ anhakst (standardmäßig aus), geht sie sofort raus – mit Anmeldeadresse, Benutzername und Passwort. Sie passt zur Rolle: Kunden bekommen die Kunden-Mail im Sie, Vertriebler, Admins, die Qualitätskontrolle und Agenten ihre eigene im Du (Vorlagen → „Für wen“).</p></div></li>
        <li><span className="em-step-num" aria-hidden="true">2</span><div><b>Erinnerungen</b><p>Werden mit der Willkommensmail gleich mitgeplant (Standard: nach 3 und 7 Tagen). Der Zeitplaner prüft alle 15 Minuten, was fällig ist.</p></div></li>
        <li><span className="em-step-num" aria-hidden="true">3</span><div><b>Meldet sich jemand an</b><p>Dann werden offene Erinnerungen automatisch übersprungen – niemand bekommt eine unnötige Mail.</p></div></li>
        <li><span className="em-step-num" aria-hidden="true">4</span><div><b>Alles nachvollziehbar</b><p>Im Versandprotokoll: geplant, gesendet, übersprungen, fehlgeschlagen – jede Mail lässt sich ansehen, sofort senden oder abbrechen.</p></div></li></ol>
        <p className="em-foot">Ausnahme Haustür-Erfassung: Für Vertriebler und Agenturleiter erzeugt die Plattform das Passwort selbst – deshalb bekommen sie die Willkommensmail immer.</p></section>
      <section className="surface-panel em-card"><h2>SMTP-Versand</h2><p>Darüber gehen die Mails wirklich raus.</p>
        <div className={`em-smtp-state ${smtp?.configured ? "is-on" : "is-off"}`}>{smtp?.configured ? <CircleCheck aria-hidden="true" /> : <MailWarning aria-hidden="true" />}<div><b>{smtp?.configured ? "SMTP ist eingerichtet" : "Noch kein SMTP hinterlegt"}</b><small>{smtp?.configured ? `Absender: ${smtp.from ?? "Standard"}` : "Mails werden protokolliert, aber nur simuliert."}</small></div></div>
        <p className="em-text">Für den echten Versand trägst du beim Hosting (Railway → Variables) diese Werte ein:</p>
        <dl className="em-vars"><div><dt>SMTP_URL</dt><dd>z. B. <code>smtps://benutzer:passwort@smtp.deinanbieter.de:465</code> – den Zugang bekommst du von deinem Mail-Anbieter (z. B. IONOS, Strato, Google Workspace, Brevo).</dd></div><div><dt>SMTP_FROM</dt><dd>z. B. <code>Tanesco Leads &lt;service@tanesco.digital&gt;</code></dd></div><div><dt>APP_URL</dt><dd>wird als Anmeldeadresse in die Mails eingesetzt{smtp?.appUrl ? ` (aktuell ${smtp.appUrl})` : ""}.</dd></div></dl>
        <p className="em-foot">Nach dem Eintragen die Software einmal neu starten. Ob es klappt, zeigt „Testmail an mich“ bei den Vorlagen.</p></section>
    </div>}

    {preview && <div className="side-drawer-backdrop" onClick={() => setPreview(null)} role="presentation"><aside className="side-drawer em-drawer" role="dialog" aria-label="E-Mail-Vorschau" onClick={(event) => event.stopPropagation()}><header className="side-drawer-head"><div><span className="eyebrow">E-MAIL-VORSCHAU</span><h2 className="mt-1 text-base font-semibold">{preview.subject}</h2></div><Button size="icon" variant="ghost" aria-label="Vorschau schließen" onClick={() => setPreview(null)}><X className="h-4 w-4" /></Button></header><div className="side-drawer-body"><div className="em-mail"><dl className="em-mail-meta"><div><dt>An</dt><dd>{preview.recipientEmail}</dd></div><div><dt>Art</dt><dd>{kindOf(preview.kind).label}</dd></div><div><dt>Status</dt><dd><span className="lp-status" style={catPill(statusOf(preview.deliveryStatus).color)}><i />{statusOf(preview.deliveryStatus).label}</span></dd></div></dl><div className="email-preview" dangerouslySetInnerHTML={{ __html: preview.bodyPreview ?? "<p>(kein Inhalt gespeichert)</p>" }} /></div></div></aside></div>}
  </div>;
}

function TemplateCard({ template, from, onSaved }: { template: Template; from: string | null; onSaved: () => void }) {
  const [form, setForm] = useState({ subject: template.subject, bodyHtml: template.bodyHtml, delayDays: String(template.delayDays), active: template.status === "aktiv" });
  useEffect(() => { setForm({ subject: template.subject, bodyHtml: template.bodyHtml, delayDays: String(template.delayDays), active: template.status === "aktiv" }); }, [template.id, template.subject, template.bodyHtml, template.delayDays, template.status]);
  const onError = (error: { message: string }) => toast.error(error.message);
  const update = trpc.leadops.updateEmailTemplate.useMutation({ onSuccess: () => { onSaved(); toast.success("Vorlage gespeichert."); }, onError });
  const reset = trpc.leadops.resetEmailTemplate.useMutation({ onSuccess: () => { onSaved(); toast.success("Standardtext wiederhergestellt."); }, onError });
  const test = trpc.leadops.sendTestEmail.useMutation({ onSuccess: (result) => { onSaved(); toast[result.ok ? "success" : "error"](result.ok ? (result.status === "simuliert" ? "Testmail protokolliert – ohne SMTP nur simuliert." : "Testmail an dich gesendet.") : `Testmail fehlgeschlagen: ${result.note ?? ""}`); }, onError });
  const dirty = form.subject !== template.subject || form.bodyHtml !== template.bodyHtml || Number(form.delayDays) !== template.delayDays || form.active !== (template.status === "aktiv");
  const isWelcome = template.kind === "willkommen";
  const kind = kindOf(String(template.kind)); const KindIcon = isWelcome ? Mail : Clock3;
  const own = audienceOf(template); const forWhom = own === "team" ? "für das ganze Team" : `für ${AUDIENCE_LABEL[(own ?? "kunden") as keyof typeof AUDIENCE_LABEL] ?? "Kunden"}`; // v437
  return <section className="surface-panel em-tpl" aria-label={template.name}>
    <div className="em-tpl-head"><div className="em-tpl-title"><span className="em-tpl-icon" aria-hidden="true"><KindIcon /></span><div><small>{kind.label} {forWhom}{!isWelcome && ` · nach ${template.delayDays} ${template.delayDays === 1 ? "Tag" : "Tagen"}`}</small><h2>{template.name}</h2><p>{isWelcome ? "Geht nur raus, wenn du sie beim Anlegen anhakst (standardmäßig aus)." : "Geht nur raus, wenn die Willkommensmail verschickt wurde und sich der Empfänger bis dahin noch nicht angemeldet hat."}</p></div></div>
      <label className="em-tpl-switch"><Switch checked={form.active} onCheckedChange={(checked) => setForm({ ...form, active: checked })} aria-label="Vorlage aktiv" />{form.active ? "Aktiv" : "Aus"}</label></div>
    <div className="em-tpl-body">
      <div className="em-tpl-form">
        {!isWelcome && <label className="em-tpl-field">Senden nach (Tagen seit Anlegen)<Input type="number" min={1} max={365} className="w-32" value={form.delayDays} onChange={(event) => setForm({ ...form, delayDays: event.target.value })} /></label>}
        <label className="em-tpl-field">Betreff<Input value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value })} /></label>
        <label className="em-tpl-field">Text (einfaches HTML erlaubt)<textarea className="em-code" value={form.bodyHtml} onChange={(event) => setForm({ ...form, bodyHtml: event.target.value })} /></label>
        <div className="em-chips"><span>Platzhalter:</span>{PLACEHOLDERS.map((item) => <button key={item} type="button" className="em-chip" onClick={() => setForm({ ...form, bodyHtml: `${form.bodyHtml} ${item}` })}>{item}</button>)}</div>
        <div className="em-tpl-actions"><Button className="flux-button" disabled={!dirty || update.isPending} onClick={() => update.mutate({ id: template.id, subject: form.subject.trim(), bodyHtml: form.bodyHtml, delayDays: isWelcome ? 0 : Math.max(1, Number(form.delayDays) || 1), status: form.active ? "aktiv" : "entwurf" })}>Speichern</Button><Button variant="outline" disabled={test.isPending} onClick={() => test.mutate({ templateId: template.id })}><Send /> Testmail an mich</Button><Button variant="ghost" disabled={reset.isPending} onClick={async () => { if (await confirmAction("Standardtext wiederherstellen? Deine Änderungen an dieser Vorlage gehen verloren.")) reset.mutate({ id: template.id }); }}><RotateCcw /> Standard</Button></div>
      </div>
      <div className="em-mail" aria-label="Vorschau mit Beispieldaten"><span className="em-mail-label">Vorschau mit Beispieldaten</span><dl className="em-mail-meta"><div><dt>Von</dt><dd>{from ?? "Tanesco Leads"}</dd></div><div><dt>An</dt><dd>{SAMPLE.name} &lt;{SAMPLE.email}&gt;</dd></div><div><dt>Betreff</dt><dd className="em-mail-subject">{render(form.subject)}</dd></div></dl><div className="email-preview" dangerouslySetInnerHTML={{ __html: render(form.bodyHtml) }} /></div>
    </div>
  </section>;
}
