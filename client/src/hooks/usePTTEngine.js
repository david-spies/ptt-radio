import { useCallback, useEffect, useRef, useState } from "react";
import { PTTEngine } from "../engine/PTTEngine.js";
import { defaultSignalingUrl, parseInvite, roomIdFor } from "../engine/channel.js";

const STORAGE_KEY = "ptt-radio:settings:v2";
const LEGACY_KEY = "ptt-radio:settings";

const DEFAULT_SETTINGS = {
  callsign: "",
  signalingUrl: "",        // blank = the server that served this page
  room: "alpha-1",
  channel: 1,
  key: "",                 // blank = open channel
  pttKey: "Space",
  globalKey: "ControlRight", // desktop app only: works while another window has focus
  pttMode: "hold",         // hold | toggle
  tones: true,
  inputDevice: "",
  outputDevice: "",
  inputGain: 1,
  outputGain: 1,
};

function loadSettings() {
  let saved = {};
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    saved = JSON.parse(current ?? localStorage.getItem(LEGACY_KEY)) ?? {};
    // v1 told everyone to type this in; the page now finds its own server.
    if (!current && /^wss?:\/\/localhost:3001\/?$/.test(saved.signalingUrl)) saved.signalingUrl = "";
  } catch { /* unreadable or unavailable storage: use defaults */ }
  return { ...DEFAULT_SETTINGS, ...saved, ...parseInvite(window.location.hash) };
}

const targetFor = async (s) => ({
  url: s.signalingUrl.trim() || defaultSignalingUrl(),
  roomId: await roomIdFor(s),
  callsign: s.callsign,
});

/** Owns the engine, persisted settings and the activity log. */
export function usePTTEngine() {
  const [settings, setSettingsState] = useState(loadSettings);
  const [radio, setRadio] = useState(null);
  const [log, setLog] = useState([]);
  const [devices, setDevices] = useState({ inputs: [], outputs: [] });
  const engineRef = useRef(null);
  const settingsRef = useRef(settings);

  useEffect(() => {
    const engine = new PTTEngine(setRadio, (text) =>
      setLog((prev) => [{ id: crypto.randomUUID?.() ?? Math.random(), time: new Date().toLocaleTimeString([], { hour12: false }), text }, ...prev].slice(0, 50)));
    engineRef.current = engine;
    setRadio(engine.state);
    // The key must not linger in the address bar or history.
    if (parseInvite(window.location.hash)) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settingsRef.current)); } catch { /* ignore */ }
    }
    return () => { engine.powerOff(); };
  }, []);

  const refreshDevices = useCallback(async () => {
    const all = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) ?? [];
    const usable = all.filter((d) => d.deviceId);
    setDevices({
      inputs: usable.filter((d) => d.kind === "audioinput"),
      outputs: usable.filter((d) => d.kind === "audiooutput"),
    });
  }, []);

  useEffect(() => {
    refreshDevices();
    navigator.mediaDevices?.addEventListener?.("devicechange", refreshDevices);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", refreshDevices);
  }, [refreshDevices]);

  /** Merge, persist, and apply whatever can change live. */
  const updateSettings = useCallback(async (patch) => {
    const before = settingsRef.current;
    const next = { ...before, ...patch };
    settingsRef.current = next;
    setSettingsState(next);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }

    const engine = engineRef.current;
    const changed = (...keys) => keys.some((k) => before[k] !== next[k]);
    engine.setOptions({ inputGain: next.inputGain, outputGain: next.outputGain, tones: next.tones });
    if (engine.state.link === "off") return;
    if (changed("inputDevice")) {
      engine.setMicrophone(next.inputDevice).catch(() =>
        setRadio((r) => ({ ...r, error: "Could not switch to that microphone." })));
    }
    if (changed("outputDevice")) engine.setOutput(next.outputDevice);
    if (changed("room", "channel", "key", "signalingUrl", "callsign")) {
      const target = await targetFor(next);
      if (settingsRef.current === next) engine.tune(target); // skip stops passed while channel-surfing
    }
  }, []);

  const powerOn = useCallback(async () => {
    const s = settingsRef.current;
    const engine = engineRef.current;
    engine.setOptions({ inputGain: s.inputGain, outputGain: s.outputGain, tones: s.tones });
    // Without HTTPS there is no crypto to derive a private channel, and no microphone either:
    // let powerOn explain that.
    const target = window.isSecureContext || !s.key ? await targetFor(s) : { url: "", roomId: "", callsign: "" };
    await engine.powerOn(target, { deviceId: s.inputDevice, outputId: s.outputDevice });
    refreshDevices(); // names are only visible once the microphone is allowed
  }, [refreshDevices]);

  return {
    settings, updateSettings, devices, log, powerOn,
    radio: radio ?? { link: "off", tx: "idle", peers: [], holder: null },
    powerOff: useCallback(() => engineRef.current.powerOff(), []),
    startTransmit: useCallback(() => engineRef.current.startTransmit(), []),
    stopTransmit: useCallback(() => engineRef.current.stopTransmit(), []),
    replayLast: useCallback(() => engineRef.current.replayLast(), []),
    getAnalyser: useCallback(() => engineRef.current?.analyser ?? null, []),
  };
}
