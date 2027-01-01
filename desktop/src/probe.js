// Checks a server before the browser window touches it, so problems become
// clear messages and a self-signed certificate can be confirmed once.

import http from "node:http";
import https from "node:https";

const MESSAGES = {
  ENOTFOUND: "No machine has that name. Check the address.",
  EAI_AGAIN: "No machine has that name. Check the address and your connection.",
  ECONNREFUSED: "That machine is there, but PTT-Radio is not running on that port.",
  EHOSTUNREACH: "That machine can't be reached. Is it on, and on the same network?",
  ENETUNREACH: "That network can't be reached. Check your connection.",
  ETIMEDOUT: "No answer. Check the address, and that the machine is on and on the same network.",
  EPROTO: "That port does not speak HTTPS. The Docker setup uses port 8443.",
};

/**
 * @returns {Promise<{ trusted: boolean, fingerprint: string|null }>}
 *   fingerprint is set only when no authority vouches for the certificate.
 */
export function probe(origin, timeoutMs = 6000) {
  const secure = origin.startsWith("https:");
  return new Promise((resolve, reject) => {
    const fail = (code) => reject(new Error(MESSAGES[code] ?? `Could not connect (${code}).`));
    let trust = { trusted: true, fingerprint: null };
    const req = (secure ? https : http).get(`${origin}/manifest.json`, {
      agent: false,
      // Inspected below; nothing but this one public file is requested.
      ...(secure ? { rejectUnauthorized: false } : {}),
    }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { if (body.length < 10000) body += chunk; });
      res.on("error", (err) => fail(err.code));
      res.on("end", () => {
        clearTimeout(timer);
        let name;
        try { name = JSON.parse(body).name; } catch { /* not ours */ }
        if (name === "PTT-Radio") resolve(trust);
        else reject(new Error("Something answers there, but it is not a PTT-Radio server."));
      });
    });
    const timer = setTimeout(() => req.destroy(Object.assign(new Error(), { code: "ETIMEDOUT" })), timeoutMs);
    req.on("socket", (socket) => socket.on("secureConnect", () => {
      if (!socket.authorized) trust = { trusted: false, fingerprint: socket.getPeerCertificate().fingerprint256 };
    }));
    req.on("error", (err) => { clearTimeout(timer); fail(err.code); });
  });
}
