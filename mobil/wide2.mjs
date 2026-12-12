import { chromium } from "/opt/npm-tools/node_modules/playwright/index.mjs";
import http from "node:http"; import fs from "node:fs";
const [html, query, longFlag] = process.argv.slice(2);
const body = fs.readFileSync(html);
const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(body); });
await new Promise((r) => server.listen(4993, r));
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, locale: "de-DE" });
await context.addInitScript(() => { try { localStorage.setItem("theme", "dark"); } catch {} });
const page = await context.newPage();
await page.goto("http://127.0.0.1:4993/?" + query); await page.waitForTimeout(3500);
const before = await page.evaluate(() => ({ iw: window.innerWidth, doc: document.documentElement.scrollWidth, vv: window.visualViewport ? window.visualViewport.width : null }));
const result = await page.evaluate((LONG) => {
  if (LONG) { const long = "Wärmekraft-Heizsysteme-GmbH-Niederlassung-Rhein-Main"; const words = "Wärmekraft Heizsysteme GmbH Niederlassung Rhein-Main Süd"; let n = 0;
    const walker = document.createTreeWalker(document.querySelector(".content-area") || document.body, NodeFilter.SHOW_TEXT); const nodes = []; let node; while ((node = walker.nextNode())) nodes.push(node);
    for (const t of nodes) { const v = t.nodeValue.trim(); if (v.length >= 4 && /[A-Za-zÄÖÜäöü]{4,}/.test(v) && !/[€%]/.test(v) && t.parentElement && !t.parentElement.closest("h1,h2,p,label,button.segment-tab,small")) { t.nodeValue = n % 2 ? long : words; n++; } } }
  const LIMIT = 393; const out = [];
  for (const el of document.querySelectorAll("body *")) { const s = getComputedStyle(el); if (s.display === "none" || s.position === "fixed") continue; const r = el.getBoundingClientRect(); if (!r.width || r.right <= LIMIT + 2 || r.right <= 0) continue;
    let p = el.parentElement; let clipped = false; while (p && p !== document.documentElement && p !== document.body && !p.matches("main.workspace")) { const ps = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(ps.overflowX)) { clipped = true; break; } p = p.parentElement; }
    if (clipped) continue;
    const cls = typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean).slice(0, 4).join(".") : ""; out.push(`${el.tagName.toLowerCase()}${cls ? "." + cls : ""} [${Math.round(r.left)}..${Math.round(r.right)}] «${(el.textContent || "").trim().slice(0, 40)}»`); }
  return { iw: window.innerWidth, doc: document.documentElement.scrollWidth, htmlOx: getComputedStyle(document.documentElement).overflowX, bodyOx: getComputedStyle(document.body).overflowX, out: out.slice(0, 25) };
}, Boolean(longFlag));
console.log(JSON.stringify(before), JSON.stringify({ iw: result.iw, doc: result.doc, htmlOx: result.htmlOx, bodyOx: result.bodyOx }));
for (const line of result.out) console.log("  " + line);
await browser.close(); server.close();
