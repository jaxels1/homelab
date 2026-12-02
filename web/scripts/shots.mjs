// Visual check: screenshots of every page at desktop and phone sizes, plus any console errors.
// Usage: node scripts/shots.mjs [baseUrl] [outDir]   (uses the installed Edge or Chrome)
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const base = process.argv[2] ?? "http://localhost:3100";
const out = path.resolve(process.argv[3] ?? "../screens");
fs.mkdirSync(out, { recursive: true });

const sizes = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true },
];

/** Each shot: a route and optional steps to run before the screenshot. */
const shots = [
  { name: "home", path: "/" },
  { name: "home-full", path: "/", full: true },
  { name: "apps", path: "/apps" },
  { name: "install", path: "/apps?app=jellyfin" },
  { name: "machines", path: "/machines" },
  { name: "guest", path: "/machines", steps: async (p) => p.locator(".tr.rowbtn").first().click() },
  { name: "storage", path: "/storage", full: true },
  { name: "settings", path: "/settings" },
  { name: "palette", path: "/", steps: async (p) => p.keyboard.press("Control+k") },
  { name: "activity", path: "/", steps: async (p) => p.getByRole("button", { name: /^Activity/ }).click() },
  { name: "customize", path: "/?edit=1" },
];

const only = process.env.ONLY?.split(",");
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? "msedge" });
const problems = [];
for (const s of sizes) {
  const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, isMobile: s.isMobile, hasTouch: s.hasTouch, deviceScaleFactor: 1, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") problems.push(`[${s.name}] ${m.type()}: ${m.text().slice(0, 300)}`);
  });
  page.on("pageerror", (e) => problems.push(`[${s.name}] pageerror: ${e.message.slice(0, 300)}`));
  for (const shot of shots) {
    if (only && !only.includes(shot.name)) continue;
    await page.goto(base + shot.path, { waitUntil: "networkidle" }).catch((e) => problems.push(`[${s.name}] goto ${shot.path}: ${e.message}`));
    await page.waitForTimeout(1500);
    if (shot.steps) {
      try {
        await shot.steps(page);
        await page.waitForTimeout(900);
      } catch (e) {
        problems.push(`[${s.name}] steps ${shot.name}: ${e.message.split("\n")[0]}`);
      }
    }
    await page.screenshot({ path: path.join(out, `${s.name}-${shot.name}.png`), fullPage: !!shot.full });
  }
  await ctx.close();
}
await browser.close();
console.log(problems.length ? problems.join("\n") : "No console errors or warnings.");
console.log(`Screenshots in ${out}`);
