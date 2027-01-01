// ─── PTTEngine ───────────────────────────────────────────────────────────────
// Microphone capture, WebRTC mesh, signaling and push-to-talk, with no React.
//
//   Mic ─ inputGain ┬ micAnalyser            (meter)
//                   └ limiter ─ txGate ─ txTrack ──► WebRTC senders
//   WebRTC receivers ─ per-peer gate ─ rxBus ─ outputGain ─► speakers
//                                        └ recorder          (replay)
//
// Three rules keep the radio honest:
//   1. Only the newcomer sends offers, so two offers can never collide.
//   2. txTrack is attached to senders only while this peer holds the floor.
//      With no track attached, no audio leaves the machine.
//   3. A peer's gate opens only while the server says that peer holds the floor.
// ─────────────────────────────────────────────────────────────────────────────

import { playTone } from "./tones.js";

const TX_TAIL_MS = 120;       // keep sending briefly after release: last syllable
const RX_TAIL_MS = 300;       // keep a talker's gate open for audio still in flight
const ICE_GRACE_MS = 3000;    // a brief "disconnected" often heals by itself
const BACKOFF_MS = [500, 1000, 2000, 4000, 8000];
const STATS_MS = 3000;

const INITIAL = {
  link: "off",       // off | starting | connecting | online | reconnecting
  tx: "idle",        // idle | requesting | live | busy
  peerId: null,
  peers: [],         // { id, callsign, state, rttMs, relayed }
  holder: null,      // id of the peer currently talking
  maxTxMs: 60000,
  lastTxMs: 0,
  replayUrl: null,
  error: null,
};

// Errors that retrying cannot fix.
const FATAL = { "room-full": "This channel is full.", "server-full": "The server has no room for new channels." };

const randomToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

export function describeMicError(err) {
  switch (err?.name) {
    case "NotAllowedError": return "Microphone access is blocked. Allow it in the browser's site settings, then power on again.";
    case "NotFoundError": return "No microphone found. Plug one in, then power on again.";
    case "NotReadableError": return "The microphone is in use by another app.";
    case "OverconstrainedError": return "The selected microphone is unavailable. Choose another one in CFG.";
    default: return `Could not open the microphone (${err?.message ?? "unknown error"}).`;
  }
}

export class PTTEngine {
  /**
   * @param {(snapshot: typeof INITIAL) => void} onChange
   * @param {(text: string) => void} onLog
   */
  constructor(onChange, onLog = () => {}) {
    this.onChange = onChange;
    this.log = onLog;
    this.state = INITIAL;
    this.session = randomToken();
    this.peers = new Map();     // id → { pc, sender, initiator, gate, … }
    this.target = null;         // { url, roomId, callsign }
    this.options = { inputGain: 1, outputGain: 1, tones: true };
    this.run = 0;               // bumped on power off, so late async work can tell
    this.req = 0;
    this.wantTx = false;
    this.attempt = 0;
    this._onOnline = () => { if (this.state.link === "reconnecting") this._openSocket(); };
  }

  _set(patch) {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }

  /** Analyser that matches what the user should see: incoming audio, else their mic. */
  get analyser() {
    const receiving = this.state.holder && this.state.holder !== this.state.peerId;
    return (receiving ? this.rxAnalyser : this.micAnalyser) ?? null;
  }

  // ── Power ─────────────────────────────────────────────────────────────────
  async powerOn(target, { deviceId, outputId } = {}) {
    if (this.state.link !== "off") return;
    const run = ++this.run;
    this.target = target;
    this._set({ ...INITIAL, link: "starting" });
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("insecure"), { name: "Insecure" });
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      this.ctx.resume();
      this._buildGraph();
      await this.setMicrophone(deviceId);
      if (run !== this.run) return;
      if (outputId) await this.setOutput(outputId);
    } catch (err) {
      if (run !== this.run) return;
      this.powerOff();
      this._set({
        error: err.name === "Insecure"
          ? "Browsers only allow the microphone on HTTPS or localhost. Open this page through its https:// address."
          : describeMicError(err),
      });
      return;
    }
    if (run !== this.run) return;
    window.addEventListener("online", this._onOnline);
    this.statsTimer = setInterval(() => this._pollStats(), STATS_MS);
    this._set({ link: "connecting" });
    this._openSocket();
  }

  powerOff() {
    this.run++;
    this.wantTx = false;
    clearTimeout(this.retryTimer);
    clearTimeout(this.tailTimer);
    clearTimeout(this.recordTimer);
    clearInterval(this.statsTimer);
    window.removeEventListener("online", this._onOnline);
    this._closeSocket();
    this._dropPeers();
    if (this.recorder?.state === "recording") { this.recorder.onstop = null; this.recorder.stop(); }
    this.recorder = null;
    this.replayAudio?.pause();
    if (this.state.replayUrl) URL.revokeObjectURL(this.state.replayUrl);
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.ctx = this.micStream = this.micSource = this.micAnalyser = this.rxAnalyser = null;
    this._set({ ...INITIAL });
  }

  /** Move to another channel (or server, or callsign) without touching the microphone. */
  tune(target) {
    this.target = target;
    if (!["connecting", "online", "reconnecting"].includes(this.state.link)) return;
    this._endTx();
    this._closeSocket();
    this._dropPeers();
    this.attempt = 0;
    this._set({ link: "connecting", error: null });
    this._openSocket();
  }

  // ── Audio graph ───────────────────────────────────────────────────────────
  _buildGraph() {
    const { ctx } = this;
    this.inputGain = ctx.createGain();
    this.inputGain.gain.value = this.options.inputGain;
    this.micAnalyser = ctx.createAnalyser();
    this.micAnalyser.fftSize = 1024;
    const limiter = ctx.createDynamicsCompressor(); // boosted gain must not clip
    limiter.threshold.value = -6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    this.txGate = ctx.createGain();
    this.txGate.gain.value = 0;
    const txOut = ctx.createMediaStreamDestination();
    txOut.channelCount = 1;
    this.inputGain.connect(this.micAnalyser);
    this.inputGain.connect(limiter).connect(this.txGate).connect(txOut);
    this.txTrack = txOut.stream.getAudioTracks()[0];

    this.rxBus = ctx.createGain();
    this.rxAnalyser = ctx.createAnalyser();
    this.rxAnalyser.fftSize = 1024;
    this.outputGain = ctx.createGain();
    this.outputGain.gain.value = this.options.outputGain;
    this.recordOut = ctx.createMediaStreamDestination();
    this.rxBus.connect(this.rxAnalyser);
    this.rxBus.connect(this.recordOut);
    this.rxBus.connect(this.outputGain).connect(ctx.destination);
  }

  async setMicrophone(deviceId) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        channelCount: { ideal: 1 },
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (!this.ctx) { stream.getTracks().forEach((t) => t.stop()); return; }
    this.micSource?.disconnect();
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = stream;
    this.micSource = this.ctx.createMediaStreamSource(stream);
    this.micSource.connect(this.inputGain);
    stream.getAudioTracks()[0].onended = () =>
      this._set({ error: "The microphone was disconnected. Choose another one in CFG." });
  }

  async setOutput(outputId) {
    try { await this.ctx?.setSinkId?.(outputId || ""); }
    catch { this._set({ error: "The selected speaker is unavailable, so the default is in use." }); }
  }

  setOptions(options) {
    Object.assign(this.options, options);
    if (this.inputGain) this.inputGain.gain.value = this.options.inputGain;
    if (this.outputGain) this.outputGain.gain.value = this.options.outputGain;
  }

  _tone(name) {
    if (this.ctx && this.options.tones) playTone(this.ctx, this.outputGain, name);
  }

  _ramp(param, value) {
    if (this.ctx) param.setTargetAtTime(value, this.ctx.currentTime, 0.008);
  }

  // ── Signaling ─────────────────────────────────────────────────────────────
  _openSocket() {
    clearTimeout(this.retryTimer);
    this._closeSocket();
    let ws;
    try { ws = new WebSocket(this.target.url); }
    catch {
      this.powerOff();
      this._set({ error: `"${this.target.url}" is not a valid server address. Fix it in CFG.` });
      return;
    }
    this.ws = ws;
    ws.onopen = () => this._send({
      type: "join", room: this.target.roomId, session: this.session, callsign: this.target.callsign,
    });
    ws.onmessage = (e) => { if (ws === this.ws) this._onMessage(JSON.parse(e.data)); };
    ws.onclose = (e) => { if (ws === this.ws) this._onSocketLost(e.code); };
  }

  _closeSocket() {
    const { ws } = this;
    this.ws = null;
    if (ws) { ws.onopen = ws.onmessage = ws.onclose = null; ws.close(); }
  }

  _onSocketLost() {
    this.ws = null;
    if (this.state.link === "online") this.log("Lost the server, reconnecting");
    this._endTx();
    this._dropPeers();
    this._set({
      link: "reconnecting", holder: null,
      error: this.attempt >= 1 ? `Can't reach ${this.target.url}. Retrying…` : null,
    });
    const wait = BACKOFF_MS[Math.min(this.attempt++, BACKOFF_MS.length - 1)];
    this.retryTimer = setTimeout(() => this._openSocket(), wait * (0.8 + Math.random() * 0.4));
  }

  _send(msg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  _onMessage(msg) {
    switch (msg.type) {
      case "welcome":
        this.attempt = 0;
        this.iceServers = msg.iceServers;
        this._set({ link: "online", peerId: msg.id, holder: msg.holder, maxTxMs: msg.maxTxMs, error: null });
        this.log(`On air as ${msg.callsign}`);
        for (const peer of msg.peers) this._addPeer(peer, true);
        if (msg.holder) this._onFloorTaken(msg.holder);
        break;
      case "peer-joined":
        this._addPeer(msg, false);
        this.log(`${msg.callsign} joined`);
        break;
      case "peer-left":
        this.log(`${this.peers.get(msg.id)?.callsign ?? msg.id} left`);
        this._removePeer(msg.id);
        break;
      case "offer": case "answer": case "ice":
        this._onPeerSignal(msg);
        break;
      case "floor":
        this._onFloor(msg);
        break;
      case "floor-denied":
        if (msg.req === this.req && this.wantTx) {
          this._set({ tx: "busy" });
          this._tone("busy");
        }
        break;
      case "error":
        if (FATAL[msg.code]) { this.powerOff(); this._set({ error: FATAL[msg.code] }); }
        else console.warn("[PTT] server:", msg.message);
        break;
    }
  }

  // ── Floor ─────────────────────────────────────────────────────────────────
  _onFloor({ holder, req, reason }) {
    const me = this.state.peerId;
    if (holder === me) {
      this._set({ holder });
      // A grant for a press that already ended: its release is on the way.
      if (this.wantTx && req === this.req) this._beginTx();
      return;
    }
    if (this.state.tx === "live") {
      // Ours was taken away: the server's time limit, not a release we sent.
      if (reason === "timeout") {
        this._endTx();
        this._tone("busy");
        this._set({ error: `Transmission stopped at the ${Math.round(this.state.maxTxMs / 1000)} s limit.` });
      }
    }
    const previous = this.state.holder;
    this._set({ holder });
    if (previous && previous !== me) this._onFloorFreed(previous);
    if (holder) this._onFloorTaken(holder);
  }

  _onFloorTaken(id) {
    this.replayAudio?.pause();
    const peer = this.peers.get(id);
    if (peer) { clearTimeout(peer.gateTimer); this._ramp(peer.gate.gain, 1); }
    this._startRecording();
  }

  _onFloorFreed(id) {
    const peer = this.peers.get(id);
    if (peer) {
      peer.gateTimer = setTimeout(() => this._ramp(peer.gate.gain, 0), RX_TAIL_MS);
      this.log(`${peer.callsign} finished`);
    }
    clearTimeout(this.recordTimer);
    this.recordTimer = setTimeout(() => {
      if (this.recorder?.state === "recording") this.recorder.stop();
      if (!this.state.holder) this._tone("over");
    }, RX_TAIL_MS);
  }

  // ── Transmit ──────────────────────────────────────────────────────────────
  startTransmit() {
    if (this.state.link !== "online" || this.wantTx) return;
    this.wantTx = true;
    this.ctx.resume();
    if (this.tailTimer) {           // pressed again during the tail: carry on
      clearTimeout(this.tailTimer);
      this.tailTimer = null;
      if (this.state.tx === "live") return;
    }
    this._set({ tx: "requesting", error: null });
    this._send({ type: "floor-request", req: ++this.req });
  }

  stopTransmit() {
    if (!this.wantTx) return;
    this.wantTx = false;
    if (this.state.tx === "live") {
      this.tailTimer = setTimeout(() => { this.tailTimer = null; this._endTx(); this._tone("over"); }, TX_TAIL_MS);
    } else {
      this._endTx();
    }
  }

  _beginTx() {
    this.txStart = performance.now();
    this._set({ tx: "live" });
    for (const peer of this.peers.values()) this._attachTrack(peer);
    this._ramp(this.txGate.gain, 1);
    this._tone("go");
  }

  _endTx() {
    clearTimeout(this.tailTimer);
    this.tailTimer = null;
    this.wantTx = false;
    if (this.state.tx === "idle") return;
    const wasLive = this.state.tx === "live";
    if (this.txGate) this._ramp(this.txGate.gain, 0);
    // Harmless if the server already moved on: it ignores releases from non-holders.
    this._send({ type: "floor-release" });
    this._set({ tx: "idle", ...(wasLive ? { lastTxMs: performance.now() - this.txStart } : {}) });
    for (const peer of this.peers.values()) this._attachTrack(peer);
  }

  /** Senders carry the microphone only while we are live. */
  _attachTrack(peer) {
    peer.sender?.replaceTrack(this.state.tx === "live" ? this.txTrack : null).catch(() => {});
  }

  // ── Peers ─────────────────────────────────────────────────────────────────
  _addPeer({ id, callsign }, initiator) {
    this._removePeer(id);
    const pc = new RTCPeerConnection({ iceServers: this.iceServers, bundlePolicy: "max-bundle" });
    const gate = this.ctx.createGain();
    gate.gain.value = this.state.holder === id ? 1 : 0;
    gate.connect(this.rxBus);
    const peer = { id, callsign, pc, initiator, gate, sender: null, pendingIce: [], queue: Promise.resolve() };
    this.peers.set(id, peer);

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) this._send({ type: "ice", to: id, data: candidate });
    };
    pc.ontrack = ({ track }) => {
      const stream = new MediaStream([track]);
      // Chromium only pulls remote audio into Web Audio while a media element also plays it.
      peer.element = new Audio();
      peer.element.muted = true;
      peer.element.srcObject = stream;
      peer.element.play().catch(() => {});
      peer.source = this.ctx.createMediaStreamSource(stream);
      peer.source.connect(gate);
    };
    pc.onconnectionstatechange = () => {
      clearTimeout(peer.iceTimer);
      if (pc.connectionState === "failed") this._restartIce(peer);
      if (pc.connectionState === "disconnected") {
        peer.iceTimer = setTimeout(() => this._restartIce(peer), ICE_GRACE_MS);
      }
      this._publishPeers();
    };

    if (initiator) {
      peer.sender = pc.addTransceiver("audio", { direction: "sendrecv" }).sender;
      this._offer(peer);
    }
    this._publishPeers();
  }

  _offer(peer, options) {
    this._enqueue(peer, async () => {
      await peer.pc.setLocalDescription(await peer.pc.createOffer(options));
      this._send({ type: "offer", to: peer.id, data: peer.pc.localDescription });
    });
  }

  _restartIce(peer) {
    // The side that made the first offer makes every later one: still no collisions.
    if (peer.initiator && this.peers.get(peer.id) === peer) this._offer(peer, { iceRestart: true });
  }

  _onPeerSignal({ type, from, data }) {
    const peer = this.peers.get(from);
    if (!peer) return;
    const { pc } = peer;
    this._enqueue(peer, async () => {
      if (type === "ice") {
        if (pc.remoteDescription) await pc.addIceCandidate(data);
        else peer.pendingIce.push(data);
        return;
      }
      await pc.setRemoteDescription(data);
      if (type === "offer") {
        const [transceiver] = pc.getTransceivers();
        transceiver.direction = "sendrecv";
        peer.sender = transceiver.sender;
        await pc.setLocalDescription(await pc.createAnswer());
        this._send({ type: "answer", to: from, data: pc.localDescription });
      }
      for (const candidate of peer.pendingIce.splice(0)) await pc.addIceCandidate(candidate);
      if (this.state.tx === "live") this._attachTrack(peer); // joined mid-transmission
    });
  }

  /** Run a peer's signaling steps strictly in order. */
  _enqueue(peer, step) {
    peer.queue = peer.queue.then(async () => {
      if (peer.pc.signalingState !== "closed") await step();
    }).catch((err) => console.warn(`[PTT] ${peer.callsign}:`, err.message));
  }

  _removePeer(id) {
    const peer = this.peers.get(id);
    if (!peer) return;
    clearTimeout(peer.iceTimer);
    clearTimeout(peer.gateTimer);
    peer.pc.onicecandidate = peer.pc.ontrack = peer.pc.onconnectionstatechange = null;
    peer.pc.close();
    peer.source?.disconnect();
    peer.gate.disconnect();
    if (peer.element) peer.element.srcObject = null;
    this.peers.delete(id);
    this._publishPeers();
  }

  _dropPeers() {
    for (const id of [...this.peers.keys()]) this._removePeer(id);
  }

  _publishPeers() {
    this._set({
      peers: [...this.peers.values()].map(({ id, callsign, pc, rttMs, relayed }) => ({
        id, callsign, state: pc.connectionState, rttMs: rttMs ?? null, relayed: !!relayed,
      })),
    });
  }

  async _pollStats() {
    await Promise.all([...this.peers.values()].map(async (peer) => {
      if (peer.pc.connectionState !== "connected") { peer.rttMs = null; return; }
      const stats = await peer.pc.getStats();
      for (const s of stats.values()) {
        if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") {
          if (s.currentRoundTripTime != null) peer.rttMs = Math.round(s.currentRoundTripTime * 1000);
          peer.relayed = stats.get(s.localCandidateId)?.candidateType === "relay";
        }
      }
    })).catch(() => {});
    if (this.peers.size) this._publishPeers();
  }

  // ── Replay ────────────────────────────────────────────────────────────────
  // Only the last transmission is kept, in memory, until power off.
  _startRecording() {
    clearTimeout(this.recordTimer);
    if (typeof MediaRecorder === "undefined") return;
    if (this.recorder?.state === "recording") this.recorder.stop();
    const chunks = [];
    const recorder = new MediaRecorder(this.recordOut.stream);
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      if (!chunks.length || !this.ctx) return;
      if (this.state.replayUrl) URL.revokeObjectURL(this.state.replayUrl);
      this._set({ replayUrl: URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType })) });
    };
    recorder.start();
    this.recorder = recorder;
  }

  replayLast() {
    const { replayUrl, holder, tx } = this.state;
    if (!replayUrl || holder || tx !== "idle") return;
    this.replayAudio?.pause();
    this.replayAudio = new Audio(replayUrl);
    this.replayAudio.volume = Math.min(1, this.options.outputGain);
    this.replayAudio.play().catch(() => {});
  }
}
