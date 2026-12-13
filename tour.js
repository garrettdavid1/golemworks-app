"use strict";
// Mobile's welcome (README "Mobile welcome"): a spotlight on the real controls, one at a time, shown once on each new phone or browser and from Settings > General.
(function (root) {
  // screen: the step's screen; target: its data-tour anchor (null: the bubble alone over a dimmed screen); chat: on the Overlord's Chat, opened for real; needs: what the account must have (has(need) for each).
  const STEPS = [
    // First, in the middle: what a golem is, before any control.
    { key: "golems", screen: "#fleet", target: null, text: "Golems are AI agents that do work for you. The Overlord hands them the work." },
    { key: "fleet", screen: "#fleet", target: "tab-fleet", text: "Fleet shows every golem on your computers and what each one is doing." },
    { key: "overlord", screen: "#fleet", target: "overlord", needs: ["overlord"], text: "The Overlord runs the other golems. Tell it what you want done." },
    { key: "waiting", screen: "#waiting", target: "tab-waiting", text: "Work's Waiting on you holds questions and approvals from golems, most urgent first." },
    { key: "tasks", screen: "#tasks", target: "tab-tasks", text: "Tasks is your to-do list, shared with the Overlord." },
    { key: "chat", screen: "#fleet", chat: true, target: "chat", needs: ["overlord"], text: "This is the Overlord's Chat. Ask for anything here in plain words." },
    { key: "send", screen: "#fleet", chat: true, target: "chat-send", needs: ["overlord"], text: "Send puts your message in front of the Overlord." },
    { key: "mic", screen: "#fleet", chat: true, target: "chat-mic", needs: ["overlord", "mic"], text: "Or tap the mic and talk. Your words land in the box for you to check." },
    { key: "pair", screen: "#settings/mobile", target: "workshops", needs: ["no-workshop"], text: "Pair a workshop gives a code to enter on the computer, in Settings > Mobile." },
    { key: "install", screen: "#settings/mobile", target: "install", needs: ["no-workshop"], text: "No Golemworks on the computer yet? Get its install command here." },
    { key: "approve", screen: "#settings", target: "settings-account", needs: ["no-workshop"], text: "When the computer asks, approve it here: Account says Needs you." },
    { key: "notify", screen: "#settings/general", target: "notifications", text: "Turn on notifications. On iPhone, add Golemworks to the Home Screen first.", done: "Notifications are on." },
    { key: "general", screen: "#settings/general", target: "settings-welcome", text: "This walkthrough and Things to try stay here, in Settings > General." },
    { key: "jobs", screen: "#fleet", target: null, jobs: true, needs: ["workshop", "overlord"], text: "Try a job. One tap types it into the Overlord's Chat; you send it." },
  ];
  // The first message the desktop's welcome types into the Overlord's Chat; never sent for the user.
  const FIRST_MESSAGE = "I'm new to Golemworks. Have a golem take a read-only look at my workspace folder and tell me what's in it, then suggest three jobs you and the golems could do for me.";
  // Starter jobs, word for word the desktop's (golemworks welcome): each is typed into the Overlord's Chat, never sent; "own" opens it empty.
  const JOBS = [
    { key: "workspace", label: "Get to know my workspace", text: FIRST_MESSAGE },
    { key: "research", label: "Research a question, get a page back", text: "Research <your question> and send me the answer as a page I can read on my phone, with sources and your recommendation." },
    { key: "bug", label: "Fix a bug in a repo", text: "In my <repo> repo, find and fix the bug where <what goes wrong>. Open a pull request with a test, and show me the change before it merges." },
    { key: "email", label: "Triage my email", text: "Go through my email inbox, tell me what needs me today, and draft replies to the routine ones. Don't send anything without asking me." },
    { key: "week", label: "Plan my week", text: "Look at my calendar and my tasks and plan my week: what to do each day, what can wait, and what a golem can take off my plate." },
    { key: "own", label: "Write my own", text: "" },
  ];
  // public/tab-groups.js: a page-wide const in the app, a module under node's tests.
  const groups = typeof TabGroups !== "undefined" ? TabGroups : require("./tab-groups");
  const SEEN_KEY = "golemworks-tour-seen";
  const START_HERE_KEY = "golemworks-start-here-used";
  const WAIT_TICKS = 25;
  const TICK_MS = 200;
  const GAP = 10;
  const EDGE = 12;
  let ctx = null;
  let dropped = new Set();
  let layer = null;
  let ring = null;
  let bubble = null;
  let step = null;
  let waited = 0;
  let timer = null;
  let from = "";
  // Each show() takes a number: a later one, or the end, makes an earlier one's pointer stale.
  let showing = 0;
  // True while the pointer walks to the next step's screen: the bubble and ring hide and no step is timed out.
  let moving = false;
  let tapping = null;
  let spot = null;
  const MOVE_MS = 550;
  const HOLD_MS = 650;
  const WAIT_MS = 1500;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

  /** Fleet's Start here row is used: Open Chat tapped, or a message sent to the Overlord from this phone. Blocked storage: never used, so the row stays. */
  function startHereUsed() {
    try {
      return Boolean(localStorage.getItem(START_HERE_KEY));
    } catch {
      return false;
    }
  }

  function useStartHere() {
    try {
      localStorage.setItem(START_HERE_KEY, "1");
    } catch {}
  }

  /** The steps for this account: has(need) for each of a step's needs (a computer paired or not, an Overlord up, a mic). */
  const stepsFor = (has) => STEPS.filter((step) => (step.needs || []).every((need) => has(need)));

  // Asked again at each step: a new phone's feed (the Overlord) can arrive after the welcome opens.
  const steps = () => stepsFor(ctx.has || (() => false)).filter((s) => !dropped.has(s.key));

  /** The next step in STEPS' order that this account has now (current null: the first); null at the end. */
  const after = (current) => steps().find((s) => !current || STEPS.indexOf(s) > STEPS.indexOf(current)) || null;

  /** context: h, go(hash) (shows a screen without adding history), done(key), has(need), openChat(), closeChat(), chatOpen(), onClose() on any close, and onEnd(how, job), how "done" or "skip", job a picked JOBS entry. */
  function start(context) {
    if (layer) return;
    ctx = context;
    dropped = new Set();
    from = location.hash || "#fleet";
    const { h } = ctx;
    ring = h("div", { class: "tour-ring", "aria-hidden": "true" });
    bubble = h("div", { class: "tour-bubble", role: "dialog", "aria-modal": "true", "aria-labelledby": "tour-text" });
    layer = h("div", { class: "tour", id: "tour" }, [ring, bubble]);
    document.getElementById("app").inert = true;
    document.body.append(layer);
    window.addEventListener("hashchange", onHash);
    document.addEventListener("keydown", onKey);
    timer = setInterval(tick, TICK_MS);
    show(after(null));
  }

  /** Leaves the welcome where the page is; ended: Skip, Escape, Done or a job, which go back where it began (then ctx.onEnd may open Chat). */
  function stop({ ended = false, how = "skip", job = null } = {}) {
    if (!layer) return;
    showing += 1;
    moving = false;
    tapping?.remove();
    tapping = null;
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
    ctx.onEnd?.(how, job);
  }

  // The back button or a tapped notification moved the app: the welcome gets out of the way.
  function onHash() {
    remember();
    stop();
  }

  function onKey(event) {
    if (event.key === "Escape") stop({ ended: true });
  }

  async function show(next) {
    if (!next) return stop({ ended: true, how: "done" });
    const mine = ++showing;
    // Another screen, or Chat to open or shut: the pointer taps its way there first, never a jump.
    const route = hops(next.screen, Boolean(next.chat));
    if (route.length) {
      moving = true;
      // The hidden bubble takes no key while the dot moves.
      bubble.inert = true;
      layer.classList.add("moving");
      // The first step's bubble is still empty: its dot starts in the middle of the screen, not at the bubble's corner.
      const box = bubble.childElementCount ? bubble.getBoundingClientRect() : null;
      for (const [i, hop] of route.entries()) {
        await tap(hop.at, { from: i ? null : box, live: () => mine === showing && Boolean(layer) });
        if (mine !== showing || !layer) return;
        hop.act();
        await wait(120);
        if (mine !== showing || !layer) return;
      }
      moving = false;
      bubble.inert = false;
      layer.classList.remove("moving");
    }
    step = next;
    waited = 0;
    const { h } = ctx;
    const list = steps();
    // A step this account lost meanwhile still counts while it shows.
    const at = list.filter((s) => STEPS.indexOf(s) < STEPS.indexOf(step)).length;
    const total = list.length + (list.includes(step) ? 0 : 1);
    const last = !after(step);
    const button = (label, action, cls = "small") => h("button", { type: "button", class: cls, onclick: action }, label);
    const skip = button("Skip", () => stop({ ended: true }));
    const forward = step.jobs ? null : button(last ? "Done" : "Next", () => show(after(step)), "small primary");
    const jobs = step.jobs ? h("div", { class: "tour-jobs" }, JOBS.map((job) => button(job.label, () => stop({ ended: true, how: "done", job }), job.key === "own" ? "small" : "small tour-job"))) : null;
    bubble.replaceChildren(
      h("p", { class: "tour-count" }, `${at + 1} of ${total}`),
      h("p", { id: "tour-text" }, step.text),
      step.done && ctx.done(step.key) ? h("p", { class: "tour-done" }, step.done) : "",
      jobs || "",
      h("div", { class: "tour-actions" }, [skip, h("span", { class: "grow" }), forward || ""]),
    );
    bubble.dataset.step = step.key;
    ring.hidden = true;
    bubble.classList.add("placing");
    if (location.hash !== step.screen) ctx.go(step.screen);
    // A hop that opened Chat is still loading it: a second open would fetch and draw it twice.
    if (step.chat && !route.some((hop) => hop.opens) && !ctx.chatOpen?.()) ctx.openChat?.();
    if (!step.chat && ctx.chatOpen?.()) ctx.closeChat?.();
    tick();
    (forward || jobs?.firstChild || skip).focus({ preventScroll: true });
  }

  /** Where the bubble goes: below the lit box when it fits, else above, else over its middle; kept on screen. */
  function place(box) {
    const width = bubble.offsetWidth;
    const height = bubble.offsetHeight;
    const left = Math.min(Math.max(box.left + box.width / 2 - width / 2, EDGE), window.innerWidth - width - EDGE);
    const below = box.bottom + GAP;
    const above = box.top - GAP - height;
    const top = below + height <= window.innerHeight - EDGE ? below : above >= EDGE ? above : box.top + box.height / 2 - height / 2;
    Object.assign(bubble.style, { left: `${Math.max(EDGE, left)}px`, top: `${Math.min(Math.max(top, EDGE), window.innerHeight - height - EDGE)}px` });
  }

  /** The ring follows the anchor through the app's redraws; a step whose anchor never shows is left out; no anchor: the bubble alone, mid-screen. */
  function tick() {
    if (!layer || moving) return;
    layer.classList.toggle("veil", !step.target);
    if (!step.target) {
      ring.hidden = true;
      Object.assign(bubble.style, { left: `${Math.max(EDGE, (window.innerWidth - bubble.offsetWidth) / 2)}px`, top: `${Math.max(EDGE, (window.innerHeight - bubble.offsetHeight) / 2)}px` });
      bubble.classList.remove("placing");
      return;
    }
    const node = document.querySelector(`[data-tour="${step.target}"]`);
    if (!node?.getClientRects().length) {
      ring.hidden = true;
      if (++waited > WAIT_TICKS) {
        dropped.add(step.key);
        show(after(step));
      }
      return;
    }
    waited = 0;
    if (ring.hidden) node.scrollIntoView({ block: "nearest" });
    const rect = node.getBoundingClientRect();
    const pad = 4;
    const box = { left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 };
    box.bottom = box.top + box.height;
    ring.hidden = false;
    Object.assign(ring.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    place(box);
    bubble.classList.remove("placing");
  }

  /** The taps from the screen now to screen ("#settings/<page>" goes through the Settings list) with the Overlord's Chat open or shut: each the control to point at and what it opens. */
  function hops(screen, chat, now = { hash: location.hash || "#fleet", chat: Boolean(ctx.chatOpen?.()) }) {
    const route = [];
    const tab = (hash) => ({ at: `[data-tour="tab-${hash === "#settings" ? "more" : hash.slice(1)}"]`, act: () => ctx.go(hash) });
    if (now.chat && !chat) route.push({ at: "#sheet .sheet-x", act: () => ctx.closeChat?.() });
    if (screen && now.hash !== screen) {
      const page = /^#settings\/([a-z]+)$/.exec(screen)?.[1];
      const group = groups.groupOf(screen.slice(1));
      // A grouped screen: its group's tab, which goes straight to it, or only its switch when the group already shows.
      if (group && groups.groupOf(now.hash.slice(1)) !== group) route.push({ at: `[data-tour="tab-${group}"]`, act: () => ctx.go(screen) });
      else if (!page) route.push(tab(screen));
      else {
        if (now.hash !== "#settings") route.push(tab("#settings"));
        route.push({ at: `[data-tour="settings-${page}"]`, act: () => ctx.go(screen) });
      }
    }
    if (chat && !now.chat) route.push({ at: '[data-tour="start-here-chat"], [data-tour="overlord"]', act: () => ctx.openChat?.(), opens: true });
    return route;
  }

  /** The pointer: a dot marked Tap glides (from the bubble, else mid-screen) to the first control selector finds, ripples and holds; it never taps it, the caller moves. Resolves false when none shows within 1.5 s. */
  async function tap(selector, { from = null, live = () => true } = {}) {
    const { h } = ctx;
    let node = null;
    for (let left = WAIT_MS; live() && !(node = document.querySelector(selector))?.getClientRects().length && left > 0; left -= 100) await wait(100);
    if (!live() || !node?.getClientRects().length) return false;
    node.scrollIntoView?.({ block: "nearest" });
    const box = node.getBoundingClientRect();
    const to = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    const start = from?.width ? { x: from.left + from.width / 2, y: from.top + from.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    const cutout = h("div", { class: "tour-ring" });
    Object.assign(cutout.style, { left: `${box.left - 4}px`, top: `${box.top - 4}px`, width: `${box.width + 8}px`, height: `${box.height + 8}px` });
    const ripple = h("div", { class: "tour-ripple" });
    const dot = h("div", { class: "tour-pointer" }, [h("span", { class: "tour-pointer-label" }, "Tap")]);
    const layerNode = h("div", { class: "tour-tap", "aria-hidden": "true" }, [cutout, ripple, dot]);
    tapping?.remove();
    tapping = layerNode;
    const glide = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    // The translate property, not transform: the press's scale would shrink a transform's offset and stop the dot short of the control.
    dot.style.translate = `${(glide ? start : to).x}px ${(glide ? start : to).y}px`;
    Object.assign(ripple.style, { left: `${to.x}px`, top: `${to.y}px` });
    document.body.append(layerNode);
    if (glide) {
      dot.getBoundingClientRect();
      dot.style.transition = `translate ${MOVE_MS}ms cubic-bezier(0.3, 0.7, 0.4, 1)`;
      dot.style.translate = `${to.x}px ${to.y}px`;
      await wait(MOVE_MS);
    }
    if (tapping !== layerNode) return false;
    // A busy phone can run the glide late: the dot lands on the control before it ripples.
    Object.assign(dot.style, { transition: "none", translate: `${to.x}px ${to.y}px` });
    layerNode.classList.add("tapped");
    await wait(HOLD_MS);
    if (tapping !== layerNode) return false;
    layerNode.remove();
    tapping = null;
    return true;
  }

  /** Show me from the Feature guide, show "<screen> [anchor]": the pointer taps its way to the screen, then the anchor is ringed with caption until a tap anywhere or Escape. */
  async function showMe(context, show, caption) {
    if (layer) return false;
    ctx = context;
    spot?.close();
    const [screen, anchor] = String(show || "").trim().split(/ +/);
    if (!screen) return false;
    const mine = ++showing;
    // The app takes no tap while the pointer walks, and a moved page ends the walk: nothing pulls the person back.
    const app = document.getElementById("app");
    const moved = () => (showing += 1);
    app.inert = true;
    window.addEventListener("hashchange", moved);
    try {
      for (const hop of hops(screen, false)) {
        await tap(hop.at, { live: () => mine === showing });
        if (mine !== showing) return false;
        hop.act();
        await wait(120);
        if (mine !== showing) return false;
      }
    } finally {
      app.inert = false;
      window.removeEventListener("hashchange", moved);
    }
    if (!anchor) return true;
    let node = null;
    for (let left = 3000; !(node = document.querySelector(`[data-tour="${anchor}"]`))?.getClientRects().length && left > 0; left -= 100) await wait(100);
    if (!node?.getClientRects().length || mine !== showing || layer) return false;
    node.scrollIntoView({ block: "nearest" });
    const { h } = ctx;
    const ringNode = h("div", { class: "tour-ring" });
    const card = h("div", { class: "tour-bubble tour-caption", role: "status" }, [h("p", { class: "tour-caption-text" }, caption), h("p", { class: "tour-count" }, "Tap anywhere to close.")]);
    const spotNode = h("div", { class: "tour show-me", id: "show-me" }, [ringNode, card]);
    const placeRing = () => {
      if (!node.isConnected || !node.getClientRects().length) return close();
      const rect = node.getBoundingClientRect();
      const box = { left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8 };
      box.bottom = box.top + box.height;
      Object.assign(ringNode.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
      const width = card.offsetWidth;
      const height = card.offsetHeight;
      const top = box.bottom + GAP + height <= window.innerHeight - EDGE ? box.bottom + GAP : Math.max(EDGE, box.top - GAP - height);
      Object.assign(card.style, { left: `${Math.min(Math.max(box.left + box.width / 2 - width / 2, EDGE), window.innerWidth - width - EDGE)}px`, top: `${top}px` });
    };
    const onKey = (event) => event.key === "Escape" && close();
    const follow = setInterval(placeRing, TICK_MS);
    function close() {
      if (spot?.node !== spotNode) return;
      spot = null;
      clearInterval(follow);
      document.removeEventListener("keydown", onKey);
      spotNode.remove();
    }
    spotNode.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    spot = { node: spotNode, close };
    document.body.append(spotNode);
    placeRing();
    return true;
  }

  const open = () => Boolean(layer);
  const Tour = { STEPS, JOBS, FIRST_MESSAGE, stepsFor, start, stop, seen, remember, startHereUsed, useStartHere, open, hops, tap, showMe };
  root.Tour = Tour;
  if (typeof module !== "undefined") module.exports = Tour;
})(typeof window !== "undefined" ? window : globalThis);
