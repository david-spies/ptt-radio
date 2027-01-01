import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultSignalingUrl, inviteLink, parseInvite, roomIdFor } from "../src/engine/channel.js";

const loc = { origin: "https://radio.example", pathname: "/", protocol: "https:", host: "radio.example" };

test("signaling URL follows the page", () => {
  assert.equal(defaultSignalingUrl(loc), "wss://radio.example/signal");
  assert.equal(defaultSignalingUrl({ protocol: "http:", host: "localhost:8080" }), "ws://localhost:8080/signal");
});

test("invite links round-trip, including awkward keys", () => {
  const invite = { room: "alpha-1", channel: 7, key: "a&b=c #ü" };
  assert.deepEqual(parseInvite(new URL(inviteLink(invite, loc)).hash), invite);
  assert.equal(parseInvite("#other=1"), null);
  assert.equal(parseInvite("#room=x&ch=900").channel, 1);
});

test("room ids: case-insensitive, per channel, and opaque when private", async () => {
  const id = (room, channel, key) => roomIdFor({ room, channel, key });
  assert.equal(await id(" Alpha-1 ", 1), await id("alpha-1", 1));
  assert.notEqual(await id("alpha-1", 1), await id("alpha-1", 2));
  const secret = await id("alpha-1", 1, "k1");
  assert.equal(secret, await id("ALPHA-1", 1, "k1"));
  assert.notEqual(secret, await id("alpha-1", 1, "k2"));
  assert.ok(!secret.includes("alpha") && secret.length <= 64);
});
