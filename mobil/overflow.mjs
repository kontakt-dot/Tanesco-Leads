import { chromium } from "/opt/npm-tools/node_modules/playwright/index.mjs";
import http from "node:http"; import fs from "node:fs";
// Aufruf: node overflow.mjs <html> <query1> [query2 …] – prüft je Seite bei 390 px Breite, ob etwas über den Rand ragt
const [html, ...queries] = process.argv.slice(2);
const body = fs.readFileSync(html);
const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(body); });
await new Promise((r) => server.listen(4996, r));
const browser = await chromium.launch({ args: ["--no-sandbox", "--lang=de-DE"] });
const context = await browser.newContext({ viewport: { width: Number(process.env.WIDTH || 390), height: 844 }, locale: "de-DE", timezoneId: "Europe/Berlin", deviceScaleFactor: 1, isMobile: true, hasTouch: true });
const theme = process.env.THEME || "dark";
await context.addInitScript((t) => { try { localStorage.setItem("theme", t); } catch {} }, theme);
for (const query of queries) {
  const page = await context.newPage(); const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("http://127.0.0.1:4996/?" + query); await page.waitForTimeout(Number(process.env.WAIT || 3500)); for (const sel of (process.env.CLICK || "").split(";;").filter(Boolean)) { try { await page.locator(sel).first().click({ timeout: 3000 }); await page.waitForTimeout(700); } catch (e) { console.log("KLICK FEHLT", sel); } }
  const result = await page.evaluate(() => {
    const vw = window.innerWidth; const doc = document.documentElement.scrollWidth;
    const out = []; const seen = new Set();
    for (const el of document.querySelectorAll("body *")) {
      const style = getComputedStyle(el); if (style.display === "none" || style.visibility === "hidden" || style.position === "fixed") continue;
      const rect = el.getBoundingClientRect(); if (!rect.width || !rect.height) continue;
      if (rect.right > vw + 1 || rect.left < -1) {
        // nur, wenn kein Vorfahr schon scrollt (overflow auto/hidden/scroll)
        let p = el.parentElement; let clipped = false;
        while (p && p !== document.body) { const s = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) { const pr = p.getBoundingClientRect(); if (pr.right <= vw + 1 && pr.left >= -1) { clipped = true; break; } } p = p.parentElement; }
        if (clipped) continue;
        const cls = (el.className && typeof el.className === "string" ? el.className : "").split(/\s+/).filter(Boolean).slice(0, 3).join(".");
        const key = `${el.tagName.toLowerCase()}${cls ? "." + cls : ""}`;
        if (seen.has(key)) continue; seen.add(key);
        out.push({ el: key, left: Math.round(rect.left), right: Math.round(rect.right), w: Math.round(rect.width), text: (el.textContent || "").trim().slice(0, 50) });
      }
    }
    return { vw, doc, over: out.slice(0, 25) };
  });
  console.log(`\n== ${query} · Seite ${result.doc}px bei ${result.vw}px${result.doc > result.vw ? "  ÜBERLAUF" : ""}${errors.length ? " · Fehler: " + errors.join(" | ").slice(0, 200) : ""}`);
  for (const item of result.over) console.log(`   ${item.el}  [${item.left}..${item.right}] w=${item.w}  ${item.text}`);
  await page.close();
}
await browser.close(); server.close();
