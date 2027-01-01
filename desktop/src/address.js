// Turns whatever a person pastes (an IP, a host name, a URL or an invite link)
// into the page to open.

const isLocal = (host) => host === "localhost" || host === "127.0.0.1";
const isIPv4 = (host) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host);

/** @returns {{ origin: string, url: string }} or throws an Error worth showing. */
export function parseAddress(input) {
  const text = input.trim();
  if (!text) throw new Error("Enter the address of a PTT-Radio server.");

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let url;
  try { url = new URL(hasScheme ? text : `https://${text}`); }
  catch { throw new Error("That is not a valid address."); }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("The address must start with https://");

  const host = url.hostname;
  if (!hasScheme && isLocal(host) && url.port !== "8443") {
    url = new URL(`http://${text}`);
    if (!url.port) url.port = "8080";
  } else if (!hasScheme && !url.port && (isIPv4(host) || host.endsWith(".local"))) {
    url.port = "8443"; // the HTTPS port of the Docker setup
  }
  if (url.protocol === "http:" && !isLocal(host)) {
    throw new Error("The microphone only works over https://. For the Docker setup that is port 8443.");
  }
  // Keep the invite details after "#", drop everything else.
  return { origin: url.origin, url: `${url.origin}/${url.hash}` };
}
