import { cloneElement, useCallback, useEffect, useId, useRef, useState } from "react";
import { useKeyCapture } from "../hooks/useKeyBind.js";
import { defaultSignalingUrl } from "../engine/channel.js";

function Field({ label, hint, children }) {
  const id = useId();
  return (
    <div style={{ marginBottom: 14 }}>
      <label htmlFor={id} style={{ display: "block", marginBottom: 5, color: "#4ade80", letterSpacing: 1, fontSize: 11 }}>
        {label}
      </label>
      {cloneElement(children, { id })}
      {hint && <div className="hint" style={{ marginTop: 4 }}>{hint}</div>}
    </div>
  );
}

const Heading = ({ children }) => (
  <h2 className="hint" style={{ letterSpacing: 2, fontWeight: 400, borderBottom: "1px solid #1f3a1f", margin: "6px 0 12px", paddingBottom: 4 }}>
    {children}
  </h2>
);

// Changing any of these means rejoining, so they apply on close, not per keystroke.
const DRAFTED = ["callsign", "room", "key", "signalingUrl"];

export function SettingsPanel({ settings, onChange, devices, desktop, onClose }) {
  const [draft, setDraft] = useState(() => Object.fromEntries(DRAFTED.map((k) => [k, settings[k]])));
  const [capturing, setCapturing] = useState(null); // which hotkey setting is waiting for a key
  const panelRef = useRef(null);

  const { start } = useKeyCapture(useCallback((code) => {
    setCapturing(null);
    if (code) onChange({ [capturing]: code });
  }, [onChange, capturing]));

  const close = () => {
    onChange({ ...draft, room: draft.room.trim() || "alpha-1", callsign: draft.callsign.trim() });
    onClose();
  };

  useEffect(() => { panelRef.current.focus(); }, []);

  const edit = (key) => ({ value: draft[key], onChange: (e) => setDraft((d) => ({ ...d, [key]: e.target.value })) });
  const live = (key, parse = (v) => v) => ({ value: settings[key], onChange: (e) => onChange({ [key]: parse(e.target.value) }) });
  const deviceOptions = (list, fallback) => [
    <option key="" value="">{fallback}</option>,
    ...list.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Device ${d.deviceId.slice(0, 6)}`}</option>),
  ];

  const hotkeyButton = (name) => (
    <button type="button" className={`btn ${capturing === name ? "on" : ""}`} style={{ width: "100%" }}
      disabled={!!capturing && capturing !== name} onClick={() => { setCapturing(name); start(); }}>
      {capturing === name ? "Press a key (Esc cancels)" : `${settings[name] || "Off"}: click to change`}
    </button>
  );

  return (
    <form
      ref={panelRef} tabIndex={-1} role="dialog" aria-label="Configuration"
      onSubmit={(e) => { e.preventDefault(); close(); }}
      onKeyDown={(e) => { if (e.key === "Escape" && !capturing) close(); }}
      style={{
        position: "absolute", inset: 0, zIndex: 20, padding: 22, overflowY: "auto", outline: "none",
        background: "#030a03", borderRadius: 14,
      }}
    >
      <div className="row between" style={{ marginBottom: 16 }}>
        <h1 style={{ fontSize: 13, letterSpacing: 3 }}>CONFIGURATION</h1>
        <button type="submit" className="btn small on">SAVE &amp; CLOSE</button>
      </div>

      <Heading>CHANNEL</Heading>
      <Field label="CALLSIGN" hint="The name others see when you talk.">
        <input className="input" maxLength={20} autoComplete="nickname" placeholder="e.g. Eagle" {...edit("callsign")} />
      </Field>
      <Field label="ROOM" hint="Everyone with the same room and channel number hears each other.">
        <input className="input" maxLength={40} spellCheck={false} {...edit("room")} />
      </Field>
      <Field label="PRIVATE KEY" hint="Optional. Only people with the same key can find this channel.">
        <input className="input" maxLength={64} spellCheck={false} autoComplete="off" placeholder="Blank = open channel" {...edit("key")} />
      </Field>

      <Heading>AUDIO</Heading>
      <Field label="MICROPHONE">
        <select className="input" {...live("inputDevice")}>{deviceOptions(devices.inputs, "Default microphone")}</select>
      </Field>
      {"setSinkId" in AudioContext.prototype && (
        <Field label="SPEAKER">
          <select className="input" {...live("outputDevice")}>{deviceOptions(devices.outputs, "Default speaker")}</select>
        </Field>
      )}
      <Field label={`MIC GAIN ${Math.round(settings.inputGain * 100)}%`}>
        <input type="range" min="0" max="3" step="0.05" {...live("inputGain", Number)} />
      </Field>
      <Field label={`VOLUME ${Math.round(settings.outputGain * 100)}%`}>
        <input type="range" min="0" max="2" step="0.05" {...live("outputGain", Number)} />
      </Field>
      <label className="row" style={{ marginBottom: 14 }}>
        <input type="checkbox" checked={settings.tones} onChange={(e) => onChange({ tones: e.target.checked })} />
        Radio tones (go, over, busy)
      </label>

      <Heading>PUSH TO TALK</Heading>
      <Field label="MODE">
        <select className="input" {...live("pttMode")}>
          <option value="hold">Hold to talk</option>
          <option value="toggle">Press to start, press to stop</option>
        </select>
      </Field>
      <Field label={desktop.present ? "HOTKEY IN THIS WINDOW" : "HOTKEY"}>{hotkeyButton("pttKey")}</Field>
      {desktop.present && (
        <Field label="HOTKEY IN ANY WINDOW" hint={desktop.problem
          ?? "Other apps still receive this key, so pick one that does nothing on its own, like a right-hand Ctrl."}>
          {hotkeyButton("globalKey")}
        </Field>
      )}
      {desktop.present && (
        <button type="button" className="btn small" style={{ marginBottom: 14 }} disabled={!settings.globalKey}
          onClick={() => onChange({ globalKey: "" })}>
          Turn off the any-window hotkey
        </button>
      )}

      <Heading>ADVANCED</Heading>
      <Field label="SIGNAL SERVER" hint="Leave blank unless the server runs somewhere else.">
        <input className="input" spellCheck={false} placeholder={defaultSignalingUrl()} {...edit("signalingUrl")} />
      </Field>
    </form>
  );
}
