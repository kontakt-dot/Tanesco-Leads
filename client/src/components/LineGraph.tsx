import { useId, useState } from "react";

/**
 * v409: Graphen statt Balken (Wunsch 30.11.: „bau ein Graphen ein und keine Balken“). Eine geglättete Linie – im dunklen Design mit
 * leuchtender Fläche darunter, im hellen nur die Linie (keine rosa Flächen). Die Linie liegt in einem SVG, das sich der Breite anpasst; Punkte,
 * Beschriftungen und die Klickflächen liegen als HTML darüber – so bleiben die Punkte rund und die Schrift scharf.
 * Jeder Abschnitt ist ein Knopf: Drüberfahren zeigt Linie und Karte mit den Zahlen, Klick wählt ihn (z. B. eine Stunde im Stundenverlauf).
 */
export type GraphPoint = { key: string | number; tick?: string; value: number; second?: number; title: string; /** v476: liegt noch in der Zukunft (z. B. die Stunden nach jetzt bei „Heute“) – keine Linie, kein Punkt, keine „0“ */ pending?: boolean };

const W = 1000; const H = 200; const TOP = 14;
const fixed = (value: number) => String(Math.round(value * 10) / 10);

/** Glatter Linienzug durch die Punkte – monoton (wie „monotone X“): Die Kurve schießt nie über einen Wert hinaus und taucht nie unter die Null. */
export function smoothPath(points: Array<[number, number]>): string {
  const n = points.length; if (!n) return ""; if (n === 1) return `M${fixed(points[0][0])},${fixed(points[0][1])}`;
  const slope: number[] = []; const width: number[] = [];
  for (let index = 0; index < n - 1; index += 1) { width[index] = points[index + 1][0] - points[index][0]; slope[index] = width[index] ? (points[index + 1][1] - points[index][1]) / width[index] : 0; }
  const tangent: number[] = new Array(n).fill(0); tangent[0] = slope[0]; tangent[n - 1] = slope[n - 2];
  for (let index = 1; index < n - 1; index += 1) tangent[index] = slope[index - 1] * slope[index] <= 0 ? 0 : (slope[index - 1] + slope[index]) / 2;
  for (let index = 0; index < n - 1; index += 1) {
    if (slope[index] === 0) { tangent[index] = 0; tangent[index + 1] = 0; continue; }
    const a = tangent[index] / slope[index]; const b = tangent[index + 1] / slope[index]; const sum = a * a + b * b;
    if (sum > 9) { const k = 3 / Math.sqrt(sum); tangent[index] = k * a * slope[index]; tangent[index + 1] = k * b * slope[index]; }
  }
  let path = `M${fixed(points[0][0])},${fixed(points[0][1])}`;
  for (let index = 0; index < n - 1; index += 1) {
    const step = width[index] / 3; const [x0, y0] = points[index]; const [x1, y1] = points[index + 1];
    path += `C${fixed(x0 + step)},${fixed(y0 + tangent[index] * step)} ${fixed(x1 - step)},${fixed(y1 - tangent[index + 1] * step)} ${fixed(x1)},${fixed(y1)}`;
  }
  return path;
}

/** Runde Obergrenze und Schritt der Hilfslinien (1, 2, 2,5, 5 × 10ⁿ) – höchstens vier Linien, nur ganze Zahlen. */
export function graphScale(max: number): { top: number; step: number } {
  const target = Math.max(1, max) / 4; const power = Math.pow(10, Math.floor(Math.log10(target))); const unit = target / power;
  const step = Math.max(1, (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 2.5 ? 2.5 : unit <= 5 ? 5 : 10) * power);
  const whole = step < 1 ? 1 : Number.isInteger(step) ? step : Math.ceil(step);
  return { top: Math.max(whole, Math.ceil(Math.max(1, max) / whole) * whole), step: whole };
}

/** Kleiner Verlauf ohne Achsen (z. B. oben rechts in der Kachel „Ausgelieferte Leads“): Linie mit Fläche, der höchste Wert als Punkt. */
export function Sparkline({ values, className = "", title }: { values: number[]; className?: string; title?: string }) {
  const gradient = useId().replace(/:/g, "");
  if (!values.length || !values.some((value) => value > 0)) return null;
  const max = Math.max(...values); const n = values.length;
  const points = values.map((value, index): [number, number] => [n === 1 ? W / 2 : (index / (n - 1)) * W, H - (value / max) * (H - TOP)]);
  const line = smoothPath(points); const peak = values.indexOf(max);
  return <span className={`lg-spark ${className}`} aria-hidden="true" title={title}>
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"><defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" className="lg-area-top" /><stop offset="100%" className="lg-area-bottom" /></linearGradient></defs>
      <path className="lg-area" d={`${line}L${W},${H}L0,${H}Z`} fill={`url(#${gradient})`} /><path className="lg-line" d={line} vectorEffect="non-scaling-stroke" /></svg>
    <i className="lg-spark-peak" style={{ left: `${(points[peak][0] / W) * 100}%`, top: `${(points[peak][1] / H) * 100}%` }} />
  </span>;
}

/**
 * v570 (Frage vom 28.12., 17:01: „Was zeigt der Graph oben rechts – macht das Sinn?“ – 17:03: „mach den Graphen sinnvoller“): der kleine Verlauf mit
 * Bedeutung – gestrichelt der Durchschnitt, am stärksten Punkt seine Zahl, beim Drüberfahren für jeden Punkt Zeit und Anzahl („Mo., 15.12.: 214“).
 * Die Beschriftung unten (erster und letzter Zeitpunkt, Durchschnitt) setzt die Kachel selbst darunter.
 */
export function TrendSpark({ values, labels, title, average, className = "", format = (value: number) => value.toLocaleString("de-DE") }: { values: number[]; labels: string[]; title: string; average: number; className?: string; format?: (value: number) => string }) {
  const gradient = useId().replace(/:/g, ""); const [hover, setHover] = useState<number | null>(null);
  if (values.length < 2 || !values.some((value) => value > 0)) return null; // ein einzelner Punkt ist kein Verlauf
  const max = Math.max(...values); const n = values.length; const last = n - 1;
  const points = values.map((value, index): [number, number] => [n === 1 ? W / 2 : (index / last) * W, H - (value / max) * (H - TOP)]);
  const line = smoothPath(points); const peak = values.indexOf(max); const avgY = H - (Math.min(average, max) / max) * (H - TOP);
  const left = (index: number) => `${(points[index][0] / W) * 100}%`; const top = (index: number) => `${(points[index][1] / H) * 100}%`;
  const side = (index: number) => (n > 1 && index / last > 0.72 ? " is-left" : n > 1 && index / last < 0.18 ? " is-right" : "");
  // die Zahl am stärksten Punkt steht neben dem Punkt (er liegt immer oben) – in der rechten Hälfte links davon, sonst rechts
  const beside = (index: number) => (n > 1 && index / last > 0.5 ? " is-left" : " is-right");
  const move = (event: React.PointerEvent<HTMLSpanElement>) => { const box = event.currentTarget.getBoundingClientRect(); if (box.width <= 0) return; setHover(Math.max(0, Math.min(n - 1, Math.round(((event.clientX - box.left) / box.width) * last)))); };
  return <span className={`lg-spark lg-trend ${className}`} role="img" aria-label={title} onPointerMove={move} onPointerLeave={() => setHover(null)}>
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" className="lg-area-top" /><stop offset="100%" className="lg-area-bottom" /></linearGradient></defs>
      <path className="lg-area" d={`${line}L${W},${H}L0,${H}Z`} fill={`url(#${gradient})`} /><line className="lg-trend-avg" x1="0" x2={W} y1={fixed(avgY)} y2={fixed(avgY)} vectorEffect="non-scaling-stroke" /><path className="lg-line" d={line} vectorEffect="non-scaling-stroke" /></svg>
    <i className="lg-spark-peak" style={{ left: left(peak), top: top(peak) }} />
    {hover === null || hover === peak ? <b className={`lg-trend-peak${beside(peak)}`} style={{ left: left(peak), top: top(peak) }} aria-hidden="true">{format(max)}</b> : null}
    {hover !== null ? <><span className="lg-trend-cross" style={{ left: left(hover) }} aria-hidden="true" /><span className="lg-trend-dot" style={{ left: left(hover), top: top(hover) }} aria-hidden="true" /><span className={`lg-trend-tip${side(hover)}`} style={{ left: left(hover) }} role="status">{labels[hover] ?? ""}: <b>{format(values[hover])}</b></span></> : null}
  </span>;
}

/**
 * v511 (Bild vom 14.12., 18:46, Handy: „das ist so zusammengeschoben, das Datum und sowas – mach das passend“): Die Beschriftung unten in zwei Teilen,
 * z. B. „Mo.,“ und „16.11.“ – am Rechner nebeneinander wie bisher, auf dem Handy untereinander (siehe bausteine.css). Ohne Leerzeichen bleibt sie ein Teil („09:00“, „Jan“).
 */
export function tickParts(tick: string) {
  const cut = tick.indexOf(" "); if (cut <= 0) return tick;
  return <><b className="lg-tick-a">{tick.slice(0, cut)}</b> <small className="lg-tick-b">{tick.slice(cut + 1)}</small></>;
}

/**
 * Der große Graph: Hauptwerte als Linie (mit Fläche), wahlweise zweite Werte gestrichelt (z. B. „vorab abgelehnt“). Beschriftet werden nur der
 * höchste Punkt und der gewählte bzw. berührte – nicht jeder. Links leise Hilfslinien mit Zahlen, unten die Zeitpunkte („tick“).
 */
export function LineGraph({ points, label, mainName, secondName, selected = null, onSelect, className = "", format = (value: number) => value.toLocaleString("de-DE") }: { points: GraphPoint[]; label: string; mainName: string; secondName?: string; selected?: string | number | null; onSelect?: (key: string | number) => void; className?: string; format?: (value: number) => string }) {
  const gradient = useId().replace(/:/g, ""); const [hover, setHover] = useState<number | null>(null);
  const n = points.length; if (!n) return null;
  // v476: Punkte, die noch in der Zukunft liegen, stehen hinten – die Linie endet beim letzten Punkt, der schon war
  const firstPending = points.findIndex((point) => point.pending); const shown = firstPending < 0 ? points : points.slice(0, firstPending); const last = shown.length - 1;
  const max = Math.max(0, ...shown.map((point) => Math.max(point.value, point.second ?? 0)));
  const { top, step } = graphScale(max);
  const x = (index: number) => ((index + 0.5) / n) * W; const y = (value: number) => H - (value / top) * (H - TOP);
  const left = (index: number) => `${((index + 0.5) / n) * 100}%`; const height = (value: number) => `${(y(value) / H) * 100}%`;
  const line = smoothPath(shown.map((point, index) => [x(index), y(point.value)]));
  const hasSecond = shown.some((point) => (point.second ?? 0) > 0);
  const second = hasSecond ? smoothPath(shown.map((point, index) => [x(index), y(point.second ?? 0)])) : "";
  const peak = max > 0 ? shown.findIndex((point) => point.value === Math.max(...shown.map((item) => item.value))) : -1;
  const chosen = points.findIndex((point) => point.key === selected && !point.pending); const active = hover ?? (chosen >= 0 ? chosen : null);
  const marks = Array.from(new Set([peak, active].filter((index): index is number => index !== null && index >= 0 && !points[index].pending && points[index].value > 0)));
  const ticks: number[] = []; for (let value = step; value <= top; value += step) ticks.push(value);
  const tip = hover !== null ? points[hover] : null; const tipLines = tip ? tip.title.split("\n") : [];
  return <div className={`lg ${className}`} role="group" aria-label={label}>
    <div className="lg-plot" onMouseLeave={() => setHover(null)}>
      <div className="lg-grid" aria-hidden="true">{ticks.map((value) => <span key={value} style={{ top: height(value) }}><em>{format(value)}</em></span>)}<span className="is-base" style={{ top: "100%" }} /></div>
      <svg className="lg-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" className="lg-area-top" /><stop offset="100%" className="lg-area-bottom" /></linearGradient></defs>
        {last >= 0 && <path className="lg-area" d={`${line}L${fixed(x(last))},${H}L${fixed(x(0))},${H}Z`} fill={`url(#${gradient})`} />}
        {hasSecond && <path className="lg-line is-second" d={second} vectorEffect="non-scaling-stroke" />}
        <path className="lg-line" d={line} vectorEffect="non-scaling-stroke" />
      </svg>
      {firstPending >= 0 && <span className="lg-future" style={{ left: `${(firstPending / n) * 100}%` }} aria-hidden="true"><em>kommt noch</em></span>}
      {active !== null && <span className="lg-cross" style={{ left: left(active) }} aria-hidden="true" />}
      <div className="lg-dots" aria-hidden="true">
        {hasSecond && shown.map((point, index) => (point.second ?? 0) > 0 ? <i key={`second-${point.key}`} className="lg-dot is-second" style={{ left: left(index), top: height(point.second ?? 0) }} /> : null)}
        {shown.map((point, index) => point.value > 0 || index === active ? <i key={point.key} className={`lg-dot${index === active ? " is-active" : ""}${index === peak ? " is-peak" : ""}`} style={{ left: left(index), top: height(point.value) }} /> : null)}
        {marks.map((index) => <b key={`mark-${points[index].key}`} className={`lg-mark${index === active ? " is-active" : ""}`} style={{ left: left(index), top: height(points[index].value) }}>{format(points[index].value)}</b>)}
      </div>
      <div className="lg-hits">{points.map((point, index) => <button key={point.key} type="button" className={`lg-hit${index === chosen ? " is-selected" : ""}${point.pending ? " is-pending" : ""}`} aria-label={point.title} aria-pressed={onSelect && !point.pending ? index === chosen : undefined} aria-disabled={point.pending || undefined} onMouseEnter={() => setHover(index)} onFocus={() => setHover(index)} onBlur={() => setHover(null)} onClick={() => { if (!point.pending) onSelect?.(point.key); }} />)}</div>
      {tip && hover !== null && <div className={`lg-tip${(hover + 0.5) / n > 0.62 ? " is-left" : ""}`} style={{ left: left(hover) }} role="status"><strong>{tipLines[0]}</strong>{tipLines.slice(1, 7).map((text, index) => <span key={index}>{text}</span>)}{tipLines.length > 7 && <span>+ {tipLines.length - 7} weitere</span>}</div>}
    </div>
    <div className="lg-ticks" aria-hidden="true">{points.map((point, index) => point.tick ? <span key={point.key} style={{ left: left(index) }}>{tickParts(point.tick)}</span> : null)}</div>
    <div className="lg-key" aria-hidden="true"><span><i />{mainName}</span>{hasSecond && secondName && <span><i className="is-second" />{secondName}</span>}</div>
  </div>;
}
