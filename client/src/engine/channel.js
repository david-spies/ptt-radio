// Rooms, channels, private keys and invite links.

export const defaultSignalingUrl = (loc = window.location) =>
  `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}/signal`;

/** Room names ignore case and surrounding spaces, so "Alpha-1" and "alpha-1 " meet. */
export const normalizeRoom = (room) => (room ?? "").trim().toLowerCase().slice(0, 40) || "alpha-1";

/**
 * Name the server sees for a channel. With a key, it is a slow one-way hash of
 * room, channel and key: only people with the same key land in the same place,
 * and the server learns neither the room name nor the key.
 */
export async function roomIdFor({ room, channel, key }) {
  const name = `${normalizeRoom(room)}/${channel}`;
  if (!key) return name;
  const enc = new TextEncoder();
  const material = await crypto.subtle.importKey("raw", enc.encode(key), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(`ptt-radio:${name}`), iterations: 200000 }, material, 192,
  );
  return `private-${Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Invite details live after "#", which browsers never send to a server. */
export function inviteLink({ room, channel, key }, loc = window.location) {
  const params = new URLSearchParams({ room: normalizeRoom(room), ch: String(channel) });
  if (key) params.set("key", key);
  return `${loc.origin}${loc.pathname}#${params}`;
}

export function parseInvite(hash) {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  if (!params.get("room")) return null;
  const channel = Number.parseInt(params.get("ch") ?? "", 10);
  return {
    room: normalizeRoom(params.get("room")),
    channel: channel >= 1 && channel <= 99 ? channel : 1,
    key: params.get("key") ?? "",
  };
}
