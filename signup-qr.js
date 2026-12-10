"use strict";
// A sign-up link as a QR code for the phone (README "Buying"): a passkey made in a computer's browser is never a phone's, so the account is created on the phone.
const SignupQR = (() => {
  const QUIET = 4; // modules of white around the code, as the QR standard asks
  const agent = () => (typeof navigator === "undefined" ? "" : navigator.userAgent);
  // The hub's own rule (src/auth.js mobileAgent): only these browsers get a phone's session and make the account key.
  const phoneBrowser = (ua = agent()) => /iPhone|iPad|Android/.test(String(ua || ""));
  // iPadOS Safari, and a phone asking for desktop sites, send a computer's agent from a touch screen: scanning its own screen would loop.
  const desktopMode = (ua = agent(), touchPoints = typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints) => !phoneBrowser(ua) && touchPoints > 1 && /Macintosh|X11; Linux/.test(String(ua || ""));
  const DESKTOP_MODE = "On an iPad, or a phone asking for desktop sites? Turn off Request Desktop Website (in Safari, the aA menu), then open this link again.";

  /** The code's dark modules for text: { size, dark(row, col) }, from qrcode-generator (MIT, /vendor/qrcode.js). */
  function modules(text, make = typeof qrcode === "undefined" ? null : qrcode) {
    if (!make) throw new Error("the QR library did not load");
    const code = make(0, "M");
    code.addData(String(text), "Byte");
    code.make();
    return { size: code.getModuleCount(), dark: (row, col) => code.isDark(row, col) };
  }

  /** An <svg> of text as a QR code, built from numbers only (no markup from strings). */
  function svg(text, label, doc = document) {
    const { size, dark } = modules(text);
    const side = size + QUIET * 2;
    const NS = "http://www.w3.org/2000/svg";
    const root = doc.createElementNS(NS, "svg");
    for (const [key, value] of Object.entries({ viewBox: `0 0 ${side} ${side}`, role: "img", "aria-label": label, class: "qr", "shape-rendering": "crispEdges" })) root.setAttribute(key, value);
    const ground = doc.createElementNS(NS, "rect");
    for (const [key, value] of Object.entries({ width: side, height: side, fill: "#fff" })) ground.setAttribute(key, value);
    let d = "";
    for (let row = 0; row < size; row += 1) for (let col = 0; col < size; col += 1) if (dark(row, col)) d += `M${col + QUIET} ${row + QUIET}h1v1h-1z`;
    const ink = doc.createElementNS(NS, "path");
    ink.setAttribute("d", d);
    ink.setAttribute("fill", "#000");
    root.append(ground, ink);
    return root;
  }

  /** svg, or null when the library is missing: the link and Copy link still work without the picture. */
  function trySvg(text, label, doc) {
    try {
      return svg(text, label, doc);
    } catch {
      return null;
    }
  }

  /** Mobile's screen for a sign-up or invite link opened in a computer's browser (public/app.js toPhoneView): h is the app's element maker, shown the link's text node, copy its Copy link press. A buyer's link is an invite too, so the words fit both. */
  function panel(h, link, shown, copy) {
    const code = trySvg(link, "QR code of this link");
    const why = "Your account's passkey lives on your phone, so make it there";
    return [
      h("h2", {}, "Open this on your phone"),
      h("p", {}, code ? `${why}: point the phone's camera at this code.` : `${why}: copy the link below and open it on the phone.`),
      code ? h("div", { class: "qr-box" }, code) : null,
      desktopMode() ? h("p", { class: "note" }, DESKTOP_MODE) : null,
      h("p", { class: "note" }, "Or get this link to your phone yourself. Anyone with it can use it, and it works once."),
      shown,
      h("button", { type: "button", class: "small", onclick: copy }, "Copy link"),
      h("p", { class: "note" }, "Later, this computer signs in with your phone."),
    ].filter(Boolean);
  }

  return { phoneBrowser, desktopMode, DESKTOP_MODE, modules, svg, trySvg, panel, QUIET };
})();
// A top-level const is no property of the page's global object, and the site's welcome.js reads it from there.
if (typeof module === "object") module.exports = SignupQR;
else globalThis.SignupQR = SignupQR;
