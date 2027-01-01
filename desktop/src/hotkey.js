// The system-wide talk key. Electron's own globalShortcut reports presses but
// not releases, which push-to-talk needs, so this uses uiohook.
//
// The hook sees every key, so nothing but the chosen key ever leaves this file.

import { createRequire } from "node:module";

// On Linux the library ends the whole process when there is no X display, so it
// is loaded only once we know it can work.
const require = createRequire(import.meta.url);
const library = () => require("uiohook-napi");

/** Why this desktop can't offer a system-wide key, or null if it can. */
export function unsupportedReason(platform = process.platform, env = process.env) {
  if (platform !== "linux") return null;
  if (env.XDG_SESSION_TYPE === "wayland" || !env.DISPLAY) {
    return "Your desktop uses Wayland, which doesn't let apps see keys pressed in other windows. Log in to an X11 (Xorg) session to use this.";
  }
  return null;
}

// KeyboardEvent.code → uiohook name, where simple renaming is not enough
const SPECIAL = {
  ControlLeft: "Ctrl", ControlRight: "CtrlRight",
  AltLeft: "Alt", AltRight: "AltRight",
  ShiftLeft: "Shift", ShiftRight: "ShiftRight",
  MetaLeft: "Meta", MetaRight: "MetaRight",
};

export function keycodeFor(code) {
  const { UiohookKey } = library();
  const name = SPECIAL[code] ?? code.replace(/^(Key|Digit)(?=.$)/, "");
  return Object.hasOwn(UiohookKey, name) ? UiohookKey[name] : null;
}

export class Hotkey {
  /** @param {(pressed: boolean) => void} onChange */
  constructor(onChange) {
    this.onChange = onChange;
    this.keycode = null;
    this.pressed = false;
    this.running = false;
    this.hook = null;
  }

  _set(pressed) {
    if (pressed === this.pressed) return; // the system repeats held keys
    this.pressed = pressed;
    this.onChange(pressed);
  }

  /** @returns {string|null} why the key can't work, or null if it does. "" turns it off. */
  bind(code) {
    this._set(false);
    this.keycode = null;
    if (!code) { this.stop(); return null; }
    const unsupported = unsupportedReason();
    if (unsupported) return unsupported;
    this.keycode = keycodeFor(code);
    if (this.keycode === null) { this.stop(); return "That key can't be used in other windows. Choose another."; }
    if (this.running) return null;
    try {
      if (!this.hook) {
        this.hook = library().uIOhook;
        this.hook.on("keydown", (e) => { if (e.keycode === this.keycode) this._set(true); });
        this.hook.on("keyup", (e) => { if (e.keycode === this.keycode) this._set(false); });
      }
      this.hook.start();
      this.running = true;
      return null;
    } catch (err) {
      console.error("[desktop] hotkey:", err);
      return process.platform === "darwin"
        ? "Allow PTT-Radio under System Settings, Privacy & Security, Accessibility, then restart it."
        : "The system refused access to the keyboard.";
    }
  }

  stop() {
    if (this.running) { this.hook.stop(); this.running = false; }
  }
}
