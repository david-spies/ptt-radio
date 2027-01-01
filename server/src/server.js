/**
 * PTT-Radio signaling server.
 *
 * Brokers peer discovery, relays WebRTC SDP/ICE, and arbitrates the floor so
 * only one peer per room transmits at a time. No audio passes through here.
 *
 * Client → Server
 *   { type: "join", room, session, callsign }
 *   { type: "offer" | "answer" | "ice", to, data }
 *   { type: "floor-request", req }      req: client counter, echoed on grant
 *   { type: "floor-release" }
 *
 * Server → Client
 *   { type: "welcome", id, peers: [{ id, callsign }], holder, maxTxMs, iceServers }
 *   { type: "peer-joined", id, callsign }
 *   { type: "peer-left", id }
 *   { type: "offer" | "answer" | "ice", from, data }
 *   { type: "floor", holder, req?, reason? }   holder: peer id, or null when free
 *   { type: "floor-denied", holder, req }
 *   { type: "error", code, message }
 *
 * `session` is a private random token. It lets a client that lost its network
 * replace its own dead socket, and is never shown to other peers. Public peer
 * ids are assigned by the server, so nobody can claim someone else's.
 */

import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";

const int = (value, fallback) => {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const list = (value) => (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export function configFromEnv(env = process.env) {
  return {
    port: int(env.PORT, 3001),
    maxRooms: int(env.MAX_ROOMS, 500),
    maxPeers: int(env.MAX_PEERS, 8),
    maxTxMs: int(env.MAX_TX_SECONDS, 60) * 1000,
    heartbeatMs: int(env.HEARTBEAT_MS, 20000),
    maxMessageBytes: int(env.MSG_MAX_BYTES, 65536),
    allowedOrigins: list(env.ALLOWED_ORIGINS),
    stunUrls: list(env.STUN_URLS ?? "stun:stun.l.google.com:19302"),
    turnUrls: list(env.TURN_URLS),
    turnSecret: env.TURN_SECRET ?? "",
    turnTtlSeconds: int(env.TURN_TTL_SECONDS, 12 * 3600),
  };
}

/** Short-lived TURN credentials (coturn `use-auth-secret`), so the secret never reaches a browser. */
export function buildIceServers(config, now = Date.now()) {
  const servers = [];
  if (config.stunUrls.length) servers.push({ urls: config.stunUrls });
  if (config.turnUrls.length && config.turnSecret) {
    const username = `${Math.floor(now / 1000) + config.turnTtlSeconds}:ptt`;
    const credential = createHmac("sha1", config.turnSecret).update(username).digest("base64");
    servers.push({ urls: config.turnUrls, username, credential });
  }
  return servers;
}

// Token bucket per socket: joining a full room bursts ICE candidates, steady use is tiny.
const RATE_BURST = 400;
const RATE_PER_SECOND = 50;
const JOIN_TIMEOUT_MS = 10000;

const cleanText = (value, max) =>
  // eslint-disable-next-line no-control-regex
  typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) : "";

export function createSignalServer(config, log = console.log) {
  /** @type {Map<string, { name: string, peers: Map<string, any>, holder: string|null, timer: any }>} */
  const rooms = new Map();

  const send = (ws, msg) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  const broadcast = (room, msg, exceptId = null) => {
    for (const [id, peer] of room.peers) if (id !== exceptId) send(peer.ws, msg);
  };
  const fail = (ws, code, message) => send(ws, { type: "error", code, message });

  // ── Floor control ─────────────────────────────────────────────────────────
  function releaseFloor(room, reason) {
    clearTimeout(room.timer);
    room.holder = null;
    broadcast(room, { type: "floor", holder: null, reason });
  }

  function requestFloor(room, peer, req) {
    if (room.holder && room.holder !== peer.id) {
      send(peer.ws, { type: "floor-denied", holder: room.holder, req });
      return;
    }
    clearTimeout(room.timer);
    room.holder = peer.id;
    room.timer = setTimeout(() => releaseFloor(room, "timeout"), config.maxTxMs);
    broadcast(room, { type: "floor", holder: peer.id }, peer.id);
    send(peer.ws, { type: "floor", holder: peer.id, req });
  }

  // ── Membership ────────────────────────────────────────────────────────────
  function leave(ws) {
    const { room, peer } = ws;
    if (!room || !peer) return;
    ws.room = ws.peer = null;
    room.peers.delete(peer.id);
    broadcast(room, { type: "peer-left", id: peer.id });
    if (room.holder === peer.id) releaseFloor(room, "left");
    if (room.peers.size === 0) {
      clearTimeout(room.timer);
      rooms.delete(room.name);
    }
    log(`[signal] leave    room=${JSON.stringify(room.name)} peer=${peer.id} size=${room.peers.size}`);
  }

  function join(ws, msg) {
    if (ws.peer) return fail(ws, "already-joined", "Already in a room");
    const name = cleanText(msg.room, 64);
    const session = cleanText(msg.session, 64);
    if (!name || session.length < 16) return fail(ws, "bad-join", "join requires room and session");

    let room = rooms.get(name);
    // A returning client replaces its own stale socket before limits are checked.
    if (room) {
      for (const old of [...room.peers.values()]) {
        if (old.session === session) {
          leave(old.ws);
          old.ws.close(4000, "replaced");
        }
      }
      room = rooms.get(name);
    }
    if (!room && rooms.size >= config.maxRooms) return fail(ws, "server-full", "Server room limit reached");
    if (room && room.peers.size >= config.maxPeers) return fail(ws, "room-full", "Room is full");
    if (!room) {
      room = { name, peers: new Map(), holder: null, timer: null };
      rooms.set(name, room);
    }

    const id = randomUUID().slice(0, 8);
    const peer = { id, session, callsign: cleanText(msg.callsign, 20) || id, ws };
    const existing = [...room.peers.values()].map((p) => ({ id: p.id, callsign: p.callsign }));
    room.peers.set(id, peer);
    ws.room = room;
    ws.peer = peer;
    clearTimeout(ws.joinTimer);

    send(ws, {
      type: "welcome",
      id,
      callsign: peer.callsign,
      peers: existing,
      holder: room.holder,
      maxTxMs: config.maxTxMs,
      iceServers: buildIceServers(config),
    });
    broadcast(room, { type: "peer-joined", id, callsign: peer.callsign }, id);
    log(`[signal] join     room=${JSON.stringify(name)} peer=${id} size=${room.peers.size}`);
  }

  function withinRate(ws) {
    const now = Date.now();
    ws.tokens = Math.min(RATE_BURST, ws.tokens + ((now - ws.tokensAt) / 1000) * RATE_PER_SECOND);
    ws.tokensAt = now;
    ws.tokens -= 1;
    return ws.tokens >= 0;
  }

  function onMessage(ws, raw) {
    if (!withinRate(ws)) return ws.close(1008, "rate limit");
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return fail(ws, "bad-json", "Invalid JSON");
    }
    if (!msg || typeof msg !== "object") return fail(ws, "bad-json", "Invalid message");
    if (msg.type === "join") return join(ws, msg);

    const { room, peer } = ws;
    if (!room) return fail(ws, "not-joined", "Send join first");
    switch (msg.type) {
      case "offer":
      case "answer":
      case "ice": {
        const target = room.peers.get(msg.to);
        if (target && msg.data) send(target.ws, { type: msg.type, from: peer.id, data: msg.data });
        return;
      }
      case "floor-request":
        return requestFloor(room, peer, msg.req);
      case "floor-release":
        if (room.holder === peer.id) releaseFloor(room, "released");
        return;
      default:
        return fail(ws, "unknown-type", "Unknown message type");
    }
  }

  // ── HTTP + WebSocket ──────────────────────────────────────────────────────
  const http = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        status: "ok",
        rooms: rooms.size,
        peers: [...rooms.values()].reduce((n, r) => n + r.peers.size, 0),
        uptime: Math.round(process.uptime()),
        memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
        timestamp: new Date().toISOString(),
      }) + "\n");
      return;
    }
    res.writeHead(404).end("Not found");
  });

  const wss = new WebSocketServer({
    server: http,
    maxPayload: config.maxMessageBytes,
    verifyClient: ({ origin }) =>
      config.allowedOrigins.length === 0 || config.allowedOrigins.includes(origin),
  });

  wss.on("connection", (ws) => {
    ws.room = ws.peer = null;
    ws.alive = true;
    ws.tokens = RATE_BURST;
    ws.tokensAt = Date.now();
    ws.joinTimer = setTimeout(() => ws.close(1008, "join timeout"), JOIN_TIMEOUT_MS);
    ws.on("pong", () => { ws.alive = true; });
    ws.on("message", (raw) => onMessage(ws, raw));
    ws.on("close", () => { clearTimeout(ws.joinTimer); leave(ws); });
    ws.on("error", (err) => log(`[signal] socket error peer=${ws.peer?.id ?? "-"} ${err.message}`));
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, config.heartbeatMs);

  return {
    listen: (port = config.port) =>
      new Promise((resolve, reject) => {
        http.once("error", reject);
        http.listen(port, () => resolve(http.address().port));
      }),
    close: () =>
      new Promise((resolve) => {
        clearInterval(heartbeat);
        for (const room of rooms.values()) clearTimeout(room.timer);
        for (const ws of wss.clients) { clearTimeout(ws.joinTimer); ws.close(1001, "server shutdown"); }
        const force = setTimeout(() => { for (const ws of wss.clients) ws.terminate(); }, 1000);
        wss.close(() => http.close(() => { clearTimeout(force); resolve(); }));
      }),
  };
}
