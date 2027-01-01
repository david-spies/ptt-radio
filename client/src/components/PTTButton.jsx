// PTTButton — the large circular push-to-talk trigger

const LABELS = {
  idle:       { text: "PUSH",     color: "#4ade80" },
  requesting: { text: "WAIT",     color: "#f59e0b" },
  live:       { text: "TRANSMIT", color: "#22c55e" },
  busy:       { text: "BUSY",     color: "#ef4444" },
};

export function PTTButton({ tx, enabled, hint, onDown, onUp }) {
  const transmitting = tx === "live";
  const { text, color: labelColor } = LABELS[tx];
  const micColor = enabled ? labelColor : "#4b6b52";

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
      <button
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId); // sliding off the button must not cut you off
          onDown();
        }}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onContextMenu={(e) => e.preventDefault()} // long-press menu on phones
        disabled={!enabled}
        aria-pressed={transmitting}
        aria-label={transmitting ? "Transmitting" : "Push to talk"}
        style={{
          width: 114,
          height: 114,
          borderRadius: "50%",
          background: transmitting
            ? "radial-gradient(circle, #0f2a07 0%, #0a1f06 70%)"
            : "radial-gradient(circle, #0a1a06 0%, #060e06 70%)",
          border: `3px solid ${enabled ? labelColor : "#1a2e1a"}`,
          cursor: enabled ? "pointer" : "not-allowed",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 5,
          opacity: enabled ? 1 : 0.6,
          transition: "border-color 0.12s, background 0.12s, opacity 0.2s",
          animation: transmitting ? "pulse-ring 1s ease-out infinite" : "none",
          boxShadow: transmitting
            ? "0 0 28px rgba(34,197,94,0.18), inset 0 0 18px rgba(34,197,94,0.04)"
            : "inset 0 0 20px rgba(0,0,0,0.35)",
          touchAction: "none",
          userSelect: "none",
          WebkitUserSelect: "none",
          WebkitTapHighlightColor: "transparent",
        }}
      >
        {/* Microphone icon */}
        <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
          <rect x="10" y="4" width="8" height="14" rx="4" fill={micColor} />
          <path d="M6 16c0 4.418 3.582 8 8 8s8-3.582 8-8"
            stroke={micColor} strokeWidth="1.5" strokeLinecap="round" fill="none" />
          <line x1="14" y1="24" x2="14" y2="27" stroke={micColor} strokeWidth="1.5" strokeLinecap="round" />
          <line x1="10" y1="27" x2="18" y2="27" stroke={micColor} strokeWidth="1.5" strokeLinecap="round" />
        </svg>

        <span style={{
          fontFamily: "'IBM Plex Mono', monospace",
          fontSize: 11,
          letterSpacing: 1,
          color: micColor,
          animation: transmitting ? "tx-flash 0.5s ease infinite" : "none",
        }}>
          {text}
        </span>
      </button>

      <div className="hint" style={{ textAlign: "center" }}>{hint}</div>
    </div>
  );
}
