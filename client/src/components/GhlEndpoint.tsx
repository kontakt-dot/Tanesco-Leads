import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { useState } from "react";
import { toast } from "sonner";
import ReclaimLog from "@/components/ReclaimLog"; // v565
import { GHL, GHL_DEFAULT, ghlConfigOf, ghlFixedSuggestions, ghlLeadNumberField, ghlMappingAnswers, ghlReclaimBlock, ghlSuggestFor, ghlTemplateWith, type GhlConfig, type GhlField } from "../../../shared/gohighlevel";

/**
 * v519 – Vorlage „GoHighLevel“ im Editor der Schnittstelle (Plan vom 14.12.: Hyper Energie Solutions; Wunsch vom 16.12.: „ich will jetzt Hyper Energie verknüpfen“).
 * Location-ID und Schlüssel eintragen → speichern → „Verbindung prüfen“ lädt Pipelines, Phasen und Felder bei GoHighLevel → Pipeline, Phase und Felder wählen
 * (die Software schlägt vor) → speichern → „Testlead senden“. Darunter der Block für den Rückweg der Dubletten (Custom Webhook bei GoHighLevel).
 */
type Check = { ok: boolean; status: number; problem: string | null; location: { id: string; name: string } | null; pipelines: Array<{ id: string; name: string; stages: Array<{ id: string; name: string }> }>; fields: GhlField[]; answers: Array<{ key: string; label: string }> };
const select = "h-9 w-full rounded-md border border-white/10 bg-slate-900 px-2 text-xs text-slate-100";

export function ghlPipelineGuess(pipelines: Check["pipelines"]) { return pipelines.find((pipeline) => /lead\s*-?\s*eingang/i.test(pipeline.name)) ?? pipelines[0] ?? null; }

/** v565: Zuordnungen, deren Angabe es nicht mehr gibt (nur, wenn die Prüfung Angaben geliefert hat) */
export function ghlStaleKeys(config: Pick<GhlConfig, "fields">, check: Pick<Check, "answers">): string[] {
  if (!check.answers.length) return [];
  const keys = new Set(ghlMappingAnswers(check.answers).map((answer) => answer.key));
  return Object.keys(config.fields ?? {}).filter((key) => !keys.has(key));
}
/** v565: Welche Angabe ein Feld beim Käufer wirklich füllt – wählen zwei Angaben dasselbe Feld, zählt die erste (wie beim Senden) */
export function ghlFieldWinners(config: Pick<GhlConfig, "fields" | "lead_number_field">): Map<string, string> {
  const winners = new Map<string, string>();
  for (const [key, id] of Object.entries(config.fields ?? {})) if (id && id !== config.lead_number_field && !winners.has(id)) winners.set(id, key);
  return winners;
}
/** v565: Ist der Stand im Kasten anders als gespeichert? (Pipeline, Phase, Lead-Nummer, Felder, feste Werte, Tags, Schalter) */
export function ghlUnsaved(config: GhlConfig, saved: GhlConfig | null): boolean {
  if (!saved) return true;
  const sorted = (value: Record<string, string> | undefined) => JSON.stringify(Object.entries(value ?? {}).filter(([, item]) => item).sort(([a], [b]) => a.localeCompare(b)));
  return config.pipeline_id !== saved.pipeline_id || config.stage_id !== saved.stage_id || config.lead_number_field !== saved.lead_number_field || sorted(config.fields) !== sorted(saved.fields)
    || sorted(config.fixed) !== sorted(saved.fixed) || config.tags.join(",") !== saved.tags.join(",") || config.dublette_pruefen !== saved.dublette_pruefen || config.notiz !== saved.notiz;
}
/** Nach „Verbindung prüfen“: was noch nicht gewählt ist, vorschlagen (Pipeline „Lead Eingang“, erste Phase, Feld „Tanesco Lead Nummer“, Felder mit gleichem Namen). */
export function ghlWithSuggestions(config: GhlConfig, check: Pick<Check, "pipelines" | "fields" | "answers" | "location">): Partial<GhlConfig> {
  const patch: Partial<GhlConfig> = {}; const names = { ...(config.names ?? {}) };
  if (check.location?.name) names.location = check.location.name;
  const pipeline = check.pipelines.find((item) => item.id === config.pipeline_id) ?? (config.pipeline_id ? null : ghlPipelineGuess(check.pipelines));
  if (pipeline && !config.pipeline_id) { patch.pipeline_id = pipeline.id; names.pipeline = pipeline.name; }
  const stages = pipeline?.stages ?? [];
  if (pipeline && (!config.stage_id || !stages.some((stage) => stage.id === config.stage_id)) && stages[0]) { patch.stage_id = stages[0].id; names.stage = stages[0].name; }
  if (!config.lead_number_field) { const field = ghlLeadNumberField(check.fields); if (field) { patch.lead_number_field = field.id; names.lead_number_field = field.name; names.lead_number_key = field.fieldKey; } }
  const fields = { ...config.fields }; let added = 0; const numberField = patch.lead_number_field ?? config.lead_number_field;
  // v527: auch PLZ und Straße (→ „zip_code“, „street_no“) und bekannte andere Namen („umsetzung“ → „installationszeitraum“); jedes Feld nur einmal
  const used = new Set(Object.values(fields).filter(Boolean));
  for (const answer of ghlMappingAnswers(check.answers)) { if (fields[answer.key]) continue; const field = ghlSuggestFor(answer.key, answer.label, check.fields); if (field && field.id !== numberField && !used.has(field.id)) { fields[answer.key] = field.id; used.add(field.id); added += 1; } }
  // v565: Zuordnungen zu Angaben, die es in der Liste nicht mehr gibt (z. B. affili_id, leadtyp – am 21.12. abbestellt), fallen weg – sie gingen sonst unsichtbar weiter raus
  const stale = ghlStaleKeys(config, check); for (const key of stale) delete fields[key];
  if (added || stale.length) patch.fields = fields;
  // v527: feste Werte („telefonischqualifiziert“ = „ja“, „anfragenart“ = „privat“) – nur beim ersten Mal; danach bleibt, was gewählt oder entfernt wurde
  if (config.fixed === undefined) { const fixed = Object.fromEntries(Object.entries(ghlFixedSuggestions(check.fields)).filter(([id]) => id !== numberField && !used.has(id))); if (Object.keys(fixed).length) patch.fixed = fixed; }
  patch.names = names;
  return patch;
}

export default function GhlEndpoint({ membershipId, endpointId, template, savedTemplate, onTemplate, keySaved, keyValue, keyOwnPassword, onKey, keyUnsaved, appBase }: { membershipId: number; endpointId: number; template: string; savedTemplate: string; onTemplate: (next: string) => void; keySaved: boolean; keyValue: string; keyOwnPassword: boolean; onKey: (raw: string) => void; keyUnsaved: boolean; appBase: string }) {
  const config = ghlConfigOf(template) ?? GHL_DEFAULT;
  const saved = ghlConfigOf(savedTemplate);
  const patch = (next: Partial<GhlConfig>) => onTemplate(ghlTemplateWith(template, next));
  const [check, setCheck] = useState<Check | null>(null);
  const [dropped, setDropped] = useState<string[]>([]); // v565: beim Prüfen entfernte alte Zuordnungen
  const run = trpc.leadops.checkGhlEndpoint.useMutation({
    onSuccess: (result) => { setCheck(result); if (result.ok) { const stale = ghlStaleKeys(config, result); setDropped(stale); const next = ghlWithSuggestions(config, result); onTemplate(ghlTemplateWith(template, next)); toast.success(`Verbunden mit „${result.location?.name || config.location_id}“ – Pipeline, Phase und Felder prüfen, dann speichern.`); } else toast.error(result.problem ?? `GoHighLevel: HTTP ${result.status}`); },
    onError: (error) => toast.error(error.message),
  });
  // Wunsch vom 16.12., 19:00 (Hyper): nur Dubletten, nur innerhalb eines Tages – beim Rückweg steht, was bei diesem Käufer gerade gilt (Reiter „Reklamation“)
  const detail = trpc.leadops.getMemberDetail.useQuery({ membershipId }, { retry: false });
  const claimRule = (() => {
    const data = detail.data; if (!data) return null;
    const excluded = Array.isArray(data.settings.excludedClaimReasonIds) ? (data.settings.excludedClaimReasonIds as unknown[]).map(Number) : [];
    const allowed = data.reasons.filter((reason) => reason.active !== false && !excluded.includes(reason.id)).map((reason) => reason.name);
    const hours = Number(data.settings.reclamationPeriodHours ?? 24);
    return { hours, days: hours >= 24 && hours % 24 === 0 ? hours / 24 : null, allowed, auto: Boolean(data.settings.autoAcceptApiClaims) };
  })();
  // „Verbindung prüfen“ nimmt den gespeicherten Stand: Location-ID oder Schlüssel geändert → erst speichern
  const locationUnsaved = !saved || saved.location_id !== config.location_id;
  const canCheck = endpointId > 0 && !locationUnsaved && !keyUnsaved && (keySaved || Boolean(keyValue));
  const pipeline = check?.pipelines.find((item) => item.id === config.pipeline_id) ?? null;
  const fieldName = (id: string) => check?.fields.find((field) => field.id === id)?.name;
  const reclaim = ghlReclaimBlock(appBase, config.names?.lead_number_key);
  const copy = (value: string, what: string) => { void navigator.clipboard?.writeText(value).then(() => toast.success(`${what} kopiert.`), () => toast.error("Kopieren ging nicht.")); };
  const mapped = Object.values(config.fields).filter(Boolean).length;
  const fixed = config.fixed ?? {}; const fixedCount = Object.values(fixed).filter((value) => value.trim()).length; // v527
  const mapList = check ? ghlMappingAnswers(check.answers) : [];
  const winners = ghlFieldWinners(config); // v565: zwei Angaben auf demselben Feld – nur die erste geht raus
  return <div className="ig-ghl-note mt-2 rounded-md border border-cyan-400/20 bg-cyan-500/[.06] p-3 text-xs leading-5 text-slate-200">
    <b className="block text-slate-100">GoHighLevel-Vorlage: Kontakt, Karte in der Pipeline und Notiz baut die Software selbst.</b>
    Je Lead fragt die Software zuerst, ob es die E-Mail-Adresse oder Telefonnummer beim Käufer schon gibt. Wenn ja, wird nichts angelegt und der Lead ist kostenlos („Dublette“). Sonst legt sie den Kontakt an (Name, Telefon, E-Mail, Anschrift, Quelle „{GHL.source}“, Tags, unsere Lead-Nummer und die zugeordneten Angaben), dann die Karte in der gewählten Pipeline und Phase und eine Notiz mit allen Angaben. Beim Käufer wird nie etwas überschrieben. Nie dabei: Aufnahme, Gespräch, Agent und Einwilligung. Auch nie dabei: das Freitextfeld „Info“ vom Dialer (Notizen aus dem Gespräch).
    <div className="ig-ghl-fields mt-2 grid gap-2 md:grid-cols-2">
      <label className="text-xs text-slate-300">Location-ID (Sub-Account des Käufers)<Input className="ig-ghl-location mt-1" value={config.location_id} placeholder="aus GoHighLevel: Einstellungen → Unternehmensprofil" spellCheck={false} autoComplete="off" aria-invalid={!config.location_id || undefined} onChange={(event) => patch({ location_id: event.target.value.trim() })} /></label>
      <label className="text-xs text-slate-300">Schlüssel der Private Integration<Input className="ig-ghl-key mt-1" type="password" title="Den Schlüssel selbst eintippen – nie in einen Chat oder eine Mail. Gespeichert steht er nur verdeckt da; zum Ändern neu eintippen." aria-invalid={keyOwnPassword || (!keySaved && !keyValue) || undefined} value={keySaved ? "" : keyValue} placeholder={keySaved ? "gespeichert – zum Ändern neu eintippen" : "beginnt mit pit-"} onChange={(event) => onKey(event.target.value)} /></label>
      <label className="text-xs text-slate-300">Tags (mit Komma getrennt)<Input className="ig-ghl-tags mt-1" value={config.tags.join(", ")} placeholder="Tanesco" onChange={(event) => patch({ tags: event.target.value.split(",").map((tag) => tag.trim()).filter(Boolean) })} /><span className="mt-0.5 block text-[11px] text-slate-500">Dazu kommt immer die Kategorie, beim Testlead „Test“.</span></label>
      <div className="grid gap-1 text-xs text-slate-300">
        <label className="flex items-center gap-2"><input type="checkbox" className="ig-ghl-dup" checked={config.dublette_pruefen} onChange={(event) => patch({ dublette_pruefen: event.target.checked })} />Vorher auf Dublette prüfen (E-Mail oder Telefon schon da?)</label>
        <label className="flex items-center gap-2"><input type="checkbox" className="ig-ghl-notiz" checked={config.notiz} onChange={(event) => patch({ notiz: event.target.checked })} />Notiz mit allen Angaben</label>
      </div>
    </div>
    {keyOwnPassword && <span className="ig-ghl-key-own mt-2 block rounded-md border border-red-400/25 bg-red-500/10 px-2 py-1 text-red-200">Im Feld „Schlüssel“ steht dein Passwort für diese Software – das hat der Browser eingesetzt. Bitte den Schlüssel von GoHighLevel neu eintippen und speichern.</span>}
    <div className="ig-ghl-check mt-3 flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant="outline" className="ig-ghl-check-button" disabled={!canCheck || run.isPending} onClick={() => run.mutate({ membershipId, id: endpointId })}>{run.isPending ? "Prüft die Verbindung …" : "Verbindung prüfen"}</Button>
      <span className="text-slate-400">{endpointId === 0 ? "Erst speichern – dann „Verbindung prüfen“. Dabei wird bei GoHighLevel nichts angelegt." : locationUnsaved || keyUnsaved ? "Location-ID oder Schlüssel geändert – erst speichern, dann prüfen." : !keySaved && !keyValue ? "Erst den Schlüssel eintragen und speichern." : "Prüft Schlüssel und Location-ID und lädt Pipelines und Felder. Dabei wird nichts angelegt."}</span>
    </div>
    {check && !check.ok && <span className="ig-ghl-problem mt-2 block rounded-md border border-red-400/25 bg-red-500/10 px-2 py-1 text-red-200">{check.problem ?? `GoHighLevel hat mit HTTP ${check.status} geantwortet.`}</span>}
    {check?.ok && <div className="ig-ghl-picks mt-2 grid gap-2">
      <span className="ig-ghl-connected block rounded-md border border-emerald-400/25 bg-emerald-500/10 px-2 py-1 text-emerald-100">Verbunden mit „{check.location?.name || config.location_id}“ – {check.pipelines.length} {check.pipelines.length === 1 ? "Pipeline" : "Pipelines"}, {check.fields.length} Felder am Kontakt.</span>
      <div className="grid gap-2 md:grid-cols-3">
        <label className="text-xs text-slate-300">Pipeline für neue Leads<select className={`${select} ig-ghl-pipeline mt-1`} value={config.pipeline_id} onChange={(event) => { const next = check.pipelines.find((item) => item.id === event.target.value); patch({ pipeline_id: event.target.value, stage_id: next?.stages[0]?.id ?? "", names: { ...config.names, pipeline: next?.name, stage: next?.stages[0]?.name } }); }}><option value="">Pipeline wählen …</option>{check.pipelines.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="text-xs text-slate-300">Phase<select className={`${select} ig-ghl-stage mt-1`} value={config.stage_id} onChange={(event) => patch({ stage_id: event.target.value, names: { ...config.names, stage: pipeline?.stages.find((stage) => stage.id === event.target.value)?.name } })}><option value="">Phase wählen …</option>{(pipeline?.stages ?? []).map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}</select></label>
        <label className="text-xs text-slate-300">Feld für unsere Lead-Nummer<select className={`${select} ig-ghl-number mt-1`} value={config.lead_number_field} onChange={(event) => { const field = check.fields.find((item) => item.id === event.target.value); patch({ lead_number_field: event.target.value, names: { ...config.names, lead_number_field: field?.name, lead_number_key: field?.fieldKey } }); }}><option value="">– keins –</option>{check.fields.map((field) => <option key={field.id} value={field.id}>{field.name}</option>)}</select></label>
      </div>
      {!config.lead_number_field && <span className="ig-ghl-number-missing block rounded-md border border-amber-400/25 bg-amber-500/10 px-2 py-1 text-amber-100">Ohne Feld für die Lead-Nummer findet der Rückweg für Dubletten den Lead nicht. Bei GoHighLevel am Kontakt ein Feld dafür anlegen (Einzelne Zeile, z. B. „Tanesco Lead Nummer“ oder „T Lead Nummer“) und noch einmal prüfen – oder hier ein vorhandenes Feld wählen.</span>}
      {/* v565: erst nach „Speichern“ gilt die neue Zuordnung – auch für den Testlead (am 28.12. ging der Testlead mit dem alten Stand raus) */}
      {ghlUnsaved(config, saved) && <span className="ig-ghl-unsaved block rounded-md border border-amber-400/25 bg-amber-500/10 px-2 py-1 text-amber-100">Noch nicht gespeichert: Pipeline, Phase und Felder gelten erst nach „Speichern“ – auch für den Testlead.</span>}
      {dropped.length > 0 && <span className="ig-ghl-dropped block rounded-md border border-white/10 px-2 py-1 text-slate-300">Alte Zuordnungen entfernt – diese Angaben gibt es nicht mehr: {dropped.join(", ")}. Nach „Speichern“ gehen sie nicht mehr raus.</span>}
      {mapList.length > 0 && <details className="ig-ghl-map" open>
        <summary className="cursor-pointer text-slate-100"><b>Angaben zu Feldern beim Käufer</b> – {mapList.filter((answer) => config.fields[answer.key]).length} von {mapList.length} zugeordnet</summary>
        <span className="ig-ghl-map-hint mt-1 block text-slate-400">{config.notiz ? "Was kein eigenes Feld hat, steht trotzdem in der Notiz." : "Ohne Notiz geht nur mit, was hier ein eigenes Feld hat."} PLZ, Straße und Ort stehen sowieso in der Anschrift am Kontakt – hier auf Wunsch zusätzlich in eigenen Feldern (z. B. „zip_code“, „street_no“). Vorgeschlagen werden Felder mit gleichem Namen.</span>
        <div className="mt-1 grid gap-1">{mapList.map((answer) => <label key={answer.key} className="ig-ghl-map-row grid items-center gap-1 md:grid-cols-[1fr_1fr]"><span className="text-slate-200">{answer.label}{answer.key.startsWith("@") ? null : <span className="text-slate-500"> ({answer.key})</span>}</span><select className={`${select} ig-ghl-field`} aria-label={`Feld bei GoHighLevel für „${answer.label}“`} value={config.fields[answer.key] ?? ""} onChange={(event) => { const fields = { ...config.fields }; if (event.target.value) fields[answer.key] = event.target.value; else delete fields[answer.key]; patch({ fields }); }}><option value="">{answer.key.startsWith("@") ? "– nur in der Anschrift –" : config.notiz ? "– nur in der Notiz –" : "– nicht senden –"}</option>{check.fields.map((field) => <option key={field.id} value={field.id}>{field.name}</option>)}</select>{(() => { const id = config.fields[answer.key]; const winner = id ? winners.get(id) : undefined; if (!id || !winner || winner === answer.key) return null; const other = mapList.find((item) => item.key === winner)?.label ?? winner; return <span className="ig-ghl-map-taken text-amber-200 md:col-start-2">Geht so nicht raus: „{other}“ füllt dieses Feld schon. Bitte ein anderes Feld wählen oder „{config.notiz ? "nur in der Notiz" : "nicht senden"}“.</span>; })()}</label>)}</div>
      </details>}
      <details className="ig-ghl-fixed" open>
        <summary className="cursor-pointer text-slate-100"><b>Feste Werte</b> – {fixedCount === 0 ? "keine" : `${fixedCount} ${fixedCount === 1 ? "Feld" : "Felder"}`}, bei jedem Lead gleich</summary>
        <span className="mt-1 block text-slate-400">Zum Beispiel „telefonischqualifiziert“ = „ja“ oder „anfragenart“ = „privat“. Bekommt ein Feld schon eine Angabe des Leads, bleibt es bei der Angabe.</span>
        <div className="mt-1 grid gap-1">
          {Object.entries(fixed).map(([id, value]) => { const name = check.fields.find((field) => field.id === id)?.name ?? id; return <div key={id} className="ig-ghl-fixed-row grid items-center gap-1 md:grid-cols-[1fr_1fr_auto]"><span className="text-slate-200">{name}</span><Input className="ig-ghl-fixed-value h-9" aria-label={`Fester Wert für „${name}“`} value={value} placeholder="Wert eintragen" aria-invalid={!value.trim() || undefined} onChange={(event) => patch({ fixed: { ...fixed, [id]: event.target.value } })} /><Button type="button" size="sm" variant="ghost" className="ig-ghl-fixed-remove" onClick={() => { const next = { ...fixed }; delete next[id]; patch({ fixed: next }); }}>Entfernen</Button></div>; })}
          <label className="grid items-center gap-1 md:grid-cols-[1fr_1fr_auto]"><span className="text-slate-400">Festen Wert hinzufügen</span><select className={`${select} ig-ghl-fixed-add`} aria-label="Feld für einen festen Wert" value="" onChange={(event) => { if (event.target.value) patch({ fixed: { ...fixed, [event.target.value]: "" } }); }}><option value="">Feld wählen …</option>{check.fields.filter((field) => !(field.id in fixed) && field.id !== config.lead_number_field).map((field) => <option key={field.id} value={field.id}>{field.name}</option>)}</select></label>
        </div>
      </details>
    </div>}
    {!check?.ok && <span className="ig-ghl-saved mt-2 block text-slate-300">{config.pipeline_id && config.stage_id ? <>Neue Leads gehen in „{config.names?.pipeline ?? "Pipeline"}“ → „{config.names?.stage ?? "Phase"}“{config.lead_number_field ? <>, unsere Lead-Nummer in „{config.names?.lead_number_field ?? fieldName(config.lead_number_field) ?? "Feld"}“</> : null}{mapped ? `, ${mapped} ${mapped === 1 ? "Angabe" : "Angaben"} in eigenen Feldern` : ""}{fixedCount ? `, ${fixedCount} ${fixedCount === 1 ? "fester Wert" : "feste Werte"}` : ""}.</> : "Noch keine Pipeline gewählt – nach dem Speichern „Verbindung prüfen“ klicken."}</span>}
    <details className="ig-ghl-reclaim mt-3">
      <summary className="cursor-pointer text-slate-100"><b>Rückweg für Dubletten</b> – Block für den Ablauf bei GoHighLevel</summary>
      <span className="mt-1 block text-slate-400">Beim Käufer einen Ablauf anlegen: Auslöser „Phase in der Pipeline geändert“ (Phase für Dubletten), Filter „{config.names?.lead_number_field ?? "Tanesco Lead Nummer"} ist nicht leer“, Aktion „Custom Webhook“ mit diesen Angaben. Den Token trägst du dort selbst ein – nie in einen Chat.</span>
      <div className="mt-1 grid gap-1">
        <div className="flex flex-wrap items-center gap-2"><span className="text-slate-400">POST</span><code className="ig-ghl-reclaim-url min-w-0 break-all text-slate-100">{reclaim.url}</code><Button type="button" size="sm" variant="ghost" onClick={() => copy(reclaim.url, "Adresse")}>Kopieren</Button></div>
        <div><span className="text-slate-400">Kopfzeilen:</span>{reclaim.headers.map((line) => <code key={line} className="block text-slate-100">{line}</code>)}</div>
        <div><div className="flex items-center gap-2"><span className="text-slate-400">Inhalt:</span><Button type="button" size="sm" variant="ghost" onClick={() => copy(reclaim.body, "Inhalt")}>Kopieren</Button></div><pre className="ig-ghl-reclaim-body mt-0.5 overflow-auto whitespace-pre-wrap rounded border border-white/8 bg-black/20 p-2 text-slate-100">{reclaim.body}</pre></div>
      </div>
      <span className="mt-1 block text-slate-400">Ein Testlead („TEST-…“) bekommt dort die Antwort „Testlead erkannt – der Rückweg klappt“. Gespeichert wird dabei nichts.</span>
      {claimRule && <span className="ig-ghl-claims mt-1 block text-slate-300">Bei diesem Käufer gilt jetzt: reklamieren bis {claimRule.hours} Stunden nach der Auslieferung{claimRule.days ? ` (${claimRule.days} ${claimRule.days === 1 ? "Tag" : "Tage"})` : ""} – erlaubt: {claimRule.allowed.length ? claimRule.allowed.join(", ") : "kein Grund"}. {claimRule.auto ? "Gemeldete Dubletten werden sofort anerkannt." : "Du prüfst jede Meldung unter „Reklamationen“."} Später gemeldete oder andere Gründe lehnt die Software ab. Ändern im Reiter „Reklamation“ dieses Kunden.</span>}
      {/* v565: die letzten Rückmeldungen dieses Käufers – alle im Reiter „Reklamation“ */}
      {membershipId > 0 ? <div className="ig-ghl-log mt-2"><b className="block text-slate-100">Rückmeldungen</b><ReclaimLog membershipId={membershipId} compact /></div> : null}
    </details>
    <span className="mt-2 block text-slate-400">Rechte der Private Integration: {GHL.scopes.join(", ")}. Mehr braucht die Software nicht.</span>
  </div>;
}

type StepLine = { step: string; status: number; ok: boolean };
/** Antwort des Testleads in Worten: was bei GoHighLevel passiert ist. */
export function ghlTestLines(status: number, body: string): { title: string; lines: string[] } {
  let parsed: { steps?: StepLine[]; contact?: { id?: string | null }; duplicate?: boolean; contactId?: string; error?: string; notices?: string[] } = {};
  try { parsed = JSON.parse(body); } catch { /* Text */ }
  const lines: string[] = [];
  for (const item of parsed.steps ?? []) {
    if (item.step === "suche") lines.push(item.ok ? (parsed.duplicate ? "Kontakt gesucht: gibt es schon" : "Kontakt gesucht: noch nicht da") : `Kontakt suchen: HTTP ${item.status}`);
    if (item.step === "kontakt") lines.push(item.ok ? `Kontakt angelegt${parsed.contact?.id ? ` (Nummer ${parsed.contact.id})` : ""}` : `Kontakt anlegen: HTTP ${item.status}`);
    if (item.step === "karte") lines.push(item.ok ? "Karte in der Pipeline angelegt" : `Karte anlegen: HTTP ${item.status}`);
    if (item.step === "notiz") lines.push(item.ok ? "Notiz angelegt" : `Notiz anlegen: HTTP ${item.status}`);
  }
  if (parsed.error) lines.push(parsed.error);
  // v565 (28.12.): Bei einer Dublette ändert sich am alten Testkontakt nichts – wer die Felder neu prüfen will, löscht ihn beim Käufer und sendet noch einmal
  if (status === 409) lines.push("Beim Käufer steht noch der Testkontakt „Test Lead“ von einem früheren Test – an ihm ändert sich nichts. Um die Felder neu zu prüfen: diesen Kontakt in GoHighLevel löschen und noch einmal „Testlead senden“.");
  for (const notice of parsed.notices ?? []) lines.push(notice);
  const title = status === 409 ? "Testlead an GoHighLevel: Den Kontakt gibt es schon – so sieht eine Dublette aus (nichts angelegt)" : status >= 200 && status < 300 ? "Testlead an GoHighLevel: angelegt" : `Testlead an GoHighLevel: nicht angelegt${status ? ` (HTTP ${status})` : ""}`;
  return { title, lines: lines.length ? lines : [body.slice(0, 600) || "(keine Antwort)"] };
}
