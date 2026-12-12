import { chromium } from "/opt/npm-tools/node_modules/playwright/index.mjs";
import http from "node:http"; import fs from "node:fs";
// Welche Elemente machen die Seite breiter? node wide.mjs <html> <query> [lang=1]
const [html, query, longFlag] = process.argv.slice(2);
const body = fs.readFileSync(html);
const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(body); });
await new Promise((r) => server.listen(4994, r));
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, locale: "de-DE" });
await context.addInitScript(() => { try { localStorage.setItem("theme", "dark"); } catch {} });
const page = await context.newPage();
await page.goto("http://127.0.0.1:4994/?" + query); await page.waitForTimeout(3500);
const result = await page.evaluate((LONG) => {
  if (LONG) { const long = "Wärmekraft-Heizsysteme-GmbH-Niederlassung-Rhein-Main"; const words = "Wärmekraft Heizsysteme GmbH Niederlassung Rhein-Main Süd"; let n = 0;
    const walker = document.createTreeWalker(document.querySelector(".content-area") || document.body, NodeFilter.SHOW_TEXT); const nodes = []; let node; while ((node = walker.nextNode())) nodes.push(node);
    for (const t of nodes) { const v = t.nodeValue.trim(); if (v.length >= 4 && /[A-Za-zÄÖÜäöü]{4,}/.test(v) && !/[€%]/.test(v) && t.parentElement && !t.parentElement.closest("h1,h2,p,label,button.segment-tab,small")) { t.nodeValue = n % 2 ? long : words; n++; } } }
  const vw = window.innerWidth; const out = [];
  for (const el of document.querySelectorAll("body *")) { const s = getComputedStyle(el); if (s.display === "none") continue; const r = el.getBoundingClientRect(); if (!r.width || r.right <= vw + 2) continue; if (r.right <= 0) continue;
    const cls = typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean).slice(0, 4).join(".") : ""; out.push({ el: el.tagName.toLowerCase() + (cls ? "." + cls : ""), left: Math.round(r.left), right: Math.round(r.right), ox: s.overflowX, pos: s.position }); }
  out.sort((a, b) => b.right - a.right);
  const chain = (el) => { const parts = []; let p = el; while (p && p !== document.body) { const st = getComputedStyle(p); const r = p.getBoundingClientRect(); parts.push(`${p.tagName.toLowerCase()}.${(typeof p.className === "string" ? p.className : "").split(/\s+/).slice(0, 3).join(".")}[${Math.round(r.left)}..${Math.round(r.right)} ox=${st.overflowX}]`); p = p.parentElement; } return parts.slice(0, 8).join(" < "); };
  const far = Array.from(document.querySelectorAll("body *")).filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.right > window.innerWidth + 2 && r.left < window.innerWidth; });
  window.__chains = far.slice(0, 6).map(chain);
  return { doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, top: out.slice(0, 30), chains: window.__chains };
}, Boolean(longFlag));
console.log(JSON.stringify({ doc: result.doc, body: result.body }));
for (const c of result.chains || []) console.log('CHAIN ' + c);
for (const item of result.top) console.log(`  ${item.el} [${item.left}..${item.right}] ox=${item.ox} pos=${item.pos}`);
await browser.close(); server.close();
