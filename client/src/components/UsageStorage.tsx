import AiUsageDialog from "@/components/AiUsageDialog";
import { STORAGE_QUERY, StorageDetails, storageShort } from "@/components/DatabaseStorage";
import { trpc } from "@/lib/trpc";
import { ChevronRight, HardDrive, Sparkles, TriangleAlert } from "lucide-react";
import { useState } from "react";

/**
 * v501 (Wunsch vom 13.12.: „bei Gespräche, bei Dialer und Anbindungen möchte ich, dass du den Verbrauch und den Speicher in ein eigenes Menü packst“):
 * „Dialer & Bewertung“ → „Verbrauch & Speicher“ (bis v500 standen „KI heute“ und „Speicher“ als zwei Knöpfe über jedem Abschnitt).
 * Links: was die KI bei den Gesprächen heute gekostet hat – Mitschreiben, Bewerten, Obergrenze am Tag; „Verlauf und Obergrenze“ öffnet den KI-Verbrauch
 * (30 Tage, Obergrenze ändern). Rechts: der Speicher der Datenbank mit allem, was sonst im Fenster steht.
 * Nur Inhaber und Admins sehen die Zahlen.
 */
const euro = (cents: number) => `${(cents / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const AI_QUERY = { retry: false, refetchInterval: 60_000 } as const;

/** Kurz für die Leiste links: „KI 0,42 € · 1,2 % belegt“ – Warnfarbe, wenn die KI-Grenze erreicht ist oder der Speicher knapp wird. */
export function useUsageStatus(): { text: string; warn: boolean } {
  const ai = trpc.leadops.callAiToday.useQuery(undefined, AI_QUERY).data;
  const storage = storageShort(trpc.leadops.databaseStorage.useQuery(undefined, STORAGE_QUERY).data);
  const parts = [ai ? `KI ${euro(ai.spentCents)}${ai.reached ? " · Grenze erreicht" : ""}` : null, storage?.text ?? null].filter(Boolean);
  return { text: parts.length ? parts.join(" · ") : "KI-Kosten und Datenbank", warn: Boolean(ai?.reached || storage?.warn) };
}

export default function UsageStoragePanel() {
  const ai = trpc.leadops.callAiToday.useQuery(undefined, AI_QUERY);
  const [open, setOpen] = useState(false);
  const usage = ai.data;
  const share = usage && usage.capCents ? Math.min(100, Math.round((usage.spentCents / usage.capCents) * 100)) : null;
  return <div className="gs-usage-grid fx-scope">{/* fx-scope: die Farben des Speicher-Blocks (wie im Fenster) in hell und dunkel */}
    <article className={`gs-usage-part gs-usage-ai${usage?.reached ? " is-full" : ""}`} aria-labelledby="gs-usage-ai">
      <div className="gs-usage-title"><Sparkles aria-hidden="true" /><h3 id="gs-usage-ai">KI bei Gesprächen heute</h3></div>
      {ai.error ? <p className="af-empty">Die Zahlen sehen nur Inhaber und Admins.</p> : !usage ? <p className="af-empty">Wird geladen …</p> : <>
        <p className="gs-usage-big"><strong>{euro(usage.spentCents)}</strong>{usage.capCents ? <span>von {euro(usage.capCents)} am Tag</span> : <span>ohne Obergrenze</span>}</p>
        {share !== null && <i className="gs-usage-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} aria-label="Anteil an der Obergrenze am Tag"><b style={{ width: `${Math.max(2, share)}%` }} /></i>}
        <dl className="gs-usage-facts">
          <div><dt>Mitschreiben</dt><dd>{euro(usage.transcriptCents)}</dd></div>
          <div><dt>Bewerten</dt><dd>{euro(usage.ratingCents)}</dd></div>
          <div><dt>Obergrenze am Tag</dt><dd>{usage.capCents ? euro(usage.capCents) : "keine"}</dd></div>
        </dl>
        {usage.reached && <p className="gs-note is-warn" role="status"><TriangleAlert aria-hidden="true" /><span>Die Obergrenze ist erreicht{usage.waiting ? ` – ${usage.waiting} ${usage.waiting === 1 ? "Gespräch wartet" : "Gespräche warten"} und ${usage.waiting === 1 ? "wird" : "werden"} später von selbst bewertet` : ""}.</span></p>}
        <button type="button" className="gs-btn gs-usage-more" aria-haspopup="dialog" onClick={() => setOpen(true)}>Verlauf und Obergrenze<ChevronRight aria-hidden="true" /></button>
      </>}
      {open && <AiUsageDialog onClose={() => setOpen(false)} />}
    </article>
    <article className="gs-usage-part gs-usage-db" aria-labelledby="gs-usage-db">
      <div className="gs-usage-title"><HardDrive aria-hidden="true" /><h3 id="gs-usage-db">Speicher der Datenbank</h3></div>
      <StorageDetails />
    </article>
  </div>;
}
