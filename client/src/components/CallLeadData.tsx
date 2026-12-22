import { trpc } from "@/lib/trpc";
import { Check, EyeOff, PencilLine, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { checkLeadData, missingLeadData, missingLeadDataText } from "../../../shared/call-lead-data";

/**
 * v464 – Wunsch vom 09.12.: „Ich will, dass man die Leads bei den Gesprächen in der Maske verbessern kann – die Infos, die wir haben, wie die
 * E-Mail-Adresse, sollen manuell verbessert werden, bevor wir sie raussenden. Direkt bearbeiten, ohne viel Scrollen – unter Prüffragen und
 * Kriterien, offen.“ Gespeichert wird beim Lead – gibt es noch keinen, beim Kontakt aus dem Dialer (daraus entsteht bei der Freigabe der Lead).
 * v470 – Wunsch vom 09.12.: „Bau ‚Lead-Daten prüfen‘ unterhalb von ‚Aufnahme anhören‘ und oberhalb der Prüffragen ein – und direkt eine Meldung,
 * wenn z. B. die E-Mail-Adresse oder eine wichtige Info fehlt, außer Anrede.“ Der Kasten steht jetzt über den Prüffragen (siehe CallQaWorkspace);
 * fehlt eine wichtige Angabe, steht oben eine Meldung mit den Namen der Felder, und die leeren Felder sind markiert.
 * v486 – Wunsch vom 11.12.: „Ich will, dass die Kontaktdaten bei der QC verborgen bleiben, aber die sollen die Möglichkeit haben, eine neue E-Mail
 * oder Nummer oder generell neue Daten reinzuschreiben – aber die bestehenden bleiben verborgen.“ Bei einer verborgenen Angabe steht „Neu eintragen“:
 * Daraus wird ein leeres Feld. Was dort steht, ersetzt beim Speichern die bisherige Angabe – die bisherige kommt nie bei ihr an. Leer gelassen ändert
 * sich nichts (gelöscht wird nie), und ein „verborgen“ überschreibt nie den echten Wert (das prüft auch der Server: allowedLeadDataValues).
 */
export function CallLeadDataPanel({ callId, onSaved }: { callId: number; onSaved?: () => void }) {
  const utils = trpc.useUtils();
  const query = trpc.leadops.callLeadData.useQuery({ callId }, { retry: false });
  const data = query.data;
  const original = useMemo(() => Object.fromEntries((data?.fields ?? []).map((field) => [field.key, field.value])), [data]);
  const [values, setValues] = useState<Record<string, string>>({});
  // v486: verborgene Angaben, für die sie gerade eine neue einträgt („Neu eintragen“)
  const [replacing, setReplacing] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => { setValues(original); setReplacing(new Set()); }, [original]);
  // v483: Kontaktdaten verborgen (Qualitätskontrolle) – eine vorhandene Angabe steht als „verborgen“ da; eine fehlende darf sie nachtragen
  const hiddenKeys = useMemo(() => new Set((data?.fields ?? []).filter((field) => field.hidden && field.value.trim()).map((field) => field.key)), [data]);
  const anyHidden = (data?.fields ?? []).some((field) => field.hidden);
  // v486: eine verborgene Angabe gilt nur als geändert, wenn sie dafür eine neue eingetragen hat – leer gelassen bleibt die bisherige
  const filled = (key: string) => Boolean((values[key] ?? "").trim());
  const isDirty = (key: string) => hiddenKeys.has(key) ? replacing.has(key) && filled(key) : (values[key] ?? "").trim() !== (original[key] ?? "").trim();
  const dirty = (data?.fields ?? []).filter((field) => isDirty(field.key));
  const problem = dirty.length ? checkLeadData(Object.fromEntries(Object.entries(values).filter(([key]) => !hiddenKeys.has(key) || (replacing.has(key) && filled(key))))) : null;
  // v470: wichtige Angaben, die fehlen (alles außer der Anrede, dazu Pflichtfelder der Kategorie) – nach dem, was gerade in der Maske steht.
  // v486: Ein noch leeres „Neu eintragen“ fehlt nicht – die bisherige (verborgene) Angabe ist ja da.
  const shownValues = useMemo(() => ({ ...values, ...Object.fromEntries(Array.from(replacing).filter((key) => !(values[key] ?? "").trim()).map((key) => [key, original[key] ?? ""])) }), [values, replacing, original]);
  const missing = missingLeadData(data?.fields ?? [], shownValues); const missingKeys = new Set(missing.map((field) => field.key)); const missingText = missingLeadDataText(missing);
  const startReplace = (key: string) => { setReplacing((current) => new Set(current).add(key)); setValues((current) => ({ ...current, [key]: "" })); };
  const stopReplace = (key: string) => { setReplacing((current) => { const next = new Set(current); next.delete(key); return next; }); setValues((current) => ({ ...current, [key]: original[key] ?? "" })); };
  const save = trpc.leadops.saveCallLeadData.useMutation({
    onSuccess: (result, variables) => {
      void query.refetch(); void utils.leadops.getCall.invalidate({ callId }); void utils.leadops.listLeadsPaged.invalidate(); onSaved?.();
      if (!result.changed.length) { toast.success("Nichts geändert."); return; }
      const replacedKeys = Object.keys(variables.values).filter((key) => hiddenKeys.has(key)); const replaced = replacedKeys.length > 0; // v486: die neue Angabe ist ab jetzt auch verborgen
      // v486: Die Antwort für die verborgenen Felder ist dieselbe wie vorher („verborgen“) – die Abfrage meldet dann keine neuen Daten. Darum hier selbst zurück auf „verborgen“.
      if (replaced) { setReplacing(new Set()); setValues((current) => ({ ...current, ...Object.fromEntries(replacedKeys.map((key) => [key, original[key] ?? ""])) })); }
      toast.success(`Gespeichert: ${result.changed.join(", ")}.${replaced ? " Die neue Angabe ist ab jetzt auch für dich verborgen." : ""}${result.delivered ? " Der Lead war schon ausgeliefert – die Änderung geht nicht mehr an den Käufer." : result.target === "kontakt" ? " Bei der Freigabe entsteht der Lead mit diesen Angaben." : ""}`);
    },
    onError: (error) => toast.error(error.message),
  });
  if (!data || !data.target) return null;
  const core = data.fields.filter((field) => field.kind === "core"); const own = data.fields.filter((field) => field.kind === "field");
  const input = (field: (typeof data.fields)[number]) => {
    const wide = field.key === "email" || field.key === "street" ? " is-wide" : "";
    if (hiddenKeys.has(field.key) && !replacing.has(field.key)) return <div key={field.key} className={`gq-ld-field is-hidden${wide}`}><span>{field.label}</span><div className="gq-ld-hidden-row"><span className="gq-ld-hidden" aria-label={`${field.label}: verborgen`}><EyeOff aria-hidden="true" />verborgen</span><button type="button" className="gq-ld-replace" aria-label={`${field.label}: neu eintragen – die bisherige Angabe bleibt verborgen`} onClick={() => startReplace(field.key)}><PencilLine aria-hidden="true" />Neu eintragen</button></div></div>;
    // v486: neue Angabe statt der verborgenen – leeres Feld, „Abbrechen“ lässt die bisherige stehen
    if (hiddenKeys.has(field.key)) return <div key={field.key} className={`gq-ld-field is-replacing${wide}`}>
      <label htmlFor={`gq-ld-${field.key}`}>{field.label}<em> · neu{filled(field.key) ? "" : " – die bisherige bleibt verborgen"}</em></label>
      <div className="gq-ld-hidden-row"><input id={`gq-ld-${field.key}`} className={filled(field.key) ? "is-changed" : ""} value={values[field.key] ?? ""} placeholder={`Neue Angabe für ${field.label}`} type={field.type === "email" ? "email" : field.type === "tel" ? "tel" : "text"} autoComplete="off" spellCheck={false} autoFocus onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))} />
        <button type="button" className="gq-ld-replace-cancel" aria-label={`${field.label}: Abbrechen – die bisherige Angabe bleibt`} title="Abbrechen – die bisherige Angabe bleibt" onClick={() => stopReplace(field.key)}><X aria-hidden="true" /></button></div>
    </div>;
    const changed = (values[field.key] ?? "").trim() !== (original[field.key] ?? "").trim();
    const lacking = missingKeys.has(field.key);
    const common = { id: `gq-ld-${field.key}`, value: values[field.key] ?? "", className: [changed ? "is-changed" : "", lacking ? "is-missing" : ""].filter(Boolean).join(" "), "aria-invalid": lacking ? true : undefined, onChange: (event: { target: { value: string } }) => setValues((current) => ({ ...current, [field.key]: event.target.value })) };
    return <label key={field.key} className={`gq-ld-field${field.key === "email" || field.key === "street" ? " is-wide" : ""}`} htmlFor={common.id}>
      <span>{field.label}{lacking ? <em className="gq-ld-lack"> · fehlt</em> : changed ? <em> · geändert</em> : null}</span>
      {field.type === "select" ? <select {...common}><option value="">–</option>{(field.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}{values[field.key] && !(field.options ?? []).includes(values[field.key]) ? <option value={values[field.key]}>{values[field.key]}</option> : null}</select>
        : <input {...common} type={field.type === "email" ? "email" : field.type === "tel" ? "tel" : "text"} autoComplete="off" spellCheck={field.type === "text"} />}
    </label>;
  };
  return <section className="surface-panel operations-panel gq-panel gq-leaddata" aria-label="Lead-Daten prüfen">
    <div className="gq-panel-head"><div>
      <h2><PencilLine aria-hidden="true" className="gq-ld-icon" />Lead-Daten prüfen</h2>
      <p>{data.delivered ? "Dieser Lead ist schon ausgeliefert. Änderungen werden gespeichert, gehen aber nicht mehr an den Käufer." : data.target === "kontakt" ? "Noch kein Lead – was du hier verbesserst, übernimmt der Lead bei der Freigabe." : "So geht der Lead an den Käufer. Stimmt etwas nicht (z. B. die E-Mail-Adresse), hier verbessern – vor dem Freigeben."}</p>
    </div></div>
    {data.delivered ? <p className="gq-ld-note"><TriangleAlert aria-hidden="true" /> Schon ausgeliefert</p> : null}
    {anyHidden ? <p className="gq-ld-hidden-note"><EyeOff aria-hidden="true" />Telefon, E-Mail und Anschrift sind für dich verborgen. Fehlt eine Angabe, trag sie aus dem Gespräch nach. Nennt der Kunde eine neue, klick beim Feld auf „Neu eintragen“ – die bisherige bleibt verborgen und wird beim Speichern ersetzt.</p> : null}
    {/* v470: Meldung, sobald eine wichtige Angabe fehlt – sie verschwindet, wenn die Angabe eingetragen ist */}
    {missingText ? <p className="gq-ld-missing" role="alert"><TriangleAlert aria-hidden="true" /><span><b>{missingText}</b> {data.delivered ? "Der Lead ist schon ausgeliefert – nachtragen lohnt sich trotzdem für die Unterlagen." : data.target === "kontakt" ? "Bitte nachtragen und speichern – bei der Freigabe entsteht der Lead mit diesen Angaben." : "Bitte nachtragen und speichern, bevor der Lead an den Käufer geht."}{!data.delivered && missingKeys.has("street") ? <> <span className="gq-ld-street">Ohne Straße und Hausnummer geht der Lead an keinen Käufer – er steht dann als Fehler unter „API Controlling“.</span></> : null /* v545 */}</span></p> : null}
    <form className="gq-ld-form" onSubmit={(event) => { event.preventDefault(); if (!dirty.length || problem) return; save.mutate({ callId, values: Object.fromEntries(dirty.map((field) => [field.key, values[field.key] ?? ""])) }); }}>
      <div className="gq-ld-grid">{core.map(input)}</div>
      {own.length ? <><h4 className="gq-ld-sub">Angaben zur Anfrage</h4><div className="gq-ld-grid">{own.map(input)}</div></> : null}
      <div className="gq-ld-actions">
        {problem ? <span className="gq-ld-problem" role="alert">{problem}</span> : dirty.length ? <span className="gq-ld-dirty">{dirty.length === 1 ? "1 Änderung" : `${dirty.length} Änderungen`} – noch nicht gespeichert</span> : <span className="gq-ld-ok"><Check aria-hidden="true" /> Alles gespeichert</span>}
        {dirty.length || replacing.size ? <button type="button" className="gq-ld-reset" onClick={() => { setValues(original); setReplacing(new Set()); }}>Verwerfen</button> : null}
        <button type="submit" className="gq-ld-save" disabled={!dirty.length || Boolean(problem) || save.isPending}>{save.isPending ? "Speichert …" : "Speichern"}</button>
      </div>
    </form>
  </section>;
}
