// ─── LCDDisplay ──────────────────────────────────────────────────────────────
// The channel readout doubles as the tuner, like the knob on a handheld.
export function LCDDisplay({ channel, room, isPrivate, status, statusColor, detail, onTune }) {
  const step = (delta) => onTune(((channel - 1 + delta + 99) % 99) + 1);
  return (
    <div style={{
      flex: 1, minWidth: 0, padding: "9px 12px", lineHeight: 1.6, borderRadius: 5,
      background: "#060e06", border: "1px solid #1f3a1f", textShadow: "0 0 8px rgba(74,222,128,0.25)",
    }}>
      <div className="row between">
        <span className="row" style={{ gap: 6, fontSize: 15, fontWeight: 600, letterSpacing: 1 }}>
          <Tune label="Channel down" onClick={() => step(-1)}>‹</Tune>
          <span aria-live="polite">CH {String(channel).padStart(2, "0")}</span>
          <Tune label="Channel up" onClick={() => step(1)}>›</Tune>
        </span>
        <span role="status" style={{ color: statusColor, fontWeight: 600 }}>{status}</span>
      </div>
      <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {isPrivate ? "PRIVATE · " : ""}{room.toUpperCase()}
      </div>
      <div className="hint" style={{ minHeight: 17 }}>{detail}</div>
    </div>
  );
}

function Tune({ label, onClick, children }) {
  return (
    <button
      type="button" aria-label={label} title={label} onClick={onClick}
      style={{
        width: 26, height: 26, borderRadius: 4, cursor: "pointer", font: "inherit", lineHeight: 1,
        background: "#0a1a0a", border: "1px solid #1f3a1f", color: "#4ade80",
      }}
    >
      {children}
    </button>
  );
}

// ─── SignalBars ───────────────────────────────────────────────────────────────
// Measured from the slowest peer link: 5 bars under 60 ms, 1 bar while linking.
export function strengthOf(peers) {
  if (!peers.length) return 0;
  if (peers.some((p) => p.state !== "connected")) return 1;
  const worst = Math.max(...peers.map((p) => p.rttMs ?? 0));
  return worst < 60 ? 5 : worst < 120 ? 4 : worst < 250 ? 3 : 2;
}

export function SignalBars({ strength }) {
  return (
    <div
      role="img"
      aria-label={strength ? `Link quality ${strength} of 5` : "No peers linked"}
      title={strength ? `Link quality ${strength} of 5` : "No peers linked"}
      style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 14 }}
    >
      {[1, 2, 3, 4, 5].map((b) => (
        <div key={b} style={{
          width: 3, height: 4 + b * 2, borderRadius: 1, transition: "background 0.3s",
          background: b <= strength ? "#22c55e" : "#1f3a1f",
        }} />
      ))}
    </div>
  );
}

// ─── PeerBadge ────────────────────────────────────────────────────────────────
const PEER_STATES = { new: "linking", connecting: "linking", disconnected: "relinking", failed: "no route" };

export function PeerBadge({ peer, holdsFloor }) {
  const connected = peer.state === "connected";
  const talking = holdsFloor && connected;
  const color = connected ? "#22c55e" : peer.state === "failed" ? "#ef4444" : "#f59e0b";
  return (
    <li className="row" style={{
      gap: 8, padding: "6px 9px", borderRadius: 5, listStyle: "none",
      background: talking ? "rgba(34,197,94,0.1)" : "rgba(255,255,255,0.02)",
      border: `1px solid ${talking ? "#22c55e" : "#14261a"}`,
    }}>
      <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: "50%", flexShrink: 0, background: color }} />
      <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{peer.callsign}</span>
      <span className="hint" style={{ color: talking ? "#4ade80" : connected ? undefined : color }}>
        {talking ? "TALKING" : connected
          ? `${peer.relayed ? "relay · " : ""}${peer.rttMs == null ? "linked" : `${peer.rttMs} ms`}`
          : PEER_STATES[peer.state] ?? peer.state}
      </span>
    </li>
  );
}
