/**
 * v515 (Wunsch vom 15.12., 13:29: „kannst du alles bauen ohne dass ich was machen muss?“): Fenster „ergoflix einrichten“ (Kunden → oben rechts).
 * Der Nutzer trägt nur ein: Adresse von ergoflix (vertraulich), Preis je Lead und den Ansprechpartner für den Zugang. Ein Klick legt an, was fehlt:
 * Lead-Kategorien mit allen Feldern, Kunde mit Zugang, je eine Auslieferung (erst aus) und je eine Schnittstelle mit der Vorlage von ergoflix.
 * Danach: Testlead je Sparte senden und – nach dem OK von ergoflix – die Auslieferungen einschalten. Die Schritte stehen in shared/ergoflix-setup.ts.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Copy, Eye, EyeOff, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { ERGOFLIX_COMPANY } from "../../../shared/ergoflix";
import { ergoflixPassword, ergoflixSetupProblem, setupErgoflix, type ErgoflixApi, type ErgoflixSetupResult } from "../../../shared/ergoflix-setup";

const randomInt = (max: number) => { try { const value = new Uint32Array(1); crypto.getRandomValues(value); return value[0] % max; } catch { return Math.floor(Math.random() * max); } };
type TestResult = { ok: boolean; status: number; requestBody: string; responseBody: string };
const DONE_TEXT = { neu: "neu angelegt", da: "war schon da", "geändert": "aktualisiert" } as const;

export default function ErgoflixSetup({ onClose }: { onClose: () => void }) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState({ url: "", price: "", firstName: "", lastName: "", email: "", exclusive: true, welcomeMail: true, activate: false });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((current) => ({ ...current, [key]: value }));
  const [password] = useState(() => ergoflixPassword(randomInt));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ErgoflixSetupResult | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [tests, setTests] = useState<Record<number, TestResult | "läuft">>({});
  const api = useMemo<ErgoflixApi>(() => ({
    listCategories: async () => (await utils.client.leadops.listCategories.query()) as unknown as Awaited<ReturnType<ErgoflixApi["listCategories"]>>,
    createCategoryFromBuilder: async (input) => (await utils.client.leadops.createCategoryFromBuilder.mutate(input as never)) as unknown as { categoryId: number },
    listCategoryFields: async (input) => (await utils.client.leadops.listCategoryFields.query(input)) as unknown as Array<{ fieldKey: string }>,
    addCategoryField: async (input) => utils.client.leadops.addCategoryField.mutate(input),
    listMembers: async () => (await utils.client.leadops.listMembers.query()) as unknown as Awaited<ReturnType<ErgoflixApi["listMembers"]>>,
    createMember: async (input) => (await utils.client.leadops.createMember.mutate(input)) as unknown as { membershipId: number; userId: number },
    listOrders: async () => (await utils.client.leadops.listOrders.query({})) as unknown as Awaited<ReturnType<ErgoflixApi["listOrders"]>>,
    createOrder: async (input) => (await utils.client.leadops.createOrder.mutate(input)) as unknown as { orderId: number; orderNumber: string },
    saveOrderWorkspace: async (input) => utils.client.leadops.saveOrderWorkspace.mutate(input as never),
    setOrderWorkspaceActive: async (input) => utils.client.leadops.setOrderWorkspaceActive.mutate(input),
    getMemberIntegration: async (input) => (await utils.client.leadops.getMemberIntegration.query(input)) as unknown as Awaited<ReturnType<ErgoflixApi["getMemberIntegration"]>>,
    saveDeliveryEndpoint: async (input) => (await utils.client.leadops.saveDeliveryEndpoint.mutate(input as never)) as unknown as { id: number },
  }), [utils]);

  const price = Number(form.price.replace(/\s/g, "").replace(",", "."));
  const run = async () => {
    const problem = ergoflixSetupProblem({ url: form.url, price, contactEmail: form.email, contactFirstName: form.firstName, contactLastName: form.lastName });
    if (problem) { setError(problem); return; }
    setBusy(true); setError(null);
    try {
      const done = await setupErgoflix(api, { url: form.url, price, contactEmail: form.email, contactFirstName: form.firstName, contactLastName: form.lastName, exclusive: form.exclusive, password, welcomeMail: form.welcomeMail, activate: form.activate });
      setResult(done); toast.success("ergoflix ist eingerichtet.");
      void utils.invalidate();
    } catch (problemAfter) { setError(problemAfter instanceof Error ? problemAfter.message : String(problemAfter)); }
    finally { setBusy(false); }
  };
  const sendTest = async (endpointId: number) => {
    if (!result) return;
    setTests((current) => ({ ...current, [endpointId]: "läuft" }));
    try { const answer = await utils.client.leadops.testDeliveryEndpoint.mutate({ membershipId: result.membershipId, id: endpointId }); setTests((current) => ({ ...current, [endpointId]: { ok: answer.ok, status: answer.status, requestBody: answer.requestBody ?? "", responseBody: answer.responseBody ?? "" } })); }
    catch (problem) { setTests((current) => ({ ...current, [endpointId]: { ok: false, status: 0, requestBody: "", responseBody: problem instanceof Error ? problem.message : String(problem) } })); }
  };
  const switchOrders = async (active: boolean) => {
    if (!result) return;
    try { for (const order of result.orders) await utils.client.leadops.setOrderWorkspaceActive.mutate({ orderId: order.id, active }); setResult({ ...result, orders: result.orders.map((order) => ({ ...order, active })) }); toast.success(active ? "Auslieferungen an ergoflix laufen – neue Leads gehen jetzt raus." : "Auslieferungen an ergoflix sind aus."); void utils.invalidate(); }
    catch (problem) { toast.error(problem instanceof Error ? problem.message : String(problem)); }
  };
  const copyPassword = () => { void navigator.clipboard?.writeText(password).then(() => toast.success("Passwort kopiert."), () => toast.error("Kopieren ging nicht.")); };
  const allActive = Boolean(result?.orders.length) && result!.orders.every((order) => order.active);
  const label = "text-xs text-slate-300";

  return <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 px-4 py-6" onClick={onClose}><section className="surface-panel ig-dialog ef-setup mx-auto w-full max-w-3xl p-6" role="dialog" aria-modal="true" aria-labelledby="ef-setup-title" onClick={(event) => event.stopPropagation()}>
    <div className="flex items-start justify-between gap-3"><div><span className="eyebrow">KUNDE EINRICHTEN</span><h2 id="ef-setup-title" className="mt-1 text-lg text-slate-100">ergoflix einrichten</h2><p className="mt-1 max-w-2xl text-sm text-slate-400">Ein Klick legt alles an, was für ergoflix fehlt: die Lead-Kategorien „Elektrorollstühle“ und „Rollatoren“ mit allen Feldern, den Kunden „{ERGOFLIX_COMPANY}“ mit Zugang, je eine Auslieferung und je eine Schnittstelle – mit genau den Feldnamen und Formaten von ergoflix. Was schon da ist, nimmt die Software und legt es nicht doppelt an.</p></div><Button variant="ghost" size="sm" aria-label="Schließen" onClick={onClose}><X /></Button></div>

    {!result && <div className="mt-4 grid gap-4">
      <label className={label}>Adresse von ergoflix (aus ihrer Beschreibung)<Input className="ef-url mt-1" type="url" inputMode="url" autoComplete="off" spellCheck={false} value={form.url} placeholder="https://…" onChange={(event) => set("url", event.target.value)} /><span className="mt-1 block text-[11px] text-slate-500">Vertraulich – steht nur in der Schnittstelle, nirgends sonst.</span></label>
      <div className="grid gap-3 md:grid-cols-[180px_1fr]">
        <label className={label}>Preis je Lead (€)<Input className="ef-price mt-1" inputMode="decimal" value={form.price} placeholder="z. B. 45" onChange={(event) => set("price", event.target.value)} /></label>
        <div className="grid gap-1"><span className={label}>Ansprechpartner bei ergoflix – bekommt den Zugang zum Reklamieren</span><div className="grid gap-2 sm:grid-cols-3"><Input className="ef-first" autoComplete="off" value={form.firstName} placeholder="Vorname" aria-label="Vorname" onChange={(event) => set("firstName", event.target.value)} /><Input className="ef-last" autoComplete="off" value={form.lastName} placeholder="Nachname" aria-label="Nachname" onChange={(event) => set("lastName", event.target.value)} /><Input className="ef-mail" type="email" autoComplete="off" value={form.email} placeholder="E-Mail" aria-label="E-Mail" onChange={(event) => set("email", event.target.value)} /></div></div>
      </div>
      <div className="grid gap-2 md:grid-cols-3">
        <label className="ef-check flex items-start gap-2 rounded-lg border border-white/8 p-3 text-sm text-slate-200"><input type="checkbox" className="mt-1" checked={form.exclusive} onChange={(event) => set("exclusive", event.target.checked)} /><span>Exklusiv<span className="mt-0.5 block text-xs text-slate-400">ergoflix bekommt die Leads allein („exclusive“: true).</span></span></label>
        <label className="ef-check flex items-start gap-2 rounded-lg border border-white/8 p-3 text-sm text-slate-200"><input type="checkbox" className="mt-1" checked={form.welcomeMail} onChange={(event) => set("welcomeMail", event.target.checked)} /><span>Zugang per Mail schicken<span className="mt-0.5 block text-xs text-slate-400">Willkommensmail mit Anmeldung an den Ansprechpartner (nur bei einem neuen Kunden).</span></span></label>
        <label className="ef-check flex items-start gap-2 rounded-lg border border-white/8 p-3 text-sm text-slate-200"><input type="checkbox" className="mt-1" checked={form.activate} onChange={(event) => set("activate", event.target.checked)} /><span>Gleich einschalten<span className="mt-0.5 block text-xs text-slate-400">Sonst bleiben die Auslieferungen aus, bis ergoflix den Testlead geprüft hat.</span></span></label>
      </div>
      {error && <p className="ef-error rounded-md border border-red-400/25 bg-red-500/10 px-3 py-2 text-sm text-red-100" role="alert">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={onClose}>Abbrechen</Button><Button className="flux-button ef-run" disabled={busy} onClick={() => void run()}>{busy ? "Wird eingerichtet …" : "Alles einrichten"}</Button></div>
    </div>}

    {result && <div className="mt-4 grid gap-4">
      <ul className="ef-steps grid gap-1.5">{result.steps.map((step) => <li key={step.what} className="flex items-start gap-2 text-sm text-slate-200"><Check className="mt-0.5 h-4 w-4 flex-none text-emerald-400" aria-hidden="true" /><span>{step.what} <span className="text-slate-500">– {DONE_TEXT[step.done]}</span></span></li>)}</ul>
      {result.createdMember && <div className="ef-access rounded-lg border border-white/8 p-3 text-sm text-slate-200"><b className="block">Zugang für ergoflix</b><span className="mt-1 block text-slate-400">Anmeldung mit {form.email.trim().toLowerCase()}. {form.welcomeMail ? "Die Willkommensmail mit dem Zugang ist raus." : "Bitte das Passwort getrennt von der Mail an ergoflix schicken."}</span><span className="mt-2 flex flex-wrap items-center gap-2"><code className="ef-password rounded bg-black/30 px-2 py-1 font-mono text-xs">{showPassword ? password : "••••••••••••••••"}</code><Button size="sm" variant="ghost" onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff /> : <Eye />}{showPassword ? "Verbergen" : "Zeigen"}</Button><Button size="sm" variant="ghost" onClick={copyPassword}><Copy />Kopieren</Button></span><span className="mt-1 block text-[11px] text-slate-500">Das Passwort zeigt die Software nur jetzt. Später: beim Kunden „Passwort zurücksetzen“.</span></div>}
      <div className="ef-tests rounded-lg border border-white/8 p-3"><b className="block text-sm text-slate-100">1. Testlead an ergoflix</b><span className="mt-1 block text-xs text-slate-400">Geht an die Adresse von ergoflix – mit Beispielwerten (Größe 175, Gewicht 80, Geburtsdatum 14.03.1952, Ja/Nein). Er heißt „TEST-…“ und wird nicht berechnet.</span>
        <div className="mt-2 grid gap-2">{result.endpoints.map((endpoint) => { const category = result.categories.find((item) => item.id === endpoint.categoryId); const test = tests[endpoint.id]; return <div key={endpoint.id} className="ef-test rounded-md border border-white/8 p-2 text-xs"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm text-slate-200">{category?.name ?? "Schnittstelle"}</span><Button size="sm" variant="outline" disabled={test === "läuft"} onClick={() => void sendTest(endpoint.id)}><Send />{test === "läuft" ? "Wird gesendet …" : test ? "Noch einmal senden" : "Testlead senden"}</Button></div>{test && test !== "läuft" && <div className={`mt-2 rounded-md border px-2 py-1.5 ${test.ok ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-100" : "border-red-400/25 bg-red-500/10 text-red-100"}`}><b>{test.ok ? `Angekommen (HTTP ${test.status})` : `Nicht angekommen${test.status ? ` (HTTP ${test.status})` : ""}`}</b>{!test.ok && test.responseBody && <span className="mt-0.5 block opacity-80">{test.responseBody.slice(0, 300)}</span>}{test.requestBody && <details className="mt-1"><summary className="cursor-pointer opacity-80">Gesendet</summary><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap">{(() => { try { return JSON.stringify(JSON.parse(test.requestBody), null, 2); } catch { return test.requestBody; } })()}</pre></details>}</div>}</div>; })}</div>
      </div>
      <div className="ef-live rounded-lg border border-white/8 p-3"><b className="block text-sm text-slate-100">2. Nach dem OK von ergoflix: Auslieferungen einschalten</b><span className="mt-1 block text-xs text-slate-400">{allActive ? "Die Auslieferungen laufen: Jeder neue Lead dieser Kategorien geht sofort an ergoflix. Bei Leadfy ergoflix abstellen, damit nichts doppelt ankommt." : "Noch aus: Es geht kein echter Lead an ergoflix. Einschalten, sobald ergoflix den Testlead bestätigt hat."}</span><div className="mt-2 flex flex-wrap gap-2"><Button size="sm" className={allActive ? undefined : "flux-button"} variant={allActive ? "outline" : undefined} onClick={() => void switchOrders(!allActive)}>{allActive ? "Auslieferungen ausschalten" : "Auslieferungen einschalten"}</Button><Button size="sm" variant="ghost" onClick={() => window.location.assign(`/?page=Kunden&member=${result.membershipId}`)}>Zum Kunden</Button></div></div>
      <p className="ef-leads text-xs text-slate-400">Damit Leads ankommen: Die Anfragen müssen in diesen Kategorien bei uns landen – zum Beispiel über die Facebook-Formulare (Einstellungen → Meta) oder einen Lieferanten. Fehlt einem Lead eine Angabe, geht das Feld leer raus. Kommt ein Lead bei ergoflix nicht an, versucht es die Software dreimal im Abstand von 5 Minuten; danach steht er unter „API-Fehler“.</p>
      <div className="flex justify-end"><Button variant="outline" onClick={onClose}>Fertig</Button></div>
    </div>}
  </section></div>;
}
