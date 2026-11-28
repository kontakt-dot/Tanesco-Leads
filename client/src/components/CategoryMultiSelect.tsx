import { categoryColor } from "@/lib/colors";
import { Check, ChevronDown, Filter } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { categoryEmoji } from "../../../shared/category-emoji";

/**
 * Sparten wählen (v396): ein schlankes Auswahlfeld statt einer Knopfleiste – aufgeklappt eine Liste zum Anhaken.
 * Keine, eine, mehrere oder alle Sparten; jede Änderung gilt sofort (kein „Anwenden“). Leere Auswahl = alle Sparten.
 */
type Category = { id: number; name: string; color?: string | null; emoji?: string | null; shortcode?: string | null };
export const categorySummary = (categories: Category[], value: number[], allLabel = "Alle Sparten") => {
  const picked = categories.filter((category) => value.includes(category.id));
  if (!picked.length || picked.length === categories.length) return allLabel;
  if (picked.length <= 2) return picked.map((category) => category.name).join(", ");
  return `${picked.length} Sparten`;
};

export default function CategoryMultiSelect({ categories, value, onChange, allLabel = "Alle Sparten", label = "Sparten wählen", className }: { categories: Category[]; value: number[]; onChange: (next: number[]) => void; allLabel?: string; label?: string; className?: string }) {
  const [open, setOpen] = useState(false); const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", onDown); window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("pointerdown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);
  const all = !value.length || value.length === categories.length;
  const toggle = (id: number) => { const next = value.includes(id) ? value.filter((item) => item !== id) : [...value, id]; onChange(next.length === categories.length ? [] : next); };
  const single = value.length === 1 ? categories.find((category) => category.id === value[0]) : undefined;
  return <div className={`cms ${open ? "is-open" : ""} ${className ?? ""}`} ref={ref}>
    <button type="button" className={`cms-trigger ${all ? "" : "is-set"}`} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${categorySummary(categories, value, allLabel)}`} onClick={() => setOpen((current) => !current)}>
      {single ? <i className="cms-dot" style={{ background: categoryColor(single) }} aria-hidden="true" /> : <Filter aria-hidden="true" />}
      <span>{categorySummary(categories, value, allLabel)}</span>{!all && value.length > 2 && <b className="cms-count">{value.length}</b>}<ChevronDown className="cms-caret" aria-hidden="true" />
    </button>
    {open && <div className="cms-pop" role="listbox" aria-multiselectable="true" aria-label={label}>
      <button type="button" role="option" aria-selected={all} className={`cms-option is-all ${all ? "is-on" : ""}`} onClick={() => onChange([])}><span className="cms-box" aria-hidden="true">{all && <Check />}</span><span className="cms-name">{allLabel}</span></button>
      <span className="cms-sep" aria-hidden="true" />
      {categories.map((category) => { const on = !all && value.includes(category.id); return <button key={category.id} type="button" role="option" aria-selected={on} className={`cms-option ${on ? "is-on" : ""}`} onClick={() => toggle(category.id)}><span className="cms-box" aria-hidden="true">{on && <Check />}</span><i className="cms-dot" style={{ background: categoryColor(category) }} aria-hidden="true" /><span className="cms-name">{categoryEmoji(category) ? `${categoryEmoji(category)} ` : ""}{category.name}</span></button>; })}
      {!all && <button type="button" className="cms-reset" onClick={() => { onChange([]); setOpen(false); }}>Auswahl aufheben</button>}
    </div>}
  </div>;
}
