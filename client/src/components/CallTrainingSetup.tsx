import { trpc } from "@/lib/trpc";
import { confirmAction } from "@/lib/confirm";
import { FastForward, ShieldCheck, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { TRAINING_LEVEL_HINT, TRAINING_LEVEL_TITLE, TRAINING_LEVELS, type TrainingLevel } from "../../../shared/call-training";

/**
 * v466 – Wunsch vom 09.12.: „Mach den Einarbeitungsmodus für Aroundhome getrennt … ich will das den Leuten zuordnen können: Eine Person soll Wattfox
 * hören, eine andere Aroundhome – mit Sonderrechten, dass sie auch vorspulen kann. Das 100-%-Anhören gilt nur für die erste.“
 * Nachgereicht am selben Tag: „Die Grünen müssen auch erst von ihr kontrolliert werden“ – in der Einarbeitung wartet also weiter jedes Gespräch
 * auf einen Menschen; hier wird nur eingetragen, wer welche Kampagne hört.
 *
 * Je Kampagne:
 * - „Wer hört?“ – wer eingetragen ist, bekommt auf der Karte „Einarbeitung“ nur die Gespräche dieser Kampagne.
 * - „darf vorspulen“ – entscheidet auch, ohne die ganze Aufnahme gehört zu haben (Inhaber und Admins dürfen das immer).
 * v468: Wer eingetragen ist und kein Inhaber oder Admin ist, sieht unter „Gespräche“ nur seine Kampagnen (der Server lässt nichts anderes zu).
 * Jede Änderung wird sofort gespeichert.
 */
const ROLE_NAME: Record<string, string> = { inhaber: "Inhaber", admin: "Admin", manager: "Manager", vertrieb: "Vertrieb", support: "Support", viewer: "Nur lesen", qualitaet: "Qualitätskontrolle" };

export function TrainingSetupPanel({ trainingOn, covers, savedCovers }: { /** Ist die Einarbeitung (laut Formular) an? */ trainingOn: boolean; /** Gilt sie (laut Formular) für diese Kampagne? */ covers: (campaign: string) => boolean; /** Gilt sie laut dem, was gespeichert ist? Weicht das ab, fehlt noch „Änderungen speichern“ – dann sagt es der Kasten. */ savedCovers?: (campaign: string) => boolean }) {
  const utils = trpc.useUtils();
  const setups = trpc.leadops.callTrainingSetups.useQuery(undefined, { retry: false });
  const save = trpc.leadops.saveCallTrainingSetup.useMutation({
    onSuccess: (result) => { toast.success(`Gespeichert: „${result.campaign}“`); utils.leadops.callTrainingSetups.invalidate(); utils.leadops.callTraining.invalidate(); },
    onError: (error) => toast.error(error.message),
  });
  // v493: Stufe je Kampagne – Stufe 2 fragt vorher nach (ab dann gehen grüne Gespräche ohne Menschen raus)
  const saveLevel = trpc.leadops.saveCallTrainingLevel.useMutation({
    onSuccess: (result) => { toast.success(result.level === 2 ? `„${result.campaign}“: Stufe 2 – grüne Gespräche gibt die KI ab jetzt selbst frei.` : `„${result.campaign}“: Stufe 1 – ab jetzt wartet wieder jedes neue Gespräch auf einen Menschen.`); utils.leadops.callTrainingSetups.invalidate(); utils.leadops.callTraining.invalidate(); utils.leadops.getCall.invalidate(); },
    onError: (error) => toast.error(error.message),
  });
  const chooseLevel = async (campaign: string, level: TrainingLevel, current: TrainingLevel) => {
    if (level === current) return;
    if (level === 2 && !(await confirmAction(`Stufe 2 für „${campaign}“? Ab jetzt gibt die KI grüne Gespräche selbst frei – sie werden behandelt wie ohne Einarbeitung (unter „Freigegebene Leads“: nur empfangen oder sofort ausliefern). Orange und rote prüft weiter ein Mensch und hört dafür nur die roten und orangen Stellen. Was jetzt schon wartet, bleibt bei euch.`, { confirmLabel: "Stufe 2 einschalten" }))) return;
    saveLevel.mutate({ campaign, level });
  };
  const data = setups.data;
  if (setups.isLoading) return <p className="gs-setup-empty">Kampagnen werden geladen …</p>;
  if (!data || !data.campaigns.length) return <p className="gs-setup-empty">Noch keine Kampagne angelegt – sobald es eine gibt, trägst du hier ein, wer ihre Gespräche hört.</p>;
  const people = data.people;
  type Setup = (typeof data.campaigns)[number];
  const store = (setup: Setup, patch: Partial<Pick<Setup, "listeners" | "skippers">>) => {
    const next = { ...setup, ...patch };
    save.mutate({ campaign: setup.name, listeners: next.listeners, skippers: next.skippers.filter((id) => next.listeners.includes(id)) });
  };
  const toggleListener = (setup: Setup, userId: number) => {
    const on = setup.listeners.includes(userId);
    store(setup, { listeners: on ? setup.listeners.filter((id) => id !== userId) : [...setup.listeners, userId] });
  };
  const toggleSkip = (setup: Setup, userId: number) => {
    const on = setup.skippers.includes(userId);
    store(setup, { skippers: on ? setup.skippers.filter((id) => id !== userId) : [...setup.skippers, userId] });
  };
  return <div className={`gs-setups ${save.isPending ? "is-saving" : ""}`} aria-busy={save.isPending}>
    <div className="gs-setups-head"><h4>Wer hört welche Kampagne?</h4><p>Trag bei jeder Kampagne ein, wer ihre Gespräche hört – und wer dabei vorspulen darf. Jede Änderung hier wird sofort gespeichert.</p></div>
    {data.campaigns.map((setup) => {
      const covered = trainingOn && covers(setup.name);
      // „Gilt für“ und der Schalter oben werden erst mit „Änderungen speichern“ gespeichert – die Einträge hier sofort. Damit niemand denkt, es gelte schon:
      const pending = savedCovers ? covered !== savedCovers(setup.name) : false;
      const listening = people.filter((person) => setup.listeners.includes(person.userId));
      // Außerhalb der Einarbeitung wirken die Einträge nicht – dann steht nur eine Zeile da (mit dem, was gespeichert ist)
      if (!covered) return <section key={setup.name} className="gs-setup is-idle" aria-label={`Einarbeitung für „${setup.name}“`}>
        <div className="gs-setup-head"><b>{setup.name}</b><span className="gs-setup-state">{trainingOn ? "nicht ausgewählt – hier entscheidet die KI selbst" : "Einarbeitung ist aus – hier entscheidet die KI selbst"}</span></div>
        {pending && <p className="gs-setup-pending" role="status"><TriangleAlert aria-hidden="true" /><span><b>Noch nicht gespeichert:</b> Für „{setup.name}“ gilt die Einarbeitung noch – erst mit „Änderungen speichern“ (unten) wird sie herausgenommen.</span></p>}
        <p className="gs-setup-note">{listening.length ? `Eingetragen: ${listening.map((person) => person.name).join(", ")}. ` : ""}{trainingOn ? "Oben unter „Gilt für“ anklicken – dann trägst du hier ein, wer hört." : "Sobald die Einarbeitung an ist, trägst du hier ein, wer hört."}</p>
      </section>;
      return <section key={setup.name} className="gs-setup is-covered" aria-label={`Einarbeitung für „${setup.name}“`}>
        <div className="gs-setup-head"><b>{setup.name}</b><span className={`gs-setup-state is-on${setup.level === 2 ? " is-level2" : ""}`}>{setup.level === 2 ? "in der Einarbeitung, Stufe 2 – grüne Gespräche gehen von selbst raus" : "in der Einarbeitung – jedes Gespräch wartet auf einen Menschen"}</span></div>
        {/* v493 (Wunsch vom 11.12.: „ein neues Level in der Einarbeitung“): Stufe 1 = alles anhören, Stufe 2 = Grüne gehen von selbst, nur rote und orange Stellen */}
        <div className="gs-levels" role="radiogroup" aria-label={`Stufe der Einarbeitung für „${setup.name}“`}>
          {TRAINING_LEVELS.map((level) => <button key={level} type="button" role="radio" aria-checked={setup.level === level} className={`gs-level ${setup.level === level ? "is-on" : ""}`} disabled={saveLevel.isPending} onClick={() => { void chooseLevel(setup.name, level, setup.level); }}><b>{TRAINING_LEVEL_TITLE[level]}</b><small>{TRAINING_LEVEL_HINT[level]}</small></button>)}
        </div>
        {setup.level === 2 && setup.levelSince ? <p className="gs-setup-note gs-level-since">Stufe 2 seit {new Date(setup.levelSince).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })} Uhr: Grüne Gespräche, die seitdem ankommen, gibt die KI selbst frei. Was vorher schon wartete, bleibt bei euch.</p> : null}
        {pending && <p className="gs-setup-pending" role="status"><TriangleAlert aria-hidden="true" /><span><b>Noch nicht gespeichert:</b> Für „{setup.name}“ gilt die Einarbeitung erst, wenn du unten auf „Änderungen speichern“ drückst. Bis dahin entscheidet die KI hier wie gewohnt selbst.</span></p>}
        <div className="gs-setup-people" role="group" aria-label={`Wer hört „${setup.name}“?`}>
          <span className="gs-scope-label">Wer hört?</span>
          {people.map((person) => { const on = setup.listeners.includes(person.userId); return <label key={person.userId} className={`gs-scope gs-person ${on ? "is-on" : ""}`} title={ROLE_NAME[person.role] ?? person.role}><input type="checkbox" checked={on} disabled={save.isPending} onChange={() => toggleListener(setup, person.userId)} />{person.name}<small>{ROLE_NAME[person.role] ?? person.role}</small></label>; })}
          {!people.length && <span className="gs-setup-none">Noch niemand im Team.</span>}
        </div>
        {listening.length > 0 ? <ul className="gs-setup-rights" aria-label={`Sonderrechte in „${setup.name}“`}>
          {listening.map((person) => { const free = person.alwaysSkips || setup.skippers.includes(person.userId); return <li key={person.userId} className={free ? "is-free" : "is-full"}>
            <span className="gs-right-who">{free ? <FastForward aria-hidden="true" /> : <ShieldCheck aria-hidden="true" />}<b>{person.name}</b></span>
            <label className="gs-right-skip"><input type="checkbox" checked={free} disabled={person.alwaysSkips || save.isPending} onChange={() => toggleSkip(setup, person.userId)} aria-label={`${person.name} darf vorspulen`} />darf vorspulen</label>
            <small>{person.alwaysSkips ? `${ROLE_NAME[person.role] ?? "Admin"} – darf immer entscheiden, ohne alles zu hören.` : free ? "Entscheidet auch, ohne die ganze Aufnahme zu hören." : setup.level === 2 ? "Hört die roten und orangen Stellen – danach kann entschieden werden." : "Hört erst die ganze Aufnahme (100 %) – danach kann entschieden werden."}</small>
          </li>; })}
        </ul> : <p className="gs-setup-note">Niemand angeklickt: Diese Gespräche bekommt jeder, der bei keiner Kampagne eingetragen ist.</p>}
      </section>;
    })}
    <ul className="gs-setup-rules"><li>Stufe 1: Jedes Gespräch wartet auf einen Menschen – auch die grünen. Freigegeben und verkauft wird erst, wenn ein Mensch entschieden hat.</li><li>Stufe 2: Grüne Gespräche gibt die KI selbst frei – nur die, die nach dem Umschalten ankommen. Orange und rote prüft ein Mensch und hört dafür nur die roten und orangen Stellen (je Stelle kurz davor bis gut 20 Sekunden danach).</li><li>Wer bei einer Kampagne eingetragen ist, bekommt auf der Karte „Einarbeitung“ nur deren Gespräche. Wer nirgends eingetragen ist, bekommt alle.</li><li>Wer eingetragen ist und kein Inhaber oder Admin ist, sieht unter „Gespräche“ nur seine Kampagnen – in der Liste, in den Zahlen und in der Auswahl „Kampagne“. Andere Gespräche kann er nicht öffnen. Inhaber und Admins sehen immer alles.</li><li>Vorspulen: Wer das darf, entscheidet auch, ohne die ganze Aufnahme zu hören. Inhaber und Admins dürfen das immer, alle anderen nur mit dem Haken.</li></ul>
  </div>;
}
