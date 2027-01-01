// The only bridge between the pages in the window and this computer. Main
// checks the sender of every message too, so a page can't use the other's part.
const { contextBridge, ipcRenderer } = require("electron");

if (location.protocol === "file:") {
  // Our own "which server?" page
  contextBridge.exposeInMainWorld("connect", {
    initial: () => ipcRenderer.invoke("connect:initial"),
    /** Resolves to an error message, or null once the radio is loading. */
    open: (address) => ipcRenderer.invoke("connect:open", String(address)),
  });
} else {
  // The radio page, served by the chosen server
  contextBridge.exposeInMainWorld("pttDesktop", {
    /** Choose the system-wide talk key. Resolves to null, or why it can't work. */
    setHotkey: (code) => ipcRenderer.invoke("hotkey:set", String(code)),
    /** Called with true on press and false on release. Returns an unsubscribe function. */
    onHotkey: (callback) => {
      const listener = (_event, pressed) => callback(pressed);
      ipcRenderer.on("hotkey", listener);
      return () => ipcRenderer.off("hotkey", listener);
    },
    /** "off" | "idle" | "receiving" | "live", plus a line of text for the tray. */
    setStatus: (state, text) => ipcRenderer.send("status", String(state), String(text)),
  });
}
