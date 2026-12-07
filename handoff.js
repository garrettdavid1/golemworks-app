// The desktop app signing in through this browser (README "Signing the app in from a browser"): the ask in the address, and the one place its grant may go.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Handoff = api;
})(typeof self !== "undefined" ? self : this, () => {
  /** The app's ask from an address hash (#handoff=<challenge>&port=&state=&door=), or null when there is none or any part is malformed. */
  function parse(hash) {
    const params = new URLSearchParams(String(hash || "").replace(/^#/, ""));
    if (!params.has("handoff")) return null;
    const ask = { challenge: params.get("handoff"), port: Number(params.get("port")), state: params.get("state") || "", door: params.get("door") || "" };
    const ok = /^[\w-]{43}$/.test(ask.challenge) && /^\d{4,5}$/.test(params.get("port") || "") && ask.port >= 1024 && ask.port <= 65535 && /^[\w-]{16,128}$/.test(ask.state) && /^[\w-]{0,200}$/.test(ask.door);
    return ok ? ask : null;
  }

  /** Where the grant goes: only this computer's own loopback address, on the port the app listens on. */
  const loopback = (ask, grant) => `http://127.0.0.1:${ask.port}/handoff?grant=${encodeURIComponent(grant)}&state=${encodeURIComponent(ask.state)}`;

  // How long the app waits for the browser to come back (golemworks src/electron/browser-sign-in.js): an older ask has nobody listening.
  const WAIT_MS = 5 * 60 * 1000;

  return { parse, loopback, WAIT_MS };
});
