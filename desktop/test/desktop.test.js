import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { parseAddress } from "../src/address.js";
import { keycodeFor, unsupportedReason } from "../src/hotkey.js";
import { probe } from "../src/probe.js";

test("understands what people paste", () => {
  const url = (s) => parseAddress(s).url;
  assert.equal(url("192.168.1.163"), "https://192.168.1.163:8443/");
  assert.equal(url(" 192.168.1.163:9443 "), "https://192.168.1.163:9443/");
  assert.equal(url("localhost"), "http://localhost:8080/");
  assert.equal(url("localhost:9090"), "http://localhost:9090/");
  assert.equal(url("localhost:8443"), "https://localhost:8443/");
  assert.equal(url("radio.example.com"), "https://radio.example.com/");
  assert.equal(url("https://radio.example.com/#room=a&ch=2&key=k"), "https://radio.example.com/#room=a&ch=2&key=k");
  assert.equal(parseAddress("https://a.example/#key=k").origin, "https://a.example");
});

test("refuses addresses that can't work", () => {
  for (const bad of ["", "http://192.168.1.163:8080", "file:///etc/passwd", "javascript://x", "not a host"]) {
    assert.throws(() => parseAddress(bad), Error, bad);
  }
});

test("knows where a system-wide key can't work", () => {
  assert.match(unsupportedReason("linux", { DISPLAY: ":0", XDG_SESSION_TYPE: "wayland" }), /Wayland/);
  assert.match(unsupportedReason("linux", {}), /Wayland/);
  assert.equal(unsupportedReason("linux", { DISPLAY: ":0", XDG_SESSION_TYPE: "x11" }), null);
  assert.equal(unsupportedReason("win32", {}), null);
});

test("maps browser key names to system key codes", { skip: unsupportedReason() ? "needs an X display" : false }, () => {
  for (const code of ["ControlRight", "F8", "KeyV", "Digit5", "Space", "Numpad0", "AltRight", "Backquote", "ArrowUp"]) {
    assert.equal(typeof keycodeFor(code), "number", code);
  }
  assert.notEqual(keycodeFor("ControlRight"), keycodeFor("ControlLeft"));
  assert.equal(keycodeFor("MediaPlayPause"), null);
  assert.equal(keycodeFor("toString"), null);
});

test("tells a radio server from anything else", async () => {
  let body = '{"name":"PTT-Radio"}';
  const server = http.createServer((_req, res) => res.end(body));
  const port = await new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));
  assert.deepEqual(await probe(`http://127.0.0.1:${port}`), { trusted: true, fingerprint: null });
  body = "<html>";
  await assert.rejects(probe(`http://127.0.0.1:${port}`), /not a PTT-Radio server/);
  server.close();
  server.closeAllConnections();
  await assert.rejects(probe(`http://127.0.0.1:${port}`), /not running on that port/);
});
