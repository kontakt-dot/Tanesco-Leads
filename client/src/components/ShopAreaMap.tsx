import map from "@/data/germany-map.json";
import { loadPlzGeo, plzGeoSync, type PlzGeo } from "@/lib/plz-geo";
import { useEffect, useMemo, useState } from "react";
import { geoLabel, normalizeZones, postcodesInArea, type GeoChoice } from "../../../shared/shop";

/**
 * Kleine Deutschlandkarte zum Gebiet einer Shop-Buchung (v396): Bundesländer als Flächen, Umkreise und PLZ-Bereiche als Punkte
 * (eine je Postleitzahl im Gebiet), Umkreise zusätzlich als gestrichelter Kreis. Dieselbe Karte und Projektion wie Dashboard und Gebietskarte.
 */
type MapFile = { viewBox: number[]; states: Array<{ id: string; name: string; d: string }> };
const MAP = map as unknown as MapFile;

export default function ShopAreaMap({ geo, compact = false }: { geo: GeoChoice; compact?: boolean }) {
  const [plz, setPlz] = useState<PlzGeo | null>(() => plzGeoSync());
  useEffect(() => { if (!plz) void loadPlzGeo().then(setPlz).catch(() => undefined); }, [plz]);
  const key = JSON.stringify(geo);
  const zones = useMemo(() => normalizeZones(geo.scope, geo.zones), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const picked = geo.scope === "state" ? new Set(zones.map((zone) => zone.value)) : null;
  const area = useMemo(() => {
    if (!plz || geo.scope === "nationwide" || geo.scope === "state") return { dots: [] as Array<{ x: number; y: number }>, count: 0 };
    const codes = postcodesInArea(geo, plz.lookup);
    return { dots: codes.map((code) => { const entry = plz.entries.get(code); return entry ? plz.project(entry.lng, entry.lat) : null; }).filter((dot): dot is { x: number; y: number } => Boolean(dot)), count: codes.length };
  }, [plz, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const circles = useMemo(() => {
    if (!plz || (geo.scope !== "regional" && geo.scope !== "multi_radius")) return [];
    const list = geo.scope === "regional" ? [{ center: String(geo.postalCode ?? "").trim(), km: Number(geo.radiusKm) || 0 }] : zones.map((zone) => ({ center: zone.value, km: Number(zone.radiusKm) || 0 }));
    return list.flatMap(({ center, km }) => { const entry = plz.entries.get(center); if (!entry || km <= 0) return []; const middle = plz.project(entry.lng, entry.lat); const edge = plz.project(entry.lng, entry.lat + km / 111.32); return [{ x: middle.x, y: middle.y, r: Math.max(3, Math.abs(middle.y - edge.y)) }]; });
  }, [plz, key, zones]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = geoLabel(geo);
  const caption = geo.scope === "nationwide" ? "ganz Deutschland" : geo.scope === "state" ? (zones.length ? `${zones.length} ${zones.length === 1 ? "Bundesland" : "Bundesländer"}` : "noch kein Bundesland gewählt") : !plz ? "Karte wird geladen …" : area.count ? `≈ ${area.count.toLocaleString("de-DE")} Postleitzahlen im Gebiet` : "noch kein Gebiet gewählt";
  return <figure className={`sp-map ${compact ? "is-compact" : ""}`}>
    <svg viewBox={MAP.viewBox.join(" ")} role="img" aria-label={`Karte: ${label}`}>
      {MAP.states.map((state) => <path key={state.id} d={state.d} className={geo.scope === "nationwide" || picked?.has(state.name) ? "is-on" : ""} />)}
      {area.dots.map((dot, index) => <circle key={index} className="sp-map-dot" cx={dot.x} cy={dot.y} r={2.6} />)}
      {circles.map((circle, index) => <circle key={`c${index}`} className="sp-map-ring" cx={circle.x} cy={circle.y} r={circle.r} />)}
    </svg>
    <figcaption><b>{label}</b><small>{caption}</small></figcaption>
  </figure>;
}
