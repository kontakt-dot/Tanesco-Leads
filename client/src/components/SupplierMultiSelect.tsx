import { Check, ChevronDown, Factory } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { supplierPickLabel, type SupplierChoice } from "../../../shared/supplier-scope";

/**
 * v445 (Wunsch vom 06.12.: „Bau hier noch einen Lieferanten-Filter ein“): Lieferanten im Dashboard wählen – ein Feld der Leiste wie „Sparten“ und
 * „Kunden“, aufgeklappt eine Liste zum Anhaken, jede Änderung gilt sofort. Oben „Alle Lieferanten“, darunter die Lieferanten mit Profil und die
 * Quellen ohne Profil (z. B. „Haustür: …“ oder eine Rohdaten-Liste ohne Lieferant). `value`: die gewählten Lieferanten (leer = alle).
 */
const GROUPS: Array<{ kind: SupplierChoice["kind"]; title: string }> = [
  { kind: "profil", title: "Lieferanten" },
  { kind: "quelle", title: "Ohne Lieferanten-Profil" },
];

export default function SupplierMultiSelect({ suppliers, value, onChange, className, loading = false }: { suppliers: SupplierChoice[]; value: string[]; onChange: (next: string[]) => void; className?: string; loading?: boolean }) {
  const [open, setOpen] = useState(false); const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", onDown); window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("pointerdown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);
  const known = new Set(suppliers.map((row) => row.key));
  const picked = loading ? value : value.filter((key) => known.has(key)); const all = !picked.length || (suppliers.length > 0 && picked.length >= suppliers.length);
  const summary = all ? "Alle Lieferanten" : loading ? "wird geladen …" : supplierPickLabel(picked, suppliers);
  const toggle = (key: string) => { const next = all ? [key] : picked.includes(key) ? picked.filter((item) => item !== key) : [...picked, key]; onChange(next.length >= suppliers.length ? [] : next); };
  const box = (state: boolean) => <span className="cms-box" aria-hidden="true">{state ? <Check /> : null}</span>;
  const grouped = GROUPS.map((group) => ({ ...group, rows: suppliers.filter((row) => row.kind === group.kind) })).filter((group) => group.rows.length > 0);
  return <div className={`cms ${open ? "is-open" : ""} ${className ?? ""}`} ref={ref}>
    <button type="button" className={`cms-trigger has-caption ${all ? "" : "is-set"}`} aria-haspopup="listbox" aria-expanded={open} aria-label={`Lieferanten wählen: ${summary}`} onClick={() => setOpen((current) => !current)}>
      <span className="cms-badge" aria-hidden="true"><Factory /></span><span className="cms-text"><small>Lieferanten</small><b className="cms-sum">{summary}</b></span>
      <ChevronDown className="cms-caret" aria-hidden="true" />
    </button>
    {open && <div className="cms-pop cms-suppliers" role="listbox" aria-multiselectable="true" aria-label="Lieferanten wählen">
      <button type="button" role="option" aria-selected={all} className={`cms-option is-all ${all ? "is-on" : ""}`} onClick={() => onChange([])}>{box(all)}<span className="cms-name">Alle Lieferanten</span><span className="cms-kind">{suppliers.length}</span></button>
      {!suppliers.length && <p className="cms-empty">{loading ? "Lieferanten werden geladen …" : "Noch keine Lieferanten – sobald Leads ankommen, steht ihr Lieferant hier."}</p>}
      {grouped.map((group) => <div key={group.kind} className="cms-group-block" role="group" aria-label={group.title}>
        <span className="cms-sep" aria-hidden="true" />
        {grouped.length > 1 && <span className="cms-group" aria-hidden="true">{group.title}</span>}
        {group.rows.map((supplier) => { const on = !all && picked.includes(supplier.key); return <button key={supplier.key} type="button" role="option" aria-selected={on} className={`cms-option is-customer ${on ? "is-on" : ""}`} title={supplier.inactive ? `${supplier.name} (inaktiv)` : supplier.name} onClick={() => toggle(supplier.key)}>{box(on)}<span className="cms-name">{supplier.name}</span>{supplier.inactive && <span className="cms-kind">inaktiv</span>}</button>; })}
      </div>)}
      {!all && <button type="button" className="cms-reset" onClick={() => { onChange([]); setOpen(false); }}>Auswahl aufheben</button>}
    </div>}
  </div>;
}
