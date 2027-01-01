// PTT-Radio desktop: a window on your server's own radio page, plus the two
// things a browser can't do: a talk key that works in any window, and a tray
// icon that shows when you are on the air.

import { X509Certificate } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, session, shell, Tray } from "electron";
import { parseAddress } from "./address.js";
import { Hotkey } from "./hotkey.js";
import { probe } from "./probe.js";

const here = import.meta.dirname;
const TRAY_COLORS = { off: [90, 110, 95], idle: [34, 197, 94], receiving: [245, 158, 11], live: [239, 68, 68] };

let window = null;
let tray = null;
let trayImages = {};
let connectMessage = "";
let currentOrigin = null;      // the only site the window may show

// ── Saved state: { server, pins: { host: fingerprint }, bounds, onTop } ──────
const statePath = () => path.join(app.getPath("userData"), "desktop.json");
let state = { server: "", pins: {} };
function loadState() {
  try { state = { ...state, ...JSON.parse(readFileSync(statePath(), "utf8")) }; } catch { /* first run */ }
}
function saveState(patch) {
  state = { ...state, ...patch };
  try { writeFileSync(statePath(), JSON.stringify(state, null, 2)); }
  catch (err) { console.error("[desktop] could not save settings:", err.message); }
}

const hotkey = new Hotkey((pressed) => {
  if (window && currentOrigin) window.webContents.send("hotkey", pressed);
});

// ── Connecting ───────────────────────────────────────────────────────────────
/** @returns {Promise<string|null>} an error message, or null once the radio is loading */
async function openServer(address) {
  let target, result;
  try {
    target = parseAddress(address);
    result = await probe(target.origin);
  } catch (err) { return err.message; }
  const host = new URL(target.origin).hostname;
  if (!result.trusted && state.pins[host] !== result.fingerprint) {
    if (!(await confirmCertificate(host, result.fingerprint))) return "Not connected: the certificate was not accepted.";
    saveState({ pins: { ...state.pins, [host]: result.fingerprint } });
  }
  currentOrigin = target.origin;
  saveState({ server: target.origin }); // without the invite part, which may hold a key
  window.loadURL(target.url).catch(() => {}); // handled by did-fail-load
  return null;
}

async function confirmCertificate(host, fingerprint) {
  const changed = !!state.pins[host];
  const { response } = await dialog.showMessageBox(window, {
    type: "warning",
    title: "PTT-Radio",
    message: changed ? `The certificate of ${host} has changed` : `First connection to ${host}`,
    detail: (changed
      ? "This is expected if the server was reinstalled or its certificate was recreated. If not, someone may be intercepting the connection: do not continue.\n\n"
      : "This server uses its own certificate, which is normal for a PTT-Radio on a home network. Continue only if this is a server you or someone you trust set up.\n\n")
      + `Fingerprint (SHA-256):\n${fingerprint.match(/.{1,48}/g).join("\n")}`,
    buttons: ["Cancel", changed ? "Trust the new certificate" : "Trust this server"],
    defaultId: 0,
    cancelId: 0,
  });
  return response === 1;
}

function showConnect(message = "") {
  currentOrigin = null;
  connectMessage = message;
  hotkey.bind("");
  setStatus("off", "Not connected");
  window.loadFile(path.join(here, "connect.html"));
}

// ── Window ───────────────────────────────────────────────────────────────────
function createWindow() {
  window = new BrowserWindow({
    width: 540, height: 800, minWidth: 360, minHeight: 480,
    ...state.bounds,
    alwaysOnTop: !!state.onTop,
    title: "PTT-Radio",
    icon: path.join(here, "../build/icon.png"),
    backgroundColor: "#020902",
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false, // keep talking smoothly while minimised
    },
  });
  const { webContents } = window;

  // The window shows the chosen server and nothing else.
  webContents.on("will-navigate", (e, url) => {
    if (new URL(url).origin !== currentOrigin) e.preventDefault();
  });
  webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  webContents.on("did-fail-load", (_e, code, description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) showConnect(`Could not open the radio (${description}).`); // -3: superseded
  });
  webContents.on("render-process-gone", () => showConnect("The radio stopped unexpectedly. Connect again."));
  // Reloading or leaving the page drops its key, so it can't stay pressed.
  webContents.on("did-start-navigation", (e) => { if (e.isMainFrame && !e.isSameDocument) hotkey.bind(""); });

  window.on("close", () => saveState({ bounds: window.getNormalBounds() }));
  window.on("closed", () => { window = null; });
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: "Radio",
      submenu: [
        { label: "Change server…", click: () => showConnect() },
        { label: "Reload", accelerator: "CmdOrCtrl+R", click: () => (currentOrigin ? window.webContents.reload() : showConnect()) },
        {
          label: "Always on top", type: "checkbox", checked: !!state.onTop,
          click: (item) => { window.setAlwaysOnTop(item.checked); saveState({ onTop: item.checked }); },
        },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    { role: "editMenu" }, // copy and paste need this on macOS
  ]));
}

// ── Tray ─────────────────────────────────────────────────────────────────────
function dot([r, g, b]) {
  const size = 32, data = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const alpha = Math.max(0, Math.min(1, 13.5 - Math.hypot(x - 15.5, y - 15.5)));
    data.set([b * alpha, g * alpha, r * alpha, 255 * alpha], (y * size + x) * 4); // premultiplied BGRA
  }
  return nativeImage.createFromBitmap(data, { width: size, height: size, scaleFactor: 2 });
}
function showWindow() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}
function createTray() {
  trayImages = Object.fromEntries(Object.entries(TRAY_COLORS).map(([k, c]) => [k, dot(c)]));
  tray = new Tray(trayImages.off);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Show radio", click: showWindow },
    { type: "separator" },
    { role: "quit" },
  ]));
  tray.on("click", showWindow);
  setStatus("off", "Not connected");
}
function setStatus(name, text) {
  tray?.setImage(trayImages[name] ?? trayImages.off);
  tray?.setToolTip(`PTT-Radio: ${text.slice(0, 80)}`);
}

// ── Messages from pages ──────────────────────────────────────────────────────
const fromServer = (e) => currentOrigin !== null && e.senderFrame?.origin === currentOrigin;
const fromConnect = (e) => e.senderFrame?.url.startsWith("file:") && e.sender === window?.webContents;

ipcMain.handle("connect:initial", (e) => (fromConnect(e) ? { address: state.server, message: connectMessage } : null));
ipcMain.handle("connect:open", (e, address) => (fromConnect(e) ? openServer(address) : null));
ipcMain.handle("hotkey:set", (e, code) => (fromServer(e) ? hotkey.bind(code) : null));
ipcMain.on("status", (e, name, text) => { if (fromServer(e)) setStatus(name, text); });

// ── Start ────────────────────────────────────────────────────────────────────
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  app.on("window-all-closed", () => app.quit()); // closing the radio never leaves a hidden microphone
  app.on("will-quit", () => hotkey.stop());

  app.whenReady().then(start); // not awaited: Electron is only ready once this file has finished
}

async function start() {
  loadState();

  // Accept what the system trusts, plus certificates the user has confirmed.
  session.defaultSession.setCertificateVerifyProc((request, callback) => {
    if (request.errorCode === 0) return callback(0);
    const pin = state.pins[request.hostname];
    callback(pin && new X509Certificate(request.certificate.data).fingerprint256 === pin ? 0 : -2);
  });
  const allowed = new Set(["media", "speaker-selection", "clipboard-sanitized-write"]);
  const sameSite = (url) => { try { return new URL(url).origin === currentOrigin; } catch { return false; } };
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) =>
    callback(allowed.has(permission) && sameSite(details.requestingUrl) && !details.mediaTypes?.includes("video")));
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => allowed.has(permission) && sameSite(origin));

  createWindow();
  buildMenu();
  createTray();
  const message = state.server ? await openServer(state.server) : "";
  if (message !== null) showConnect(message);
}
