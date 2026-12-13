import { useEffect, useState } from "react";

/**
 * v498 (Wunsch vom 13.12.: „das farbliche Design anhand der Logos anpassen – bei Kunden siehst du die Profilbilder, richte dich an deren Farbe,
 * ansonsten schau im Web nach“): die Farbe eines Logos bzw. Profilbilds – die kräftigste Farbe darin. Weiß, Schwarz, Grau und durchsichtige Stellen
 * zählen nicht. Einmal je Bild berechnet und gemerkt. Ohne Bild, wenn es nicht lädt oder nur aus Grautönen besteht: null – dann gilt die Farbe aus
 * PARTNER_BRAND (aus dem Netz) bzw. die der Seite.
 */

/** Farben der Plattformen, wenn es kein Profilbild gibt. Aroundhome: das Grün der Website (theme-color von aroundhome.de); die übrigen wie bisher. */
export const PARTNER_BRAND: Record<string, string> = { aroundhome: "#028062", wattfox: "#eab308", leadnodes: "#0ea5e9", enpal: "#22c55e", gohighlevel: "#6366f1", api: "#64748b" };

const hex = (value: number) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");

/**
 * Die Hauptfarbe aus Bildpunkten (RGBA hintereinander, wie `getImageData().data`): Farbtöne in 18 Fächer (je 20°), gewichtet nach Sättigung –
 * das stärkste Fach gewinnt, seine Farbe ist der Durchschnitt seiner Punkte. Unter 3 % farbiger Punkte: null (ein schwarz-weißes Logo hat keine Farbe).
 */
export function dominantColor(pixels: ArrayLike<number>): string | null {
  const buckets = Array.from({ length: 18 }, () => ({ weight: 0, r: 0, g: 0, b: 0, count: 0 }));
  let opaque = 0;
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    const r = pixels[index]; const g = pixels[index + 1]; const b = pixels[index + 2]; const alpha = pixels[index + 3];
    if (alpha < 128) continue;
    opaque += 1;
    const max = Math.max(r, g, b) / 255; const min = Math.min(r, g, b) / 255; const light = (max + min) / 2; const chroma = max - min;
    if (chroma < 0.18 || light > 0.94 || light < 0.08) continue; // Weiß, Schwarz, Grau
    const saturation = chroma / (1 - Math.abs(2 * light - 1) || 1);
    let hue: number;
    if (max === r / 255) hue = ((g - b) / 255 / chroma) % 6; else if (max === g / 255) hue = (b - r) / 255 / chroma + 2; else hue = (r - g) / 255 / chroma + 4;
    const degrees = (hue * 60 + 360) % 360; const bucket = buckets[Math.min(17, Math.floor(degrees / 20))];
    const weight = saturation * chroma;
    bucket.weight += weight; bucket.r += r * weight; bucket.g += g * weight; bucket.b += b * weight; bucket.count += 1;
  }
  const best = buckets.reduce((top, bucket) => (bucket.weight > top.weight ? bucket : top), buckets[0]);
  if (!opaque || !best.weight || best.count < Math.max(2, opaque * 0.03)) return null;
  return `#${hex(best.r / best.weight)}${hex(best.g / best.weight)}${hex(best.b / best.weight)}`;
}

const known = new Map<string, string | null>();

/** Farbe des Bilds unter `url` (Profilbilder liegen auf derselben Seite, deshalb darf sie gelesen werden) – null, solange sie fehlt. */
export function useImageColor(url: string | null | undefined): string | null {
  const [color, setColor] = useState<string | null>(() => (url ? known.get(url) ?? null : null));
  useEffect(() => {
    if (!url) { setColor(null); return; }
    if (known.has(url)) { setColor(known.get(url) ?? null); return; }
    let alive = true;
    const image = new Image(); image.decoding = "async";
    image.onload = () => {
      let found: string | null = null;
      try {
        const canvas = document.createElement("canvas"); canvas.width = 32; canvas.height = 32;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (context) { context.drawImage(image, 0, 0, 32, 32); found = dominantColor(context.getImageData(0, 0, 32, 32).data); }
      } catch { found = null; } // ein Bild von einer fremden Seite darf nicht gelesen werden – dann ohne Farbe
      known.set(url, found); if (alive) setColor(found);
    };
    image.onerror = () => { known.set(url, null); if (alive) setColor(null); };
    image.src = url;
    return () => { alive = false; };
  }, [url]);
  return color;
}
