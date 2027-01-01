import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { WebSocket } from "ws";
import { buildIceServers, configFromEnv, createSignalServer } from "../src/server.js";

let server, port, sockets;

async function start(env = {}) {
  server = createSignalServer(configFromEnv(env), () => {});
  port = await server.listen(0);
}
beforeEach(() => { sockets = []; });
afterEach(async () => {
  for (const s of sockets) s.terminate();
  await server.close();
});

/** Open a socket whose messages can be awaited by type. */
async function client(options) {
  const ws = new WebSocket(`ws://localhost:${port}`, options);
  sockets.push(ws);
  const queue = [], waiting = [];
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw);
    const i = waiting.findIndex((w) => w.type === msg.type);
    if (i >= 0) waiting.splice(i, 1)[0].resolve(msg); else queue.push(msg);
  });
  await new Promise((resolve, reject) => { ws.on("open", resolve); ws.on("error", reject); });
  return {
    ws, queue,
    send: (msg) => ws.send(JSON.stringify(msg)),
    next: (type) => {
      const i = queue.findIndex((m) => m.type === type);
      if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`no ${type}`)), 2000);
        waiting.push({ type, resolve: (m) => { clearTimeout(t); resolve(m); } });
      });
    },
  };
}
let n = 0;
async function joined(room = "alpha", callsign = "", session = `session-token-${String(n++).padStart(8, "0")}`) {
  const c = await client();
  c.send({ type: "join", room, session, callsign });
  const welcome = await c.next("welcome");
  return Object.assign(c, { id: welcome.id, welcome, session });
}

test("newcomer learns who is here, and existing peers learn who arrived", async () => {
  await start();
  const a = await joined("alpha", "Eagle");
  const b = await joined("alpha", "Hawk");
  assert.deepEqual(b.welcome.peers, [{ id: a.id, callsign: "Eagle" }]);
  assert.deepEqual(await a.next("peer-joined"), { type: "peer-joined", id: b.id, callsign: "Hawk" });
});

test("relays signaling only inside the room, and stamps the real sender", async () => {
  await start();
  const a = await joined(), b = await joined(), other = await joined("bravo");
  a.send({ type: "offer", to: b.id, from: "forged", data: { sdp: "x" } });
  assert.deepEqual(await b.next("offer"), { type: "offer", from: a.id, data: { sdp: "x" } });
  a.send({ type: "offer", to: other.id, data: { sdp: "x" } });
  await assert.rejects(other.next("offer"));
});

test("one talker at a time", async () => {
  await start();
  const a = await joined(), b = await joined();
  a.send({ type: "floor-request", req: 1 });
  assert.equal((await a.next("floor")).req, 1);
  assert.equal((await b.next("floor")).holder, a.id);
  b.send({ type: "floor-request", req: 7 });
  assert.deepEqual(await b.next("floor-denied"), { type: "floor-denied", holder: a.id, req: 7 });
  b.send({ type: "floor-release" }); // not the holder: ignored
  a.send({ type: "floor-release" });
  assert.equal((await b.next("floor")).holder, null);
  b.send({ type: "floor-request", req: 8 });
  assert.equal((await b.next("floor")).holder, b.id);
});

test("floor frees itself when the talker times out or drops", async () => {
  await start({ MAX_TX_SECONDS: "1" });
  const a = await joined(), b = await joined();
  a.send({ type: "floor-request", req: 1 });
  await b.next("floor");
  assert.equal((await b.next("floor")).reason, "timeout");
  a.send({ type: "floor-request", req: 2 });
  await b.next("floor");
  a.ws.terminate();
  assert.equal((await b.next("floor")).reason, "left");
});

test("reconnecting replaces the stale socket without removing the new one", async () => {
  await start({ MAX_PEERS: "2" });
  const a = await joined(), b = await joined();
  await a.next("peer-joined");
  const b2 = await joined("alpha", "", b.session);
  assert.equal((await a.next("peer-left")).id, b.id);
  assert.equal((await a.next("peer-joined")).id, b2.id);
  await new Promise((r) => setTimeout(r, 100));
  a.send({ type: "ice", to: b2.id, data: { candidate: "c" } });
  assert.equal((await b2.next("ice")).from, a.id);
  const health = await (await fetch(`http://localhost:${port}/health`)).json();
  assert.equal(health.peers, 2);
});

test("enforces room size and origin allow-list", async () => {
  await start({ MAX_PEERS: "1", ALLOWED_ORIGINS: "https://ok.example" });
  await assert.rejects(client({ origin: "https://evil.example" }));
  const a = await client({ origin: "https://ok.example" });
  a.send({ type: "join", room: "r", session: "0123456789abcdef" });
  await a.next("welcome");
  const b = await client({ origin: "https://ok.example" });
  b.send({ type: "join", room: "r", session: "fedcba9876543210" });
  assert.equal((await b.next("error")).code, "room-full");
});

test("survives malformed input and disconnects floods", async () => {
  await start();
  const a = await joined();
  a.ws.send("not json"); a.ws.send("null"); a.ws.send("[]");
  a.send({ type: "nope" });
  assert.equal((await a.next("error")).code, "bad-json");
  const closed = new Promise((r) => a.ws.on("close", (code) => r(code)));
  for (let i = 0; i < 600; i++) a.send({ type: "floor-release" });
  assert.equal(await closed, 1008);
});

test("TURN credentials follow the coturn shared-secret scheme", () => {
  const config = configFromEnv({ STUN_URLS: "", TURN_URLS: "turn:t.example:3478", TURN_SECRET: "s3cret", TURN_TTL_SECONDS: "60" });
  const [turn] = buildIceServers(config, 1_000_000);
  assert.equal(turn.username, "1060:ptt");
  assert.equal(turn.credential, createHmac("sha1", "s3cret").update("1060:ptt").digest("base64"));
});
