// End-to-end test: real Chrome sessions with a synthetic microphone, measuring
// the sound that reaches each listener's speaker.
//
//   npm run build && npm run test:e2e            starts its own servers
//   BASE_URL=https://localhost:8443 npm run test:e2e   tests a running stack
//
// CHROME_PATH overrides the browser; SCREENSHOTS=dir saves pictures.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

const external = process.env.BASE_URL;
const BASE = external ?? "http://localhost:4173";
const TX_LIMIT = 6;
const root = new URL("..", import.meta.url).pathname;
const children = [];
const run = (cmd, args, cwd, env = {}) => {
  const child = spawn(cmd, args, { cwd: root + cwd, env: { ...process.env, ...env }, stdio: "ignore" });
  children.push(child);
  return child;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (url) => {
  for (let i = 0; i < 50; i++) { if (await fetch(url).then((r) => r.ok, () => false)) return; await sleep(200); }
  throw new Error(`${url} did not start`);
};
const startSignal = async () => {
  const child = run("node", ["src/index.js"], "server", { PORT: "3001", MAX_TX_SECONDS: String(TX_LIMIT), ALLOWED_ORIGINS: "" });
  await waitFor("http://localhost:3001/health");
  return child;
};

let signal;
if (!external) {
  signal = await startSignal();
  run("node", ["node_modules/vite/bin/vite.js", "preview"], "client");
  await waitFor(BASE);
}

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }),
  args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});
const problems = [];

async function radio(name, { hash = "", settings = {} } = {}) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 540, height: 900 } });
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`${name}: ${e.message}`));
  page.on("console", (m) => {
    if (["error", "warning"].includes(m.type()) && !/WebSocket connection/.test(m.text())) problems.push(`${name}: ${m.text()}`);
  });
  await page.addInitScript((saved) => {
    if (!localStorage.getItem("ptt-radio:settings:v2")) localStorage.setItem("ptt-radio:settings:v2", JSON.stringify(saved));
    // Tap everything on its way to the speaker.
    const taps = [], pcs = [], connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...rest) {
      if (target instanceof AudioDestinationNode) {
        const tap = this.context.createAnalyser();
        tap.fftSize = 32768;
        connect.call(this, tap);
        taps.push(tap);
      }
      return connect.call(this, target, ...rest);
    };
    const Native = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Native { constructor(...a) { super(...a); pcs.push(this); } };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { if (this.src.startsWith("blob:")) window.__replay = this; return play.call(this); };
    window.__heard = () => Math.max(0, ...taps.map((t) => {
      const f = new Float32Array(t.fftSize); t.getFloatTimeDomainData(f); return f.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    }));
    window.__packetsSent = async () => {
      let n = 0;
      for (const pc of pcs) for (const s of (await pc.getStats()).values()) if (s.type === "outbound-rtp") n += s.packetsSent;
      return n;
    };
  }, { callsign: name, tones: false, ...settings });
  await page.goto(`${BASE}/${hash}`);
  const on = async () => { await page.click("text=POWER ON"); await page.waitForSelector("text=/ONLINE|RECEIVING/"); };
  return {
    name, page, on,
    linked: (n) => page.waitForFunction((k) => [...document.querySelectorAll("li")].filter((li) => /ms|linked|TALKING/.test(li.textContent)).length === k, n, { timeout: 15000 }),
    sees: (text) => page.waitForSelector(`text=${text}`, { timeout: 5000 }),
    hold: () => page.keyboard.down("Space"),
    release: () => page.keyboard.up("Space"),
    sent: () => page.evaluate(() => window.__packetsSent()),
    /** Loudest sample over a window longer than the fake mic's one-second beep. */
    hears: async () => { let peak = 0; for (let i = 0; i < 5; i++) { await sleep(500); peak = Math.max(peak, await page.evaluate(() => window.__heard())); } return peak; },
  };
}
const shot = (r, name) => process.env.SCREENSHOTS && r.page.screenshot({ path: `${process.env.SCREENSHOTS}/${name}.png`, fullPage: true });

let failed = false;
const check = async (title, fn) => {
  try { await fn(); console.log(`ok   ${title}`); }
  catch (e) { failed = true; console.log(`FAIL ${title}\n     ${e.message.split("\n")[0]}`); }
};
const LOUD = 0.05, QUIET = 0.001;

const PRIVATE = "#room=Test-Net&ch=5&key=s3cret";
const a = await radio("Eagle", { hash: PRIVATE });
const b = await radio("Hawk", { hash: PRIVATE });
const c = await radio("Owl", { hash: PRIVATE });

await check("one click gets on the air, and peers link", async () => {
  await shot(a, "1-off");
  await a.on(); await b.on();
  await a.linked(1); await b.linked(1);
  assert.equal(new URL(a.page.url()).hash, "", "key must leave the address bar");
});
await check("nothing is transmitted until the key is held", async () => {
  const before = await a.sent();
  assert.ok(await b.hears() < QUIET);
  assert.equal(await a.sent(), before);
});
await check("the listener hears the talker", async () => {
  await a.hold();
  await a.sees("TRANSMIT"); await b.sees("Eagle is talking");
  const peak = await b.hears();
  await shot(a, "2-talking"); await shot(b, "3-receiving");
  await a.release();
  assert.ok(peak > LOUD, `peak ${peak}`);
});
await check("silence after release, and the last message replays", async () => {
  await b.sees("ONLINE"); await sleep(1200);
  assert.ok(await b.hears() < QUIET);
  const sent = await a.sent(); await sleep(500); assert.equal(await a.sent(), sent);
  await b.page.click("text=REPLAY");
  await b.page.waitForFunction(() => window.__replay?.currentTime > 0.5, null, { timeout: 5000 });
});
await check("one talker at a time: a second press is refused", async () => {
  await a.hold(); await b.sees("Eagle is talking");
  await b.hold(); await b.page.waitForSelector("button >> text=BUSY");
  await shot(b, "4-busy");
  assert.ok(await a.hears() < QUIET);
  await b.release(); await a.release(); await a.sees("ONLINE");
});
await check("someone who joins mid-message hears the rest", async () => {
  await a.hold(); await a.sees("TRANSMIT");
  await c.on(); await c.linked(2);
  assert.ok(await c.hears() > LOUD);
  await a.release(); await a.sees("ONLINE"); await b.linked(2);
});
await check("losing window focus releases the key", async () => {
  await a.hold(); await a.sees("TRANSMIT");
  await a.page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await a.sees("ONLINE"); await a.release();
});
await check("mic gain changes what listeners hear", async () => {
  const gain = (v) => a.page.locator("input[type=range]").first().fill(v);
  await a.page.click("text=CFG"); await shot(a, "5-settings"); await gain("0"); await a.page.keyboard.press("Escape");
  await sleep(1000); // let the last beep leave the measuring window
  await a.hold(); await b.sees("Eagle is talking");
  const muted = await b.hears();
  await a.release(); await a.sees("ONLINE");
  await a.page.click("text=CFG"); await gain("1"); await a.page.keyboard.press("Escape");
  assert.ok(muted < 0.01, `peak ${muted}`);
});
await check("channels are separate, and retuning brings you back", async () => {
  await c.page.click("[aria-label='Channel up']");
  await a.linked(1); await c.sees("Nobody else yet");
  await c.page.click("[aria-label='Channel down']");
  await a.linked(2); await c.linked(2);
});
await check("a wrong key finds nobody", async () => {
  const d = await radio("Mole", { hash: PRIVATE.replace("s3cret", "guess") });
  await d.on(); await d.sees("Nobody else yet");
  await d.page.context().close();
});
await check("power off and on again still carries audio", async () => {
  await a.page.click("text=POWER OFF"); await b.linked(1);
  await a.on(); await a.linked(2);
  await a.hold(); await b.sees("Eagle is talking");
  assert.ok(await b.hears() > LOUD);
  await a.release(); await a.sees("ONLINE");
});
if (!external) {
  await check("a stuck key is cut off at the time limit", async () => {
    await a.hold(); await a.page.waitForSelector(`text=Transmission stopped at the ${TX_LIMIT} s limit`, { timeout: (TX_LIMIT + 3) * 1000 });
    await b.sees("ONLINE"); await a.release();
  });
  await check("radios recover by themselves after a server restart", async () => {
    signal.kill(); await a.sees("NO SERVER"); await sleep(1500); await shot(a, "6-no-server");
    signal = await startSignal();
    await a.page.waitForSelector("text=ONLINE", { timeout: 15000 });
    await a.linked(2); await b.linked(2);
    await b.hold(); await a.sees("Hawk is talking");
    assert.ok(await a.hears() > LOUD);
    await b.release();
  });
}
await check("no browser errors or warnings", async () => assert.deepEqual(problems, []));

await browser.close();
for (const child of children) child.kill();
process.exit(failed ? 1 : 0);
