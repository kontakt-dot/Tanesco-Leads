/**
 * v557 (Wunsch vom 26.12., 15:58: „Kann man die Plattform sonst noch schneller machen?“): Beim Öffnen schickte die Software das ganze Programm
 * (~3,7 MB Programm + ~1,7 MB Gestaltung) ungepackt, und der Browser holte es bei jedem Öffnen neu. Jetzt:
 * - Alles, was sich packen lässt (Programm, Gestaltung, Seite, Antworten der Software), geht gepackt raus – Brotli oder gzip, je nachdem, was der
 *   Browser kann. Aus ~5,4 MB werden ~1,3 MB.
 * - Die Programmdateien (Ordner „assets“, ihr Name ändert sich mit jeder neuen Version) merkt sich der Browser ein Jahr lang – beim nächsten Öffnen
 *   kommen sie sofort aus dem Browser. Die Seite selbst (index.html) fragt er jedes Mal kurz nach – so ist eine neue Version sofort da.
 * Nicht gepackt: Aufnahmen und Videos (lassen sich nicht weiter packen) und Teilabrufe (Vorspulen in einer Aufnahme).
 */
import compression from "compression";
import type { Request, Response } from "express";
import path from "node:path";

/** Ab dieser Größe lohnt sich das Packen. */
export const PACK_FROM_BYTES = 1024;

/** Packen – außer bei Teilabrufen (Vorspulen) und bei Aufnahmen/Videos. */
export function shouldPack(req: Request, res: Response): boolean {
  if (req.headers.range) return false;
  const type = String(res.getHeader("Content-Type") ?? "");
  if (/^(audio|video)\//i.test(type)) return false;
  return compression.filter(req, res);
}

/** Antworten gepackt schicken (Brotli oder gzip – was der Browser kann). */
export const packResponses = () => compression({ threshold: PACK_FROM_BYTES, filter: shouldPack });

/** Wie lange der Browser eine Datei des Programms behalten darf. */
export function cacheControlFor(filePath: string): string {
  const parts = filePath.split(/[\\/]+/);
  return parts.includes("assets") ? "public, max-age=31536000, immutable" : "no-cache";
}

/** Für express.static: Programmdateien ein Jahr, alles andere (index.html …) jedes Mal kurz nachfragen. */
export const staticHeaders = (res: Response, filePath: string) => { res.setHeader("Cache-Control", cacheControlFor(filePath)); };

/** Die Seite selbst – immer kurz nachfragen, damit eine neue Version sofort da ist. */
export const sendAppPage = (res: Response, distPath: string) => { res.setHeader("Cache-Control", "no-cache"); res.sendFile(path.resolve(distPath, "index.html")); };
