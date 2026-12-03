import { Building2, Check, ChevronDown, Handshake, Minus, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { customerPicked, customerScopeLabel, isAllCustomers, toggleCustomer, type CustomerKind, type CustomerScope } from "../../../shared/customer-scope";

/**
 * v432: Kunden im Dashboard wählen – wie die Sparten (v396/v400): ein Feld der Leiste, aufgeklappt eine Liste zum Anhaken, jede Änderung gilt sofort.
 * Oben „Alle Kunden“, darunter die Firmenkunden und die Plattformen – je Seite „Alle …“ und jeder Kunde einzeln. Leere Wahl = alle Kunden.
 */
export type CustomerChoice = { key: string; kind: CustomerKind; name: string };
const GROUPS: Array<{ kind: CustomerKind; title: string; all: string; icon: typeof Building2 }> = [
  { kind: "firma", title: "Firmenkunden", all: "Alle Firmenkunden", icon: Building2 },
  { kind: "plattform", title: "Plattformen", all: "Alle Plattformen", icon: Handshake },
];

export default function CustomerMultiSelect({ customers, value, onChange, className, loading = false }: { customers: CustomerChoice[]; value: CustomerScope | null; onChange: (next: CustomerScope | null) => void; className?: string; loading?: boolean }) {
  const [open, setOpen] = useState(false); const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", onDown); window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("pointerdown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);
  const all = isAllCustomers(value); const summary = loading && !all ? "wird geladen …" : customerScopeLabel(value, customers);
  const pick = (kind: CustomerKind, key: string) => onChange(toggleCustomer(value, customers, { kind, key }));
  const box = (state: boolean | "teils") => <span className="cms-box" aria-hidden="true">{state === "teils" ? <Minus /> : state ? <Check /> : null}</span>;
  return <div className={`cms ${open ? "is-open" : ""} ${className ?? ""}`} ref={ref}>
    <button type="button" className={`cms-trigger has-caption ${all ? "" : "is-set"}`} aria-haspopup="listbox" aria-expanded={open} aria-label={`Kunden wählen: ${summary}`} onClick={() => setOpen((current) => !current)}>
      <span className="cms-badge" aria-hidden="true"><Users /></span><span className="cms-text"><small>Kunden</small><b className="cms-sum">{summary}</b></span>
      <ChevronDown className="cms-caret" aria-hidden="true" />
    </button>
    {open && <div className="cms-pop cms-customers" role="listbox" aria-multiselectable="true" aria-label="Kunden wählen">
      <button type="button" role="option" aria-selected={all} className={`cms-option is-all ${all ? "is-on" : ""}`} onClick={() => onChange(null)}>{box(all)}<span className="cms-name">Alle Kunden</span></button>
      {!customers.length && <p className="cms-empty">{loading ? "Kunden werden geladen …" : "Noch keine Kunden – sobald ein Käufer Leads bekommt, steht er hier."}</p>}
      {GROUPS.map((group) => { const rows = customers.filter((customer) => customer.kind === group.kind); if (!rows.length) return null; const whole = customerPicked(value, group.kind, "alle"); const Icon = group.icon; return <div key={group.kind} className="cms-group-block" role="group" aria-label={group.title}>
        <span className="cms-sep" aria-hidden="true" />
        <span className="cms-group" aria-hidden="true"><Icon />{group.title}</span>
        <button type="button" role="option" aria-selected={whole === true} className={`cms-option is-group ${whole === true ? "is-on" : whole === "teils" ? "is-part" : ""}`} onClick={() => pick(group.kind, "alle")}>{box(whole)}<span className="cms-name">{group.all}</span><span className="cms-kind">{rows.length}</span></button>
        {rows.map((customer) => { const on = customerPicked(value, customer.kind, customer.key) === true; return <button key={`${customer.kind}-${customer.key}`} type="button" role="option" aria-selected={on} className={`cms-option is-customer ${on ? "is-on" : ""}`} title={customer.name} onClick={() => pick(customer.kind, customer.key)}>{box(on)}<span className="cms-name">{customer.name}</span></button>; })}
      </div>; })}
      {!all && <button type="button" className="cms-reset" onClick={() => { onChange(null); setOpen(false); }}>Auswahl aufheben</button>}
    </div>}
  </div>;
}
