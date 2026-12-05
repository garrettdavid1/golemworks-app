"use strict";
// Mobile's welcome (README "Mobile welcome"): shown once on each new phone or browser, and from Settings > General.
(function (root) {
  // screen: the step's screen; target: its data-tour anchor (null: a centered card); topic: its guide page; needs: "workshop" or "no-workshop" limits it to accounts with or without a computer.
  const STEPS = [
    { key: "welcome", screen: "#fleet", target: null, topic: "start-here", title: "Welcome to Golemworks", body: "Golemworks runs Claude Code sessions on your computers and shows you which ones need you. Each session is a golem. One of them, the Overlord, runs the rest. This takes a minute: Skip ends it, and Settings > General brings it back." },
    { key: "overlord", screen: "#fleet", target: "start-here", needs: "workshop", topic: "overlord", title: "Start here: the Overlord", body: "The Overlord stays on and manages your golems. Tell it what you want done in plain words: it starts golems, watches them and tells you when one needs you." },
    { key: "fleet", screen: "#fleet", target: "tab-fleet", topic: "board", title: "Golems on Fleet", body: "A golem is one Claude Code session with one job. Fleet shows each one with what it is doing. It fills once a computer is paired and approved." },
    { key: "waiting", screen: "#waiting", target: "tab-waiting", topic: "asks-and-approvals", title: "Waiting on you", body: "Questions, approvals and reviews from golems land here, most urgent first. A golem waits until you answer." },
    { key: "tasks", screen: "#tasks", target: "tab-tasks", topic: "tasks", title: "Tasks", body: "Your to-do list, shared with the Overlord and the computer. A golem can work on a task and propose it done; you confirm." },
    { key: "chat", screen: "#fleet", target: "start-here-chat", needs: "workshop", topic: "overlord", title: "Chat and threads", body: "Open Chat talks to the Overlord, the same Chat the computer shows. Start a thread for each topic so a busy day stays readable. Done opens it with a first message ready to send." },
    { key: "pair", screen: "#settings/mobile", target: "workshops", needs: "no-workshop", topic: "phone", title: "Pair a computer", body: "\"Pair a workshop\" shows a hub address and a code. Enter both on the computer, under Settings > Mobile." },
    { key: "install", screen: "#settings/mobile", target: "install", needs: "no-workshop", topic: "install-windows", title: "Install on a computer", body: "No Golemworks on the computer yet? Get an install command here, or open the download page on the computer." },
    { key: "approve", screen: "#settings", target: "settings-account", needs: "no-workshop", topic: "phone", title: "Approve the computer", body: "Pairing alone shows nothing. When the computer asks, approve it: Account is marked Needs you, and both screens show the same code." },
    { key: "notify", screen: "#settings/general", target: "notifications", topic: "phone", title: "Home Screen and notifications", body: "On iPhone, notifications need the Home Screen: tap Share, then Add to Home Screen, and open Golemworks from the new icon. It may ask to be approved from a device where Mobile already works.", done: "Done: notifications are on." },
  ];
  // The first message Done types into the Overlord's Chat, as the desktop's welcome does; never sent for the user.
  const FIRST_MESSAGE = "I'm new to Golemworks. Have a golem take a read-only look at my workspace folder and tell me what's in it, then suggest three jobs you and the golems could do for me.";
  const GUIDE = "https://golemworks.app/docs/";
  const SEEN_KEY = "golemworks-tour-seen";
  const WAIT_TICKS = 25;
  const TICK_MS = 200;
  let ctx = null;
  let list = [];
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

  /** The steps for this account: a computer paired or not (needs). */
  const stepsFor = (has) => STEPS.filter((step) => !step.needs || has(step.needs));

  /** context: h, go(hash) (shows a screen without adding history), done(key), has(need), onClose() on any close, and onEnd(how), how "done" or "skip". */
  function start(context) {
    if (layer) return;
    ctx = context;
    list = stepsFor(ctx.has || (() => false));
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

  /** Leaves the welcome where the page is; ended: Skip, Done or Escape, which go back where it began (Done: ctx.onEnd may go on to Chat). */
  function stop({ ended = false, how = "skip" } = {}) {
    if (!layer) return;
    clearInterval(timer);
    window.removeEventListener("hashchange", onHash);
    document.removeEventListener("keydown", onKey);
    layer.remove();
    layer = null;
    document.getElementById("app").inert = false;
    ctx.onClose?.();
    if (!ended) return;
    remember();
    ctx.go(from);
    ctx.onEnd?.(how);
  }

  // The back button or a tapped notification moved the app: the welcome gets out of the way.
  function onHash() {
    remember();
    stop();
  }

  function onKey(event) {
    if (event.key === "Escape") stop({ ended: true });
  }

  function show(index, way) {
    if (index >= list.length) return stop({ ended: true, how: "done" });
    at = Math.max(0, index);
    direction = at ? way : 1;
    waited = 0;
    const step = list[at];
    const { h } = ctx;
    const last = at === list.length - 1;
    const button = (label, action, cls = "") => h("button", { type: "button", class: cls, onclick: action }, label);
    const next = button(last ? "Done" : "Next", () => show(at + 1, 1), "primary");
    card.replaceChildren(
      h("p", { class: "tour-count" }, `Step ${at + 1} of ${list.length}`),
      h("h2", { id: "tour-title" }, step.title),
      h("p", {}, step.body),
      step.done && ctx.done(step.key) ? h("p", { class: "tour-done" }, step.done) : "",
      h("a", { class: "tour-how", href: `${GUIDE}${step.topic}.html`, target: "_blank", rel: "noopener" }, "How this works"),
      h("div", { class: "tour-actions" }, [button("Skip", () => stop({ ended: true })), h("span", { class: "grow" }), at ? button("Back", () => show(at - 1, -1)) : "", next]),
    );
    card.dataset.step = step.key;
    ring.hidden = true;
    if (location.hash !== step.screen) ctx.go(step.screen);
    tick();
    next.focus({ preventScroll: true });
  }

  /** The ring follows the anchor through the app's redraws; a step whose anchor never shows is passed over; no anchor: the card in the middle. */
  function tick() {
    const step = list[at];
    card.classList.toggle("center", !step.target);
    layer.classList.toggle("veil", !step.target);
    if (!step.target) {
      ring.hidden = true;
      card.classList.remove("above");
      return;
    }
    const node = document.querySelector(`[data-tour="${step.target}"]`);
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

  const open = () => Boolean(layer);
  const Tour = { STEPS, FIRST_MESSAGE, stepsFor, start, stop, seen, remember, open };
  root.Tour = Tour;
  if (typeof module !== "undefined") module.exports = Tour;
})(typeof window !== "undefined" ? window : globalThis);
