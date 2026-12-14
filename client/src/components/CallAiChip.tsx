import AiUsageDialog from "@/components/AiUsageDialog";
import { trpc } from "@/lib/trpc";
import { Sparkles, TriangleAlert } from "lucide-react";
import { OUTAGE_TODO, outageShort, type ServiceOutage } from "../../../shared/call-outage"; // v507
import { useState } from "react";

/**
 * „KI heute“ auf der Seite Gespräche: was Mitschreiben und Bewerten heute gekostet haben – und die Obergrenze je Tag.
 * Ein Klick öffnet den KI-Verbrauch (je Tag und wofür). Ist die Obergrenze erreicht, steht das am Knopf – mit der Zahl der wartenden Gespräche.
 */
const euro = (cents: number) => `${(cents / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
/** v499 (Wunsch vom 13.12.: „das bei Dialer und Bewertung soll gehen“): Der Knopf steht in „Dialer & Bewertung“. In der Liste der Gespräche nur noch,
 * wenn die Obergrenze erreicht ist (`onlyWhenFull`) – dann warten Gespräche, und das soll man dort sehen. */
export default function CallAiChip({ onlyWhenFull = false }: { onlyWhenFull?: boolean } = {}) {
  const usage = trpc.leadops.callAiToday.useQuery(undefined, { retry: false, refetchInterval: 60_000 }).data;
  const [open, setOpen] = useState(false);
  // v507: Fällt der KI-Dienst aus (z. B. Guthaben bei OpenAI leer), steht das am Knopf – rot, mit der Zahl der wartenden Gespräche, auch in der Liste
  const outage = (usage as { outage?: { kind: ServiceOutage; service: string; waiting: number } | null } | undefined)?.outage ?? null;
  if (!usage || (onlyWhenFull && !usage.reached && !outage)) return null;
  if (outage) return <>
    <button type="button" className="cq-tool cq-ai is-full is-outage" title={`${outageShort(outage.kind, outage.service)}. ${OUTAGE_TODO[outage.kind]}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <TriangleAlert aria-hidden="true" /><span><b>{outageShort(outage.kind, outage.service)}</b>{outage.waiting ? <em> · {outage.waiting} {outage.waiting === 1 ? "Gespräch wartet" : "Gespräche warten"}</em> : null}</span>
    </button>
    {open && <AiUsageDialog onClose={() => setOpen(false)} />}
  </>;
  const title = `KI bei Gesprächen heute (ca.): ${euro(usage.spentCents)} – Mitschreiben ${euro(usage.transcriptCents)}, Bewerten ${euro(usage.ratingCents)}.${usage.capCents ? `\nObergrenze am Tag: ${euro(usage.capCents)}${usage.reached ? " – erreicht" : ""}.` : "\nKeine Obergrenze eingestellt."}${usage.waiting ? `\n${usage.waiting} ${usage.waiting === 1 ? "Gespräch wartet" : "Gespräche warten"} auf die Bewertung.` : ""}\nKlick: zeigt, an welchem Tag wie viel wofür verbraucht wurde.`;
  return <>
    <button type="button" className={`cq-tool cq-ai ${usage.reached ? "is-full" : ""}`} title={title} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Sparkles aria-hidden="true" /><span>KI heute <b>{euro(usage.spentCents)}</b>{usage.capCents ? <> / {euro(usage.capCents)}</> : null}{usage.reached ? <em> · Grenze erreicht{usage.waiting ? `, ${usage.waiting} ${usage.waiting === 1 ? "wartet" : "warten"}` : ""}</em> : null}</span>
    </button>
    {open && <AiUsageDialog onClose={() => setOpen(false)} />}
  </>;
}

/**
 * v507 (14.12.: Guthaben bei OpenAI leer – „die Audios von OnDialer kommen nicht mehr an“): Warnung oben im Dashboard und über der Liste der Gespräche,
 * solange der KI-Dienst ausfällt. Was wartet, wird von selbst bewertet, sobald er wieder antwortet.
 */
export function CallServiceWarning() {
  const usage = trpc.leadops.callAiToday.useQuery(undefined, { retry: false, refetchInterval: 60_000 }).data as { outage?: { kind: ServiceOutage; service: string; waiting: number } | null } | undefined;
  const outage = usage?.outage ?? null;
  if (!outage) return null;
  return <div className="db-storage-warning is-voll cq-outage-warning" role="alert">
    <TriangleAlert aria-hidden="true" />
    <p><strong>Die KI kann gerade keine Gespräche bewerten: {outageShort(outage.kind, outage.service)}.</strong> {outage.waiting ? `${outage.waiting} ${outage.waiting === 1 ? "Gespräch wartet" : "Gespräche warten"} – es geht nichts verloren. ` : ""}{OUTAGE_TODO[outage.kind]}</p>
  </div>;
}
