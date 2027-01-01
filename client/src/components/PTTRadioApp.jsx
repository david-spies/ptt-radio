import { useCallback, useEffect, useRef, useState } from "react";
import { usePTTEngine } from "../hooks/usePTTEngine.js";
import { useKeyBind } from "../hooks/useKeyBind.js";
import { useDesktop } from "../hooks/useDesktop.js";
import { inviteLink } from "../engine/channel.js";
import { VUMeter } from "./VUMeter.jsx";
import { WaveformRing } from "./WaveformRing.jsx";
import { PTTButton } from "./PTTButton.jsx";
import { SettingsPanel } from "./SettingsPanel.jsx";
import { EventLog } from "./EventLog.jsx";
import { LCDDisplay, PeerBadge, SignalBars, strengthOf } from "./DisplayComponents.jsx";

const LINK_LABELS = {
  off: ["OFF", "#7fa88a"],
  starting: ["STARTING", "#f59e0b"],
  connecting: ["CONNECTING", "#f59e0b"],
  reconnecting: ["NO SERVER", "#f87171"],
  online: ["ONLINE", "#22c55e"],
};

const keyName = (code) => code.replace(/^Key|^Digit/, "").replace(/^Control/, "Ctrl").replace(/^(Ctrl|Alt|Shift|Meta)(Left|Right)$/, "$2 $1").toUpperCase();

/** What the LCD says: transmit state first, then who is talking, then the link. */
function describe(radio, talker) {
  if (radio.tx === "live") return ["ON AIR", "#f87171"];
  if (radio.tx === "busy") return ["BUSY", "#f87171"];
  if (talker) return ["RECEIVING", "#fcd34d"];
  return LINK_LABELS[radio.link];
}

/** Seconds since `active` became true, for the transmit countdown. */
function useElapsed(active) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250);
    return () => { clearInterval(timer); setSeconds(0); };
  }, [active]);
  return active ? seconds : 0;
}

export default function PTTRadioApp() {
  const {
    radio, settings, updateSettings, devices, log,
    powerOn, powerOff, startTransmit, stopTransmit, replayLast, getAnalyser,
  } = usePTTEngine();
  const [showSettings, setShowSettings] = useState(false);
  const [invite, setInvite] = useState(null); // null | "copied" | a link to copy by hand
  const cfgRef = useRef(null);

  const { link, tx, peers, holder, peerId, error } = radio;
  const online = link === "online";
  const powered = link !== "off";
  const talker = holder && holder !== peerId ? peers.find((p) => p.id === holder) : null;
  const toggleMode = settings.pttMode === "toggle";
  const elapsed = useElapsed(tx === "live");

  // ── Push to talk
  const onDown = useCallback(() => {
    if (toggleMode && tx !== "idle") stopTransmit();
    else startTransmit();
  }, [toggleMode, tx, startTransmit, stopTransmit]);
  const onUp = useCallback(() => { if (!toggleMode || tx === "busy") stopTransmit(); }, [toggleMode, tx, stopTransmit]);
  const desktop = useDesktop({
    code: settings.globalKey, onDown, onUp, enabled: online && !showSettings,
    status: tx === "live" ? "live" : talker ? "receiving" : online ? "idle" : "off",
    text: tx === "live" ? "on the air" : talker ? `${talker.callsign} is talking` : LINK_LABELS[link][0].toLowerCase(),
  });
  // The system-wide key already reports presses made in this window. Losing focus
  // must release a key held here, but not one held through the system-wide key.
  useKeyBind(settings.pttKey, onDown, onUp,
    online && !showSettings && !(desktop.active && settings.globalKey === settings.pttKey),
    () => { if (!desktop.isHeld()) onUp(); });

  // ── Invite
  const copyInvite = async () => {
    const url = inviteLink(settings);
    try {
      await navigator.clipboard.writeText(url);
      setInvite("copied");
      setTimeout(() => setInvite((v) => (v === "copied" ? null : v)), 2000);
    } catch { setInvite(url); } // clipboard blocked: show the link instead
  };

  const closeSettings = useCallback(() => { setShowSettings(false); cfgRef.current?.focus(); }, []);

  const [status, statusColor] = describe(radio, talker);
  const limit = Math.round((radio.maxTxMs ?? 60000) / 1000);
  const detail =
    tx === "live" ? `${elapsed}s, ${Math.max(0, limit - elapsed)}s left`
    : tx === "busy" ? `${talker?.callsign ?? "Someone"} is talking`
    : talker ? `${talker.callsign} is talking`
    : radio.lastTxMs > 0 ? `Last sent ${(radio.lastTxMs / 1000).toFixed(1)}s`
    : powered ? `${peers.length} other${peers.length === 1 ? "" : "s"} here` : "";

  const key = keyName(settings.pttKey);
  const hint = !powered ? "Power on to talk"
    : !online ? "Waiting for the server"
    : tx === "busy" ? "Channel busy: release and try again"
    : toggleMode ? `Press ${key} or the button to ${tx === "idle" ? "start" : "stop"}`
    : desktop.active ? `Hold ${key} here, or ${keyName(settings.globalKey)} in any window`
    : `Hold ${key} or the button to talk`;

  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <main aria-label="PTT-Radio" style={{
        width: "100%", maxWidth: 500, position: "relative", overflow: "hidden",
        background: "#090e09", border: "1px solid #1f3a1f", borderRadius: 14,
        boxShadow: "0 0 80px rgba(34,197,94,0.03), 0 32px 64px rgba(0,0,0,0.8)",
      }}>
        {/* CRT scanline overlay */}
        <div aria-hidden="true" style={{
          position: "absolute", inset: 0, pointerEvents: "none", zIndex: 1, borderRadius: 14,
          background: "repeating-linear-gradient(0deg,transparent,transparent 2px,rgba(0,0,0,0.055) 2px,rgba(0,0,0,0.055) 4px)",
        }} />

        {showSettings && (
          <SettingsPanel settings={settings} onChange={updateSettings} devices={devices} desktop={desktop} onClose={closeSettings} />
        )}

        <header className="row between" style={{ background: "#050c05", borderBottom: "1px solid #1f3a1f", padding: "11px 18px" }}>
          <div className="row">
            <svg width="28" height="28" viewBox="-5 -5 28 28" fill="none" stroke="#22c55e" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 7h12v8H3V7z" /><circle cx="6.5" cy="11" r="1.5" />
              <path d="M10 9.5h3M10 11h3M10 12.5h2M6 5l2-2M9 4.5V2M12 5l-2-2" />
            </svg>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, letterSpacing: 3 }}>PTT-RADIO</div>
              <div className="hint">{settings.callsign || "No callsign set"}</div>
            </div>
          </div>
          <div className="row">
            <SignalBars strength={strengthOf(peers)} />
            <button ref={cfgRef} type="button" className="btn small" onClick={() => setShowSettings(true)} aria-label="Open configuration">CFG</button>
          </div>
        </header>

        <div style={{ padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
          {error && <div role="alert" className={`alert ${link === "reconnecting" ? "wait" : ""}`}>{error}</div>}

          <div className="row" style={{ gap: 14 }}>
            <LCDDisplay
              channel={settings.channel} room={settings.room} isPrivate={!!settings.key}
              status={status} statusColor={statusColor} detail={detail}
              onTune={(channel) => updateSettings({ channel })}
            />
            <WaveformRing getAnalyser={getAnalyser} active={tx === "live" || !!talker} color={talker ? "#f59e0b" : "#22c55e"} size={82} />
          </div>

          <div className="panel">
            <div className="hint" style={{ marginBottom: 7 }}>{talker ? "INCOMING" : "MICROPHONE"}</div>
            <VUMeter getAnalyser={getAnalyser} active={powered && link !== "starting"} />
          </div>

          <div className="row">
            <button type="button" className={`btn ${powered ? "on" : ""}`} disabled={link === "starting"} onClick={powered ? powerOff : powerOn}>
              {link === "starting" ? "STARTING…" : powered ? "POWER OFF" : "POWER ON"}
            </button>
            <button type="button" className="btn" onClick={copyInvite}>{invite === "copied" ? "LINK COPIED" : "INVITE"}</button>
            <button type="button" className="btn" disabled={!radio.replayUrl || !!holder || tx !== "idle"} onClick={replayLast}>REPLAY</button>
          </div>
          {invite && invite !== "copied" && (
            <input className="input" readOnly autoFocus aria-label="Invite link" value={invite}
              onFocus={(e) => e.target.select()} onBlur={() => setInvite(null)} />
          )}

          <PTTButton tx={tx} enabled={online} hint={hint} onDown={onDown} onUp={onUp} />

          <section className="panel" aria-label="On this channel">
            <div className="hint row between" style={{ marginBottom: 8 }}><span>ON THIS CHANNEL</span><span>{peers.length}</span></div>
            {peers.length === 0 ? (
              <div className="hint" style={{ textAlign: "center", padding: "4px 0" }}>
                {online ? "Nobody else yet. Send an invite." : "Not connected"}
              </div>
            ) : (
              <ul style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {peers.map((peer) => <PeerBadge key={peer.id} peer={peer} holdsFloor={peer.id === holder} />)}
              </ul>
            )}
          </section>

          <EventLog entries={log} />
        </div>
      </main>
    </div>
  );
}
