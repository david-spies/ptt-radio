// End-to-end test of the desktop app on Linux: holds the talk key while another
// window has focus, and measures what a second radio hears.
//
// Needs an X display with a window manager, xdotool, xterm, ImageMagick, and a running stack
// with a self-signed certificate:
//   BASE_URL=https://localhost:8443 npm run test:desktop
//
// APP=/path/to/ptt-radio tests an installed build instead of the source.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.BASE_URL ?? "https://localhost:8443";
const root = new URL("..", import.meta.url).pathname;
const profile = mkdtempSync(path.join(tmpdir(), "ptt-desktop-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const x = (...args) => execFileSync("xdotool", args).toString().trim();
const fakeMic = ["--no-sandbox", "--use-fake-device-for-media-stream"];

let failed = false;
const check = async (title, fn) => {
  try { await fn(); console.log(`ok   ${title}`); }
  catch (e) { failed = true; console.log(`FAIL ${title}\n     ${e.message.split("\n").slice(0, 3).join(" ")}`); }
};

const PORT = 9333;
async function launch() {
  const child = spawn(
    process.env.APP ?? `${root}desktop/node_modules/electron/dist/electron`,
    [...(process.env.APP ? [] : [`${root}desktop`]), ...(process.env.APP ? fakeMic.slice(1) : fakeMic), `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`],
    { stdio: process.env.DEBUG ? "inherit" : "ignore" },
  );
  for (let i = 0; i < 75; i++) {
    const pages = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json(), () => []);
    if (pages.some((p) => p.type === "page")) break;
    await sleep(200);
  }
  const cdp = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  return {
    child,
    page: cdp.contexts()[0].pages()[0],
    /** Close it the way a person does, and require that the process ends. */
    close: async () => {
      const gone = new Promise((r) => child.once("exit", r));
      x("windowactivate", "--sync", ownWindow());
      x("key", "ctrl+q");
      const result = await Promise.race([gone.then(() => "gone"), sleep(5000)]);
      await cdp.close().catch(() => {});
      if (result !== "gone") { child.kill("SIGKILL"); throw new Error("the app kept running after it was closed"); }
    },
  };
}
const windows = () => { try { return x("search", "--onlyvisible", "--name", "^PTT-Radio$").split("\n").filter(Boolean); } catch { return []; } };
const ownWindow = () => windows()[0];
/** Answer the certificate question with real key presses. Cancel is the default button. */
async function answerDialog(trust) {
  for (let i = 0; i < 25 && windows().length < 2; i++) await sleep(200);
  assert.equal(windows().length, 2, "expected the certificate question");
  await sleep(400);
  if (process.env.SCREENSHOTS) execFileSync("import", ["-window", "root", `${process.env.SCREENSHOTS}/d0-certificate.png`]);
  if (trust) x("key", "Tab");
  x("key", "Return");
}
const shot = (page, name) => process.env.SCREENSHOTS && page.screenshot({ path: `${process.env.SCREENSHOTS}/${name}.png` });

// A second radio in Chrome, tapped just before its speaker
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }),
  args: [...fakeMic, "--use-fake-ui-for-media-stream"],
});
const listener = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
await listener.addInitScript(() => {
  const connect = AudioNode.prototype.connect, taps = [];
  AudioNode.prototype.connect = function (target, ...rest) {
    if (target instanceof AudioDestinationNode) {
      const tap = this.context.createAnalyser(); tap.fftSize = 32768; connect.call(this, tap); taps.push(tap);
    }
    return connect.call(this, target, ...rest);
  };
  window.__heard = () => Math.max(0, ...taps.map((t) => {
    const f = new Float32Array(t.fftSize); t.getFloatTimeDomainData(f); return f.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  }));
});
const hears = async () => {
  let peak = 0;
  for (let i = 0; i < 5; i++) { await sleep(500); peak = Math.max(peak, await listener.evaluate(() => window.__heard())); }
  return peak;
};
await listener.goto(`${BASE}/`);
await listener.click("text=CFG");
await listener.getByLabel("Radio tones").uncheck();
await listener.keyboard.press("Escape");
await listener.click("text=POWER ON");
await listener.waitForSelector("text=ONLINE");

let app = await launch();
let { page } = app;
const status = () => page.locator("[role=status]").innerText();
const waitStatus = (text) => page.waitForFunction((t) => document.querySelector("[role=status]")?.textContent === t, text, { timeout: 5000 });

await check("bad addresses are explained", async () => {
  await page.waitForSelector("#address");
  await shot(page, "d1-connect");
  for (const [address, message] of [["http://192.168.1.5:8080", /only works over https/], ["localhost:9", /not running on that port/]]) {
    await page.fill("#address", address);
    await page.click("button");
    await page.waitForFunction(() => document.querySelector("#error").textContent);
    assert.match(await page.innerText("#error"), message);
  }
});
await check("an unknown certificate is refused unless confirmed", async () => {
  await page.fill("#address", `${BASE}/#room=alpha-1&ch=1`);
  await page.click("button");
  await answerDialog(false);
  await page.waitForFunction(() => /not accepted/.test(document.querySelector("#error")?.textContent));
  await page.click("button");
  await answerDialog(true);
  await page.click("text=POWER ON");
  await waitStatus("ONLINE");
  await page.waitForSelector("li >> text=/ms|linked/", { timeout: 15000 });
});

const other = spawn("xterm", ["-T", "OtherApp", "-e", "cat"], { stdio: "ignore" });
const otherId = x("search", "--sync", "--name", "OtherApp").split("\n")[0];
const focusOther = async () => { x("windowactivate", "--sync", otherId); await sleep(300); assert.equal(x("getactivewindow"), otherId); };

await check("the key works while another window has focus", async () => {
  await focusOther();
  assert.ok(await hears() < 0.001, "silent before the press");
  x("keydown", "Control_R");
  await waitStatus("ON AIR");
  const peak = await hears();
  await shot(page, "d2-on-air");
  x("keyup", "Control_R");
  await waitStatus("ONLINE");
  assert.ok(peak > 0.05, `peak ${peak}`);
});
await check("release is noticed, and the listener goes quiet", async () => {
  await sleep(1200);
  assert.ok(await hears() < 0.001);
});
await check("other keys typed elsewhere do nothing, including the in-window key", async () => {
  await focusOther();
  x("type", "hello world");
  x("keydown", "space"); await sleep(400);
  assert.equal(await status(), "ONLINE");
  x("keyup", "space");
});
await check("switching windows mid-sentence keeps you on the air", async () => {
  x("windowactivate", "--sync", ownWindow()); await sleep(300);
  x("keydown", "Control_R"); await waitStatus("ON AIR");
  await focusOther();
  await page.evaluate(() => window.dispatchEvent(new Event("blur"))); // the debugging connection hides the real one
  await sleep(500);
  assert.equal(await status(), "ON AIR");
  x("keyup", "Control_R"); await waitStatus("ONLINE");
});
await check("the key works while minimised", async () => {
  const own = ownWindow();
  x("windowminimize", own);
  await sleep(500);
  x("keydown", "Control_R");
  const peak = await hears();
  x("keyup", "Control_R");
  assert.ok(peak > 0.05, `peak ${peak}`);
  x("windowactivate", "--sync", own);
  await waitStatus("ONLINE");
});
await check("the hotkey can be changed and turned off", async () => {
  await page.click("text=CFG");
  await page.getByLabel("HOTKEY IN ANY WINDOW").click();
  await page.keyboard.press("F9");
  await page.waitForSelector("text=F9: click to change");
  await page.getByLabel("HOTKEY IN ANY WINDOW").scrollIntoViewIfNeeded();
  await shot(page, "d3-settings");
  await page.click("text=SAVE & CLOSE");
  await focusOther();
  x("keydown", "Control_R"); await sleep(400); assert.equal(await status(), "ONLINE"); x("keyup", "Control_R");
  x("keydown", "F9"); await waitStatus("ON AIR"); x("keyup", "F9"); await waitStatus("ONLINE");
  await page.click("text=CFG");
  await page.click("text=Turn off the any-window hotkey");
  await page.click("text=SAVE & CLOSE");
  await focusOther();
  x("keydown", "F9"); await sleep(400); assert.equal(await status(), "ONLINE"); x("keyup", "F9");
});
await check("the page can't leave the server or reach Node", async () => {
  assert.equal(await page.evaluate(() => typeof window.require + typeof window.process), "undefinedundefined");
  await page.evaluate(() => { location.href = "https://example.com/"; });
  await sleep(500);
  assert.equal(new URL(page.url()).origin, new URL(BASE).origin);
});
await check("the next start goes straight to the radio, without asking again", async () => {
  await app.close();
  const saved = readFileSync(path.join(profile, "desktop.json"), "utf8");
  assert.ok(!saved.includes("room="), "invite details must not be saved here");
  app = await launch();
  ({ page } = app);
  await page.waitForSelector("text=POWER ON", { timeout: 10000 });
  assert.equal(windows().length, 1);
});

await check("closing the window quits the app", () => app.close());
other.kill();
await browser.close();
process.exit(failed ? 1 : 0);
