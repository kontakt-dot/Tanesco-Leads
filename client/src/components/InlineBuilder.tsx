import { Button } from "@/components/ui/button";
import AutomationBuilder from "@/components/AutomationBuilder";
import IntegrationBuilder from "@/components/IntegrationBuilder";
import { Sparkles, Wand2, X } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";

/**
 * Builder auf der Seite – seit v430 genau wie der Kategorien-Builder (Wunsch vom 02.12.: „ich will, dass beide Builder vom Interface her gleich starten – bei dem
 * einen geht ein Fenster nach unten auf, bei dem anderen öffnet sich eine Art Pop-up – vereinheitliche es“). Geschlossen: eine Karte mit Beschreibung und einem
 * Knopf (Symbol + Name, ohne Pfeil). Geöffnet: An ihrer Stelle steht der Builder als eigenes Fenster mit Kopf („KI-Assistent · …“) und „Schließen“.
 * Bis v429 klappten Automatisierungs- und Integrationsbuilder unter der Karte auf.
 */
function BuilderShell({ teaser, head, button, open, setOpen, children }: { teaser: { eyebrow: string; title: string; text: string }; head: { eyebrow: string; title: string; text: string }; button: ReactNode; open: boolean; setOpen: (open: boolean) => void; children: ReactNode }) {
  if (!open) return <section className="category-builder-teaser builder-teaser"><div><span className="eyebrow">{teaser.eyebrow}</span><strong>{teaser.title}</strong><p>{teaser.text}</p></div><Button size="sm" variant="outline" onClick={() => setOpen(true)}>{button}</Button></section>;
  return <section className="category-builder builder-shell surface-panel mb-4 overflow-hidden" aria-label={head.title}>
    <div className="category-builder-head"><div><span className="eyebrow">{head.eyebrow}</span><h2>{head.title}</h2><p>{head.text}</p></div><Button size="sm" variant="ghost" onClick={() => setOpen(false)}><X /> Schließen</Button></div>
    <div className="category-builder-body">{children}</div>
  </section>;
}

export function InlineAutomationBuilder(props: ComponentProps<typeof AutomationBuilder>) {
  const [open, setOpen] = useState(false);
  return <BuilderShell open={open} setOpen={setOpen} button={<><Sparkles /> Automatisierungsbuilder</>}
    teaser={{ eyebrow: "NEUE AUTOMATISIERUNG AUS BESCHREIBUNG", title: "In einem Satz sagen, was passieren soll – der Builder legt die Regel an", text: "Zum Beispiel: „Wenn ein PV-Lead erstellt wird, prüfe ihn und ordne ihn danach einer Auslieferung zu.“ Die Regel entsteht pausiert und wird hier direkt sichtbar." }}
    head={{ eyebrow: "KI-ASSISTENT · AUTOMATISIERUNG", title: "Automatisierungsbuilder", text: "Sag in einem Satz, was passieren soll – auch, was sonst passiert. Zum Beispiel: „Liefere alle Leads über 140 kg an die Auslieferung von Aroundhome, sonst an Wattfox.“ Der Builder kennt deine Felder, offenen Auslieferungen und Tags und legt die Regel pausiert an." }}>
    <AutomationBuilder {...props} bare />
  </BuilderShell>;
}

export function InlineIntegrationBuilder({ onCreated }: { onCreated: (integrationId: number | null) => void }) {
  const [open, setOpen] = useState(false);
  return <BuilderShell open={open} setOpen={setOpen} button={<><Wand2 /> Integrationsbuilder</>}
    teaser={{ eyebrow: "NEUE INTEGRATION AUS UNTERLAGEN", title: "Partner-Dokumentation einfügen, Schnittstelle automatisch vorbereiten", text: "Der Integrationsbuilder liest API-Dokumentationen, Beispielaufrufe oder Feldlisten und erstellt daraus eine zunächst inaktive, prüfbare Verbindung." }}
    head={{ eyebrow: "KI-ASSISTENT · INTEGRATION", title: "Integrationsbuilder", text: "Du musst keine API verstehen. Gib nur weiter, was du von deinem Partner bekommen hast – die KI macht daraus einen verständlichen Einrichtungsplan und eine zunächst inaktive Verbindung." }}>
    <IntegrationBuilder bare onCreated={(id) => { onCreated(id); }} />
  </BuilderShell>;
}
