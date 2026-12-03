// End-to-end smoke test against the demo lab. Never point this at a real host: it installs and starts things.
// Usage: node scripts/flow.mjs [baseUrl]
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:3100";
const status = await fetch(base + "/api/status").then((r) => r.json());
if (status.mode !== "demo") {
  console.error(`Refusing to run: ${base} is connected to a real host (mode ${status.mode}).`);
  process.exit(2);
}

const browser = await chromium.launch({ channel: process.env.CHANNEL ?? "msedge" });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const problems = [];
page.on("console", (m) => m.type() === "error" && problems.push(m.text().slice(0, 200)));
page.on("pageerror", (e) => problems.push(e.message.slice(0, 200)));
const step = async (name, fn) => {
  const t = Date.now();
  try {
    await fn();
    console.log(`ok   ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    console.log(`FAIL ${name}: ${e.message.split("\n")[0]}`);
    problems.push(`${name}: ${e.message.split("\n")[0]}`);
  }
};

await step("install an app and watch it finish", async () => {
  await page.goto(base + "/apps?app=filebrowser", { waitUntil: "networkidle" });
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("textbox", { name: "Name" }).fill(`Files ${Date.now() % 1000}`);
  // Apps with a sign-in ask for a password, typed twice.
  const pw = sheet.locator('input[type="password"]');
  if (await pw.count()) {
    await pw.nth(0).fill("demo-password-123");
    await pw.nth(1).fill("demo-password-123");
  }
  await sheet.getByRole("button", { name: /^Install File Browser/ }).click();
  await sheet.getByRole("log").waitFor();
  await sheet.getByRole("link", { name: /^Open/ }).waitFor({ timeout: 45000 });
});

await step("switch to Performance and back", async () => {
  await page.goto(base + "/", { waitUntil: "networkidle" });
  await page.getByRole("radio", { name: "Performance" }).click();
  await page.waitForFunction(() => document.documentElement.classList.contains("perf"), null, { timeout: 8000 });
  await page.getByRole("radio", { name: "Quiet" }).click();
  await page.waitForFunction(() => !document.documentElement.classList.contains("perf"), null, { timeout: 8000 });
});

await step("customize: remove a widget, undo, resize", async () => {
  await page.getByRole("button", { name: "Customize" }).click();
  const before = await page.locator(".wgrid > article").count();
  await page.getByRole("button", { name: "Remove Backups" }).click();
  await page.waitForFunction((n) => document.querySelectorAll(".wgrid > article").length === n - 1, before);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.waitForFunction((n) => document.querySelectorAll(".wgrid > article").length === n, before);
  await page.getByRole("toolbar", { name: "CPU widget" }).getByRole("button", { name: "Medium" }).click();
  await page.locator('article.w.m[aria-label="CPU"]').waitFor();
  await page.getByRole("button", { name: "Done", exact: true }).click();
});

await step("start a stopped machine from its sheet", async () => {
  await page.goto(base + "/machines", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /^nas-backup/ }).click();
  const sheet = page.getByRole("dialog", { name: /nas-backup/ });
  await sheet.getByRole("button", { name: "Start" }).click();
  await sheet.getByText("Running", { exact: true }).waitFor({ timeout: 15000 });
});

await step("force stop shows only while shutting down", async () => {
  const sheet = page.getByRole("dialog", { name: /nas-backup/ });
  if (await sheet.getByRole("button", { name: /Force stop/ }).count()) throw new Error("Force stop shows on a running machine");
  await sheet.getByRole("button", { name: "Shut down" }).click();
  await sheet.getByRole("button", { name: /Force stop/ }).click({ timeout: 3000 });
  await sheet.getByText("Stopped", { exact: true }).waitFor({ timeout: 15000 });
  // The called-off shutdown mustn't raise a failure toast: the person asked for it.
  await page.waitForTimeout(2500);
  if (await page.getByText(/called off/).count()) throw new Error("A failure toast showed for the called-off shutdown");
  await page.keyboard.press("Escape");
});

await step("command palette finds an app to install", async () => {
  await page.keyboard.press("Control+k");
  await page.keyboard.type("vaultwarden");
  await page.keyboard.press("ArrowDown");
  await page.getByRole("option", { name: /Install Vaultwarden/ }).click();
  await page.waitForURL(/app=vaultwarden/);
});

await step("back up a machine from its details", async () => {
  await page.goto(base + "/machines", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /^Jellyfin/ }).first().click();
  const sheet = page.getByRole("dialog", { name: /Jellyfin/ });
  await sheet.getByRole("button", { name: "Back up now" }).click({ timeout: 10000 });
  await sheet.getByRole("button", { name: "Back up now" }).waitFor({ timeout: 20000 });
  await sheet.getByText("From the dashboard").waitFor({ timeout: 10000 });
  await page.keyboard.press("Escape");
});

await step("restore a machine to an older backup", async () => {
  await page.goto(base + "/machines?machine=pve-home%2Flxc%2F104", { waitUntil: "networkidle" });
  const sheet = page.getByRole("dialog", { name: /Jellyfin/ });
  await sheet.getByRole("button", { name: /^Restore the copy from/ }).nth(1).click({ timeout: 10000 });
  await sheet.getByText(/Anything changed inside it since then is lost/).waitFor();
  await sheet.getByRole("button", { name: "Restore Jellyfin" }).click();
  await sheet.getByText(/It's offline until this finishes/).waitFor({ timeout: 10000 });
  await page.getByText(/Jellyfin is back to the copy from/).waitFor({ timeout: 20000 });
  await page.keyboard.press("Escape");
});

await step("bring back a removed app from its backup", async () => {
  await page.goto(base + "/machines", { waitUntil: "networkidle" });
  const sec = page.getByRole("region", { name: "Removed, with backups" });
  await sec.getByRole("button", { name: "Bring back" }).first().click({ timeout: 10000 });
  await sec.getByText(/comes back as container 120/).waitFor();
  await sec.getByRole("button", { name: "Bring back Paperless-ngx" }).click();
  await page.getByText(/Paperless-ngx is back/).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: /^Paperless-ngx, Running/ }).waitFor({ timeout: 10000 });
});

await step("a link opens a machine, and nightly backups switch on", async () => {
  await page.goto(base + "/machines?machine=pve-attic%2Flxc%2F106", { waitUntil: "networkidle" });
  const sheet = page.getByRole("dialog", { name: /Crafty Controller/ });
  const sw = sheet.getByRole("switch", { name: /every night/ });
  await sw.click({ timeout: 10000 });
  await sheet.getByRole("switch", { name: /every night/, checked: true }).waitFor({ timeout: 10000 });
  await sheet.getByText(/older ones are removed/).waitFor();
  await page.keyboard.press("Escape");
});

await step("make a shared folder with the suggested storage", async () => {
  await page.goto(base + "/storage", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "New shared folder" }).click();
  const dlg = page.getByRole("dialog", { name: /New shared folder/ });
  await dlg.getByRole("textbox", { name: "Name" }).fill("films");
  await dlg.getByRole("button", { name: "Create folder" }).click();
  await page.getByText(/\/films on /).first().waitFor({ timeout: 10000 });
});

await step("an app names the apps it works with, and each opens", async () => {
  await page.goto(base + "/apps?app=casaos-bazarr", { waitUntil: "networkidle" });
  const sheet = page.getByRole("dialog", { name: /Bazarr/ });
  await sheet.getByText(/Works with/).waitFor({ timeout: 20000 });
  await sheet.getByRole("button", { name: "Sonarr" }).click();
  await page.waitForURL(/app=(casaos-)?sonarr/);
  await page.getByRole("dialog", { name: /Sonarr/ }).waitFor();
  await page.keyboard.press("Escape");
});

await step("search finds a CasaOS store app and installs it", async () => {
  await page.goto(base + "/", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /^Search/ }).click();
  await page.getByRole("combobox").fill("adminer");
  await page.getByRole("option", { name: /Install Adminer/ }).click({ timeout: 20000 });
  await page.waitForURL(/app=casaos-adminer/);
  const sheet = page.getByRole("dialog", { name: /Adminer/ });
  await sheet.getByRole("button", { name: /^Install Adminer/ }).click({ timeout: 20000 });
  await sheet.getByRole("link", { name: /^Open/ }).waitFor({ timeout: 45000 });
  await page.goto(base + "/machines", { waitUntil: "networkidle" });
  await page.locator('.glyph.pic img[src*="Adminer"]').first().waitFor({ timeout: 10000 });
});

await browser.close();
console.log(problems.length ? `\n${problems.length} problem(s):\n${problems.join("\n")}` : "\nAll flows passed with no console errors.");
process.exit(problems.length ? 1 : 0);
