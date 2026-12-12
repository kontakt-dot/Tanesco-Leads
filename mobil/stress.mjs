import { chromium } from "/opt/npm-tools/node_modules/playwright/index.mjs";
import http from "node:http"; import fs from "node:fs";
// Lange Namen einsetzen (wie im echten Betrieb) und prüfen, was dann über den Rand ragt
const [html, query] = process.argv.slice(2);
const body = fs.readFileSync(html);
const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(body); });
await new Promise((r) => server.listen(4995, r));
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: Number(process.env.WIDTH || 393), height: 852 }, isMobile: true, hasTouch: true, locale: "de-DE" });
await context.addInitScript(() => { try { localStorage.setItem("theme", "dark"); } catch {} });
const page = await context.newPage();
await page.goto("http://127.0.0.1:4995/?" + query); await page.waitForTimeout(3500);
if (process.env.GUARD) await page.addStyleTag({ content: fs.readFileSync(process.env.GUARD, "utf8") });
for (const sel of (process.env.CLICK || "").split(";;").filter(Boolean)) { try { await page.locator(sel).first().click({ timeout: 3000 }); await page.waitForTimeout(800); } catch { console.log("KLICK FEHLT", sel); } }
const result = await page.evaluate((DEVICE) => {
  const long = "Wärmekraft-Heizsysteme-GmbH-Niederlassung-Rhein-Main";
  const words = "Wärmekraft Heizsysteme GmbH Niederlassung Rhein-Main Süd";
  let n = 0;
  // jeden Text, der wie ein Name aussieht (Buchstaben, kein reiner Zahlenwert), länger machen
  const walker = document.createTreeWalker(document.querySelector(".content-area") || document.body, NodeFilter.SHOW_TEXT);
  const nodes = []; let node; while ((node = walker.nextNode())) nodes.push(node);
  for (const t of nodes) { const v = t.nodeValue.trim(); if (v.length >= 4 && /[A-Za-zÄÖÜäöü]{4,}/.test(v) && !/[€%]/.test(v) && t.parentElement && !t.parentElement.closest("h1,h2,p,label,button.segment-tab,small")) { t.nodeValue = n % 2 ? long : words; n++; } }
  const vw = DEVICE; const doc = document.documentElement.scrollWidth; const out = []; const seen = new Set();
  for (const el of document.querySelectorAll(".content-area *")) {
    const s = getComputedStyle(el); if (s.display === "none" || s.position === "fixed") continue; const r = el.getBoundingClientRect(); if (!r.width) continue;
    if (r.right > vw + 1) { let p = el.parentElement; let clipped = false; while (p && p !== document.body) { const ps = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(ps.overflowX)) { const pr = p.getBoundingClientRect(); if (pr.right <= vw + 1) { clipped = true; break; } } p = p.parentElement; } if (clipped) continue;
      const cls = typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean).slice(0, 3).join(".") : ""; const key = el.tagName.toLowerCase() + (cls ? "." + cls : ""); if (seen.has(key)) continue; seen.add(key); const host = el.closest("section[id],section[class],article[class],div[class*=panel]"); const where = host ? (host.id || String(host.className).split(/\s+/).slice(0, 2).join(".")) : "?"; out.push(`${key} right=${Math.round(r.right)} w=${Math.round(r.width)}  in ${where}`); }
  }
  return { n, vw, doc, out: out.slice(0, 40) };
}, Number(process.env.WIDTH || 393));
console.log(`ersetzt: ${result.n} · Seite ${result.doc}px bei ${result.vw}px`); for (const line of result.out) console.log("  " + line);
await browser.close(); server.close();
