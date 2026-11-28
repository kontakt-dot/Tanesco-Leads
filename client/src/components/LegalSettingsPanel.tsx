import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { ArrowRight, Receipt, Save, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

export default function LegalSettingsPanel() {
  const configuration = trpc.leadops.getTenantSettings.useQuery(undefined, { retry: false });
  const [emailFooterHtml, setEmailFooterHtml] = useState("");
  useEffect(() => { const settings = configuration.data?.settings; if (!settings) return; setEmailFooterHtml(settings.emailFooterHtml ?? ""); }, [configuration.data]);
  const update = trpc.leadops.updateTenantSettings.useMutation({ onSuccess: () => { configuration.refetch(); toast.success("Rechtlicher Fußtext gespeichert."); }, onError: (error) => toast.error(error.message) });
  // Kürzel und Steuersatz werden seit Version 393 unter Rechnungen → Einstellungen gepflegt; hier gehen die gespeicherten Werte unverändert mit.
  const save = () => { const settings = configuration.data?.settings; update.mutate({ invoicePrefix: settings?.invoicePrefix ?? "RE", vatRate: Number(settings?.vatRate ?? 19), emailFooterHtml: emailFooterHtml.trim() || null }); };
  return <><header className="page-intro compact"><div><span className="eyebrow">EINSTELLUNGEN</span><h1>Rechnung & Rechtliches</h1><p>Der rechtliche Fußtext deiner E-Mails. Alles für Rechnungen steht jetzt unter Rechnungen → Einstellungen.</p></div><Button className="flux-button" onClick={save} disabled={update.isPending || !configuration.data}><Save /> Speichern</Button></header><section className="grid gap-4 xl:grid-cols-2"><section className="surface-panel operations-panel"><div className="panel-title"><div><h2>Rechnungen</h2><p>Firmenangaben, Steuernummer, Bank, Nummernkreis, Zahlungsziel, Texte und lexoffice stellst du direkt bei den Rechnungen ein – an einer Stelle.</p></div><Receipt className="h-5 w-5 text-violet-300"/></div><div className="mt-5 grid gap-2 text-sm text-slate-400"><p>Aktuell: Nummern beginnen mit <b>{configuration.data?.settings?.invoicePrefix ?? "RE"}</b>, Steuersatz <b>{String(configuration.data?.settings?.vatRate ?? "19").replace(".00", "").replace(".", ",")} %</b>.</p><div><Button variant="outline" onClick={() => window.location.assign("/?page=Rechnungen&view=einstellungen")}>Zu den Rechnungs-Einstellungen <ArrowRight /></Button></div></div></section><section className="surface-panel operations-panel"><div className="panel-title"><div><h2>Rechtlicher Fußtext der E-Mails</h2><p>Steht unter den E-Mails der Software – zum Beispiel Firmenangaben und Impressum.</p></div><ShieldCheck className="h-5 w-5 text-emerald-300"/></div><label className="mt-5 block text-xs text-slate-400">Fußtext (HTML erlaubt)<Textarea className="mt-2 min-h-44 bg-slate-900/60" value={emailFooterHtml} onChange={(event) => setEmailFooterHtml(event.target.value)} placeholder="&lt;p&gt;Deine rechtlichen Angaben&lt;/p&gt;"/></label><p className="mt-3 text-xs text-slate-500">Trag hier nur geprüfte Firmen- und Rechtsangaben ein.</p></section></section></>;
}
