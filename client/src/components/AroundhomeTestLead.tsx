import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { AROUNDHOME_TEST_EMAIL, AROUNDHOME_TEST_NOTE, aroundhomeTestMissing, type AroundhomeTestContact } from "../../../shared/aroundhome";

const field = "h-10 w-full rounded-md border border-white/10 bg-slate-900 px-3 text-sm text-slate-100";
type Contact = Required<{ [K in keyof AroundhomeTestContact]: string }>;
const EMPTY: Contact = { salutation: "", firstName: "", lastName: "", phone: "", postcode: "", city: "", street: "" };
type Result = { ok: boolean; connected: boolean; sent: boolean; status: number; reference: string | null; subid: string; text: string; message: string | null; requestBody: string; responseBody: string };
const pretty = (body: string) => { try { return JSON.stringify(JSON.parse(body), null, 2); } catch { return body; } };

/**
 * v453 – „Testlead an Aroundhome“ im Endpoint (nur bei gespeicherter Aroundhome-Vorlage). Aroundhome hat keine Testumgebung: Der Testlead landet dort echt
 * und könnte an Fachbetriebe gehen. Deshalb nur nach Absprache (Haken – nach jedem Senden wieder aus), mit Kontaktdaten von Hand (am besten die eigenen)
 * und markiert: Sub-ID „TEST-…“ und die Notiz AROUNDHOME_TEST_NOTE. Bei uns entsteht kein Lead.
 * v454: Die E-Mail ist immer test@aroundhome.de (AROUNDHOME_TEST_EMAIL) – so mit Aroundhome abgesprochen; daran erkennt Aroundhome den Testlead.
 */
export default function AroundhomeTestLead({ membershipId, endpointId, unsaved, partnerId }: { membershipId: number; endpointId: number; /** Formular geändert, aber nicht gespeichert – gesendet würde der alte Stand */ unsaved: boolean; /** Projekt-ID des gespeicherten Endpoints */ partnerId: string }) {
  const [contact, setContact] = useState<Contact>(EMPTY);
  const [testPartnerId, setTestPartnerId] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => { box.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }, []);
  const send = trpc.leadops.sendAroundhomeTestLead.useMutation({
    onSuccess: (data) => { setResult(data); setAgreed(false); toast[data.ok ? "success" : "error"](data.ok ? "Testlead ist bei Aroundhome angekommen" : data.sent ? "Aroundhome hat den Testlead nicht angenommen" : "Testlead nicht gesendet"); },
    onError: (error) => toast.error(error.message),
  });
  const set = (key: keyof Contact, value: string) => setContact((current) => ({ ...current, [key]: value }));
  const missing = aroundhomeTestMissing(contact);
  const noPartner = !partnerId && !testPartnerId.trim();
  const blocked = unsaved || noPartner || missing.length > 0 || !agreed || send.isPending;
  const submit = () => send.mutate({ membershipId, id: endpointId, agreed: true, testPartnerId: testPartnerId.trim() || undefined, contact: { salutation: contact.salutation as "" | "Herr" | "Frau", firstName: contact.firstName, lastName: contact.lastName, phone: contact.phone, postcode: contact.postcode, city: contact.city || undefined, street: contact.street || undefined } });
  const copy = () => { if (!result?.message) return; void navigator.clipboard?.writeText(result.message).then(() => toast.success("Kopiert – zum Einfügen in eure Slack-Gruppe mit Aroundhome."), () => toast.error("Kopieren ging nicht.")); };
  const input = (key: keyof Contact, label: string, props: { type?: string; inputMode?: "numeric" | "tel" | "email"; autoComplete?: string; placeholder?: string } = {}) => <label className="text-xs text-slate-300">{label}<Input className={`ig-ah-${key} mt-1`} value={contact[key]} onChange={(event) => set(key, event.target.value)} {...props} /></label>;
  return <div ref={box} className="ig-ah-test mt-4 rounded-lg border border-white/8 p-3 text-xs leading-5 text-slate-200" role="region" aria-label="Testlead an Aroundhome">
    <b className="block text-sm text-slate-100">Testlead an Aroundhome</b>
    <p className="mt-1">Aroundhome hat keine Testumgebung: Der Testlead landet echt bei Aroundhome. Als E-Mail geht immer {AROUNDHOME_TEST_EMAIL} mit – so mit Aroundhome abgesprochen, daran erkennen sie den Testlead. Für Name, Telefon und PLZ deine eigenen Daten eintragen – ruft doch jemand an, erreicht er dich.</p>
    <div className="mt-2 grid gap-2 md:grid-cols-4">
      <label className="text-xs text-slate-300">Anrede<select className={`${field} ig-ah-salutation mt-1`} value={contact.salutation} onChange={(event) => set("salutation", event.target.value)}><option value="">keine</option><option value="Herr">Herr</option><option value="Frau">Frau</option></select></label>
      {input("firstName", "Vorname", { autoComplete: "given-name" })}
      {input("lastName", "Nachname", { autoComplete: "family-name" })}
      <label className="text-xs text-slate-300">E-Mail (fest)<Input className="ig-ah-email mt-1" value={AROUNDHOME_TEST_EMAIL} readOnly aria-readonly="true" title="So mit Aroundhome abgesprochen – daran erkennen sie den Testlead." /></label>
      {input("phone", "Telefon", { type: "tel", inputMode: "tel", autoComplete: "tel" })}
      {input("postcode", "PLZ", { inputMode: "numeric", autoComplete: "postal-code" })}
      {input("city", "Ort (freiwillig)", { autoComplete: "address-level2" })}
      {input("street", "Straße und Nr. (freiwillig)", { autoComplete: "street-address" })}
    </div>
    <label className="mt-2 block text-xs text-slate-300 md:max-w-sm">Test-Projekt-ID (nur, wenn Aroundhome dir eine gegeben hat)<Input className="ig-ah-partner mt-1" inputMode="numeric" value={testPartnerId} placeholder={partnerId ? `leer lassen = ${partnerId} wie oben` : "z. B. 12345"} onChange={(event) => setTestPartnerId(event.target.value.replace(/[^0-9]/g, ""))} /></label>
    <label className="ig-ah-agree mt-3 flex items-start gap-2 text-sm text-slate-100"><input type="checkbox" className="mt-1" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} /><span>Mit Aroundhome abgesprochen – sie nehmen den Testlead heraus.</span></label>
    <p className="ig-ah-marker mt-1 text-slate-400">Bei uns entsteht dabei kein Lead. Markiert mit der E-Mail {AROUNDHOME_TEST_EMAIL}, der Sub-ID „TEST-…“ und der Notiz „{AROUNDHOME_TEST_NOTE}“</p>
    {unsaved && <p className="ig-ah-unsaved mt-2 rounded-md border border-amber-400/25 bg-amber-500/10 px-2 py-1 text-amber-100">Erst speichern – gesendet wird der gespeicherte Stand des Endpoints.</p>}
    {!unsaved && noPartner && <p className="ig-ah-nopartner mt-2 rounded-md border border-amber-400/25 bg-amber-500/10 px-2 py-1 text-amber-100">Ohne Projekt-ID geht kein Testlead raus.</p>}
    <div className="mt-2 flex flex-wrap items-center gap-2"><Button size="sm" className="flux-button ig-ah-send" disabled={blocked} onClick={submit}>{send.isPending ? "Sendet …" : "Testlead senden"}</Button>{missing.length > 0 ? <span className="ig-ah-missing text-slate-400">Fehlt noch: {missing.join(", ")}</span> : !agreed ? <span className="text-slate-400">Erst den Haken setzen.</span> : null}</div>
    {result && <div className={`ig-ah-result mt-3 rounded-md border p-3 ${result.ok ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-100" : "border-red-400/25 bg-red-500/10 text-red-100"}`}>
      <strong className="block">{result.ok ? "Angekommen" : result.sent ? "Nicht angenommen" : "Nicht gesendet"}</strong>
      {!result.ok && <span className="block">{result.text}</span>}
      {result.sent && <span className="ig-ah-ids block">Sub-ID: <b>{result.subid}</b>{result.reference ? <> · Nummer bei Aroundhome: <b>{result.reference}</b></> : null}</span>}
      {result.message && <span className="ig-ah-next mt-2 block">Jetzt Aroundhome Bescheid geben, damit sie ihn herausnehmen.</span>}
      {result.message && <Button size="sm" variant="outline" className="ig-ah-copy mt-1" onClick={copy}>Text für Aroundhome kopieren</Button>}
      {result.sent && <details className="mt-2"><summary className="cursor-pointer opacity-80">Gesendet und Antwort</summary><pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap">{pretty(result.requestBody)}</pre><pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap">{result.responseBody || "(keine Antwort)"}</pre></details>}
    </div>}
  </div>;
}
