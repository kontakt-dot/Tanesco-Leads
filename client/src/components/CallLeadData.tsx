import { trpc } from "@/lib/trpc";
import { Check, PencilLine, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { checkLeadData } from "../../../shared/call-lead-data";

/**
 * v464 – Wunsch vom 09.12.: „Ich will, dass man die Leads bei den Gesprächen in der Maske verbessern kann – die Infos, die wir haben, wie die
 * E-Mail-Adresse, sollen manuell verbessert werden, bevor wir sie raussenden. Direkt bearbeiten, ohne viel Scrollen – unter Prüffragen und
 * Kriterien, offen.“ Gespeichert wird beim Lead – gibt es noch keinen, beim Kontakt aus dem Dialer (daraus entsteht bei der Freigabe der Lead).
 */
export function CallLeadDataPanel({ callId, onSaved }: { callId: number; onSaved?: () => void }) {
  const utils = trpc.useUtils();
  const query = trpc.leadops.callLeadData.useQuery({ callId }, { retry: false });
  const data = query.data;
  const original = useMemo(() => Object.fromEntries((data?.fields ?? []).map((field) => [field.key, field.value])), [data]);
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => { setValues(original); }, [original]);
  const dirty = (data?.fields ?? []).filter((field) => (values[field.key] ?? "").trim() !== (original[field.key] ?? "").trim());
  const problem = dirty.length ? checkLeadData(values) : null;
  const save = trpc.leadops.saveCallLeadData.useMutation({
    onSuccess: (result) => {
      void query.refetch(); void utils.leadops.getCall.invalidate({ callId }); void utils.leadops.listLeadsPaged.invalidate(); onSaved?.();
      if (!result.changed.length) { toast.success("Nichts geändert."); return; }
      toast.success(`Gespeichert: ${result.changed.join(", ")}.${result.delivered ? " Der Lead war schon ausgeliefert – die Änderung geht nicht mehr an den Käufer." : result.target === "kontakt" ? " Bei der Freigabe entsteht der Lead mit diesen Angaben." : ""}`);
    },
    onError: (error) => toast.error(error.message),
  });
  if (!data || !data.target) return null;
  const core = data.fields.filter((field) => field.kind === "core"); const own = data.fields.filter((field) => field.kind === "field");
  const input = (field: (typeof data.fields)[number]) => {
    const changed = (values[field.key] ?? "").trim() !== (original[field.key] ?? "").trim();
    const common = { id: `gq-ld-${field.key}`, value: values[field.key] ?? "", className: changed ? "is-changed" : "", onChange: (event: { target: { value: string } }) => setValues((current) => ({ ...current, [field.key]: event.target.value })) };
    return <label key={field.key} className={`gq-ld-field${field.key === "email" || field.key === "street" ? " is-wide" : ""}`} htmlFor={common.id}>
      <span>{field.label}{changed ? <em> · geändert</em> : null}</span>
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
    <form className="gq-ld-form" onSubmit={(event) => { event.preventDefault(); if (!dirty.length || problem) return; save.mutate({ callId, values: Object.fromEntries(dirty.map((field) => [field.key, values[field.key] ?? ""])) }); }}>
      <div className="gq-ld-grid">{core.map(input)}</div>
      {own.length ? <><h4 className="gq-ld-sub">Angaben zur Anfrage</h4><div className="gq-ld-grid">{own.map(input)}</div></> : null}
      <div className="gq-ld-actions">
        {problem ? <span className="gq-ld-problem" role="alert">{problem}</span> : dirty.length ? <span className="gq-ld-dirty">{dirty.length === 1 ? "1 Änderung" : `${dirty.length} Änderungen`} – noch nicht gespeichert</span> : <span className="gq-ld-ok"><Check aria-hidden="true" /> Alles gespeichert</span>}
        {dirty.length ? <button type="button" className="gq-ld-reset" onClick={() => setValues(original)}>Verwerfen</button> : null}
        <button type="submit" className="gq-ld-save" disabled={!dirty.length || Boolean(problem) || save.isPending}>{save.isPending ? "Speichert …" : "Speichern"}</button>
      </div>
    </form>
  </section>;
}
