"use strict";
// Mobile's overlay tour (README "Mobile tour"): shown once to an account with no workshop, and from Settings > General.
(function (root) {
  /** screen: where the step lives; target: its data-tour anchor; topic: the guide page behind "How this works". */
  const STEPS = [
    { key: "fleet", screen: "#fleet", target: "tab-fleet", topic: "board", title: "Fleet", body: "Your Overlords and golems, with what each one is doing. It fills once a computer is paired and approved." },
    { key: "waiting", screen: "#waiting", target: "tab-waiting", topic: "asks-and-approvals", title: "Waiting on you", body: "Questions and approvals from your golems. A golem waits until you answer." },
    { key: "tasks", screen: "#tasks", target: "tab-tasks", topic: "tasks", title: "Tasks", body: "Your to-do list, the same one the computer shows." },
    { key: "pair", screen: "#settings/mobile", target: "workshops", topic: "phone", title: "Pair a computer", body: "\"Pair a workshop\" shows a hub address and a code. Enter both on the computer, under Settings > Mobile.", done: "Done: a computer is paired." },
    { key: "install", screen: "#settings/mobile", target: "install", topic: "install-windows", title: "Install on a computer", body: "No Golemworks on the computer yet? Get an install command here, or open the download page on the computer." },
    { key: "approve", screen: "#settings", target: "settings-account", topic: "phone", title: "Approve the computer", body: "Pairing alone shows nothing. When the computer asks, approve it: Account is marked Needs you, and both screens show the same code." },
    { key: "notify", screen: "#settings/general", target: "notifications", topic: "phone", title: "Home Screen and notifications", body: "On iPhone, notifications need the Home Screen: tap Share, then Add to Home Screen, and open Golemworks from the new icon. It may ask to be approved from a device where Mobile already works.", done: "Done: notifications are on." },
  ];
  const GUIDE = "https://golemworks.app/docs/";
  const SEEN_KEY = "golemworks-tour-seen";
  const WAIT_TICKS = 25;
  const TICK_MS = 200;
  let ctx = null;
  let layer = null;
  let ring = null;
  let card = null;
  let at = 0;
  let direction = 1;
  let waited = 0;
  let timer = null;
  let from = "";

  function seen() {
    try {
      return Boolean(localStorage.getItem(SEEN_KEY));
    } catch {
      // Blocked storage cannot remember it, so it is never shown unasked.
      return true;
    }
  }

  // Remembered once the user ends it or walks away; one a sheet or sign-in interrupted opens again next time.
  function remember() {
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {}
  }

  /** context: h, go(hash) (shows a screen without adding history) and done(key). */
  function start(context) {
    if (layer) return;
    ctx = context;
    from = location.hash || "#fleet";
    const { h } = ctx;
    ring = h("div", { class: "tour-ring", "aria-hidden": "true" });
    card = h("div", { class: "tour-card", role: "dialog", "aria-modal": "true", "aria-labelledby": "tour-title" });
    layer = h("div", { class: "tour", id: "tour" }, [ring, card]);
    document.getElementById("app").inert = true;
    document.body.append(layer);
    window.addEventListener("hashchange", onHash);
    document.addEventListener("keydown", onKey);
    timer = setInterval(tick, TICK_MS);
    show(0, 1);
  }

  /** Leaves the tour where the page is; ended: Skip, Done or Escape, which go back where it began. */
  function stop({ ended = false } = {}) {
    if (!layer) return;
    clearInterval(timer);
    window.removeEventListener("hashchange", onHash);
    document.removeEventListener("keydown", onKey);
    layer.remove();
    layer = null;
    document.getElementById("app").inert = false;
    if (!ended) return;
    remember();
    ctx.go(from);
  }

  // The back button or a tapped notification moved the app: the tour gets out of the way.
  function onHash() {
    remember();
    stop();
  }

  function onKey(event) {
    if (event.key === "Escape") stop({ ended: true });
  }

  function show(index, way) {
    if (index >= STEPS.length) return stop({ ended: true });
    at = Math.max(0, index);
    direction = at ? way : 1;
    waited = 0;
    const step = STEPS[at];
    const { h } = ctx;
    const last = at === STEPS.length - 1;
    const button = (label, action, cls = "") => h("button", { type: "button", class: cls, onclick: action }, label);
    const next = button(last ? "Done" : "Next", () => show(at + 1, 1), "primary");
    card.replaceChildren(
      h("p", { class: "tour-count" }, `Step ${at + 1} of ${STEPS.length}`),
      h("h2", { id: "tour-title" }, step.title),
      h("p", {}, step.body),
      ctx.done(step.key) ? h("p", { class: "tour-done" }, step.done) : "",
      h("a", { class: "tour-how", href: `${GUIDE}${step.topic}.html`, target: "_blank", rel: "noopener" }, "How this works"),
      h("div", { class: "tour-actions" }, [button("Skip the tour", () => stop({ ended: true })), h("span", { class: "grow" }), at ? button("Back", () => show(at - 1, -1)) : "", next]),
    );
    card.dataset.step = step.key;
    ring.hidden = true;
    if (location.hash !== step.screen) ctx.go(step.screen);
    tick();
    next.focus({ preventScroll: true });
  }

  /** The ring follows the anchor through the app's redraws; a step whose anchor never shows is passed over. */
  function tick() {
    const node = document.querySelector(`[data-tour="${STEPS[at].target}"]`);
    if (!node?.getClientRects().length) {
      ring.hidden = true;
      if (++waited > WAIT_TICKS) show(at + direction, direction);
      return;
    }
    waited = 0;
    if (ring.hidden) node.scrollIntoView({ block: "nearest" });
    const box = node.getBoundingClientRect();
    const pad = 3;
    ring.hidden = false;
    Object.assign(ring.style, { left: `${box.left - pad}px`, top: `${box.top - pad}px`, width: `${box.width + pad * 2}px`, height: `${box.height + pad * 2}px` });
    // The card takes the half of the screen the anchor is not in.
    card.classList.toggle("above", box.top + box.height / 2 > window.innerHeight / 2);
  }

  const Tour = { STEPS, start, stop, seen };
  root.Tour = Tour;
  if (typeof module !== "undefined") module.exports = Tour;
})(typeof window !== "undefined" ? window : globalThis);
