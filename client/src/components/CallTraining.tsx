import { trpc } from "@/lib/trpc";
import { Award, Check, Crown, Gem, Headphones, Medal, MessageSquareWarning, Play, Trophy } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { HEARD_PERCENT, heardPercent, heardSeconds, isHeard, listenNeedMet, mergeRanges, resumePoint, passageHeard, passagesDone, listenerScopeText, milestoneBadges, milestoneMessage, milestoneTier, nextListenMilestone, rewardOf, TIER_LABEL, toNextMilestone, trainingScopeText, isTeamPeriod, TEAM_PERIOD_TITLE, TEAM_PERIODS, type HeardRange, type ListenNeed, type MilestoneTier, type TeamPeriod } from "../../../shared/call-training";
import { clock } from "../../../shared/call-timeline";

/**
 * Einarbeitung (v410) auf der Seite „Gespräche“:
 * - Karte über der Liste: wie viele Gespräche warten, das nächste (das älteste zuerst), die eigenen Zahlen, die Abzeichen und das Team (seit v479 mit Zeitraum).
 * - Im Gespräch: wie weit es angehört ist (seit v413 zählt erst die ganze Aufnahme, vorher 80 %), und nach dem Anhören ein Haken – bei 10, 25, 50, 100 … eine Erfolgsmeldung.
 */
const de = (value: number) => value.toLocaleString("de-DE");
const DAY = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long" });
/**
 * v451 (Wunsch vom 08.12.: „bei der Einarbeitung will ich beide Kampagnen auswählen können oder nur eine“): Welche Kampagne man gerade anhört –
 * gemerkt im Browser, damit „Nächstes Gespräch anhören“ auch im Gespräch dieselbe Kampagne nimmt. Leer = alle.
 */
const CAMPAIGN_KEY = "tanesco.einarbeitung.kampagne";
export function chosenTrainingCampaign(): string { try { return window.localStorage.getItem(CAMPAIGN_KEY) ?? ""; } catch { return ""; } }
function rememberTrainingCampaign(value: string) { try { if (value) window.localStorage.setItem(CAMPAIGN_KEY, value); else window.localStorage.removeItem(CAMPAIGN_KEY); } catch { /* ohne Speicher: gilt bis zum Neuladen */ } }
/**
 * v479 (Wunsch vom 10.12.: „… sodass ich wirklich alles sehe, was abgehört wurde seit dieser Woche“): Zeitraum der Team-Tabelle –
 * gemerkt im Browser. Ohne Wahl: seit Beginn der Einarbeitung (wie bisher).
 */
const TEAM_PERIOD_KEY = "tanesco.einarbeitung.team-zeitraum";
function chosenTeamPeriod(): TeamPeriod { try { const value = window.localStorage.getItem(TEAM_PERIOD_KEY); return isTeamPeriod(value) ? value : "beginn"; } catch { return "beginn"; } }
function rememberTeamPeriod(value: TeamPeriod) { try { if (value === "beginn") window.localStorage.removeItem(TEAM_PERIOD_KEY); else window.localStorage.setItem(TEAM_PERIOD_KEY, value); } catch { /* ohne Speicher: gilt bis zum Neuladen */ } }
/** „seit 2 Stunden“ – wie lange das älteste Gespräch schon wartet (ausgeschrieben: der Satz endet damit). */
export function waitedText(at: Date | string | null | undefined, now: number = Date.now()): string {
  if (!at) return ""; const minutes = Math.max(0, Math.round((now - new Date(at).getTime()) / 60_000));
  if (minutes < 1) return "seit gerade eben"; if (minutes < 60) return minutes === 1 ? "seit einer Minute" : `seit ${minutes} Minuten`;
  const hours = Math.round(minutes / 60); if (hours < 24) return hours === 1 ? "seit einer Stunde" : `seit ${hours} Stunden`;
  const days = Math.round(hours / 24); return days === 1 ? "seit einem Tag" : `seit ${days} Tagen`;
}

/* ─────────────── Mithören: was gelaufen ist, wird gesammelt und gemeldet ─────────────── */

export type ListenSnapshot = { percent: number; heard: boolean; /** v493: Stufe 2 – wie viele der roten und orangen Stellen schon gelaufen sind */ passages: number };
export type ListenStart = { ranges: HeardRange[]; heard: boolean; percent: number; durationSeconds: number | null } | null | undefined;
export type ListenTracker = { onHeard: (from: number, to: number, length: number) => void; subscribe: (listener: (snapshot: ListenSnapshot) => void) => () => void; snapshot: () => ListenSnapshot; /** v493: was gelaufen ist (für die Haken an den Stellen) */ heardRanges: () => { ranges: HeardRange[]; length: number } };
/**
 * Sammelt, welche Stellen der Aufnahme gelaufen sind, und meldet sie: alle 10 % (mindestens alle 5 Sekunden), sofort beim Erreichen von
 * 100 % (die ganze Aufnahme) und beim Verlassen des Gesprächs. Die Seite wird dafür nicht neu gezeichnet – nur die kleine Anzeige darunter.
 * `loud`: in der Einarbeitung gibt es nach jedem angehörten Gespräch einen Haken und bei den Marken eine Erfolgsmeldung.
 */
/**
 * v544 (Wunsch vom 22.12., 17:52: „… bis 25 % anhört und dann kurz die Seite verlässt … dass dann die 25 % gespeichert bleiben“): Was in diesem Browserfenster
 * schon gelaufen ist, je Gespräch – auch wenn die Meldung an den Server beim Verlassen noch unterwegs ist. Nach dem Neuladen kommt der Stand vom Server.
 */
const SESSION_HEARD = new Map<number, { ranges: HeardRange[]; length: number }>();
export function useListenTracker(callId: number, start: ListenStart, loud: boolean, /** v438: false = nichts melden (Agenten hören nur nach) */ report = true, /** v493: was reicht – ohne Angabe die ganze Aufnahme, in Stufe 2 die roten und orangen Stellen */ need: ListenNeed | null = null) {
  const reportRef = useRef(report); reportRef.current = report; const needRef = useRef(need); needRef.current = need;
  const utils = trpc.useUtils(); const utilsRef = useRef(utils); utilsRef.current = utils;
  const cached = SESSION_HEARD.get(callId); // v544: der Stand dieses Fensters (z. B. kurz eine andere Seite und zurück)
  const ranges = useRef<HeardRange[]>(cached ? cached.ranges : []); const length = useRef(cached ? cached.length : 0); const sent = useRef(0); const percent = useRef(0); const heardRef = useRef(false); const askedHeard = useRef(false);
  const busy = useRef(false); const again = useRef(false); const loudRef = useRef(loud); loudRef.current = loud;
  const listeners = useRef(new Set<(snapshot: ListenSnapshot) => void>());
  const [heard, setHeard] = useState(false); const [party, setParty] = useState<number | null>(null);
  const done = useRef(0);
  // v544: Wo es weitergeht – das Ende dessen, was von Anfang an ohne Lücke gelaufen ist (der Abspieler springt dorthin, solange noch nichts angefasst wurde)
  const [resumeAt, setResumeAt] = useState<number | null>(() => (cached ? resumePoint(cached.ranges, cached.length || null) : null));
  const notify = useCallback(() => { const snapshot = { percent: percent.current, heard: heardRef.current, passages: done.current }; listeners.current.forEach((listener) => listener(snapshot)); }, []);
  // Stand vom Server (auch von einem früheren Besuch) – einmal übernehmen
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !start) return; seeded.current = true;
    if (start.durationSeconds && !length.current) length.current = start.durationSeconds;
    ranges.current = mergeRanges([...start.ranges, ...ranges.current], length.current || null); sent.current = Math.max(sent.current, heardSeconds(start.ranges));
    percent.current = Math.max(percent.current, start.percent, heardPercent(ranges.current, length.current)); done.current = passagesDone(needRef.current, ranges.current, length.current || start.durationSeconds); if (start.heard) { heardRef.current = true; setHeard(true); }
    setResumeAt(resumePoint(ranges.current, length.current || null)); // v544
    notify();
  }, [start, notify]);
  const flush = useCallback((force = false) => {
    if (!reportRef.current) return; // v438: Agent – nichts melden
    const covered = heardSeconds(ranges.current); const reached = !heardRef.current && !askedHeard.current && (needRef.current ? listenNeedMet(needRef.current, ranges.current, length.current) : isHeard(ranges.current, length.current)); // ganz gehört (v493: in Stufe 2 die roten und orangen Stellen): sofort melden (einmal)
    if (covered - sent.current < (force ? 1 : Math.max(5, length.current * 0.1)) && !reached) return;
    if (busy.current) { again.current = true; return; }
    busy.current = true; sent.current = covered; if (reached) askedHeard.current = true;
    const utils = utilsRef.current;
    void utils.client.leadops.reportCallListening.mutate({ callId, ranges: ranges.current.map(([from, to]) => [from, to] as [number, number]), duration: length.current || null })
      .then((result) => {
        percent.current = Math.max(percent.current, result.percent);
        if (result.heard && !heardRef.current) { heardRef.current = true; setHeard(true); }
        notify();
        if (result.justHeard) {
          void utils.leadops.callTraining.invalidate();
          if (loudRef.current) { if (result.milestone) setParty(result.milestone); else toast.success(`Angehört ✓ – ${de(result.total)} ${result.total === 1 ? "Gespräch" : "Gespräche"} insgesamt. ${toNextMilestone(result.total).replace(/\.$/, "")} (${TIER_LABEL[milestoneTier(nextListenMilestone(result.total))]}).`); }
        }
      })
      .catch(() => { sent.current = 0; askedHeard.current = false; }) // nicht angekommen: beim nächsten Mal alles noch einmal
      .finally(() => { busy.current = false; if (again.current) { again.current = false; flush(); } });
  }, [callId, notify]);
  const onHeard = useCallback((from: number, to: number, total: number) => {
    if (total > 0) length.current = total;
    ranges.current = mergeRanges([...ranges.current, [from, to]], length.current || null);
    SESSION_HEARD.set(callId, { ranges: ranges.current, length: length.current }); // v544
    const next = heardPercent(ranges.current, length.current); const passages = passagesDone(needRef.current, ranges.current, length.current); if (next > percent.current || passages !== done.current) { percent.current = Math.max(percent.current, next); done.current = passages; notify(); }
    flush();
  }, [callId, flush, notify]);
  useEffect(() => () => flush(true), [flush]); // beim Verlassen: den Rest noch melden
  const tracker = useMemo<ListenTracker>(() => ({ onHeard, subscribe: (listener) => { listeners.current.add(listener); return () => { listeners.current.delete(listener); }; }, snapshot: () => ({ percent: percent.current, heard: heardRef.current, passages: done.current }), heardRanges: () => ({ ranges: ranges.current, length: length.current }) }), [onHeard]);
  return { tracker, heard, party, closeParty: useCallback(() => setParty(null), []), /** v544 */ resumeAt };
}

/** Anzeige unter dem Abspieler: wie weit angehört (seit v413 bis 100 %, vorher mit der Marke bei 80 %). Zeichnet nur sich selbst neu. */
export function ListenMeter({ tracker, locked, training = true, need = null, onJump = null }: { tracker: ListenTracker; locked: boolean; /** v413: ohne Einarbeitung gibt es keine Erfolge – dann heißt es „du kannst entscheiden“ */ training?: boolean; /** v493: Stufe 2 – nur die roten und orangen Stellen */ need?: ListenNeed | null; /** v493: zu einer Stelle springen */ onJump?: ((seconds: number) => void) | null }) {
  const [snap, setSnap] = useState<ListenSnapshot>(() => tracker.snapshot());
  useEffect(() => { setSnap(tracker.snapshot()); return tracker.subscribe(setSnap); }, [tracker]);
  if (need?.kind === "keine") return <div className="tr-meter is-heard is-level2"><span className="tr-meter-text"><Check aria-hidden="true" />Stufe 2: Die KI sagt grün, nichts ist rot oder orange – du kannst gleich entscheiden.</span></div>;
  if (need?.kind === "stellen") {
    const { ranges, length } = tracker.heardRanges(); const total = need.passages.length;
    return <div className={`tr-meter is-level2 ${snap.heard ? "is-heard" : ""}`}>
      <span className="tr-meter-bar" aria-hidden="true"><i style={{ width: `${Math.round((Math.min(snap.passages, total) / Math.max(1, total)) * 100)}%` }} /></span>
      <span className="tr-meter-text">{snap.heard ? <><Check aria-hidden="true" />{training ? "Rote und orange Stellen angehört – zählt für deine Erfolge" : "Rote und orange Stellen angehört – du kannst jetzt entscheiden"}</> : <>Stufe 2: <b>{Math.min(snap.passages, total)} von {total}</b> {total === 1 ? "roten oder orangen Stelle" : "roten und orangen Stellen"} angehört · danach {locked ? "kannst du entscheiden" : "zählt es"}</>}</span>
      <ul className="tr-passages" aria-label="Rote und orange Stellen">{need.passages.map((passage) => { const heard = passageHeard(ranges, passage.at, length || null); return <li key={passage.id} className={`is-${passage.tone} ${heard ? "is-heard" : ""}`}><button type="button" disabled={!onJump} title={`${passage.label} – ${passage.result}. Hier anhören.`} onClick={() => onJump?.(Math.max(0, passage.at - 3))}><i aria-hidden="true" /><b>{clock(passage.at)}</b><span>{passage.label}</span><small>{passage.result}</small>{heard ? <Check aria-label="angehört" /> : null}</button></li>; })}</ul>
      <span className="sr-only" role="status">{snap.heard ? "Rote und orange Stellen angehört." : ""}</span>
    </div>;
  }
  const shown = snap.heard ? HEARD_PERCENT : Math.min(snap.percent, HEARD_PERCENT - 1); // 100 % erst, wenn es wirklich gezählt hat
  return <div className={`tr-meter ${snap.heard ? "is-heard" : ""}`}>
    <span className="tr-meter-bar" aria-hidden="true"><i style={{ width: `${shown}%` }} /></span>
    <span className="tr-meter-text">{snap.heard ? <><Check aria-hidden="true" />{training ? "Angehört – zählt für deine Erfolge" : "Angehört – du kannst jetzt entscheiden"}</> : <>Angehört: <b>{shown} %</b> · bei {HEARD_PERCENT} % {locked ? "kannst du entscheiden" : "zählt es"}</>}</span>
    <span className="sr-only" role="status">{snap.heard ? "Gespräch angehört." : ""}</span>
  </div>;
}

/* ─────────────── Erfolgsmeldung ─────────────── */

const PIECES = Array.from({ length: 260 }, (_, index) => ({ left: (index * 37 + 11) % 100, delay: ((index * 7) % 18) / 10 + Math.floor(index / 90) * 0.9, duration: 2.4 + ((index * 5) % 9) / 6, drift: ((index * 13) % 21) - 10, spin: 260 + ((index * 47) % 400), tone: index % 5, wide: index % 3 === 0 }));
/** v429: Feuerwerk – Stellen am Himmel und Verzögerung je Ausbruch; Goldregen – feine Streifen. */
const BURSTS = [{ left: 22, top: 24, delay: 0.15 }, { left: 78, top: 20, delay: 0.55 }, { left: 50, top: 12, delay: 1.0 }, { left: 14, top: 52, delay: 1.45 }, { left: 86, top: 48, delay: 1.9 }, { left: 64, top: 34, delay: 2.4 }];
const RAIN = Array.from({ length: 46 }, (_, index) => ({ left: (index * 29 + 7) % 100, delay: ((index * 11) % 30) / 10, duration: 1.6 + ((index * 7) % 10) / 8 }));
const TIER_ICON: Record<MilestoneTier, typeof Trophy> = { bronze: Medal, silber: Award, gold: Trophy, legende: Crown };
/**
 * Großer Moment bei 10, 25, 50, 100 … angehörten Gesprächen: Konfetti, Abzeichen, ein Satz – schließt mit „Weiter“, Esc oder von selbst.
 * v429 (Wunsch vom 02.12.: „immer mehr Belohnungseffekte“): je Etappe mehr Konfetti; ab Silber Feuerwerk, ab Gold mehr davon und ein glänzendes
 * Abzeichen, ab 1.000 („Legende“) Krone und Goldregen. Wer weniger Bewegung eingestellt hat, sieht nur die Karte.
 */
export function MilestoneParty({ value, onClose }: { value: number; onClose: () => void }) {
  const message = milestoneMessage(value); const button = useRef<HTMLButtonElement>(null); const reward = rewardOf(value); const Icon = TIER_ICON[reward.tier];
  useEffect(() => {
    button.current?.focus();
    const timer = window.setTimeout(onClose, reward.seconds * 1000); const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey); return () => { window.clearTimeout(timer); window.removeEventListener("keydown", onKey); };
  }, [onClose, reward.seconds]);
  if (typeof document === "undefined") return null;
  return createPortal(<div className={`tr-party is-${reward.tier}`} role="dialog" aria-modal="true" aria-labelledby="tr-party-title" aria-describedby="tr-party-text" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="tr-confetti" aria-hidden="true">{PIECES.slice(0, reward.confetti).map((piece, index) => <i key={index} className={`is-c${piece.tone} ${piece.wide ? "is-wide" : ""}`} style={{ left: `${piece.left}%`, animationDelay: `${piece.delay}s`, animationDuration: `${piece.duration}s`, ["--drift" as string]: `${piece.drift}vw`, ["--spin" as string]: `${piece.spin}deg` }} />)}</div>
    {reward.fireworks > 0 && <div className="tr-fireworks" aria-hidden="true">{BURSTS.slice(0, reward.fireworks).map((burst, index) => <span key={index} className={`tr-burst is-b${index % 3}`} style={{ left: `${burst.left}%`, top: `${burst.top}%`, animationDelay: `${burst.delay}s` }}>{Array.from({ length: 12 }, (_, spark) => <i key={spark} style={{ ["--turn" as string]: `${spark * 30}deg`, animationDelay: `${burst.delay}s` }} />)}</span>)}</div>}
    {reward.goldRain && <div className="tr-goldrain" aria-hidden="true">{RAIN.map((drop, index) => <i key={index} style={{ left: `${drop.left}%`, animationDelay: `${drop.delay}s`, animationDuration: `${drop.duration}s` }} />)}</div>}
    <div className="tr-party-card">
      <span className="tr-tier">{reward.tier === "legende" ? "Legende" : `${TIER_LABEL[reward.tier]}-Etappe`}</span>
      <span className="tr-medal" aria-hidden="true"><Icon /><b>{de(value)}</b></span>
      <h2 id="tr-party-title">{message.title}</h2>
      <p id="tr-party-text">{message.text}</p>
      <p className="tr-party-next">Nächstes Ziel: {de(nextListenMilestone(value))} Gespräche</p>
      <button ref={button} type="button" className="tr-party-go" onClick={onClose}>Weiter</button>
    </div>
  </div>, document.body);
}

/* ─────────────── Karte über der Gesprächsliste ─────────────── */

/**
 * Abzeichen: geschaffte Etappen mit Haken, die nächste hervorgehoben, dahinter alle weiteren bis 1.000 (seit v429) – in den Farben ihrer Stufe
 * (Bronze, Silber, Gold, Legende), damit man sieht, worauf man hinarbeitet.
 */
export function MilestoneBadges({ total }: { total: number }) {
  return <ol className="tr-badges" aria-label="Etappen">{milestoneBadges(total).map((badge) => { const Icon = badge.tier === "legende" ? Crown : badge.tier === "gold" ? Gem : Trophy; return <li key={badge.value} className={`tier-${badge.tier} ${badge.reached ? "is-reached" : badge.next ? "is-next" : ""}`.trim()} title={badge.reached ? `${de(badge.value)} Gespräche angehört – geschafft (${TIER_LABEL[badge.tier]})` : badge.next ? `Als Nächstes: ${de(badge.value)} – ${toNextMilestone(total)}` : `${de(badge.value)} Gespräche – ${TIER_LABEL[badge.tier]}`}>
    <span className="tr-badge-icon" aria-hidden="true">{badge.reached ? <Check /> : <Icon />}</span><b>{de(badge.value)}</b><span className="sr-only">{badge.reached ? " – geschafft" : badge.next ? " – als Nächstes" : ""}</span>
  </li>; })}</ol>;
}
function Ring({ total, progress }: { total: number; progress: number }) {
  const radius = 44; const around = 2 * Math.PI * radius;
  return <div className={`tr-ring is-${milestoneTier(nextListenMilestone(total))}`} role="img" aria-label={`${de(total)} ${total === 1 ? "Gespräch" : "Gespräche"} angehört`}>
    <svg viewBox="0 0 100 100" aria-hidden="true"><circle className="tr-ring-track" cx="50" cy="50" r={radius} /><circle className="tr-ring-fill" cx="50" cy="50" r={radius} strokeDasharray={`${(around * progress).toFixed(2)} ${around.toFixed(2)}`} transform="rotate(-90 50 50)" /></svg>
    <span className="tr-ring-num"><b>{de(total)}</b><small>angehört</small></span>
  </div>;
}
/** Die Karte zeigt sich nur, solange die Einarbeitung läuft. v444: für Admins mit dem Weg zu den „KI-Abweichungen“. */
export function TrainingCard({ onOpen, onDeviations }: { onOpen: (callId: number) => void; /** v444: Übersicht „KI-Abweichungen“ (nur Admins) */ onDeviations?: () => void }) {
  const [campaign, setCampaign] = useState(chosenTrainingCampaign);
  const choose = (value: string) => { setCampaign(value); rememberTrainingCampaign(value); };
  const [teamPeriod, setTeamPeriod] = useState<TeamPeriod>(chosenTeamPeriod); // v479
  const chooseTeamPeriod = (value: TeamPeriod) => { setTeamPeriod(value); rememberTeamPeriod(value); };
  const input = campaign || teamPeriod !== "beginn" ? { ...(campaign ? { campaign } : {}), ...(teamPeriod !== "beginn" ? { teamPeriod } : {}) } : undefined;
  const overview = trpc.leadops.callTraining.useQuery(input, { retry: false, refetchInterval: 30_000, placeholderData: (previous) => previous /* beim Wechsel des Zeitraums bleibt die Karte stehen */ });
  // v463 (Frage vom 09.12.: „Ich habe ausgewählt, dass die Einarbeitung nur für Wattfox gilt – wieso werden hier beide Kampagnen angezeigt?“):
  // Eine früher gewählte Kampagne, die nicht (mehr) in der Einarbeitung ist, blieb als Knopf stehen („Golden Leads 0“). Jetzt fällt sie weg.
  const scope = overview.data?.campaigns ?? null;
  const outOfScope = Boolean(campaign && scope?.length && !scope.some((name) => name.toLowerCase() === campaign.toLowerCase()));
  useEffect(() => { if (outOfScope) choose(""); }, [outOfScope]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = overview.data; if (!data?.on) return null;
  // v451: Warten Gespräche aus mehr als einer Kampagne (oder ist eine gewählt), wählt man hier „beide“ bzw. „alle“ oder nur eine
  const queueCampaigns = (data.queueCampaigns ?? []).filter((item) => !scope?.length || scope.some((name) => name.toLowerCase() === item.name.toLowerCase())); // v463: nur Kampagnen der Einarbeitung
  const chooser = queueCampaigns.length > 1 || Boolean(campaign && !outOfScope);
  const { me } = data; const span = Math.max(1, me.next - me.previous); const progress = Math.max(0, Math.min(1, (me.total - me.previous) / span));
  const since = data.since ? new Date(data.since) : null;
  return <section className="tr-card" aria-labelledby="tr-card-title">
    <div className="tr-top">
      <Ring total={me.total} progress={progress} />
      <div className="tr-main">
        <h2 id="tr-card-title"><Headphones aria-hidden="true" />Einarbeitung{since ? <span className="tr-since">läuft seit {DAY.format(since)}</span> : null}{data.campaigns?.length ? <span className={`tr-scope ${data.assigned ? "is-mine" : ""}`}>{/* v466: wer bei Kampagnen eingetragen ist („Wer hört?“), liest „du hörst …“ */ data.assigned ? listenerScopeText(data.campaigns) : trainingScopeText(data.campaigns)}</span> : null}</h2>
        {chooser && <div className="tr-campaigns" role="group" aria-label="Welche Kampagne anhören?">
          <button type="button" className={!campaign ? "is-on" : ""} aria-pressed={!campaign} onClick={() => choose("")}>{queueCampaigns.length === 2 ? "Beide" : "Alle"}</button>
          {queueCampaigns.map((item) => <button key={item.name} type="button" className={campaign === item.name ? "is-on" : ""} aria-pressed={campaign === item.name} onClick={() => choose(item.name)}>{item.name}<b>{de(item.waiting)}</b></button>)}
          {campaign && !outOfScope && !queueCampaigns.some((item) => item.name === campaign) ? <button type="button" className="is-on" aria-pressed="true" onClick={() => choose("")}>{campaign}<b>0</b></button> : null}
        </div>}
        <p className="tr-lead">{data.waiting ? <>Die KI schlägt vor, ein Mensch entscheidet. <b>{data.waiting === 1 ? "1 Gespräch wartet" : `${de(data.waiting)} Gespräche warten`}</b> aufs Anhören{data.next ? <> – das älteste {waitedText(data.next.at)}</> : null}.</> : <>Alles angehört – gerade wartet kein Gespräch. Neue Gespräche erscheinen hier von selbst.</>}</p>
        <div className="tr-actions">{data.next && <button type="button" className="tr-go" onClick={() => onOpen(data.next!.callId)}><Play aria-hidden="true" />Nächstes Gespräch anhören</button>}<span className="tr-goal">{toNextMilestone(me.total)}</span>{onDeviations && <button type="button" className="tr-deviations" onClick={onDeviations} title="Wo Mensch und KI nicht einig sind – mit Grund und Notiz"><MessageSquareWarning aria-hidden="true" />KI-Abweichungen{data.deviationsOpen ? <b>{de(data.deviationsOpen)} offen</b> : null}</button>}</div>
      </div>
      <dl className="tr-stats">
        <div><dt>Heute angehört</dt><dd>{de(me.today)}</dd></div>
        <div><dt>Entschieden</dt><dd>{de(me.decided)}</dd></div>
        <div><dt>Einig mit der KI</dt><dd>{me.agreement === null ? "–" : `${me.agreement} %`}</dd></div>
      </dl>
    </div>
    <MilestoneBadges total={me.total} />
    {/* v479: Zeitraum der Team-Tabelle – gerechnet aus dem Gespeicherten, Ein- und Ausschalten ändert daran nichts. Die Tabelle steht immer da, damit man den Zeitraum wechseln kann. */}
    <div className="tr-team"><div className="tr-team-head"><h3>{TEAM_PERIOD_TITLE[teamPeriod]}</h3>
      <div className="tr-team-periods" role="group" aria-label="Zeitraum der Team-Tabelle">{TEAM_PERIODS.map(([key, label]) => <button key={key} type="button" className={teamPeriod === key ? "is-on" : ""} aria-pressed={teamPeriod === key} onClick={() => chooseTeamPeriod(key)}>{label}</button>)}</div></div>
      {data.team.length > 0 ? <table className="no-stack"><thead><tr><th scope="col">Name</th><th scope="col">Angehört</th><th scope="col">Entschieden</th><th scope="col">Einig mit der KI</th></tr></thead>
        <tbody>{data.team.map((row) => <tr key={row.userId} className={row.me ? "is-me" : ""}><th scope="row">{row.name}{row.me ? <small> (du)</small> : null}</th><td>{de(row.heard)}</td><td>{de(row.decided)}</td><td>{row.agreement === null ? "–" : `${row.agreement} %`}</td></tr>)}</tbody></table>
        : <p className="tr-team-empty">{teamPeriod === "beginn" ? "Seit Beginn der Einarbeitung hat noch niemand ein Gespräch ganz angehört oder entschieden." : "In diesem Zeitraum hat niemand ein Gespräch ganz angehört oder entschieden."}</p>}</div>
  </section>;
}
