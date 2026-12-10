import { catPill, categoryColor } from "@/lib/colors";
import { Check, ChevronDown, Filter } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { categoryEmoji } from "../../../shared/category-emoji";

/**
 * Sparten wählen (v396): ein schlankes Auswahlfeld statt einer Knopfleiste – aufgeklappt eine Liste zum Anhaken.
 * Keine, eine, mehrere oder alle Sparten; jede Änderung gilt sofort (kein „Anwenden“). Leere Auswahl = alle Sparten.
 * v400 (Dashboard): mit `caption` als Feld der Leiste – „Sparten“ vor der Auswahl; mit `pills` stehen die gewählten Sparten
 * als farbige Schilder im Feld (höchstens drei, dann „+ n“) statt „3 Sparten“.
 */
/** v400: so viele gewählte Sparten stehen als Schild im Feld – der Rest als „+ n“ */
const SHOWN_PILLS = 3;
type Category = { id: number; name: string; color?: string | null; emoji?: string | null; shortcode?: string | null };
/** v466: Die Leiste über den Gesprächen sagt „Kategorie“ statt „Sparten“ – die Wörter kommen von außen, sonst bleibt alles gleich. */
export type CategoryWords = { /** „Alle Sparten“ */ all: string; /** Ansage des Felds: „Sparten wählen“ */ choose: string; /** „3 Sparten“ */ many: string; /** Ansage der Schilder: „Gewählte Sparten“ */ picked: string };
export const SPARTEN_WORDS: CategoryWords = { all: "Alle Kategorien", choose: "Kategorien wählen", many: "Kategorien", picked: "Gewählte Kategorien" };
export const KATEGORIE_WORDS: CategoryWords = { all: "Alle Kategorien", choose: "Kategorien wählen", many: "Kategorien", picked: "Gewählte Kategorien" };
export const categorySummary = (categories: Category[], value: number[], allLabel = "Alle Kategorien", many = "Kategorien") => {
  const picked = categories.filter((category) => value.includes(category.id));
  if (!picked.length || picked.length === categories.length) return allLabel;
  if (picked.length <= 2) return picked.map((category) => category.name).join(", ");
  return `${picked.length} ${many}`;
};

export default function CategoryMultiSelect({ categories, value, onChange, words, allLabel = words?.all ?? "Alle Kategorien", label = words?.choose ?? "Kategorien wählen", className, caption, pills = false }: { categories: Category[]; value: number[]; onChange: (next: number[]) => void; /** v466: andere Wörter („Kategorien“ statt „Sparten“) */ words?: CategoryWords; allLabel?: string; label?: string; className?: string; /** v400: Überschrift im großen Feld */ caption?: string; /** v400: gewählte Sparten als Schilder */ pills?: boolean }) {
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
  const picked = all ? [] : categories.filter((category) => value.includes(category.id)); const summary = categorySummary(categories, value, allLabel, words?.many);
  // v400: mit Schildern nennt die Ansage alle gewählten Sparten beim Namen (auch ab drei)
  const spoken = pills && picked.length ? picked.map((category) => category.name).join(", ") : summary;
  return <div className={`cms ${open ? "is-open" : ""} ${className ?? ""}`} ref={ref}>
    <button type="button" className={`cms-trigger ${all ? "" : "is-set"} ${caption ? "has-caption" : ""}`} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${spoken}`} onClick={() => setOpen((current) => !current)}>
      {caption ? <><span className="cms-badge" aria-hidden="true"><Filter /></span><span className="cms-text"><small>{caption}</small>{pills && picked.length ? <span className="cms-pills" role="list" aria-label={words?.picked ?? "Gewählte Kategorien"}>{picked.slice(0, SHOWN_PILLS).map((category) => <span key={category.id} role="listitem" className="dash-pill cat-strong" data-emoji={categoryEmoji(category) || undefined} style={catPill(categoryColor(category))} title={category.name}><span className="cms-pill-name">{category.name}</span></span>)}{picked.length > SHOWN_PILLS && <span role="listitem" className="dash-pill cms-more" title={picked.slice(SHOWN_PILLS).map((category) => category.name).join(", ")}>+ {picked.length - SHOWN_PILLS}</span>}</span> : null}<b className={`cms-sum ${pills && picked.length ? "has-pills" : ""}`}>{summary}</b></span></>
        : <>{single ? <i className="cms-dot" style={{ background: categoryColor(single) }} aria-hidden="true" /> : <Filter aria-hidden="true" />}<span>{summary}</span>{!all && value.length > 2 && <b className="cms-count">{value.length}</b>}</>}
      <ChevronDown className="cms-caret" aria-hidden="true" />
    </button>
    {open && <div className="cms-pop" role="listbox" aria-multiselectable="true" aria-label={label}>
      <button type="button" role="option" aria-selected={all} className={`cms-option is-all ${all ? "is-on" : ""}`} onClick={() => onChange([])}><span className="cms-box" aria-hidden="true">{all && <Check />}</span><span className="cms-name">{allLabel}</span></button>
      <span className="cms-sep" aria-hidden="true" />
      {categories.map((category) => { const on = !all && value.includes(category.id); return <button key={category.id} type="button" role="option" aria-selected={on} className={`cms-option ${on ? "is-on" : ""}`} onClick={() => toggle(category.id)}><span className="cms-box" aria-hidden="true">{on && <Check />}</span><i className="cms-dot" style={{ background: categoryColor(category) }} aria-hidden="true" /><span className="cms-name">{categoryEmoji(category) ? `${categoryEmoji(category)} ` : ""}{category.name}</span></button>; })}
      {!all && <button type="button" className="cms-reset" onClick={() => { onChange([]); setOpen(false); }}>Auswahl aufheben</button>}
    </div>}
  </div>;
}
