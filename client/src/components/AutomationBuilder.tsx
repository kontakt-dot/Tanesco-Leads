import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Bot, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";

export type AutomationBuilderRequest = { description: string; sourceCategoryId: number; targetCategoryId: number };

const plain = (value: string) => value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]/g, "");
/** v441: Kategorie, die die Beschreibung nennt („alle Photovoltaik-Leads …“) – nur wenn genau eine passt. */
export function categoryInDescription(description: string, categories: Array<{ id: number; name: string }>): number | null {
  const text = plain(description); if (text.length < 4) return null;
  const hits = categories.filter((category) => { const name = plain(category.name); return name.length >= 4 && text.includes(name); });
  // „Photovoltaik & Wärmepumpe“ enthält „Photovoltaik“: die längste passende Kategorie gewinnt, wenn sie die anderen einschließt
  const longest = hits.sort((a, b) => plain(b.name).length - plain(a.name).length)[0];
  return longest && hits.every((category) => plain(longest.name).includes(plain(category.name))) ? longest.id : null;
}

/**
 * `bare` (v430): nur das Formular – im Builder-Fenster (wie beim Kategorien-Builder) steht der Kopf darüber.
 * v441 (Wunsch vom 04.12.: „Die Regel greift nicht“): Ohne gewählte Ausgangs-Kategorie nahm der Builder still die erste der Liste – die Regel galt dann
 * für ganz andere Leads. Jetzt muss eine Kategorie gewählt sein (nennt die Beschreibung genau eine, ist sie vorausgewählt). Der Text bleibt stehen,
 * wenn das Anlegen nicht klappt.
 */
export default function AutomationBuilder({ categories, onBuild, isBuilding = false, bare = false }: { categories: Array<{ id: number; name: string }>; onBuild: (request: AutomationBuilderRequest) => void | Promise<boolean>; isBuilding?: boolean; bare?: boolean }) {
  const [description, setDescription] = useState("");
  const [sourceCategoryId, setSourceCategoryId] = useState("");
  const [targetCategoryId, setTargetCategoryId] = useState("");
  const named = useMemo(() => categoryInDescription(description, categories), [description, categories]);
  const source = Number(sourceCategoryId) || named || 0;
  const create = async () => {
    const target = Number(targetCategoryId) || source;
    if (description.trim().length < 12 || !source || !target) return;
    const done = await onBuild({ description: description.trim(), sourceCategoryId: source, targetCategoryId: target });
    if (done !== false) setDescription("");
  };
  const form = <div className="mt-5 grid gap-3 automation-builder-form"><Textarea value={description} onChange={(event) => setDescription(event.target.value)} className="min-h-28 border-white/15 bg-slate-950/55 text-slate-100 placeholder:text-slate-500" placeholder="Beschreibe deine Automatisierung in einem Satz …" />
      <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1.5 text-xs text-slate-300">Ausgangs-Kategorie<select className="filter-select w-full" value={source ? String(source) : ""} onChange={(event) => setSourceCategoryId(event.target.value)} aria-invalid={!source && description.trim().length >= 12}><option value="">Kategorie auswählen</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><label className="grid gap-1.5 text-xs text-slate-300">Ziel-Kategorie<select className="filter-select w-full" value={targetCategoryId} onChange={(event) => setTargetCategoryId(event.target.value)}><option value="">Wie Ausgangs-Kategorie</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label></div>
      {!source && description.trim().length >= 12 && <p className="ab-need" role="status">Für welche Leads? Bitte die Ausgangs-Kategorie wählen – die Regel gilt nur für Leads dieser Kategorie.</p>}
      <Button className="flux-button w-full" disabled={description.trim().length < 12 || !source || isBuilding} onClick={() => void create()}><Bot /> {isBuilding ? "Regel wird erstellt …" : "Automatisierung automatisch erstellen"}</Button>
    </div>;
  if (bare) return <div className="automation-builder-bare">{form}</div>;
  return <section className="builder-hero rounded-2xl border border-violet-300/25 p-5">
    <div className="flex gap-3"><div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-400/15 text-violet-100"><Sparkles className="h-5 w-5" /></div><div><span className="eyebrow">AUTOMATISIERUNGSBUILDER</span><h3 className="mt-1 text-base font-semibold text-white">Sag einfach, was passieren soll</h3><p className="mt-1 text-xs leading-5 text-slate-300">Zum Beispiel: „Wenn ein PV-Lead erstellt wird, prüfe ihn und ordne ihn anschließend einer Auslieferung zu.“ Der Builder legt die Regel pausiert an – du kannst sie danach direkt aktivieren.</p></div></div>
    {form}
  </section>;
}
