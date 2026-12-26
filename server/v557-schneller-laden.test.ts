import express from "express";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cacheControlFor, packResponses, PACK_FROM_BYTES } from "./fast-delivery";
import { serveStatic } from "./_core/vite";

/**
 * Version 557 – Software lädt schneller. Wunsch vom 26.12., 15:58: „Kann man die Plattform sonst noch schneller machen?“
 * Bis v556 gingen Programm (~3,7 MB) und Gestaltung (~1,7 MB) ungepackt raus, und der Browser holte sie bei jedem Öffnen neu.
 * Jetzt: alles Packbare gepackt (Brotli oder gzip), Programmdateien merkt sich der Browser bis zur nächsten neuen Version.
 * Geprüft mit einem kleinen Beispiel-Programm (erfundene Dateien) – wie im Betrieb über express.
 */
const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
let base = ""; let server: http.Server; let dist = "";
const program = `/* Beispiel-Programm */\n${Array.from({ length: 400 }, (_, index) => `export const zeile${index} = "Lead-Verlauf, Auslieferung und Dashboard ${index}";`).join("\n")}\n`;
const page = `<!doctype html><html><head><title>Tanesco Leads</title><script type="module" src="/assets/index-a1b2c3.js"></script></head><body><div id="root"></div>${" ".repeat(1500)}</body></html>`;

type Reply = { status: number; headers: http.IncomingHttpHeaders; body: Buffer };
const get = (url: string, headers: Record<string, string> = {}) => new Promise<Reply>((resolve, reject) => {
  http.get(`${base}${url}`, { headers }, (res) => { const parts: Buffer[] = []; res.on("data", (part: Buffer) => parts.push(part)); res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) })); }).on("error", reject);
});
const unpack = (reply: Reply) => reply.headers["content-encoding"] === "br" ? zlib.brotliDecompressSync(reply.body).toString("utf8") : reply.headers["content-encoding"] === "gzip" ? zlib.gunzipSync(reply.body).toString("utf8") : reply.body.toString("utf8");

beforeAll(async () => {
  dist = mkdtempSync(path.join(tmpdir(), "v557-")); mkdirSync(path.join(dist, "assets"));
  writeFileSync(path.join(dist, "assets", "index-a1b2c3.js"), program); writeFileSync(path.join(dist, "index.html"), page);
  const app = express();
  app.use(packResponses());
  app.get("/api/gross", (_req, res) => { res.json({ rows: Array.from({ length: 200 }, (_, index) => ({ id: index, kategorie: "Wärmepumpe", ort: "Frankfurt am Main" })) }); });
  app.get("/api/klein", (_req, res) => { res.json({ ok: true }); });
  app.get("/aufnahme", (_req, res) => { res.type("audio/mpeg").send(Buffer.alloc(8000, 7)); });
  app.get("/text", (_req, res) => { res.type("text/plain").send("Text ".repeat(1000)); });
  serveStatic(app, dist);
  server = app.listen(0); await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe("Version 557 – gepackt schicken", () => {
  it("das Programm geht gepackt raus – Brotli, wenn der Browser es kann, sonst gzip – und kommt unverändert an", async () => {
    const br = await get("/assets/index-a1b2c3.js", { "accept-encoding": "gzip, deflate, br" });
    expect(br.status).toBe(200); expect(br.headers["content-encoding"]).toBe("br"); expect(String(br.headers["content-type"])).toContain("javascript");
    expect(br.body.length).toBeLessThan(program.length / 4); expect(unpack(br)).toBe(program);
    const gzip = await get("/assets/index-a1b2c3.js", { "accept-encoding": "gzip" });
    expect(gzip.headers["content-encoding"]).toBe("gzip"); expect(unpack(gzip)).toBe(program);
    expect(String(br.headers.vary)).toMatch(/accept-encoding/i);
  });
  it("ohne Angabe des Browsers: ungepackt wie bisher", async () => {
    const plain = await get("/assets/index-a1b2c3.js", { "accept-encoding": "identity" });
    expect(plain.headers["content-encoding"]).toBeUndefined(); expect(plain.body.toString("utf8")).toBe(program);
  });
  it("Antworten der Software (z. B. Leads, Dashboard) gepackt – ganz kleine nicht (lohnt sich nicht)", async () => {
    const big = await get("/api/gross", { "accept-encoding": "br, gzip" });
    expect(big.headers["content-encoding"]).toBe("br"); expect(JSON.parse(unpack(big)).rows).toHaveLength(200);
    const small = await get("/api/klein", { "accept-encoding": "br, gzip" });
    expect(small.headers["content-encoding"]).toBeUndefined(); expect(JSON.parse(small.body.toString("utf8"))).toEqual({ ok: true });
    expect(PACK_FROM_BYTES).toBe(1024);
  });
  it("Aufnahmen nicht packen (lässt sich nicht weiter packen) und Vorspulen (Teilabruf) nicht stören", async () => {
    const audio = await get("/aufnahme", { "accept-encoding": "br, gzip" });
    expect(audio.headers["content-encoding"]).toBeUndefined(); expect(audio.body.length).toBe(8000);
    const range = await get("/text", { "accept-encoding": "br, gzip", range: "bytes=0-99" });
    expect(range.headers["content-encoding"]).toBeUndefined();
  });
});

describe("Version 557 – der Browser merkt sich die Programmdateien", () => {
  it("Programmdateien (Ordner „assets“, Name ändert sich mit jeder Version): ein Jahr", async () => {
    const reply = await get("/assets/index-a1b2c3.js", { "accept-encoding": "br" });
    expect(reply.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
  });
  it("die Seite selbst fragt er jedes Mal kurz nach – eine neue Version ist sofort da", async () => {
    for (const url of ["/", "/index.html", "/dashboard", "/leads/irgendwas"]) {
      const reply = await get(url, { "accept-encoding": "br" });
      expect(reply.status, url).toBe(200); expect(reply.headers["cache-control"], url).toBe("no-cache"); expect(unpack(reply), url).toContain("<div id=\"root\"></div>");
    }
  });
  it("Regel für die Dateien", () => {
    expect(cacheControlFor("/app/dist/public/assets/index-a1b2c3.js")).toBe("public, max-age=31536000, immutable");
    expect(cacheControlFor("C:\\app\\dist\\public\\assets\\index-a1b2c3.css")).toBe("public, max-age=31536000, immutable");
    expect(cacheControlFor("/app/dist/public/index.html")).toBe("no-cache");
    expect(cacheControlFor("/app/dist/public/favicon.png")).toBe("no-cache");
  });
});

describe("Version 557 – eingebaut", () => {
  it("der Server packt alle Antworten – ganz am Anfang, vor allen anderen", () => {
    const index = read("./_core/index.ts");
    expect(index).toContain("const server = createServer(app);\n  app.use(packResponses());");
  });
  it("Programmdateien mit Merk-Regel, die Seite immer frisch", () => {
    const vite = read("./_core/vite.ts");
    expect(vite).toContain("app.use(express.static(distPath, { setHeaders: staticHeaders }));"); expect(vite).toContain("sendAppPage(res, distPath);");
  });
  it("Paket zum Packen ist eingetragen", () => {
    const pkg = JSON.parse(read("../package.json")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies.compression).toBe("1.8.2");
  });
});
