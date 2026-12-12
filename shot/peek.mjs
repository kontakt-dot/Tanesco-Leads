import { chromium } from "/opt/npm-tools/node_modules/playwright/index.mjs";
import http from "node:http"; import fs from "node:fs";
// Aufruf: node peek.mjs <outFile> <theme> <query> [width] [height] [full|view|sel:<css>] [Schritte]
// Schritte, mit ";;" getrennt: click:<css> | text:<Text des Knopfes> | fill:<css>=<Wert> | select:<css>=<Wert> | wait:<ms> | eval:<js> | reload:<ms>
// Achtung bei fill/select: getrennt wird am ersten "=" – der Selektor darf selbst kein "=" enthalten (Klassen statt Attribut-Selektoren nehmen).
const [out, theme, query, w, h, mode, steps] = process.argv.slice(2);
const html = fs.readFileSync(process.env.HTML || "/mnt/user-data/outputs/tanesco-leads.html");
const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(html); });
await new Promise((r) => server.listen(4997, r));
const browser = await chromium.launch({ args: ["--no-sandbox", "--lang=de-DE"] });
const scale = Number(process.env.SCALE || 1);
const context = await browser.newContext({ viewport: { width: Number(w || 1440), height: Number(h || 1000) }, locale: "de-DE", timezoneId: "Europe/Berlin", deviceScaleFactor: scale, ...(Number(w) < 500 ? { isMobile: true, hasTouch: true } : {}) });
const page = await context.newPage(); page.on("pageerror", (error) => console.log("PAGEERROR", error.message)); page.on("console", (message) => { if (message.type() === "error" && !/ERR_TUNNEL|Failed to load resource/.test(message.text())) console.log("KONSOLE", message.text().slice(0, 300)); });
const FIXED = new Date(process.env.CLOCK || "2026-11-21T19:55:00Z").getTime();
await page.addInitScript(({ t, fixed }) => { try { localStorage.setItem("theme", t); } catch {} const Real = Date; const start = Real.now(); class Fake extends Real { constructor(...args) { if (args.length === 0) super(fixed + (Real.now() - start)); else super(...args); } static now() { return fixed + (Real.now() - start); } } window.Date = Fake; }, { t: theme || "light", fixed: FIXED });
const hide = ".demo-badge { display: none !important; }" + (process.env.TOAST ? "" : " [data-sonner-toaster] { display: none !important; }");
await page.goto("http://127.0.0.1:4997/?" + query); await page.waitForTimeout(3500);
await page.addStyleTag({ content: hide });
for (const step of (steps || "").split(";;").map((item) => item.trim()).filter(Boolean)) {
  const [kind, ...restParts] = step.split(":"); const rest = restParts.join(":");
  try {
    if (kind === "click") await page.locator(rest).first().click();
    else if (kind === "text") await page.locator("button, a, summary", { hasText: rest }).first().click();
    else if (kind === "fill") { const at = rest.indexOf("="); await page.locator(rest.slice(0, at)).first().fill(rest.slice(at + 1)); }
    else if (kind === "select") { const at = rest.indexOf("="); await page.locator(rest.slice(0, at)).first().selectOption({ label: rest.slice(at + 1) }); }
    else if (kind === "wait") await page.waitForTimeout(Number(rest));
    else if (kind === "hover") await page.locator(rest).first().hover({ force: true });
    else if (kind === "eval") console.log("EVAL", JSON.stringify(await page.evaluate(rest)));
    else if (kind === "reload") { await page.reload(); await page.waitForTimeout(Number(rest) || 3200); await page.addStyleTag({ content: hide }); }
  } catch (error) { console.log("SCHRITT FEHLGESCHLAGEN", step, String(error).slice(0, 200)); }
  await page.waitForTimeout(350);
}
if (!process.env.KEEP_MOUSE) { await page.mouse.move(5, 5); await page.waitForTimeout(200); }
if ((mode || "").startsWith("sel:")) { const node = page.locator(mode.slice(4)).first(); await node.scrollIntoViewIfNeeded(); await page.waitForTimeout(200); await node.screenshot({ path: out }); }
else await page.screenshot({ path: out, fullPage: mode === "full" });
await browser.close(); server.close();
